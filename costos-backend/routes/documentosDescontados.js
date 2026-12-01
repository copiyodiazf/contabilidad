// Documentos descontados: cheques a fecha futura que el banco paga hoy.
// Ver models/DocumentoDescontado.js para el porqué.
//
//   GET    /api/documentos-descontados
//   GET    /api/documentos-descontados/certificados-a-cobrar
//   POST   /api/documentos-descontados
//   DELETE /api/documentos-descontados/:id
//
// No se edita: un descuento mal cargado se borra (y se deshace todo lo que
// generó) y se vuelve a cargar. Editarlo obligaría a rehacer a la vez el
// certificado, la deuda y el gasto de intereses, y un descuento es un hecho
// único del extracto bancario, no algo que se vaya corrigiendo.

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import DocumentoDescontado, { ORIGENES_DOCUMENTO } from "../models/DocumentoDescontado.js";
import Certificado from "../models/Certificado.js";
import Obra from "../models/Obra.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import CuentaBancaria from "../models/CuentaBancaria.js";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import CancelacionImputacion from "../models/CancelacionImputacion.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import RubroFlujo from "../models/RubroFlujo.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, esFechaNoFutura, esMonto, enLista } from "../utils/validacion.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { calcularReparto } from "./gastosAdmin.js";
import { hoyArgentina } from "../utils/fechas.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const pesos = (n) => `$${Number(n || 0).toLocaleString("es-AR")}`;
const fmtFecha = (f) => String(f).slice(0, 10).split("-").reverse().join("/");

// Un error que se le muestra tal cual a la contadora.
class DocumentoError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// El rubro de los intereses, para que el flujo de caja los muestre en su
// propio renglón y no mezclados con las comisiones.
async function rubroIntereses(transaction) {
  const [rubro] = await RubroFlujo.findOrCreate({
    where: { nombre: "INTERESES POR DESCUENTO DE DOCUMENTOS" },
    defaults: {
      nombre: "INTERESES POR DESCUENTO DE DOCUMENTOS",
      categoria: "administrativos_financieros",
      naturaleza: "gasto",
      observacion: "Lo que se queda el banco por adelantar el cobro de un cheque: es gasto financiero.",
      orden: 890,
    },
    transaction,
  });
  return rubro;
}

// ── GET: la lista ────────────────────────────────────────────────────────
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const docs = await DocumentoDescontado.findAll({ order: [["fecha", "DESC"], ["id", "DESC"]] });
    const hoy = hoyArgentina();

    // Los nombres de lo que cada uno referencia, en una consulta por tipo.
    const ids = (campo) => [...new Set(docs.map((d) => d[campo]).filter(Boolean))];
    const porId = async (Modelo, lista, extra = {}) =>
      new Map((lista.length ? await Modelo.findAll({ where: { id: { [Op.in]: lista } }, ...extra }) : []).map((x) => [x.id, x]));
    const certificados = await porId(Certificado, ids("certificado_id"), { include: [{ model: Obra, as: "obra", attributes: ["nombre"] }], paranoid: false });
    const cuentas = await porId(CuentaRelacionada, ids("cuenta_relacionada_id"), { paranoid: false });
    const bancos = await porId(CuentaBancaria, ids("cuenta_bancaria_id"));

    const lista = docs.map((d) => {
      const j = d.toJSON();
      const cert = certificados.get(d.certificado_id);
      return {
        ...j,
        intereses: r2(Number(d.importe) - Number(d.importe_acreditado)),
        // Hasta el vencimiento el banco puede devolverlo si el cheque rebota.
        vencido: String(d.fecha_vencimiento) < hoy,
        cuenta_bancaria: bancos.get(d.cuenta_bancaria_id)?.nombre || null,
        certificado: cert ? { id: cert.id, numero: cert.numero, obra: cert.obra?.nombre || null } : null,
        empresa: cuentas.get(d.cuenta_relacionada_id)?.nombre || null,
      };
    });
    const sumar = (campo) => r2(lista.reduce((s, x) => s + Number(x[campo]), 0));
    res.json({
      documentos: lista,
      totales: { importe: sumar("importe"), acreditado: sumar("importe_acreditado"), intereses: sumar("intereses") },
    });
  } catch (e) {
    console.error("Error listando documentos descontados:", e);
    res.status(500).json({ message: "Error al obtener los documentos descontados" });
  }
});

// Los certificados presentados y todavía sin cobrar: son los que un cheque
// descontado puede estar cobrando.
router.get("/certificados-a-cobrar", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const certs = await Certificado.findAll({
      where: { estado: "presentado" },
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
      order: [["fecha_presentacion", "ASC"]],
    });
    res.json(certs.map((c) => ({
      id: c.id, numero: c.numero, monto: Number(c.monto),
      fecha_presentacion: c.fecha_presentacion, obra: c.obra?.nombre || null,
    })));
  } catch (e) {
    console.error("Error listando certificados a cobrar:", e);
    res.status(500).json({ message: "Error al obtener los certificados" });
  }
});

// ── POST: cargar un descuento ────────────────────────────────────────────
router.post("/", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const b = req.body;
    const importe = r2(b.importe);
    const acreditado = r2(b.importe_acreditado);

    if (!validar(res, [
      [esFecha(b.fecha), "Falta la fecha en que el banco acreditó la plata."],
      [!esFecha(b.fecha) || esFechaNoFutura(b.fecha), "La fecha de acreditación no puede ser posterior a hoy."],
      [String(b.numero || "").trim().length > 0, "Falta el número del cheque."],
      [esFecha(b.fecha_vencimiento), "Falta la fecha de vencimiento del cheque."],
      [esMonto(b.importe), "El importe del cheque tiene que ser mayor a 0."],
      [esMonto(b.importe_acreditado), "Lo que acreditó el banco tiene que ser mayor a 0."],
      [!(importe > 0 && acreditado > importe),
        `El banco no puede acreditar más que el cheque: el cheque es de ${pesos(importe)} y se cargó que acreditó ${pesos(acreditado)}.`],
      // Si ya venció, el banco lo cobra y no hay nada que adelantar: es un
      // depósito común, no un descuento.
      [!esFecha(b.fecha) || !esFecha(b.fecha_vencimiento) || String(b.fecha_vencimiento) > String(b.fecha),
        "El cheque tiene que vencer después de la fecha de acreditación: si ya estaba vencido, no es un descuento sino un depósito."],
      [enLista(b.origen, ORIGENES_DOCUMENTO), "Decí de dónde vino el cheque: el cobro de un certificado, un préstamo, u otro."],
      [b.origen !== "certificado" || Number(b.certificado_id) > 0, "Elegí el certificado que cobra este cheque."],
      [b.origen !== "prestamo" || Number(b.cuenta_relacionada_id) > 0, "Elegí la empresa que prestó la plata."],
      [b.origen !== "otro" || String(b.concepto || "").trim().length > 2, "Contá de qué es el cheque."],
    ])) return;

    const intereses = r2(importe - acreditado);
    const numero = String(b.numero).trim();

    const doc = await sequelize.transaction(async (t) => {
      await verificarPeriodo(b.fecha, t, "el descuento es de ese mes");

      const datos = {
        fecha: b.fecha,
        cuenta_bancaria_id: b.cuenta_bancaria_id ? Number(b.cuenta_bancaria_id) : null,
        numero, banco: b.banco || null, librador: b.librador || null,
        fecha_vencimiento: b.fecha_vencimiento, importe, importe_acreditado: acreditado,
        origen: b.origen, concepto: b.concepto ? String(b.concepto).trim().slice(0, 300) : null,
        observaciones: b.observaciones || null, creado_por_id: req.user?.id ?? null,
      };

      // ── El origen: lo que el cheque pagó ────────────────────────────
      if (b.origen === "certificado") {
        const cert = await Certificado.findByPk(Number(b.certificado_id), { transaction: t });
        if (!cert) throw new DocumentoError("El certificado no existe.", 404);
        if (cert.estado === "cobrado") {
          throw new DocumentoError(`El certificado N° ${cert.numero} ya figura cobrado: un cheque no puede cobrarlo dos veces.`, 409);
        }
        Object.assign(datos, {
          certificado_id: cert.id,
          certificado_estado_previo: cert.estado,
          certificado_cobro_previo: cert.fecha_cobro,
        });
        // Se cobró el día que entró la plata, no el día que vence el cheque:
        // es cuando la empresa la tuvo disponible.
        await cert.update({ estado: "cobrado", fecha_cobro: b.fecha }, { transaction: t });
      }

      if (b.origen === "prestamo") {
        const cuenta = await CuentaRelacionada.findByPk(Number(b.cuenta_relacionada_id), { transaction: t });
        if (!cuenta) throw new DocumentoError("La empresa elegida no existe.", 404);
        // Se debe el cheque entero: los intereses los pagó MDF por cobrarlo
        // antes, no los descuenta la empresa que prestó.
        const o = await ObligacionRelacionada.create({
          cuenta_id: cuenta.id, sentido: "debemos", fecha: b.fecha, tipo: "dinero", moneda: "ARS",
          importe, concepto: `Préstamo recibido en el cheque N° ${numero}, descontado el ${fmtFecha(b.fecha)}`.slice(0, 500),
          creado_por_id: req.user?.id ?? null,
        }, { transaction: t });
        Object.assign(datos, { cuenta_relacionada_id: cuenta.id, obligacion_id: o.id });
      }

      // ── Los intereses: gasto financiero, ya pagado ──────────────────
      // Igual que la comisión de un cheque rechazado (utils/rechazoCheques.js):
      // el banco ya se lo quedó, así que nace pagado y con su reparto.
      if (intereses > 0) {
        const rubro = await rubroIntereses(t);
        const obras = await Obra.findAll({ paranoid: false, transaction: t });
        const reparto = calcularReparto(obras, b.fecha);
        const g = await GastoAdministrativo.create({
          fecha: b.fecha,
          descripcion: `Intereses por descontar el cheque N° ${numero} (vence ${fmtFecha(b.fecha_vencimiento)})`,
          categoria: "otro", monto: intereses, forma_pago: "transferencia",
          proveedor: b.banco || null, rubro_flujo_id: rubro.id,
          prorrateo_snapshot: reparto.length ? reparto : null,
        }, { transaction: t });
        const pago = await Pago.create({
          fecha: b.fecha, medio: "debito_automatico", importe: intereses, estado: "confirmado",
          banco: b.banco || null, referencia: `Descuento cheque N° ${numero}`,
          origen: "registro", creado_por_id: req.user?.id ?? null,
        }, { transaction: t });
        await PagoImputacion.create({ pago_id: pago.id, gasto_admin_id: g.id, importe: intereses }, { transaction: t });
        datos.gasto_admin_id = g.id;
      }

      return DocumentoDescontado.create(datos, { transaction: t });
    });

    res.status(201).json({ ...doc.toJSON(), intereses });
  } catch (e) {
    if (e instanceof DocumentoError) return res.status(e.status).json({ message: e.message });
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error cargando el documento descontado:", e);
    res.status(500).json({ message: "Error al cargar el documento descontado" });
  }
});

// ── DELETE: deshacer el descuento entero ─────────────────────────────────
// Solo el administrador: se lleva el gasto de intereses y su pago de verdad,
// y en el resto del sistema borrar un gasto o un pago es de administrador.
router.delete("/:id", authMiddleware, hasRole([ROLES.ADMIN]), async (req, res) => {
  try {
    const doc = await DocumentoDescontado.findByPk(req.params.id);
    if (!doc) return res.status(404).json({ message: "El documento no existe." });

    await sequelize.transaction(async (t) => {
      await verificarPeriodo(doc.fecha, t, "el descuento es de ese mes");

      // La deuda del préstamo: si ya se devolvió en parte, borrarla dejaría
      // esas devoluciones colgando de nada.
      if (doc.obligacion_id) {
        const imputadas = await CancelacionImputacion.count({ where: { obligacion_id: doc.obligacion_id }, transaction: t });
        if (imputadas) {
          throw new DocumentoError("El préstamo de este cheque ya tiene devoluciones cargadas en Deudas y créditos: sacalas antes de borrar el descuento.", 409);
        }
        await ObligacionRelacionada.destroy({ where: { id: doc.obligacion_id }, force: true, transaction: t });
      }

      // El certificado vuelve a como estaba.
      if (doc.certificado_id) {
        const cert = await Certificado.findByPk(doc.certificado_id, { transaction: t });
        if (cert) {
          await cert.update({
            estado: doc.certificado_estado_previo || "presentado",
            fecha_cobro: doc.certificado_cobro_previo || null,
          }, { transaction: t });
        }
      }

      // El gasto de intereses, con su pago. Todo con force: el gasto se borra
      // de verdad, y si el pago y la imputación quedaran con borrado lógico
      // serían filas apuntando a un gasto que ya no existe.
      if (doc.gasto_admin_id) {
        const imps = await PagoImputacion.findAll({ where: { gasto_admin_id: doc.gasto_admin_id }, transaction: t });
        for (const i of imps) {
          await i.destroy({ transaction: t, force: true });
          await Pago.destroy({ where: { id: i.pago_id }, transaction: t, force: true });
        }
        await GastoAdministrativo.destroy({ where: { id: doc.gasto_admin_id }, force: true, transaction: t });
      }

      await doc.destroy({ transaction: t });
    });
    res.json({ mensaje: "Descuento borrado: se deshizo todo lo que había generado." });
  } catch (e) {
    if (e instanceof DocumentoError) return res.status(e.status).json({ message: e.message });
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error borrando el documento descontado:", e);
    res.status(500).json({ message: "Error al borrar el documento descontado" });
  }
});

export default router;
