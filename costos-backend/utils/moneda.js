// Gastos y pagos en dólares.
//
// Cómo se lleva, en una frase: todo sigue en PESOS, al cambio del día de la
// factura, y lo que cambia al pagarla otro día es diferencia de cambio.
//
//   - Un gasto en dólares guarda su moneda, su tipo de cambio (el dólar
//     oficial del BNA de la fecha, que la contadora puede corregir) y los
//     dólares. Sus importes de siempre (monto_total, monto, facturas, IVA)
//     quedan en pesos a ese cambio: el costo de la obra, el IVA, los saldos,
//     la regla de oro y los informes no se enteran de que era en dólares.
//   - Un pago puede salir en pesos o en dólares, con el cambio de su día.
//     Contra una factura en dólares, cada imputación cancela dólares: en pesos
//     cancela esos dólares al cambio de la factura (`importe`), y lo que salió
//     de más o de menos por el cambio del día del pago es la diferencia de
//     cambio (`diferencia_cambio`). Así lo definió un socio: el costo de la obra
//     queda al cambio de la factura, y la diferencia es un resultado
//     financiero aparte (flujo de caja y libro).
//   - Un cheque en pesos que paga una factura en dólares se entrega a un
//     cambio: `importe_cancela` es lo que cancela de la factura en pesos al
//     cambio del gasto, y es lo que cuenta para la regla de oro y el costo.
//     La diferencia con su importe aparece cuando se debita.
//
// Los cheques son siempre en pesos: un cheque en dólares, si hace falta, es
// otra cosa (cuenta en dólares).

import { Op } from "sequelize";
import CotizacionDolar from "../models/CotizacionDolar.js";
import Cheque from "../models/Cheque.js";

export const MONEDAS = ["ARS", "USD"];
export const esDolar = (m) => m === "USD";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const r4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;

export class MonedaError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function responderSiMoneda(res, err) {
  if (err instanceof MonedaError) {
    res.status(err.status).json({ message: err.message });
    return true;
  }
  return false;
}

// ── La cotización del BNA ───────────────────────────────────────────────
// argentinadatos.com publica el oficial del BNA (billete, compra y venta) de
// cualquier fecha, fines de semana incluidos (repite el último hábil). Si no
// responde y es hoy, dolarapi.com da el del momento.
async function traer(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** El dólar BNA (vendedor) de una fecha AAAA-MM-DD. Lo guarda la primera vez. */
export async function cotizacionDelDia(fecha) {
  const dia = String(fecha || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) throw new MonedaError("Fecha inválida para buscar el dólar.");
  const guardada = await CotizacionDolar.findOne({ where: { fecha: dia } });
  if (guardada) return vista(guardada);

  const [a, m, d] = dia.split("-");
  let dato = null, fuente = null;
  try {
    const x = await traer(`https://api.argentinadatos.com/v1/cotizaciones/dolares/oficial/${a}/${m}/${d}`);
    if (Number(x?.venta) > 0) { dato = x; fuente = "BNA (argentinadatos)"; }
  } catch { /* se prueba la otra */ }
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
  if (!dato && dia === hoy) {
    try {
      const x = await traer("https://dolarapi.com/v1/dolares/oficial");
      if (Number(x?.venta) > 0) { dato = x; fuente = "BNA (dolarapi)"; }
    } catch { /* sin fuente */ }
  }
  if (!dato) {
    throw new MonedaError(
      `No se pudo traer el dólar del Banco Nación del ${d}/${m}/${a}: escribí el tipo de cambio a mano.`, 502
    );
  }
  try {
    return vista(await CotizacionDolar.create({ fecha: dia, compra: dato.compra ?? null, venta: dato.venta, fuente }));
  } catch (e) {
    // Dos pedidos de la misma fecha a la vez: vale el primero.
    if (e.name === "SequelizeUniqueConstraintError") return vista(await CotizacionDolar.findOne({ where: { fecha: dia } }));
    throw e;
  }
}

const vista = (c) => ({ fecha: String(c.fecha).slice(0, 10), compra: c.compra != null ? Number(c.compra) : null, venta: Number(c.venta), fuente: c.fuente });

// ── Los datos de moneda de un gasto ─────────────────────────────────────
/**
 * Lee y valida la moneda del cuerpo de un gasto. `montoPesos` es el monto
 * ya en pesos (el formulario convierte con el tipo de cambio que se ve en
 * pantalla). Devuelve lo que se guarda en el gasto.
 */
export function leerMoneda(body, montoPesos) {
  const moneda = body.moneda ? String(body.moneda).toUpperCase() : "ARS";
  if (!MONEDAS.includes(moneda)) throw new MonedaError("Moneda inválida: pesos o dólares.");
  if (!esDolar(moneda)) return { moneda: "ARS", tipo_cambio: null, monto_moneda: null };
  const tc = Number(body.tipo_cambio);
  if (!(tc > 0)) throw new MonedaError("Un gasto en dólares necesita el tipo de cambio.");
  return { moneda, tipo_cambio: r4(tc), monto_moneda: montoPesos != null ? r2(Number(montoPesos) / tc) : null };
}

/** Lo que cancela un importe en pesos entregado a un cambio, al cambio del gasto. */
export function valorQueCancela(importe, tcEntregado, tcGasto) {
  if (!(Number(tcGasto) > 0) || !(Number(tcEntregado) > 0)) return r2(importe);
  return r2(Number(importe) * Number(tcGasto) / Number(tcEntregado));
}

/** Lo que un cheque cancela de su gasto (en pesos al cambio del gasto). */
export const cancelaDe = (cheque) => Number(cheque.importe_cancela ?? cheque.importe) || 0;

/**
 * Los cheques del gasto, valuados contra su moneda. En un gasto en dólares
 * cada cheque lleva el cambio al que se entregó (si no se dijo, el del gasto)
 * y lo que cancela; en uno en pesos no llevan nada de eso.
 */
export async function valuarChequesDelGasto(duenio, gasto, transaction) {
  const cheques = await Cheque.findAll({ where: { ...duenio, grupo_id: null }, transaction });
  const enDolares = esDolar(gasto.moneda) && Number(gasto.tipo_cambio) > 0;
  for (const c of cheques) {
    const tc = enDolares ? r4(Number(c.tipo_cambio) > 0 ? c.tipo_cambio : gasto.tipo_cambio) : null;
    const cancela = enDolares ? valorQueCancela(c.importe, tc, gasto.tipo_cambio) : null;
    if (Number(c.tipo_cambio || 0) !== Number(tc || 0) || Number(c.importe_cancela ?? -1) !== Number(cancela ?? -1)) {
      await c.update({ tipo_cambio: tc, importe_cancela: cancela }, { transaction });
    }
  }
}

/** Un cheque compartido entre varias facturas no se usa para una en dólares. */
export async function verificarSinChequesCompartidos(duenio, transaction) {
  const compartidos = await Cheque.count({ where: { ...duenio, grupo_id: { [Op.ne]: null } }, transaction });
  if (compartidos) {
    throw new MonedaError("Un gasto en dólares no se puede pagar con un cheque compartido con otras facturas: cargá un cheque propio.");
  }
}

/**
 * Deja los dólares del gasto al día con su monto final en pesos (el monto de
 * un gasto con cheques se recalcula al final). Sirve para obra y oficina.
 */
export async function fijarMontoEnMoneda(gasto, transaction) {
  await gasto.reload({ transaction });
  const monto = Number(gasto.monto_total ?? gasto.monto);
  const monto_moneda = esDolar(gasto.moneda) && Number(gasto.tipo_cambio) > 0 ? r2(monto / Number(gasto.tipo_cambio)) : null;
  if (Number(gasto.monto_moneda ?? -1) !== Number(monto_moneda ?? -1)) await gasto.update({ monto_moneda }, { transaction });
}

/** Un cheque cambió solo (desde Cheques): su gasto lo vuelve a valuar. */
export async function revaluarChequesDelGastoDe(cheque, transaction) {
  const { default: Gasto } = await import("../models/Gasto.js");
  const { default: GastoAdministrativo } = await import("../models/GastoAdministrativo.js");
  if (cheque.gasto_id) {
    const g = await Gasto.findByPk(cheque.gasto_id, { transaction });
    if (g) await valuarChequesDelGasto({ gasto_id: g.id }, g, transaction);
  } else if (cheque.gasto_admin_id) {
    const g = await GastoAdministrativo.findByPk(cheque.gasto_admin_id, { transaction });
    if (g) await valuarChequesDelGasto({ gasto_admin_id: g.id }, g, transaction);
  }
  await cheque.reload({ transaction });
}
