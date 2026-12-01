// Facturación de certificados de obra.
//
// El circuito hoy: el certificado se arma en el sistema de certificaciones, y
// para facturarlo alguien abre la planilla, busca el subtotal, le resta la
// devolución del anticipo y tipea todo en el portal de ARCA. Esto reemplaza
// esa parte: el sistema trae el certificado, calcula el importe y arma el
// concepto; la contadora lo emite en ARCA y vuelve a cargar acá el número y
// el CAE.
//
// ARCA NO está integrado, y eso no es una omisión: emitir contra ARCA necesita
// certificados de homologación y su propio trámite. Mientras tanto la vía es
// "manual" —el modelo ya la contempla— y el valor está en no tener que sacar
// la cuenta a mano ni perder de vista qué certificado se facturó con qué.
//
// Mientras no tenga CAE es un borrador, no una factura.

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import Factura from "../models/Factura.js";
import ReceptorFactura, { REPARTICIONES, NOMBRE_REPARTICION, cuitValido, normalizarCuit } from "../models/ReceptorFactura.js";
import Certificado from "../models/Certificado.js";
import Obra from "../models/Obra.js";
import MapeoObra from "../models/MapeoObra.js";
import NovedadCertificado from "../models/NovedadCertificado.js";
import Usuario from "../models/Usuario.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, esFechaNoFutura, esMonto, enLista, soloCampos } from "../utils/validacion.js";
import { propuestaDeFactura, etiqueta, REGLAS } from "../utils/facturacion.js";
import {
  estaConfigurado, probarConexion, estadoDelEspejo, importarTodo,
} from "../utils/importarCertificaciones.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { sincronizarObra } from "../utils/sincronizarCertificados.js";
import { responderSiApiCertificaciones } from "../utils/apiCertificaciones.js";
import { aviso as registrarAviso, info as registrarInfo } from "../utils/registro.js";
import { estadoConfiguracion as arcaEstado, ArcaError } from "../utils/arcaWsaa.js";
import * as arca from "../utils/arcaWsfe.js";
import { hoyArgentina } from "../utils/fechas.js";
import { mismaClave } from "../utils/claves.js";

const router = express.Router();
const soloAdmin = hasRole([ROLES.ADMIN]);
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);

const TIPOS_COMPROBANTE = ["A", "B", "C"];

// El receptor que corresponde a la repartición de un certificado.
async function receptorDe(reparticion, transaction) {
  if (!reparticion) return null;
  return ReceptorFactura.findOne({ where: { reparticion, activo: true }, transaction });
}



// ── GET /api/facturacion/novedades ─────────────────────────────────
// "Llegó el certificado N° 2 de Jardín 12, ¿lo facturás?"
//
// Sale del aviso de certificaciones. Es una lista corta y con nombre propio:
// la pantalla la muestra al entrar, y de ahí se va derecho a facturar.
router.get("/novedades", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const novedades = await NovedadCertificado.findAll({
      where: { visto_at: null },
      order: [["requiere_atencion", "DESC"], ["createdAt", "DESC"]],
      limit: 50,
    });

    // Una novedad de un certificado que mientras tanto se facturó ya no es
    // novedad: se muestra el estado real, no el del momento del aviso.
    const ids = novedades.map((n) => n.certificado_id).filter(Boolean);
    const facturas = ids.length
      ? await Factura.findAll({ where: { certificado_id: ids, estado: { [Op.ne]: "anulada" } } })
      : [];
    const facturados = new Set(facturas.map((f) => f.certificado_id));

    res.json({
      novedades: novedades.map((n) => ({
        ...n.toJSON(),
        ya_facturado: facturados.has(n.certificado_id),
      })),
      sin_ver: novedades.length,
      requieren_atencion: novedades.filter((n) => n.requiere_atencion).length,
    });
  } catch (e) {
    console.error("Error obteniendo las novedades:", e);
    res.status(500).json({ error: "Error al obtener las novedades" });
  }
});

// ── POST /api/facturacion/novedades/:id/visto ──────────────────────
// Se marca como vista, no se borra: si alguien la cierra sin querer, el
// certificado sigue en la lista de pendientes de siempre.
router.post("/novedades/:id/visto", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const n = await NovedadCertificado.findByPk(req.params.id);
    if (!n) return res.status(404).json({ error: "La novedad no existe" });
    await n.update({ visto_at: new Date(), visto_por_id: req.user?.id || null });
    res.json({ ok: true });
  } catch (e) {
    console.error("Error marcando la novedad:", e);
    res.status(500).json({ error: "Error al marcar la novedad" });
  }
});

router.post("/novedades/visto-todo", authMiddleware, adminUOperador, async (req, res) => {
  try {
    // Las que requieren atención NO se limpian en masa: son las de una factura
    // ya emitida que quedó mal, y merecen que alguien las lea de a una.
    const [n] = await NovedadCertificado.update(
      { visto_at: new Date(), visto_por_id: req.user?.id || null },
      { where: { visto_at: null, requiere_atencion: false } }
    );
    res.json({ ok: true, marcadas: n });
  } catch (e) {
    console.error("Error marcando las novedades:", e);
    res.status(500).json({ error: "Error al marcar las novedades" });
  }
});

// ── GET /api/facturacion/arca/estado ──────────────────────────────
// Qué falta para poder emitir en ARCA. La pantalla lo usa para mostrar el
// botón de emitir o, si no se puede, decir exactamente qué trámite queda.
router.get("/arca/estado", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    if (req.query.probar === "1") {
      return res.json(await arca.probarConexion());
    }
    res.json({ ok: null, ...arcaEstado() });
  } catch (e) {
    console.error("Error consultando el estado de ARCA:", e);
    res.status(500).json({ error: "Error al consultar el estado de ARCA" });
  }
});

// ── POST /api/facturacion/facturas/:certificadoId/emitir-arca ────────
// Emite de verdad contra ARCA y guarda el CAE.
//
// El importe sale de la propuesta del sistema, NO del body: si el operador
// pudiera mandar cualquier número, el cálculo verificado no serviría de nada.
//
// El NÚMERO tampoco se elige acá: lo dicta ARCA. Se consulta el último
// autorizado justo antes de emitir, porque si alguien emitió desde el portal
// web mientras tanto, un número guardado ya estaría mal.
router.post("/facturas/:certificadoId/emitir-arca", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const cert = await Certificado.findByPk(req.params.certificadoId, {
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
    });
    if (!cert) return res.status(404).json({ error: "El certificado no existe" });

    // Emitir dos veces la misma factura se arregla con una nota de crédito y
    // una explicación al contador. Se corta antes.
    const yaTiene = await Factura.findOne({
      where: { certificado_id: cert.id, estado: { [Op.ne]: "anulada" } },
    });
    if (yaTiene) {
      return res.status(409).json({
        error:
          `El certificado N° ${cert.numero} ya tiene la factura ` +
          `${yaTiene.numeroCompleto() || "(borrador)"}. Anulala antes de emitir otra.`,
      });
    }

    const receptor = await receptorDe(cert.reparticion);
    const propuesta = propuestaDeFactura(cert, { obra: cert.obra, receptor });
    if (!propuesta.listaParaEmitir) {
      return res.status(400).json({
        error: "Todavía no se puede emitir esta factura.",
        faltantes: propuesta.faltantes,
      });
    }

    const fecha = esFecha(req.body?.fecha_emision) ? req.body.fecha_emision : hoyArgentina();
    if (!esFechaNoFutura(fecha)) {
      return res.status(400).json({ error: "La fecha de emisión no puede ser posterior a hoy." });
    }

    // El cierre de período se verifica ANTES de llamar a ARCA: emitir una
    // factura fiscal y después no poder guardarla sería el peor de los mundos.
    try {
      await verificarPeriodo(fecha, null, "la factura se emite en ese mes");
    } catch (e) {
      if (responderSiPeriodoCerrado(res, e)) return;
      throw e;
    }

    const r = await arca.emitir({
      tipo: propuesta.tipo || "B",
      cuitReceptor: normalizarCuit(propuesta.cuit_receptor),
      importe: propuesta.importe,
      fecha,
      periodoDesde: cert.periodo_desde || fecha,
      periodoHasta: cert.periodo_hasta || fecha,
      vencimientoPago: req.body?.vencimiento_pago || fecha,
    });

    // Recién con el CAE en la mano se guarda: una factura sin CAE es un
    // borrador, y guardarla como emitida antes de tenerlo mentiría.
    const creada = await Factura.create({
      certificado_id: cert.id,
      tipo: r.tipo,
      punto_venta: r.punto_venta,
      numero: String(r.numero),
      fecha_emision: fecha,
      cuit_receptor: receptor.cuit,
      razon_social_receptor: receptor.razon_social,
      concepto: req.body?.concepto || propuesta.concepto,
      importe: r.importe,
      estado: "emitida",
      via: "arca",
      cae: r.cae,
      cae_vencimiento: r.cae_vencimiento,
      emitida_por_id: req.user?.id ?? null,
    });

    // La novedad de este certificado ya no es novedad.
    await NovedadCertificado.update(
      { visto_at: new Date(), visto_por_id: req.user?.id || null },
      { where: { certificado_id: cert.id, visto_at: null, requiere_atencion: false } }
    );

    registrarInfo("Factura emitida por ARCA", {
      certificado: cert.numero, obra: cert.obra?.nombre,
      comprobante: r.numero_completo, cae: r.cae, ambiente: r.ambiente,
    });

    res.status(201).json({
      factura: { ...creada.toJSON(), numero_completo: creada.numeroCompleto() },
      arca: r,
      advertencia: r.valida_fiscalmente
        ? null
        : "Se emitió en HOMOLOGACIÓN: esta factura no tiene validez fiscal.",
    });
  } catch (e) {
    if (e instanceof ArcaError) {
      registrarAviso("ARCA rechazó o falló una emisión", {
        certificado: req.params.certificadoId, mensaje: e.message, detalle: e.detalle,
      });
      return res.status(e.status || 502).json({ error: e.message, detalle: e.detalle });
    }
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error emitiendo por ARCA:", e);
    res.status(500).json({ error: "Error al emitir la factura" });
  }
});

// ── POST /api/facturacion/aviso-certificado ─────────────────────────────
// Lo llama el sistema de certificaciones cuando emite, edita, anula o
// reactiva un certificado. No lo llama una persona: no hay JWT ni sesión, va
// con el mismo token compartido que la API entre sistemas.
//
// El aviso NO trae los importes: trae "hay novedades en la obra N". Los
// números se buscan por la API pública de certificaciones, que es una fuente
// que este sistema ya controla. Si el aviso los trajera, cualquiera con el
// token podría inventar un certificado —y una factura— desde afuera.
//
// Que un aviso se pierda no rompe nada: sincroniza la OBRA entera, así que el
// próximo aviso, o el botón "Importar" de siempre, traen todo igual.
router.post("/aviso-certificado", async (req, res) => {
  // El token que este sistema espera es el mismo que usa para salir: es un
  // canal entre los dos, no dos canales distintos.
  const esperado = process.env.CERTIF_API_TOKEN;
  if (!esperado) {
    return res.status(503).json({
      error:
        "Este servidor no tiene configurada la conexión con el sistema de certificaciones " +
        "(falta CERTIF_API_TOKEN). El aviso no se puede verificar.",
    });
  }
  if (!mismaClave(req.get("X-API-Token"), esperado)) {
    registrarAviso("Aviso de certificado con token inválido", {
      ip: req.ip, obra: req.body?.origen_obra_id,
    });
    return res.status(401).json({ error: "Token inválido" });
  }

  const origenObraId = Number(req.body?.origen_obra_id);
  if (!(origenObraId > 0)) {
    return res.status(400).json({ error: "Falta origen_obra_id." });
  }

  try {
    const r = await sincronizarObra(origenObraId);
    registrarInfo(`Aviso de certificado: ${req.body?.evento || "sin evento"}`, {
      obra_origen: origenObraId,
      resultado: r.ok ? `${r.importados} nuevos, ${r.actualizados} actualizados, ${r.anulados} anulados` : r.motivo,
      avisos: r.avisos,
    });
    // 200 aunque no haya mapeo: el aviso llegó bien, lo que falta es
    // configuración de este lado. Un 4xx haría que el otro sistema lo
    // reporte como error suyo.
    res.json(r);
  } catch (e) {
    if (responderSiApiCertificaciones(res, e)) return;
    console.error("Error procesando el aviso de certificado:", e);
    res.status(500).json({ error: "Error al sincronizar los certificados" });
  }
});

// ── POST /api/facturacion/sincronizar ────────────────────────────────────
// Lo mismo pero a mano, desde la pantalla: trae los certificados de todas las
// obras mapeadas por la API. Es la red de seguridad para cuando un aviso se
// perdió porque este servidor estaba caído.
router.post("/sincronizar", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const mapeos = await MapeoObra.findAll({ where: { origen: "certificaciones", activo: true } });
    if (!mapeos.length) {
      return res.status(409).json({
        error:
          "Ninguna obra está mapeada contra el sistema de certificaciones. " +
          "Configurá el mapeo en la pantalla de Obra en curso.",
      });
    }

    const total = { importados: 0, actualizados: 0, anulados: 0 };
    const avisos = [];
    for (const m of mapeos) {
      try {
        const r = await sincronizarObra(m.origen_obra_id);
        if (r.ok) {
          total.importados += r.importados;
          total.actualizados += r.actualizados;
          total.anulados += r.anulados;
        } else {
          avisos.push(r.mensaje);
        }
        avisos.push(...r.avisos);
      } catch (e) {
        // Una obra que falla no tumba la sincronización entera.
        avisos.push(`Obra ${m.origen_obra_nombre || m.origen_obra_id}: ${e.message}`);
      }
    }

    res.json({ ...total, obras: mapeos.length, avisos });
  } catch (e) {
    if (responderSiApiCertificaciones(res, e)) return;
    console.error("Error sincronizando:", e);
    res.status(500).json({ error: "Error al sincronizar" });
  }
});

// ── GET /api/facturacion/estado ──────────────────────────────────────────
// Un solo llamado que contesta "¿puedo facturar?" y, si no, qué falta.
router.get("/estado", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const espejo = await estadoDelEspejo();
    const receptores = await ReceptorFactura.findAll({ where: { activo: true } });
    const cargados = new Set(receptores.map((r) => r.reparticion));

    const faltantes = [];
    if (!espejo.configurado) {
      faltantes.push("Falta configurar la conexión al sistema de certificaciones (variables CERTIFICACION_DB_*).");
    }
    if (!espejo.obrasMapeadas) {
      faltantes.push("Ninguna obra está mapeada contra el sistema de certificaciones.");
    }
    if (!espejo.certificados) {
      faltantes.push("Todavía no se importó ningún certificado.");
    }
    for (const r of REPARTICIONES) {
      if (!cargados.has(r)) {
        faltantes.push(`Falta cargar el CUIT y la razón social de ${NOMBRE_REPARTICION[r]}, como figuran en ARCA.`);
      }
    }

    res.json({
      ...espejo,
      receptores,
      reglas: REGLAS,
      reparticiones: REPARTICIONES.map((r) => ({ id: r, nombre: NOMBRE_REPARTICION[r] })),
      puedeFacturar: faltantes.length === 0,
      faltantes,
    });
  } catch (e) {
    console.error("Error obteniendo el estado de facturación:", e);
    res.status(500).json({ error: "Error al obtener el estado" });
  }
});

// ── GET /api/facturacion/conexion ────────────────────────────────────────
router.get("/conexion", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    if (!estaConfigurado()) {
      return res.json({ ok: false, mensaje: "La conexión al sistema de certificaciones no está configurada en el servidor." });
    }
    res.json(await probarConexion());
  } catch (e) {
    res.status(500).json({ ok: false, error: "No se pudo probar la conexión" });
  }
});

// ── POST /api/facturacion/importar ───────────────────────────────────────
// Trae los certificados del otro sistema. Se puede correr las veces que haga
// falta: actualiza, no duplica, y NO pisa el estado de cobro ni la fecha,
// que los carga la contadora cuando la plata entra.
router.post("/importar", authMiddleware, adminUOperador, async (req, res) => {
  try {
    if (!estaConfigurado()) {
      return res.status(409).json({ error: "La conexión al sistema de certificaciones no está configurada." });
    }
    res.json(await importarTodo());
  } catch (e) {
    console.error("Error importando certificados:", e);
    res.status(500).json({ error: "Error al importar los certificados" });
  }
});

// ── Receptores ───────────────────────────────────────────────────────────
router.get("/receptores", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    res.json(await ReceptorFactura.findAll({ order: [["reparticion", "ASC"]] }));
  } catch (e) {
    res.status(500).json({ error: "Error al obtener los receptores" });
  }
});

// Un receptor por repartición: se crea o se pisa el que había.
router.post("/receptores", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const b = req.body;
    const cuit = normalizarCuit(b.cuit);
    if (!validar(res, [
      [enLista(b.reparticion, REPARTICIONES), "Repartición inválida."],
      [cuitValido(cuit), "El CUIT tiene que tener 11 dígitos."],
      [String(b.razon_social || "").trim().length > 2, "Falta la razón social, tal como figura en ARCA."],
      [!b.tipo_comprobante || enLista(b.tipo_comprobante, TIPOS_COMPROBANTE), "Tipo de comprobante inválido."],
    ])) return;

    const datos = {
      reparticion: b.reparticion,
      cuit,
      razon_social: String(b.razon_social).trim(),
      domicilio: b.domicilio || null,
      condicion_iva: b.condicion_iva || null,
      tipo_comprobante: b.tipo_comprobante || "B",
      activo: true,
      observacion: b.observacion || null,
      creado_por_id: req.user?.id ?? null,
    };

    const existente = await ReceptorFactura.findOne({ where: { reparticion: b.reparticion } });
    const guardado = existente ? await existente.update(datos) : await ReceptorFactura.create(datos);
    res.status(existente ? 200 : 201).json(guardado);
  } catch (e) {
    console.error("Error guardando el receptor:", e);
    res.status(500).json({ error: "Error al guardar el receptor" });
  }
});

// ── GET /api/facturacion/pendientes ──────────────────────────────────────
// Los certificados que todavía no se facturaron, con la propuesta de cada uno.
router.get("/pendientes", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { obra_id } = req.query;
    // La devolución del fondo de reparo no se factura: es plata de un
    // certificado que ya se facturó y que el comitente había retenido.
    const where = { tipo: "certificado" };
    if (obra_id) where.obra_id = Number(obra_id);

    const certificados = await Certificado.findAll({
      where,
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
      order: [["fecha_presentacion", "DESC"]],
    });

    // Un certificado con factura anulada vuelve a estar pendiente: por eso se
    // miran solo las que están vivas.
    const facturas = await Factura.findAll({ where: { estado: { [Op.ne]: "anulada" } } });
    const facturados = new Set(facturas.map((f) => f.certificado_id));

    const receptores = await ReceptorFactura.findAll({ where: { activo: true } });
    const porReparticion = new Map(receptores.map((r) => [r.reparticion, r]));

    const filas = [];
    for (const c of certificados) {
      if (facturados.has(c.id)) continue;
      const receptor = porReparticion.get(c.reparticion) || null;
      filas.push({
        certificado: c,
        obra: c.obra?.nombre || null,
        reparticion_nombre: etiqueta(c.reparticion),
        propuesta: propuestaDeFactura(c, { obra: c.obra, receptor }),
      });
    }

    res.json({
      pendientes: filas,
      listos: filas.filter((f) => f.propuesta.listaParaEmitir).length,
      total_a_facturar: filas
        .filter((f) => f.propuesta.listaParaEmitir)
        .reduce((s, f) => s + Number(f.propuesta.importe || 0), 0),
    });
  } catch (e) {
    console.error("Error obteniendo los certificados pendientes:", e);
    res.status(500).json({ error: "Error al obtener los certificados a facturar" });
  }
});

// ── GET /api/facturacion/propuesta/:certificadoId ────────────────────────
router.get("/propuesta/:certificadoId", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const c = await Certificado.findByPk(req.params.certificadoId, {
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
    });
    if (!c) return res.status(404).json({ error: "El certificado no existe" });
    const receptor = await receptorDe(c.reparticion);
    res.json({
      certificado: c,
      reparticion_nombre: etiqueta(c.reparticion),
      propuesta: propuestaDeFactura(c, { obra: c.obra, receptor }),
    });
  } catch (e) {
    console.error("Error armando la propuesta:", e);
    res.status(500).json({ error: "Error al armar la propuesta de factura" });
  }
});

// ── GET /api/facturacion/facturas ────────────────────────────────────────
router.get("/facturas", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { estado, obra_id } = req.query;
    const where = {};
    if (estado) where.estado = estado;

    const facturas = await Factura.findAll({
      where,
      include: [
        {
          model: Certificado, as: "certificado",
          include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
        },
        { model: Usuario, as: "emitidaPor", required: false, attributes: ["id", "nombre"] },
      ],
      order: [["fecha_emision", "DESC"], ["id", "DESC"]],
    });

    const filtradas = obra_id
      ? facturas.filter((f) => Number(f.certificado?.obra_id) === Number(obra_id))
      : facturas;

    res.json({
      facturas: filtradas.map((f) => ({ ...f.toJSON(), numero_completo: f.numeroCompleto() })),
      total_emitido: filtradas
        .filter((f) => f.estado === "emitida")
        .reduce((s, f) => s + Number(f.importe), 0),
    });
  } catch (e) {
    console.error("Error obteniendo las facturas:", e);
    res.status(500).json({ error: "Error al obtener las facturas" });
  }
});

// ── POST /api/facturacion/facturas ───────────────────────────────────────
// Registra una factura ya emitida en el portal de ARCA.
//
// El importe se toma de la propuesta del sistema, NO del body: si el operador
// pudiera mandar cualquier número, el cálculo verificado no serviría de nada.
// Se permite pisarlo solo diciéndolo explícitamente, y queda anotado.
router.post("/facturas", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const b = req.body;
    const cert = await Certificado.findByPk(b.certificado_id, {
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
    });
    if (!cert) return res.status(404).json({ error: "El certificado no existe" });

    const yaTiene = await Factura.findOne({
      where: { certificado_id: cert.id, estado: { [Op.ne]: "anulada" } },
    });
    if (yaTiene) {
      return res.status(409).json({
        error: `El certificado N° ${cert.numero ?? cert.id} ya tiene la factura ` +
               `${yaTiene.numeroCompleto() || "(sin número)"}. Anulala antes de cargar otra.`,
      });
    }

    const receptor = await receptorDe(cert.reparticion);
    const propuesta = propuestaDeFactura(cert, { obra: cert.obra, receptor });

    const importeManual = b.importe !== undefined && b.importe !== null && b.importe !== "";
    const pisaImporte = importeManual && String(b.forzar_importe) === "true";

    if (!validar(res, [
      [!!receptor, `Falta cargar el CUIT y la razón social de ${etiqueta(cert.reparticion)} antes de facturar.`],
      [propuesta.listaParaEmitir || pisaImporte,
       (propuesta.faltantes[0] || "No se puede calcular el importe") +
       ' Si igual querés registrarla, mandá el importe y confirmá que lo cargás a mano.'],
      [esFecha(b.fecha_emision), "Fecha de emisión inválida."],
      [!esFecha(b.fecha_emision) || esFechaNoFutura(b.fecha_emision), "La fecha de emisión no puede ser posterior a hoy."],
      [Number(b.punto_venta) > 0, "Falta el punto de venta."],
      [String(b.numero || "").trim().length > 0, "Falta el número de factura."],
      [!b.importe || esMonto(b.importe), "El importe debe ser un número mayor a 0."],
      [!b.tipo || enLista(b.tipo, TIPOS_COMPROBANTE), "Tipo de comprobante inválido."],
    ])) return;

    // Sin CAE es un borrador. Con CAE, la factura está emitida de verdad.
    const cae = String(b.cae || "").trim() || null;

    const creada = await sequelize.transaction(async (t) => {
      await verificarPeriodo(b.fecha_emision, t, "la factura se emite en ese mes");
      return Factura.create({
        certificado_id: cert.id,
        tipo: b.tipo || receptor.tipo_comprobante || "B",
        punto_venta: Number(b.punto_venta),
        numero: String(b.numero).trim(),
        fecha_emision: b.fecha_emision,
        // Copiados, no referenciados: si mañana cambia el receptor, la factura
        // vieja tiene que seguir diciendo a quién se le hizo.
        cuit_receptor: receptor.cuit,
        razon_social_receptor: receptor.razon_social,
        concepto: b.concepto || propuesta.concepto,
        importe: pisaImporte ? Number(b.importe) : propuesta.importe,
        estado: cae ? "emitida" : "pendiente",
        via: "manual",
        cae,
        cae_vencimiento: b.cae_vencimiento || null,
        emitida_por_id: req.user?.id ?? null,
      }, { transaction: t });
    });

    const completa = await Factura.findByPk(creada.id, {
      include: [{ model: Certificado, as: "certificado", include: [{ model: Obra, as: "obra" }] }],
    });
    res.status(201).json({
      ...completa.toJSON(),
      numero_completo: completa.numeroCompleto(),
      aviso: pisaImporte
        ? `El importe se cargó a mano ($${Number(b.importe).toLocaleString("es-AR")}), no lo calculó el sistema.`
        : (!cae ? "Queda como borrador hasta que se cargue el CAE." : undefined),
    });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error registrando la factura:", e);
    res.status(500).json({ error: "Error al registrar la factura" });
  }
});

// ── PUT /api/facturacion/facturas/:id ────────────────────────────────────
// Completar el CAE de un borrador, o corregir datos del comprobante.
router.put("/facturas/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const f = await Factura.findByPk(req.params.id);
    if (!f) return res.status(404).json({ error: "La factura no existe" });
    if (f.estado === "anulada") return res.status(409).json({ error: "Una factura anulada no se edita." });

    const d = soloCampos(req.body, ["punto_venta", "numero", "fecha_emision", "cae", "cae_vencimiento", "concepto"]);
    if (!validar(res, [
      [d.fecha_emision === undefined || esFecha(d.fecha_emision), "Fecha de emisión inválida."],
      [d.fecha_emision === undefined || esFechaNoFutura(d.fecha_emision), "La fecha de emisión no puede ser posterior a hoy."],
    ])) return;

    // Cargar el CAE es lo que la convierte en factura de verdad.
    if (d.cae !== undefined) {
      const cae = String(d.cae || "").trim();
      d.cae = cae || null;
      d.estado = cae ? "emitida" : "pendiente";
    }

    await sequelize.transaction(async (t) => {
      await verificarPeriodo([f.fecha_emision, d.fecha_emision], t, "la factura está en ese mes");
      await f.update(d, { transaction: t });
    });

    res.json({ ...f.toJSON(), numero_completo: f.numeroCompleto() });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error actualizando la factura:", e);
    res.status(500).json({ error: "Error al actualizar la factura" });
  }
});

// ── POST /api/facturacion/facturas/:id/anular ────────────────────────────
// No la borra: una factura emitida existe aunque se anule, y el certificado
// vuelve a quedar pendiente de facturar.
router.post("/facturas/:id/anular", authMiddleware, soloAdmin, async (req, res) => {
  try {
    const motivo = String(req.body.motivo || "").trim();
    const f = await Factura.findByPk(req.params.id);
    if (!f) return res.status(404).json({ error: "La factura no existe" });
    if (f.estado === "anulada") return res.status(409).json({ error: "Ya está anulada." });
    if (!validar(res, [[motivo.length >= 5, "Escribí por qué se anula (queda registrado)."]])) return;

    await f.update({
      estado: "anulada",
      motivo_anulacion: `${req.user?.nombre || "Un administrador"}: ${motivo}`,
    });
    res.json({
      mensaje: "Factura anulada. El certificado vuelve a quedar pendiente de facturar.",
      factura: f,
    });
  } catch (e) {
    console.error("Error anulando la factura:", e);
    res.status(500).json({ error: "Error al anular la factura" });
  }
});

export default router;
