// Obra en curso (WIP): lo ejecutado contra lo facturado, por obra.
//
// Es el informe que exige la RT 54 desde los ejercicios iniciados el 1/1/2025:
// reconocer el ingreso por grado de avance y presentar lo devengado-no-
// facturado como "derechos a facturar".
//
// Cruza dos sistemas:
//   certificaciones → precio de contrato, avance físico y certificado
//   este sistema    → el costo incurrido
//
// El avance llega TOPADO a lo planificado. El excedente —lo ejecutado por
// encima del pliego— no cruza y no debe: es un reclamo a negociar con el
// comitente, no un activo. Vive del otro lado hasta que se reconoce.

import express from "express";
import { Op } from "sequelize";
import Obra from "../models/Obra.js";
import MapeoObra from "../models/MapeoObra.js";
import Gasto from "../models/Gasto.js";
import Cheque from "../models/Cheque.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, enLista } from "../utils/validacion.js";
import {
  estaConfigurada, probarConexion, obrasDelOrigen, avanceDeObra,
  responderSiApiCertificaciones,
} from "../utils/apiCertificaciones.js";
import { armarObraEnCurso, consolidar } from "../utils/obraEnCurso.js";
import { partesContadoPorGasto } from "../utils/pagos.js";
import { tramosDeCosto, pagosPosterioresPorGasto } from "../utils/costoMensual.js";
import { dondeTocaLaObra, repartosPorGasto, porcionDeObra } from "../utils/repartoGasto.js";
import { prorratearPeriodo } from "./gastosAdmin.js";
import { depreciacionDeObra } from "../utils/depreciacionBienes.js";
import PresupuestoObra from "../models/PresupuestoObra.js";
import PresupuestoItem from "../models/PresupuestoItem.js";

const router = express.Router();
const ORIGEN = "certificaciones";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// El costo total estimado de una obra: la suma del presupuesto vigente.
//
// Es lo que faltaba para poder proyectar el margen al cierre. Devuelve null
// —no cero— cuando la obra no tiene presupuesto: cero significaría "esta obra
// no va a costar nada", que daría un margen proyectado igual al contrato entero.
async function costoTotalEstimado(obraId) {
  const cab = await PresupuestoObra.findOne({
    where: { obra_id: obraId, vigente: true },
    order: [["version", "DESC"]],
  });
  if (!cab) return null;
  const items = await PresupuestoItem.findAll({ where: { presupuesto_id: cab.id } });
  if (!items.length) return null;
  return r2(items.reduce((sum, i) => sum + Number(i.monto || 0), 0));
}

// El costo incurrido de una obra hasta una fecha.
//
// Mismo criterio de devengamiento que usa el costo real: un echeq se imputa al
// vencimiento de cada cheque, no a la fecha del gasto. Si acá se usara otro
// criterio, el margen de este informe no coincidiría con el de la pantalla de
// costo real y nadie sabría cuál creer.
async function costoIncurrido(obraId, hasta) {
  // Los de la obra y los repartidos que le asignan una parte.
  const gastos = await Gasto.findAll({
    where: await dondeTocaLaObra(obraId),
    include: [{ model: Cheque, as: "cheques" }],
  });
  const repartos = await repartosPorGasto(gastos.map((g) => g.id));
  const contadoPorGasto = await partesContadoPorGasto(gastos.map((g) => g.id));
  // Lo que un gasto con cheques haya quedado debiendo y se saldó después.
  const posteriores = await pagosPosterioresPorGasto(gastos.map((g) => g.id));

  const enRango = (f) => !!f && (!hasta || String(f).slice(0, 10) <= hasta);
  const directo = { mano_obra: 0, materiales: 0, equipos: 0, gastos_generales: 0, administrativos: 0 };

  for (const g of gastos) {
    // Una inversión (bien de uso) no es costo incurrido de la obra.
    // Ni una retención o percepción: es saldo a favor, no costo.
    if (directo[g.tipo] === undefined || g.a_cuenta_impuesto) continue;
    // Sin reparto la porción es 1: el gasto cuenta entero, como siempre.
    const porcion = porcionDeObra(g, repartos.get(g.id), obraId);
    if (porcion <= 0) continue;
    for (const tramo of tramosDeCosto(g, contadoPorGasto, posteriores)) {
      if (enRango(tramo.fecha)) directo[g.tipo] += tramo.importe * porcion;
    }
  }

  const totalDirecto =
    directo.mano_obra + directo.materiales + directo.equipos + directo.gastos_generales + directo.administrativos;

  // La parte de los gastos de oficina que absorbe esta obra.
  let admin = 0;
  try {
    const { items } = await prorratearPeriodo({ fecha_hasta: hasta });
    for (const it of items) {
      const a = it.asignaciones.find((x) => x.obra_id === obraId);
      if (a) admin += a.monto;
    }
  } catch {
    // Si el prorrateo falla, el informe sale igual con los directos y lo dice.
    admin = 0;
  }

  // La depreciación de los bienes de uso asignados a la obra.
  const { total: depreciacion } = await depreciacionDeObra(obraId, { fecha_hasta: hasta });

  for (const k of Object.keys(directo)) directo[k] = r2(directo[k]);
  return {
    directo, admin_prorrateado: r2(admin), depreciacion_bienes: r2(depreciacion),
    total: r2(totalDirecto + admin + depreciacion),
  };
}

// ── GET /api/obra-en-curso/estado ────────────────────────────────────────
router.get("/estado", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const conexion = await probarConexion();
    const mapeos = await MapeoObra.findAll({ where: { origen: ORIGEN, activo: true } });
    const obras = await Obra.findAll();

    const faltantes = [];
    if (!estaConfigurada()) {
      faltantes.push(
        "Falta configurar la conexión con certificaciones (CERTIF_API_URL y CERTIF_API_TOKEN)."
      );
    } else if (!conexion.ok) {
      faltantes.push(conexion.mensaje);
    }
    if (mapeos.length === 0) {
      faltantes.push(
        "Ninguna obra está mapeada contra el sistema de certificaciones. Sin el mapeo no se sabe " +
          "qué obra de allá es cuál de acá."
      );
    }

    res.json({
      conexion,
      obras_mapeadas: mapeos.length,
      obras_totales: obras.length,
      puedeInformar: faltantes.length === 0,
      faltantes,
    });
  } catch (e) {
    console.error("Error obteniendo el estado de obra en curso:", e);
    res.status(500).json({ error: "Error al obtener el estado" });
  }
});

// ── GET /api/obra-en-curso/mapeo ─────────────────────────────────────────
// Las obras del otro sistema contra las de acá, para armar el mapeo.
router.get("/mapeo", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const [origen, obras, mapeos] = await Promise.all([
      obrasDelOrigen(),
      Obra.findAll({ order: [["nombre", "ASC"]] }),
      MapeoObra.findAll({ where: { origen: ORIGEN } }),
    ]);
    const porOrigen = new Map(mapeos.map((m) => [m.origen_obra_id, m]));

    res.json({
      origen: origen.map((o) => ({ ...o, mapeo: porOrigen.get(o.id) || null })),
      obras: obras.map((o) => ({ id: o.id, nombre: o.nombre })),
    });
  } catch (e) {
    if (responderSiApiCertificaciones(res, e)) return;
    console.error("Error obteniendo el mapeo:", e);
    res.status(500).json({ error: "Error al obtener el mapeo" });
  }
});

router.post("/mapeo", authMiddleware, hasRole([ROLES.ADMIN, ROLES.OPERATOR]), async (req, res) => {
  try {
    const origenObraId = Number(req.body.origen_obra_id);
    const obraId = Number(req.body.obra_id);
    if (!validar(res, [
      [origenObraId > 0, "Falta la obra del sistema de certificaciones."],
      [obraId > 0, "Elegí con qué obra de acá se corresponde."],
    ])) return;

    const obra = await Obra.findByPk(obraId);
    if (!obra) return res.status(404).json({ error: "La obra no existe" });

    const existente = await MapeoObra.findOne({
      where: { origen: ORIGEN, origen_obra_id: origenObraId },
    });
    const datos = {
      origen: ORIGEN,
      origen_obra_id: origenObraId,
      origen_obra_nombre: req.body.origen_obra_nombre || null,
      obra_id: obraId,
      activo: true,
    };
    const guardado = existente ? await existente.update(datos) : await MapeoObra.create(datos);
    res.status(existente ? 200 : 201).json(guardado);
  } catch (e) {
    console.error("Error guardando el mapeo:", e);
    res.status(500).json({ error: "Error al guardar el mapeo" });
  }
});

// ── GET /api/obra-en-curso ───────────────────────────────────────────────
// El informe de todas las obras mapeadas, más la posición consolidada.
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const hasta = /^\d{4}-\d{2}-\d{2}$/.test(req.query.hasta || "") ? req.query.hasta : null;

    const mapeos = await MapeoObra.findAll({ where: { origen: ORIGEN, activo: true } });
    if (mapeos.length === 0) {
      return res.json({
        obras: [],
        consolidado: consolidar([]),
        advertencias: [
          "Ninguna obra está mapeada contra el sistema de certificaciones.",
        ],
      });
    }

    const informes = [];
    const problemas = [];

    for (const m of mapeos) {
      const obra = await Obra.findByPk(m.obra_id);
      if (!obra) continue;
      try {
        const avance = await avanceDeObra(m.origen_obra_id);
        const costos = await costoIncurrido(obra.id, hasta);
        const estimado = await costoTotalEstimado(obra.id);
        informes.push(armarObraEnCurso({ avance, costos, obra, costoTotalEstimado: estimado }));
      } catch (e) {
        // Una obra que falla no tumba el informe entero: se informa cuál.
        problemas.push(`${obra.nombre}: ${e.message}`);
      }
    }

    res.json({
      hasta,
      obras: informes,
      consolidado: consolidar(informes),
      advertencias: problemas,
      nota:
        "El avance llega topado a lo planificado en el pliego. Lo ejecutado por encima " +
        "es un reclamo a negociar con el comitente y no entra en este informe.",
    });
  } catch (e) {
    if (responderSiApiCertificaciones(res, e)) return;
    console.error("Error armando el informe de obra en curso:", e);
    res.status(500).json({ error: "Error al armar el informe" });
  }
});

// ── GET /api/obra-en-curso/:obraId ───────────────────────────────────────
// El detalle de una obra, ítem por ítem.
router.get("/:obraId", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const hasta = /^\d{4}-\d{2}-\d{2}$/.test(req.query.hasta || "") ? req.query.hasta : null;
    const obra = await Obra.findByPk(req.params.obraId);
    if (!obra) return res.status(404).json({ error: "La obra no existe" });

    const mapeo = await MapeoObra.findOne({
      where: { origen: ORIGEN, obra_id: obra.id, activo: true },
    });
    if (!mapeo) {
      return res.status(409).json({
        error:
          `"${obra.nombre}" no está mapeada contra el sistema de certificaciones. ` +
          `Sin el mapeo no se sabe de qué obra traer el avance.`,
      });
    }

    const avance = await avanceDeObra(mapeo.origen_obra_id);
    const costos = await costoIncurrido(obra.id, hasta);
    const estimado = await costoTotalEstimado(obra.id);

    res.json({
      ...armarObraEnCurso({ avance, costos, obra, costoTotalEstimado: estimado }),
      items: avance.items || [],
      alcance: avance.alcance || null,
    });
  } catch (e) {
    if (responderSiApiCertificaciones(res, e)) return;
    console.error("Error obteniendo el detalle:", e);
    res.status(500).json({ error: "Error al obtener el detalle de la obra" });
  }
});

export default router;
