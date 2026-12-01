// Chequeras físicas de cada cuenta emisora (models/Chequera.js, utils/chequeras.js).
//
//   GET    /api/chequeras                          todas, con usados, disponibles y próximo libre
//   GET    /api/chequeras/proximo?cuenta_bancaria_id=   el próximo número libre de esa cuenta
//   POST   /api/chequeras                          { cuenta_bancaria_id, desde, hasta, fecha_retiro?, observaciones? }
//   PUT    /api/chequeras/:id                      { activa?, desde?, hasta?, fecha_retiro?, observaciones? }
//   DELETE /api/chequeras/:id                      solo si no se usó ningún número

import express from "express";
import { Op } from "sequelize";
import Chequera from "../models/Chequera.js";
import CuentaBancaria from "../models/CuentaBancaria.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { esFecha, validar } from "../utils/validacion.js";
import { resumenDe, proximoDeCuenta, usadosDe } from "../utils/chequeras.js";

const router = express.Router();
const MAXIMO = 5000; // una chequera más larga es casi seguro un número mal tipeado
const entero = (v) => /^\d+$/.test(String(v ?? "").replace(/\D/g, "")) ? Number(String(v).replace(/\D/g, "")) : NaN;

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const cuentas = new Map((await CuentaBancaria.findAll()).map((c) => [c.id, c]));
    const chequeras = await Chequera.findAll({ order: [["activa", "DESC"], ["cuenta_bancaria_id", "ASC"], ["desde", "ASC"]] });
    const filas = [];
    for (const c of chequeras) {
      filas.push({ ...c.toJSON(), desde: Number(c.desde), hasta: Number(c.hasta),
        cuenta: cuentas.get(c.cuenta_bancaria_id)?.nombre || null, banco: cuentas.get(c.cuenta_bancaria_id)?.banco || null,
        ...(await resumenDe(c)) });
    }
    res.json({ chequeras: filas });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al traer las chequeras" });
  }
});

router.get("/proximo", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    if (!req.query.cuenta_bancaria_id) return res.json({ numero: null });
    res.json((await proximoDeCuenta(req.query.cuenta_bancaria_id)) || { numero: null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al buscar el próximo número" });
  }
});

// Que dos chequeras de la misma cuenta no se pisen.
async function seSuperpone({ cuenta_bancaria_id, desde, hasta, excluirId = null }) {
  return Chequera.findOne({
    where: {
      cuenta_bancaria_id, desde: { [Op.lte]: hasta }, hasta: { [Op.gte]: desde },
      ...(excluirId ? { id: { [Op.ne]: excluirId } } : {}),
    },
  });
}

function reglas(b, desde, hasta) {
  return [
    [!!b.cuenta_bancaria_id, "Elegí la cuenta emisora de la chequera."],
    [Number.isFinite(desde) && desde > 0, "Falta el primer número de la chequera."],
    [Number.isFinite(hasta) && hasta > 0, "Falta el último número de la chequera."],
    [!(Number.isFinite(desde) && Number.isFinite(hasta)) || hasta >= desde, "El último número tiene que ser mayor o igual al primero."],
    [!(Number.isFinite(desde) && Number.isFinite(hasta)) || hasta - desde < MAXIMO, `Una chequera de más de ${MAXIMO} cheques: revisá los números.`],
    [!b.fecha_retiro || esFecha(b.fecha_retiro), "Fecha de retiro inválida."],
  ];
}

router.post("/", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const b = req.body;
    const desde = entero(b.desde), hasta = entero(b.hasta);
    if (!validar(res, reglas(b, desde, hasta))) return;
    const cuenta = await CuentaBancaria.findByPk(Number(b.cuenta_bancaria_id));
    if (!cuenta) return res.status(404).json({ message: "La cuenta emisora no existe." });
    const choca = await seSuperpone({ cuenta_bancaria_id: cuenta.id, desde, hasta });
    if (choca) return res.status(409).json({ message: `Se superpone con la chequera del ${choca.desde} al ${choca.hasta} de ${cuenta.nombre}.` });
    const c = await Chequera.create({
      cuenta_bancaria_id: cuenta.id, desde, hasta, fecha_retiro: b.fecha_retiro || null,
      observaciones: b.observaciones ? String(b.observaciones).slice(0, 300) : null, creado_por_id: req.user?.id ?? null,
    });
    res.status(201).json(c);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al guardar la chequera" });
  }
});

router.put("/:id", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const c = await Chequera.findByPk(req.params.id);
    if (!c) return res.status(404).json({ message: "La chequera no existe." });
    const b = { ...c.toJSON(), ...req.body };
    const desde = entero(b.desde), hasta = entero(b.hasta);
    if (!validar(res, reglas(b, desde, hasta))) return;
    const choca = await seSuperpone({ cuenta_bancaria_id: c.cuenta_bancaria_id, desde, hasta, excluirId: c.id });
    if (choca) return res.status(409).json({ message: `Se superpone con la chequera del ${choca.desde} al ${choca.hasta}.` });
    await c.update({
      desde, hasta, fecha_retiro: b.fecha_retiro || null,
      activa: req.body.activa !== undefined ? !!req.body.activa : c.activa,
      observaciones: b.observaciones ? String(b.observaciones).slice(0, 300) : null,
    });
    res.json(c);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al guardar la chequera" });
  }
});

router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const c = await Chequera.findByPk(req.params.id);
    if (!c) return res.status(404).json({ message: "La chequera no existe." });
    if ((await usadosDe(c)).size) {
      return res.status(409).json({ message: "Esta chequera ya tiene cheques emitidos: no se borra, se desactiva." });
    }
    await c.destroy();
    res.json({ message: "Chequera borrada" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al borrar la chequera" });
  }
});

export default router;
