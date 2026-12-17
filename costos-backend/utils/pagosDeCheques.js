// El pago de un gasto que se paga con cheques.
//
// Entregar un cheque NO paga el gasto: lo paga el cheque cuando se debita.
// Mientras tanto el gasto figura con "cheques a pagar", pero pendiente.
//
// El pago se puede registrar desde cualquiera de los dos lados, y cada uno
// actualiza al otro:
//   - Se marca el cheque como pagado (a mano o al conciliar el extracto)
//     → se registra el pago del gasto por el importe del cheque.
//   - Se registra el pago desde el gasto eligiendo el cheque
//     → el cheque queda pagado.
//   - Se anula o borra uno de los dos → el otro vuelve atrás.
//
// Un cheque que paga varias facturas (grupo_id) registra un pago por cada
// parte, en su gasto. `soloEsta` limita todo a una parte (cuando se agrega o
// se saca una factura de un cheque que ya estaba pagado).
//
// No importa utils/cheques.js a propósito: ese archivo usa este, y así no hay
// una dependencia circular.

import { Op } from "sequelize";
import Cheque from "../models/Cheque.js";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import { verificarPeriodo } from "./periodos.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

async function partesDe(cheque, { soloEsta, transaction }) {
  if (soloEsta || !cheque.grupo_id) return [cheque];
  return Cheque.findAll({ where: { grupo_id: cheque.grupo_id }, transaction });
}

// Lo que todavía se puede imputar a un gasto (lo no cubierto por otro pago vivo).
export async function disponibleDe(duenio, transaction) {
  const g = duenio.gasto_id
    ? await Gasto.findByPk(duenio.gasto_id, { transaction })
    : await GastoAdministrativo.findByPk(duenio.gasto_admin_id, { transaction });
  if (!g) return 0;
  const total = Number(duenio.gasto_id ? g.monto_total : g.monto);
  const imps = await PagoImputacion.findAll({
    where: duenio,
    include: [{ model: Pago, as: "pago", required: true, where: { estado: { [Op.ne]: "anulado" } } }],
    transaction,
  });
  return r2(total - imps.reduce((s, i) => s + Number(i.importe || 0), 0));
}

// Si le corrigieron el importe a un cheque ya debitado, su pago lo sigue: el
// flujo cuenta el pago, no el cheque. Antes el pago quedaba con el importe
// viejo, y en MDF los centavos que la contadora corrigió en dos cheques de
// Lo Bruno seguían faltando en septiembre (21/10/2026).
//
// Se llama al final de cada edición (del cheque o de su gasto), con el monto
// del gasto ya definitivo: el tope se mide contra él. Solo toca los pagos que
// ya existen; registrar los que faltan sigue siendo de registrarPagosDeCheque.
export async function ajustarPagosDeCheques(cheques, { transaction }) {
  let cambiados = 0;
  for (const c of cheques) {
    if (String(c.estado).toLowerCase() !== "pagado" || (!c.gasto_id && !c.gasto_admin_id)) continue;
    const pago = await Pago.findOne({ where: { cheque_id: c.id, estado: { [Op.ne]: "anulado" } }, transaction });
    if (pago && (await ajustarImporteDelPago(pago, c, transaction))) cambiados++;
  }
  return cambiados;
}

// Los cheques debitados de un gasto, todos: para después de editarlo.
export async function ajustarPagosDeChequesDe(duenio, { transaction }) {
  const cheques = await Cheque.findAll({ where: { ...duenio, estado: "pagado" }, transaction });
  return ajustarPagosDeCheques(cheques, { transaction });
}

// Deja el pago de un cheque ya debitado en lo que corresponde por su importe,
// con el mismo tope que al crearlo: no más de lo que el gasto tiene sin pagar
// (sin contar este mismo pago). Solo toca un pago con una sola imputación, la
// de su gasto: el que se armó a mano con otras cosas no se adivina. Devuelve
// si cambió algo.
async function ajustarImporteDelPago(pago, parte, transaction) {
  const duenio = parte.gasto_id ? { gasto_id: parte.gasto_id } : { gasto_admin_id: parte.gasto_admin_id };
  const imps = await PagoImputacion.findAll({ where: { pago_id: pago.id }, transaction });
  const imp = imps.length === 1 && Object.entries(duenio).every(([k, v]) => Number(imps[0][k]) === Number(v)) ? imps[0] : null;
  if (!imp) return false;
  const cancela = Number(parte.importe_cancela ?? parte.importe);
  const importe = r2(Math.min(cancela, (await disponibleDe(duenio, transaction)) + Number(imp.importe || 0)));
  if (importe <= 0) return false;
  const sale = cancela > 0 ? r2(Number(parte.importe) * importe / cancela) : importe;
  if (Math.abs(sale - Number(pago.importe)) < 0.005 && Math.abs(importe - Number(imp.importe)) < 0.005) return false;
  // La plata de un mes cerrado no se toca: el cheque se corrige con el mes abierto.
  await verificarPeriodo(pago.fecha, transaction, `el cheque N° ${parte.numero} se debitó en un mes cerrado`);
  await pago.update({ importe: sale }, { transaction });
  await imp.update({
    importe,
    importe_moneda: parte.tipo_cambio ? r2(sale / Number(parte.tipo_cambio)) : imp.importe_moneda,
    diferencia_cambio: r2(sale - importe),
  }, { transaction });
  return true;
}

// El cheque se debitó: cada parte paga su gasto.
// Los cheques ya debitados de un gasto que todavía no tienen su pago. Se llama
// después de recalcular cuánto vale el gasto: un cheque ya debitado que se ata
// a un gasto de obra (que vale la suma de sus cheques) intentaba registrar su
// pago cuando el gasto todavía valía lo de antes, no le encontraba lugar y no
// lo registraba; el débito desaparecía del flujo de caja. Pasó en Falube al
// atar las segundas cuotas de 12 compras de agosto (12/11/2026). No duplica:
// registrarPagosDeCheque saltea el cheque que ya tiene pago.
export async function registrarPagosDeChequesDebitados(duenio, { transaction, usuarioId = null } = {}) {
  const debitados = await Cheque.findAll({ where: { ...duenio, estado: "pagado" }, transaction });
  for (const ch of debitados) {
    if (!ch.fecha_pago) continue;
    await registrarPagosDeCheque(ch, { fecha: ch.fecha_pago, transaction, usuarioId, soloEsta: true });
  }
}

export async function registrarPagosDeCheque(cheque, { fecha, transaction, usuarioId = null, excluirPagoId = null, soloEsta = false }) {
  const partes = await partesDe(cheque, { soloEsta, transaction });
  const fechaPago = fecha || cheque.fecha_pago;
  let registrados = 0;

  for (const parte of partes) {
    if (!parte.gasto_id && !parte.gasto_admin_id) continue;
    if (["anulado", "rechazado"].includes(String(parte.estado).toLowerCase())) continue;

    // Ya tiene su pago: el que acaban de cargar desde el gasto, o uno viejo
    // "previsto" (de la migración) que ahora pasa a confirmado.
    const existente = await Pago.findOne({
      where: { cheque_id: parte.id, estado: { [Op.ne]: "anulado" } }, transaction,
    });
    if (existente) {
      const otraFecha = fechaPago && String(existente.fecha).slice(0, 10) !== String(fechaPago).slice(0, 10);
      if (existente.id !== excluirPagoId && (existente.estado !== "confirmado" || otraFecha)) {
        // Corregir la fecha de débito saca el pago de un mes y lo pone en otro:
        // ninguno de los dos puede estar cerrado. Antes pasar del 02/10 al 30/09
        // movía la plata a septiembre ya cerrado.
        await verificarPeriodo([existente.fecha, fechaPago], transaction, `el débito del cheque N° ${parte.numero}`);
        // Previsto que se confirma, o la fecha de débito que se corrigió.
        await existente.update({ estado: "confirmado", fecha: fechaPago }, { transaction });
        registrados++;
      }
      continue;
    }

    const duenio = parte.gasto_id ? { gasto_id: parte.gasto_id } : { gasto_admin_id: parte.gasto_admin_id };
    // Si el gasto ya estaba pagado por otro lado, no se paga dos veces.
    // En un gasto en dólares el cheque cancela a su cambio (importe_cancela)
    // y del banco sale su importe: la diferencia es diferencia de cambio.
    const cancela = Number(parte.importe_cancela ?? parte.importe);
    const importe = r2(Math.min(cancela, await disponibleDe(duenio, transaction)));
    if (importe <= 0) continue;
    await verificarPeriodo(fechaPago, transaction, `el débito del cheque N° ${parte.numero}`);
    const sale = cancela > 0 ? r2(Number(parte.importe) * importe / cancela) : importe;

    // Un cheque de tercero no sale de nuestra cuenta: lo pagó quien lo libró
    // (la deuda con esa empresa ya quedó registrada al cargar el cheque).
    let tercero = null;
    if (parte.origen === "tercero") {
      const c = parte.cuenta_relacionada_id ? await CuentaRelacionada.findByPk(parte.cuenta_relacionada_id, { transaction }) : null;
      tercero = c?.nombre || parte.librador || "tercero";
    }
    const pago = await Pago.create({
      fecha: fechaPago, medio: "cheque", importe: sale, estado: "confirmado",
      tipo_cambio: parte.tipo_cambio || null,
      cheque_id: parte.id, banco: parte.banco || null, referencia: `Cheque N° ${parte.numero}`,
      pagado_por_tercero: !!tercero, tercero,
      origen: "cheque", creado_por_id: usuarioId,
    }, { transaction });
    await PagoImputacion.create({
      pago_id: pago.id, ...duenio, importe,
      importe_moneda: parte.tipo_cambio ? r2(sale / Number(parte.tipo_cambio)) : null,
      diferencia_cambio: r2(sale - importe),
    }, { transaction });
    registrados++;
  }
  return registrados;
}

// El cheque volvió a pendiente o se anuló: sus pagos se anulan (quedan a la
// vista, anulados, para que se vea qué pasó).
export async function anularPagosDeCheque(cheque, { transaction, excluirPagoId = null, soloEsta = false }) {
  const partes = await partesDe(cheque, { soloEsta, transaction });
  const pagos = await Pago.findAll({
    where: { cheque_id: { [Op.in]: partes.map((p) => p.id) }, estado: { [Op.ne]: "anulado" } },
    transaction,
  });
  let anulados = 0;
  for (const p of pagos) {
    if (p.id === excluirPagoId) continue;
    // Anular el pago le saca esa salida al mes del débito. Pasaba por todas las
    // puertas sin mirar: volver a pendiente, anular, rechazar, desconciliar o
    // sacar el cheque del gasto, con septiembre cerrado, cambiaba septiembre.
    await verificarPeriodo(p.fecha, transaction, "el cheque ya se había debitado en ese mes");
    await p.update({ estado: "anulado" }, { transaction });
    anulados++;
  }
  return anulados;
}
