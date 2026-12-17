// ── Saldo a favor con un proveedor ───────────────────────────────────────
// A veces los cheques de una factura se hacen por más de lo que dice la
// factura. Antes el sistema no dejaba guardarla ("no se puede pagar de más")
// y la contadora quedaba trabada. Ahora la diferencia queda a favor de la
// empresa con ese proveedor. Lo definió un socio:
//   - el gasto vale lo que se pagó: todo lo que salió es costo. El IVA sigue
//     siendo el de la factura. El gasto guarda la diferencia en `saldo_a_favor`;
//   - ese saldo se usa para pagar otra factura del mismo proveedor (un pago
//     con medio "saldo_a_favor", que no mueve la caja y no vuelve a ser costo:
//     ya lo fue en la primera factura), o el proveedor lo devuelve en plata
//     (entra a la caja como recupero).
// Si los pagos quedan cortos no cambia nada: lo que falta es saldo del gasto,
// se le sigue debiendo al proveedor.
//
// El saldo no se guarda: sale de sumar lo que dejaron los gastos y restar lo
// usado (models/UsoSaldoAFavor.js). Así, corregir un gasto lo corrige solo.

import { Op } from "sequelize";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import UsoSaldoAFavor from "../models/UsoSaldoAFavor.js";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import { imputacionesDe, calcularSaldo, enChequesPendientes, partesContadoDe, resumirContado } from "./pagos.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const soloDigitos = (v) => String(v ?? "").replace(/\D/g, "");
const nombreNormalizado = (s) =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const pesos = (n) => `$${Number(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// El mismo proveedor: el mismo CUIT; sin CUIT, el mismo nombre (sin
// mayúsculas ni acentos). Sin ninguno de los dos no hay con quién tener saldo.
export function claveProveedor({ cuit, proveedor } = {}) {
  const c = soloDigitos(cuit);
  if (c.length === 11) return `cuit:${c}`;
  const n = nombreNormalizado(proveedor);
  return n ? `nombre:${n}` : null;
}

export class SaldoAFavorError extends Error {
  constructor(message, status = 409, codigo = "SALDO_A_FAVOR") {
    super(message);
    this.status = status;
    this.codigo = codigo;
  }
}
export function responderSiSaldoAFavor(res, err) {
  if (!(err instanceof SaldoAFavorError)) return false;
  res.status(err.status).json({ message: err.message, codigo: err.codigo });
  return true;
}

/**
 * El saldo a favor de cada proveedor: lo que dejaron los gastos, lo que se
 * usó en otras facturas, lo que devolvió y lo que queda.
 * Con `clave`, solo ese proveedor (o null si no tiene nada).
 */
export async function saldosAFavor({ clave = null, transaction } = {}) {
  const atributos = ["id", "fecha", "proveedor", "cuit", "saldo_a_favor", "descripcion", "nro_comprobante"];
  const [gastos, admin, usos] = await Promise.all([
    Gasto.findAll({ where: { saldo_a_favor: { [Op.gt]: 0 } }, attributes: [...atributos, "obra_id"], transaction }),
    GastoAdministrativo.findAll({ where: { saldo_a_favor: { [Op.gt]: 0 } }, attributes: atributos, transaction }),
    UsoSaldoAFavor.findAll({ order: [["fecha", "ASC"], ["id", "ASC"]], transaction }),
  ]);

  const porClave = new Map();
  const de = (k, proveedor, cuit) => {
    if (!porClave.has(k)) {
      porClave.set(k, { clave: k, proveedor: proveedor || null, cuit: soloDigitos(cuit) || null,
        generado: 0, aplicado: 0, devuelto: 0, disponible: 0, origenes: [], usos: [] });
    }
    const s = porClave.get(k);
    if (!s.proveedor && proveedor) s.proveedor = proveedor;
    if (!s.cuit && soloDigitos(cuit)) s.cuit = soloDigitos(cuit);
    return s;
  };
  const sumarOrigen = (g, tipo) => {
    const k = claveProveedor(g);
    if (!k || (clave && k !== clave)) return;
    const s = de(k, g.proveedor, g.cuit);
    s.generado = r2(s.generado + Number(g.saldo_a_favor));
    s.origenes.push({ tipo, id: g.id, fecha: g.fecha, descripcion: g.descripcion,
      nro_comprobante: g.nro_comprobante, importe: r2(g.saldo_a_favor) });
  };
  for (const g of gastos) sumarOrigen(g, "gasto");
  for (const g of admin) sumarOrigen(g, "gasto_admin");
  for (const u of usos) {
    const k = claveProveedor(u);
    if (!k || (clave && k !== clave)) continue;
    const s = de(k, u.proveedor, u.cuit);
    if (u.tipo === "aplicado") s.aplicado = r2(s.aplicado + Number(u.importe));
    else s.devuelto = r2(s.devuelto + Number(u.importe));
    s.usos.push({ id: u.id, tipo: u.tipo, fecha: u.fecha, importe: r2(u.importe), pago_id: u.pago_id,
      medio: u.medio, observaciones: u.observaciones });
  }
  for (const s of porClave.values()) s.disponible = r2(s.generado - s.aplicado - s.devuelto);

  if (clave) return porClave.get(clave) || null;
  return [...porClave.values()].sort((a, b) => b.disponible - a.disponible);
}

// Lo que queda a favor con el proveedor de un gasto (0 si no hay nada).
export async function disponibleDe(datos, transaction) {
  const k = claveProveedor(datos);
  if (!k) return 0;
  const s = await saldosAFavor({ clave: k, transaction });
  return s ? s.disponible : 0;
}

// Corregir o borrar el gasto que dejó el saldo no puede dejar en menos lo que
// ya se usó: primero hay que deshacer el pago (o la devolución) que lo usó.
export async function verificarQueAlcanza(datosDeProveedores, transaction) {
  const claves = [...new Set(datosDeProveedores.map(claveProveedor).filter(Boolean))];
  for (const k of claves) {
    const s = await saldosAFavor({ clave: k, transaction });
    if (s && s.disponible < -0.01) {
      throw new SaldoAFavorError(
        `Del saldo a favor con ${s.proveedor || "el proveedor"} ya se usaron ${pesos(s.aplicado + s.devuelto)} ` +
        `y con este cambio quedaría ${pesos(s.generado)}. Primero hay que borrar el pago o la devolución que lo usó.`
      );
    }
  }
}

// Lo que los pagos pasan la factura. `acepta` es la confirmación de la
// contadora: sin ella, pagar de más sigue sin dejarse (casi siempre es un error
// de tipeo, y el mensaje le dice cómo seguir si no lo es).
export function excesoSobre(base, pagado) {
  const exceso = r2(Number(pagado) - Number(base));
  return exceso > 0.01 ? exceso : 0;
}

export function mensajePagoDeMas(base, pagado, queEs = "la factura") {
  const comoSeguir = "Si es así, marcá que la diferencia queda a favor de la empresa con el proveedor y se guarda; " +
    "ese saldo se usa en otra factura suya o el proveedor lo devuelve. Si en realidad se pagó menos (el neto, con " +
    "la nota de crédito ya descontada), primero corregí el pago en Registrar pago → Pagos cargados y después guardá.";
  // Una nota de crédito que cubre toda la factura (una póliza que se anula).
  if (Number(base) <= 0.01) {
    const pasa = Number(base) < -0.01 ? ` y la pasan por ${pesos(-base)}` : "";
    const pagadoYa = Number(pagado) > 0.01 ? ` Ya se habían pagado ${pesos(pagado)}.` : "";
    return `Las notas de crédito cubren toda la factura${pasa}.${pagadoYa} Quedan ${pesos(r2(pagado - base))} ` +
      `a favor de la empresa. ${comoSeguir}`;
  }
  return `${queEs.charAt(0).toUpperCase() + queEs.slice(1)} es de ${pesos(base)} y lo pagado suma ${pesos(pagado)}: ` +
    `se pasa ${pesos(r2(pagado - base))}. ${comoSeguir}`;
}

// Lo pagado o comprometido por un comprobante: los pagos vivos (confirmados o
// previstos) más los cheques entregados sin debitar. Es la misma cuenta que la
// regla de oro. Un cheque rechazado no cuenta: no pagó nada.
export async function pagadoDe(duenio, transaction) {
  const s = calcularSaldo(0, await imputacionesDe(duenio, transaction));
  return r2(s.cubierto + (await enChequesPendientes(duenio, { transaction })));
}

/**
 * Deja el gasto valiendo su comprobante (`base`) más lo pagado de más, si la
 * contadora confirmó que queda a favor con el proveedor. Mira TODO lo pagado,
 * no solo lo cargado en el alta: una póliza pagada y después anulada con una
 * nota de crédito por el total deja a favor lo que se había pagado.
 * Sin confirmar, pasarse no se deja (`estricto`) o se deja el monto en el
 * comprobante para que lo frene la regla de oro.
 */
export async function fijarSaldoAFavor({ gasto, campoMonto, duenio, base, acepta, estricto = true, transaction }) {
  const pagado = await pagadoDe(duenio, transaction);
  const exceso = excesoSobre(base, pagado);
  if (exceso && !acepta && estricto) {
    throw new SaldoAFavorError(mensajePagoDeMas(base, pagado), 400, "PAGA_DE_MAS");
  }
  const saldo = exceso && acepta ? exceso : null;
  await gasto.update({ [campoMonto]: r2(Number(base) + (saldo || 0)), saldo_a_favor: saldo }, { transaction });
  return saldo;
}

// ── Pagar dos veces lo mismo al corregir un gasto ─────────────────────────
const MEDIO_PAGO = { transferencia: "transferencia", efectivo: "efectivo", debito_automatico: "débito automático",
  cheque: "cheque", echeq: "echeq", saldo_a_favor: "saldo a favor", tarjeta: "tarjeta" };

/**
 * Los pagos de un gasto registrados aparte de su carga: desde Registrar pago,
 * los de la carga de una planilla, el saldo a favor usado, lo que pagó un socio.
 * No son lo pagado en el momento (origen "contado", que el formulario muestra
 * en «Ya está pagado») ni el pago de un cheque debitado (el cheque está en el
 * formulario). La pantalla los muestra al corregir el gasto.
 */
export async function pagosAparte(duenio, transaction) {
  const [campo, id] = Object.entries(duenio)[0];
  return (await pagosAparteDe(campo, [id], transaction)).get(id) || [];
}

// Lo mismo para muchos gastos de una (la lista de gastos de la oficina):
// Map id → pagos. `campo`: "gasto_id" o "gasto_admin_id".
export async function pagosAparteDe(campo, ids, transaction) {
  const mapa = new Map();
  if (!ids || !ids.length) return mapa;
  const imputaciones = await PagoImputacion.findAll({
    where: { [campo]: { [Op.in]: ids } },
    include: [{
      model: Pago, as: "pago", required: true,
      where: { estado: { [Op.ne]: "anulado" }, cheque_id: null, origen: { [Op.notIn]: ["contado", "cheque"] } },
    }],
    transaction,
  });
  for (const i of imputaciones) {
    const id = i[campo];
    if (!mapa.has(id)) mapa.set(id, []);
    mapa.get(id).push({
      pago_id: i.pago_id, importe: r2(i.importe), medio: i.pago.medio, estado: i.pago.estado,
      fecha: String(i.pago.fecha).slice(0, 10), detalle: i.pago.observaciones || i.pago.referencia || null,
      // Lo que pagó un socio, otra empresa o la caja de un socio se elige en
      // «¿Quién lo pagó?», no en «Ya está pagado».
      quien: i.pago.socio_id || i.pago.rendicion_id ? "socio" : i.pago.pagado_por_tercero ? "otra_empresa" : i.pago.caja_id ? "caja" : null,
    });
  }
  for (const lista of mapa.values()) lista.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.pago_id - b.pago_id);
  return mapa;
}

/**
 * Al corregir un gasto, «Ya está pagado» no puede volver a pagar lo que ya
 * estaba pagado aparte. El formulario solo conoce lo pagado en el momento:
 * en un gasto pagado desde Registrar pago, o cargado desde la planilla, tildar
 * «Ya está pagado» proponía pagar el total otra vez. El gasto quedaba al doble,
 * con la mitad a favor del proveedor después de un «¿Dejar la diferencia a
 * favor?» que nadie entendía (Aylen, Falube, 16/12/2026: Punto Noa, dos veces
 * en 15 minutos, y terminó borrando y cargando el gasto de nuevo).
 * Se rechaza solo si esta corrección agregó plata pagada en el momento y con
 * eso el gasto se pasa: lo que ya estaba pagado de más no lo frena.
 * Se llama después de sincronizar los pagos, así no cuenta el pago de un socio
 * que la corrección acaba de sacar.
 */
export async function verificarQueNoSePagaDosVeces({ duenio, base, contadoAntes = 0, transaction }) {
  const contadoAhora = resumirContado(await partesContadoDe(duenio, transaction)).monto;
  const agregado = r2(contadoAhora - (Number(contadoAntes) || 0));
  if (!(agregado > 0.01)) return;
  if (!excesoSobre(base, await pagadoDe(duenio, transaction))) return;
  const aparte = await pagosAparte(duenio, transaction);
  const totalAparte = r2(aparte.reduce((s, p) => s + p.importe, 0));
  if (!(totalAparte > 0.01)) return;
  const fecha = (f) => f.split("-").reverse().join("/");
  const cuales = aparte.slice(0, 3).map((p) => `${MEDIO_PAGO[p.medio] || p.medio} del ${fecha(p.fecha)} por ${pesos(p.importe)}` +
    (p.detalle ? ` («${String(p.detalle).slice(0, 60)}»)` : "")).join("; ") + (aparte.length > 3 ? `; y ${aparte.length - 3} más` : "");
  throw new SaldoAFavorError(
    `Este gasto ya tiene ${pesos(totalAparte)} pagados aparte: ${cuales}. ` +
    `Lo que se marcó en «Ya está pagado» (${pesos(agregado)}) sería pagarlo otra vez. ` +
    "Si se pagó de otra forma, primero borrá ese pago desde 💳 Pagos del gasto y después marcá «Ya está pagado»; " +
    "si no, destildá «Ya está pagado» y guardá.",
    400, "YA_PAGADO");
}
