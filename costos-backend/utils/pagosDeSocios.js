// Gastos que paga un socio de su bolsillo.
//
// El gasto queda pagado (el proveedor no nos reclama nada) pero la plata no
// salió de la empresa: la empresa le queda debiendo al socio. Eso vive en
// Socios como un movimiento "gasto_pagado", atado al pago. Después se le
// devuelve con reintegros, y el saldo del socio dice cuánto se le debe.

import { Op } from "sequelize";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import Socio from "../models/Socio.js";
import MovimientoSocio, { GASTO_PAGADO, EN_ESPECIE } from "../models/MovimientoSocio.js";
import RendicionCaja from "../models/RendicionCaja.js";
import { verificarRendicionElegible, verificarQueSigueAbierta, resumenDe, RendicionError } from "./rendiciones.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

export class SocioError extends Error {
  constructor(message) { super(message); this.status = 400; }
}
export { RendicionError };

// El medio del pago: el socio pagó en efectivo o por transferencia.
const medioDe = (forma) => (["efectivo", "transferencia", "debito_automatico"].includes(forma) ? forma : "otro");

/** Un movimiento "gasto pagado" por cada imputación de un pago de socio. */
export async function registrarMovimientosDePago(pago, { descripcion = null, transaction }) {
  if (!pago.socio_id || pago.estado === "anulado") return;
  const imps = await PagoImputacion.findAll({ where: { pago_id: pago.id }, transaction });
  for (const i of imps) {
    await MovimientoSocio.create({
      socio_id: pago.socio_id, tipo: GASTO_PAGADO, fecha: pago.fecha, importe: r2(i.importe),
      forma: medioDe(pago.medio), descripcion: descripcion ? String(descripcion).slice(0, 300) : null,
      gasto_id: i.gasto_id || null, gasto_admin_id: i.gasto_admin_id || null, pago_id: pago.id,
      rendicion_id: pago.rendicion_id || null,
      creado_por_id: pago.creado_por_id || null,
    }, { transaction });
  }
}

/** El pago cambió (fecha, estado): sus movimientos lo siguen. */
export async function sincronizarMovimientosDePago(pago, { transaction }) {
  if (!pago.socio_id) return;
  const movs = await MovimientoSocio.findAll({ where: { pago_id: pago.id }, transaction });
  if (pago.estado === "anulado") {
    for (const m of movs) await m.destroy({ transaction });
    return;
  }
  if (!movs.length) return registrarMovimientosDePago(pago, { transaction });
  for (const m of movs) await m.update({ fecha: pago.fecha }, { transaction });
}

export async function quitarMovimientosDePago(pagoId, { transaction }) {
  await MovimientoSocio.destroy({ where: { pago_id: pagoId }, transaction });
}

// Los pagos de socio de un gasto.
async function pagosDeSocioDe(duenio, transaction) {
  const imps = await PagoImputacion.findAll({ where: duenio, transaction });
  if (!imps.length) return [];
  return Pago.findAll({
    where: { id: { [Op.in]: imps.map((i) => i.pago_id) }, socio_id: { [Op.ne]: null }, estado: { [Op.ne]: "anulado" } },
    order: [["id", "ASC"]], transaction,
  });
}

/** El socio que pagó el gasto (o null). */
export async function socioQuePagoElGasto(duenio, transaction) {
  const pagos = await pagosDeSocioDe(duenio, transaction);
  return pagos[0]?.socio_id || null;
}

/** La rendición de caja en la que vino el gasto (o null), con su número y estado. */
export async function rendicionDelGasto(duenio, transaction) {
  const pagos = await pagosDeSocioDe(duenio, transaction);
  const id = pagos.find((p) => p.rendicion_id)?.rendicion_id;
  if (!id) return null;
  const r = await RendicionCaja.findByPk(id, { transaction });
  if (!r) return null;
  const resumen = await resumenDe(r.id, { transaction });
  return { id: r.id, numero: r.numero, estado: resumen.estado, estado_texto: resumen.estado_texto };
}

/**
 * Desde el formulario del gasto: "lo pagó un socio". Deja un único pago del
 * socio por el total del gasto (o ninguno, si se sacó la marca).
 *
 * `rendicionId`: la rendición de caja del folio. Sin mandarlo queda la que
 * tenía; vacío, ninguna. Un gasto de una rendición ya pagada con cheque se
 * puede corregir, pero no sacar de ahí: el cheque se hizo por ese folio.
 */
export async function sincronizarPagoDeSocio({ duenio, socioId, rendicionId, monto, fecha, forma, descripcion, usuarioId, transaction }) {
  const existentes = await pagosDeSocioDe(duenio, transaction);
  const id = socioId ? Number(socioId) : null;

  const actual = existentes.find((p) => p.rendicion_id)?.rendicion_id || null;
  const mismoSocio = !!id && existentes.some((p) => p.socio_id === id);
  // Sin decir nada: queda la que tenía, salvo que cambie el socio (la rendición es de él).
  const pedida = rendicionId === undefined ? (mismoSocio ? actual : null) : (rendicionId ? Number(rendicionId) : null);
  if (actual && (pedida !== actual || !mismoSocio)) await verificarQueSigueAbierta(actual, { transaction });
  if (id && pedida && (pedida !== actual || !mismoSocio)) await verificarRendicionElegible(pedida, id, { transaction });

  // Sacaron la marca, o cambiaron de socio: los pagos anteriores se van.
  const quedan = id ? existentes.filter((p) => p.socio_id === id) : [];
  for (const p of existentes.filter((x) => !quedan.includes(x))) {
    await quitarMovimientosDePago(p.id, { transaction });
    await PagoImputacion.destroy({ where: { pago_id: p.id }, transaction });
    await p.destroy({ transaction });
  }
  if (!id) return null;

  const socio = await Socio.findByPk(id, { transaction });
  if (!socio) throw new SocioError("El socio elegido no existe.");
  const importe = r2(monto);
  if (!(importe > 0)) throw new SocioError("El gasto tiene que tener importe para que lo pague un socio.");

  let pago = quedan[0];
  for (const extra of quedan.slice(1)) {
    await quitarMovimientosDePago(extra.id, { transaction });
    await PagoImputacion.destroy({ where: { pago_id: extra.id }, transaction });
    await extra.destroy({ transaction });
  }
  if (pago) {
    await pago.update({ fecha, importe, medio: medioDe(forma), tercero: socio.nombre, rendicion_id: pedida }, { transaction });
    await PagoImputacion.update({ importe }, { where: { pago_id: pago.id }, transaction });
    await quitarMovimientosDePago(pago.id, { transaction });
  } else {
    pago = await Pago.create({
      fecha, medio: medioDe(forma), importe, estado: "confirmado",
      pagado_por_tercero: true, tercero: socio.nombre, socio_id: socio.id,
      referencia: "Pagado por el socio", creado_por_id: usuarioId, origen: "manual",
      rendicion_id: pedida,
    }, { transaction });
    await PagoImputacion.create({ pago_id: pago.id, ...duenio, importe }, { transaction });
  }
  await registrarMovimientosDePago(pago, { descripcion, transaction });
  return pago;
}

// Gasto a la papelera / restaurado: los movimientos del socio lo acompañan.
// Lo que un gasto deja en Socios: lo que pagó el socio de su bolsillo y el
// material que se llevó un socio de la compra (retiro en especie,
// utils/repartoGasto.js). Se va a la papelera con el gasto y vuelve con él.
const DEL_GASTO = { [Op.or]: [{ tipo: GASTO_PAGADO }, { tipo: "retiro", forma: EN_ESPECIE }] };
export async function quitarMovimientosDeGasto(duenio, { transaction }) {
  await MovimientoSocio.destroy({ where: { ...duenio, ...DEL_GASTO }, transaction });
}
export async function restaurarMovimientosDeGasto(duenio, { transaction }) {
  await MovimientoSocio.restore({ where: { ...duenio, ...DEL_GASTO }, transaction });
}
