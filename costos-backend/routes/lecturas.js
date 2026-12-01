// Lectura de facturas con IA. Ver utils/lecturaFactura.js.
//
//   POST /api/lecturas/archivo                  un archivo recién elegido, antes de guardar el gasto
//   POST /api/lecturas/comprobante/:id          un comprobante ya guardado (los gastos de antes)
//   GET  /api/lecturas/gasto?gasto_id=|gasto_admin_id=
//                                               el detalle de las facturas del gasto y la comparación
//   GET  /api/lecturas/consumo?periodo=AAAA-MM  cuántas se leyeron y cuánto costó (estimado)

import express from "express";
import { Op } from "sequelize";
import upload from "../middlewares/upload.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import Comprobante from "../models/Comprobante.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import FacturaGasto from "../models/FacturaGasto.js";
import LecturaComprobante from "../models/LecturaComprobante.js";
import { leerArchivo, resumenDeLectura, comparar, mismoNumero, huella, LecturaError, MODELO_FACTURAS } from "../utils/lecturaFactura.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);

function responder(res, e, texto) {
  if (e instanceof LecturaError) return res.status(e.status).json({ message: e.message });
  console.error(texto, e);
  res.status(500).json({ message: texto });
}

const vista = (lectura, nueva) => ({
  id: lectura.id, datos: lectura.datos, resumen: resumenDeLectura(lectura.datos),
  modelo: lectura.modelo, costo_usd: Number(lectura.costo_usd) || 0, leida: lectura.createdAt, nueva,
});

router.post("/archivo", authMiddleware, adminUOperador, upload.single("archivo"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: "Falta el archivo." });
    const { lectura, nueva } = await leerArchivo({ buffer: req.file.buffer, mimetype: req.file.mimetype, usuarioId: req.user?.id });
    res.json(vista(lectura, nueva));
  } catch (e) {
    responder(res, e, "Error al leer la factura");
  }
});

// Un comprobante que ya estaba guardado: se baja de Cloudinary y se lee.
router.post("/comprobante/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const c = await Comprobante.findByPk(req.params.id);
    if (!c) return res.status(404).json({ message: "El comprobante no existe" });
    let lectura = c.sha256 ? await LecturaComprobante.findOne({ where: { sha256: c.sha256 } }) : null;
    if (lectura) return res.json(vista(lectura, false));

    const r = await fetch(c.url);
    if (!r.ok) return res.status(502).json({ message: "No se pudo bajar el archivo del comprobante." });
    const buffer = Buffer.from(await r.arrayBuffer());
    const ext = String(c.nombre || c.url).split(".").pop().toLowerCase();
    const porExtension = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" }[ext];
    const mimetype = porExtension || r.headers.get("content-type") || "application/octet-stream";

    if (!c.sha256) await c.update({ sha256: huella(buffer) });
    const leida = await leerArchivo({ buffer, mimetype, usuarioId: req.user?.id });
    res.json(vista(leida.lectura, leida.nueva));
  } catch (e) {
    responder(res, e, "Error al leer el comprobante");
  }
});

// Lo cargado con que se compara cada factura leída: la factura del gasto con
// ese número, la única que tenga, o los datos del gasto si no tiene facturas.
function cargadoPara(datos, gasto, facturas, esAdmin) {
  const numero = resumenDeLectura(datos).numero;
  // Un gasto en dólares se compara en dólares: lo cargado está en pesos al
  // cambio del gasto, y la factura dice dólares (utils/moneda.js).
  const tc = gasto.moneda === "USD" && Number(gasto.tipo_cambio) > 0 ? Number(gasto.tipo_cambio) : null;
  const m = (v) => (v == null || !tc ? v : Math.round((Number(v) / tc) * 100) / 100);
  const enUsd = tc ? " (en dólares)" : "";
  const f = facturas.find((x) => mismoNumero(x.nro_comprobante, numero)) || (facturas.length === 1 ? facturas[0] : null);
  if (f) {
    return {
      origen: `la factura ${f.nro_comprobante || ""} cargada en el gasto${enUsd}`.replace("  ", " "),
      cuit: gasto.cuit, tipo_comprobante: f.tipo_comprobante, nro_comprobante: f.nro_comprobante, fecha: f.fecha,
      total: m(f.monto_total), neto_gravado: m(f.neto_gravado), iva: m(f.iva), no_gravado: m(f.no_gravado),
    };
  }
  if (facturas.length) return null;
  return {
    origen: `los datos del gasto${enUsd}`,
    cuit: gasto.cuit, tipo_comprobante: gasto.tipo_comprobante, nro_comprobante: gasto.nro_comprobante, fecha: gasto.fecha,
    // Lo que dice el comprobante: sin lo pagado de más que quedó a favor.
    total: m(Number(esAdmin ? gasto.monto : gasto.monto_total) - Number(gasto.saldo_a_favor || 0)), neto_gravado: m(gasto.neto_gravado), iva: m(gasto.iva), no_gravado: m(gasto.no_gravado),
  };
}

router.get("/gasto", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const esAdmin = !!req.query.gasto_admin_id;
    const id = Number(req.query.gasto_admin_id || req.query.gasto_id);
    const duenio = esAdmin ? { gasto_admin_id: id } : { gasto_id: id };
    const gasto = esAdmin ? await GastoAdministrativo.findByPk(id) : await Gasto.findByPk(id);
    if (!gasto) return res.status(404).json({ message: "El gasto no existe" });

    const comprobantes = await Comprobante.findAll({ where: duenio, order: [["createdAt", "ASC"]] });
    const facturas = await FacturaGasto.findAll({ where: duenio, order: [["orden", "ASC"], ["id", "ASC"]] });
    const hashes = comprobantes.map((c) => c.sha256).filter(Boolean);
    const lecturas = new Map((hashes.length ? await LecturaComprobante.findAll({ where: { sha256: { [Op.in]: hashes } } }) : []).map((l) => [l.sha256, l]));

    res.json({
      gasto: { id: gasto.id, descripcion: gasto.descripcion, proveedor: gasto.proveedor },
      modelo: MODELO_FACTURAS,
      comprobantes: comprobantes.map((c) => {
        const l = c.sha256 ? lecturas.get(c.sha256) : null;
        const cargado = l ? cargadoPara(l.datos, gasto, facturas, esAdmin) : null;
        return {
          id: c.id, nombre: c.nombre, tipo: c.tipo, url: c.url,
          lectura: l ? vista(l, false) : null,
          comparacion: l ? (cargado ? { origen: cargado.origen, ...comparar(l.datos, cargado) } : { sin_factura: true }) : null,
        };
      }),
    });
  } catch (e) {
    responder(res, e, "Error al obtener el detalle de la factura");
  }
});

router.get("/consumo", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const periodo = /^\d{4}-\d{2}$/.test(req.query.periodo || "") ? req.query.periodo : new Date().toISOString().slice(0, 7);
    const [a, m] = periodo.split("-").map(Number);
    const desde = new Date(a, m - 1, 1), hasta = new Date(a, m, 1);
    const delMes = await LecturaComprobante.findAll({ where: { createdAt: { [Op.gte]: desde, [Op.lt]: hasta } }, attributes: ["costo_usd"] });
    res.json({
      periodo, modelo: MODELO_FACTURAS,
      cantidad: delMes.length,
      costo_usd: Math.round(delMes.reduce((s, l) => s + Number(l.costo_usd || 0), 0) * 100) / 100,
    });
  } catch (e) {
    responder(res, e, "Error al obtener el consumo");
  }
});

export default router;
