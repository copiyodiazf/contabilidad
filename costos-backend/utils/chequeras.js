// ── Chequeras físicas ─────────────────────────────────────────────────────
// Un cheque físico se emite con un número de una chequera retirada del banco.
// Antes se cargaba cualquier número y solo se controlaba que no se repitiera.
// Ahora, si la cuenta emisora tiene chequeras cargadas, el número tiene que
// ser de una activa (models/Chequera.js). Lo pidió un socio.
//
// Qué cuenta se mira: la cuenta emisora del cheque; si no la tiene, las
// cuentas de su banco. Una cuenta sin chequeras cargadas no se controla.
// Los echeqs no tienen chequera: no pasan por acá.

import { Op } from "sequelize";
import Chequera from "../models/Chequera.js";
import CuentaBancaria from "../models/CuentaBancaria.js";
import Cheque from "../models/Cheque.js";

export class ChequeraError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
    this.codigo = "FUERA_DE_CHEQUERA";
  }
}

const digitos = (v) => String(v ?? "").replace(/\D/g, "");
const norm = (s) => String(s || "").trim().toLowerCase();

// Las cuentas que corresponden al cheque: la suya, o las de su banco.
async function cuentasDe({ cuenta_bancaria_id, banco }, transaction) {
  if (cuenta_bancaria_id) {
    const c = await CuentaBancaria.findByPk(Number(cuenta_bancaria_id), { transaction });
    return c ? [c] : [];
  }
  if (!banco) return [];
  return (await CuentaBancaria.findAll({ transaction }))
    .filter((c) => norm(c.banco) === norm(banco) || norm(c.nombre) === norm(banco));
}

// Los números ya usados de una chequera: cheques de su cuenta (o sin cuenta,
// del mismo banco) dentro del rango. Un anulado también gastó su papel.
export async function usadosDe(chequera, transaction) {
  const cuenta = await CuentaBancaria.findByPk(chequera.cuenta_bancaria_id, { transaction });
  const desde = Number(chequera.desde), hasta = Number(chequera.hasta);
  const cheques = await Cheque.findAll({
    where: {
      [Op.or]: [
        { cuenta_bancaria_id: chequera.cuenta_bancaria_id },
        ...(cuenta?.banco ? [{ cuenta_bancaria_id: null, banco: cuenta.banco }] : []),
      ],
    },
    attributes: ["id", "numero"], transaction,
  });
  const usados = new Set();
  for (const c of cheques) {
    const n = Number(digitos(c.numero));
    if (n >= desde && n <= hasta) usados.add(n);
  }
  return usados;
}

// El primer número libre de una chequera (null si está terminada).
export async function proximoLibre(chequera, transaction) {
  const usados = await usadosDe(chequera, transaction);
  for (let n = Number(chequera.desde); n <= Number(chequera.hasta); n++) if (!usados.has(n)) return n;
  return null;
}

// El estado de una chequera para mostrarla: cuántos quedan y cuál sigue.
export async function resumenDe(chequera, transaction) {
  const usados = await usadosDe(chequera, transaction);
  const total = Number(chequera.hasta) - Number(chequera.desde) + 1;
  let proximo = null;
  for (let n = Number(chequera.desde); n <= Number(chequera.hasta); n++) if (!usados.has(n)) { proximo = n; break; }
  return { total, usados: usados.size, disponibles: total - usados.size, proximo };
}

// El primer número libre de las chequeras activas de una cuenta.
export async function proximoDeCuenta(cuentaBancariaId, transaction) {
  const activas = await Chequera.findAll({
    where: { cuenta_bancaria_id: Number(cuentaBancariaId), activa: true },
    order: [["desde", "ASC"]], transaction,
  });
  for (const c of activas) {
    const n = await proximoLibre(c, transaction);
    if (n !== null) return { numero: n, chequera_id: c.id };
  }
  return null;
}

/**
 * Corta si el número de un cheque físico no es de una chequera activa de su
 * cuenta. Se llama solo al cargar un cheque nuevo o al cambiarle el número o
 * la cuenta: los ya cargados no se revisan.
 */
export async function verificarNumeroDeChequera(cheque, transaction) {
  const cuentas = await cuentasDe(cheque, transaction);
  if (!cuentas.length) return;
  const todas = await Chequera.findAll({
    where: { cuenta_bancaria_id: { [Op.in]: cuentas.map((c) => c.id) } }, order: [["desde", "ASC"]], transaction,
  });
  if (!todas.length) return; // la cuenta todavía no tiene chequeras cargadas
  const n = Number(digitos(cheque.numero));
  const activas = todas.filter((c) => c.activa);
  if (activas.some((c) => n >= Number(c.desde) && n <= Number(c.hasta))) return;

  const nombres = cuentas.map((c) => c.nombre).join(" / ");
  let sugerencia = "";
  for (const c of activas) {
    const p = await proximoLibre(c, transaction);
    if (p !== null) { sugerencia = ` El próximo libre es el ${p}.`; break; }
  }
  throw new ChequeraError(
    `El cheque N° ${cheque.numero} no es de una chequera habilitada de ${nombres}. ` +
    (activas.length
      ? `Las habilitadas son: ${activas.map((c) => `del ${c.desde} al ${c.hasta}`).join(", ")}.${sugerencia}`
      : "No tiene ninguna chequera activa.") +
    " Si es de una chequera nueva, cargala primero en Cheques → Chequeras."
  );
}

// ¿El cheque es físico? Se sabe por lo que paga: la forma de pago del gasto,
// el medio de la devolución a otra empresa o la forma del movimiento de socio.
export async function esChequeFisico(cheque, transaction) {
  if (cheque.gasto_id) {
    const { default: Gasto } = await import("../models/Gasto.js");
    return (await Gasto.findByPk(cheque.gasto_id, { attributes: ["forma_pago"], transaction }))?.forma_pago === "cheque";
  }
  if (cheque.gasto_admin_id) {
    const { default: GastoAdministrativo } = await import("../models/GastoAdministrativo.js");
    return (await GastoAdministrativo.findByPk(cheque.gasto_admin_id, { attributes: ["forma_pago"], transaction }))?.forma_pago === "cheque";
  }
  if (cheque.cancelacion_id) {
    const { default: CancelacionRelacionada } = await import("../models/CancelacionRelacionada.js");
    return (await CancelacionRelacionada.findByPk(cheque.cancelacion_id, { attributes: ["medio"], transaction }))?.medio === "cheque";
  }
  if (cheque.movimiento_socio_id) {
    const { default: MovimientoSocio } = await import("../models/MovimientoSocio.js");
    return (await MovimientoSocio.findByPk(cheque.movimiento_socio_id, { attributes: ["forma"], transaction }))?.forma === "cheque";
  }
  // Emitido sin gasto todavía: lo dice su tipo.
  return cheque.tipo === "cheque";
}
