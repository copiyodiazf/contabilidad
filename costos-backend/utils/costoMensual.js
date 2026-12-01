// Cuándo un gasto es costo del mes.
//
// El criterio es uno solo y lo leen cinco pantallas —costo real, comparativa,
// presupuesto, obra en curso e informes—, así que vive acá. Antes estaba
// copiado en cada una, y CLAUDE.md tenía que avisar que si se tocaba una había
// que tocar las cuatro: la primera vez que alguien se olvidaba, dos pantallas
// daban números distintos para la misma obra y no había forma de saber cuál
// creer.
//
// Lo que NO es costo no llega hasta acá: la inversión (bien de uso) se
// deprecia y la retención o percepción es saldo a favor. Las dos las filtra
// quien llama.

import { Op } from "sequelize";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import Cheque from "../models/Cheque.js";
import { pagaConCheques, estaAnulado, estaRechazado } from "./cheques.js";
import { contadoDeGasto } from "./pagos.js";

const dia = (f) => String(f).slice(0, 10);

/**
 * Lo que se le pagó a un gasto con cheques por FUERA de sus cheques y de lo
 * pagado en el momento: la parte que quedó debiéndose y se saldó después.
 *
 * Existe desde que un gasto con cheques puede quedar con saldo: si la factura
 * dice más de lo que suman los cheques, esa diferencia no es costo hasta que
 * se pague, y recién entonces cuenta —en la fecha del pago, o en el
 * vencimiento del cheque con que se haya pagado—.
 *
 * Devuelve un Map id → [{ fecha, importe }]. `campo` es "gasto_id" (obra) o
 * "gasto_admin_id" (oficina).
 */
export async function pagosPosterioresPorGasto(gastoIds, transaction, campo = "gasto_id") {
  const porGasto = new Map();
  if (!gastoIds || gastoIds.length === 0) return porGasto;

  const esAdmin = campo === "gasto_admin_id";
  // Tres consultas en vez de un include: así esto sirve también cuando se lo
  // importa suelto, sin las asociaciones definidas.
  const imputaciones = await PagoImputacion.findAll({
    where: { [campo]: { [Op.in]: gastoIds } },
    transaction,
  });
  if (imputaciones.length === 0) return porGasto;

  const pagos = new Map();
  for (const p of await Pago.findAll({
    where: { id: { [Op.in]: [...new Set(imputaciones.map((i) => i.pago_id))] } }, transaction,
  })) pagos.set(p.id, p);

  const idsCheque = [...new Set([...pagos.values()].map((p) => p.cheque_id).filter(Boolean))];
  const cheques = new Map();
  if (idsCheque.length) {
    for (const c of await Cheque.findAll({ where: { id: { [Op.in]: idsCheque } }, transaction })) cheques.set(c.id, c);
  }

  for (const i of imputaciones) {
    const pago = pagos.get(i.pago_id);
    if (!pago || pago.estado === "anulado") continue;
    // Las partes pagadas en el momento ya cuentan por su cuenta (cada una en
    // su fecha): contarlas acá sería contarlas dos veces.
    if (pago.origen === "contado") continue;
    // Lo pagado con el saldo a favor que el proveedor tenía de la empresa ya
    // fue costo en la factura que se pagó de más (utils/saldoAFavor.js): se
    // marca para que tramosDeCosto no lo cuente otra vez.
    if (pago.medio === "saldo_a_favor") {
      const lista = porGasto.get(i[campo]) || [];
      lista.push({ fecha: dia(pago.fecha), importe: Number(i.importe) || 0, yaFueCosto: true });
      porGasto.set(i[campo], lista);
      continue;
    }
    const cheque = pago.cheque_id ? cheques.get(pago.cheque_id) : null;
    // El cheque propio del gasto ya cuenta en su vencimiento.
    const duenioDelCheque = esAdmin ? cheque?.gasto_admin_id : cheque?.gasto_id;
    if (cheque && Number(duenioDelCheque) === Number(i[campo])) continue;
    if (cheque && estaAnulado(cheque)) continue;
    // Si lo saldó un cheque (de otro gasto, o suelto), sale la plata cuando
    // ese cheque vence, no cuando se entregó.
    const fecha = cheque ? cheque.fecha_vencimiento : pago.fecha;
    if (!fecha) continue;
    const lista = porGasto.get(i[campo]) || [];
    lista.push({ fecha: dia(fecha), importe: Number(i.importe) || 0 });
    porGasto.set(i[campo], lista);
  }
  return porGasto;
}

/**
 * Los tramos de costo de un gasto: en qué fecha y por cuánto es costo.
 *
 * - sin cheques → todo en la fecha del gasto, esté pagado o no (es lo que se
 *   le debe al proveedor desde que llegó la factura);
 * - con cheques → cada cheque en su vencimiento, cada parte pagada en el
 *   momento en su fecha, y lo que haya quedado debiéndose, cuando se pague.
 *   Un cheque rechazado no: no salió plata. Lo que dejó debiendo cuenta
 *   cuando se paga (con otro cheque, que ya es un cheque del gasto, o por
 *   transferencia, que llega como pago posterior). Antes el rechazado seguía
 *   contando en su vencimiento y, al pagarlo por transferencia, el costo se
 *   contaba dos veces: en mayo de 2026 eran $18,8 millones.
 *
 * `contadoPorId` y `posterioresPorId` son los Map que arman
 * `partesContadoPorGasto` y `pagosPosterioresPorGasto`.
 */
export function tramosDeCosto(gasto, contadoPorId, posterioresPorId = null) {
  if (pagaConCheques(gasto.forma_pago) && gasto.cheques?.length) {
    const tramos = [];
    // Un cheque anulado o rechazado no es plata que salga: no suma al costo.
    for (const ch of gasto.cheques) {
      // En un gasto en dólares, lo que el cheque cancela al cambio de la
      // factura: la diferencia de cambio no es costo de la obra.
      if (!estaAnulado(ch) && !estaRechazado(ch)) {
        tramos.push({ fecha: dia(ch.fecha_vencimiento), importe: Number(ch.importe_cancela ?? ch.importe) });
      }
    }
    // Pago mixto: lo pagado en el momento, cada parte en SU fecha.
    for (const p of contadoDeGasto(gasto, contadoPorId)) {
      tramos.push({ fecha: dia(p.fecha), importe: Number(p.importe) });
    }
    // Y lo que se debía y se pagó después. Lo pagado con saldo a favor no:
    // ya fue costo en la factura que se pagó de más.
    for (const p of posterioresPorId?.get(gasto.id) || []) {
      if (!p.yaFueCosto) tramos.push({ fecha: dia(p.fecha), importe: p.importe });
    }
    return tramos;
  }
  const tramos = [{ fecha: dia(gasto.fecha), importe: Number(gasto.monto_total ?? gasto.monto) }];
  // Sin cheques el gasto cuenta entero en su fecha: lo que se pagó con saldo a
  // favor se descuenta, en la fecha de ese pago.
  for (const p of posterioresPorId?.get(gasto.id) || []) {
    if (p.yaFueCosto) tramos.push({ fecha: dia(p.fecha), importe: -p.importe });
  }
  return tramos;
}
