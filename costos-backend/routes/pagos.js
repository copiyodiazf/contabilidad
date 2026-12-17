// Pagos: registrar que salió plata, y contra qué comprobante(s) va.
//
// Lo que esto habilita y antes era imposible:
//   · pagar una factura en cuotas, en meses distintos
//   · un cheque que paga dos facturas
//   · ver qué facturas están impagas (= la cuenta corriente del proveedor)
//   · registrar que pagó un tercero por nosotros

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import Pago, { MEDIOS_PAGO } from "../models/Pago.js";
import { fijarDeudaDePago, quitarDeudaDelPago, OtraEmpresaError } from "../utils/pagosDeOtraEmpresa.js";
import { responderSiDeudaConDevoluciones } from "../utils/deudaConDevoluciones.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import Caja from "../models/Caja.js";
import { verificarSaldoDeCaja, CajaError, MARCA_CAJA } from "../utils/cajas.js";
import PagoImputacion from "../models/PagoImputacion.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Obra from "../models/Obra.js";
import Cheque from "../models/Cheque.js";
import Usuario from "../models/Usuario.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { esFecha, esFechaNoFutura, esMonto, enLista, validar, soloCampos } from "../utils/validacion.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { pasaMasDeUnCentavo,
  imputacionesDe, calcularSaldo, ImputacionExcedidaError, responderSiImputacionExcedida,
  enChequesPendientes, MEDIOS_CONTADO, verificarQueNoExcede, responderSiExceso,
  partesContadoDe, resumirContado,
} from "../utils/pagos.js";
import { propagarAlGrupo, estaAnulado, pagaConCheques, recalcularMontoDeGasto } from "../utils/cheques.js";
import FacturaGasto from "../models/FacturaGasto.js";
import { registrarPagosDeCheque, anularPagosDeCheque } from "../utils/pagosDeCheques.js";
import Socio from "../models/Socio.js";
import UsoSaldoAFavor from "../models/UsoSaldoAFavor.js";
import { claveProveedor, disponibleDe, verificarQueAlcanza, responderSiSaldoAFavor } from "../utils/saldoAFavor.js";
import { MONEDAS, esDolar, responderSiMoneda } from "../utils/moneda.js";
import { verificarRendicionElegible, RendicionError } from "../utils/rendiciones.js";
import {
  registrarMovimientosDePago, sincronizarMovimientosDePago, quitarMovimientosDePago,
} from "../utils/pagosDeSocios.js";

// Un pago con cheque_id y el cheque son la misma plata: si el pago está
// confirmado, el cheque está pagado; si no, el cheque vuelve a pendiente.
async function sincronizarChequeDelPago(pago, { transaction, usuarioId }) {
  if (!pago.cheque_id) return;
  const ch = await Cheque.findByPk(pago.cheque_id, { transaction });
  if (!ch || estaAnulado(ch)) return;

  if (pago.estado === "confirmado") {
    if (ch.estado !== "pagado" || String(ch.fecha_pago || "").slice(0, 10) !== String(pago.fecha).slice(0, 10)) {
      const datos = { estado: "pagado", fecha_pago: pago.fecha };
      await ch.update(datos, { transaction });
      await propagarAlGrupo(ch, datos, transaction);
    }
    // Las otras facturas que paga el mismo cheque también quedan pagadas.
    await registrarPagosDeCheque(ch, { fecha: pago.fecha, transaction, usuarioId, excluirPagoId: pago.id });
  } else if (ch.estado === "pagado") {
    const datos = { estado: "pendiente", fecha_pago: null };
    await ch.update(datos, { transaction });
    await propagarAlGrupo(ch, datos, transaction);
    await anularPagosDeCheque(ch, { transaction, excluirPagoId: pago.id });
  }
}

const router = express.Router();

const ESTADOS = ["previsto", "confirmado", "anulado"];
const CAMPOS_EDITABLES = [
  "fecha", "medio", "estado", "banco", "referencia",
  "pagado_por_tercero", "tercero", "observaciones",
];

const incluirPago = [
  { model: Cheque, as: "cheque", required: false },
  { model: Caja, as: "caja", required: false, attributes: ["id", "nombre"] },
  { model: Usuario, as: "creadoPor", required: false, attributes: ["id", "nombre"] },
  {
    model: PagoImputacion, as: "imputaciones", required: false,
    include: [
      { model: Gasto, as: "gasto", required: false, include: [{ model: Obra, as: "obra", required: false }] },
      { model: GastoAdministrativo, as: "gastoAdmin", required: false },
    ],
  },
];

// Lo que dicen las facturas de un gasto, que es su techo: por más medios de
// pago que se sumen, el gasto no puede terminar valiendo más que lo facturado.
// Sin facturas cargadas no hay techo (el gasto vale lo que se pagó).
async function topeDeFacturas(gasto_id, transaction) {
  const facturas = await FacturaGasto.findAll({ where: { gasto_id }, transaction });
  if (!facturas.length) return null;
  const total = facturas.reduce((s, f) => s + (f.clase === "nota_credito" ? -1 : 1) * Number(f.monto_total || 0), 0);
  return Math.round(total * 100) / 100;
}

// Trae el comprobante (de obra o administrativo) al que apunta una imputación.
async function traerComprobante({ gasto_id, gasto_admin_id }, transaction) {
  if (gasto_id) {
    const g = await Gasto.findByPk(gasto_id, { transaction });
    return g && {
      modelo: g, monto: g.monto_total, descripcion: g.descripcion, fecha: g.fecha, campo: "gasto_id",
      conCheques: pagaConCheques(g.forma_pago),
      moneda: g.moneda || "ARS", tipo_cambio: g.tipo_cambio,
    };
  }
  if (gasto_admin_id) {
    const g = await GastoAdministrativo.findByPk(gasto_admin_id, { transaction });
    return g && {
      modelo: g, monto: g.monto, descripcion: g.descripcion, fecha: g.fecha, campo: "gasto_admin_id",
      moneda: g.moneda || "ARS", tipo_cambio: g.tipo_cambio,
    };
  }
  return null;
}

// ── GET /api/pagos ───────────────────────────────────────────────────────
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { fecha_desde, fecha_hasta, medio, estado, tercero } = req.query;
    const where = {};
    if (medio) where.medio = medio;
    if (estado) where.estado = estado;
    if (String(tercero) === "true") where.pagado_por_tercero = true;
    if (fecha_desde || fecha_hasta) {
      where.fecha = {};
      if (fecha_desde) where.fecha[Op.gte] = fecha_desde;
      if (fecha_hasta) where.fecha[Op.lte] = fecha_hasta;
    }

    const pagos = await Pago.findAll({ where, include: incluirPago, order: [["fecha", "DESC"], ["id", "DESC"]] });

    // Los dos totales que importan, con el mismo criterio que usa el resto.
    const vigentes = pagos.filter((p) => p.estado !== "anulado");
    res.json({
      pagos,
      total_comprometido: vigentes.reduce((s, p) => s + Number(p.importe), 0),
      total_salido: vigentes.filter((p) => p.estado === "confirmado").reduce((s, p) => s + Number(p.importe), 0),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener los pagos" });
  }
});

// ── GET /api/pagos/comprobante/:tipo/:id — pagos y saldo de un comprobante ─
router.get("/comprobante/:tipo/:id", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { tipo, id } = req.params;
    if (!enLista(tipo, ["gasto", "gasto-admin"])) {
      return res.status(400).json({ message: "Tipo de comprobante inválido" });
    }
    const duenio = tipo === "gasto" ? { gasto_id: id } : { gasto_admin_id: id };
    const comp = await traerComprobante(tipo === "gasto" ? { gasto_id: id } : { gasto_admin_id: id });
    if (!comp) return res.status(404).json({ message: "Comprobante no encontrado" });

    const imputaciones = await imputacionesDe(duenio);
    const saldo = calcularSaldo(comp.monto, imputaciones);
    // Lo que se puede pagar todavía descuenta los cheques entregados sin
    // debitar: la pantalla de pago propone ese máximo.
    const enCheques = await enChequesPendientes(duenio);
    // Los cheques sin debitar, uno por uno: la pantalla de pago los ofrece
    // para marcar el que se debitó. Sin esto la contadora cargaba el débito
    // como un pago nuevo y el sistema se lo rechazaba (lo contaba dos veces),
    // sin decirle dónde se hacía.
    const chequesPendientes = (await Cheque.findAll({
      where: { ...duenio, estado: "pendiente" }, order: [["fecha_vencimiento", "ASC"]],
    })).map((c) => ({
      id: c.id, numero: c.numero, banco: c.banco || null,
      fecha_vencimiento: String(c.fecha_vencimiento).slice(0, 10), importe: Number(c.importe),
    }));
    res.json({
      comprobante: {
        descripcion: comp.descripcion, fecha: comp.fecha, monto: comp.monto,
        moneda: comp.moneda, tipo_cambio: comp.tipo_cambio != null ? Number(comp.tipo_cambio) : null,
        monto_moneda: comp.modelo.monto_moneda != null ? Number(comp.modelo.monto_moneda) : null,
      },
      saldo: {
        ...saldo,
        en_cheques: enCheques,
        disponible: Math.max(0, Math.round((saldo.disponible - enCheques) * 100) / 100),
      },
      imputaciones,
      cheques_pendientes: chequesPendientes,
      // Lo que el proveedor tiene a favor de la empresa (utils/saldoAFavor.js):
      // la pantalla de pago lo ofrece como medio.
      saldo_a_favor_proveedor: {
        proveedor: comp.modelo.proveedor || null,
        disponible: await disponibleDe({ cuit: comp.modelo.cuit, proveedor: comp.modelo.proveedor }),
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener los pagos del comprobante" });
  }
});

// ── GET /api/pagos/deuda — comprobantes impagos (cuenta corriente) ────────
router.get("/deuda", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { proveedor, obra_id } = req.query;
    const where = {};
    if (proveedor) where.proveedor = { [Op.like]: `%${String(proveedor).trim()}%` };
    if (obra_id) where.obra_id = obra_id;

    const gastos = await Gasto.findAll({
      where, include: [{ model: Obra, as: "obra", required: false }], order: [["fecha", "ASC"]],
    });
    const admin = proveedor || obra_id
      ? (obra_id ? [] : await GastoAdministrativo.findAll({ where: { proveedor: where.proveedor }, order: [["fecha", "ASC"]] }))
      : await GastoAdministrativo.findAll({ order: [["fecha", "ASC"]] });

    const { saldosDe } = await import("../utils/pagos.js");
    const impGastos = await saldosDe("gasto_id", gastos.map((g) => g.id));
    const impAdmin = await saldosDe("gasto_admin_id", admin.map((g) => g.id));

    const filas = [];
    for (const g of gastos) {
      const s = calcularSaldo(g.monto_total, impGastos.get(g.id) || []);
      if (!s.esta_pagado) {
        filas.push({
          tipo: "gasto", id: g.id, fecha: g.fecha, descripcion: g.descripcion,
          proveedor: g.proveedor, nro_comprobante: g.nro_comprobante,
          obra: g.obra?.nombre || null, ...s,
        });
      }
    }
    for (const g of admin) {
      const s = calcularSaldo(g.monto, impAdmin.get(g.id) || []);
      if (!s.esta_pagado) {
        filas.push({
          tipo: "gasto_admin", id: g.id, fecha: g.fecha, descripcion: g.descripcion,
          proveedor: g.proveedor, nro_comprobante: g.nro_comprobante, obra: null, ...s,
        });
      }
    }

    filas.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));

    // Agrupado por proveedor: es como la contadora mira una cuenta corriente.
    const porProveedor = {};
    for (const f of filas) {
      const p = f.proveedor || "(sin proveedor)";
      porProveedor[p] = porProveedor[p] || { proveedor: p, comprobantes: 0, deuda: 0 };
      porProveedor[p].comprobantes++;
      porProveedor[p].deuda += f.saldo;
    }

    res.json({
      comprobantes: filas,
      por_proveedor: Object.values(porProveedor).sort((a, b) => b.deuda - a.deuda),
      deuda_total: filas.reduce((s, f) => s + f.saldo, 0),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al calcular la deuda" });
  }
});

// ── POST /api/pagos ──────────────────────────────────────────────────────
// body: { fecha, medio, importe?, estado?, cheque_id?, banco?, referencia?,
//         pagado_por_tercero?, tercero?, observaciones?,
//         imputaciones: [{ gasto_id | gasto_admin_id, importe }] }
router.post("/", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const b = req.body;
    const imputaciones = Array.isArray(b.imputaciones) ? b.imputaciones : [];

    // Lo pagó otra empresa de la lista (Falube, una UTE): la deuda con ella se
    // registra junto con el pago (utils/pagosDeOtraEmpresa.js). Antes había
    // que escribir el nombre y después ir a cargar la deuda aparte.
    const cuentaQuePago = b.cuenta_relacionada_id ? await CuentaRelacionada.findByPk(Number(b.cuenta_relacionada_id)) : null;
    if (b.cuenta_relacionada_id && !cuentaQuePago) return res.status(404).json({ message: "La empresa elegida no existe en Cuentas con otras empresas." });
    if (cuentaQuePago) {
      if (b.socio_id || b.cheque_id || b.medio === "saldo_a_favor") {
        return res.status(400).json({ message: "Si lo pagó otra empresa, no es un socio, ni un cheque del gasto, ni el saldo a favor." });
      }
      b.pagado_por_tercero = true;
      b.tercero = cuentaQuePago.nombre;
    }
    // Se pagó con la plata que tenía un socio en su caja (utils/cajas.js): sale
    // de esa caja en efectivo, en pesos y ya pagado, y la caja tiene que alcanzar.
    // Lo que puso él de su bolsillo es otro pago, "lo pagó el socio".
    const caja = b.caja_id ? await Caja.findByPk(Number(b.caja_id)) : null;
    if (b.caja_id && !caja) return res.status(404).json({ message: "La caja elegida no existe." });
    if (caja) {
      if (b.socio_id || b.cheque_id || cuentaQuePago || b.pagado_por_tercero || b.medio === "saldo_a_favor"
          || esDolar(String(b.moneda || "").toUpperCase()) || b.estado === "previsto") {
        return res.status(400).json({
          message: "Lo que se paga desde la caja de un socio sale de esa caja, en pesos y ya pagado: no es un cheque, ni lo que puso el socio de su bolsillo, ni lo que pagó otra empresa.",
        });
      }
      if (!caja.activa) return res.status(400).json({ message: `La ${caja.nombre} está cerrada: no se pagan gastos nuevos desde ella.` });
      b.medio = "efectivo";
    }

    if (!validar(res, [
      [esFecha(b.fecha), "Fecha inválida"],
      // Un pago ya ocurrió o va a ocurrir; si es futuro, es "previsto".
      [b.estado === "previsto" || esFechaNoFutura(b.fecha), "Un pago confirmado no puede tener fecha futura. Si todavía no salió, marcalo como previsto."],
      [enLista(b.medio, MEDIOS_PAGO), "Medio de pago inválido"],
      [b.estado === undefined || enLista(b.estado, ESTADOS), "Estado de pago inválido"],
      [imputaciones.length > 0, "Un pago tiene que cancelar al menos un comprobante"],
      [imputaciones.every((i) => esMonto(i.importe) || esMonto(i.importe_moneda)), "Cada imputación necesita un importe mayor a 0"],
      [!b.moneda || enLista(String(b.moneda).toUpperCase(), MONEDAS), "Moneda inválida: pesos o dólares."],
      [!esDolar(String(b.moneda || "").toUpperCase()) || Number(b.tipo_cambio) > 0, "Un pago en dólares necesita el tipo de cambio del día."],
      [imputaciones.every((i) => i.gasto_id || i.gasto_admin_id), "Cada imputación tiene que apuntar a un comprobante"],
      [!b.pagado_por_tercero || b.socio_id || String(b.tercero || "").trim().length > 0, "Si lo pagó un tercero, decí quién"],
    ])) return;

    // Lo pagó un socio: queda a su favor en Socios.
    const socio = b.socio_id ? await Socio.findByPk(Number(b.socio_id)) : null;
    if (b.socio_id && !socio) return res.status(404).json({ message: "El socio no existe" });
    if (socio && b.cheque_id) return res.status(400).json({ message: "Un cheque del gasto es de la empresa: no lo pagó el socio." });
    // Lo pagó un socio y vino en el folio de una rendición de caja: la
    // rendición tiene que ser de ese socio y estar abierta (utils/rendiciones.js).
    const rendicion = socio && b.rendicion_id ? await verificarRendicionElegible(b.rendicion_id, socio.id) : null;

    // Cada imputación: cuánto cancela del comprobante (en pesos al cambio del
    // comprobante) y cuánto sale de verdad. Contra una factura en dólares se
    // cancelan dólares: los pesos que salen son esos dólares al cambio del día
    // del pago, y la diferencia con el cambio de la factura es diferencia de
    // cambio (utils/moneda.js). Contra una en pesos, las dos cosas son lo mismo.
    const monedaPago = b.moneda ? String(b.moneda).toUpperCase() : "ARS";
    const tcPago = Number(b.tipo_cambio) > 0 ? Math.round(Number(b.tipo_cambio) * 10000) / 10000 : null;
    const r2p = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
    const plan = [];
    for (const imp of imputaciones) {
      const duenio = imp.gasto_id ? { gasto_id: imp.gasto_id } : { gasto_admin_id: imp.gasto_admin_id };
      const c = await traerComprobante(duenio);
      if (c && esDolar(c.moneda) && Number(c.tipo_cambio) > 0) {
        if (!tcPago) return res.status(400).json({ message: `"${c.descripcion}" es en dólares: falta el tipo de cambio del día del pago.` });
        if (b.cheque_id) return res.status(400).json({ message: "Un gasto en dólares se paga con su cheque marcándolo como debitado (Registrar pago o Cheques)." });
        const usd = esMonto(imp.importe_moneda) ? r2p(imp.importe_moneda) : r2p(Number(imp.importe) / tcPago);
        const cancela = r2p(usd * Number(c.tipo_cambio));
        const sale = r2p(usd * tcPago);
        plan.push({ cancela, sale, usd, diferencia: r2p(sale - cancela) });
      } else {
        const pesos = r2p(imp.importe);
        plan.push({ cancela: pesos, sale: pesos, usd: esDolar(monedaPago) && tcPago ? r2p(pesos / tcPago) : null, diferencia: 0 });
      }
    }
    const hayDolares = plan.some((x) => x.diferencia !== 0 || (x.usd && x.cancela !== x.sale));

    // El importe del pago es la suma de lo que sale, salvo que lo manden
    // explícito (caso: un cheque que paga dos facturas y sobra vuelto).
    const sumaImputada = r2p(plan.reduce((s, x) => s + x.sale, 0));
    const importe = b.importe !== undefined && !hayDolares ? Number(b.importe) : sumaImputada;
    if (!validar(res, [
      [esMonto(importe), "El importe debe ser un número mayor a 0"],
      [importe + 0.01 >= sumaImputada, `Se está imputando $${sumaImputada.toLocaleString("es-AR")} pero el pago es de $${importe.toLocaleString("es-AR")}`],
      [!b.cheque_id || b.estado === undefined || b.estado === "confirmado",
        "El pago con un cheque del gasto se registra cuando el cheque se debita: va confirmado"],
    ])) return;

    // Pagar con uno de los cheques del gasto: tiene que ser de un gasto de los
    // que se pagan, y no puede estar ya pagado ni anulado.
    if (b.cheque_id) {
      const ch = await Cheque.findByPk(b.cheque_id);
      if (!ch) return res.status(404).json({ message: "El cheque no existe" });
      if (estaAnulado(ch)) return res.status(400).json({ message: `El cheque N° ${ch.numero} está anulado` });
      if (ch.estado === "pagado") return res.status(409).json({ message: `El cheque N° ${ch.numero} ya figura pagado` });
      const esDeEsteGasto = imputaciones.some((i) =>
        (i.gasto_id && Number(i.gasto_id) === ch.gasto_id) || (i.gasto_admin_id && Number(i.gasto_admin_id) === ch.gasto_admin_id));
      if (!esDeEsteGasto) return res.status(400).json({ message: `El cheque N° ${ch.numero} no es de este gasto` });
    }

    // Pagar con el saldo a favor que el proveedor ya tiene de la empresa
    // (utils/saldoAFavor.js): no sale plata, se usa lo que se le pagó de más en
    // otra factura. Tiene que ser del mismo proveedor, en pesos, y alcanzar.
    let proveedorDelSaldo = null;
    if (b.medio === "saldo_a_favor") {
      if (b.cheque_id || socio || b.pagado_por_tercero || esDolar(monedaPago) || b.estado === "previsto" || b.ampliar_gasto) {
        return res.status(400).json({ message: "El saldo a favor con el proveedor se usa solo: en pesos, confirmado, sin cheque ni socio." });
      }
      const comps = [];
      for (const imp of imputaciones) {
        comps.push(await traerComprobante(imp.gasto_id ? { gasto_id: imp.gasto_id } : { gasto_admin_id: imp.gasto_admin_id }));
      }
      const claves = new Set(comps.map((c) => (c ? claveProveedor({ cuit: c.modelo.cuit, proveedor: c.modelo.proveedor }) : null)));
      if (claves.size !== 1 || claves.has(null)) {
        return res.status(400).json({ message: "El saldo a favor es con un proveedor: las facturas que se pagan tienen que ser suyas (con su nombre o su CUIT)." });
      }
      proveedorDelSaldo = { cuit: comps[0].modelo.cuit, proveedor: comps[0].modelo.proveedor };
      const disponible = await disponibleDe(proveedorDelSaldo);
      if (pasaMasDeUnCentavo(importe, disponible)) {
        const $ = (n) => `$${Number(n).toLocaleString("es-AR", { minimumFractionDigits: 2 })}`;
        return res.status(400).json({
          message: `${proveedorDelSaldo.proveedor || "El proveedor"} tiene ${$(disponible)} a favor de la empresa: no alcanza para ${$(importe)}.`,
        });
      }
    }

    const creado = await sequelize.transaction(async (t) => {
      // Cada comprobante que se paga, bloqueado hasta que termine: dos pagos
      // a la misma factura al mismo tiempo (dos contadoras, o las dos mitades
      // de la pantalla dividida) leían el mismo saldo y pasaban los dos la
      // regla de oro (auditoría del 19/11/2026). En orden de id, así dos pagos
      // a las mismas facturas no se traban entre sí.
      const idsDe = (campo) => [...new Set(imputaciones.map((i) => Number(i[campo])).filter(Boolean))].sort((x, y) => x - y);
      for (const id of idsDe("gasto_id")) await Gasto.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
      for (const id of idsDe("gasto_admin_id")) await GastoAdministrativo.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
      // El pago cae en el mes de su fecha: si ese mes está cerrado, no va.
      await verificarPeriodo(b.fecha, t, "el pago cae en ese mes");

      const pago = await Pago.create({
        fecha: b.fecha,
        medio: b.medio,
        importe,
        estado: b.cheque_id ? "confirmado" : (b.estado || "confirmado"),
        cheque_id: b.cheque_id || null,
        banco: b.banco || null,
        referencia: b.referencia || null,
        moneda: monedaPago,
        importe_moneda: esDolar(monedaPago) ? r2p(importe / tcPago) : null,
        tipo_cambio: tcPago,
        pagado_por_tercero: !!(b.pagado_por_tercero || socio),
        tercero: socio ? socio.nombre : (b.pagado_por_tercero ? b.tercero : null),
        socio_id: socio?.id || null,
        rendicion_id: rendicion?.id || null,
        caja_id: caja?.id || null,
        observaciones: b.observaciones || null,
        creado_por_id: req.user?.id ?? null,
        origen: "manual",
      }, { transaction: t });

      // Los gastos de obra que esta transferencia agranda (pago mixto).
      const ampliados = new Set();
      for (const [n, imp] of imputaciones.entries()) {
        // Lo que cancela del comprobante: es lo que se controla contra lo que debe.
        const { cancela, usd, diferencia } = plan[n];
        const duenio = imp.gasto_id ? { gasto_id: imp.gasto_id } : { gasto_admin_id: imp.gasto_admin_id };
        const comp = await traerComprobante(duenio, t);
        if (!comp) throw Object.assign(new Error("El comprobante que se quiere pagar no existe"), { status: 404 });

        // No se puede imputar más de lo que queda por pagar. Sin este freno,
        // un pago cargado dos veces deja la factura "sobrepagada" y nadie se
        // entera hasta que no cierra la cuenta del proveedor.
        const yaImputado = await imputacionesDe(duenio, t);
        // Contra lo DISPONIBLE (lo no cubierto por otro pago vivo, confirmado
        // o previsto): así un cheque ya comprometido no se paga dos veces.
        const saldo = calcularSaldo(comp.monto, yaImputado);
        // Los cheques ya entregados por este comprobante también lo pagan,
        // aunque todavía no se debitaron: una transferencia "encima" de un
        // echeq que ya cubre todo haría salir más plata de la que se debe.
        // (El cheque con el que se paga ahora no cuenta contra sí mismo.)
        const enCheques = await enChequesPendientes(duenio, { excluirChequeId: b.cheque_id, transaction: t });
        const disponible = saldo.disponible - enCheques;
        if (pasaMasDeUnCentavo(cancela, disponible)) {
          // Un gasto de obra que se paga con cheques vale lo que se entregó:
          // sus cheques más lo que se pagó en el momento. Si ahora se paga otra
          // parte por transferencia (el 30% en dos transferencias, o una que se
          // olvidaron de cargar), esa plata es una parte más del gasto y el
          // gasto crece con ella. Como también podría ser el mismo pago cargado
          // dos veces, no se hace solo: hay que pedirlo (ampliar_gasto), y
          // nunca por encima de lo que dicen las facturas.
          const ampliable = comp.conCheques && !b.cheque_id && MEDIOS_CONTADO.includes(b.medio);
          const tope = ampliable ? await topeDeFacturas(comp.modelo.id, t) : null;
          const margen = tope === null ? Infinity : tope - (saldo.cubierto + enCheques);
          if (!ampliable || !b.ampliar_gasto || pasaMasDeUnCentavo(cancela, margen)) {
            throw new ImputacionExcedidaError({
              descripcion: comp.descripcion, saldo: Math.max(0, ampliable && b.ampliar_gasto ? margen : disponible),
              intento: cancela, enCheques,
              ampliable: ampliable && !b.ampliar_gasto && margen > 0.01,
            });
          }
          ampliados.add(comp.modelo.id);
        }

        await PagoImputacion.create({
          pago_id: pago.id, ...duenio, importe: cancela,
          importe_moneda: usd, diferencia_cambio: diferencia,
        }, { transaction: t });
      }

      // Lo que se pagó en el momento pasa a ser parte del gasto: vale sus
      // cheques más esto. El pago queda marcado como parte del gasto (origen
      // "contado"), que es lo que hace que cuente para su monto.
      if (ampliados.size) {
        await pago.update({ origen: "contado" }, { transaction: t });
        for (const id of ampliados) await recalcularMontoDeGasto(id, t);
      }
      // Lo que se usó del saldo a favor con el proveedor.
      if (proveedorDelSaldo) {
        await UsoSaldoAFavor.create({
          tipo: "aplicado", proveedor: proveedorDelSaldo.proveedor || null, cuit: proveedorDelSaldo.cuit || null,
          fecha: b.fecha, importe, pago_id: pago.id, observaciones: b.observaciones || null,
          creado_por_id: req.user?.id ?? null,
        }, { transaction: t });
        await verificarQueAlcanza([proveedorDelSaldo], t);
      }
      // Si se pagó con un cheque del gasto, el cheque queda pagado.
      await sincronizarChequeDelPago(pago, { transaction: t, usuarioId: req.user?.id ?? null });
      // Si lo pagó un socio, la empresa le queda debiendo.
      await registrarMovimientosDePago(pago, { descripcion: b.observaciones || null, transaction: t });
      // Si lo pagó otra empresa de la lista, le quedamos debiendo.
      if (cuentaQuePago) {
        const una = imputaciones.length === 1 ? imputaciones[0] : null;
        const duenio = una ? (una.gasto_id ? { gasto_id: una.gasto_id } : { gasto_admin_id: una.gasto_admin_id }) : {};
        const comp = una ? await traerComprobante(duenio, t) : null;
        await fijarDeudaDePago({
          pago, cuenta: cuentaQuePago, duenio,
          descripcion: comp?.descripcion || b.observaciones || `${imputaciones.length} comprobantes`, usuarioId: req.user?.id ?? null, transaction: t,
        });
      }
      if (caja) await verificarSaldoDeCaja(caja.id, { transaction: t });

      return pago;
    });

    res.status(201).json(await Pago.findByPk(creado.id, { include: incluirPago }));
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiMoneda(res, err)) return;
    if (err instanceof RendicionError || err instanceof OtraEmpresaError || err instanceof CajaError) return res.status(400).json({ message: err.message });
    if (responderSiImputacionExcedida(res, err)) return;
    if (responderSiSaldoAFavor(res, err)) return;
    if (err.status === 404) return res.status(404).json({ message: err.message });
    console.error(err);
    res.status(500).json({ message: "Error al registrar el pago" });
  }
});

// Los gastos a los que un pago les imputa (de obra y de la oficina).
async function gastosDelPago(pagoId, transaction) {
  const imps = await PagoImputacion.findAll({ where: { pago_id: pagoId }, attributes: ["gasto_id", "gasto_admin_id"], raw: true, transaction });
  return { gastos: [...new Set(imps.map((i) => i.gasto_id).filter(Boolean))], admin: [...new Set(imps.map((i) => i.gasto_admin_id).filter(Boolean))] };
}

// Un pago hecho en el momento (origen "contado") es parte del gasto: anularlo
// o borrarlo baja lo que el gasto vale si se paga con cheques, y cambia lo que
// dice tener pagado en el momento. Antes eso último quedaba viejo: al borrar
// la transferencia desde Pagos del gasto, el gasto seguía diciendo "pagado en
// el momento: $ 125.450", el costo del mes la seguía contando, y al corregirlo
// «Ya está pagado» la volvía a cargar (Falube, 16/12/2026). Se llama después
// de tocar el pago.
async function refrescarGastosDelPago({ gastos = [], admin = [] }, transaction) {
  for (const id of gastos) {
    const g = await Gasto.findByPk(id, { transaction });
    if (!g) continue;
    if (pagaConCheques(g.forma_pago)) await recalcularMontoDeGasto(g.id, transaction);
    const { monto, medio } = resumirContado(await partesContadoDe({ gasto_id: id }, transaction));
    await g.reload({ transaction });
    await g.update({ monto_contado: monto || null, medio_contado: monto ? medio : null }, { transaction });
  }
  for (const id of admin) {
    const g = await GastoAdministrativo.findByPk(id, { transaction });
    if (!g) continue;
    const { monto, medio } = resumirContado(await partesContadoDe({ gasto_admin_id: id }, transaction));
    await g.update({ monto_contado: monto || null, medio_contado: monto ? medio : null }, { transaction });
  }
}

// ── PUT /api/pagos/:id — datos del pago (no las imputaciones) ────────────
router.put("/:id", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const pago = await Pago.findByPk(req.params.id);
    if (!pago) return res.status(404).json({ message: "Pago no encontrado" });

    const datos = soloCampos(req.body, CAMPOS_EDITABLES);
    if (!validar(res, [
      [datos.fecha === undefined || esFecha(datos.fecha), "Fecha inválida"],
      [datos.medio === undefined || enLista(datos.medio, MEDIOS_PAGO), "Medio de pago inválido"],
      [datos.estado === undefined || enLista(datos.estado, ESTADOS), "Estado de pago inválido"],
      [!pago.caja_id || datos.medio === undefined || datos.medio === "efectivo", "Un pago desde la caja de un socio es en efectivo."],
    ])) return;
    // Usar el saldo a favor (o dejar de usarlo) cambia lo que el proveedor
    // tiene a favor: eso se hace borrando el pago y cargándolo de nuevo.
    const tocaSaldo = (pago.medio === "saldo_a_favor" || datos.medio === "saldo_a_favor") &&
      ((datos.medio !== undefined && datos.medio !== pago.medio) || (datos.estado !== undefined && datos.estado !== pago.estado) ||
       (datos.fecha !== undefined && String(datos.fecha) !== String(pago.fecha)));
    if (tocaSaldo) {
      return res.status(400).json({ message: "Un pago con el saldo a favor del proveedor no se modifica: se borra y se vuelve a cargar." });
    }

    await sequelize.transaction(async (t) => {
      // Las dos fechas: la que tenía y la que va a tener.
      await verificarPeriodo([pago.fecha, datos.fecha], t, "el pago cae en ese mes");
      await pago.update(datos, { transaction: t });
      // Anular (o volver a previsto) el pago de un cheque deja el cheque
      // pendiente; confirmarlo lo deja pagado.
      if (datos.estado !== undefined || datos.fecha !== undefined) {
        await sincronizarChequeDelPago(pago, { transaction: t, usuarioId: req.user?.id ?? null });
        await sincronizarMovimientosDePago(pago, { transaction: t });
      }
      if (pago.origen === "contado") await refrescarGastosDelPago(await gastosDelPago(pago.id, t), t);
      if (pago.caja_id) await verificarSaldoDeCaja(pago.caja_id, { transaction: t });
    });

    res.json(await Pago.findByPk(pago.id, { include: incluirPago }));
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (err instanceof CajaError) return res.status(400).json({ message: err.message });
    console.error(err);
    res.status(500).json({ message: "Error al actualizar el pago" });
  }
});

// ── PUT /api/pagos/:id/importe — corregir cuánto se pagó ────────────────
// Una póliza cargada como pagada por el bruto cuando la aseguradora debitó el
// neto (con la nota de crédito ya descontada): no había pantalla para
// corregir el pago, y al cargar la nota de crédito el sistema tomaba la
// diferencia como pagada de más. Se corrige un pago que cancela un solo
// comprobante, en pesos. El débito de un cheque, lo pagado en el alta del
// gasto, el sueldo pagado al registrarlo y lo pagado con saldo a favor se
// corrigen desde donde se cargaron.
router.put("/:id/importe", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const pago = await Pago.findByPk(req.params.id);
    if (!pago) return res.status(404).json({ message: "Pago no encontrado" });
    const importe = Math.round(Number(req.body?.importe) * 100) / 100;
    if (!validar(res, [[esMonto(importe), "El importe tiene que ser mayor a 0."]])) return;
    const imps = await PagoImputacion.findAll({ where: { pago_id: pago.id } });
    if (imps.length !== 1) {
      return res.status(400).json({ message: "Este pago cancela varios comprobantes: se borra y se vuelve a cargar." });
    }
    const noSeCorrigeAca =
      pago.cheque_id ? "Es el débito de un cheque: se corrige desde el cheque."
      : pago.origen === "contado" ? "Se pagó al cargar el gasto: se corrige editando el gasto (Ya está pagado)."
      : pago.origen === "registro" ? "Es el pago de un sueldo al registrarlo: se corrige editando el sueldo."
      : pago.medio === "saldo_a_favor" ? "Se pagó con saldo a favor: se borra y se vuelve a cargar."
      : pago.socio_id ? "Lo pagó un socio: se borra y se vuelve a cargar."
      : pago.caja_id && pago.referencia === MARCA_CAJA ? "Se pagó desde una caja al cargar el gasto: se corrige editando el gasto."
      : pago.moneda === "USD" ? "Es un pago en dólares: se borra y se vuelve a cargar."
      : null;
    if (noSeCorrigeAca) return res.status(400).json({ message: noSeCorrigeAca });

    const imp = imps[0];
    const duenio = imp.gasto_id ? { gasto_id: imp.gasto_id } : { gasto_admin_id: imp.gasto_admin_id };
    await sequelize.transaction(async (t) => {
      await verificarPeriodo(pago.fecha, t, "el pago cae en ese mes");
      const comp = await traerComprobante(duenio, t);
      await imp.update({ importe }, { transaction: t });
      await pago.update({ importe }, { transaction: t });
      // Más de lo que vale el gasto, tampoco corrigiendo.
      await verificarQueNoExcede(duenio, { monto: comp.monto, transaction: t });
      if (pago.caja_id) await verificarSaldoDeCaja(pago.caja_id, { transaction: t });
    });
    res.json(await Pago.findByPk(pago.id, { include: incluirPago }));
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (err instanceof CajaError) return res.status(400).json({ message: err.message });
    if (responderSiExceso(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al corregir el pago" });
  }
});

// ── DELETE /api/pagos/:id ────────────────────────────────────────────────
router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const pago = await Pago.findByPk(req.params.id);
    if (!pago) return res.status(404).json({ message: "Pago no encontrado" });

    await sequelize.transaction(async (t) => {
      await verificarPeriodo(pago.fecha, t, "no se puede borrar un pago de un mes cerrado");
      // Las imputaciones se van con el pago: solas no significan nada.
      // Si era el pago de un cheque, el cheque vuelve a pendiente.
      if (pago.cheque_id) {
        await sincronizarChequeDelPago(
          { id: pago.id, cheque_id: pago.cheque_id, fecha: pago.fecha, estado: "anulado" },
          { transaction: t, usuarioId: req.user?.id ?? null }
        );
      }
      await quitarMovimientosDePago(pago.id, { transaction: t });
      await quitarDeudaDelPago(pago.id, { transaction: t });
      const eraParteDelGasto = pago.origen === "contado";
      const duenios = eraParteDelGasto ? await gastosDelPago(pago.id, t) : null;
      await PagoImputacion.destroy({ where: { pago_id: pago.id }, transaction: t });
      // Si usaba el saldo a favor con el proveedor, ese saldo vuelve a estar.
      await UsoSaldoAFavor.destroy({ where: { pago_id: pago.id }, transaction: t });
      await pago.destroy({ transaction: t });
      // Si era una parte pagada en el momento, el gasto vale eso menos (con
      // cheques) y deja de decir que la tiene.
      if (duenios) await refrescarGastosDelPago(duenios, t);
    });

    res.json({ message: "Pago eliminado" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiDeudaConDevoluciones(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al eliminar el pago" });
  }
});

export default router;
