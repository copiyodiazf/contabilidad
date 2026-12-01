// Saldos a favor con proveedores (utils/saldoAFavor.js): cuánto le quedó a
// favor a la empresa con cada proveedor por pagar facturas de más, en qué se
// usó y cuándo lo devolvió.
//
//   GET    /api/saldos-a-favor               todos los proveedores
//   POST   /api/saldos-a-favor/devoluciones  el proveedor devolvió la plata
//   DELETE /api/saldos-a-favor/usos/:id      borra una devolución
//
// Lo usado en otra factura no se carga acá: es un pago (Registrar pago, medio
// "Saldo a favor con el proveedor"), y se deshace borrando ese pago.

import express from "express";
import { sequelize } from "../database.js";
import UsoSaldoAFavor from "../models/UsoSaldoAFavor.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { esFecha, esFechaNoFutura, esMonto, enLista, validar } from "../utils/validacion.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { saldosAFavor, claveProveedor, verificarQueAlcanza, responderSiSaldoAFavor } from "../utils/saldoAFavor.js";

const router = express.Router();
const MEDIOS_DEVOLUCION = ["transferencia", "efectivo", "cheque", "echeq"];

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const todos = await saldosAFavor();
    const conSaldo = req.query.todos === "true" ? todos : todos.filter((s) => s.disponible > 0.009 || s.usos.length);
    res.json({
      proveedores: conSaldo,
      total_disponible: Math.round(conSaldo.reduce((s, p) => s + Math.max(0, p.disponible), 0) * 100) / 100,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al calcular los saldos a favor" });
  }
});

// body: { proveedor, cuit?, fecha, importe, medio, observaciones? }
router.post("/devoluciones", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const b = req.body;
    if (!validar(res, [
      [!!claveProveedor(b), "Falta el proveedor (o su CUIT)."],
      [esFecha(b.fecha), "Fecha inválida"],
      [!esFecha(b.fecha) || esFechaNoFutura(b.fecha), "La fecha no puede ser posterior a hoy."],
      [esMonto(b.importe), "El importe tiene que ser mayor a 0."],
      [enLista(b.medio, MEDIOS_DEVOLUCION), "Decí cómo lo devolvió: transferencia, efectivo, cheque o echeq."],
    ])) return;

    const uso = await sequelize.transaction(async (t) => {
      await verificarPeriodo(b.fecha, t, "la devolución cae en ese mes");
      const u = await UsoSaldoAFavor.create({
        tipo: "devuelto", proveedor: b.proveedor ? String(b.proveedor).trim() : null,
        cuit: b.cuit ? String(b.cuit).replace(/\D/g, "") : null,
        fecha: b.fecha, importe: Math.round(Number(b.importe) * 100) / 100, medio: b.medio,
        observaciones: b.observaciones ? String(b.observaciones).slice(0, 300) : null,
        creado_por_id: req.user?.id ?? null,
      }, { transaction: t });
      // No puede devolver más de lo que tiene a favor la empresa.
      await verificarQueAlcanza([b], t);
      return u;
    });
    res.status(201).json(uso);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiSaldoAFavor(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al registrar la devolución" });
  }
});

router.delete("/usos/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const uso = await UsoSaldoAFavor.findByPk(req.params.id);
    if (!uso) return res.status(404).json({ message: "No existe" });
    if (uso.tipo !== "devuelto") {
      return res.status(400).json({ message: "Lo usado en otra factura se deshace borrando ese pago." });
    }
    await sequelize.transaction(async (t) => {
      await verificarPeriodo(uso.fecha, t, "no se puede borrar una devolución de un mes cerrado");
      await uso.destroy({ transaction: t });
    });
    res.json({ message: "Devolución borrada" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al borrar la devolución" });
  }
});

export default router;
