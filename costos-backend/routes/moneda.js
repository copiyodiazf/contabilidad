// El dólar del Banco Nación de una fecha, para los gastos y pagos en dólares.
//
//   GET /api/moneda/cotizacion?fecha=AAAA-MM-DD
//
// La pantalla lo propone y la contadora lo puede corregir. Ver utils/moneda.js.

import express from "express";
import { authMiddleware } from "./auth.js";
import { puedeVerCostos } from "../middlewares/authorization.js";
import { cotizacionDelDia, responderSiMoneda } from "../utils/moneda.js";
import { hoyArgentina } from "../utils/fechas.js";

const router = express.Router();

router.get("/cotizacion", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    res.json(await cotizacionDelDia(req.query.fecha || hoyArgentina()));
  } catch (e) {
    if (responderSiMoneda(res, e)) return;
    console.error("Error trayendo el dólar:", e);
    res.status(500).json({ message: "Error al traer el dólar" });
  }
});

export default router;
