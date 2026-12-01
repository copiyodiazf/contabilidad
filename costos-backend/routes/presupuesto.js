// Presupuesto de obra: cargarlo y compararlo con la realidad.
//
// El pliego dice lo que MDF cobra. Esto dice lo que espera gastar, que es el
// número que faltaba para saber si una obra va bien o mal ANTES de terminarla.
//
// El informe cruza tres cosas:
//   presupuesto     de acá
//   costo real      de acá (mismo criterio que la pantalla de costo real)
//   avance de obra  del sistema de certificaciones
//
// Sin el avance, comparar el gasto contra el presupuesto no dice nada: gastar
// el 40% puede ser perfecto o pésimo según cuánta obra hiciste. El informe lo
// avisa en vez de mostrar un desvío inventado.

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import Obra from "../models/Obra.js";
import Gasto from "../models/Gasto.js";
import Cheque from "../models/Cheque.js";
import MapeoObra from "../models/MapeoObra.js";
import RubroFlujo from "../models/RubroFlujo.js";
import PresupuestoObra, { MOTIVOS_PRESUPUESTO, NOMBRE_MOTIVO } from "../models/PresupuestoObra.js";
import PresupuestoItem, { TIPOS_GASTO, NOMBRE_TIPO } from "../models/PresupuestoItem.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, esMonto, enLista } from "../utils/validacion.js";
import { hoyArgentina } from "../utils/fechas.js";
import { partesContadoPorGasto } from "../utils/pagos.js";
import { tramosDeCosto, pagosPosterioresPorGasto } from "../utils/costoMensual.js";
import { dondeTocaLaObra, repartosPorGasto, porcionDeObra } from "../utils/repartoGasto.js";
import { avanceDeObra, estaConfigurada, responderSiApiCertificaciones } from "../utils/apiCertificaciones.js";
import { compararConLoGastado, consolidar } from "../utils/presupuesto.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

// Lo gastado por tipo, hasta una fecha.
//
// Mismo criterio de devengamiento que la pantalla de costo real: un echeq se
// imputa al vencimiento de cada cheque, no a la fecha del gasto. Si acá se
// usara otro criterio, el desvío de este informe no coincidiría con el costo
// real y nadie sabría cuál creer.
async function gastadoPorTipo(obraId, hasta) {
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
  const total = { mano_obra: 0, materiales: 0, equipos: 0, gastos_generales: 0 };

  for (const g of gastos) {
    // Una retención, percepción o anticipo no es costo: es saldo a favor
    // contra el fisco. El costo real tampoco lo cuenta, y si acá se contara,
    // el desvío diría que se gastó plata que en realidad se va a recuperar.
    if (g.a_cuenta_impuesto) continue;
    // El presupuesto no tiene renglón de gastos administrativos de obra: se
    // comparan contra gastos generales, que es donde se presupuestan.
    // Se usa una variable local a propósito: pisar g.tipo ensucia la
    // instancia de Sequelize, y alcanza con que alguien la guarde después
    // para que el gasto cambie de tipo en la base sin que nadie lo pidiera.
    const clave = g.tipo === "administrativos" ? "gastos_generales" : g.tipo;
    if (total[clave] === undefined) continue;
    // Sin reparto la porción es 1: el gasto cuenta entero, como siempre.
    const porcion = porcionDeObra(g, repartos.get(g.id), obraId);
    if (porcion <= 0) continue;
    for (const tramo of tramosDeCosto(g, contadoPorGasto, posteriores)) {
      if (enRango(tramo.fecha)) total[clave] += tramo.importe * porcion;
    }
  }

  for (const k of Object.keys(total)) total[k] = r2(total[k]);
  return total;
}

// El avance físico de la obra, si está mapeada contra certificaciones.
// Devuelve null —no cero— cuando no se sabe: cero significaría "no se hizo
// nada", que es una afirmación distinta de "no lo sé".
async function avanceDe(obraId) {
  if (!estaConfigurada()) return { avance: null, precio_contrato: 0, motivo: "no_configurada" };
  const mapeo = await MapeoObra.findOne({
    where: { origen: "certificaciones", obra_id: obraId, activo: true },
  });
  if (!mapeo) return { avance: null, precio_contrato: 0, motivo: "sin_mapeo" };

  try {
    const d = await avanceDeObra(mapeo.origen_obra_id);
    const t = d?.totales || {};
    const precio = Number(t.precio_contrato) || 0;
    const ejecutado = Number(t.ejecutado_importe) || 0;
    return {
      avance: precio > 0 ? r2((ejecutado / precio) * 100) : null,
      precio_contrato: precio,
      motivo: precio > 0 ? null : "sin_precio_contrato",
    };
  } catch (e) {
    return { avance: null, precio_contrato: 0, motivo: "error", mensaje: e.message };
  }
}

async function presupuestoVigente(obraId) {
  return PresupuestoObra.findOne({
    where: { obra_id: obraId, vigente: true },
    order: [["version", "DESC"]],
  });
}

// ── GET /api/presupuesto ─────────────────────────────────────────────────
// El estado de todas las obras: cuáles tienen presupuesto y cuáles gritan.
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const hasta = /^\d{4}-\d{2}-\d{2}$/.test(req.query.hasta || "") ? req.query.hasta : null;
    const obras = await Obra.findAll({ where: { activa: true }, order: [["nombre", "ASC"]] });

    const filas = [];
    const informes = [];
    for (const o of obras) {
      const cab = await presupuestoVigente(o.id);
      const items = cab
        ? await PresupuestoItem.findAll({ where: { presupuesto_id: cab.id } })
        : [];
      const gastado = await gastadoPorTipo(o.id, hasta);
      const { avance, precio_contrato } = await avanceDe(o.id);

      const informe = compararConLoGastado({
        items, gastado, avancePct: avance, precioContrato: precio_contrato,
      });
      informes.push(informe);

      filas.push({
        obra: { id: o.id, nombre: o.nombre },
        tiene_presupuesto: !!cab,
        presupuesto: cab
          ? { id: cab.id, version: cab.version, motivo: cab.motivo, vigente_desde: cab.vigente_desde }
          : null,
        precio_contrato,
        ...informe,
      });
    }

    res.json({
      hasta,
      obras: filas,
      consolidado: consolidar(informes),
      nota:
        "El desvío compara cuánta plata se usó contra cuánta obra se hizo. Gastar el 40% del " +
        "presupuesto es bueno o malo según el avance, no por sí solo.",
    });
  } catch (e) {
    console.error("Error armando el informe de presupuesto:", e);
    res.status(500).json({ error: "Error al armar el informe" });
  }
});

// ── GET /api/presupuesto/:obraId ─────────────────────────────────────────
router.get("/:obraId", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const hasta = /^\d{4}-\d{2}-\d{2}$/.test(req.query.hasta || "") ? req.query.hasta : null;
    const obra = await Obra.findByPk(req.params.obraId);
    if (!obra) return res.status(404).json({ error: "La obra no existe" });

    const cab = await presupuestoVigente(obra.id);
    const items = cab
      ? await PresupuestoItem.findAll({ where: { presupuesto_id: cab.id }, order: [["tipo", "ASC"], ["id", "ASC"]] })
      : [];
    const gastado = await gastadoPorTipo(obra.id, hasta);
    const av = await avanceDe(obra.id);

    // Las versiones anteriores quedan a la vista: en una redeterminación, el
    // salto entre una y otra es lo que explica un desvío.
    const versiones = await PresupuestoObra.findAll({
      where: { obra_id: obra.id },
      order: [["version", "DESC"]],
    });

    const informe = compararConLoGastado({
      items, gastado, avancePct: av.avance, precioContrato: av.precio_contrato,
    });

    // Se dice POR QUÉ no hay avance, no solo que no lo hay.
    if (av.avance === null) {
      informe.advertencias.push(
        {
          no_configurada: "La conexión con el sistema de certificaciones no está configurada.",
          sin_mapeo: `"${obra.nombre}" no está mapeada contra el sistema de certificaciones.`,
          sin_precio_contrato: "La obra no tiene precio de contrato cargado en el pliego.",
          error: `No se pudo traer el avance: ${av.mensaje || ""}`,
        }[av.motivo] || "No se pudo determinar el avance de obra."
      );
    }

    res.json({
      obra: { id: obra.id, nombre: obra.nombre, monto_total: Number(obra.monto_total) },
      precio_contrato: av.precio_contrato,
      presupuesto: cab,
      items,
      versiones: versiones.map((v) => ({
        id: v.id, version: v.version, motivo: v.motivo,
        motivo_nombre: NOMBRE_MOTIVO[v.motivo], descripcion: v.descripcion,
        vigente: v.vigente, vigente_desde: v.vigente_desde,
      })),
      gastado,
      ...informe,
      catalogo: {
        tipos: TIPOS_GASTO.map((t) => ({ id: t, nombre: NOMBRE_TIPO[t] })),
        motivos: MOTIVOS_PRESUPUESTO.map((m) => ({ id: m, nombre: NOMBRE_MOTIVO[m] })),
      },
    });
  } catch (e) {
    if (responderSiApiCertificaciones(res, e)) return;
    console.error("Error obteniendo el presupuesto:", e);
    res.status(500).json({ error: "Error al obtener el presupuesto" });
  }
});

// ── POST /api/presupuesto/:obraId ────────────────────────────────────────
// Crea una versión nueva. La anterior NO se borra ni se edita: queda como
// estaba, porque es contra la que se venía midiendo.
router.post("/:obraId", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.obraId);
    if (!obra) return res.status(404).json({ error: "La obra no existe" });

    const { motivo, descripcion, vigente_desde } = req.body;
    const items = Array.isArray(req.body.items) ? req.body.items : [];

    if (!validar(res, [
      [enLista(motivo || "original", MOTIVOS_PRESUPUESTO), "El motivo no es válido."],
      [esFecha(vigente_desde || hoyArgentina()), "La fecha de vigencia no es válida."],
      [items.length > 0, "El presupuesto no tiene ninguna línea cargada."],
    ])) return;

    for (const [i, it] of items.entries()) {
      if (!validar(res, [
        [enLista(it.tipo, TIPOS_GASTO), `Línea ${i + 1}: el tipo de gasto no es válido.`],
        [esMonto(it.monto), `Línea ${i + 1}: el monto tiene que ser mayor a cero.`],
      ])) return;
    }

    const creado = await sequelize.transaction(async (t) => {
      const ultima = await PresupuestoObra.findOne({
        where: { obra_id: obra.id },
        order: [["version", "DESC"]],
        transaction: t,
      });

      // Una sola vigente por obra: si hubiera dos, el informe no sabría contra
      // cuál comparar y elegiría la que devuelva primero la base.
      await PresupuestoObra.update(
        { vigente: false },
        { where: { obra_id: obra.id, vigente: true }, transaction: t }
      );

      const cab = await PresupuestoObra.create({
        obra_id: obra.id,
        version: (ultima?.version || 0) + 1,
        motivo: motivo || "original",
        descripcion: descripcion || null,
        vigente_desde: vigente_desde || hoyArgentina(),
        vigente: true,
        creado_por_id: req.user?.id || null,
      }, { transaction: t });

      for (const it of items) {
        await PresupuestoItem.create({
          presupuesto_id: cab.id,
          tipo: it.tipo,
          rubro_flujo_id: it.rubro_flujo_id || null,
          descripcion: it.descripcion || null,
          monto: Number(it.monto),
        }, { transaction: t });
      }

      return cab;
    });

    res.status(201).json({
      presupuesto: creado,
      version: creado.version,
      // Que quede dicho: la versión anterior sigue existiendo.
      nota: creado.version > 1
        ? `Se creó la versión ${creado.version}. La ${creado.version - 1} queda guardada: ` +
          `es contra la que se venía midiendo.`
        : null,
    });
  } catch (e) {
    console.error("Error guardando el presupuesto:", e);
    res.status(500).json({ error: "Error al guardar el presupuesto" });
  }
});

// ── POST /api/presupuesto/versiones/:id/activar ──────────────────────────
// Volver a una versión anterior. Útil si se cargó mal una redeterminación.
router.post("/versiones/:id/activar", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const v = await PresupuestoObra.findByPk(req.params.id);
    if (!v) return res.status(404).json({ error: "La versión no existe" });

    await sequelize.transaction(async (t) => {
      await PresupuestoObra.update(
        { vigente: false },
        { where: { obra_id: v.obra_id, vigente: true }, transaction: t }
      );
      await v.update({ vigente: true }, { transaction: t });
    });

    res.json({ ok: true, version: v.version });
  } catch (e) {
    console.error("Error activando la versión:", e);
    res.status(500).json({ error: "Error al activar la versión" });
  }
});

// ── GET /api/presupuesto/:obraId/rubros ──────────────────────────────────
// Los rubros disponibles para abrir el presupuesto más fino.
router.get("/:obraId/rubros", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const rubros = await RubroFlujo.findAll({
      where: { activo: true, naturaleza: "gasto" },
      order: [["categoria", "ASC"], ["orden", "ASC"], ["nombre", "ASC"]],
    });
    res.json({ rubros });
  } catch (e) {
    console.error("Error obteniendo los rubros:", e);
    res.status(500).json({ error: "Error al obtener los rubros" });
  }
});

export default router;
