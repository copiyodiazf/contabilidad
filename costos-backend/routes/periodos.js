// Cierre de períodos contables.
//
// Cerrar un mes congela sus números. Reabrirlo es posible pero queda anotado:
// quién, cuándo y por qué. Las dos cosas son solo de admin.

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import PeriodoCierre from "../models/PeriodoCierre.js";
import Usuario from "../models/Usuario.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Certificado from "../models/Certificado.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { validar } from "../utils/validacion.js";
import { NOMBRES_MES } from "../utils/periodos.js";
import { hoyArgentina } from "../utils/fechas.js";

const router = express.Router();

const incluirUsuarios = [
  { model: Usuario, as: "cerradoPor", required: false, attributes: ["id", "nombre"] },
  { model: Usuario, as: "reabiertoPor", required: false, attributes: ["id", "nombre"] },
];

// Primer y último día de un mes, como string ISO. Se arma a mano por lo mismo
// que en utils/periodos.js: Date y las zonas horarias corren los días.
function rangoDelMes(anio, mes) {
  const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  const mm = String(mes).padStart(2, "0");
  return { desde: `${anio}-${mm}-01`, hasta: `${anio}-${mm}-${ultimo}` };
}

// Qué hay cargado en un mes. Antes de cerrar conviene ver esto: cerrar un mes
// vacío casi siempre significa que falta cargar algo, no que no hubo movimiento.
async function contenidoDelMes(anio, mes) {
  const { desde, hasta } = rangoDelMes(anio, mes);
  const enRango = { [Op.between]: [desde, hasta] };
  const [gastos, admin, certificados] = await Promise.all([
    Gasto.count({ where: { fecha: enRango } }),
    GastoAdministrativo.count({ where: { fecha: enRango } }),
    Certificado.count({ where: { fecha: enRango } }).catch(() => 0),
  ]);
  return { gastos, gastos_administrativos: admin, certificados, total: gastos + admin + certificados };
}

// ── GET /api/periodos ────────────────────────────────────────────────────
// Los últimos 24 meses con su estado, para que la pantalla los pinte.
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const filas = await PeriodoCierre.findAll({
      include: incluirUsuarios,
      order: [["anio", "DESC"], ["mes", "DESC"]],
    });
    const porClave = new Map(filas.map((f) => [`${f.anio}-${f.mes}`, f]));

    const hoy = hoyArgentina();
    const [anioHoy, mesHoy] = hoy.split("-").map(Number);

    const meses = [];
    for (let i = 0; i < 24; i++) {
      const d = new Date(Date.UTC(anioHoy, mesHoy - 1 - i, 1));
      const anio = d.getUTCFullYear();
      const mes = d.getUTCMonth() + 1;
      const fila = porClave.get(`${anio}-${mes}`);
      meses.push({
        anio,
        mes,
        nombre: `${NOMBRES_MES[mes - 1]} ${anio}`,
        estado: fila?.estado === "cerrado" ? "cerrado" : "abierto",
        es_mes_en_curso: anio === anioHoy && mes === mesHoy,
        cierre: fila || null,
      });
    }
    res.json(meses);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener los períodos" });
  }
});

// ── GET /api/periodos/:anio/:mes/contenido ───────────────────────────────
router.get("/:anio/:mes/contenido", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const anio = Number(req.params.anio);
    const mes = Number(req.params.mes);
    if (!(anio > 2000 && mes >= 1 && mes <= 12)) return res.status(400).json({ message: "Período inválido" });
    res.json(await contenidoDelMes(anio, mes));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al consultar el período" });
  }
});

// ── POST /api/periodos/cerrar ────────────────────────────────────────────
router.post("/cerrar", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const anio = Number(req.body.anio);
    const mes = Number(req.body.mes);
    if (!validar(res, [
      [anio > 2000 && anio < 2200, "Año inválido"],
      [mes >= 1 && mes <= 12, "Mes inválido"],
    ])) return;

    // No se cierra el mes en curso ni el futuro: todavía puede entrar un gasto
    // legítimo y cerrarlo obligaría a reabrir enseguida.
    const [anioHoy, mesHoy] = hoyArgentina().split("-").map(Number);
    if (anio > anioHoy || (anio === anioHoy && mes >= mesHoy)) {
      return res.status(409).json({
        message: `No se puede cerrar ${NOMBRES_MES[mes - 1]} de ${anio}: es el mes en curso o uno futuro. ` +
                 `Un mes se cierra cuando ya terminó y se cargó todo.`,
      });
    }

    const existente = await PeriodoCierre.findOne({ where: { anio, mes } });
    if (existente?.estado === "cerrado") {
      return res.status(409).json({ message: `${NOMBRES_MES[mes - 1]} de ${anio} ya está cerrado.` });
    }

    const datos = {
      anio, mes, estado: "cerrado",
      cerrado_por_id: req.user?.id ?? null,
      cerrado_at: new Date(),
      observaciones: req.body.observaciones || null,
      reabierto_por_id: null, reabierto_at: null, motivo_reapertura: null,
    };
    const fila = existente ? await existente.update(datos) : await PeriodoCierre.create(datos);

    const contenido = await contenidoDelMes(anio, mes);
    res.status(201).json({
      message: `${NOMBRES_MES[mes - 1]} de ${anio} quedó cerrado.`,
      periodo: await PeriodoCierre.findByPk(fila.id, { include: incluirUsuarios }),
      contenido,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al cerrar el período" });
  }
});

// ── POST /api/periodos/reabrir ───────────────────────────────────────────
router.post("/reabrir", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const anio = Number(req.body.anio);
    const mes = Number(req.body.mes);
    const motivo = String(req.body.motivo || "").trim();

    // El motivo es obligatorio a propósito: reabrir un mes ya informado es
    // justo el movimiento que después hay que poder explicar.
    if (!validar(res, [
      [anio > 2000 && mes >= 1 && mes <= 12, "Período inválido"],
      [motivo.length >= 5, "Escribí por qué se reabre el período (queda registrado)"],
    ])) return;

    const fila = await PeriodoCierre.findOne({ where: { anio, mes } });
    if (!fila || fila.estado !== "cerrado") {
      return res.status(409).json({ message: `${NOMBRES_MES[mes - 1]} de ${anio} no está cerrado.` });
    }

    await fila.update({
      estado: "abierto",
      reabierto_por_id: req.user?.id ?? null,
      reabierto_at: new Date(),
      motivo_reapertura: motivo,
    });

    res.json({
      message: `${NOMBRES_MES[mes - 1]} de ${anio} quedó reabierto. Acordate de volver a cerrarlo cuando termines.`,
      periodo: await PeriodoCierre.findByPk(fila.id, { include: incluirUsuarios }),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al reabrir el período" });
  }
});

export default router;
