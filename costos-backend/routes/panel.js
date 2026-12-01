// La pantalla de inicio.
//
// Hasta ahora el sistema abría en un título y la frase "seleccioná una obra".
// Todos los números consolidados existían, pero repartidos en cinco pantallas
// distintas: había que saber dónde estaban para encontrarlos.
//
// ── Las dos preguntas que contesta ───────────────────────────────────────
//
//   1. Cómo viene la empresa: contrato, ejecutado, certificado, costo, margen
//   2. Qué le falta a cada obra para que esos números sean confiables
//
// La segunda importa sobre todo mientras se cargan los datos: sin ella hay que
// entrar obra por obra a descubrir que a una le falta el presupuesto y a otra
// el mapeo. Cuando la lista de faltantes queda vacía, el sistema está listo
// para cerrar el mes.
//
// ── Por qué no rompe si certificaciones no contesta ──────────────────────
//
// El avance físico vive en el otro sistema. Si está caído o sin configurar,
// esta pantalla igual muestra lo que sabe por sí sola —obras, costos, gastos
// sin factura— y avisa qué parte no pudo traer. Un panel que no abre porque
// un sistema ajeno no responde es un panel que no sirve.

import express from "express";
import { Op } from "sequelize";
import { authMiddleware } from "./auth.js";
import { puedeVerCostos } from "../middlewares/authorization.js";
import Obra from "../models/Obra.js";
import Gasto from "../models/Gasto.js";
import MapeoObra from "../models/MapeoObra.js";
import PresupuestoObra from "../models/PresupuestoObra.js";
import PolizaGarantia from "../models/PolizaGarantia.js";
import Certificado from "../models/Certificado.js";
import { depreciacionDeObra } from "../utils/depreciacionBienes.js";
import { repartosPorGasto, porcionDeObra } from "../utils/repartoGasto.js";

const router = express.Router();
const ORIGEN = "certificaciones";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

// ── GET /api/panel ───────────────────────────────────────────────────────
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const obras = await Obra.findAll({ order: [["nombre", "ASC"]] });

    if (obras.length === 0) {
      return res.json({
        vacio: true,
        mensaje:
          "Todavía no hay obras cargadas. El sistema no puede mostrar nada hasta " +
          "que exista al menos una.",
        obras: [],
        totales: totalesDe([]),
        pendientes: [],
      });
    }

    const ids = obras.map((o) => o.id);

    // Todo lo que hace falta, en cuatro consultas en vez de cuatro por obra.
    const [mapeos, presupuestos, polizas, certificados, gastos] = await Promise.all([
      MapeoObra.findAll({ where: { origen: ORIGEN, activo: true, obra_id: { [Op.in]: ids } } }),
      PresupuestoObra.findAll({ where: { vigente: true, obra_id: { [Op.in]: ids } } }),
      PolizaGarantia.findAll({ where: { obra_id: { [Op.in]: ids } } }),
      Certificado.findAll({ where: { obra_id: { [Op.in]: ids } } }),
      Gasto.findAll({ where: { [Op.or]: [{ obra_id: { [Op.in]: ids } }, { reparto_multiple: true }] } }),
    ]);

    const porObra = (lista) => {
      const m = new Map();
      for (const x of lista) {
        const k = Number(x.obra_id);
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(x);
      }
      return m;
    };

    const mMapeos = porObra(mapeos);
    const mPresu = porObra(presupuestos);
    const mPolizas = porObra(polizas);
    const mCerts = porObra(certificados);
    // Un gasto repartido entra en varias obras, con su porción en cada una.
    // Sin reparto, la porción es 1 y queda igual que antes.
    const repartos = await repartosPorGasto(gastos.map((g) => g.id));
    const mGastos = new Map();
    for (const o of obras) {
      const suyos = [];
      for (const g of gastos) {
        const porcion = porcionDeObra(g, repartos.get(g.id), o.id);
        if (porcion <= 0) continue;
        // Una copia con el monto ya reducido a lo que le toca a esta obra: el
        // resto del cálculo sigue leyendo `monto_total` como siempre.
        suyos.push(porcion === 1 ? g : { ...g.toJSON(), monto_total: Number(g.monto_total || 0) * porcion });
      }
      mGastos.set(o.id, suyos);
    }

    const filas = [];
    for (const o of obras) {
      const gs = mGastos.get(o.id) || [];
      const cs = mCerts.get(o.id) || [];

      // Las inversiones (bienes de uso) quedan registradas pero no son costo.
      // Lo que sí es costo: la depreciación de los bienes que trabajan en la obra.
      const depreciacion = (await depreciacionDeObra(o.id)).total;
      const costo = r2(gs.filter((g) => g.tipo !== "inversiones" && !g.a_cuenta_impuesto).reduce((s, g) => s + Number(g.monto_total || 0), 0) + depreciacion);
      // El subtotal es lo certificado bruto, que es el ingreso. El `monto`
      // queda de respaldo para los certificados viejos que se cargaron antes
      // de que existiera el subtotal.
      const certificado = r2(
        cs.reduce((s, c) => s + Number(c.subtotal ?? c.monto ?? 0), 0)
      );
      const cobrado = r2(
        cs.filter((c) => c.estado === "cobrado")
          .reduce((s, c) => s + Number(c.subtotal ?? c.monto ?? 0), 0)
      );
      const contrato = r2(o.monto_total);

      filas.push({
        id: o.id,
        nombre: o.nombre,
        tipo: o.tipo,
        activa: !!o.activa,
        contrato,
        certificado,
        cobrado,
        por_cobrar: r2(certificado - cobrado),
        costo,
        // Margen contra lo certificado, no contra el contrato: es lo ganado
        // hasta hoy. El margen proyectado sale del presupuesto y vive en la
        // pantalla de la obra, donde se puede explicar.
        margen: r2(certificado - costo),
        gastos: gs.length,
        certificados: cs.filter((c) => c.tipo !== "devolucion_fondo_reparo").length,
        pendientes: faltantesDe(o, {
          mapeada: (mMapeos.get(o.id) || []).length > 0,
          conPresupuesto: (mPresu.get(o.id) || []).length > 0,
          polizas: mPolizas.get(o.id) || [],
          gastos: gs,
        }),
      });
    }

    res.json({
      vacio: false,
      obras: filas,
      totales: totalesDe(filas),
      // Lo mismo aplanado, para poder mostrarlo como una sola lista de tareas.
      pendientes: filas.flatMap((f) =>
        f.pendientes.map((p) => ({ obra_id: f.id, obra: f.nombre, ...p }))
      ),
      nota:
        "El margen compara lo certificado con lo gastado. No incluye el avance " +
        "físico: eso está en Obra en curso, que lo trae del sistema de certificaciones.",
    });
  } catch (e) {
    console.error("Error armando el panel:", e);
    res.status(500).json({ error: "Error al armar el panel" });
  }
});

/**
 * Qué le falta a una obra para que sus números sean confiables.
 *
 * Cada faltante dice QUÉ pasa si no se completa. Una lista de tareas sin
 * consecuencia se ignora; una que explica qué número sale mal, no.
 */
function faltantesDe(obra, { mapeada, conPresupuesto, polizas, gastos }) {
  const falta = [];

  if (!mapeada) {
    falta.push({
      clave: "mapeo",
      que: "No está mapeada contra el sistema de certificaciones",
      consecuencia: "Sin el mapeo no hay avance físico, y sin avance no hay obra en curso ni desvío.",
      donde: "ObraEnCurso",
    });
  }

  if (!conPresupuesto) {
    falta.push({
      clave: "presupuesto",
      que: "No tiene presupuesto cargado",
      consecuencia: "El margen proyectado sale vacío: no hay contra qué comparar lo gastado.",
      donde: "Presupuesto",
    });
  }

  if (!obra.fecha_activacion) {
    falta.push({
      clave: "activacion",
      que: "Todavía no está activada (en gestión)",
      consecuencia: "Sus gastos de obra suman, pero no absorbe gastos administrativos. Cuando arranque, cargale la fecha de activación.",
      donde: "EditarObra",
    });
  }

  // El anticipo no se reclama: se carga cuando se cobra, por lo que entró, y
  // el sistema no sabe si una obra tiene anticipo ni de cuánto.

  if (!obra.fondo_reparo_modalidad || obra.fondo_reparo_modalidad === "sin_definir") {
    falta.push({
      clave: "fondo_reparo",
      que: "No está definido si el fondo de reparo se retiene o va por póliza",
      consecuencia: "Son dos cosas contablemente distintas: retenido es un activo, bajo póliza no.",
      donde: "FondoReparo",
    });
  } else if (obra.fondo_reparo_modalidad === "poliza" && polizas.length === 0) {
    falta.push({
      clave: "poliza",
      que: "Está bajo póliza pero no hay ninguna cargada",
      consecuencia: "No se puede avisar cuándo vence, y una garantía vencida habilita a retener certificados.",
      donde: "FondoReparo",
    });
  }

  const sinFactura = gastos.filter((g) => !String(g.nro_comprobante || "").trim()).length;
  if (sinFactura > 0) {
    falta.push({
      clave: "sin_factura",
      que: `${sinFactura} ${sinFactura === 1 ? "gasto" : "gastos"} sin número de factura`,
      consecuencia: "Esos gastos no se pueden cruzar contra ARCA: quedan como si no tuvieran respaldo fiscal.",
      donde: "Gastos",
    });
  }

  return falta;
}

function totalesDe(filas) {
  const sum = (f) => r2(filas.reduce((s, x) => s + Number(x[f] || 0), 0));
  return {
    obras: filas.length,
    obras_activas: filas.filter((f) => f.activa).length,
    contrato: sum("contrato"),
    certificado: sum("certificado"),
    cobrado: sum("cobrado"),
    por_cobrar: sum("por_cobrar"),
    costo: sum("costo"),
    margen: sum("margen"),
    gastos: filas.reduce((s, f) => s + f.gastos, 0),
    certificados: filas.reduce((s, f) => s + f.certificados, 0),
    obras_con_pendientes: filas.filter((f) => f.pendientes.length > 0).length,
  };
}

export default router;
