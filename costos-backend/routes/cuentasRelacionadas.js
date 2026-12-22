// Cuentas con otras empresas: lo que se deben entre sí.
//
// La oficina de compras compra para MDF y para Falube. A veces paga una y el
// material es (en parte) de la otra; a veces se prestan plata, en pesos o en
// dólares, o se prestan material. Eso no deja saldada la deuda de quien lo usó:
// se la pasa a la empresa que puso, y sigue abierta hasta que se devuelve.
//
//   1. Se registra A MANO la deuda o el crédito: en dinero (pesos o dólares)
//      o en materiales (cantidad, descripción, cotización al recibirlos).
//   2. Se registra cada devolución o cobro: en dinero (efectivo,
//      transferencia, echeq, cheque físico) o devolviendo material.
//   3. El sistema lleva el saldo por moneda, la cantidad de material pendiente
//      y la diferencia de cotización o de cambio de cada devolución.
//
// Ver utils/cuentasRelacionadas.js para las reglas del cálculo.

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import CuentaRelacionada, { TIPOS_CUENTA } from "../models/CuentaRelacionada.js";
import ObligacionRelacionada, { SENTIDOS_OBLIGACION, TIPOS_OBLIGACION, MONEDAS } from "../models/ObligacionRelacionada.js";
import CancelacionRelacionada, {
  SENTIDOS_CANCELACION, FORMAS_CANCELACION, MEDIOS_CANCELACION, MEDIOS_CON_CHEQUE,
} from "../models/CancelacionRelacionada.js";
import CancelacionImputacion from "../models/CancelacionImputacion.js";
import Cheque from "../models/Cheque.js";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Obra from "../models/Obra.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, esFechaNoFutura, esMonto, esTexto, enLista, soloCampos } from "../utils/validacion.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import {
  saldoDeObligacion, materialesDeCuenta, saldosDeCuenta, puedeCancelar, calcularImputacion, ImputacionInvalida,
} from "../utils/cuentasRelacionadas.js";
import { buscarDuplicado } from "../utils/cheques.js";
import { pdfDeCuenta, nombreDelPdf } from "../utils/estadoCuentaPdf.js";
import { verificarNumeroDeChequera, ChequeraError } from "../utils/chequeras.js";
import { interesesPendientes, registrarIntereses } from "../utils/interesesPrestamos.js";
import FacturaOtraEmpresa from "../models/FacturaOtraEmpresa.js";
import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import { hoyArgentina } from "../utils/fechas.js";
import { PAGADO_POR_OTRA_EMPRESA_DESDE } from "../utils/flujoCajaLineas.js";
import {
  resolverClasificacion, responderSiClasificacion, ClasificacionError, categoriaAdminDe, esDePersonal,
} from "../utils/clasificacionGasto.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);
const soloAdmin = hasRole([ROLES.ADMIN]);
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const num = (v) => (v === null || v === undefined ? null : Number(v));
const dia = (f) => (f ? String(f).slice(0, 10) : null);
// La tasa es opcional: vacía o 0 es "sin interés".
const tieneTasa = (v) => v !== undefined && v !== null && v !== "" && Number(v) !== 0;
const tasaValida = (v) => Number.isFinite(Number(v)) && Number(v) > 0 && Number(v) <= 100;

// "Falube S.A." y "FALUBE SA" son la misma empresa.
export const normNombre = (s) =>
  String(s || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\b(s\.?\s?a\.?\s?s?|s\.?\s?r\.?\s?l\.?)(?=\s|$)/g, "")
    .replace(/[^a-z0-9]/g, "");

async function imputacionesPor(obligacionIds, transaction) {
  const mapa = new Map();
  if (!obligacionIds.length) return mapa;
  const imps = await CancelacionImputacion.findAll({
    where: { obligacion_id: { [Op.in]: obligacionIds } },
    include: [{ model: CancelacionRelacionada, as: "cancelacion", required: true }],
    transaction,
  });
  for (const i of imps) {
    if (!mapa.has(i.obligacion_id)) mapa.set(i.obligacion_id, []);
    mapa.get(i.obligacion_id).push(i);
  }
  return mapa;
}

// El gasto que originó la deuda, para mostrarlo sin tener que ir a buscarlo.
// Con su rubro: la deuda no tiene rubro propio, es el del gasto, y desde acá se
// le puede cambiar (PUT /obligaciones/:oid).
function origenDe(o) {
  const g = o.gasto || o.gastoAdmin;
  if (!g) return null;
  return {
    tipo: o.gasto ? "gasto" : "gasto_admin",
    id: g.id,
    descripcion: g.descripcion,
    proveedor: g.proveedor,
    nro_comprobante: g.nro_comprobante,
    obra: o.gasto?.obra?.nombre || (o.gastoAdmin ? "Administración" : null),
    obra_id: o.gasto?.obra_id || null,
    fecha: dia(g.fecha),
    borrado: !!g.deletedAt,
    rubro_flujo_id: g.rubro_flujo_id || null,
    concepto_id: g.concepto_id || null,
    rubro: g.rubroFlujo?.nombre || null,
    categoria: g.rubroFlujo?.categoria || null,
    concepto: g.concepto?.nombre || null,
  };
}

// Las categorías del catálogo a las que se puede pasar, desde la deuda, el
// gasto que la originó. Mano de obra pide el período del sueldo y un bien de
// uso tiene su propio circuito: eso se corrige desde el gasto.
const TIPO_DE_CATEGORIA = {
  materiales: "materiales", equipos: "equipos", gastos_generales: "gastos_generales",
  administrativos_financieros: "administrativos",
};
const CATEGORIAS_DESDE_DEUDA = Object.keys(TIPO_DE_CATEGORIA);

// Por qué la fecha y el importe de una deuda no se corrigen acá, o null.
function atadaA(o) {
  if (o.gasto_id || o.gasto_admin_id) return "salen del gasto que la originó: corregilos desde el gasto";
  if (o.pago_id) return "salen del pago que la originó: corregilos desde Registrar pago";
  if (o.cheque_id) return "salen del cheque con que se pagó: corregilos desde Cheques";
  if (o.caja_id) return "salen de la caja del socio: corregilos desde Dinero → Cajas de socios";
  if (o.interes_de_id) return "son el interés de un mes, calculado sobre el préstamo";
  return null;
}

// La deuda (o el crédito) por un cheque que todavía no venció es "a vencer":
// hasta que el banco lo pague, esa plata no salió, y la pantalla cuenta solo lo
// vencido y muestra esto aparte. un socio lo pidió (13/11/2026) porque en octubre
// MDF veía $ 8,9 M de deuda con Falube y $ 8,5 M eran tres cheques de Falube
// que vencían en noviembre y diciembre. Un cheque ya debitado, o vencido aunque
// nadie haya marcado el débito, es deuda. Devuelve qué obligación está a vencer,
// su cheque y lo pendiente a vencer por moneda y sentido (ya está dentro de
// `saldosDeCuenta`: quien lo muestre lo resta).
async function chequesAVencer(obligaciones, imps) {
  const ids = [...new Set(obligaciones.map((o) => o.cheque_id).filter(Boolean))];
  const chequeDe = new Map((ids.length
    ? await Cheque.findAll({ where: { id: { [Op.in]: ids } }, paranoid: false }) : []).map((c) => [c.id, c]));
  const hoy = hoyArgentina();
  const cheque = (o) => (o.cheque_id ? chequeDe.get(o.cheque_id) || null : null);
  const esAVencer = (o) => {
    const c = cheque(o);
    return !!c && !c.deletedAt && !["anulado", "rechazado"].includes(c.estado) && !c.fecha_pago && dia(c.fecha_vencimiento) > hoy;
  };
  const porCuenta = new Map();
  for (const o of obligaciones) {
    if (!esAVencer(o)) continue;
    if (!porCuenta.has(o.cuenta_id)) porCuenta.set(o.cuenta_id, { ARS: { debemos: 0, nos_deben: 0 }, USD: { debemos: 0, nos_deben: 0 } });
    const t = porCuenta.get(o.cuenta_id)[o.moneda || "ARS"];
    if (t) t[o.sentido] = r2(t[o.sentido] + Number(saldoDeObligacion(o, imps.get(o.id) || []).saldo || 0));
  }
  const vacio = () => ({ ARS: { debemos: 0, nos_deben: 0 }, USD: { debemos: 0, nos_deben: 0 } });
  return { cheque, esAVencer, porMonedaDe: (cuentaId) => porCuenta.get(cuentaId) || vacio() };
}

// Nuevos cada vez: Sequelize anota cosas en los objetos del include, y el mismo
// objeto en dos lugares da "Not unique table/alias".
const conRubro = () => [
  { model: RubroFlujo, as: "rubroFlujo", required: false, attributes: ["id", "nombre", "categoria"] },
  { model: ConceptoGasto, as: "concepto", required: false, attributes: ["id", "nombre"] },
];
const incluirOrigen = [
  { model: Gasto, as: "gasto", required: false, paranoid: false, include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }, ...conRubro()] },
  { model: GastoAdministrativo, as: "gastoAdmin", required: false, paranoid: false, include: conRubro() },
];

// ── GET /api/cuentas-relacionadas — las cuentas con su saldo ─────────────
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const cuentas = await CuentaRelacionada.findAll({ order: [["nombre", "ASC"]] });
    const obligaciones = await ObligacionRelacionada.findAll();
    const imps = await imputacionesPor(obligaciones.map((o) => o.id));

    // Una empresa que solo aparece como dueña de facturas por cuenta de otra
    // empresa (Ibasoft, los transportes) no tiene deudas ni créditos: esas
    // facturas son solo IVA. La pantalla no la muestra entre las cuentas; se
    // ven en Control y cierre → Facturas por cuenta de otra empresa.
    const conFacturasIva = new Set((await FacturaOtraEmpresa.findAll({ attributes: ["cuenta_id"] })).map((f) => f.cuenta_id));
    const conCancelaciones = new Set((await CancelacionRelacionada.findAll({ attributes: ["cuenta_id"] })).map((c) => c.cuenta_id));
    const aVencer = await chequesAVencer(obligaciones, imps);
    const filas = cuentas.map((c) => {
      const suyas = obligaciones.filter((o) => o.cuenta_id === c.id);
      return {
        ...c.toJSON(),
        saldos: saldosDeCuenta(suyas, imps),
        materiales: materialesDeCuenta(suyas, imps),
        a_vencer: { por_moneda: aVencer.porMonedaDe(c.id) },
        solo_facturas_iva: conFacturasIva.has(c.id) && !suyas.length && !conCancelaciones.has(c.id),
      };
    });
    const totales = { ARS: { saldo_debemos: 0, saldo_nos_deben: 0 }, USD: { saldo_debemos: 0, saldo_nos_deben: 0 } };
    for (const f of filas) {
      for (const m of ["ARS", "USD"]) {
        totales[m].saldo_debemos = r2(totales[m].saldo_debemos + f.saldos.por_moneda[m].saldo_debemos);
        totales[m].saldo_nos_deben = r2(totales[m].saldo_nos_deben + f.saldos.por_moneda[m].saldo_nos_deben);
      }
    }
    const intereses = await interesesPendientes();
    res.json({ cuentas: filas, totales, intereses_pendientes: intereses });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener las cuentas" });
  }
});

// ── POST /api/cuentas-relacionadas — nueva empresa ───────────────────────
router.post("/", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const b = req.body;
    if (!validar(res, [
      [esTexto(b.nombre), "Falta el nombre"],
      [b.tipo === undefined || enLista(b.tipo, TIPOS_CUENTA), "Tipo inválido"],
    ])) return;

    const todas = await CuentaRelacionada.findAll();
    const repetida = todas.find((c) => normNombre(c.nombre) === normNombre(b.nombre));
    if (repetida) return res.status(409).json({ message: `Ya existe la cuenta "${repetida.nombre}"`, cuenta: repetida });

    const cuenta = await CuentaRelacionada.create({
      nombre: String(b.nombre).trim(), tipo: b.tipo || "empresa",
      cuit: b.cuit || null, observaciones: b.observaciones || null,
    });
    res.status(201).json(cuenta);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al crear la cuenta" });
  }
});

// ── PUT /api/cuentas-relacionadas/:id ────────────────────────────────────
router.put("/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const cuenta = await CuentaRelacionada.findByPk(req.params.id);
    if (!cuenta) return res.status(404).json({ message: "Cuenta no encontrada" });
    const d = soloCampos(req.body, ["nombre", "tipo", "cuit", "observaciones", "activo"]);
    if (!validar(res, [
      [d.nombre === undefined || esTexto(d.nombre), "Falta el nombre"],
      [d.tipo === undefined || enLista(d.tipo, TIPOS_CUENTA), "Tipo inválido"],
    ])) return;
    await cuenta.update(d);
    res.json(cuenta);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al actualizar la cuenta" });
  }
});

// ── GET /api/cuentas-relacionadas/pendientes ─────────────────────────────
// Pagos que hizo otra empresa por nosotros y todavía no tienen su deuda
// registrada. Es un recordatorio: el sistema no la crea.
router.get("/pendientes", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const usados = new Set(
      (await ObligacionRelacionada.findAll({ where: { pago_id: { [Op.ne]: null } }, attributes: ["pago_id"] }))
        .map((o) => o.pago_id)
    );
    const pagos = await Pago.findAll({
      // Los de un socio van a Socios; los de un cheque de tercero ya tienen su deuda.
      where: { pagado_por_tercero: true, estado: { [Op.ne]: "anulado" }, socio_id: null },
      include: [{
        model: PagoImputacion, as: "imputaciones", required: false,
        include: [
          { model: Gasto, as: "gasto", required: false, include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }] },
          { model: GastoAdministrativo, as: "gastoAdmin", required: false },
        ],
      }],
      order: [["fecha", "ASC"]],
    });
    const cuentas = await CuentaRelacionada.findAll();

    const chequesConDeuda = new Set(
      (await ObligacionRelacionada.findAll({ where: { cheque_id: { [Op.ne]: null } }, attributes: ["cheque_id"] }))
        .map((o) => o.cheque_id)
    );
    const pendientes = pagos.filter((p) => !usados.has(p.id) && !(p.cheque_id && chequesConDeuda.has(p.cheque_id))).map((p) => {
      const imp = p.imputaciones?.[0];
      const g = imp?.gasto || imp?.gastoAdmin;
      const sugerida = cuentas.find((c) => normNombre(c.nombre) === normNombre(p.tercero));
      return {
        pago_id: p.id, fecha: p.fecha, importe: Number(p.importe), tercero: p.tercero,
        cuenta_sugerida_id: sugerida?.id || null,
        gasto_id: imp?.gasto_id || null, gasto_admin_id: imp?.gasto_admin_id || null,
        descripcion: g?.descripcion || null, proveedor: g?.proveedor || null,
        nro_comprobante: g?.nro_comprobante || null,
        obra: imp?.gasto?.obra?.nombre || (imp?.gastoAdmin ? "Administración" : null),
      };
    });
    res.json({ pendientes });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al buscar los pagos pendientes" });
  }
});

// ── GET /api/cuentas-relacionadas/intereses?cuenta_id= ───────────────────
// Los meses de interés ya cumplidos que todavía no se registraron.
router.get("/intereses", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    res.json({ pendientes: await interesesPendientes({ cuentaId: req.query.cuenta_id || null }) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al calcular los intereses" });
  }
});

// ── POST /api/cuentas-relacionadas/intereses ─────────────────────────────
// body: { cuenta_id?, items?: [{ obligacion_id, mes }] }. Sin items, todos los
// pendientes (de la cuenta, o de todas). El importe lo calcula el servidor.
router.post("/intereses", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const b = req.body || {};
    if (!validar(res, [
      [b.items === undefined || (Array.isArray(b.items) && b.items.length > 0), "Elegí qué intereses registrar"],
    ])) return;
    const creados = await sequelize.transaction(async (t) => {
      const lista = await registrarIntereses({
        items: b.items || null, cuentaId: b.cuenta_id || null, usuarioId: req.user?.id ?? null, transaction: t,
      });
      for (const o of lista) await verificarPeriodo(o.fecha, t, "el interés cae en ese mes");
      return lista;
    });
    if (!creados.length) return res.status(409).json({ message: "No hay intereses para registrar: ya estaban registrados o el préstamo está devuelto." });
    res.status(201).json({ creados, total: r2(creados.reduce((s, o) => s + Number(o.importe), 0)) });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al registrar los intereses" });
  }
});

// ── PUT /api/cuentas-relacionadas/obligaciones/:oid/interes ──────────────
// body: { tasa_interes_mensual } (vacío o 0 lo saca). Cambia los meses que
// falten registrar; los ya registrados quedan como están.
router.put("/obligaciones/:oid/interes", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const o = await ObligacionRelacionada.findByPk(req.params.oid);
    if (!o) return res.status(404).json({ message: "No encontrada" });
    const tasa = req.body?.tasa_interes_mensual;
    if (!validar(res, [
      [o.tipo === "dinero", "El interés mensual es para préstamos en dinero, no en materiales"],
      [!o.interes_de_id, "Esto ya es un interés: el interés se le pone al préstamo"],
      [!tieneTasa(tasa) || tasaValida(tasa), "El interés mensual es un porcentaje mayor a 0 y hasta 100 (por ejemplo 3 para un 3% por mes)"],
    ])) return;
    await o.update({ tasa_interes_mensual: tieneTasa(tasa) ? Number(tasa) : null });
    res.json(o);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al guardar el interés" });
  }
});

// ── GET /api/cuentas-relacionadas/:id — el detalle de una cuenta ─────────
// El detalle de una cuenta: lo que muestra la pantalla y, con las mismas
// cuentas, el estado de cuenta en PDF (GET /:id/pdf). null si no existe.
async function detalleDeCuenta(id) {
    const cuenta = await CuentaRelacionada.findByPk(id);
    if (!cuenta) return null;

    const obligaciones = await ObligacionRelacionada.findAll({
      where: { cuenta_id: cuenta.id }, include: incluirOrigen, order: [["fecha", "ASC"], ["id", "ASC"]],
    });
    const imps = await imputacionesPor(obligaciones.map((o) => o.id));
    const aVencer = await chequesAVencer(obligaciones, imps);
    const cancelaciones = await CancelacionRelacionada.findAll({
      where: { cuenta_id: cuenta.id },
      include: [
        { model: CancelacionImputacion, as: "imputaciones", include: [{ model: ObligacionRelacionada, as: "obligacion", paranoid: false }] },
        { model: Cheque, as: "cheque", required: false, paranoid: false },
      ],
      order: [["fecha", "ASC"], ["id", "ASC"]],
    });

    return {
      cuenta,
      // Desde cuándo lo que pagó otra empresa entra al flujo en su rubro (la edición lo dice).
      flujo_otra_empresa_desde: PAGADO_POR_OTRA_EMPRESA_DESDE,
      saldos: saldosDeCuenta(obligaciones, imps),
      // Lo que se debe en materiales, aparte de la plata: qué y cuánto.
      materiales: materialesDeCuenta(obligaciones, imps),
      // Lo que se debe de capital y lo que se debe de intereses, por separado.
      saldos_capital: saldosDeCuenta(obligaciones.filter((o) => !o.interes_de_id), imps),
      saldos_intereses: saldosDeCuenta(obligaciones.filter((o) => o.interes_de_id), imps),
      // Lo pendiente que es por cheques que todavía no vencieron (ya está dentro de `saldos`).
      a_vencer: { por_moneda: aVencer.porMonedaDe(cuenta.id) },
      intereses_pendientes: await interesesPendientes({ cuentaId: cuenta.id }),
      obligaciones: obligaciones.map((o) => ({
        id: o.id, sentido: o.sentido, fecha: o.fecha, concepto: o.concepto, observaciones: o.observaciones,
        tasa_interes_mensual: num(o.tasa_interes_mensual), interes_de_id: o.interes_de_id, interes_mes: o.interes_mes,
        tipo_cambio: num(o.tipo_cambio),
        material_descripcion: o.material_descripcion, material_unidad: o.material_unidad,
        cotizacion_recepcion: num(o.cotizacion_recepcion),
        pago_id: o.pago_id, origen: origenDe(o),
        // Qué se puede corregir desde acá (PUT /obligaciones/:oid): con esto
        // atada, la fecha y el importe salen de otro lado.
        caja_id: o.caja_id || null, atada: atadaA(o),
        cheque: (() => {
          const c = aVencer.cheque(o);
          return c ? { id: c.id, numero: c.numero, fecha_vencimiento: dia(c.fecha_vencimiento), fecha_pago: dia(c.fecha_pago), estado: c.estado } : null;
        })(),
        a_vencer: aVencer.esAVencer(o),
        ...saldoDeObligacion(o, imps.get(o.id) || []),
      })),
      cancelaciones: cancelaciones.map((c) => ({
        id: c.id, sentido: c.sentido, fecha: c.fecha, forma: c.forma, moneda: c.moneda,
        importe: Number(c.importe), tipo_cambio: num(c.tipo_cambio),
        // La otra mitad de una compensación (no movió plata).
        compensa_con_id: c.compensa_con_id || null,
        medio: c.medio, banco: c.banco, referencia: c.referencia, observaciones: c.observaciones,
        cheque: c.cheque_numero ? {
          id: c.cheque_id,
          numero: c.cheque_numero,
          banco: c.cheque_banco,
          fecha_emision: dia(c.cheque_fecha_emision),
          fecha_vencimiento: dia(c.cheque_fecha_vencimiento),
          // Si el cheque lo emitimos nosotros, su cobro se marca en Cheques:
          // lo que vale es lo que diga el cheque, no lo que se cargó acá.
          fecha_cobro: c.cheque ? dia(c.cheque.fecha_pago) : dia(c.cheque_fecha_cobro),
          estado: c.cheque ? c.cheque.estado : (c.cheque_fecha_cobro ? "cobrado" : "pendiente"),
        } : null,
        imputaciones: (c.imputaciones || []).map((i) => ({
          obligacion_id: i.obligacion_id,
          concepto: i.obligacion?.concepto || null,
          material: i.obligacion?.material_descripcion || null,
          importe: Number(i.importe),
          cantidad: num(i.cantidad),
          unidad: i.obligacion?.material_unidad || null,
          cotizacion_devolucion: num(i.cotizacion_devolucion),
          importe_pagado: num(i.importe_pagado),
          diferencia: Number(i.diferencia || 0),
          moneda_diferencia: i.moneda_diferencia,
        })),
      })),
    };
}

router.get("/:id", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const detalle = await detalleDeCuenta(req.params.id);
    if (!detalle) return res.status(404).json({ message: "Cuenta no encontrada" });
    res.json(detalle);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener la cuenta" });
  }
});

// ── GET /api/cuentas-relacionadas/:id/pdf — el estado de cuenta en PDF ────
// Cómo se compone la deuda y cómo se fue pagando, para bajarlo y mandarlo
// (pedido de la contadora de MDF, 02/12/2026). Las mismas cuentas que la pantalla.
router.get("/:id/pdf", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const detalle = await detalleDeCuenta(req.params.id);
    if (!detalle) return res.status(404).json({ message: "Cuenta no encontrada" });
    const pdf = await pdfDeCuenta(detalle);
    res.attachment(nombreDelPdf(detalle, hoyArgentina()));
    res.type("application/pdf").send(pdf);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al armar el estado de cuenta" });
  }
});

const sinDato = (v) => v === undefined || v === null || v === "";

// ── POST /api/cuentas-relacionadas/:id/obligaciones — deuda o crédito ────
// body: { sentido, fecha, tipo: dinero|materiales, moneda, concepto,
//         dinero:     importe, tipo_cambio (si es en dólares)
//         materiales: material_descripcion, material_unidad, cantidad, cotizacion_recepcion? (no mueve plata)
//         gasto_id?, gasto_admin_id?, pago_id?, observaciones? }
router.post("/:id/obligaciones", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const cuenta = await CuentaRelacionada.findByPk(req.params.id);
    if (!cuenta) return res.status(404).json({ message: "Cuenta no encontrada" });
    const b = req.body;
    const tipo = b.tipo || "dinero";
    const moneda = b.moneda || "ARS";
    const esMateriales = tipo === "materiales";

    if (!validar(res, [
      [enLista(b.sentido, SENTIDOS_OBLIGACION), "Hay que decir si es una deuda (le debemos) o un crédito (nos deben)"],
      [enLista(tipo, TIPOS_OBLIGACION), "Hay que decir si es en dinero o en materiales"],
      [enLista(moneda, MONEDAS), "La moneda tiene que ser pesos o dólares"],
      [esFecha(b.fecha), "Fecha inválida"],
      [!esFecha(b.fecha) || esFechaNoFutura(b.fecha), "La fecha no puede ser posterior a hoy"],
      [esMateriales || esTexto(b.concepto), "Falta el concepto"],
      [esMateriales || esMonto(b.importe), "El importe debe ser un número mayor a 0"],
      [esMateriales || moneda !== "USD" || esMonto(b.tipo_cambio),
        "En dólares hace falta el tipo de cambio del día: si después se devuelve en pesos, la diferencia de cambio sale contra ese"],
      [!esMateriales || esTexto(b.material_descripcion), "Falta la descripción del material"],
      [!esMateriales || esMonto(b.cantidad), "La cantidad de material tiene que ser mayor a 0"],
      [!esMateriales || sinDato(b.cotizacion_recepcion) || esMonto(b.cotizacion_recepcion), "La cotización del material tiene que ser mayor a 0 (o quedar vacía)"],
      [!tieneTasa(b.tasa_interes_mensual) || !esMateriales, "El interés mensual es para préstamos en dinero, no en materiales"],
      [!tieneTasa(b.tasa_interes_mensual) || tasaValida(b.tasa_interes_mensual),
        "El interés mensual es un porcentaje mayor a 0 y hasta 100 (por ejemplo 3 para un 3% por mes)"],
    ])) return;

    if (b.gasto_id && !(await Gasto.findByPk(b.gasto_id))) return res.status(404).json({ message: "El gasto no existe" });
    if (b.gasto_admin_id && !(await GastoAdministrativo.findByPk(b.gasto_admin_id))) {
      return res.status(404).json({ message: "El gasto administrativo no existe" });
    }
    if (b.pago_id) {
      const pago = await Pago.findByPk(b.pago_id);
      if (!pago) return res.status(404).json({ message: "El pago no existe" });
      const ya = await ObligacionRelacionada.findOne({ where: { pago_id: b.pago_id } });
      if (ya) return res.status(409).json({ message: `Ese pago ya tiene su deuda registrada (del ${ya.fecha}, $${Number(ya.importe).toLocaleString("es-AR")})` });
    }
    // Lo que se le pagó a la otra empresa (o por ella) con un cheque propio ya
    // cargado, sin gasto: la plata sale por el cheque cuando se debita, así que
    // la deuda queda atada a él y no se cuenta aparte (sería contarla dos veces).
    // Lo usa la carga de la planilla de Falube: los cheques del registro se
    // cargaron sueltos y los préstamos a MDF de marzo se pagaron con ellos.
    if (b.cheque_id && !(await Cheque.findByPk(b.cheque_id))) return res.status(404).json({ message: "El cheque no existe" });

    const cantidad = esMateriales ? Math.round(Number(b.cantidad) * 1000) / 1000 : null;
    const cotizacion = esMateriales && !sinDato(b.cotizacion_recepcion) ? r2(b.cotizacion_recepcion) : null;

    const creada = await sequelize.transaction(async (t) => {
      await verificarPeriodo(b.fecha, t, "la deuda cae en ese mes");
      return ObligacionRelacionada.create({
        cuenta_id: cuenta.id, sentido: b.sentido, fecha: b.fecha,
        tipo, moneda,
        // En materiales, lo que valía al recibirlo.
        importe: esMateriales ? r2(cantidad * (cotizacion || 0)) : r2(b.importe),
        tipo_cambio: moneda === "USD" && esMonto(b.tipo_cambio) ? Number(b.tipo_cambio) : null,
        material_descripcion: esMateriales ? String(b.material_descripcion).trim().slice(0, 300) : null,
        material_unidad: esMateriales && b.material_unidad ? String(b.material_unidad).trim().slice(0, 30) : null,
        cantidad, cotizacion_recepcion: cotizacion,
        concepto: String(esTexto(b.concepto) ? b.concepto : b.material_descripcion).trim().slice(0, 500),
        gasto_id: b.gasto_id || null, gasto_admin_id: b.gasto_admin_id || null, pago_id: b.pago_id || null,
        cheque_id: b.cheque_id || null,
        tasa_interes_mensual: tieneTasa(b.tasa_interes_mensual) ? Number(b.tasa_interes_mensual) : null,
        observaciones: b.observaciones || null, creado_por_id: req.user?.id ?? null,
      }, { transaction: t });
    });
    res.status(201).json(creada);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al registrar la deuda" });
  }
});

// ── PUT /api/cuentas-relacionadas/obligaciones/:oid — corregir ───────────
// body: { concepto?, observaciones?, fecha?, importe?, rubro_flujo_id?, concepto_id? }
// En materiales: material_descripcion?, material_unidad?, cantidad?, cotizacion_recepcion?
//
// Lo pidió la contadora de MDF (24/11/2026): una deuda no se podía editar, y la
// del echeq 16511546 (material de la Bianchi que pagó Falube) no le aparecía
// en materiales. La deuda no tiene rubro propio: es el del gasto que la
// originó, y el rubro que se elige acá se guarda en ese gasto, para que el
// costo de la obra y el flujo digan lo mismo. La fecha y el importe se
// corrigen acá solo en una deuda suelta (un préstamo cargado a mano): la que
// viene de un gasto, un pago, un cheque o una caja los toma de ahí.
router.put("/obligaciones/:oid", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const o = await ObligacionRelacionada.findByPk(req.params.oid, { include: incluirOrigen });
    if (!o) return res.status(404).json({ message: "No encontrada" });
    const b = req.body || {};
    const vino = (k) => b[k] !== undefined;
    const atada = atadaA(o);
    const cambiaFecha = vino("fecha") && dia(b.fecha) !== dia(o.fecha);
    // El material: qué, en qué unidad, cuánto y a cuánto. El valor sale de ahí.
    const tocaMaterial = ["material_descripcion", "material_unidad", "cantidad", "cotizacion_recepcion"].some(vino);
    const cambiaImporte = vino("importe") && r2(b.importe) !== r2(o.importe);
    const g = o.gasto || o.gastoAdmin;
    const cambiaRubro = vino("rubro_flujo_id") && (
      Number(b.rubro_flujo_id || 0) !== Number(g?.rubro_flujo_id || 0)
      || Number(b.concepto_id || 0) !== Number(g?.concepto_id || 0)
    );

    if (!validar(res, [
      [!vino("concepto") || esTexto(b.concepto), "Falta el concepto"],
      [!cambiaFecha || !atada, `La fecha y el importe de esta deuda ${atada}.`],
      [!cambiaImporte || !atada, `La fecha y el importe de esta deuda ${atada}.`],
      [!cambiaFecha || esFecha(b.fecha), "Fecha inválida"],
      [!cambiaFecha || !esFecha(b.fecha) || esFechaNoFutura(b.fecha), "La fecha no puede ser posterior a hoy"],
      [!cambiaImporte || o.tipo === "dinero", "En una deuda en materiales el valor sale de la cantidad y la cotización"],
      [!tocaMaterial || o.tipo === "materiales", "Esta deuda es en dinero: no tiene material ni cantidad"],
      [!vino("material_descripcion") || esTexto(b.material_descripcion), "Falta la descripción del material"],
      [!vino("cantidad") || esMonto(b.cantidad), "La cantidad de material tiene que ser mayor a 0"],
      [!vino("cotizacion_recepcion") || sinDato(b.cotizacion_recepcion) || esMonto(b.cotizacion_recepcion), "La cotización del material tiene que ser mayor a 0 (o quedar vacía)"],
      [!cambiaImporte || esMonto(b.importe), "El importe debe ser un número mayor a 0"],
      [!cambiaRubro || !!g, "Esta deuda no viene de un gasto: es plata prestada o devuelta, no un gasto con rubro. " +
        "Si la otra empresa le pagó a un proveedor por nosotros, cargá el gasto en la obra con «¿Quién lo pagó?» → esa empresa."],
      [!cambiaRubro || o.sentido === "debemos", "Lo comprado para otra empresa no es gasto nuestro: no lleva rubro."],
      [!cambiaRubro || !g?.deletedAt, "El gasto que originó esta deuda está en la papelera."],
      [!cambiaRubro || !(g?.tipo === "inversiones" || g?.categoria === "inversiones"),
        "El gasto que originó esta deuda es un bien de uso: su rubro se corrige desde el gasto."],
    ])) return;

    const imps = await imputacionesPor([o.id]);
    const estadoHoy = saldoDeObligacion(o, imps.get(o.id) || []);
    const cancelado = r2(estadoHoy.cancelado || 0);
    if (tocaMaterial && estadoHoy.cantidad_devuelta > 0) {
      if (vino("cantidad") && Number(b.cantidad) < estadoHoy.cantidad_devuelta - 0.0005) {
        return res.status(400).json({ message: `Ya se devolvieron ${estadoHoy.cantidad_devuelta}: la cantidad no puede quedar por debajo de eso.` });
      }
      // La diferencia de cotización de lo devuelto se calculó contra la de antes.
      if (vino("cotizacion_recepcion") && r2(b.cotizacion_recepcion) !== r2(o.cotizacion_recepcion)) {
        return res.status(400).json({ message: "Ya tiene devoluciones: la cotización no se cambia. Si está mal, borrá primero la devolución." });
      }
    }
    if (cambiaImporte && r2(b.importe) < cancelado - 0.01) {
      return res.status(400).json({
        message: `Ya se devolvieron $${cancelado.toLocaleString("es-AR", { minimumFractionDigits: 2 })}: el importe no puede quedar por debajo de eso.`,
      });
    }

    // El rubro va al gasto: se valida como en el gasto (utils/clasificacionGasto.js).
    let datosGasto = null;
    if (cambiaRubro) {
      const rubro = b.rubro_flujo_id ? await RubroFlujo.findByPk(Number(b.rubro_flujo_id)) : null;
      if (!rubro) return res.status(400).json({ message: "Elegí el rubro." });
      const esObra = !!o.gasto;
      try {
        if (!CATEGORIAS_DESDE_DEUDA.includes(rubro.categoria)) {
          throw new ClasificacionError(`"${rubro.nombre}" se elige desde el gasto: pide datos que acá no están (el período del sueldo o el bien de uso).`);
        }
        const clasif = await resolverClasificacion(
          { rubro_flujo_id: rubro.id, concepto_id: b.concepto_id, periodo: g.periodo, bien_uso_id: g.bien_uso_id },
          { categorias: [rubro.categoria], anterior: { rubro_flujo_id: g.rubro_flujo_id, concepto_id: g.concepto_id } }
        );
        if (!esObra && esDePersonal({ clasif })) {
          throw new ClasificacionError(`"${rubro.nombre}" es de sueldos: se elige desde el gasto, que pide el período.`);
        }
        datosGasto = {
          rubro_flujo_id: clasif.datos.rubro_flujo_id, concepto_id: clasif.datos.concepto_id,
          periodo: clasif.datos.periodo, a_cuenta_impuesto: clasif.datos.a_cuenta_impuesto,
        };
        if (esObra) {
          const tipo = TIPO_DE_CATEGORIA[rubro.categoria];
          Object.assign(datosGasto, {
            tipo,
            // El subtipo de siempre sale del rubro; si cambia el tipo, el viejo ya no corresponde.
            subtipo: clasif.subtipo || (tipo === g.tipo ? g.subtipo : null),
            ...(tipo !== "mano_obra" ? { periodo_tipo: null, quincena: null } : {}),
          });
        } else {
          datosGasto.categoria = categoriaAdminDe(clasif);
        }
      } catch (e) {
        if (responderSiClasificacion(res, e)) return;
        throw e;
      }
    }

    await sequelize.transaction(async (t) => {
      await verificarPeriodo(cambiaFecha ? [o.fecha, b.fecha] : o.fecha, t, "la deuda cae en ese mes");
      if (datosGasto) {
        await verificarPeriodo(g.fecha, t, "el gasto que originó la deuda es de ese mes");
        await g.update(datosGasto, { transaction: t });
      }
      const datos = {};
      if (vino("concepto")) datos.concepto = String(b.concepto).trim().slice(0, 500);
      if (vino("observaciones")) datos.observaciones = String(b.observaciones || "").trim() || null;
      if (cambiaFecha) datos.fecha = b.fecha;
      if (cambiaImporte) datos.importe = r2(b.importe);
      if (tocaMaterial) {
        if (vino("material_descripcion")) datos.material_descripcion = String(b.material_descripcion).trim().slice(0, 300);
        if (vino("material_unidad")) datos.material_unidad = String(b.material_unidad || "").trim().slice(0, 30) || null;
        if (vino("cantidad")) datos.cantidad = Math.round(Number(b.cantidad) * 1000) / 1000;
        if (vino("cotizacion_recepcion")) datos.cotizacion_recepcion = sinDato(b.cotizacion_recepcion) ? null : r2(b.cotizacion_recepcion);
        const cot = datos.cotizacion_recepcion !== undefined ? datos.cotizacion_recepcion : o.cotizacion_recepcion;
        datos.importe = r2(Number(datos.cantidad ?? o.cantidad) * Number(cot || 0));
      }
      if (Object.keys(datos).length) await o.update(datos, { transaction: t });
    });
    res.json({ message: "Guardado" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al guardar la deuda" });
  }
});

// ── DELETE /api/cuentas-relacionadas/obligaciones/:oid ───────────────────
router.delete("/obligaciones/:oid", authMiddleware, soloAdmin, async (req, res) => {
  try {
    const o = await ObligacionRelacionada.findByPk(req.params.oid);
    if (!o) return res.status(404).json({ message: "No encontrada" });
    // Lo que se prestó con la plata de la caja de un socio vuelve a esa caja: se borra desde ahí.
    if (o.caja_id) {
      return res.status(400).json({ message: "Se prestó con la plata de la caja de un socio: se borra desde Dinero → Cajas de socios." });
    }
    const imps = await CancelacionImputacion.count({ where: { obligacion_id: o.id } });
    if (imps > 0) {
      return res.status(409).json({ message: "Tiene devoluciones o cobros imputados: borrá primero esos movimientos." });
    }
    // La deuda del gasto que pagó otra empresa va con el gasto: sola, el gasto
    // quedaba pagado y no se le debía nada a nadie.
    if (o.pago_id && (o.gasto_id || o.gasto_admin_id)) {
      return res.status(400).json({
        message: "Es la deuda de un gasto que pagó otra empresa por nosotros: se va con el gasto. " +
          "Si el gasto lo pagamos nosotros, cambiá «¿Quién lo pagó?» en el gasto; si el gasto no va, borrá el gasto.",
      });
    }
    const intereses = await ObligacionRelacionada.count({ where: { interes_de_id: o.id } });
    if (intereses > 0) {
      return res.status(409).json({ message: `Tiene ${intereses} mes(es) de intereses registrados: borrá primero esos intereses.` });
    }
    await sequelize.transaction(async (t) => {
      await verificarPeriodo(o.fecha, t, "la deuda cae en ese mes");
      await o.destroy({ transaction: t });
    });
    res.json({ message: "Eliminada" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al eliminar" });
  }
});

// ── POST /api/cuentas-relacionadas/:id/cancelaciones — devolución o cobro ─
// body: { sentido: pagamos|cobramos, fecha, forma: dinero|materiales,
//         moneda, tipo_cambio?, medio, banco?, referencia?, observaciones?,
//         cheque: { numero, banco, fecha_emision, fecha_vencimiento, fecha_cobro }  (echeq o cheque)
//         imputaciones: [{ obligacion_id, importe?, cantidad?, cotizacion_devolucion? }],
//         permitir_duplicado? }
router.post("/:id/cancelaciones", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const cuenta = await CuentaRelacionada.findByPk(req.params.id);
    if (!cuenta) return res.status(404).json({ message: "Cuenta no encontrada" });
    const b = req.body;
    const forma = b.forma || "dinero";
    const moneda = b.moneda || "ARS";
    const medio = forma === "materiales" ? "materiales" : (b.medio || "transferencia");
    const conCheque = MEDIOS_CON_CHEQUE.includes(medio);
    const ch = b.cheque || {};
    const imputaciones = (Array.isArray(b.imputaciones) ? b.imputaciones : [])
      .filter((i) => i && i.obligacion_id && (Number(i.importe) > 0 || Number(i.cantidad) > 0));

    if (!validar(res, [
      [enLista(b.sentido, SENTIDOS_CANCELACION), "Hay que decir si es una devolución (pagamos) o un cobro"],
      [enLista(forma, FORMAS_CANCELACION), "Hay que decir si se devuelve en dinero o en materiales"],
      [enLista(moneda, MONEDAS), "La moneda tiene que ser pesos o dólares"],
      [esFecha(b.fecha), "Fecha inválida"],
      [!esFecha(b.fecha) || esFechaNoFutura(b.fecha), "La fecha no puede ser posterior a hoy"],
      [enLista(medio, MEDIOS_CANCELACION), "Medio inválido"],
      [forma !== "dinero" || medio !== "materiales", "Si se devuelve en dinero, decí con qué: efectivo, transferencia, echeq o cheque"],
      [!b.tipo_cambio || esMonto(b.tipo_cambio), "El tipo de cambio tiene que ser un número mayor a 0"],
      [!conCheque || esTexto(ch.numero), "Falta el número del cheque"],
      [!conCheque || esFecha(ch.fecha_emision), "Falta la fecha de emisión del cheque"],
      [!conCheque || esFecha(ch.fecha_vencimiento), "Falta la fecha de vencimiento del cheque"],
      [!conCheque || !ch.fecha_cobro || esFecha(ch.fecha_cobro), "La fecha de cobro del cheque es inválida"],
      [!conCheque || !ch.fecha_cobro || esFechaNoFutura(ch.fecha_cobro), "La fecha de cobro no puede ser posterior a hoy"],
      [!conCheque || moneda === "ARS", "Los cheques van en pesos"],
      [imputaciones.length > 0, "Hay que decir qué deudas (o créditos) cancela y por cuánto"],
    ])) return;

    const creada = await sequelize.transaction(async (t) => {
      await verificarPeriodo(b.fecha, t, "el movimiento cae en ese mes");

      const obligaciones = await ObligacionRelacionada.findAll({
        where: { id: { [Op.in]: imputaciones.map((i) => Number(i.obligacion_id)) } }, transaction: t,
      });
      const imps = await imputacionesPor(obligaciones.map((o) => o.id), t);

      // Cada imputación: que la deuda sea de esta cuenta y del sentido que
      // corresponde, y cuánto cancela y qué diferencia deja.
      const calculadas = [];
      for (const i of imputaciones) {
        const o = obligaciones.find((x) => x.id === Number(i.obligacion_id));
        if (!o || o.cuenta_id !== cuenta.id) throw new ImputacionInvalida("Una de las deudas no es de esta cuenta");
        if (!puedeCancelar(b.sentido, o.sentido)) {
          throw new ImputacionInvalida(
            b.sentido === "pagamos"
              ? `"${o.concepto}" es un crédito (nos deben): se cancela cobrando, no pagando`
              : `"${o.concepto}" es una deuda (le debemos): se cancela pagando, no cobrando`
          );
        }
        const estado = saldoDeObligacion(o, imps.get(o.id) || []);
        const r = calcularImputacion(o, estado, { forma, moneda, tipo_cambio: b.tipo_cambio }, i);
        calculadas.push({ obligacion_id: o.id, ...r });
      }

      // Lo entregado: en dinero, en la moneda de la devolución; en materiales,
      // el valor del material devuelto a la cotización del día.
      const importe = r2(calculadas.reduce((s, c) => s + c.importe_pagado, 0));

      // El cheque que emite esta empresa entra en Cheques (vencimientos, aviso
      // semanal, conciliación). El que recibe, no: queda solo acá.
      let chequeId = null;
      if (conCheque && b.sentido === "pagamos") {
        const permitir = b.permitir_duplicado === true || String(b.permitir_duplicado) === "true";
        if (!permitir) {
          const dup = await buscarDuplicado({ numero: ch.numero, banco: ch.banco }, t);
          if (dup) {
            throw Object.assign(new Error(
              `Ya hay un cheque N° ${ch.numero}${ch.banco ? ` del banco ${ch.banco}` : ""} cargado en el sistema. ` +
              "Si es otro cheque con el mismo número, confirmá para cargarlo igual."
            ), { status: 409, codigo: "CHEQUE_DUPLICADO" });
          }
        }
        if (medio === "cheque") {
          await verificarNumeroDeChequera({ numero: ch.numero, banco: ch.banco, cuenta_bancaria_id: ch.cuenta_bancaria_id }, t);
        }
        const nuevo = await Cheque.create({
          numero: String(ch.numero).trim(), importe,
          banco: ch.banco || null, beneficiario: cuenta.nombre,
          cuenta_bancaria_id: ch.cuenta_bancaria_id ? Number(ch.cuenta_bancaria_id) : null,
          concepto: `Devolución a ${cuenta.nombre}`,
          fecha_emision: ch.fecha_emision, fecha_vencimiento: ch.fecha_vencimiento,
          fecha_pago: ch.fecha_cobro || null,
          estado: ch.fecha_cobro ? "pagado" : "pendiente",
        }, { transaction: t });
        chequeId = nuevo.id;
      }

      const c = await CancelacionRelacionada.create({
        cuenta_id: cuenta.id, sentido: b.sentido, fecha: b.fecha, forma, moneda, importe,
        tipo_cambio: esMonto(b.tipo_cambio) ? Number(b.tipo_cambio) : null,
        medio, banco: b.banco || null, referencia: b.referencia || null,
        cheque_id: chequeId,
        cheque_numero: conCheque ? String(ch.numero).trim() : null,
        cheque_banco: conCheque ? (ch.banco || null) : null,
        cheque_fecha_emision: conCheque ? ch.fecha_emision : null,
        cheque_fecha_vencimiento: conCheque ? ch.fecha_vencimiento : null,
        cheque_fecha_cobro: conCheque ? (ch.fecha_cobro || null) : null,
        observaciones: b.observaciones || null, creado_por_id: req.user?.id ?? null,
      }, { transaction: t });

      if (chequeId) await Cheque.update({ cancelacion_id: c.id }, { where: { id: chequeId }, transaction: t });

      for (const x of calculadas) {
        await CancelacionImputacion.create({ cancelacion_id: c.id, ...x }, { transaction: t });
      }
      return c;
    });
    res.status(201).json(creada);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (err instanceof ImputacionInvalida) return res.status(400).json({ message: err.message });
    if (err.status === 409) return res.status(409).json({ message: err.message, codigo: err.codigo });
    if (err instanceof ChequeraError) return res.status(400).json({ message: err.message, codigo: err.codigo });
    console.error(err);
    res.status(500).json({ message: "Error al registrar el movimiento" });
  }
});

// ── POST /api/cuentas-relacionadas/:id/compensaciones ────────────────────
// Cancela lo que le debemos contra lo que nos debe, sin plata. Lo pidió la
// contadora de MDF (27/11/2026): las devoluciones de julio a Falube se
// aplicaron de la deuda más vieja a la más nueva, no llegaron a las de julio,
// y para darlas por pagas había que cargar una devolución nueva, que en el
// flujo sacaba la plata dos veces. Así se cierra entre empresas lo que se debe
// para los dos lados: se compensa.
//
// Son dos movimientos con medio "compensacion" que se apuntan entre sí: uno
// "pagamos" con las deudas y uno "cobramos" con los créditos, por el mismo
// total. No entran al flujo de caja ni a la conciliación (no hay plata).
// body: { fecha, imputaciones: [{ obligacion_id, importe }], observaciones? }
router.post("/:id/compensaciones", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const cuenta = await CuentaRelacionada.findByPk(req.params.id);
    if (!cuenta) return res.status(404).json({ message: "Cuenta no encontrada" });
    const b = req.body || {};
    const pedidas = (Array.isArray(b.imputaciones) ? b.imputaciones : [])
      .filter((i) => i && i.obligacion_id && Number(i.importe) > 0);
    if (!validar(res, [
      [esFecha(b.fecha), "Fecha inválida"],
      [!esFecha(b.fecha) || esFechaNoFutura(b.fecha), "La fecha no puede ser posterior a hoy"],
      [pedidas.length > 0, "Elegí lo que le debemos y lo que nos debe, y por cuánto"],
      [new Set(pedidas.map((i) => Number(i.obligacion_id))).size === pedidas.length, "Una deuda está dos veces"],
    ])) return;

    const creadas = await sequelize.transaction(async (t) => {
      await verificarPeriodo(b.fecha, t, "la compensación cae en ese mes");
      const obligaciones = await ObligacionRelacionada.findAll({
        where: { id: { [Op.in]: pedidas.map((i) => Number(i.obligacion_id)) } }, transaction: t,
      });
      const imps = await imputacionesPor(obligaciones.map((o) => o.id), t);

      const lados = { debemos: [], nos_deben: [] };
      for (const i of pedidas) {
        const o = obligaciones.find((x) => x.id === Number(i.obligacion_id));
        if (!o || o.cuenta_id !== cuenta.id) throw new ImputacionInvalida("Una de las deudas no es de esta empresa");
        const nombre = `"${o.concepto}"`;
        if ((o.tipo || "dinero") !== "dinero" || (o.moneda || "ARS") !== "ARS") {
          throw new ImputacionInvalida(`${nombre}: se compensa solo lo que es en pesos (no materiales ni dólares)`);
        }
        if (o.interes_de_id) {
          throw new ImputacionInvalida(`${nombre} es un interés: se paga o se cobra con plata, porque es gasto o ingreso financiero`);
        }
        if (dia(o.fecha) > b.fecha) {
          throw new ImputacionInvalida(`${nombre} es del ${dia(o.fecha).split("-").reverse().join("/")}: la compensación no puede ser de antes`);
        }
        const estado = saldoDeObligacion(o, imps.get(o.id) || []);
        const r = calcularImputacion(o, estado, { forma: "dinero", moneda: "ARS" }, { importe: i.importe });
        lados[o.sentido].push({ obligacion_id: o.id, ...r });
      }
      if (!lados.debemos.length || !lados.nos_deben.length) {
        throw new ImputacionInvalida("Para compensar hace falta algo que le debemos y algo que nos debe");
      }
      const total = (l) => r2(l.reduce((s, x) => s + x.importe, 0));
      const deudas = total(lados.debemos);
      const creditos = total(lados.nos_deben);
      if (Math.abs(deudas - creditos) > 0.005) {
        const f = (n) => n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        throw new ImputacionInvalida(`Lo que le debemos ($ ${f(deudas)}) y lo que nos debe ($ ${f(creditos)}) tienen que sumar lo mismo`);
      }

      const comun = {
        cuenta_id: cuenta.id, fecha: b.fecha, forma: "dinero", moneda: "ARS", importe: deudas,
        medio: "compensacion", observaciones: b.observaciones || null, creado_por_id: req.user?.id ?? null,
      };
      const paga = await CancelacionRelacionada.create({ ...comun, sentido: "pagamos" }, { transaction: t });
      const cobra = await CancelacionRelacionada.create({ ...comun, sentido: "cobramos", compensa_con_id: paga.id }, { transaction: t });
      await paga.update({ compensa_con_id: cobra.id }, { transaction: t });
      for (const x of lados.debemos) await CancelacionImputacion.create({ cancelacion_id: paga.id, ...x }, { transaction: t });
      for (const x of lados.nos_deben) await CancelacionImputacion.create({ cancelacion_id: cobra.id, ...x }, { transaction: t });
      return { pagamos: paga, cobramos: cobra, importe: deudas };
    });
    res.status(201).json(creadas);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (err instanceof ImputacionInvalida) return res.status(400).json({ message: err.message });
    console.error(err);
    res.status(500).json({ message: "Error al registrar la compensación" });
  }
});

// ── PUT /api/cuentas-relacionadas/cancelaciones/:cid/imputaciones ────────
// Cambia a qué deudas (o créditos) va una devolución, un cobro o una
// compensación, sin borrarla. Lo pidió un socio (18/12/2026): la contadora de MDF
// concilió con Falube a qué deuda fue cada transferencia de julio, y la única
// forma de cambiarlo era borrarlas y cargarlas de nuevo. En MDF julio estaba
// cerrado, y siete de esas transferencias estaban conciliadas con el BSE:
// borrarlas dejaba el renglón del banco enganchado a algo que ya no existía.
//
// Queda el mismo registro, con su fecha, su importe, su cheque y su enganche
// con el banco. Una devolución o un cobro en plata tiene que seguir sumando lo
// mismo: el flujo de caja la toma por su fecha y su importe, y así no cambia.
// Una compensación no es plata: puede cambiar su total, con los dos lados
// iguales. Por eso se deja aunque el mes esté cerrado: no cambia ningún número
// del mes. Salvo que toque intereses de un préstamo, que sí son resultado.
// body: { imputaciones: [{ obligacion_id, importe }] } — en una compensación,
// las de los dos lados juntas.
router.put("/cancelaciones/:cid/imputaciones", authMiddleware, soloAdmin, async (req, res) => {
  try {
    const c = await CancelacionRelacionada.findByPk(req.params.cid);
    if (!c) return res.status(404).json({ message: "No encontrado" });
    const pedidas = (Array.isArray(req.body?.imputaciones) ? req.body.imputaciones : [])
      .filter((i) => i && i.obligacion_id && Number(i.importe) > 0);
    if (!validar(res, [
      [(c.forma || "dinero") === "dinero", "Lo devuelto en materiales se corrige borrándolo y volviéndolo a cargar"],
      [pedidas.length > 0, "Elegí a qué deudas va y por cuánto"],
      [new Set(pedidas.map((i) => Number(i.obligacion_id))).size === pedidas.length, "Una deuda está dos veces"],
    ])) return;

    const resultado = await sequelize.transaction(async (t) => {
      const mitades = [c];
      if (c.compensa_con_id) {
        const otra = await CancelacionRelacionada.findByPk(c.compensa_con_id, { transaction: t });
        if (otra) mitades.push(otra);
      }
      const idsMitades = mitades.map((m) => m.id);
      const viejas = await CancelacionImputacion.findAll({ where: { cancelacion_id: { [Op.in]: idsMitades } }, transaction: t });
      const ids = [...new Set([...pedidas.map((i) => Number(i.obligacion_id)), ...viejas.map((v) => v.obligacion_id)])];
      // paranoid: false para ver también la deuda borrada que tenía imputada (se le saca).
      const porId = new Map((await ObligacionRelacionada.findAll({
        where: { id: { [Op.in]: ids } }, paranoid: false, transaction: t,
      })).map((o) => [o.id, o]));

      // El interés de un préstamo es gasto o ingreso financiero del mes en que
      // se paga: moverlo de deuda cambia el resultado de ese mes.
      const tocaIntereses = [...viejas.map((v) => porId.get(v.obligacion_id)), ...pedidas.map((i) => porId.get(Number(i.obligacion_id)))]
        .some((o) => o?.interes_de_id);
      if (tocaIntereses) await verificarPeriodo(c.fecha, t, "toca intereses de un préstamo, que son resultado de ese mes");

      // Lo que imputaba esta misma devolución no cuenta como ya cancelado.
      await CancelacionImputacion.destroy({ where: { cancelacion_id: { [Op.in]: idsMitades } }, transaction: t });
      const imps = await imputacionesPor(pedidas.map((i) => Number(i.obligacion_id)), t);

      const lados = { pagamos: [], cobramos: [] };
      for (const i of pedidas) {
        const o = porId.get(Number(i.obligacion_id));
        if (!o || o.deletedAt || o.cuenta_id !== c.cuenta_id) throw new ImputacionInvalida("Una de las deudas no es de esta cuenta");
        const nombre = `"${o.concepto}"`;
        if ((o.tipo || "dinero") !== "dinero") {
          throw new ImputacionInvalida(`${nombre} es en materiales: eso se corrige borrando la devolución y volviéndola a cargar`);
        }
        const sentido = o.sentido === "debemos" ? "pagamos" : "cobramos";
        if (c.compensa_con_id) {
          if ((o.moneda || "ARS") !== "ARS") throw new ImputacionInvalida(`${nombre}: se compensa solo lo que es en pesos`);
          if (o.interes_de_id) throw new ImputacionInvalida(`${nombre} es un interés: se paga o se cobra con plata, porque es gasto o ingreso financiero`);
          if (dia(o.fecha) > dia(c.fecha)) {
            throw new ImputacionInvalida(`${nombre} es del ${dia(o.fecha).split("-").reverse().join("/")}: la compensación es de antes`);
          }
        } else if (sentido !== c.sentido) {
          throw new ImputacionInvalida(
            c.sentido === "pagamos"
              ? `${nombre} es un crédito (nos deben): se cancela cobrando, no pagando`
              : `${nombre} es una deuda (le debemos): se cancela pagando, no cobrando`
          );
        }
        const estado = saldoDeObligacion(o, imps.get(o.id) || []);
        const r = calcularImputacion(o, estado, { forma: "dinero", moneda: c.moneda, tipo_cambio: c.tipo_cambio }, { importe: i.importe });
        lados[sentido].push({ obligacion_id: o.id, ...r });
      }

      const fmt = (n) => Number(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const total = (l) => r2(l.reduce((s, x) => s + x.importe_pagado, 0));
      if (c.compensa_con_id) {
        if (!lados.pagamos.length || !lados.cobramos.length) {
          throw new ImputacionInvalida("Para compensar hace falta algo que le debemos y algo que nos debe");
        }
        const deudas = total(lados.pagamos);
        const creditos = total(lados.cobramos);
        if (Math.abs(deudas - creditos) > 0.005) {
          throw new ImputacionInvalida(`Lo que le debemos ($ ${fmt(deudas)}) y lo que nos debe ($ ${fmt(creditos)}) tienen que sumar lo mismo`);
        }
        for (const m of mitades) {
          if (Math.abs(Number(m.importe) - deudas) > 0.005) await m.update({ importe: deudas }, { transaction: t });
          for (const x of lados[m.sentido]) await CancelacionImputacion.create({ cancelacion_id: m.id, ...x }, { transaction: t });
        }
        return { importe: deudas };
      }
      const nuevo = total(lados[c.sentido]);
      if (Math.abs(nuevo - Number(c.importe)) > 0.005) {
        throw new ImputacionInvalida(
          `Lo elegido suma $ ${fmt(nuevo)} y ${c.sentido === "pagamos" ? "se devolvió" : "se cobró"} $ ${fmt(c.importe)}: ` +
          "tiene que dar lo mismo, porque la plata que se movió no cambia."
        );
      }
      for (const x of lados[c.sentido]) await CancelacionImputacion.create({ cancelacion_id: c.id, ...x }, { transaction: t });
      return { importe: Number(c.importe) };
    });
    res.json({ message: "Listo", ...resultado });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (err instanceof ImputacionInvalida) return res.status(400).json({ message: err.message });
    console.error(err);
    res.status(500).json({ message: "Error al cambiar a qué deudas va" });
  }
});

// ── DELETE /api/cuentas-relacionadas/cancelaciones/:cid ──────────────────
// Se lleva el cheque que había emitido, si lo hubo. Una compensación se borra
// entera: sus dos mitades.
router.delete("/cancelaciones/:cid", authMiddleware, soloAdmin, async (req, res) => {
  try {
    const c = await CancelacionRelacionada.findByPk(req.params.cid);
    if (!c) return res.status(404).json({ message: "No encontrado" });
    // Un cheque ya debitado es plata que salió en su débito: borrarlo desde
    // acá lo sacaba del flujo de ese mes sin mirar si estaba cerrado.
    const cheque = c.cheque_id ? await Cheque.findByPk(c.cheque_id) : null;
    if (cheque?.estado === "pagado") {
      return res.status(400).json({ message: "El cheque de esta devolución ya se debitó: esa plata salió. Si fue un error, primero volvelo a pendiente en Cheques." });
    }
    await sequelize.transaction(async (t) => {
      await verificarPeriodo(c.fecha, t, "el movimiento cae en ese mes");
      await CancelacionImputacion.destroy({ where: { cancelacion_id: c.id }, transaction: t });
      if (c.cheque_id) await Cheque.destroy({ where: { id: c.cheque_id }, transaction: t });
      await c.destroy({ transaction: t });
      if (c.compensa_con_id) {
        await CancelacionImputacion.destroy({ where: { cancelacion_id: c.compensa_con_id }, transaction: t });
        await CancelacionRelacionada.destroy({ where: { id: c.compensa_con_id }, transaction: t });
      }
    });
    res.json({ message: "Eliminado" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al eliminar" });
  }
});

export default router;
