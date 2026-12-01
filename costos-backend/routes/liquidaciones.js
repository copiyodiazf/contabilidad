// La liquidación de la quincena: calcularla, revisarla y cerrarla.
//
// Nace en borrador y se recalcula todas las veces que haga falta —es normal que
// falten horarios de salida o que aparezca una asistencia cargada tarde—. Al
// cerrarla se congela y recién ahí genera el Gasto de mano de obra de la obra.
// De ahí en adelante la toma la maquinaria que ya existía: costo real,
// comparativa y prorrateo.
//
// Ojo con qué le suma al Gasto: NO es la suma de los brutos. La gente del
// subcontratista aporta SOLO sus cargas sociales, porque su sueldo ya viene
// adentro del certificado del subcontratista. Eso lo resuelve el motor
// (utils/liquidacion.js) y acá solo se guarda el resultado.

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import Liquidacion from "../models/Liquidacion.js";
import LiquidacionItem from "../models/LiquidacionItem.js";
import Empleado from "../models/Empleado.js";
import Asistencia from "../models/Asistencia.js";
import Jornal from "../models/Jornal.js";
import ParametroManoObra from "../models/ParametroManoObra.js";
import Gasto from "../models/Gasto.js";
import Obra from "../models/Obra.js";
import Usuario from "../models/Usuario.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, enLista } from "../utils/validacion.js";
import { calcularQuincena, nominaDe } from "../utils/liquidacion.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";

const router = express.Router();
const soloAdmin = hasRole([ROLES.ADMIN]);
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);

// Primer y último día de una quincena. Se arma a mano, no con Date: en
// Argentina `new Date("2026-06-01")` cae el 31 de mayo y el día 1 se perdería.
export function rangoQuincena(periodo, quincena) {
  const [anio, mes] = String(periodo).split("-").map(Number);
  if (!anio || !mes) return null;
  const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  const mm = String(mes).padStart(2, "0");
  return quincena === 1
    ? { desde: `${anio}-${mm}-01`, hasta: `${anio}-${mm}-15` }
    : { desde: `${anio}-${mm}-16`, hasta: `${anio}-${mm}-${ultimo}` };
}

const incluirDetalle = [
  { model: Obra, as: "obra", attributes: ["id", "nombre"] },
  { model: Usuario, as: "creadoPor", required: false, attributes: ["id", "nombre"] },
  { model: Usuario, as: "cerradoPor", required: false, attributes: ["id", "nombre"] },
  {
    model: LiquidacionItem, as: "items", required: false,
    include: [{ model: Empleado, as: "empleado", attributes: ["id", "nombre", "apellido", "dni"] }],
  },
];

// Corre el motor contra los datos de la base. Devuelve lo mismo que el motor.
async function calcular({ obraId, desde, hasta }, transaction) {
  const asistencias = await Asistencia.findAll({
    where: { obra_id: obraId, fecha: { [Op.between]: [desde, hasta] } },
    order: [["fecha", "ASC"]],
    transaction,
  });

  const ids = [...new Set(asistencias.map((a) => a.empleado_id))];
  const empleados = ids.length
    ? await Empleado.findAll({ where: { id: { [Op.in]: ids } }, paranoid: false, transaction })
    : [];

  // Los jornales se traen todos una vez y se resuelven en memoria: el motor
  // pregunta por cada día de cada persona y una consulta por vez sería absurdo.
  const jornales = await Jornal.findAll({ order: [["vigencia_desde", "DESC"]], transaction });
  const jornalDe = (categoria, fecha) => {
    const j = jornales.find(
      (x) =>
        x.categoria === categoria &&
        String(x.vigencia_desde) <= String(fecha) &&
        (!x.vigencia_hasta || String(x.vigencia_hasta) >= String(fecha))
    );
    return j ? Number(j.monto) : null;
  };

  const parametros = await ParametroManoObra.vigenteEn(hasta, { transaction });

  const r = calcularQuincena({ empleados, asistencias, jornalDe, parametros });
  return { ...r, parametros, cantidadAsistencias: asistencias.length };
}

// ── GET /api/liquidaciones ───────────────────────────────────────────────
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { obra_id, periodo, estado } = req.query;
    const where = {};
    if (obra_id) where.obra_id = Number(obra_id);
    if (periodo) where.periodo = periodo;
    if (estado) where.estado = estado;

    const liquidaciones = await Liquidacion.findAll({
      where,
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
      order: [["periodo", "DESC"], ["quincena", "DESC"], ["id", "DESC"]],
    });
    res.json(liquidaciones);
  } catch (e) {
    console.error("Error listando liquidaciones:", e);
    res.status(500).json({ error: "Error al obtener las liquidaciones" });
  }
});

// ── POST /api/liquidaciones/previsualizar ────────────────────────────────
// Calcula sin guardar nada. Sirve para ver qué va a salir —y qué falta— antes
// de crear el borrador.
router.post("/previsualizar", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const obraId = Number(req.body.obra_id);
    const periodo = String(req.body.periodo || "");
    const quincena = Number(req.body.quincena);
    if (!validar(res, [
      [obraId > 0, "Elegí una obra."],
      [/^\d{4}-\d{2}$/.test(periodo), "El período va como AAAA-MM."],
      [quincena === 1 || quincena === 2, "La quincena es 1 (del 1 al 15) o 2 (del 16 a fin de mes)."],
    ])) return;

    const rango = rangoQuincena(periodo, quincena);
    const r = await calcular({ obraId, ...rango });
    res.json({ ...rango, ...r, nomina: nominaDe(r.items) });
  } catch (e) {
    console.error("Error previsualizando:", e);
    res.status(500).json({ error: "Error al calcular la quincena" });
  }
});

// ── POST /api/liquidaciones ──────────────────────────────────────────────
// Crea el borrador, o recalcula el que ya existe para esa obra y quincena.
router.post("/", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const obraId = Number(req.body.obra_id);
    const periodo = String(req.body.periodo || "");
    const quincena = Number(req.body.quincena);
    if (!validar(res, [
      [obraId > 0, "Elegí una obra."],
      [/^\d{4}-\d{2}$/.test(periodo), "El período va como AAAA-MM."],
      [quincena === 1 || quincena === 2, "La quincena es 1 (del 1 al 15) o 2 (del 16 a fin de mes)."],
    ])) return;

    const obra = await Obra.findByPk(obraId);
    if (!obra) return res.status(404).json({ error: "La obra no existe" });

    const { desde, hasta } = rangoQuincena(periodo, quincena);

    const existente = await Liquidacion.findOne({ where: { obra_id: obraId, periodo, quincena } });
    if (existente && existente.estado === "cerrada") {
      return res.status(409).json({
        error: `La quincena ${quincena} de ${periodo} ya está cerrada y generó su gasto. ` +
               `Si hay que corregirla, primero hay que anularla.`,
      });
    }

    const r = await calcular({ obraId, desde, hasta });

    const guardada = await sequelize.transaction(async (t) => {
      const datos = {
        obra_id: obraId, periodo, quincena, fecha_desde: desde, fecha_hasta: hasta,
        estado: "borrador",
        total_bruto: r.totales.total_bruto,
        total_cargas: r.totales.total_cargas,
        total_bruto_subcontratado: r.totales.total_bruto_subcontratado,
        total: r.totales.total,
        cantidad_recibos: r.totales.cantidad_recibos,
        advertencias: r.advertencias.length ? r.advertencias : null,
        creado_por_id: req.user?.id ?? null,
      };

      const liq = existente
        ? await existente.update(datos, { transaction: t })
        : await Liquidacion.create(datos, { transaction: t });

      // Recalcular es reemplazar: los renglones viejos ya no valen.
      await LiquidacionItem.destroy({ where: { liquidacion_id: liq.id }, force: true, transaction: t });
      for (const i of r.items) {
        await LiquidacionItem.create({ liquidacion_id: liq.id, ...i }, { transaction: t });
      }
      return liq;
    });

    res.status(existente ? 200 : 201).json({
      ...(await Liquidacion.findByPk(guardada.id, { include: incluirDetalle })).toJSON(),
      nomina: nominaDe(r.items),
    });
  } catch (e) {
    console.error("Error calculando la liquidación:", e);
    res.status(500).json({ error: "Error al calcular la liquidación" });
  }
});

// ── GET /api/liquidaciones/:id ───────────────────────────────────────────
router.get("/:id", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const liq = await Liquidacion.findByPk(req.params.id, { include: incluirDetalle });
    if (!liq) return res.status(404).json({ error: "Liquidación no encontrada" });
    const json = liq.toJSON();
    res.json({ ...json, nomina: nominaDe(json.items || []) });
  } catch (e) {
    console.error("Error obteniendo la liquidación:", e);
    res.status(500).json({ error: "Error al obtener la liquidación" });
  }
});

// ── GET /api/liquidaciones/:id/nomina ────────────────────────────────────
// Quiénes generan recibo. NO coincide con quiénes cobran de MDF, y esa es
// justamente la razón de que sea una lista aparte.
router.get("/:id/nomina", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const liq = await Liquidacion.findByPk(req.params.id, { include: incluirDetalle });
    if (!liq) return res.status(404).json({ error: "Liquidación no encontrada" });
    const nomina = nominaDe(liq.toJSON().items || []);
    res.json({
      periodo: liq.periodo, quincena: liq.quincena,
      desde: liq.fecha_desde, hasta: liq.fecha_hasta,
      nomina,
      total_cargas: Number(liq.total_cargas),
    });
  } catch (e) {
    console.error("Error obteniendo la nómina:", e);
    res.status(500).json({ error: "Error al obtener la nómina" });
  }
});

// ── POST /api/liquidaciones/:id/cerrar ───────────────────────────────────
router.post("/:id/cerrar", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const liq = await Liquidacion.findByPk(req.params.id, { include: incluirDetalle });
    if (!liq) return res.status(404).json({ error: "Liquidación no encontrada" });
    if (liq.estado === "cerrada") return res.status(409).json({ error: "Esta quincena ya está cerrada." });
    if (liq.estado === "anulada") return res.status(409).json({ error: "Esta quincena está anulada. Recalculala antes de cerrarla." });
    if (Number(liq.total) <= 0) {
      return res.status(409).json({ error: "La quincena da cero: no tiene sentido generar un gasto. Revisá si falta importar asistencia o clasificar gente." });
    }

    // Recalcular justo antes de cerrar. Entre el borrador y el cierre pudo
    // entrar una asistencia o cambiar un jornal, y lo que se congela tiene que
    // ser lo que se ve, no lo que se calculó hace tres días.
    const r = await calcular({ obraId: liq.obra_id, desde: liq.fecha_desde, hasta: liq.fecha_hasta });

    const cerrada = await sequelize.transaction(async (t) => {
      // El gasto cae en la fecha de cierre de la quincena: si ese mes ya se
      // informó, no se puede meter un gasto nuevo.
      await verificarPeriodo(liq.fecha_hasta, t, "la quincena cierra en ese mes");

      await LiquidacionItem.destroy({ where: { liquidacion_id: liq.id }, force: true, transaction: t });
      for (const i of r.items) {
        await LiquidacionItem.create({ liquidacion_id: liq.id, ...i }, { transaction: t });
      }

      // El Gasto: es lo que hace que la comparativa, el costo real y el
      // prorrateo tomen la quincena sin que haya que tocar nada de eso.
      const gasto = await Gasto.create({
        obra_id: liq.obra_id,
        tipo: "mano_obra",
        subtipo: "propio",
        fecha: liq.fecha_hasta,
        descripcion: `Mano de obra — ${liq.periodo} quincena ${liq.quincena} (${r.totales.cantidad_personas} persona(s))`,
        forma_pago: "transferencia",
        periodo: liq.periodo, periodo_tipo: "quincenal", quincena: liq.quincena,
        monto_total: r.totales.total,
        creado_por_id: req.user?.id ?? null,
      }, { transaction: t });

      await liq.update({
        estado: "cerrada",
        gasto_id: gasto.id,
        total_bruto: r.totales.total_bruto,
        total_cargas: r.totales.total_cargas,
        total_bruto_subcontratado: r.totales.total_bruto_subcontratado,
        total: r.totales.total,
        cantidad_recibos: r.totales.cantidad_recibos,
        advertencias: r.advertencias.length ? r.advertencias : null,
        cerrado_por_id: req.user?.id ?? null,
        cerrada_at: new Date(),
        // La foto: con qué jornales y qué cargas se liquidó. Cambiar un jornal
        // mañana no puede reescribir una quincena que ya se pagó.
        snapshot: {
          parametros: r.parametros,
          totales: r.totales,
          items: r.items,
          nomina: nominaDe(r.items),
          calculado_at: new Date().toISOString(),
        },
      }, { transaction: t });

      return liq;
    });

    res.json({
      mensaje: `Quincena cerrada. Se generó el gasto de mano de obra por $${Number(cerrada.total).toLocaleString("es-AR")}.`,
      ...(await Liquidacion.findByPk(cerrada.id, { include: incluirDetalle })).toJSON(),
    });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error cerrando la liquidación:", e);
    res.status(500).json({ error: "Error al cerrar la liquidación" });
  }
});

// ── POST /api/liquidaciones/:id/anular ───────────────────────────────────
// Deshace el cierre: se lleva el gasto que había generado. Solo admin.
router.post("/:id/anular", authMiddleware, soloAdmin, async (req, res) => {
  try {
    const motivo = String(req.body.motivo || "").trim();
    const liq = await Liquidacion.findByPk(req.params.id);
    if (!liq) return res.status(404).json({ error: "Liquidación no encontrada" });
    if (liq.estado !== "cerrada") return res.status(409).json({ error: "Solo se puede anular una quincena cerrada." });
    if (!validar(res, [[motivo.length >= 5, "Escribí por qué se anula (queda registrado)."]])) return;

    await sequelize.transaction(async (t) => {
      await verificarPeriodo(liq.fecha_hasta, t, "el gasto de la quincena está en ese mes");
      if (liq.gasto_id) {
        // El gasto se va a la papelera, no se borra: si alguien pregunta qué
        // pasó con esa plata, tiene que quedar rastro.
        const g = await Gasto.findByPk(liq.gasto_id, { transaction: t });
        if (g) await g.update({ eliminado_por_id: req.user?.id ?? null }, { transaction: t });
        if (g) await g.destroy({ transaction: t });
      }
      await liq.update({
        estado: "anulada",
        gasto_id: null,
        advertencias: [...(liq.advertencias || []), `Anulada por ${req.user?.nombre || "un administrador"}: ${motivo}`],
      }, { transaction: t });
    });

    res.json({ mensaje: "Quincena anulada. El gasto que había generado se mandó a la papelera." });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error anulando la liquidación:", e);
    res.status(500).json({ error: "Error al anular la liquidación" });
  }
});

export default router;
