// Lógica compartida de cheques, usada tanto por los gastos de obra como por los
// gastos administrativos. Antes cada ruta hacía lo suyo y el resultado era que
// editar un gasto no actualizaba sus cheques (el monto quedaba desincronizado).

import { Op } from "sequelize";
import Cheque from "../models/Cheque.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Obra from "../models/Obra.js";
import { esFecha, esMonto } from "./validacion.js";
import { registrarPagosDeCheque, anularPagosDeCheque } from "./pagosDeCheques.js";
import { partesContadoDe, resumirContado } from "./pagos.js";
import FacturaGasto from "../models/FacturaGasto.js";
import { resumenDeGuardadas } from "./facturasGasto.js";
import { excesoSobre, pagadoDe } from "./saldoAFavor.js";
import { verificarNumeroDeChequera, ChequeraError } from "./chequeras.js";
import { recalcularSobrantes, vincularChequeSuelto, VinculoChequeError, sinDuenio } from "./chequesSinGasto.js";

// ── Formas de pago que llevan cheques ────────────────────────────────────
// El echeq y el cheque físico funcionan igual para el sistema: cada uno tiene
// número, banco y vencimiento, el monto del gasto es la suma de sus cheques y
// el costo se imputa cuando vence cada uno. Lo único que cambia es el soporte.
// Todo lo que pregunte "¿este gasto se paga con cheques?" pasa por acá, para
// que agregar otra forma no obligue a buscar "echeq" en veinte archivos.
export const FORMAS_CON_CHEQUES = ["echeq", "cheque"];

export function pagaConCheques(formaPago) {
  return FORMAS_CON_CHEQUES.includes(formaPago);
}

const fmtPesos = (n) => Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtFecha = (f) => {
  if (!f) return "";
  const [a, m, d] = String(f).slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
};

// Error de negocio: se está por cargar un cheque que ya existe.
// Las rutas lo traducen a un 409 para que la pantalla pregunte: puede ser el
// MISMO cheque pagando otra factura, otro cheque con el mismo número, o un
// error de carga. `existente` dice dónde está el que ya estaba.
export class ChequeDuplicadoError extends Error {
  constructor(cheque, existente = null) {
    const banco = cheque.banco ? ` del banco ${cheque.banco}` : "";
    const donde = existente?.descripcion
      ? ` en el gasto "${existente.descripcion}"${existente.nro_comprobante ? ` (factura ${existente.nro_comprobante})` : ""}`
      : "";
    const detalle = existente
      ? ` por $${fmtPesos(existente.importe)}, con vencimiento el ${fmtFecha(existente.fecha_vencimiento)}`
      : "";
    super(`El cheque N° ${cheque.numero}${banco} ya está registrado${donde}${detalle}.`);
    this.name = "ChequeDuplicadoError";
    this.status = 409;
    this.codigo = "CHEQUE_DUPLICADO";
    this.existente = existente;
  }
}

// Se pidió unir un cheque con otro que no puede ser el mismo.
export class ChequeCompartidoError extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = "ChequeCompartidoError";
    this.status = 400;
  }
}

// Cada cheque necesita número, importe > 0 y vencimiento válido.
export function chequesValidos(lista) {
  return (
    Array.isArray(lista) &&
    lista.every((ch) => ch && ch.numero && esMonto(ch.importe) && esFecha(ch.fecha_vencimiento))
  );
}

// Los cheques pueden llegar como JSON string (FormData) o como array (JSON).
export function parsearCheques(valor) {
  if (!valor) return [];
  if (Array.isArray(valor)) return valor;
  if (typeof valor === "string") {
    try {
      const parsed = JSON.parse(valor);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

// ── Cheques anulados ─────────────────────────────────────────────────────
// Un cheque anulado sigue visible en el listado, pero no representa plata que
// salga: no suma al monto del gasto ni al costo de la obra. Todo lo que sume
// importes tiene que pasar por acá.
export const ANULADO = "anulado";
export const RECHAZADO = "rechazado";

// "No cuenta": anulado, o rechazado y ya reemplazado por otro cheque (el que
// cuenta es el nuevo). Un rechazado SIN reemplazo sigue contando: la deuda
// con el proveedor sigue ahí, aunque el pago se haya revertido.
export function estaAnulado(cheque) {
  const e = String(cheque?.estado || "").toLowerCase();
  return e === ANULADO || (e === RECHAZADO && !!cheque?.reemplazado_por_id);
}

export function estaRechazado(cheque) {
  return String(cheque?.estado || "").toLowerCase() === RECHAZADO;
}

// Error de negocio al enganchar un cheque nuevo con el rechazado al que viene
// a reemplazar: se arregla eligiendo bien, no tocando código.
export class ReemplazoError extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = "ReemplazoError";
    this.status = 400;
  }
}

export function responderSiReemplazo(res, err) {
  if (err instanceof ReemplazoError) {
    res.status(400).json({ message: err.message });
    return true;
  }
  return false;
}

/**
 * Engancha un cheque nuevo con el rechazado al que reemplaza.
 *
 * Sin esto, el rechazado sigue contando —lo cual es correcto mientras no haya
 * reemplazo, porque la deuda sigue viva— y al cargar el cheque nuevo el gasto
 * pasa a valer el doble: el rechazado más el nuevo. Y el propio sistema invita
 * a cargarlo ("la deuda sigue: registrá el nuevo cheque"), así que el camino
 * tiene que existir.
 */
export async function vincularReemplazo(nuevo, reemplazaAId, { duenio, transaction }) {
  const viejo = await Cheque.findByPk(Number(reemplazaAId), { transaction });
  if (!viejo) throw new ReemplazoError("El cheque al que reemplaza ya no existe.");
  if (!estaRechazado(viejo)) {
    throw new ReemplazoError(
      `El cheque N° ${viejo.numero} no está rechazado: solo se reemplaza un cheque rechazado.`
    );
  }
  if (viejo.reemplazado_por_id && Number(viejo.reemplazado_por_id) !== Number(nuevo.id)) {
    throw new ReemplazoError(`El cheque N° ${viejo.numero} ya fue reemplazado por otro.`);
  }
  // Tiene que ser del mismo comprobante: si no, el reemplazo le sacaría la
  // deuda a un gasto y se la dejaría a otro.
  if (duenio) {
    const mismoDuenio = Object.entries(duenio).every(
      ([k, v]) => Number(viejo[k] || 0) === Number(v || 0)
    );
    if (!mismoDuenio) throw new ReemplazoError(`El cheque N° ${viejo.numero} es de otro comprobante.`);
  }
  await viejo.update({ reemplazado_por_id: nuevo.id }, { transaction });
  await nuevo.update(
    {
      reemplaza_a_id: viejo.id,
      observaciones: nuevo.observaciones || `Reemplaza al cheque N° ${viejo.numero} rechazado`,
    },
    { transaction }
  );
  return viejo;
}

/**
 * Lo que vale un gasto de obra que se paga con cheques.
 *
 * Sus cheques vivos MÁS la parte que se pagó en el momento por otro medio
 * (pago mixto: el 30% por transferencia y el resto en cheque). Antes el gasto
 * valía solo sus cheques, y por eso no había dónde poner esa otra parte.
 *
 * Todo lo que recalcula el monto de un gasto con cheques —anular uno, agregar
 * otro, rechazarlo, editar el gasto— tiene que pasar por acá.
 */
export async function montoDeGastoConCheques(gasto_id, transaction) {
  const cheques = await Cheque.findAll({ where: { gasto_id }, transaction });
  const { monto } = resumirContado(await partesContadoDe({ gasto_id }, transaction));
  return Math.round((sumarLoQueCancelan(cheques) + monto) * 100) / 100;
}

/**
 * Deja el gasto valiendo lo que vale: sus cheques más lo pagado en el momento.
 *
 * Lo pagado en el momento sale de los pagos, no al revés: así una transferencia
 * más, cargada después desde Registrar pago, también queda como parte del
 * gasto. `monto_contado` y `medio_contado` quedan guardados para las pantallas
 * y los informes, que los leen sin tener que ir a buscar los pagos.
 *
 * SALVO que el gasto tenga facturas cargadas: ahí el gasto vale lo que dice el
 * comprobante (facturas + notas de débito − notas de crédito), aunque los
 * cheques cubran menos. Esa diferencia es lo que todavía se le debe al
 * proveedor, y antes no había forma de dejarla registrada: el alta obligaba a
 * que los cheques dieran justo y el monto se derivaba de ellos, así que la
 * factura terminaba valiendo lo que se había pagado.
 */
export async function recalcularMontoDeGasto(gasto_id, transaction, { aceptaSaldoAFavor } = {}) {
  const cheques = await Cheque.findAll({ where: { gasto_id }, transaction });
  const contado = resumirContado(await partesContadoDe({ gasto_id }, transaction));
  const facturas = await FacturaGasto.findAll({ where: { gasto_id }, transaction });
  const g = await Gasto.findByPk(gasto_id, { attributes: ["id", "moneda", "tipo_cambio", "saldo_a_favor"], transaction });
  const pagado = Math.round((sumarLoQueCancelan(cheques) + contado.monto) * 100) / 100;
  let total = pagado;
  let saldoAFavor = null;
  if (facturas.length) {
    // Manda la factura. Si los pagos la pasan y la contadora aceptó que la
    // diferencia quede a favor con el proveedor, el gasto vale lo pagado (todo
    // es costo) y guarda esa diferencia (utils/saldoAFavor.js). Si no la
    // aceptó, se sigue sin poder pagar de más (lo frena la regla de oro).
    // Lo pagado es todo: pagos registrados y cheques sin debitar (un cheque
    // rechazado no pagó nada), no solo lo que dicen los cheques del alta.
    const base = resumenDeGuardadas(facturas).monto_total;
    const acepta = aceptaSaldoAFavor ?? Number(g?.saldo_a_favor) > 0;
    const exceso = excesoSobre(base, await pagadoDe({ gasto_id }, transaction));
    saldoAFavor = acepta && exceso ? exceso : null;
    total = Math.round((base + (saldoAFavor || 0)) * 100) / 100;
  }
  // En dólares, los dólares acompañan al monto (al cambio del gasto).
  const enDolares = g?.moneda === "USD" && Number(g.tipo_cambio) > 0;
  await Gasto.update(
    {
      monto_total: total, saldo_a_favor: saldoAFavor,
      monto_contado: contado.monto || null, medio_contado: contado.monto ? contado.medio : null,
      ...(enDolares ? { monto_moneda: Math.round((total / Number(g.tipo_cambio)) * 100) / 100 } : {}),
    },
    { where: { id: gasto_id }, transaction }
  );
  return total;
}

// Lo que los cheques cancelan de su gasto: igual que el importe, salvo en un
// gasto en dólares, donde cada cheque cancela al cambio al que se entregó
// (utils/moneda.js). Es lo que vale para la regla de oro y el monto del gasto.
export function sumarLoQueCancelan(cheques) {
  return (cheques || []).reduce((suma, c) => (estaAnulado(c) ? suma : suma + Number(c.importe_cancela ?? c.importe ?? 0)), 0);
}

// Suma los importes salteando los que no cuentan.
export function sumarImportes(cheques) {
  return (cheques || []).reduce((suma, c) => (estaAnulado(c) ? suma : suma + Number(c.importe || 0)), 0);
}

// Filtro de Sequelize para dejar afuera los que no cuentan.
export const soloVigentes = {
  [Op.and]: [
    { estado: { [Op.ne]: ANULADO } },
    { [Op.or]: [{ estado: { [Op.ne]: RECHAZADO } }, { reemplazado_por_id: null }] },
  ],
};

// ── Concepto: el "por qué se pagó" ───────────────────────────────────────
// Nadie va a tipear el concepto cheque por cheque, así que se hereda del gasto
// que el cheque está pagando. Se puede pisar a mano si hace falta.
const ETIQUETA_TIPO = {
  mano_obra: "Mano de obra",
  materiales: "Materiales",
  equipos: "Equipos",
};

export function conceptoDeGasto(gasto) {
  if (!gasto) return null;
  const partes = [ETIQUETA_TIPO[gasto.tipo] || gasto.tipo, gasto.subtipo].filter(Boolean);
  const base = partes.join(" · ");
  return gasto.proveedor ? `${base} — ${gasto.proveedor}` : base || null;
}

export function conceptoDeGastoAdmin(gastoAdmin) {
  if (!gastoAdmin) return null;
  const base = String(gastoAdmin.categoria || "").replace(/_/g, " ");
  const cap = base ? base[0].toUpperCase() + base.slice(1) : "";
  return gastoAdmin.proveedor ? `${cap} — ${gastoAdmin.proveedor}` : cap || null;
}

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const normBanco = (b) => String(b || "").trim().toLowerCase();
const dia = (f) => String(f || "").slice(0, 10);

// ¿Ya existe este cheque? Mismo número y mismo banco = duplicado.
// (El banco se compara normalizado; sin banco cuenta como "sin banco".)
// `excluirGrupo`: las otras partes del mismo cheque compartido no son un
// duplicado de esta, son el mismo cheque.
// El número, sin los ceros de adelante: el listado de echeqs del Galicia los
// trae como "00000113" y a mano se cargan como "113". En MDF los echeqs 112 a
// 123 estaban cargados sin gasto y los gastos de octubre se cargaron con
// "00000124" en adelante: un "00000112" habría pasado sin aviso (30/11/2026).
export const numeroSinCeros = (n) => String(n ?? "").trim().replace(/^0+(?=.)/, "");
export async function buscarDuplicado({ numero, banco, excluirId, excluirGrupo }, transaction) {
  const buscado = numeroSinCeros(numero);
  const where = { numero: { [Op.like]: `%${buscado}` } };
  if (excluirId) where.id = { [Op.ne]: excluirId };
  const candidatos = await Cheque.findAll({ where, transaction });
  return candidatos.find(
    (c) => numeroSinCeros(c.numero) === buscado && normBanco(c.banco) === normBanco(banco) &&
      !(excluirGrupo && c.grupo_id === excluirGrupo)
  ) || null;
}

// El cheque con los datos del gasto que paga: lo que la pantalla necesita
// para preguntar "¿es el mismo cheque?".
async function describirCheque(cheque, transaction) {
  const base = {
    id: cheque.id, numero: cheque.numero, banco: cheque.banco, importe: Number(cheque.importe),
    fecha_emision: cheque.fecha_emision, fecha_vencimiento: cheque.fecha_vencimiento,
    beneficiario: cheque.beneficiario, estado: cheque.estado, grupo_id: cheque.grupo_id,
    // Cargado antes de la factura y todavía sin gasto: la pantalla ofrece
    // usar ese mismo cheque en vez de cargar otro (utils/chequeCompartido.js).
    suelto: sinDuenio(cheque) && cheque.origen !== "tercero" && !["anulado", "rechazado"].includes(cheque.estado),
    tipo: cheque.tipo || null,
  };
  if (cheque.gasto_id) {
    const g = await Gasto.findByPk(cheque.gasto_id, { transaction, paranoid: false });
    if (g) Object.assign(base, { gasto_id: g.id, descripcion: g.descripcion, proveedor: g.proveedor, nro_comprobante: g.nro_comprobante });
  } else if (cheque.gasto_admin_id) {
    const g = await GastoAdministrativo.findByPk(cheque.gasto_admin_id, { transaction, paranoid: false });
    if (g) Object.assign(base, { gasto_admin_id: g.id, descripcion: g.descripcion, proveedor: g.proveedor, nro_comprobante: g.nro_comprobante });
  }
  return base;
}

// ── Un cheque que paga varias facturas ───────────────────────────────────
// Se carga desde cada gasto: el gasto A con el cheque N° X por lo que le
// corresponde, y el gasto B con el mismo N° por lo suyo. Al guardar B el
// sistema avisa que ese cheque ya está en A y pregunta si es el mismo. Si lo
// es, la parte de B se une al grupo de A.
//
// Cada parte conserva su importe (así el monto de cada gasto sigue siendo la
// suma de SUS cheques), pero lo que es del papel —número, banco, emisión,
// vencimiento, beneficiario— y lo que le pasa al cheque —pagado, anulado— es
// uno solo y se aplica a todas las partes.
export const CAMPOS_DEL_CHEQUE = ["numero", "banco", "cuenta_bancaria_id", "fecha_emision", "fecha_vencimiento", "beneficiario", "importe_papel"];
export const CAMPOS_DE_ESTADO = ["estado", "fecha_pago"];

// Aplica a las otras partes del grupo los campos que son del cheque, no de la
// factura. Si cambia el estado, recalcula el monto de sus gastos de obra (un
// anulado no suma). Devuelve las partes tocadas.
export async function propagarAlGrupo(cheque, campos, transaction) {
  if (!cheque?.grupo_id) return [];
  const permitidos = [...CAMPOS_DEL_CHEQUE, ...CAMPOS_DE_ESTADO];
  const datos = Object.fromEntries(
    Object.entries(campos || {}).filter(([k, v]) => permitidos.includes(k) && v !== undefined)
  );
  if (Object.keys(datos).length === 0) return [];

  const hermanos = await Cheque.findAll({
    where: { grupo_id: cheque.grupo_id, id: { [Op.ne]: cheque.id } },
    transaction,
  });
  for (const h of hermanos) await h.update(datos, { transaction });

  if (datos.estado !== undefined) {
    const gastoIds = [...new Set(hermanos.map((h) => h.gasto_id).filter(Boolean))];
    for (const gasto_id of gastoIds) await recalcularMontoDeGasto(gasto_id, transaction);
  }
  return hermanos;
}

// Deja los cheques de un gasto exactamente como vienen en `lista`:
//   - los que traen id existente → se actualizan (conservan su estado pagado/pendiente)
//   - los que no traen id        → se crean
//   - los que faltan en la lista → se borran definitivamente (fueron reemplazados)
// Devuelve la suma de los importes finales, para dejar el monto del gasto en sync.
//
// `duenio` identifica al padre: { gasto_id } o { gasto_admin_id }.
// `conceptoPorDefecto` es el "por qué se pagó": viene del gasto al que
// pertenece el cheque, para no tener que tipearlo a mano en cada uno.
// Un cheque nuevo con `mismo_cheque_que_id` es la parte de un cheque que ya
// está cargado en otro gasto (ver "Un cheque que paga varias facturas").
export async function sincronizarCheques({ lista, duenio, transaction, permitirDuplicados = false, conceptoPorDefecto = null, fisicos = false }) {
  const existentes = await Cheque.findAll({ where: duenio, transaction });
  // Los cheques que pagan varios gastos que tenía antes: si suelta o cambia
  // su parte, lo que queda sin asignar se recalcula.
  const gruposAntes = existentes.filter((c) => c.grupo_id && c.importe_papel).map((c) => c.grupo_id);
  const enviados = Array.isArray(lista) ? lista : [];
  const idsEnviados = new Set(enviados.filter((c) => c.id).map((c) => Number(c.id)));

  // Los que el usuario sacó de la pantalla se van definitivamente: son un
  // reemplazo, no un borrado que tenga sentido recuperar desde la papelera.
  for (const ex of existentes) {
    if (idsEnviados.has(ex.id)) continue;
    // Un rechazado queda como historia: no se borra al editar el gasto.
    if (estaRechazado(ex)) continue;
    // Si ya estaba debitado, el pago que registró deja de corresponder.
    await anularPagosDeCheque(ex, { transaction, soloEsta: true });
    await ex.destroy({ force: true, transaction });
  }

  for (const ch of enviados) {
    const datos = {
      numero: String(ch.numero).trim(),
      importe: ch.importe,
      fecha_emision: ch.fecha_emision || null,
      fecha_vencimiento: ch.fecha_vencimiento,
      fecha_pago: ch.fecha_pago || null,
      beneficiario: ch.beneficiario || null,
      concepto: ch.concepto || conceptoPorDefecto || null,
      banco: ch.banco || null,
      // Propio (de nuestra cuenta) o de tercero (lo libró otro: queda la deuda
      // con la empresa que lo aportó; ver utils/deudasDeChequesDeTerceros.js).
      origen: ch.origen === "tercero" ? "tercero" : "propio",
      cuenta_bancaria_id: ch.origen !== "tercero" && ch.cuenta_bancaria_id ? Number(ch.cuenta_bancaria_id) : null,
      librador: ch.origen === "tercero" ? (ch.librador || null) : null,
      librador_cuit: ch.origen === "tercero" ? (ch.librador_cuit || null) : null,
      cuenta_relacionada_id: ch.origen === "tercero" && ch.cuenta_relacionada_id ? Number(ch.cuenta_relacionada_id) : null,
      observaciones: ch.observaciones || null,
      // En un gasto en dólares: a qué cambio se entregó (utils/moneda.js).
      tipo_cambio: Number(ch.tipo_cambio) > 0 ? Number(ch.tipo_cambio) : null,
      // `estado` NO se toca acá: se cambia desde la pantalla de cheques, así
      // editar un gasto no revive un cheque ya pagado ni desanula uno anulado.
    };
    const existente = ch.id ? existentes.find((e) => e.id === Number(ch.id)) : null;

    // Editar el gasto no borra lo que la pantalla no manda. La de gastos de
    // casa central no trae la fecha de emisión, el beneficiario ni la fecha
    // de débito, y guardarla los dejaba en blanco: en Falube, cambiarle el
    // rubro a un gasto pagado con cheque le borró el débito del 28/04 al
    // cheque 16553576 (07/12/2026). La fecha de débito, como el estado, se
    // cambia desde Cheques o la conciliación: un cheque pagado no la pierde.
    if (existente) {
      for (const k of ["fecha_emision", "beneficiario"]) if (ch[k] === undefined) datos[k] = existente[k];
      if (ch.fecha_pago === undefined || (!ch.fecha_pago && existente.estado === "pagado")) datos.fecha_pago = existente.fecha_pago;
    }

    // Un cheque emitido antes de que llegara la factura: se engancha el que
    // ya existe (con sus datos del papel), no se crea otro.
    if (!existente && ch.vincular_cheque_id) {
      await vincularChequeSuelto(ch.vincular_cheque_id, {
        duenio, conceptoPorDefecto, transaction,
        // La parte de este gasto: el cheque puede pagar también otros.
        importe: Number(ch.importe) > 0 ? Number(ch.importe) : null,
      });
      continue;
    }

    // La parte de un cheque que ya está en otro gasto.
    if (!existente && ch.mismo_cheque_que_id) {
      const base = await Cheque.findByPk(Number(ch.mismo_cheque_que_id), { transaction });
      if (!base) throw new ChequeCompartidoError("El cheque con el que se quiere unir ya no existe.");
      if (Object.entries(duenio).every(([k, v]) => Number(base[k]) === Number(v))) {
        throw new ChequeCompartidoError(`El cheque N° ${base.numero} ya está cargado en este mismo gasto.`);
      }
      if (estaAnulado(base)) throw new ChequeCompartidoError(`El cheque N° ${base.numero} está anulado.`);
      const coincide =
        String(base.numero).trim() === datos.numero &&
        normBanco(base.banco) === normBanco(datos.banco) &&
        dia(base.fecha_vencimiento) === dia(datos.fecha_vencimiento);
      if (!coincide) {
        throw new ChequeCompartidoError(
          `Para que sea el mismo cheque tienen que coincidir el número, el banco y el vencimiento. ` +
          `El N° ${base.numero}${base.banco ? ` (${base.banco})` : ""} vence el ${fmtFecha(base.fecha_vencimiento)}.`
        );
      }

      if (!base.grupo_id) await base.update({ grupo_id: base.id }, { transaction });
      const parte = await Cheque.create({
        ...duenio, ...datos,
        grupo_id: base.grupo_id,
        // Es el mismo papel: si ya se pagó, esta parte también.
        estado: base.estado,
        fecha_pago: base.fecha_pago,
      }, { transaction });
      // Y si ya se debitó, esta factura también queda pagada.
      if (parte.estado === "pagado") {
        await registrarPagosDeCheque(parte, { fecha: parte.fecha_pago, transaction, soloEsta: true });
      }
      continue;
    }

    if (!permitirDuplicados) {
      const dup = await buscarDuplicado(
        { ...datos, excluirId: existente?.id, excluirGrupo: existente?.grupo_id },
        transaction
      );
      if (dup) throw new ChequeDuplicadoError(datos, await describirCheque(dup, transaction));
    }
    // Un cheque físico propio, nuevo o con otro número o cuenta: tiene que
    // ser de una chequera habilitada (utils/chequeras.js).
    const cambiaPapel = !existente || String(existente.numero).trim() !== datos.numero ||
      Number(existente.cuenta_bancaria_id || 0) !== Number(datos.cuenta_bancaria_id || 0);
    if (fisicos && datos.origen === "propio" && cambiaPapel) await verificarNumeroDeChequera(datos, transaction);

    // Este cheque paga además otros gastos que llegan después: lleva lo que
    // dice el papel, y lo que no es de este gasto queda sin asignar.
    const papel = Number(ch.importe_total) > 0 ? r2(Number(ch.importe_total)) : null;
    if (papel !== null && papel < Number(datos.importe) - 0.005) {
      throw new ChequeCompartidoError(
        `El cheque N° ${datos.numero} es de $${papel.toLocaleString("es-AR")}: la parte de este gasto no puede ser mayor.`
      );
    }
    if (papel !== null) {
      datos.importe_papel = papel;
      if (!existente?.tipo) datos.tipo = fisicos ? "cheque" : "echeq";
    }

    if (existente) {
      await existente.update(datos, { transaction }); // conserva `estado`
      if (papel !== null && !existente.grupo_id) await existente.update({ grupo_id: existente.id }, { transaction });
      // Si le corrigieron el número o el vencimiento, es el del papel: vale
      // para las otras facturas que paga el mismo cheque.
      const delPapel = Object.fromEntries(CAMPOS_DEL_CHEQUE.map((k) => [k, datos[k]]));
      await propagarAlGrupo(existente, delPapel, transaction);
    } else {
      const creado = await Cheque.create({ ...duenio, ...datos }, { transaction });
      if (papel !== null) await creado.update({ grupo_id: creado.id }, { transaction });
      // Si viene a reemplazar a uno rechazado, se enganchan: de lo contrario
      // el gasto quedaría valiendo el rechazado más el nuevo.
      if (ch.reemplaza_a_id) {
        await vincularReemplazo(creado, ch.reemplaza_a_id, { duenio, transaction });
      }
    }
  }

  const finales = await Cheque.findAll({ where: duenio, transaction });
  await recalcularSobrantes(
    [...new Set([...gruposAntes, ...finales.filter((c) => c.grupo_id && c.importe_papel).map((c) => c.grupo_id)])],
    { transaction }
  );
  return sumarImportes(finales);   // los anulados no cuentan
}

// Lo que paga cada cheque compartido: { grupo_id → resumen }. Solo los grupos
// con más de una parte viva (un grupo al que le borraron las otras facturas
// vuelve a ser un cheque común).
export async function resumenesDeGrupos(grupoIds, transaction) {
  const ids = [...new Set((grupoIds || []).filter(Boolean).map(Number))];
  const mapa = new Map();
  if (ids.length === 0) return mapa;

  const partes = await Cheque.findAll({ where: { grupo_id: { [Op.in]: ids } }, order: [["id", "ASC"]], transaction });
  const gastos = await Gasto.findAll({
    where: { id: { [Op.in]: [...new Set(partes.map((p) => p.gasto_id).filter(Boolean))] } }, transaction,
  });
  const admins = await GastoAdministrativo.findAll({
    where: { id: { [Op.in]: [...new Set(partes.map((p) => p.gasto_admin_id).filter(Boolean))] } }, transaction,
  });
  const obras = await Obra.findAll({
    where: { id: { [Op.in]: [...new Set(gastos.map((g) => g.obra_id).filter(Boolean))] } }, transaction, paranoid: false,
  });
  const gPor = new Map(gastos.map((g) => [g.id, g]));
  const aPor = new Map(admins.map((g) => [g.id, g]));
  const oPor = new Map(obras.map((o) => [o.id, o]));

  for (const id of ids) {
    const suyas = partes.filter((p) => p.grupo_id === id);
    if (suyas.length < 2) continue;
    mapa.set(id, {
      grupo_id: id,
      numero: suyas[0].numero,
      banco: suyas[0].banco,
      fecha_vencimiento: suyas[0].fecha_vencimiento,
      total: sumarImportes(suyas),
      facturas: suyas.length,
      partes: suyas.map((p) => {
        const g = p.gasto_id ? gPor.get(p.gasto_id) : aPor.get(p.gasto_admin_id);
        return {
          cheque_id: p.id,
          importe: Number(p.importe),
          estado: p.estado,
          gasto_id: p.gasto_id, gasto_admin_id: p.gasto_admin_id,
          descripcion: g?.descripcion || null,
          proveedor: g?.proveedor || null,
          nro_comprobante: g?.nro_comprobante || null,
          obra: p.gasto_id ? oPor.get(g?.obra_id)?.nombre || null : "Administración",
        };
      }),
    });
  }
  return mapa;
}

// Une las partes de cada cheque compartido en UN cheque por el total. Es lo
// que tiene que ver quien mira el banco: el extracto debita $1.000.000, no
// $700.000 y $300.000. Lo usan la conciliación y el aviso de WhatsApp. No toca
// la base: recibe cheques ya leídos.
export function unirCompartidos(cheques) {
  const salida = [];
  const porGrupo = new Map();
  for (const c of cheques || []) {
    const ch = typeof c?.toJSON === "function" ? c.toJSON() : { ...c };
    if (!ch.grupo_id) {
      salida.push({ ...ch, partes: [ch], compartido: false });
      continue;
    }
    let g = porGrupo.get(ch.grupo_id);
    if (!g) {
      // El id es el de la primera parte que aparece: engancharlo marca el
      // grupo entero (ver propagarAlGrupo).
      g = { ...ch, partes: [] };
      porGrupo.set(ch.grupo_id, g);
      salida.push(g);
    }
    g.partes.push(ch);
  }
  for (const g of porGrupo.values()) {
    const vigentes = g.partes.filter((p) => !estaAnulado(p));
    g.importe = vigentes.reduce((s, p) => s + Number(p.importe || 0), 0);
    g.estado = vigentes.length ? vigentes[0].estado : ANULADO;
    g.compartido = g.partes.length > 1;
  }
  return salida;
}

// Traduce los errores de cheques a una respuesta HTTP; devuelve true si lo manejó.
export function responderSiDuplicado(res, err) {
  if (err instanceof ChequeraError || err instanceof VinculoChequeError) {
    res.status(400).json({ message: err.message, codigo: err.codigo });
    return true;
  }
  if (err instanceof ChequeDuplicadoError) {
    res.status(409).json({ message: err.message, codigo: err.codigo, cheque_existente: err.existente || null });
    return true;
  }
  if (err instanceof ChequeCompartidoError) {
    res.status(400).json({ message: err.message, codigo: "CHEQUE_COMPARTIDO_INVALIDO" });
    return true;
  }
  return false;
}
