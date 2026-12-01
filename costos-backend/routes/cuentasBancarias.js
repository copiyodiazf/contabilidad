// Cuentas desde las que se emiten cheques (BSE MDF, BSE Falube, Galicia MDF).
//   GET /api/cuentas-bancarias?activas=1   POST /   PUT /:id
// No se borran: se desactivan, porque hay cheques que las usan.

import express from "express";
import CuentaBancaria from "../models/CuentaBancaria.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, soloCampos } from "../utils/validacion.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);
const CAMPOS = ["nombre", "banco", "titular", "numero", "activa"];

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const where = req.query.activas === "1" ? { activa: true } : {};
    res.json(await CuentaBancaria.findAll({ where, order: [["activa", "DESC"], ["nombre", "ASC"]] }));
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al obtener las cuentas" });
  }
});

function limpiar(body) {
  const d = soloCampos(body, CAMPOS);
  for (const k of ["nombre", "banco", "titular", "numero"]) {
    if (d[k] !== undefined) d[k] = String(d[k] || "").trim() || null;
  }
  if (d.activa !== undefined) d.activa = d.activa === true || d.activa === "true";
  return d;
}

router.post("/", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const d = limpiar(req.body);
    if (!validar(res, [[!!d.nombre && d.nombre.length > 1, "Falta el nombre de la cuenta (ej.: BSE MDF)."]])) return;
    if (await CuentaBancaria.findOne({ where: { nombre: d.nombre } })) {
      return res.status(409).json({ message: `Ya existe la cuenta "${d.nombre}".` });
    }
    res.status(201).json(await CuentaBancaria.create(d));
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al crear la cuenta" });
  }
});

router.put("/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const cuenta = await CuentaBancaria.findByPk(req.params.id);
    if (!cuenta) return res.status(404).json({ message: "La cuenta no existe" });
    const d = limpiar(req.body);
    if (!validar(res, [[d.nombre === undefined || (!!d.nombre && d.nombre.length > 1), "Falta el nombre de la cuenta."]])) return;
    await cuenta.update(d);
    res.json(cuenta);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al actualizar la cuenta" });
  }
});

export default router;
