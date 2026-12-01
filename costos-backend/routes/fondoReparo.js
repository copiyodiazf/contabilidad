// Fondo de reparo y pólizas de garantía.
//
// El fondo de reparo es plata de la empresa que está en poder del comitente
// hasta la recepción definitiva de la obra. Contablemente es un CRÉDITO, y
// hasta ahora no estaba registrado en ninguna parte del sistema.
//
// La pantalla que consume esto tiene que poder responder tres preguntas:
//   ¿cuánta plata nuestra tiene retenida el comitente?
//   ¿qué certificados todavía no tienen la retención cargada?
//   ¿qué garantías están por vencer?

import express from "express";
import { Op } from "sequelize";
import Obra from "../models/Obra.js";
import Certificado from "../models/Certificado.js";
import FondoReparoMovimiento from "../models/FondoReparoMovimiento.js";
import PolizaGarantia from "../models/PolizaGarantia.js";
import Usuario from "../models/Usuario.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, esMonto, enLista, soloCampos } from "../utils/validacion.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { hoyArgentina } from "../utils/fechas.js";
import {
  MODALIDADES, saldoDe, certificadosSinRetencion, estadoPoliza, consolidar,
} from "../utils/fondoReparo.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);

const TIPOS_MOV = ["retencion", "devolucion", "ajuste"];
const MOTIVOS = ["recepcion_provisoria", "recepcion_definitiva", "otro"];
const TIPOS_POLIZA = ["anticipo_financiero", "cumplimiento_contrato", "fondo_reparo", "otra"];
const ESTADOS_POLIZA = ["vigente", "vencida", "devuelta", "anulada"];

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

async function movimientosDe(obraId) {
  return FondoReparoMovimiento.findAll({
    where: { obra_id: obraId },
    order: [["fecha", "ASC"], ["id", "ASC"]],
  });
}

// ── GET /api/fondo-reparo ────────────────────────────────────────────────
// El crédito de toda la empresa, obra por obra.
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const hoy = hoyArgentina();
    const obras = await Obra.findAll({ order: [["nombre", "ASC"]] });

    const porObra = [];
    for (const o of obras) {
      const movs = await movimientosDe(o.id);
      const polizas = await PolizaGarantia.findAll({ where: { obra_id: o.id } });
      const fondo = saldoDe(movs, o.fondo_reparo_modalidad);

      // Una obra sin nada cargado y sin modalidad definida no aporta ruido a la
      // pantalla: no se lista.
      const tieneAlgo = movs.length > 0 || polizas.length > 0 ||
        o.fondo_reparo_modalidad !== "sin_definir" || Number(o.fondo_reparo_pct) > 0;
      if (!tieneAlgo) continue;

      porObra.push({
        obra: { id: o.id, nombre: o.nombre, tipo: o.tipo },
        porcentaje: Number(o.fondo_reparo_pct) || 0,
        fondo,
        polizas: polizas.map((p) => ({
          id: p.id, tipo: p.tipo, numero: p.numero, aseguradora: p.aseguradora,
          monto_asegurado: Number(p.monto_asegurado),
          fecha_vencimiento: p.fecha_vencimiento,
          ...estadoPoliza(p, hoy),
        })),
      });
    }

    const alertas = [];
    for (const o of porObra) {
      for (const p of o.polizas) {
        if (p.alerta) alertas.push(`${o.obra.nombre} — póliza ${p.numero}: ${p.alerta}`);
      }
      for (const a of o.fondo.advertencias) alertas.push(`${o.obra.nombre}: ${a}`);
    }

    res.json({
      obras: porObra,
      consolidado: consolidar(porObra),
      alertas,
      modalidades: Object.entries(MODALIDADES).map(([id, m]) => ({ id, ...m })),
      nota:
        "El activo solo suma las obras con el fondo de reparo RETENIDO. Donde está sustituido " +
        "por póliza no hay plata retenida y por lo tanto no hay crédito que informar.",
    });
  } catch (e) {
    console.error("Error armando el informe de fondo de reparo:", e);
    res.status(500).json({ error: "Error al armar el informe" });
  }
});

// ── GET /api/fondo-reparo/:obraId ────────────────────────────────────────
router.get("/:obraId", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.obraId);
    if (!obra) return res.status(404).json({ error: "La obra no existe" });

    const hoy = hoyArgentina();
    const movs = await movimientosDe(obra.id);
    // A la devolución del fondo de reparo no se le retiene fondo de reparo.
    const certificados = await Certificado.findAll({
      where: { obra_id: obra.id, tipo: "certificado" },
      order: [["fecha_presentacion", "ASC"]],
    });
    const polizas = await PolizaGarantia.findAll({
      where: { obra_id: obra.id },
      order: [["fecha_emision", "DESC"]],
    });

    const modalidad = obra.fondo_reparo_modalidad;
    const pendientes = certificadosSinRetencion({
      certificados, movimientos: movs,
      porcentaje: obra.fondo_reparo_pct, modalidad,
    });

    res.json({
      obra: {
        id: obra.id, nombre: obra.nombre, tipo: obra.tipo,
        monto_total: Number(obra.monto_total),
        fondo_reparo_pct: Number(obra.fondo_reparo_pct) || 0,
        fondo_reparo_modalidad: modalidad,
      },
      fondo: saldoDe(movs, modalidad),
      movimientos: movs,
      certificados_sin_retencion: pendientes,
      // El total de lo que falta cargar: es la diferencia entre lo que el
      // sistema informa como activo y lo que la obra realmente tiene retenido.
      pendiente_de_cargar: r2(
        pendientes.reduce((s, p) => s + p.retencion_sugerida, 0)
      ),
      polizas: polizas.map((p) => ({
        ...p.toJSON(),
        monto_asegurado: Number(p.monto_asegurado),
        prima: p.prima === null ? null : Number(p.prima),
        ...estadoPoliza(p, hoy),
      })),
      modalidades: Object.entries(MODALIDADES).map(([id, m]) => ({ id, ...m })),
    });
  } catch (e) {
    console.error("Error obteniendo el fondo de reparo de la obra:", e);
    res.status(500).json({ error: "Error al obtener el detalle" });
  }
});

// ── PUT /api/fondo-reparo/:obraId/modalidad ──────────────────────────────
router.put("/:obraId/modalidad", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.obraId);
    if (!obra) return res.status(404).json({ error: "La obra no existe" });

    const modalidad = req.body.modalidad;
    const pct = req.body.fondo_reparo_pct;

    if (!validar(res, [
      [enLista(modalidad, Object.keys(MODALIDADES)), "La modalidad no es válida."],
      [pct === undefined || (esMonto(pct, { permitirCero: true }) && Number(pct) <= 100),
        "El porcentaje del fondo de reparo tiene que estar entre 0 y 100."],
    ])) return;

    // Retenido sin porcentaje no puede proponer ninguna retención: sería una
    // pantalla que dice "cargá las retenciones" y no ofrece ninguna.
    const pctFinal = pct === undefined ? Number(obra.fondo_reparo_pct) : Number(pct);
    if (modalidad === "retenido" && !(pctFinal > 0)) {
      return res.status(400).json({
        error:
          "Si el fondo de reparo se retiene, hace falta el porcentaje que retienen de cada " +
          "certificado (habitualmente 5%).",
      });
    }

    await obra.update({
      fondo_reparo_modalidad: modalidad,
      ...(pct === undefined ? {} : { fondo_reparo_pct: pctFinal }),
    });
    res.json({
      id: obra.id,
      fondo_reparo_modalidad: obra.fondo_reparo_modalidad,
      fondo_reparo_pct: Number(obra.fondo_reparo_pct),
    });
  } catch (e) {
    console.error("Error guardando la modalidad:", e);
    res.status(500).json({ error: "Error al guardar la modalidad" });
  }
});

// ── POST /api/fondo-reparo/movimientos ───────────────────────────────────
router.post("/movimientos", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const d = soloCampos(req.body, [
      "obra_id", "certificado_id", "tipo", "motivo_devolucion", "fecha", "importe", "descripcion",
    ]);

    const obra = await Obra.findByPk(d.obra_id);
    if (!obra) return res.status(404).json({ error: "La obra no existe" });

    if (!validar(res, [
      [enLista(d.tipo, TIPOS_MOV), "El tipo de movimiento no es válido."],
      [esFecha(d.fecha), "La fecha no es válida."],
      [esMonto(d.importe), "El importe tiene que ser mayor a cero."],
      [d.tipo !== "devolucion" || enLista(d.motivo_devolucion, MOTIVOS),
        "Una devolución tiene que decir en qué instancia se devolvió."],
      [d.tipo !== "ajuste" || (d.descripcion || "").trim().length > 3,
        "Un ajuste tiene que explicar qué se está corrigiendo."],
    ])) return;

    if (obra.fondo_reparo_modalidad === "sin_definir") {
      return res.status(409).json({
        error:
          `"${obra.nombre}" todavía no tiene definido cómo maneja el fondo de reparo. ` +
          `Elegí la modalidad antes de cargar movimientos: si está sustituido por póliza, ` +
          `esta retención no existe.`,
      });
    }
    if (obra.fondo_reparo_modalidad === "no_aplica") {
      return res.status(409).json({
        error: `El contrato de "${obra.nombre}" no prevé fondo de reparo.`,
      });
    }

    // Un certificado retiene una sola vez. Sin esto, reimportar los
    // certificados o cargar dos veces duplicaría el crédito.
    if (d.tipo === "retencion" && d.certificado_id) {
      const cert = await Certificado.findByPk(d.certificado_id);
      if (!cert || cert.obra_id !== obra.id) {
        return res.status(400).json({ error: "El certificado no es de esta obra." });
      }
      const ya = await FondoReparoMovimiento.findOne({
        where: { certificado_id: d.certificado_id, tipo: "retencion" },
      });
      if (ya) {
        return res.status(409).json({
          error: `El certificado ${cert.numero} ya tiene cargada su retención de fondo de reparo.`,
        });
      }
    }

    // No se puede cargar un movimiento en un mes ya informado al contador.
    try {
      await verificarPeriodo([d.fecha], null, "el movimiento de fondo de reparo");
    } catch (e) {
      if (responderSiPeriodoCerrado(res, e)) return;
      throw e;
    }

    // Devolver más de lo que hay retenido es siempre un error de carga.
    if (d.tipo === "devolucion") {
      const s = saldoDe(await movimientosDe(obra.id), obra.fondo_reparo_modalidad);
      if (Number(d.importe) > s.saldo + 0.01) {
        return res.status(400).json({
          error:
            `Se está devolviendo $${Number(d.importe).toLocaleString("es-AR")} pero el fondo ` +
            `de reparo de esta obra tiene $${s.saldo.toLocaleString("es-AR")}. ` +
            `Falta cargar alguna retención, o el importe está mal.`,
        });
      }
    }

    const creado = await FondoReparoMovimiento.create({
      obra_id: obra.id,
      certificado_id: d.certificado_id || null,
      tipo: d.tipo,
      motivo_devolucion: d.tipo === "devolucion" ? d.motivo_devolucion : null,
      fecha: d.fecha,
      importe: Number(d.importe),
      descripcion: d.descripcion || null,
      creado_por_id: req.user?.id || null,
    });

    res.status(201).json(creado);
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error registrando el movimiento:", e);
    res.status(500).json({ error: "Error al registrar el movimiento" });
  }
});

// ── DELETE /api/fondo-reparo/movimientos/:id ─────────────────────────────
router.delete("/movimientos/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const mov = await FondoReparoMovimiento.findByPk(req.params.id);
    if (!mov) return res.status(404).json({ error: "El movimiento no existe" });
    try {
      await verificarPeriodo([mov.fecha], null, "el movimiento de fondo de reparo");
    } catch (e) {
      if (responderSiPeriodoCerrado(res, e)) return;
      throw e;
    }
    await mov.destroy();
    res.json({ ok: true });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error eliminando el movimiento:", e);
    res.status(500).json({ error: "Error al eliminar el movimiento" });
  }
});

// ── POLIZAS ──────────────────────────────────────────────────────────────
router.post("/polizas", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const d = soloCampos(req.body, [
      "obra_id", "tipo", "aseguradora", "numero", "monto_asegurado", "prima",
      "fecha_emision", "fecha_vencimiento", "estado", "observaciones",
    ]);

    const obra = await Obra.findByPk(d.obra_id);
    if (!obra) return res.status(404).json({ error: "La obra no existe" });

    if (!validar(res, [
      [enLista(d.tipo, TIPOS_POLIZA), "El tipo de póliza no es válido."],
      [(d.aseguradora || "").trim().length > 1, "Falta la aseguradora."],
      [(d.numero || "").trim().length > 0, "Falta el número de póliza."],
      [esMonto(d.monto_asegurado), "El monto asegurado tiene que ser mayor a cero."],
      [d.prima === undefined || d.prima === null || d.prima === "" ||
        esMonto(d.prima, { permitirCero: true }), "La prima no es un importe válido."],
      [esFecha(d.fecha_emision), "La fecha de emisión no es válida."],
      [!d.fecha_vencimiento || esFecha(d.fecha_vencimiento), "La fecha de vencimiento no es válida."],
      [!d.fecha_vencimiento || d.fecha_vencimiento >= d.fecha_emision,
        "La póliza no puede vencer antes de emitirse."],
      [!d.estado || enLista(d.estado, ESTADOS_POLIZA), "El estado no es válido."],
    ])) return;

    const creada = await PolizaGarantia.create({
      obra_id: obra.id,
      tipo: d.tipo,
      aseguradora: d.aseguradora.trim(),
      numero: d.numero.trim(),
      monto_asegurado: Number(d.monto_asegurado),
      prima: d.prima === undefined || d.prima === null || d.prima === "" ? null : Number(d.prima),
      fecha_emision: d.fecha_emision,
      fecha_vencimiento: d.fecha_vencimiento || null,
      estado: d.estado || "vigente",
      observaciones: d.observaciones || null,
      creado_por_id: req.user?.id || null,
    });

    res.status(201).json({ ...creada.toJSON(), ...estadoPoliza(creada, hoyArgentina()) });
  } catch (e) {
    console.error("Error registrando la póliza:", e);
    res.status(500).json({ error: "Error al registrar la póliza" });
  }
});

router.put("/polizas/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const p = await PolizaGarantia.findByPk(req.params.id);
    if (!p) return res.status(404).json({ error: "La póliza no existe" });

    const d = soloCampos(req.body, [
      "tipo", "aseguradora", "numero", "monto_asegurado", "prima",
      "fecha_emision", "fecha_vencimiento", "estado", "observaciones",
    ]);

    if (!validar(res, [
      [d.tipo === undefined || enLista(d.tipo, TIPOS_POLIZA), "El tipo de póliza no es válido."],
      [d.monto_asegurado === undefined || esMonto(d.monto_asegurado),
        "El monto asegurado tiene que ser mayor a cero."],
      [d.fecha_emision === undefined || esFecha(d.fecha_emision), "La fecha de emisión no es válida."],
      [!d.fecha_vencimiento || esFecha(d.fecha_vencimiento), "La fecha de vencimiento no es válida."],
      [d.estado === undefined || enLista(d.estado, ESTADOS_POLIZA), "El estado no es válido."],
    ])) return;

    await p.update(d);
    res.json({ ...p.toJSON(), ...estadoPoliza(p, hoyArgentina()) });
  } catch (e) {
    console.error("Error actualizando la póliza:", e);
    res.status(500).json({ error: "Error al actualizar la póliza" });
  }
});

router.delete("/polizas/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const p = await PolizaGarantia.findByPk(req.params.id);
    if (!p) return res.status(404).json({ error: "La póliza no existe" });
    await p.destroy();
    res.json({ ok: true });
  } catch (e) {
    console.error("Error eliminando la póliza:", e);
    res.status(500).json({ error: "Error al eliminar la póliza" });
  }
});

export default router;
