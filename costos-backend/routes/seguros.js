// Seguros: pagar y después repartir entre las obras (pedido de la contadora de
// Falube, 01/12/2026).
//
// El seguro del personal se le paga todo junto a la misma aseguradora (Sura):
// una transferencia por todos los obreros de todas las obras, más los de la
// oficina, el galpón y los supervisores. Ella partía esa transferencia en un
// gasto por obra, cada uno con su propio pago, y el banco mostraba uno y el
// sistema cuatro (hubo que cargar un gasto de $0,01 por redondeo).
//
// Ahora el pago es UN gasto de oficina, con su rubro de seguro y su pago tal
// como salió del banco. Se carga con el formulario de siempre (cheques,
// transferencia, comprobantes), marcado `reparto_pendiente`. Cuando se sabe
// cuánto es de cada obra se reparte acá: cada obra se lleva su parte directo y
// lo que no va a ninguna queda en la oficina, que se prorratea como siempre
// (utils/repartoGasto.js, guardarRepartoDirecto). La caja y el banco no
// cambian: solo dice de quién es el costo.
//
//   GET  /api/seguros                      → rubros de seguro, pagos y obras
//   POST /api/seguros/:id/repartir          { partes: [{ obra_id, importe }] }  (el primer reparto)
//   PUT  /api/seguros/:id/reparto           { partes }                          (corregirlo: pide motivo)

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import GastoObra from "../models/GastoObra.js";
import RubroFlujo from "../models/RubroFlujo.js";
import Obra from "../models/Obra.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { validarRepartoDirecto, guardarRepartoDirecto } from "../utils/repartoGasto.js";

const router = express.Router();
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

// Un rubro de seguro: el seguro del personal, de vida, de los obreros. La póliza
// de caución no: es una garantía de la obra y va aparte (Fondo de reparo).
export function esRubroDeSeguro(r) {
  const n = String(r?.nombre || "");
  if (/CAUCI|SEGURIDAD/i.test(n)) return false;
  return r?.subtipo === "seguros" || /\bSEGURO/i.test(n);
}

async function rubrosDeSeguro() {
  return (await RubroFlujo.findAll({ order: [["nombre", "ASC"]] })).filter(esRubroDeSeguro);
}

// Cómo quedó repartido un pago: lo de cada obra, lo de la oficina y si el
// reparto es por factura (ese se cambia desde el gasto, no desde acá).
function estadoDelReparto(g, filas, obras) {
  const monto = r2(g.monto);
  const partes = (filas || []).map((f) => ({
    obra_id: f.obra_id, obra: obras.get(Number(f.obra_id)) || `Obra ${f.obra_id}`, importe: r2(f.importe),
  }));
  const aObras = r2(partes.reduce((s, p) => s + p.importe, 0));
  return {
    partes, a_obras: aObras, en_oficina: r2(Math.max(0, monto - aObras)),
    por_factura: (filas || []).some((f) => f.factura_gasto_id != null),
    se_pasa: aObras > monto + 0.01,
  };
}

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const rubros = await rubrosDeSeguro();
    const idsRubro = rubros.map((r) => r.id);
    const where = { [Op.or]: [{ reparto_pendiente: true }, ...(idsRubro.length ? [{ rubro_flujo_id: { [Op.in]: idsRubro } }] : [])] };
    if (req.query.desde && req.query.hasta) where.fecha = { [Op.between]: [req.query.desde, req.query.hasta] };
    const gastos = await GastoAdministrativo.findAll({
      where, include: [{ model: GastoObra, as: "reparto", required: false }], order: [["fecha", "DESC"], ["id", "DESC"]],
    });
    const obras = await Obra.findAll({ attributes: ["id", "nombre", "activa"], order: [["nombre", "ASC"]] });
    const nombreObra = new Map(obras.map((o) => [o.id, o.nombre]));
    const nombreRubro = new Map(rubros.map((r) => [r.id, r.nombre]));
    const pagos = gastos.map((g) => ({
      id: g.id, fecha: g.fecha, proveedor: g.proveedor, descripcion: g.descripcion, monto: r2(g.monto),
      rubro_flujo_id: g.rubro_flujo_id, rubro: nombreRubro.get(g.rubro_flujo_id) || null,
      periodo: g.periodo || null, forma_pago: g.forma_pago, reparto_pendiente: !!g.reparto_pendiente,
      ...estadoDelReparto(g, g.reparto, nombreObra),
    }));
    res.json({
      rubros: rubros.map((r) => ({ id: r.id, nombre: r.nombre, usos: pagos.filter((p) => p.rubro_flujo_id === r.id).length })),
      pagos,
      pendientes: pagos.filter((p) => p.reparto_pendiente).length,
      obras: obras.map((o) => ({ id: o.id, nombre: o.nombre, activa: o.activa !== false })),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al traer los seguros" });
  }
});

async function repartir(req, res, { primero }) {
  try {
    const g = await GastoAdministrativo.findByPk(req.params.id, { include: [{ model: GastoObra, as: "reparto", required: false }] });
    if (!g) return res.status(404).json({ message: "El pago no existe." });
    const rubro = g.rubro_flujo_id ? await RubroFlujo.findByPk(g.rubro_flujo_id) : null;
    if (!g.reparto_pendiente && !esRubroDeSeguro(rubro)) {
      return res.status(400).json({ message: "Ese gasto no es un seguro: se reparte desde Gastos de la oficina." });
    }
    if ((g.reparto || []).some((f) => f.factura_gasto_id != null)) {
      return res.status(409).json({ message: "Este gasto está repartido factura por factura: el reparto se cambia desde el gasto (Gastos de la oficina)." });
    }
    if (primero && !g.reparto_pendiente) {
      return res.status(409).json({ message: "Este pago ya está repartido: para cambiarlo, corregí el reparto." });
    }
    // Un renglón vacío o en cero es "a esta obra no va nada".
    const partes = (Array.isArray(req.body?.partes) ? req.body.partes : [])
      .filter((p) => !(p?.importe === "" || p?.importe == null || Number(p.importe) === 0));
    const problema = validarRepartoDirecto(partes, g.monto);
    if (problema) return res.status(400).json({ message: problema });
    const ids = partes.map((p) => Number(p.obra_id));
    const obras = new Set(ids.length ? (await Obra.findAll({ where: { id: { [Op.in]: ids } }, attributes: ["id"] })).map((o) => o.id) : []);
    const falta = partes.find((p) => !obras.has(Number(p.obra_id)));
    if (falta) return res.status(400).json({ message: "Una de las obras elegidas no existe." });

    await sequelize.transaction(async (t) => {
      // Cambia el costo de las obras en el mes del gasto: ese mes tiene que estar abierto.
      await verificarPeriodo(g.fecha, t, "el pago es de ese mes");
      await guardarRepartoDirecto({ gastoAdminId: g.id, partes, transaction: t });
      if (g.reparto_pendiente || g.reparto_multiple) await g.update({ reparto_pendiente: false, reparto_multiple: false }, { transaction: t });
    });
    const filas = await GastoObra.findAll({ where: { gasto_admin_id: g.id } });
    const nombres = new Map((await Obra.findAll({ attributes: ["id", "nombre"] })).map((o) => [o.id, o.nombre]));
    res.json({ id: g.id, reparto_pendiente: false, ...estadoDelReparto(g, filas, nombres) });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error(e);
    res.status(500).json({ message: "Error al repartir el pago" });
  }
}

router.post("/:id/repartir", authMiddleware, hasRole(["admin", "operator"]), (req, res) => repartir(req, res, { primero: true }));
router.put("/:id/reparto", authMiddleware, hasRole(["admin", "operator"]), (req, res) => repartir(req, res, { primero: false }));

export default router;
