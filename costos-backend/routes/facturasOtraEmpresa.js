// Facturas a nombre de la empresa por un gasto de otra empresa: solo cuenta el
// IVA (models/FacturaOtraEmpresa.js).
//
//   GET    /api/facturas-otra-empresa?mes=AAAA-MM
//   POST   /api/facturas-otra-empresa
//   PUT    /api/facturas-otra-empresa/:id
//   DELETE /api/facturas-otra-empresa/:id

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import FacturaOtraEmpresa from "../models/FacturaOtraEmpresa.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import ComprobanteArca from "../models/ComprobanteArca.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { esFecha, esFechaNoFutura, esMonto, esCuit, normalizarCuit, enLista, validar } from "../utils/validacion.js";
import { desglosar, ALICUOTAS_IVA } from "../utils/iva.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";

const router = express.Router();
const CLASES = ["factura", "nota_debito", "nota_credito"];
// Solo las que discriminan IVA: una B o una C no le dan crédito fiscal a nadie.
const TIPOS = ["A", "M"];
const ES_MES = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || ""));

const vacio = (v) => v === undefined || v === null || String(v).trim() === "";

// Lo que se guarda, a partir de lo que manda la pantalla. El IVA se desglosa
// del total, sacando antes lo no gravado (ICL e IDC del combustible).
function datosDe(b) {
  const monto = Math.round(Number(b.monto_total) * 100) / 100;
  const noGravado = vacio(b.no_gravado) ? 0 : Math.round(Number(b.no_gravado) * 100) / 100;
  const d = desglosar(monto, b.tipo_comprobante, b.alicuota_iva, noGravado);
  return {
    cuenta_id: Number(b.cuenta_id),
    fecha: b.fecha,
    proveedor: vacio(b.proveedor) ? null : String(b.proveedor).trim(),
    cuit: vacio(b.cuit) ? null : normalizarCuit(b.cuit),
    clase: enLista(b.clase, CLASES) ? b.clase : "factura",
    tipo_comprobante: b.tipo_comprobante,
    nro_comprobante: vacio(b.nro_comprobante) ? null : String(b.nro_comprobante).trim(),
    alicuota_iva: d.alicuota_iva,
    monto_total: monto,
    no_gravado: d.no_gravado,
    neto_gravado: d.neto_gravado,
    iva: d.iva,
    iva_origen: "estimado",
    descripcion: vacio(b.descripcion) ? null : String(b.descripcion).trim().slice(0, 300),
  };
}

function reglas(b) {
  return [
    [!vacio(b.cuenta_id), "Elegí de qué empresa es el gasto."],
    [esFecha(b.fecha), "Fecha inválida"],
    [!esFecha(b.fecha) || esFechaNoFutura(b.fecha), "La fecha no puede ser posterior a hoy."],
    [!vacio(b.proveedor) || !vacio(b.cuit), "Falta el proveedor (o su CUIT)."],
    [vacio(b.cuit) || esCuit(b.cuit), "El CUIT no es válido (revisá el dígito verificador)."],
    [enLista(b.tipo_comprobante, TIPOS), "Tiene que ser una factura A o M: las otras no tienen IVA para computar."],
    [vacio(b.alicuota_iva) || ALICUOTAS_IVA.includes(Number(b.alicuota_iva)), "Alícuota de IVA inválida (21, 10,5 o 27)"],
    [esMonto(b.monto_total), "El importe tiene que ser mayor a 0."],
    [vacio(b.no_gravado) || (!isNaN(Number(b.no_gravado)) && Number(b.no_gravado) >= 0 && Number(b.no_gravado) <= Number(b.monto_total)),
      "Lo no gravado va de 0 al importe de la factura."],
    [vacio(b.clase) || enLista(b.clase, CLASES), "Clase de comprobante inválida."],
  ];
}

// La misma factura no se carga dos veces: mismo número del mismo proveedor.
async function duplicada(d, excluirId, transaction) {
  if (!d.nro_comprobante) return null;
  return FacturaOtraEmpresa.findOne({
    where: {
      nro_comprobante: d.nro_comprobante, clase: d.clase,
      ...(d.cuit ? { cuit: d.cuit } : { proveedor: d.proveedor }),
      ...(excluirId ? { id: { [Op.ne]: excluirId } } : {}),
    },
    transaction,
  });
}

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const where = {};
    if (ES_MES(req.query.mes)) {
      const [a, m] = req.query.mes.split("-").map(Number);
      where.fecha = { [Op.between]: [`${req.query.mes}-01`, `${req.query.mes}-${String(new Date(a, m, 0).getDate()).padStart(2, "0")}`] };
    }
    if (req.query.cuenta_id) where.cuenta_id = Number(req.query.cuenta_id);
    const filas = await FacturaOtraEmpresa.findAll({ where, order: [["fecha", "DESC"], ["id", "DESC"]] });
    const cuentas = new Map((await CuentaRelacionada.findAll({ paranoid: false })).map((c) => [c.id, c.nombre]));
    const signo = (f) => (f.clase === "nota_credito" ? -1 : 1);
    res.json({
      facturas: filas.map((f) => ({ ...f.toJSON(), empresa: cuentas.get(f.cuenta_id) || null })),
      total_iva: Math.round(filas.reduce((s, f) => s + signo(f) * Number(f.iva), 0) * 100) / 100,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al traer las facturas" });
  }
});

router.post("/", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const b = req.body;
    if (!validar(res, reglas(b))) return;
    if (!(await CuentaRelacionada.findByPk(Number(b.cuenta_id)))) return res.status(404).json({ message: "La empresa no existe." });
    const d = datosDe(b);
    const creada = await sequelize.transaction(async (t) => {
      await verificarPeriodo(d.fecha, t);
      if (String(b.permitir_duplicado) !== "true" && (await duplicada(d, null, t))) {
        throw Object.assign(new Error(`La factura N° ${d.nro_comprobante} de ${d.proveedor || d.cuit} ya está cargada.`), { status: 409 });
      }
      return FacturaOtraEmpresa.create({ ...d, creado_por_id: req.user?.id ?? null }, { transaction: t });
    });
    res.status(201).json(creada);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (err.status === 409) return res.status(409).json({ message: err.message, codigo: "GASTO_DUPLICADO" });
    console.error(err);
    res.status(500).json({ message: "Error al guardar la factura" });
  }
});

router.put("/:id", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const f = await FacturaOtraEmpresa.findByPk(req.params.id);
    if (!f) return res.status(404).json({ message: "La factura no existe." });
    const b = { ...f.toJSON(), ...req.body };
    if (!validar(res, reglas(b))) return;
    const d = datosDe(b);
    // Si ya está cruzada contra ARCA, el IVA es el de ARCA: no se pisa con el
    // estimado mientras no cambie el importe, el tipo o lo no gravado.
    const cambioIva = Number(d.monto_total) !== Number(f.monto_total) || d.tipo_comprobante !== f.tipo_comprobante ||
      Number(d.alicuota_iva) !== Number(f.alicuota_iva) || Number(d.no_gravado) !== Number(f.no_gravado);
    if (f.iva_origen === "arca" && !cambioIva) {
      for (const k of ["alicuota_iva", "neto_gravado", "iva", "iva_origen"]) delete d[k];
    }
    await sequelize.transaction(async (t) => {
      await verificarPeriodo([f.fecha, d.fecha], t);
      if (String(req.body.permitir_duplicado) !== "true" && (await duplicada(d, f.id, t))) {
        throw Object.assign(new Error(`La factura N° ${d.nro_comprobante} ya está cargada.`), { status: 409 });
      }
      await f.update(d, { transaction: t });
    });
    res.json(f);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (err.status === 409) return res.status(409).json({ message: err.message, codigo: "GASTO_DUPLICADO" });
    console.error(err);
    res.status(500).json({ message: "Error al guardar la factura" });
  }
});

router.delete("/:id", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const f = await FacturaOtraEmpresa.findByPk(req.params.id);
    if (!f) return res.status(404).json({ message: "La factura no existe." });
    await sequelize.transaction(async (t) => {
      await verificarPeriodo(f.fecha, t, "no se puede borrar una factura de un mes cerrado");
      // Si estaba cruzada contra ARCA, el comprobante vuelve a quedar sin cruzar.
      await ComprobanteArca.update(
        { estado: "sin_cruzar", factura_otra_empresa_id: null },
        { where: { factura_otra_empresa_id: f.id }, transaction: t }
      );
      await f.destroy({ transaction: t });
    });
    res.json({ message: "Factura borrada" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al borrar la factura" });
  }
});

export default router;
