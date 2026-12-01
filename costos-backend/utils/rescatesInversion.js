// Los rescates de una inversión (models/RescateInversion.js): leerlos,
// cargarlos y borrarlos, y dejar al día el resumen que guarda la inversión.
//
// Una inversión se rescata en partes (un fondo, títulos, dólares) y el último
// rescate la cierra. El plazo fijo se cobra de una vez. Cuánto de cada rescate
// es capital lo calcula utils/inversiones.js (desgloseRescates): primero el
// capital, y el resultado en el último.
//
// La inversión sigue guardando el resumen —estado, fecha_cancelacion (la del
// rescate final) y monto_cobrado (todo lo cobrado)— porque lo usan el filtro
// por estado del listado y los informes que solo preguntan si está cobrada.

import { Op } from "sequelize";
import RescateInversion from "../models/RescateInversion.js";
import { tieneTasa } from "./inversiones.js";
import { verificarPeriodo } from "./periodos.js";
import { esFecha, esFechaNoFutura, esMonto } from "./validacion.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const dia = (f) => String(f || "").slice(0, 10);
const ddmm = (f) => dia(f).split("-").reverse().join("/");

export class RescateError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

/** Los rescates de varias inversiones: Map inversion_id → [rescates], en orden. */
export async function rescatesPorInversion(ids, { transaction } = {}) {
  const mapa = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return mapa;
  const filas = await RescateInversion.findAll({
    where: { inversion_id: { [Op.in]: ids } }, order: [["fecha", "ASC"], ["id", "ASC"]], transaction,
  });
  for (const r of filas) {
    if (!mapa.has(r.inversion_id)) mapa.set(r.inversion_id, []);
    mapa.get(r.inversion_id).push(r);
  }
  return mapa;
}

// El resumen que guarda la inversión, sacado de sus rescates.
async function sincronizarResumen(inv, { transaction }) {
  const rescates = await RescateInversion.findAll({ where: { inversion_id: inv.id }, transaction });
  const final = rescates.find((r) => r.final);
  await inv.update({
    estado: final ? "cancelada" : "vigente",
    fecha_cancelacion: final ? final.fecha : null,
    monto_cobrado: rescates.length ? r2(rescates.reduce((s, r) => s + Number(r.monto), 0)) : null,
  }, { transaction });
}

// Un rescate nuevo o borrado cambia cuánto es capital en los que vienen
// después (el capital se devuelve en orden): ninguno puede caer en un mes cerrado.
async function verificarMeses(inv, fecha, { transaction, contexto }) {
  const despues = await RescateInversion.findAll({
    where: { inversion_id: inv.id, fecha: { [Op.gte]: dia(fecha) } }, transaction,
  });
  await verificarPeriodo([dia(fecha), ...despues.map((r) => dia(r.fecha))], transaction, contexto);
}

/**
 * Carga un rescate. `b`: { fecha, monto, final, cantidad, referencia, observaciones }.
 * Para compatibilidad, `monto_cobrado` vale como `monto`.
 */
export async function registrarRescate(inv, b, { transaction, usuarioId = null } = {}) {
  const monto = b.monto ?? b.monto_cobrado;
  const conTasa = tieneTasa(inv);
  if (conTasa && b.final === false) throw new RescateError("Un plazo fijo se cobra entero, de una vez: no tiene rescates parciales");
  const final = conTasa ? true : !!b.final;
  if (inv.estado !== "vigente") throw new RescateError("La inversión ya está cobrada. Para corregirla, borrá su último rescate");
  if (!esFecha(b.fecha)) throw new RescateError("Fecha inválida");
  if (!esFechaNoFutura(b.fecha)) throw new RescateError("La fecha no puede ser posterior a hoy");
  if (dia(b.fecha) < dia(inv.fecha_confeccion)) throw new RescateError("No puede rescatarse antes de haberse hecho");
  // El último puede ser por cero (se perdió todo); uno parcial tiene que traer plata.
  if (!esMonto(monto, { permitirCero: final })) {
    throw new RescateError(final ? "Falta el monto cobrado" : "Falta el monto rescatado (mayor a cero)");
  }
  if (final) {
    const posterior = await RescateInversion.findOne({
      where: { inversion_id: inv.id, fecha: { [Op.gt]: dia(b.fecha) } }, order: [["fecha", "DESC"]], transaction,
    });
    if (posterior) throw new RescateError(`El último rescate no puede ser anterior a otro: hay uno del ${ddmm(posterior.fecha)}`);
  }
  // Dólares: cuántos salen (optativo; Dinero → Dólares lo manda siempre).
  const cantidad = b.cantidad === undefined || b.cantidad === null || b.cantidad === "" ? null : Number(b.cantidad);
  if (cantidad !== null && !(cantidad > 0)) throw new RescateError("La cantidad de dólares tiene que ser mayor a cero");
  await verificarMeses(inv, b.fecha, { transaction, contexto: "el rescate cae en un mes cerrado o cambia uno de un mes cerrado" });
  const rescate = await RescateInversion.create({
    inversion_id: inv.id, fecha: dia(b.fecha), monto: r2(monto), final,
    cantidad: cantidad !== null ? Math.round(cantidad * 1e6) / 1e6 : null,
    referencia: b.referencia ? String(b.referencia).slice(0, 255) : null,
    observaciones: b.observaciones ? String(b.observaciones).slice(0, 300) : null,
    creado_por_id: usuarioId,
  }, { transaction });
  await sincronizarResumen(inv, { transaction });
  return rescate;
}

/** Borra un rescate. Si era el final, la inversión vuelve a quedar vigente. */
export async function borrarRescate(inv, rescate, { transaction } = {}) {
  await verificarMeses(inv, rescate.fecha, { transaction, contexto: "el rescate es de un mes cerrado o cambia uno de un mes cerrado" });
  await rescate.destroy({ transaction });
  await sincronizarResumen(inv, { transaction });
}

/**
 * Cambia si un rescate es el último, sin borrarlo. Pasa que se carga el último
 * como parcial: la inversión queda abierta sin nada invertido (MDF, FIMA MIX I,
 * 12/11/2026). Solo el rescate más reciente puede ser el último.
 */
export async function cambiarFinal(inv, rescate, final, { transaction } = {}) {
  if (final === !!rescate.final) return;
  if (final) {
    if (inv.estado !== "vigente") throw new RescateError("La inversión ya tiene su último rescate");
    const posterior = await RescateInversion.findOne({
      where: { inversion_id: inv.id, fecha: { [Op.gt]: dia(rescate.fecha) } }, transaction,
    });
    if (posterior) throw new RescateError(`Hay un rescate posterior (${ddmm(posterior.fecha)}): el último es ese`);
  } else if (tieneTasa(inv)) {
    throw new RescateError("Un plazo fijo se cobra entero, de una vez: no tiene rescates parciales");
  }
  await verificarMeses(inv, rescate.fecha, { transaction, contexto: "el rescate es de un mes cerrado" });
  await rescate.update({ final }, { transaction });
  await sincronizarResumen(inv, { transaction });
}

/** Reabrir: se borra el rescate final (los parciales quedan). */
export async function reabrirInversion(inv, { transaction } = {}) {
  const final = await RescateInversion.findOne({ where: { inversion_id: inv.id, final: true }, transaction });
  if (final) return borrarRescate(inv, final, { transaction });
  // Una cancelada sin rescate final (no debería pasar después de la migración).
  await sincronizarResumen(inv, { transaction });
}

/** Al borrar la inversión, sus rescates se van con ella. */
export async function borrarRescatesDe(inv, { transaction } = {}) {
  await RescateInversion.destroy({ where: { inversion_id: inv.id }, transaction });
}
