// Seguros y pólizas de caución: pagar y después repartir entre las obras
// (pedido de la contadora de Falube, 01/12/2026).
//
// El seguro del personal se le paga todo junto a la misma aseguradora (Sura):
// una transferencia por todos los obreros de todas las obras, más los de la
// oficina, el galpón y los supervisores. Ella partía esa transferencia en un
// gasto por obra, cada uno con su propio pago, y el banco mostraba uno y el
// sistema cuatro (hubo que cargar un gasto de $0,01 por redondeo). Con las
// pólizas de caución pasa lo mismo: la aseguradora (Alba) cobra juntas las de
// varias obras, y en Falube esos pagos quedaban enteros en la oficina
// ("Gastos de certificado"), aunque la caución es costo de la obra que garantiza.
// Las contadoras pidieron el mismo tratamiento para las dos (01/12/2026).
//
// El pago es UN gasto de oficina, con su rubro y su pago tal como salió del
// banco. Se carga con el formulario de siempre (cheques, transferencia,
// comprobantes), marcado `reparto_pendiente`. Cuando se sabe cuánto es de cada
// obra se reparte acá: cada obra se lleva su parte directo y lo que no va a
// ninguna queda en la oficina, que se prorratea como siempre
// (utils/repartoGasto.js, guardarRepartoDirecto). La caja y el banco no
// cambian: solo dice de quién es el costo.
//
//   GET  /api/seguros?tipo=seguros|caucion  → rubros, pagos y obras de ese tipo
// Una parte puede ir a OTRA EMPRESA (`cuenta_relacionada_id`): en Falube el
// seguro de un empleado de MDF va en el mismo pago a Sura. No es costo de
// Falube: queda como lo que MDF le debe, en Deudas y créditos.
//
//   POST /api/seguros/:id/repartir          { partes: [{ obra_id | cuenta_relacionada_id, importe }] }  (el primer reparto)
//   PUT  /api/seguros/:id/reparto           { partes }                          (corregirlo: pide motivo)

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import GastoObra from "../models/GastoObra.js";
import RubroFlujo from "../models/RubroFlujo.js";
import Obra from "../models/Obra.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { validarRepartoDirecto, guardarRepartoDirecto, responderSiReparto } from "../utils/repartoGasto.js";

const router = express.Router();
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

// Un rubro de póliza de caución: "POLIZA DE CAUCION", "POLIZAS DE OBRAS EN
// CURSO / TERMINADAS" (Falube), "POLIZA DE SEGURO DE CAUCION" (MDF).
export function esRubroDeCaucion(r) {
  const n = String(r?.nombre || "");
  return r?.subtipo === "caucion" || /CAUCI|P[OÓ]LIZA/i.test(n);
}
// Un rubro de seguro: el seguro del personal, de vida, de los obreros.
export function esRubroDeSeguro(r) {
  const n = String(r?.nombre || "");
  if (esRubroDeCaucion(r) || /SEGURIDAD/i.test(n)) return false;
  return r?.subtipo === "seguros" || /\bSEGURO/i.test(n);
}
// La aseguradora de caución, aunque el pago esté en otro rubro: en Falube los
// pagos grandes a Alba Caución están en "GASTOS DE CERTIFICADO".
const esAseguradoraDeCaucion = (proveedor) => /CAUCI/i.test(String(proveedor || ""));
const TIPOS = ["seguros", "caucion"];

async function rubrosPorTipo() {
  const todos = await RubroFlujo.findAll({ order: [["nombre", "ASC"]] });
  return { seguros: todos.filter(esRubroDeSeguro), caucion: todos.filter(esRubroDeCaucion) };
}

// De qué tipo es un pago: por su rubro; si el rubro no lo dice, una aseguradora
// de caución es caución, y un pago marcado para repartir es un seguro. null: ninguno.
function tipoDe(g, rubros) {
  const id = g.rubro_flujo_id;
  if (rubros.caucion.some((r) => r.id === id)) return "caucion";
  if (rubros.seguros.some((r) => r.id === id)) return "seguros";
  if (esAseguradoraDeCaucion(g.proveedor)) return "caucion";
  return g.reparto_pendiente ? "seguros" : null;
}

// Cómo quedó repartido un pago: lo de cada obra, lo de otra empresa (pagado
// por cuenta de ella: queda como crédito), lo de la oficina y si el reparto es
// por factura (ese se cambia desde el gasto, no desde acá).
function estadoDelReparto(g, filas, obras, cuentas) {
  const monto = r2(g.monto);
  const partes = (filas || []).map((f) => (f.cuenta_relacionada_id
    ? { cuenta_relacionada_id: f.cuenta_relacionada_id, empresa: cuentas.get(Number(f.cuenta_relacionada_id)) || "Otra empresa", importe: r2(f.importe) }
    : { obra_id: f.obra_id, obra: obras.get(Number(f.obra_id)) || `Obra ${f.obra_id}`, importe: r2(f.importe) }));
  const asignado = r2(partes.reduce((s, p) => s + p.importe, 0));
  return {
    partes,
    a_obras: r2(partes.filter((p) => p.obra_id).reduce((s, p) => s + p.importe, 0)),
    a_otras_empresas: r2(partes.filter((p) => p.cuenta_relacionada_id).reduce((s, p) => s + p.importe, 0)),
    en_oficina: r2(Math.max(0, monto - asignado)),
    por_factura: (filas || []).some((f) => f.factura_gasto_id != null),
    se_pasa: asignado > monto + 0.01,
  };
}
const nombresDeCuentas = async () => new Map((await CuentaRelacionada.findAll({ attributes: ["id", "nombre"] })).map((c) => [c.id, c.nombre]));

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const tipo = TIPOS.includes(req.query.tipo) ? req.query.tipo : "seguros";
    const rubros = await rubrosPorTipo();
    const ids = [...rubros.seguros, ...rubros.caucion].map((r) => r.id);
    const where = {
      [Op.or]: [
        { reparto_pendiente: true },
        { proveedor: { [Op.like]: "%cauci%" } },
        ...(ids.length ? [{ rubro_flujo_id: { [Op.in]: ids } }] : []),
      ],
    };
    if (req.query.desde && req.query.hasta) where.fecha = { [Op.between]: [req.query.desde, req.query.hasta] };
    const gastos = await GastoAdministrativo.findAll({
      where, include: [{ model: GastoObra, as: "reparto", required: false }], order: [["fecha", "DESC"], ["id", "DESC"]],
    });
    const obras = await Obra.findAll({ attributes: ["id", "nombre", "activa"], order: [["nombre", "ASC"]] });
    const nombreObra = new Map(obras.map((o) => [o.id, o.nombre]));
    const cuentas = await CuentaRelacionada.findAll({ attributes: ["id", "nombre", "tipo", "activo"], order: [["nombre", "ASC"]] });
    const nombreCuenta = new Map(cuentas.map((c) => [c.id, c.nombre]));
    const nombreRubro = new Map((await RubroFlujo.findAll({ attributes: ["id", "nombre"] })).map((r) => [r.id, r.nombre]));
    const todos = gastos.map((g) => ({
      id: g.id, tipo: tipoDe(g, rubros), fecha: g.fecha, proveedor: g.proveedor, descripcion: g.descripcion, monto: r2(g.monto),
      rubro_flujo_id: g.rubro_flujo_id, rubro: nombreRubro.get(g.rubro_flujo_id) || null,
      periodo: g.periodo || null, forma_pago: g.forma_pago, reparto_pendiente: !!g.reparto_pendiente,
      ...estadoDelReparto(g, g.reparto, nombreObra, nombreCuenta),
    })).filter((p) => p.tipo);
    const pagos = todos.filter((p) => p.tipo === tipo);
    res.json({
      tipo,
      rubros: rubros[tipo].map((r) => ({ id: r.id, nombre: r.nombre, usos: pagos.filter((p) => p.rubro_flujo_id === r.id).length })),
      pagos,
      pendientes: pagos.filter((p) => p.reparto_pendiente).length,
      // Para las solapas: cuántos faltan repartir de cada tipo.
      pendientes_por_tipo: Object.fromEntries(TIPOS.map((t) => [t, todos.filter((p) => p.tipo === t && p.reparto_pendiente).length])),
      obras: obras.map((o) => ({ id: o.id, nombre: o.nombre, activa: o.activa !== false })),
      // Las otras empresas (Deudas y créditos): lo que se paga por ellas queda como crédito.
      empresas: cuentas.filter((c) => c.activo !== false).map((c) => ({ id: c.id, nombre: c.nombre })),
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
    if (!tipoDe(g, await rubrosPorTipo())) {
      return res.status(400).json({ message: "Ese gasto no es un seguro ni una póliza de caución: se reparte desde Gastos de la oficina." });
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
    const ids = partes.filter((p) => !Number(p.cuenta_relacionada_id)).map((p) => Number(p.obra_id));
    const obras = new Set(ids.length ? (await Obra.findAll({ where: { id: { [Op.in]: ids } }, attributes: ["id"] })).map((o) => o.id) : []);
    if (ids.some((id) => !obras.has(id))) return res.status(400).json({ message: "Una de las obras elegidas no existe." });
    const idsCuenta = partes.map((p) => Number(p.cuenta_relacionada_id)).filter(Boolean);
    const cuentasOk = new Set(idsCuenta.length ? (await CuentaRelacionada.findAll({ where: { id: { [Op.in]: idsCuenta } }, attributes: ["id"] })).map((c) => c.id) : []);
    if (idsCuenta.some((id) => !cuentasOk.has(id))) return res.status(400).json({ message: "Una de las empresas elegidas no existe en Deudas y créditos." });

    await sequelize.transaction(async (t) => {
      // Cambia el costo de las obras en el mes del gasto: ese mes tiene que estar abierto.
      await verificarPeriodo(g.fecha, t, "el pago es de ese mes");
      await guardarRepartoDirecto({
        gastoAdminId: g.id, partes, fecha: g.fecha, descripcion: [g.proveedor, g.descripcion].filter(Boolean).join(" · "),
        usuarioId: req.user?.id, transaction: t,
      });
      if (g.reparto_pendiente || g.reparto_multiple) await g.update({ reparto_pendiente: false, reparto_multiple: false }, { transaction: t });
    });
    const filas = await GastoObra.findAll({ where: { gasto_admin_id: g.id } });
    const nombres = new Map((await Obra.findAll({ attributes: ["id", "nombre"] })).map((o) => [o.id, o.nombre]));
    res.json({ id: g.id, reparto_pendiente: false, ...estadoDelReparto(g, filas, nombres, await nombresDeCuentas()) });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    if (responderSiReparto(res, e)) return;
    console.error(e);
    res.status(500).json({ message: "Error al repartir el pago" });
  }
}

router.post("/:id/repartir", authMiddleware, hasRole(["admin", "operator"]), (req, res) => repartir(req, res, { primero: true }));
router.put("/:id/reparto", authMiddleware, hasRole(["admin", "operator"]), (req, res) => repartir(req, res, { primero: false }));

export default router;
