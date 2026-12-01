import express from "express";
import Obra from "../models/Obra.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { unificarObras, describirUnificacion, ObrasNoSeUnificanError } from "../utils/unificarObras.js";

// Unificar dos obras que son la misma (utils/unificarObras.js). Va aparte de
// routes/obras.js y se monta en /api/obras.
const router = express.Router();

// POST /api/obras/:id/unificar  { en: <obra que queda>, ensayo: true|false }
// La obra :id es la que se va. Con `ensayo` solo dice lo que pasaría: así se
// mira antes de hacerlo, que no tiene vuelta atrás desde la pantalla.
router.post("/:id/unificar", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const origen = await Obra.findByPk(req.params.id);
    if (!origen) return res.status(404).json({ message: "La obra que se quiere pasar no existe (o ya se borró)." });
    const destino = req.body?.en ? await Obra.findByPk(req.body.en) : null;
    if (!destino) return res.status(400).json({ message: "Falta la obra que queda, o no existe." });
    const r = await unificarObras(origen, destino, { ensayo: req.body?.ensayo === true });
    res.json({ ...r, message: describirUnificacion(r) });
  } catch (err) {
    if (err instanceof ObrasNoSeUnificanError) {
      return res.status(409).json({ message: err.message, codigo: err.codigo, ...err.detalle });
    }
    console.error(err);
    res.status(500).json({ message: "Error al unificar las obras" });
  }
});

export default router;
