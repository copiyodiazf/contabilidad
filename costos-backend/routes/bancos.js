// Los bancos con los que trabaja la empresa, para elegirlos en los cheques.
//   GET /api/bancos?activos=1   POST /   PUT /:id
// Son de cada empresa y no se comparten con la otra (ver models/Banco.js).
// No se borran: se desactivan, porque hay cheques que los nombran.

import express from "express";
import { Op } from "sequelize";
import Banco from "../models/Banco.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, soloCampos } from "../utils/validacion.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const where = req.query.activos === "1" ? { activo: true } : {};
    res.json(await Banco.findAll({ where, order: [["activo", "DESC"], ["nombre", "ASC"]] }));
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al obtener los bancos" });
  }
});

// El mismo banco escrito de otra forma ("bse" y "BSE") es un repetido: si no,
// el listado vuelve a tener las variantes que vino a evitar.
async function repetido(nombre, salvoId = null) {
  const where = { nombre: { [Op.like]: nombre } };
  if (salvoId) where.id = { [Op.ne]: salvoId };
  return Banco.findOne({ where });
}

router.post("/", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const nombre = String(req.body.nombre || "").trim();
    if (!validar(res, [[nombre.length > 1, "Falta el nombre del banco."]])) return;
    const ya = await repetido(nombre);
    if (ya) return res.status(409).json({ message: `"${ya.nombre}" ya está en el listado.` });
    res.status(201).json(await Banco.create({ nombre, activo: true }));
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al guardar el banco" });
  }
});

router.put("/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const b = await Banco.findByPk(req.params.id);
    if (!b) return res.status(404).json({ message: "Banco no encontrado" });
    const d = soloCampos(req.body, ["nombre", "activo"]);
    if (d.nombre !== undefined) {
      d.nombre = String(d.nombre || "").trim();
      if (!validar(res, [[d.nombre.length > 1, "Falta el nombre del banco."]])) return;
      const ya = await repetido(d.nombre, b.id);
      if (ya) return res.status(409).json({ message: `"${ya.nombre}" ya está en el listado.` });
    }
    if (d.activo !== undefined) d.activo = d.activo === true || d.activo === "true";
    await b.update(d);
    res.json(b);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al actualizar el banco" });
  }
});

export default router;
