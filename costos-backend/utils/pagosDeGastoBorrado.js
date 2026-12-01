// Un gasto que va a la papelera se lleva sus pagos, y vuelven con él.
//
// Antes el gasto se iba con sus cheques, sus deudas y sus movimientos de socio,
// pero sus pagos quedaban vivos, imputados a un gasto borrado: el flujo de caja
// los salteaba sin avisar y seguían en la lista de pagos. En MDF había 19 gastos
// así. Casi siempre era un gasto que se borró para volver a cargarlo, pero así
// se escondió una salida real: el DEBIN de $1.410.000 del 10/09 a Verónica
// Corvalán, cuyo gasto (#210) se borró con otros tres que eran arena y nunca se
// cargó lo que era (conciliación de septiembre de MDF, 20/10/2026).
//
// Cada pago, imputación y uso de saldo a favor que se va con el gasto queda
// marcado (`borrado_con_el_gasto`). Restaurar el gasto devuelve exactamente eso,
// y no un pago que alguien borró a propósito antes.
//
// Un pago que cubre también otros gastos sigue vivo: solo se va la parte de este
// gasto, y lo que queda sin imputar lo avisa el flujo de caja.

import { Op } from "sequelize";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import UsoSaldoAFavor from "../models/UsoSaldoAFavor.js";
import { verificarPeriodo } from "./periodos.js";

const r2 = (n) => Math.round(Number(n) * 100) / 100;
const pesos = (n) => `$${Number(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ddmmaaaa = (f) => String(f).slice(0, 10).split("-").reverse().join("/");

export class PagoDeGastoError extends Error {
  constructor(message) { super(message); this.name = "PagoDeGastoError"; this.status = 409; }
}
export function responderSiPagoDeGasto(res, err) {
  if (err instanceof PagoDeGastoError) { res.status(err.status).json({ message: err.message }); return true; }
  return false;
}

/**
 * Lo que se fue a la papelera junto con el gasto: borrado en la misma
 * operación, unos segundos antes que el gasto mismo (que es lo último).
 *
 * Los cheques, los movimientos de socio y las deudas no llevan la marca de los
 * pagos, y al restaurar se devolvía TODO lo borrado de ese gasto. Pero editar
 * un gasto "lo pagó el socio" borra su movimiento y crea otro: restaurar uno
 * corregido dos veces le dejaba tres movimientos al socio, y la empresa le
 * "debía" el triple (auditoría del 19/11/2026). Con la ventana vuelve solo lo
 * que se fue con el gasto, también en los que ya están en la papelera.
 */
export function borradoConElGasto(gasto) {
  const hasta = new Date(gasto.deletedAt);
  return { [Op.between]: [new Date(hasta.getTime() - 30_000), new Date(hasta.getTime() + 5_000)] };
}

/**
 * Manda a la papelera los pagos del gasto (`duenio`: { gasto_id } o { gasto_admin_id }).
 * Con `permanente` se borran de verdad: el gasto no va a volver.
 */
export async function quitarPagosDeGasto(duenio, { transaction, permanente = false }) {
  // paranoid:false solo al borrar definitivo: un gasto que ya estaba en la
  // papelera tiene sus pagos ahí, y también se van.
  const imps = await PagoImputacion.findAll({ where: duenio, paranoid: !permanente, transaction });
  if (!imps.length) return;
  const pagos = await Pago.findAll({ where: { id: { [Op.in]: [...new Set(imps.map((i) => i.pago_id))] } }, paranoid: !permanente, transaction });

  // Sacar un pago cambia la caja del mes en que salió la plata: si ese mes está
  // cerrado, no. Un pago anulado no está en ninguna caja.
  for (const p of pagos.filter((p) => p.estado !== "anulado" && !p.deletedAt)) {
    await verificarPeriodo(p.fecha, transaction, `el gasto tiene un pago del ${ddmmaaaa(p.fecha)}`);
  }

  for (const p of pagos) {
    const deEste = imps.filter((i) => i.pago_id === p.id);
    const otras = await PagoImputacion.count({
      where: { pago_id: p.id, id: { [Op.notIn]: deEste.map((i) => i.id) } }, transaction,
    });
    if (permanente) {
      await PagoImputacion.destroy({ where: { id: { [Op.in]: deEste.map((i) => i.id) } }, force: true, transaction });
      if (!otras) {
        await UsoSaldoAFavor.destroy({ where: { pago_id: p.id }, force: true, transaction });
        await Pago.destroy({ where: { id: p.id }, force: true, transaction });
      }
      continue;
    }
    await PagoImputacion.update({ borrado_con_el_gasto: true }, { where: { id: { [Op.in]: deEste.map((i) => i.id) } }, transaction });
    await PagoImputacion.destroy({ where: { id: { [Op.in]: deEste.map((i) => i.id) } }, transaction });
    // Si el pago era solo de este gasto, se va entero (con el saldo a favor que
    // usaba: vuelve a estar disponible mientras el gasto esté en la papelera).
    if (!otras) {
      await UsoSaldoAFavor.update({ borrado_con_el_gasto: true }, { where: { pago_id: p.id }, transaction });
      await UsoSaldoAFavor.destroy({ where: { pago_id: p.id }, transaction });
      await p.update({ borrado_con_el_gasto: true }, { transaction });
      await p.destroy({ transaction });
    }
  }
}

/** Devuelve los pagos que se fueron con el gasto. Dice si volvió algún uso de saldo a favor. */
export async function restaurarPagosDeGasto(duenio, { transaction }) {
  const imps = await PagoImputacion.findAll({
    where: { ...duenio, borrado_con_el_gasto: true, deletedAt: { [Op.ne]: null } }, paranoid: false, transaction,
  });
  if (!imps.length) return { usosSaldoAFavor: 0 };
  const ids = [...new Set(imps.map((i) => i.pago_id))];
  const pagos = await Pago.findAll({ where: { id: { [Op.in]: ids } }, paranoid: false, transaction });

  // Volver a poner un pago en un mes cerrado le cambia la caja a un mes informado.
  for (const p of pagos.filter((p) => p.estado !== "anulado")) {
    await verificarPeriodo(p.fecha, transaction, `el gasto tiene un pago del ${ddmmaaaa(p.fecha)}`);
  }

  const queVuelven = pagos.filter((p) => p.deletedAt && p.borrado_con_el_gasto).map((p) => p.id);
  if (queVuelven.length) {
    await Pago.restore({ where: { id: { [Op.in]: queVuelven } }, transaction });
    await Pago.update({ borrado_con_el_gasto: false }, { where: { id: { [Op.in]: queVuelven } }, transaction });
  }
  const usos = await UsoSaldoAFavor.findAll({
    where: { pago_id: { [Op.in]: queVuelven }, borrado_con_el_gasto: true, deletedAt: { [Op.ne]: null } }, paranoid: false, transaction,
  });
  if (usos.length) {
    await UsoSaldoAFavor.restore({ where: { id: { [Op.in]: usos.map((u) => u.id) } }, transaction });
    await UsoSaldoAFavor.update({ borrado_con_el_gasto: false }, { where: { id: { [Op.in]: usos.map((u) => u.id) } }, transaction });
  }
  await PagoImputacion.restore({ where: { id: { [Op.in]: imps.map((i) => i.id) } }, transaction });
  await PagoImputacion.update({ borrado_con_el_gasto: false }, { where: { id: { [Op.in]: imps.map((i) => i.id) } }, transaction });

  // Un pago que cubría también otros gastos siguió vivo. Si mientras tanto lo
  // que quedó libre se imputó a otro comprobante, no alcanza para los dos.
  for (const p of pagos.filter((p) => !queVuelven.includes(p.id))) {
    const imputado = await PagoImputacion.sum("importe", { where: { pago_id: p.id }, transaction });
    if (r2(imputado) > r2(p.importe) + 0.01) {
      throw new PagoDeGastoError(
        `El pago #${p.id} del ${ddmmaaaa(p.fecha)} (${pesos(p.importe)}) pagaba este gasto y otros, y lo que quedó libre ` +
        `al borrarlo ya se imputó a otro comprobante: no alcanza para volver a pagar este. Corregí ese pago y restaurá el gasto otra vez.`
      );
    }
  }
  return { usosSaldoAFavor: usos.length };
}
