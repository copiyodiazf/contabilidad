// Un cheque rechazado (sin fondos, firma, etc.).
//
// Lo que pasa en el banco y lo que registra la contadora:
//   1. El débito se revierte: el pago que había hecho el cheque se anula y el
//      gasto vuelve a quedar impago. La deuda con el proveedor sigue.
//   2. El banco cobra una comisión y el BCRA una multa: son gastos financieros
//      (gastos administrativos, rubro Impuestos y comisiones bancarias).
//   3. Normalmente se entrega otro cheque (o se paga de otra forma). El nuevo
//      cheque reemplaza al rechazado: queda en el mismo gasto, por lo mismo, y
//      el rechazado deja de contar.
//   4. O el mismo cheque se vuelve a presentar y esta vez se cobra
//      (redepositarCheque, «Registrar débito» en Cheques): queda debitado en
//      esa fecha, con el rechazo en su historia.
//
// Un cheque que paga varias facturas se rechaza entero: todas sus partes.

import { Op } from "sequelize";
import Cheque from "../models/Cheque.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Obra from "../models/Obra.js";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import { anularPagosDeCheque, registrarPagosDeCheque, disponibleDe } from "./pagosDeCheques.js";
import { buscarDuplicado, ChequeDuplicadoError, sumarImportes, recalcularMontoDeGasto } from "./cheques.js";
import { verificarPeriodo } from "./periodos.js";
import { calcularReparto } from "../routes/gastosAdmin.js";
import { verificarNumeroDeChequera, esChequeFisico } from "./chequeras.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
// El reemplazo de un cheque que era plata para una caja va a la misma caja.
const DUENIOS = ["gasto_id", "gasto_admin_id", "cancelacion_id", "movimiento_socio_id", "caja_id"];

export class RechazoError extends Error {
  constructor(message) { super(message); this.status = 400; }
}

async function partesDe(cheque, transaction) {
  if (!cheque.grupo_id) return [cheque];
  return Cheque.findAll({ where: { grupo_id: cheque.grupo_id }, order: [["id", "ASC"]], transaction });
}

async function recalcularGastos(partes, transaction) {
  for (const gasto_id of [...new Set(partes.map((p) => p.gasto_id).filter(Boolean))]) {
    await recalcularMontoDeGasto(gasto_id, transaction);
  }
}

// La comisión o la multa: un gasto administrativo ya debitado (con su pago).
async function gastoFinanciero({ fecha, monto, concepto, descripcion, banco, usuarioId, transaction }) {
  const rubro = await RubroFlujo.findOne({ where: { nombre: "IMPUESTOS Y COMISIONES BANCARIAS" }, transaction });
  const c = rubro ? await ConceptoGasto.findOne({ where: { rubro_id: rubro.id, nombre: concepto }, transaction }) : null;
  const obras = await Obra.findAll({ paranoid: false, transaction });
  const reparto = calcularReparto(obras, fecha);
  const g = await GastoAdministrativo.create({
    fecha, descripcion, categoria: "impuestos", monto: r2(monto), forma_pago: "transferencia",
    proveedor: banco || null, rubro_flujo_id: rubro?.id || null, concepto_id: c?.id || null,
    prorrateo_snapshot: reparto.length ? reparto : null,
  }, { transaction });
  // El banco ya lo debitó: queda pagado.
  const pago = await Pago.create({
    fecha, medio: "transferencia", importe: r2(monto), estado: "confirmado",
    banco: banco || null, referencia: "Débito bancario", creado_por_id: usuarioId,
  }, { transaction });
  await PagoImputacion.create({ pago_id: pago.id, gasto_admin_id: g.id, importe: r2(monto) }, { transaction });
  return g;
}

/**
 * @param {Object} b  { fecha, motivo, comision, multa,
 *                      reemplazo: { numero, banco, cuenta_bancaria_id, fecha_emision, fecha_vencimiento } | null,
 *                      permitir_duplicado }
 */
export async function rechazarCheque(cheque, b, { usuarioId = null, transaction }) {
  const partes = await partesDe(cheque, transaction);
  if (partes.some((p) => p.estado === "anulado")) throw new RechazoError(`El cheque N° ${cheque.numero} está anulado.`);
  if (partes.some((p) => p.estado === "rechazado")) throw new RechazoError(`El cheque N° ${cheque.numero} ya figura rechazado.`);
  await verificarPeriodo(b.fecha, transaction, "el rechazo cae en ese mes");

  // 1. Se revierte el débito: el gasto vuelve a deberse.
  await anularPagosDeCheque(cheque, { transaction });
  for (const p of partes) {
    await p.update({
      estado: "rechazado", fecha_rechazo: b.fecha, motivo_rechazo: b.motivo ? String(b.motivo).slice(0, 200) : null,
      fecha_pago: null,
    }, { transaction });
  }

  // 2. Comisión y multa.
  const banco = cheque.banco || null;
  const extra = {};
  if (Number(b.comision) > 0) {
    const g = await gastoFinanciero({
      fecha: b.fecha, monto: b.comision, concepto: "Comisión por cheque rechazado", banco, usuarioId, transaction,
      descripcion: `Comisión por cheque N° ${cheque.numero} rechazado`,
    });
    extra.rechazo_gasto_comision_id = g.id;
  }
  if (Number(b.multa) > 0) {
    const g = await gastoFinanciero({
      fecha: b.fecha, monto: b.multa, concepto: "Multa BCRA por cheque rechazado", banco, usuarioId, transaction,
      descripcion: `Multa BCRA por cheque N° ${cheque.numero} rechazado`,
    });
    extra.rechazo_gasto_multa_id = g.id;
  }
  if (Object.keys(extra).length) await partes[0].update(extra, { transaction });

  // 3. El cheque que lo reemplaza, parte por parte.
  const nuevos = [];
  const r = b.reemplazo;
  if (r && r.numero) {
    if (!r.fecha_vencimiento) throw new RechazoError("El cheque de reemplazo necesita vencimiento.");
    const permitir = b.permitir_duplicado === true || String(b.permitir_duplicado) === "true";
    if (!permitir) {
      const dup = await buscarDuplicado({ numero: r.numero, banco: r.banco }, transaction);
      if (dup) throw new ChequeDuplicadoError({ numero: r.numero, banco: r.banco });
    }
    // Si el rechazado era físico, el reemplazo también: de una chequera habilitada.
    if (await esChequeFisico(partes[0], transaction)) {
      await verificarNumeroDeChequera({ numero: r.numero, banco: r.banco, cuenta_bancaria_id: r.cuenta_bancaria_id }, transaction);
    }
    for (const p of partes) {
      const duenio = Object.fromEntries(DUENIOS.map((k) => [k, p[k] || null]));
      const nuevo = await Cheque.create({
        ...duenio,
        numero: String(r.numero).trim(), banco: r.banco || null,
        cuenta_bancaria_id: r.cuenta_bancaria_id ? Number(r.cuenta_bancaria_id) : null,
        importe: p.importe, beneficiario: p.beneficiario, concepto: p.concepto,
        fecha_emision: r.fecha_emision || b.fecha, fecha_vencimiento: r.fecha_vencimiento,
        estado: "pendiente", reemplaza_a_id: p.id,
        observaciones: `Reemplaza al cheque N° ${p.numero} rechazado`,
      }, { transaction });
      await p.update({ reemplazado_por_id: nuevo.id }, { transaction });
      nuevos.push(nuevo);
    }
    if (nuevos.length > 1) {
      for (const n of nuevos) await n.update({ grupo_id: nuevos[0].id }, { transaction });
    }
  }

  await recalcularGastos(partes, transaction);
  return { partes, reemplazos: nuevos };
}

/** Vuelve el cheque a pendiente: borra el reemplazo (si no se pagó) y la comisión y la multa. */
export async function deshacerRechazo(cheque, { transaction }) {
  const partes = await partesDe(cheque, transaction);
  if (!partes.some((p) => p.estado === "rechazado")) throw new RechazoError("El cheque no está rechazado.");
  await verificarPeriodo(cheque.fecha_rechazo, transaction, "el rechazo cae en ese mes");

  const reemplazos = await Cheque.findAll({
    where: { id: { [Op.in]: partes.map((p) => p.reemplazado_por_id).filter(Boolean) } }, transaction,
  });
  if (reemplazos.some((x) => x.estado === "pagado")) {
    throw new RechazoError("El cheque que lo reemplazó ya se debitó: no se puede deshacer el rechazo.");
  }
  for (const x of reemplazos) await x.destroy({ force: true, transaction });

  const conGastos = partes.find((p) => p.rechazo_gasto_comision_id || p.rechazo_gasto_multa_id);
  for (const id of [conGastos?.rechazo_gasto_comision_id, conGastos?.rechazo_gasto_multa_id].filter(Boolean)) {
    const imps = await PagoImputacion.findAll({ where: { gasto_admin_id: id }, transaction });
    for (const i of imps) {
      await Pago.update({ estado: "anulado" }, { where: { id: i.pago_id }, transaction });
    }
    await GastoAdministrativo.destroy({ where: { id }, transaction });
  }

  for (const p of partes) {
    await p.update({
      estado: "pendiente", fecha_rechazo: null, motivo_rechazo: null, reemplazado_por_id: null,
      rechazo_gasto_comision_id: null, rechazo_gasto_multa_id: null,
    }, { transaction });
  }
  await recalcularGastos(partes, transaction);
  return partes;
}

const dmy = (f) => String(f || "").slice(0, 10).split("-").reverse().join("/");

/**
 * El cheque rechazado se volvió a depositar y esta vez se cobró. Queda
 * debitado en esa fecha y su gasto, pagado ese día. El rechazo queda en su
 * historia: la fecha y el motivo se conservan, y la comisión y la multa también
 * (se cobraron igual).
 * Antes solo se podía deshacer el rechazo, que lo borraba como si no hubiera
 * pasado, o cargar un cheque de reemplazo, que no hubo. El 16511534 de Handorf
 * (Falube) rebotó sin fondos el 27/02 y se cobró el 03/03: Aylen registró el
 * rechazo y no tenía cómo registrar el débito nuevo (17/12/2026).
 */
export async function redepositarCheque(cheque, { fecha, usuarioId = null, transaction }) {
  const partes = await partesDe(cheque, transaction);
  if (!partes.every((p) => p.estado === "rechazado")) throw new RechazoError(`El cheque N° ${cheque.numero} no está rechazado.`);
  if (partes.some((p) => p.reemplazado_por_id)) {
    throw new RechazoError(`El cheque N° ${cheque.numero} ya tiene un cheque de reemplazo: la deuda la paga ese. Si en realidad se cobró este, primero deshacé el rechazo.`);
  }
  const rechazo = String(cheque.fecha_rechazo || "").slice(0, 10);
  if (rechazo && String(fecha) < rechazo) throw new RechazoError(`El débito no puede ser anterior al rechazo (${dmy(rechazo)}).`);
  await verificarPeriodo(fecha, transaction, "el débito cae en ese mes");
  // Si mientras tanto el gasto se pagó de otra forma, el cheque no se cobró de
  // nuevo: sería pagarlo dos veces.
  for (const p of partes) {
    const duenio = p.gasto_id ? { gasto_id: p.gasto_id } : p.gasto_admin_id ? { gasto_admin_id: p.gasto_admin_id } : null;
    if (!duenio) continue;
    const disponible = await disponibleDe(duenio, transaction);
    if (Math.round(Number(p.importe_cancela ?? p.importe) * 100) - Math.round(disponible * 100) > 1) {
      throw new RechazoError(`El gasto del cheque N° ${p.numero} ya está pagado por otro lado (le quedan $${disponible.toLocaleString("es-AR", { minimumFractionDigits: 2 })} por pagar): si se pagó con otro medio, el cheque no se volvió a cobrar.`);
    }
  }
  const nota = `Rechazado el ${dmy(rechazo)}${cheque.motivo_rechazo ? ` (${cheque.motivo_rechazo})` : ""} y debitado después, el ${dmy(fecha)}.`;
  for (const p of partes) {
    await p.update({ estado: "pagado", fecha_pago: fecha, observaciones: [p.observaciones, nota].filter(Boolean).join(" · ").slice(0, 500) }, { transaction });
  }
  await recalcularGastos(partes, transaction);
  await registrarPagosDeCheque(partes[0], { fecha, transaction, usuarioId });
  return partes;
}

