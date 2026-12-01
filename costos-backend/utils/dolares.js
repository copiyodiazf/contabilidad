// Los dólares de la empresa: cuántos hay, a qué cambio se compraron y qué se
// hizo con los que salieron (Dinero → Dólares).
//
// Lo pidió la contadora de Falube (25/11/2026): compran dólares, los guardan
// hasta que suba el cambio y después los usan, y quiere ver cuántos quedan.
//
// No hay tabla nueva: una compra de dólares es una inversión financiera de tipo
// "moneda_extranjera" (pesos que salen, cantidad de dólares y el cambio), y
// cada venta o uso es un rescate de esa inversión, que ahora guarda también
// cuántos dólares salieron (`rescates_inversion.cantidad`). Así el flujo de
// caja, el resultado (utils/inversiones.js) y la conciliación los leen como
// siempre: la compra es plata que sale (inversión) y la venta, plata que vuelve.
//
// Vender o usar dólares sale de las compras más viejas primero. Si la venta
// toma dólares de dos compras, deja un rescate en cada una con la misma
// `referencia` (PREFIJO_VENTA…), y se borra entera con ella.

import { Op } from "sequelize";
import InversionFinanciera from "../models/InversionFinanciera.js";
import RescateInversion from "../models/RescateInversion.js";
import { registrarRescate, borrarRescate, RescateError } from "./rescatesInversion.js";
import { esFecha, esFechaNoFutura } from "./validacion.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const r6 = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
const dia = (f) => String(f || "").slice(0, 10);
const ddmm = (f) => dia(f).split("-").reverse().join("/");
const usd = (n) => `US$ ${Number(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const CASI_CERO = 0.000001;

export const PREFIJO_VENTA = "dolares:";

/**
 * Cuántos dólares hay y cómo se llegó ahí. Devuelve:
 *   compras:     cada compra con lo que le queda (US$ y lo que costó eso en pesos);
 *   movimientos: compras y ventas en orden, con el saldo en dólares;
 *   disponibles, costo (en pesos, al cambio de cada compra) y cambio promedio.
 * Una venta cargada desde Inversiones sin la cantidad de dólares se estima con
 * el cambio de la compra (`estimado`); la última de una compra se lleva lo que quedaba.
 */
export async function posicionDolares({ transaction } = {}) {
  const invs = await InversionFinanciera.findAll({
    where: { tipo: "moneda_extranjera" }, order: [["fecha_confeccion", "ASC"], ["id", "ASC"]], transaction,
  });
  const rescates = invs.length ? await RescateInversion.findAll({
    where: { inversion_id: { [Op.in]: invs.map((i) => i.id) } }, order: [["fecha", "ASC"], ["id", "ASC"]], transaction,
  }) : [];

  const compras = [];
  const salidas = [];
  for (const inv of invs) {
    const comprados = r6(inv.cantidad);
    const cambio = Number(inv.precio_compra) || (comprados > 0 ? Number(inv.capital) / comprados : 0);
    let vendidos = 0;
    for (const r of rescates.filter((x) => x.inversion_id === inv.id)) {
      const estimado = r.cantidad === null || r.cantidad === undefined;
      const cantidad = !estimado ? r6(r.cantidad)
        : r.final ? r6(Math.max(comprados - vendidos, 0))
          : r6(cambio > 0 ? Number(r.monto) / cambio : 0);
      vendidos = r6(vendidos + cantidad);
      salidas.push({ r, inv, cantidad, estimado });
    }
    const quedan = inv.estado === "cancelada" ? 0 : r6(Math.max(comprados - vendidos, 0));
    compras.push({
      inversion_id: inv.id, fecha: dia(inv.fecha_confeccion), descripcion: inv.descripcion, entidad: inv.entidad || null,
      observaciones: inv.observaciones || null,
      comprados, cambio: r6(cambio), pesos: r2(inv.capital), vendidos, quedan, costo_quedan: r2(quedan * cambio),
      estado: inv.estado,
    });
  }

  // Las ventas: las de una misma operación (la misma referencia) van juntas.
  const ventas = new Map();
  for (const s of salidas) {
    const ref = s.r.referencia && s.r.referencia.startsWith(PREFIJO_VENTA) ? s.r.referencia : `rescate:${s.r.id}`;
    const v = ventas.get(ref) || {
      tipo: "venta", fecha: dia(s.r.fecha), referencia: ref.startsWith(PREFIJO_VENTA) ? ref : null,
      observaciones: s.r.observaciones || null, usd: 0, pesos: 0, estimado: false, rescates: [], compras: [],
    };
    v.usd = r6(v.usd + s.cantidad);
    v.pesos = r2(v.pesos + Number(s.r.monto));
    v.estimado = v.estimado || s.estimado;
    v.rescates.push(s.r.id);
    v.compras.push(s.inv.id);
    ventas.set(ref, v);
  }

  const movimientos = [
    ...compras.map((c) => ({
      tipo: "compra", fecha: c.fecha, inversion_id: c.inversion_id, descripcion: c.descripcion, entidad: c.entidad,
      observaciones: c.observaciones, usd: c.comprados, cambio: c.cambio, pesos: c.pesos,
    })),
    ...[...ventas.values()].map((v) => ({ ...v, cambio: v.usd > 0 ? r6(v.pesos / v.usd) : null })),
  ].sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.tipo === b.tipo ? 0 : a.tipo === "compra" ? -1 : 1));
  let saldo = 0;
  for (const m of movimientos) {
    saldo = r6(saldo + (m.tipo === "compra" ? m.usd : -m.usd));
    m.saldo_usd = saldo;
  }

  const disponibles = r6(compras.reduce((s, c) => s + c.quedan, 0));
  const costo = r2(compras.reduce((s, c) => s + c.costo_quedan, 0));
  return {
    disponibles, costo, cambio_promedio: disponibles > 0 ? r2(costo / disponibles) : null,
    compras, movimientos: movimientos.reverse(),
  };
}

/**
 * Vender o usar dólares: salen de las compras más viejas primero. Cada compra
 * de la que salen recibe un rescate con su parte (en pesos, al cambio de la
 * venta, y en dólares); la que se queda sin dólares se cierra con ese rescate.
 * `b`: { fecha, cantidad, tipo_cambio, observaciones }. Devuelve la referencia.
 */
export async function venderDolares(b, { transaction, usuarioId = null } = {}) {
  const cantidad = r6(b.cantidad);
  const cambio = Number(b.tipo_cambio);
  if (!esFecha(b.fecha)) throw new RescateError("Fecha inválida");
  if (!esFechaNoFutura(b.fecha)) throw new RescateError("La fecha no puede ser posterior a hoy");
  if (!(cantidad > 0)) throw new RescateError("Poné cuántos dólares salen");
  if (!(cambio > 0)) throw new RescateError("Poné el tipo de cambio");

  const { compras } = await posicionDolares({ transaction });
  const disponibles = compras.filter((c) => c.estado === "vigente" && c.quedan > CASI_CERO && c.fecha <= dia(b.fecha));
  const hay = r6(disponibles.reduce((s, c) => s + c.quedan, 0));
  if (cantidad > hay + CASI_CERO) {
    throw new RescateError(`Al ${ddmm(b.fecha)} hay ${usd(hay)}: no alcanzan para sacar ${usd(cantidad)}.`);
  }

  const referencia = `${PREFIJO_VENTA}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const totalPesos = r2(cantidad * cambio);
  let falta = cantidad;
  let pesosPuestos = 0;
  for (const c of disponibles) {
    if (falta <= CASI_CERO) break;
    const sale = r6(Math.min(falta, c.quedan));
    falta = r6(falta - sale);
    // La última parte se lleva el redondeo: la venta suma justo cantidad × cambio.
    const monto = falta <= CASI_CERO ? r2(totalPesos - pesosPuestos) : r2(sale * cambio);
    pesosPuestos = r2(pesosPuestos + monto);
    const inv = await InversionFinanciera.findByPk(c.inversion_id, { transaction, lock: transaction?.LOCK?.UPDATE });
    await registrarRescate(inv, {
      fecha: b.fecha, monto, cantidad: sale, final: c.quedan - sale <= CASI_CERO,
      referencia, observaciones: b.observaciones,
    }, { transaction, usuarioId });
  }
  return referencia;
}

/** Borra una venta entera (todos sus rescates). Las compras vuelven a tener esos dólares. */
export async function borrarVentaDolares(referencia, { transaction } = {}) {
  if (!String(referencia || "").startsWith(PREFIJO_VENTA)) throw new RescateError("Esa venta no se carga desde Dólares: borrala desde Inversiones", 400);
  const rescates = await RescateInversion.findAll({
    where: { referencia }, order: [["fecha", "DESC"], ["id", "DESC"]], transaction,
  });
  if (!rescates.length) throw new RescateError("Venta no encontrada", 404);
  for (const r of rescates) {
    const inv = await InversionFinanciera.findByPk(r.inversion_id, { transaction, lock: transaction?.LOCK?.UPDATE });
    if (inv) await borrarRescate(inv, r, { transaction });
  }
}
