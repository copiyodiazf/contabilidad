// Los asientos que el sistema arma solo.
//
// Sin esto, el libro diario sería una pantalla más para cargar a mano, y nadie
// va a tipear dos veces la misma información. El valor está en que el gasto
// que ya se cargó una vez se convierta en asiento sin que nadie lo vuelva a
// tocar.
//
// ── Qué se devenga y qué se paga ─────────────────────────────────────────
//
// Son DOS asientos distintos y es la confusión más cara de este módulo:
//
//   El GASTO devenga: nace el costo y nace la deuda con el proveedor.
//      5.1.1.03 Materiales          100  (debe)
//      2.1.1.01 Proveedores               100  (haber)
//
//   El PAGO cancela: se va la plata y se muere la deuda.
//      2.1.1.01 Proveedores         100  (debe)
//      1.1.1.02 Banco                     100  (haber)
//
// Un solo asiento que mande el gasto directo contra el banco parece más simple
// y esconde toda la deuda con proveedores: el balance mostraría pasivo cero
// aunque la empresa deba treinta millones.
//
// ── Idempotencia ─────────────────────────────────────────────────────────
//
// Cada asiento guarda de dónde salió (origen_tipo + origen_id). Regenerar un
// período busca primero si ese origen ya tiene asiento vivo y lo saltea. Sin
// eso, apretar dos veces "generar" duplicaría el libro entero.

import { Op } from "sequelize";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Cheque from "../models/Cheque.js";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import Certificado from "../models/Certificado.js";
import Obra from "../models/Obra.js";
import CuentaContable from "../models/CuentaContable.js";
import AsientoContable from "../models/AsientoContable.js";
import AsientoPartida from "../models/AsientoPartida.js";
import InversionFinanciera from "../models/InversionFinanciera.js";
import BienUso from "../models/BienUso.js";
import MovimientoSocio from "../models/MovimientoSocio.js";
import Socio from "../models/Socio.js";
import { estaAnulado } from "./cheques.js";
import { ejercicioDe, revisarAsiento } from "./contabilidad.js";
import { discriminaIva } from "./iva.js";
import { hoyArgentina } from "./fechas.js";
import { sembrarPlanDeCuentas } from "./planDeCuentasSeed.js";
import { IMPUESTOS_A_CUENTA } from "./clasificacionGasto.js";
import {
  tieneTasa, diasEntre, estadoBien, depreciacionPorMes, finDeMes, desgloseRescates,
} from "./inversiones.js";
import { rescatesPorInversion } from "./rescatesInversion.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

// El tipo de gasto de la obra contra su cuenta de costo.
const CUENTA_POR_TIPO = {
  mano_obra: "costo_mano_obra",
  materiales: "costo_materiales",
  equipos: "costo_equipos",
  gastos_generales: "costo_gastos_generales",
  // Gasto administrativo de una obra: gasto de administración, imputado a la obra.
  administrativos: "gastos_administracion",
  // Un bien de uso no es costo del mes: va al activo.
  inversiones: "bienes_de_uso",
};

// La forma de pago contra la cuenta por la que sale (o se debe) la plata.
const CUENTA_POR_FORMA_PAGO = {
  efectivo: "caja",
  transferencia: "banco",
  debito_automatico: "banco",
  cheque: "cheques_a_pagar",
  echeq: "cheques_a_pagar",
};

/** Busca las cuentas por su clave. Devuelve un Map clave → cuenta. */
/**
 * Las partidas de un gasto: costo al debe, deuda al haber.
 *
 * Si el comprobante da crédito fiscal (factura A o M), el IVA NO es costo: es
 * un crédito contra el fisco. Entonces el costo va por el NETO, el IVA a su
 * cuenta, y la deuda con el proveedor por el TOTAL, que es lo que se le paga.
 *
 *   Materiales         100.000      |
 *   IVA crédito fiscal  21.000      |
 *   Proveedores                     | 121.000
 *
 * Sin eso, el crédito del mes no aparece en ningún lado del libro y el costo
 * queda inflado en un 21%.
 */
function partidasDeGasto({ g, monto, cuentaCosto, cuentaDeuda, claves, obraId, detalleCosto, detalleDeuda }) {
  const iva = discriminaIva(g.tipo_comprobante) ? r2(g.iva) : 0;
  const base = obraId ? { obra_id: obraId } : {};

  if (iva > 0 && iva < monto) {
    const cuentaIva = cuenta(claves, "iva_credito");
    return [
      { cuenta_id: cuentaCosto.id, debe: r2(monto - iva), haber: 0, ...base, detalle: detalleCosto },
      { cuenta_id: cuentaIva.id, debe: iva, haber: 0, ...base,
        detalle: g.nro_comprobante ? `Factura ${g.tipo_comprobante} ${g.nro_comprobante}` : null },
      { cuenta_id: cuentaDeuda.id, debe: 0, haber: monto, ...base, detalle: detalleDeuda },
    ];
  }
  return [
    { cuenta_id: cuentaCosto.id, debe: monto, haber: 0, ...base, detalle: detalleCosto },
    { cuenta_id: cuentaDeuda.id, debe: 0, haber: monto, ...base, detalle: detalleDeuda },
  ];
}

export async function cuentasPorClave(transaction) {
  const cuentas = await CuentaContable.findAll({
    where: { clave_sistema: { [Op.ne]: null } },
    transaction,
  });
  return new Map(cuentas.map((c) => [c.clave_sistema, c]));
}

// Error de configuración, no de datos: falta una cuenta que el automatismo
// necesita. Se distingue porque se arregla en el plan, no en el gasto.
export class FaltaCuentaError extends Error {
  constructor(clave) {
    super(
      `Falta la cuenta con clave "${clave}" en el plan de cuentas. ` +
        `Los asientos automáticos la necesitan. Volvé a sembrar el plan o creala a mano.`
    );
    this.name = "FaltaCuentaError";
    this.status = 409;
    this.clave = clave;
  }
}

function cuenta(mapa, clave) {
  const c = mapa.get(clave);
  if (!c) throw new FaltaCuentaError(clave);
  return c;
}

/**
 * ¿El asiento sigue diciendo lo mismo que su origen?
 *
 * Se compara la fecha y los renglones (cuenta, debe y haber). El detalle de
 * texto no cuenta: que alguien corrija la descripción de un gasto no cambia
 * la plata, y rehacer el asiento por eso sería ruido.
 */
async function coincideConElOrigen(asiento, { fecha, partidas, transaction }) {
  if (String(asiento.fecha).slice(0, 10) !== String(fecha).slice(0, 10)) return false;
  const actuales = await AsientoPartida.findAll({
    where: { asiento_id: asiento.id },
    order: [["orden", "ASC"]],
    transaction,
  });
  if (actuales.length !== partidas.length) return false;
  const clave = (p) => `${Number(p.cuenta_id)}|${r2(p.debe || 0)}|${r2(p.haber || 0)}`;
  const enElLibro = actuales.map(clave).sort();
  const comoDeberia = partidas.map(clave).sort();
  return enElLibro.every((x, i) => x === comoDeberia[i]);
}

/**
 * Crea un asiento si su origen no tiene uno vivo todavía.
 *
 * Devuelve { creado: false, motivo: "ya_existe" } en vez de tirar: regenerar
 * un período es una operación normal, no un error.
 *
 * Si ya hay asiento pero el origen cambió (se corrigió el monto de un gasto,
 * por ejemplo), un BORRADOR se rehace —todavía no es libro— y un CONFIRMADO
 * se deja quieto y se avisa: un libro que se reescribe solo no es un libro.
 */
export async function crearSiFalta({
  origenTipo, origenId, fecha, descripcion, partidas, obraId = null,
  usuarioId = null, transaction,
}) {
  const yaHay = await AsientoContable.findOne({
    where: {
      origen_tipo: origenTipo,
      origen_id: origenId,
      estado: { [Op.ne]: "reversado" },
    },
    transaction,
  });

  if (yaHay) {
    if (await coincideConElOrigen(yaHay, { fecha, partidas, transaction })) {
      return { creado: false, motivo: "ya_existe", asiento: yaHay };
    }
    if (yaHay.estado === "borrador") {
      await AsientoPartida.destroy({ where: { asiento_id: yaHay.id }, transaction });
      await yaHay.update(
        { fecha, ejercicio: ejercicioDe(fecha), descripcion, obra_id: obraId },
        { transaction }
      );
      for (const [i, p] of partidas.entries()) {
        await AsientoPartida.create({
          asiento_id: yaHay.id, cuenta_id: p.cuenta_id,
          debe: r2(p.debe || 0), haber: r2(p.haber || 0),
          detalle: p.detalle || null, obra_id: p.obra_id ?? obraId, orden: i,
        }, { transaction });
      }
      return { creado: false, motivo: "actualizado", asiento: yaHay };
    }
    return { creado: false, motivo: "desincronizado", asiento: yaHay };
  }

  // Se revisa igual que un asiento manual. Un automatismo con un bug no puede
  // tener permiso para meter un asiento desbalanceado en el libro.
  const ids = [...new Set(partidas.map((p) => Number(p.cuenta_id)))];
  const cuentas = new Map(
    (await CuentaContable.findAll({ where: { id: ids }, transaction })).map((c) => [c.id, c])
  );
  const revision = revisarAsiento(partidas, cuentas);
  if (!revision.valido) {
    return { creado: false, motivo: "invalido", errores: revision.errores };
  }

  const asiento = await AsientoContable.create({
    ejercicio: ejercicioDe(fecha),
    fecha,
    descripcion,
    estado: "borrador",
    tipo: "automatico",
    origen_tipo: origenTipo,
    origen_id: origenId,
    obra_id: obraId,
    creado_por_id: usuarioId,
  }, { transaction });

  for (const [i, p] of partidas.entries()) {
    await AsientoPartida.create({
      asiento_id: asiento.id,
      cuenta_id: p.cuenta_id,
      debe: r2(p.debe || 0),
      haber: r2(p.haber || 0),
      detalle: p.detalle || null,
      obra_id: p.obra_id ?? obraId,
      orden: i,
    }, { transaction });
  }

  return { creado: true, asiento };
}

// Los modelos de donde sale cada tipo de asiento automático, para poder
// preguntar si el comprobante que lo originó todavía existe.
const MODELO_POR_ORIGEN = {
  gasto: Gasto,
  gasto_admin: GastoAdministrativo,
  pago: Pago,
  certificado: Certificado,
  movimiento_socio: MovimientoSocio,
};

/**
 * Asientos cuyo comprobante se borró (fue a la papelera o se eliminó).
 *
 * El generador recorre los comprobantes que existen, así que a estos no los
 * visita nunca: el asiento queda vivo en el libro sosteniendo un gasto que ya
 * no está, y el balance sigue contándolo. El costo de la obra, en cambio, baja
 * enseguida — los dos números dejan de coincidir y nadie se entera.
 *
 * Un BORRADOR se va con su comprobante. Un CONFIRMADO no se toca: se avisa,
 * porque sacarlo del libro es reversarlo, y eso lleva fecha y motivo.
 */
async function limpiarAsientosHuerfanos({ desde, hasta, resumen, transaction }) {
  const asientos = await AsientoContable.findAll({
    where: {
      fecha: { [Op.between]: [desde, hasta] },
      tipo: "automatico",
      estado: { [Op.ne]: "reversado" },
      origen_tipo: { [Op.in]: Object.keys(MODELO_POR_ORIGEN) },
    },
    transaction,
  });

  if (!asientos.length) return;

  // Cuáles de esos comprobantes siguen vivos: una consulta por tipo, no una
  // por asiento. paranoid:false a propósito, para ver también los que están
  // en la papelera: un gasto en la papelera tampoco tiene que estar en el libro.
  const vivos = new Map(); // "tipo#id" → true
  for (const [tipo, Modelo] of Object.entries(MODELO_POR_ORIGEN)) {
    const ids = [...new Set(asientos.filter((a) => a.origen_tipo === tipo).map((a) => a.origen_id))];
    if (!ids.length) continue;
    const filas = await Modelo.findAll({
      where: { id: { [Op.in]: ids } },
      attributes: ["id", "deletedAt"],
      paranoid: false,
      transaction,
    });
    for (const f of filas) if (!f.deletedAt) vivos.set(`${tipo}#${f.id}`, true);
  }

  const BUCKET_POR_ORIGEN = {
    gasto: "gastos", gasto_admin: "gastos_admin", pago: "pagos",
    certificado: "certificados", movimiento_socio: "socios",
  };

  for (const a of asientos) {
    if (vivos.has(`${a.origen_tipo}#${a.origen_id}`)) continue;
    const bucket = resumen[BUCKET_POR_ORIGEN[a.origen_tipo]];
    if (!bucket) continue;

    if (a.estado === "borrador") {
      await AsientoPartida.destroy({ where: { asiento_id: a.id }, transaction });
      await a.destroy({ transaction });
      bucket.huerfanos_borrados = (bucket.huerfanos_borrados || 0) + 1;
    } else {
      bucket.desincronizados = (bucket.desincronizados || 0) + 1;
      bucket.problemas.push(
        `Asiento #${a.id} (${a.fecha}): el comprobante que lo originó se borró, pero el asiento está ` +
        `confirmado y sigue en el libro. Reversalo para sacarlo.`
      );
    }
  }
}

/**
 * Genera los asientos de un período.
 *
 * @param {String} desde  YYYY-MM-DD
 * @param {String} hasta  YYYY-MM-DD
 */
export async function generarPeriodo({ desde, hasta, usuarioId = null, transaction = null }) {
  // Si el plan ya está cargado, se completan las cuentas que se agregaron
  // después (inversiones, depreciación...). No pisa nada de lo que haya.
  if ((await CuentaContable.count({ transaction })) > 0) await sembrarPlanDeCuentas({ transaction });
  const claves = await cuentasPorClave(transaction);
  const vacio = () => ({ creados: 0, existentes: 0, actualizados: 0, desincronizados: 0, problemas: [] });
  const resumen = {
    gastos: vacio(), gastos_admin: vacio(), pagos: vacio(), certificados: vacio(),
    inversiones: vacio(), depreciacion: vacio(), socios: vacio(),
  };

  await limpiarAsientosHuerfanos({ desde, hasta, resumen, transaction });
  await generarGastosDeObra({ desde, hasta, claves, resumen, usuarioId, transaction });
  await generarGastosAdmin({ desde, hasta, claves, resumen, usuarioId, transaction });
  await generarPagos({ desde, hasta, claves, resumen, usuarioId, transaction });
  await generarCertificados({ desde, hasta, claves, resumen, usuarioId, transaction });
  await generarInversiones({ desde, hasta, claves, resumen, usuarioId, transaction });
  await generarDepreciaciones({ desde, hasta, claves, resumen, usuarioId, transaction });
  await generarSocios({ desde, hasta, claves, resumen, usuarioId, transaction });

  resumen.total_creados = Object.values(resumen)
    .filter((v) => v && typeof v === "object" && "creados" in v)
    .reduce((s, v) => s + v.creados, 0);
  resumen.total_existentes = Object.values(resumen)
    .filter((v) => v && typeof v === "object" && "existentes" in v)
    .reduce((s, v) => s + v.existentes, 0);
  // Un asiento en borrador que cambió se rehace solo; uno confirmado no se
  // toca y hay que reversarlo a mano. Los dos números van al resumen para que
  // la pantalla pueda decirlo.
  resumen.total_actualizados = Object.values(resumen)
    .filter((v) => v && typeof v === "object" && "actualizados" in v)
    .reduce((s, v) => s + (v.actualizados || 0), 0);
  resumen.total_desincronizados = Object.values(resumen)
    .filter((v) => v && typeof v === "object" && "desincronizados" in v)
    .reduce((s, v) => s + (v.desincronizados || 0), 0);
  resumen.total_huerfanos_borrados = Object.values(resumen)
    .filter((v) => v && typeof v === "object")
    .reduce((s, v) => s + (v.huerfanos_borrados || 0), 0);

  return resumen;
}

// ── Gastos de obra: nace el costo y nace la deuda ────────────────────────
async function generarGastosDeObra({ desde, hasta, claves, resumen, usuarioId, transaction }) {
  const gastos = await Gasto.findAll({
    where: { fecha: { [Op.between]: [desde, hasta] } },
    include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
    transaction,
  });

  for (const g of gastos) {
    const claveCosto = CUENTA_POR_TIPO[g.tipo];
    if (!claveCosto) {
      resumen.gastos.problemas.push(`Gasto ${g.id}: tipo "${g.tipo}" sin cuenta asignada.`);
      continue;
    }

    // El subcontratista tiene su propia cuenta de costo y su propia deuda: es
    // otra relación comercial, y mezclarla con proveedores esconde cuánto se
    // le debe a cada uno.
    const esSubcontrato = g.tipo === "mano_obra" && g.subtipo === "subcontratista";
    const aCuenta = IMPUESTOS_A_CUENTA[g.a_cuenta_impuesto];
    const cuentaCosto = cuenta(claves, aCuenta ? aCuenta.cuenta : esSubcontrato ? "costo_subcontratos" : claveCosto);
    const cuentaDeuda = cuenta(claves, esSubcontrato ? "subcontratistas" : "proveedores");

    const monto = r2(g.monto_total);
    if (monto <= 0) continue;

    const r = await crearSiFalta({
      origenTipo: "gasto", origenId: g.id, fecha: g.fecha,
      descripcion:
        `${g.descripcion || "Gasto"} — ${g.obra?.nombre || "obra " + g.obra_id}`.slice(0, 500),
      obraId: g.obra_id, usuarioId, transaction,
      partidas: partidasDeGasto({
        g, monto, cuentaCosto, cuentaDeuda, claves, obraId: g.obra_id,
        detalleCosto: g.descripcion || null, detalleDeuda: g.proveedor || null,
      }),
    });

    contar(r, resumen.gastos, `Gasto ${g.id}`);
  }
}

// ── Gastos administrativos: costo de estructura, NO de obra ──────────────
async function generarGastosAdmin({ desde, hasta, claves, resumen, usuarioId, transaction }) {
  const gastos = await GastoAdministrativo.findAll({
    where: { fecha: { [Op.between]: [desde, hasta] } },
    transaction,
  });

  const cuentaGasto = cuenta(claves, "gastos_administracion");
  const cuentaDeuda = cuenta(claves, "proveedores");

  for (const g of gastos) {
    const monto = r2(g.monto_total ?? g.monto);
    if (monto <= 0) continue;

    // A propósito NO se imputan a una obra: son de estructura. El reparto
    // entre obras lo hace el prorrateo, que es un informe de gestión, no un
    // asiento — prorratear en el libro obligaría a reversar y rehacer los
    // asientos cada vez que cambia el criterio de reparto.
    const r = await crearSiFalta({
      origenTipo: "gasto_admin", origenId: g.id, fecha: g.fecha,
      descripcion: `${g.descripcion || "Gasto administrativo"}`.slice(0, 500),
      usuarioId, transaction,
      partidas: partidasDeGasto({
        g, monto, cuentaDeuda, claves, obraId: null,
        // Un bien de uso de la oficina va al activo, no a gastos de administración;
        // una retención, percepción o anticipo, a su saldo a favor.
        cuentaCosto: g.a_cuenta_impuesto && IMPUESTOS_A_CUENTA[g.a_cuenta_impuesto]
          ? cuenta(claves, IMPUESTOS_A_CUENTA[g.a_cuenta_impuesto].cuenta)
          : g.categoria === "inversiones" ? cuenta(claves, "bienes_de_uso") : cuentaGasto,
        detalleCosto: g.categoria || null, detalleDeuda: g.proveedor || null,
      }),
    });

    contar(r, resumen.gastos_admin, `Gasto admin ${g.id}`);
  }
}

// ── Pagos: se va la plata y se muere la deuda ────────────────────────────
async function generarPagos({ desde, hasta, claves, resumen, usuarioId, transaction }) {
  const pagos = await Pago.findAll({
    where: {
      fecha: { [Op.between]: [desde, hasta] },
      // Solo los confirmados: un pago previsto es una intención, y una
      // intención no mueve plata ni cancela una deuda.
      estado: "confirmado",
    },
    include: [{
      model: PagoImputacion, as: "imputaciones",
      include: [
        { model: Gasto, as: "gasto", required: false, attributes: ["id", "tipo", "subtipo"] },
        { model: GastoAdministrativo, as: "gastoAdmin", required: false, attributes: ["id"] },
      ],
    }],
    transaction,
  });

  for (const p of pagos) {
    // El pago guarda `importe` y `medio`. Esto leía `monto` y `forma_pago`, que
    // no existen: todo pago daba 0 y se salteaba, y el libro nunca registraba
    // que se le pagó al proveedor.
    const monto = r2(p.importe);
    if (monto <= 0) continue;

    // Si lo pagó otra empresa, la plata no salió de nuestro banco: la deuda
    // con el proveedor pasa a ser deuda con esa empresa.
    let cuentaOrigen;
    if (p.socio_id) {
      // Lo pagó un socio: la deuda con el proveedor pasa a ser con el socio.
      if (!claves.get("socios_cuenta_particular")) {
        resumen.pagos.problemas.push(`Pago ${p.id}: lo pagó un socio y falta la cuenta "Socios - cuenta particular".`);
        continue;
      }
      cuentaOrigen = cuenta(claves, "socios_cuenta_particular");
    } else if (p.pagado_por_tercero) {
      if (!claves.get("deudas_relacionadas")) {
        resumen.pagos.problemas.push(
          `Pago ${p.id}: lo pagó ${p.tercero || "otra empresa"} y falta la cuenta "Deudas con empresas relacionadas". Sembrá el plan de cuentas.`
        );
        continue;
      }
      cuentaOrigen = cuenta(claves, "deudas_relacionadas");
    } else if (p.medio === "saldo_a_favor") {
      // Se pagó con lo que el proveedor tenía a favor de la empresa
      // (utils/saldoAFavor.js). No sale plata: lo pagado de más en la otra
      // factura ya se asentó como gasto, así que usarlo es un recupero.
      if (!claves.get("otros_ingresos")) {
        resumen.pagos.problemas.push(`Pago ${p.id}: se pagó con saldo a favor y falta la cuenta "Otros ingresos".`);
        continue;
      }
      cuentaOrigen = cuenta(claves, "otros_ingresos");
    } else {
      cuentaOrigen = cuenta(claves, CUENTA_POR_FORMA_PAGO[p.medio] || "banco");
    }

    // Qué deuda cancela cada imputación: la del subcontratista es una cuenta
    // aparte (igual que al devengar el gasto). Un pago puede cubrir varias
    // imputaciones de distinta naturaleza (por ejemplo un cheque que paga dos
    // facturas), así que se agrupa por cuenta en vez de asumir una sola.
    const porCuenta = new Map(); // cuenta_id → { cuenta, monto }
    for (const imp of p.imputaciones || []) {
      const esSubcontrato = imp.gasto?.tipo === "mano_obra" && imp.gasto?.subtipo === "subcontratista";
      const cta = cuenta(claves, esSubcontrato ? "subcontratistas" : "proveedores");
      const prev = porCuenta.get(cta.id) || { cuenta: cta, monto: 0 };
      prev.monto += Number(imp.importe) || 0;
      porCuenta.set(cta.id, prev);
    }
    // Un pago viejo, sin imputaciones (no debería pasar, pero por las dudas
    // no se pierde el asiento): todo a proveedores, como siempre fue.
    if (porCuenta.size === 0) {
      const cta = cuenta(claves, "proveedores");
      porCuenta.set(cta.id, { cuenta: cta, monto });
    }
    // El pago puede valer más que lo imputado (un cheque que paga dos
    // facturas y sobra vuelto): esa diferencia, al no tener comprobante
    // propio, se sigue mandando a proveedores como siempre.
    const sumaImputada = r2((p.imputaciones || []).reduce((s, i) => s + Number(i.importe || 0), 0));
    // Una factura en dólares pagada con otro cambio: la deuda se cancela al
    // cambio de la factura y lo que salió de más (o de menos) es diferencia de
    // cambio (utils/moneda.js). Sin esta partida el asiento no cerraba.
    const diferenciaCambio = r2((p.imputaciones || []).reduce((s, i) => s + Number(i.diferencia_cambio || 0), 0));
    if (diferenciaCambio && !claves.get("diferencias_cambio")) {
      resumen.pagos.problemas.push(`Pago ${p.id}: tiene diferencia de cambio y falta la cuenta "Diferencias de cambio". Sembrá el plan de cuentas.`);
      continue;
    }
    const sobra = r2(monto - sumaImputada - diferenciaCambio);
    if (sobra > 0.01) {
      const cta = cuenta(claves, "proveedores");
      const prev = porCuenta.get(cta.id) || { cuenta: cta, monto: 0 };
      prev.monto += sobra;
      porCuenta.set(cta.id, prev);
    }

    const r = await crearSiFalta({
      origenTipo: "pago", origenId: p.id, fecha: p.fecha,
      descripcion: (p.pagado_por_tercero
        ? `Pago hecho por ${p.tercero || "otra empresa"}`
        : `Pago ${p.medio || ""}${p.observaciones ? ` — ${p.observaciones}` : ""}`).slice(0, 500),
      usuarioId, transaction,
      partidas: [
        ...[...porCuenta.values()].map(({ cuenta: cta, monto: m }) => (
          { cuenta_id: cta.id, debe: r2(m), haber: 0, detalle: p.tercero || null }
        )),
        ...(diferenciaCambio ? [{
          cuenta_id: cuenta(claves, "diferencias_cambio").id,
          debe: diferenciaCambio > 0 ? diferenciaCambio : 0, haber: diferenciaCambio < 0 ? -diferenciaCambio : 0,
          detalle: "Diferencia de cambio",
        }] : []),
        { cuenta_id: cuentaOrigen.id, debe: 0, haber: monto, detalle: p.referencia || null },
      ],
    });

    contar(r, resumen.pagos, `Pago ${p.id}`);
  }
}

// ── Certificados: nace el ingreso y nace el crédito ──────────────────────
async function generarCertificados({ desde, hasta, claves, resumen, usuarioId, transaction }) {
  // La devolución del fondo de reparo no es ingreso nuevo en el libro: cobra
  // algo que nació con el certificado. Sin asiento hasta que la contadora
  // defina contra qué cuenta va (fondo de reparo a cobrar o ingreso).
  const certificados = await Certificado.findAll({
    where: { fecha_presentacion: { [Op.between]: [desde, hasta] }, tipo: "certificado" },
    include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
    transaction,
  });

  const cDeudores = cuenta(claves, "deudores_certificados");
  const cIngresos = cuenta(claves, "ingresos_certificados");
  const cAnticipo = cuenta(claves, "anticipo_financiero");

  for (const c of certificados) {
    // Un certificado anulado allá no genera ingreso acá.
    if (String(c.observaciones || "").includes("[ANULADO EN CERTIFICACIONES]")) continue;

    const subtotal = r2(c.subtotal || c.monto);
    const anticipo = r2(c.deduccion_anticipo || 0);
    if (subtotal <= 0) continue;

    // El ingreso es el SUBTOTAL entero. La devolución del anticipo no es menos
    // ingreso: es la cancelación de un pasivo que nació cuando se cobró el
    // anticipo al arrancar la obra. Netearlo contra el ingreso haría que la
    // obra parezca facturar menos de lo que factura.
    const partidas = [
      { cuenta_id: cDeudores.id, debe: r2(subtotal - anticipo), haber: 0,
        obra_id: c.obra_id, detalle: `Certificado N° ${c.numero}` },
      { cuenta_id: cIngresos.id, debe: 0, haber: subtotal,
        obra_id: c.obra_id, detalle: `Certificado N° ${c.numero}` },
    ];
    if (anticipo > 0) {
      partidas.splice(1, 0, {
        cuenta_id: cAnticipo.id, debe: anticipo, haber: 0,
        obra_id: c.obra_id, detalle: "Devolución del anticipo financiero",
      });
    }

    const r = await crearSiFalta({
      origenTipo: "certificado", origenId: c.id, fecha: c.fecha_presentacion,
      descripcion:
        `Certificado N° ${c.numero} — ${c.obra?.nombre || "obra " + c.obra_id}`.slice(0, 500),
      obraId: c.obra_id, usuarioId, transaction, partidas,
    });

    contar(r, resumen.certificados, `Certificado ${c.id}`);
  }
}

// ── Utilidades de los asientos por período ───────────────────────────────

const sinCeros = (partidas) => partidas.filter((p) => r2(p.debe) > 0 || r2(p.haber) > 0);

// Los meses (AAAA-MM) cuyo último día cae en el rango y ya terminó (o termina hoy).
function mesesCerrados(desde, hasta) {
  const tope = String(hasta) < hoyArgentina() ? String(hasta) : hoyArgentina();
  const meses = [];
  let [a, m] = String(desde).slice(0, 7).split("-").map(Number);
  for (;;) {
    const clave = `${a}-${String(m).padStart(2, "0")}`;
    const fin = finDeMes(clave);
    if (fin > tope) break;
    if (fin >= String(desde)) meses.push(clave);
    m++; if (m > 12) { m = 1; a++; }
  }
  return meses;
}

// Un asiento de un mes que ya existía pero hoy daría otro importe: se cargó
// algo con fecha para atrás. No se toca solo; se avisa.
async function avisarSiCambio(r, esperado, texto, bucket, transaction) {
  if (r.motivo !== "ya_existe") return;
  const partidas = await AsientoPartida.findAll({ where: { asiento_id: r.asiento.id }, transaction });
  const total = r2(partidas.reduce((s, p) => s + Number(p.debe || 0), 0));
  if (Math.abs(total - r2(esperado)) > 0.01) {
    bucket.problemas.push(
      `${texto}: el asiento existente es por $${total.toLocaleString("es-AR")} y hoy daría ` +
      `$${r2(esperado).toLocaleString("es-AR")} (se cargó algo con fecha anterior). Reversalo y volvé a generar.`
    );
  }
}

// Qué pasó con un asiento, para el resumen que ve la contadora.
//
//   creados         → asiento nuevo
//   existentes      → ya estaba y sigue diciendo lo mismo
//   actualizados    → estaba en borrador y se rehizo porque el origen cambió
//   desincronizados → está CONFIRMADO y ya no coincide: hay que reversarlo
function contar(r, bucket, texto) {
  if (r.creado) bucket.creados++;
  else if (r.motivo === "ya_existe") bucket.existentes++;
  else if (r.motivo === "actualizado") bucket.actualizados = (bucket.actualizados || 0) + 1;
  else if (r.motivo === "desincronizado") {
    bucket.desincronizados = (bucket.desincronizados || 0) + 1;
    bucket.problemas.push(
      `${texto}: el asiento #${r.asiento?.id} está confirmado y ya no coincide con lo que dice hoy ` +
      `el comprobante (se corrigió después de asentarlo). Reversalo y volvé a generar.`
    );
  } else bucket.problemas.push(`${texto}: ${(r.errores || []).join(" ")}`);
}

// ── Inversiones financieras ──────────────────────────────────────────────
//
//   Al hacerla:      Inversiones financieras  a  Banco              (capital)
//   Fin de cada mes: Intereses a cobrar       a  Intereses ganados  (lo devengado del plazo fijo)
//   Al cobrarla:     Banco                    a  Inversiones financieras (capital)
//                                             a  Intereses a cobrar (lo ya devengado)
//                                             a  Intereses ganados  (el resto)
//                    o, si se cobró menos, Pérdidas por inversiones al debe.
//
// Los fondos, títulos y dólares no devengan: su resultado entra al venderlos.
// Las valuaciones intermedias son informativas, no asientos.

// Lo devengado de un plazo fijo a una fecha, sin pasarse del vencimiento.
function devengadoAl(inv, fecha) {
  if (!tieneTasa(inv)) return 0;
  const total = diasEntre(inv.fecha_confeccion, inv.fecha_vencimiento);
  const pactado = Number(inv.capital) * (Number(inv.tna) / 100) * total / 365;
  const dias = Math.min(Math.max(diasEntre(inv.fecha_confeccion, fecha), 0), total);
  return r2(pactado * dias / total);
}

// Lo devengado que ya se registró en asientos mensuales antes de cobrarla:
// hasta el fin del mes anterior al del cobro. El mes del cobro no lleva
// devengo (aunque se cobre el último día): lo absorbe el asiento del cobro.
function devengadoAsentado(inv) {
  if (!tieneTasa(inv) || !inv.fecha_cancelacion) return 0;
  const [a, m] = String(inv.fecha_cancelacion).slice(0, 7).split("-").map(Number);
  return devengadoAl(inv, finDeMes(m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`));
}

async function generarInversiones({ desde, hasta, claves, resumen, usuarioId, transaction }) {
  const b = resumen.inversiones;
  const necesarias = ["inversiones_financieras", "intereses_a_cobrar", "intereses_ganados", "perdidas_inversiones", "banco"];
  const falta = necesarias.find((k) => !claves.get(k));
  const todas = await InversionFinanciera.findAll({ transaction });
  if (!todas.length) return;
  if (falta) { b.problemas.push(`Falta la cuenta "${falta}": sembrá el plan de cuentas.`); return; }

  const cInv = cuenta(claves, "inversiones_financieras");
  const cIntCobrar = cuenta(claves, "intereses_a_cobrar");
  const cGanados = cuenta(claves, "intereses_ganados");
  const cPerdidas = cuenta(claves, "perdidas_inversiones");
  const cBanco = cuenta(claves, "banco");
  const enRango = (f) => !!f && String(f) >= desde && String(f) <= hasta;

  const enPesos = [];
  for (const inv of todas) {
    // En dólares no hay tipo de cambio con que pasarlo a pesos: a mano.
    if (inv.moneda === "USD") {
      if (enRango(inv.fecha_confeccion) || enRango(inv.fecha_cancelacion)) {
        b.problemas.push(`Inversión ${inv.id} (${inv.descripcion}): está en dólares; su asiento va a mano con el tipo de cambio del día.`);
      }
      continue;
    }
    enPesos.push(inv);
  }

  // 1. Al hacerla.
  for (const inv of enPesos.filter((i) => enRango(i.fecha_confeccion))) {
    const capital = r2(inv.capital);
    const r = await crearSiFalta({
      origenTipo: "inversion", origenId: inv.id, fecha: inv.fecha_confeccion,
      descripcion: `${inv.descripcion}${inv.entidad ? ` — ${inv.entidad}` : ""}`.slice(0, 500),
      usuarioId, transaction,
      partidas: [
        { cuenta_id: cInv.id, debe: capital, haber: 0, detalle: inv.referencia || null },
        { cuenta_id: cBanco.id, debe: 0, haber: capital, detalle: inv.entidad || null },
      ],
    });
    contar(r, b, `Inversión ${inv.id}`);
  }

  // 2. El devengo de los plazos fijos, un asiento por mes.
  for (const mes of mesesCerrados(desde, hasta)) {
    const fin = finDeMes(mes);
    const [a, m] = mes.split("-").map(Number);
    const finAnterior = finDeMes(m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`);
    const partidas = [];
    let total = 0;
    for (const inv of enPesos.filter(tieneTasa)) {
      // Cobrado ese mes o antes: lo que faltaba lo reconoce el asiento del cobro.
      if (inv.fecha_cancelacion && String(inv.fecha_cancelacion) <= fin) continue;
      const monto = r2(devengadoAl(inv, fin) - devengadoAl(inv, finAnterior));
      if (monto <= 0) continue;
      total = r2(total + monto);
      partidas.push({ cuenta_id: cIntCobrar.id, debe: monto, haber: 0, detalle: inv.descripcion });
    }
    if (!total) continue;
    partidas.push({ cuenta_id: cGanados.id, debe: 0, haber: total, detalle: `Intereses devengados ${mes}` });
    const r = await crearSiFalta({
      origenTipo: "devengo_intereses", origenId: a * 100 + m, fecha: fin,
      descripcion: `Intereses devengados de plazos fijos — ${mes}`, usuarioId, transaction, partidas,
    });
    contar(r, b, `Intereses ${mes}`);
    await avisarSiCambio(r, total, `Intereses devengados de ${mes}`, b, transaction);
  }

  // 3. Al cobrarla, rescatarla o venderla: un asiento por rescate. El final
  //    sigue siendo "inversion_cobro" de la inversión (como cuando había un
  //    solo cobro: los asientos ya hechos no se duplican); cada parcial es
  //    "inversion_rescate" del rescate. Lo primero que vuelve es capital y el
  //    resultado va en el último (utils/inversiones.js → desgloseRescates).
  const rescates = await rescatesPorInversion(enPesos.map((i) => i.id), { transaction });
  const vigentes = new Set();
  for (const inv of enPesos) {
    for (const x of desgloseRescates(inv, rescates.get(inv.id)).rescates) {
      const origen = x.final ? { origenTipo: "inversion_cobro", origenId: inv.id } : { origenTipo: "inversion_rescate", origenId: x.id };
      if (x.id || x.final) vigentes.add(`${origen.origenTipo}#${origen.origenId}`);
      if (!enRango(x.fecha)) continue;
      const cobrado = r2(x.monto);
      const capital = r2(x.capital);
      const asentado = x.final ? devengadoAsentado(inv) : 0;
      const resultado = r2(cobrado - capital - asentado);
      const r = await crearSiFalta({
        ...origen, fecha: x.fecha,
        descripcion: `${x.final ? "Cobro" : "Rescate parcial"} de ${inv.descripcion}`.slice(0, 500), usuarioId, transaction,
        partidas: sinCeros([
          { cuenta_id: cBanco.id, debe: cobrado, haber: 0, detalle: inv.entidad || null },
          { cuenta_id: cPerdidas.id, debe: resultado < 0 ? -resultado : 0, haber: 0, detalle: inv.descripcion },
          { cuenta_id: cInv.id, debe: 0, haber: capital, detalle: inv.referencia || null },
          { cuenta_id: cIntCobrar.id, debe: 0, haber: asentado, detalle: "Intereses ya devengados" },
          { cuenta_id: cGanados.id, debe: 0, haber: resultado > 0 ? resultado : 0, detalle: inv.descripcion },
        ]),
      });
      contar(r, b, `${x.final ? "Cobro" : "Rescate"} de la inversión ${inv.id}`);
    }
  }

  // El rescate que se borró (o la inversión que se reabrió) se lleva su
  // borrador; uno confirmado se avisa, como los demás huérfanos.
  const deRescates = await AsientoContable.findAll({
    where: {
      fecha: { [Op.between]: [desde, hasta] }, tipo: "automatico", estado: { [Op.ne]: "reversado" },
      origen_tipo: { [Op.in]: ["inversion_cobro", "inversion_rescate"] },
    },
    transaction,
  });
  for (const a of deRescates) {
    if (vigentes.has(`${a.origen_tipo}#${a.origen_id}`)) continue;
    // Una en dólares no está en `enPesos`: su asiento va a mano y no se toca.
    const inv = todas.find((i) => a.origen_tipo === "inversion_cobro" && i.id === a.origen_id);
    if (inv && inv.moneda === "USD") continue;
    if (a.estado === "borrador") {
      await AsientoPartida.destroy({ where: { asiento_id: a.id }, transaction });
      await a.destroy({ transaction });
      b.huerfanos_borrados = (b.huerfanos_borrados || 0) + 1;
    } else {
      b.desincronizados = (b.desincronizados || 0) + 1;
      b.problemas.push(`Asiento #${a.id} (${a.fecha}): el rescate de inversión que lo originó se borró, pero el asiento está confirmado. Reversalo para sacarlo.`);
    }
  }
}

// ── Bienes de uso ────────────────────────────────────────────────────────
//
//   Fin de cada mes: Depreciación en obra (con la obra) / Amortizaciones (oficina)
//                      a Amortización acumulada
//   Al darlo de baja: Amortización acumulada + Banco (si se vendió)
//                      a Bienes de uso (valor de origen)
//                      y la diferencia a Resultado por venta o Pérdida por baja.
//
// La compra ya entró por la factura (gasto de inversiones → Bienes de uso).

async function generarDepreciaciones({ desde, hasta, claves, resumen, usuarioId, transaction }) {
  const b = resumen.depreciacion;
  const bienes = await BienUso.findAll({ transaction });
  if (!bienes.length) return;
  const necesarias = ["costo_depreciacion", "amortizaciones", "amortizacion_acumulada", "bienes_de_uso",
    "banco", "resultado_venta_bienes", "perdida_bienes_uso"];
  const falta = necesarias.find((k) => !claves.get(k));
  if (falta) { b.problemas.push(`Falta la cuenta "${falta}": sembrá el plan de cuentas.`); return; }

  const cCostoObra = cuenta(claves, "costo_depreciacion");
  const cAmortOficina = cuenta(claves, "amortizaciones");
  const cAcumulada = cuenta(claves, "amortizacion_acumulada");

  for (const mes of mesesCerrados(desde, hasta)) {
    const fin = finDeMes(mes);
    const partidas = [];
    let total = 0;
    for (const bien of bienes) {
      const monto = r2(depreciacionPorMes(bien, `${mes}-01`, fin)[mes] || 0);
      if (monto <= 0) continue;
      total = r2(total + monto);
      partidas.push({
        cuenta_id: (bien.obra_id ? cCostoObra : cAmortOficina).id, debe: monto, haber: 0,
        obra_id: bien.obra_id || null, detalle: bien.descripcion,
      });
    }
    if (!total) continue;
    partidas.push({ cuenta_id: cAcumulada.id, debe: 0, haber: total, obra_id: null, detalle: `Depreciación ${mes}` });
    const [a, m] = mes.split("-").map(Number);
    const r = await crearSiFalta({
      origenTipo: "depreciacion", origenId: a * 100 + m, fecha: fin,
      descripcion: `Depreciación de bienes de uso — ${mes}`, usuarioId, transaction, partidas,
    });
    contar(r, b, `Depreciación ${mes}`);
    await avisarSiCambio(r, total, `Depreciación de ${mes}`, b, transaction);
  }

  const cBienes = cuenta(claves, "bienes_de_uso");
  const cBanco = cuenta(claves, "banco");
  const cGanancia = cuenta(claves, "resultado_venta_bienes");
  const cPerdida = cuenta(claves, "perdida_bienes_uso");
  for (const bien of bienes.filter((x) => x.fecha_baja && String(x.fecha_baja) >= desde && String(x.fecha_baja) <= hasta)) {
    const e = estadoBien(bien, bien.fecha_baja);
    const origen = r2(bien.valor_origen);
    const acumulada = r2(e.depreciacion_acumulada);
    const venta = r2(bien.valor_venta || 0);
    const resultado = r2(venta - (origen - acumulada));
    const r = await crearSiFalta({
      origenTipo: "bien_baja", origenId: bien.id, fecha: bien.fecha_baja,
      descripcion: `Baja de ${bien.descripcion} — ${bien.motivo_baja || ""}`.slice(0, 500),
      obraId: bien.obra_id || null, usuarioId, transaction,
      partidas: sinCeros([
        { cuenta_id: cAcumulada.id, debe: acumulada, haber: 0, detalle: bien.descripcion },
        { cuenta_id: cBanco.id, debe: venta, haber: 0, detalle: bien.motivo_baja || null },
        { cuenta_id: cPerdida.id, debe: resultado < 0 ? -resultado : 0, haber: 0, detalle: bien.descripcion },
        { cuenta_id: cBienes.id, debe: 0, haber: origen, detalle: bien.identificacion || bien.descripcion },
        { cuenta_id: cGanancia.id, debe: 0, haber: resultado > 0 ? resultado : 0, detalle: bien.descripcion },
      ]),
    });
    contar(r, b, `Baja del bien ${bien.id}`);
  }
}

// ── Socios ───────────────────────────────────────────────────────────────
//   Retiro / reintegro: Socios - cuenta particular  a  Caja/Banco/Cheques a pagar
//   Aporte:             Caja/Banco/Valores a depositar  a  Socios - cuenta particular
async function generarSocios({ desde, hasta, claves, resumen, usuarioId, transaction }) {
  const b = resumen.socios;
  const movs = await MovimientoSocio.findAll({
    // El gasto pagado por el socio ya tiene su asiento: el de su pago. El
    // retiro en especie (material de una compra) no movió caja ni banco: la
    // plata salió con el pago del gasto. Cómo pasarlo de costo a la cuenta del
    // socio lo define la contadora, como lo comprado para otra empresa.
    where: { fecha: { [Op.between]: [desde, hasta] }, tipo: { [Op.ne]: "gasto_pagado" }, forma: { [Op.ne]: "en_especie" } },
    include: [{ model: Socio, as: "socio", attributes: ["nombre"] }],
    transaction,
  });
  if (!movs.length) return;
  if (!claves.get("socios_cuenta_particular")) {
    b.problemas.push('Falta la cuenta "Socios - cuenta particular": sembrá el plan de cuentas.');
    return;
  }
  const cSocios = cuenta(claves, "socios_cuenta_particular");
  for (const m of movs) {
    const importe = r2(m.importe);
    const entra = m.tipo === "aporte";
    const claveCaja = m.forma === "efectivo" ? "caja"
      : (m.forma === "cheque" || m.forma === "echeq") ? (entra ? "valores_a_depositar" : "cheques_a_pagar")
      : "banco";
    const cCaja = cuenta(claves, claveCaja);
    const nombre = m.socio?.nombre || "socio";
    const texto = { retiro: "Retiro", aporte: "Préstamo", reintegro: "Reintegro" }[m.tipo] || "Movimiento";
    const r = await crearSiFalta({
      origenTipo: "movimiento_socio", origenId: m.id, fecha: m.fecha,
      descripcion: `${texto} de socio — ${nombre}${m.descripcion ? ` — ${m.descripcion}` : ""}`.slice(0, 500),
      usuarioId, transaction,
      partidas: entra
        ? [
            { cuenta_id: cCaja.id, debe: importe, haber: 0, detalle: m.referencia || null },
            { cuenta_id: cSocios.id, debe: 0, haber: importe, detalle: nombre },
          ]
        : [
            { cuenta_id: cSocios.id, debe: importe, haber: 0, detalle: nombre },
            { cuenta_id: cCaja.id, debe: 0, haber: importe, detalle: m.referencia || null },
          ],
    });
    contar(r, b, `Movimiento de socio ${m.id}`);
  }
}

export const _interno ={ CUENTA_POR_TIPO, CUENTA_POR_FORMA_PAGO, devengadoAl, devengadoAsentado, mesesCerrados };
