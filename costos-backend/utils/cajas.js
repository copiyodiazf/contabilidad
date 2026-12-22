// La caja en poder de una persona: plata de la empresa que tiene un socio
// para ir pagando gastos (Dinero → Cajas de socios).
//
// La propuso la contadora de MDF (27/10/2026). A un socio se le dio plata, con
// una parte pagó gastos de un mes y el resto lo gastó el mes siguiente. Hasta
// ahora no había dónde dejar ese resto: se cargaba como un gasto "sin rendir"
// (que no era un gasto, y después se contaba otra vez con los gastos reales) o
// salía entero con el cheque, sin rubro, y el mes siguiente volvía a entrar
// como "Rendición de cheques" (así quedó la caja 34 de un tercero en Falube).
//
// Cómo funciona:
//   - lo que se le entrega (un cheque, que entra cuando se debita; una
//     transferencia o efectivo) NO es gasto: la plata cambia de lugar y sigue
//     siendo de la empresa. No mueve el saldo de caja del flujo;
//   - cada gasto que paga desde la caja SÍ es gasto, en su rubro y en su
//     fecha: es un pago confirmado con `caja_id`, en efectivo;
//   - lo que devuelve vuelve al banco: tampoco es ingreso;
//   - de la caja también puede salir un retiro de un socio o un préstamo a un
//     socio o a otra empresa (pedido de un socio, 30/10/2026). No son gasto: son el
//     movimiento de socio o el crédito de Deudas y créditos de siempre, con la
//     caja de donde salió (`caja_id`). El flujo los cuenta como salida, igual
//     que si hubieran salido del banco, y la caja baja;
//   - el saldo no se guarda: entregado − pagado − devuelto − retiros y
//     préstamos. Lo que tiene sin gastar al cierre de un mes es parte del saldo
//     de la empresa, y el flujo dice cuánto está en poder de cada uno.
//
// Si la caja no alcanza, lo que falta lo puso la persona: eso es "lo pagó el
// socio" (Registrar pago), y queda a su favor en Socios como siempre.

import { Op } from "sequelize";
import Caja from "../models/Caja.js";
import MovimientoCaja from "../models/MovimientoCaja.js";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import Cheque from "../models/Cheque.js";
import Socio from "../models/Socio.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Obra from "../models/Obra.js";
import MovimientoSocio, { PRESTAMO_AL_SOCIO } from "../models/MovimientoSocio.js";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import CancelacionImputacion from "../models/CancelacionImputacion.js";
import { sinDuenio } from "./chequesSinGasto.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

// Lo que sale de la caja sin ser gasto: a qué va la plata.
export const SALIDAS_CAJA = ["retiro", "prestamo_socio", "prestamo_empresa"];
// Los movimientos de socio que pueden salir de una caja.
const TIPOS_SOCIO_DESDE_CAJA = ["retiro", PRESTAMO_AL_SOCIO];
const pesos = (n) => `$${Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const vivo = (ch) => !["anulado", "rechazado"].includes(String(ch.estado || "").toLowerCase());

// Así se reconoce el pago que dejó el formulario del gasto ("¿Quién lo pagó?").
// Los de Registrar pago llevan la caja pero no esta marca: los maneja quien los cargó.
export const MARCA_CAJA = "Pagado desde la caja";

export class CajaError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export function responderSiCaja(res, err) {
  if (!(err instanceof CajaError)) return false;
  res.status(err.status).json({ message: err.message });
  return true;
}

// El día anterior a una fecha AAAA-MM-DD, a mano (Date corre un día según la zona).
function diaAnterior(f) {
  const [a, m, d] = String(f).slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d - 1)).toISOString().slice(0, 10);
}

// Los retiros y préstamos que salieron de la caja, hasta una fecha o en un rango.
async function retirosYPrestamos(cajaId, fecha, transaction) {
  const aSocios = await MovimientoSocio.sum("importe", {
    where: { caja_id: cajaId, tipo: { [Op.in]: TIPOS_SOCIO_DESDE_CAJA }, ...fecha }, transaction,
  });
  const aEmpresas = await ObligacionRelacionada.sum("importe", { where: { caja_id: cajaId, ...fecha }, transaction });
  return r2((aSocios || 0) + (aEmpresas || 0));
}

/**
 * Lo que tiene la caja a una fecha (inclusive; sin fecha, hoy y todo lo
 * cargado): lo entregado y los cheques ya debitados, menos lo pagado, lo
 * devuelto y los retiros y préstamos. Un cheque sin debitar todavía no es
 * plata en la caja.
 */
export async function saldoDeCaja(cajaId, { hasta = null, transaction } = {}) {
  const hastaF = (campo) => (hasta ? { [campo]: { [Op.lte]: hasta } } : {});
  const entregado = await MovimientoCaja.sum("importe", { where: { caja_id: cajaId, tipo: "entrega", ...hastaF("fecha") }, transaction });
  const devuelto = await MovimientoCaja.sum("importe", { where: { caja_id: cajaId, tipo: "devolucion", ...hastaF("fecha") }, transaction });
  const enCheques = await Cheque.sum("importe", {
    where: { caja_id: cajaId, estado: "pagado", fecha_pago: hasta ? { [Op.lte]: hasta } : { [Op.ne]: null } }, transaction,
  });
  const pagado = await Pago.sum("importe", { where: { caja_id: cajaId, estado: "confirmado", ...hastaF("fecha") }, transaction });
  const otros = await retirosYPrestamos(cajaId, hastaF("fecha"), transaction);
  return r2((entregado || 0) + (enCheques || 0) - (devuelto || 0) - (pagado || 0) - otros);
}

// Los cheques que se le dieron y todavía no se debitaron.
async function chequesPendientes(cajaId, transaction) {
  const cheques = await Cheque.findAll({ where: { caja_id: cajaId, estado: { [Op.ne]: "pagado" } }, order: [["fecha_vencimiento", "ASC"]], transaction });
  return cheques.filter(vivo);
}

/**
 * La caja alcanza para lo que se pagó desde ella. Cuenta también los cheques
 * que se le dieron y todavía no figuran debitados: la contadora carga los
 * gastos antes de conciliar el banco, y trabarla ahí no ayudaría.
 */
export async function verificarSaldoDeCaja(cajaId, { transaction } = {}) {
  const caja = await Caja.findByPk(cajaId, { transaction, paranoid: false });
  const saldo = await saldoDeCaja(cajaId, { transaction });
  const pendiente = r2((await chequesPendientes(cajaId, transaction)).reduce((s, c) => s + Number(c.importe), 0));
  const disponible = r2(saldo + pendiente);
  if (disponible < -0.01) {
    throw new CajaError(
      `La ${caja?.nombre || "caja"} no alcanza: le faltan ${pesos(-disponible)}` +
      (pendiente > 0 ? ` (ya contando ${pesos(pendiente)} en cheques que todavía no se debitaron)` : "") +
      ". Si lo que faltó lo puso la persona de su bolsillo, esa parte se carga como \"lo pagó el socio\" desde Registrar pago."
    );
  }
  return disponible;
}

/** La caja elegida para pagar: tiene que existir y estar abierta (cerrada, solo si ya pagaba eso). */
export async function cajaParaPagar(cajaId, { yaLaUsaba = false, transaction } = {}) {
  const caja = await Caja.findByPk(Number(cajaId), { transaction });
  if (!caja) throw new CajaError("La caja elegida no existe.");
  if (!caja.activa && !yaLaUsaba) throw new CajaError(`La ${caja.nombre} está cerrada: no se paga nada nuevo desde ella.`);
  return caja;
}

// Los pagos desde una caja que dejó el formulario del gasto.
async function pagosDesdeCajaDe(duenio, transaction) {
  const imps = await PagoImputacion.findAll({ where: duenio, transaction });
  if (!imps.length) return [];
  return Pago.findAll({
    where: {
      id: { [Op.in]: imps.map((i) => i.pago_id) }, caja_id: { [Op.ne]: null },
      referencia: MARCA_CAJA, estado: { [Op.ne]: "anulado" },
    },
    order: [["id", "ASC"]], transaction,
  });
}

/** La caja desde la que se pagó el gasto (o null). */
export async function cajaQuePagoElGasto(duenio, transaction) {
  return (await pagosDesdeCajaDe(duenio, transaction))[0]?.caja_id || null;
}

/** Para un listado: Map(id del comprobante → caja desde la que se pagó). */
export async function cajasQuePagaron(campo, ids, { transaction } = {}) {
  const salida = new Map();
  if (!ids.length) return salida;
  const imps = await PagoImputacion.findAll({ where: { [campo]: { [Op.in]: ids } }, attributes: ["pago_id", campo], transaction });
  if (!imps.length) return salida;
  const pagos = new Map((await Pago.findAll({
    where: { id: { [Op.in]: imps.map((i) => i.pago_id) }, caja_id: { [Op.ne]: null }, referencia: MARCA_CAJA, estado: { [Op.ne]: "anulado" } },
    attributes: ["id", "caja_id"], transaction,
  })).map((p) => [p.id, p.caja_id]));
  for (const i of imps) if (pagos.has(i.pago_id) && !salida.has(i[campo])) salida.set(i[campo], pagos.get(i.pago_id));
  return salida;
}

/** Las cajas de las que se pagó algo del gasto (cualquier pago), para revisarlas. */
export async function verificarCajasDelGasto(duenio, { transaction } = {}) {
  const imps = await PagoImputacion.findAll({ where: duenio, transaction });
  if (!imps.length) return;
  const pagos = await Pago.findAll({ where: { id: { [Op.in]: imps.map((i) => i.pago_id) }, caja_id: { [Op.ne]: null } }, transaction });
  for (const id of new Set(pagos.map((p) => p.caja_id))) await verificarSaldoDeCaja(id, { transaction });
}

/**
 * Desde el formulario del gasto: "se pagó desde la caja de …". Deja un único
 * pago desde esa caja por el total del gasto, en su fecha (o ninguno, si se
 * sacó la marca).
 */
export async function sincronizarPagoDesdeCaja({ duenio, cajaId, monto, fecha, usuarioId, transaction }) {
  const existentes = await pagosDesdeCajaDe(duenio, transaction);
  const id = cajaId ? Number(cajaId) : null;

  // Sacaron la marca, o eligieron otra caja: los pagos de antes se van.
  const quedan = id ? existentes.filter((p) => p.caja_id === id) : [];
  for (const p of existentes.filter((x) => !quedan.includes(x))) {
    await PagoImputacion.destroy({ where: { pago_id: p.id }, transaction });
    await p.destroy({ transaction });
  }
  if (!id) return null;

  const caja = await Caja.findByPk(id, { transaction });
  if (!caja) throw new CajaError("La caja elegida no existe.");
  if (!caja.activa && !quedan.length) throw new CajaError(`La ${caja.nombre} está cerrada: no se pagan gastos nuevos desde ella.`);
  const importe = r2(monto);
  if (!(importe > 0)) throw new CajaError("El gasto tiene que tener importe para pagarlo desde una caja.");

  let pago = quedan[0];
  for (const extra of quedan.slice(1)) {
    await PagoImputacion.destroy({ where: { pago_id: extra.id }, transaction });
    await extra.destroy({ transaction });
  }
  if (pago) {
    await pago.update({ fecha, importe }, { transaction });
    await PagoImputacion.update({ importe }, { where: { pago_id: pago.id }, transaction });
  } else {
    pago = await Pago.create({
      fecha, medio: "efectivo", importe, estado: "confirmado", caja_id: caja.id,
      pagado_por_tercero: false, referencia: MARCA_CAJA, creado_por_id: usuarioId || null, origen: "manual",
    }, { transaction });
    await PagoImputacion.create({ pago_id: pago.id, ...duenio, importe }, { transaction });
  }
  await verificarSaldoDeCaja(caja.id, { transaction });
  return pago;
}

/** Un cheque propio, sin gasto todavía, pasa a ser plata para la caja. */
export async function asignarCheque({ cajaId, chequeId, transaction }) {
  const caja = await Caja.findByPk(cajaId, { transaction });
  if (!caja) throw new CajaError("La caja no existe.", 404);
  const ch = await Cheque.findByPk(chequeId, { transaction });
  if (!ch) throw new CajaError("El cheque no existe.", 404);
  if (ch.caja_id === caja.id) return ch;
  if (ch.origen !== "propio") throw new CajaError(`El cheque N° ${ch.numero} es de un tercero: a una caja va un cheque de la empresa.`);
  if (!vivo(ch)) throw new CajaError(`El cheque N° ${ch.numero} está ${ch.estado}: no se le da a una caja.`);
  if (ch.caja_id) throw new CajaError(`El cheque N° ${ch.numero} ya es de otra caja.`);
  if (!sinDuenio(ch)) throw new CajaError(`El cheque N° ${ch.numero} ya paga un gasto u otra cosa: a una caja va un cheque emitido sin gasto.`);
  if (ch.grupo_id || Number(ch.importe_papel) > 0) {
    throw new CajaError(`El cheque N° ${ch.numero} paga también otros gastos: a una caja va un cheque entero.`);
  }
  await ch.update({ caja_id: caja.id }, { transaction });
  return ch;
}

/**
 * Un retiro o un préstamo pagado con la plata de la caja. Es el registro de
 * siempre —el retiro o el préstamo en Socios, el crédito en Deudas y
 * créditos— con la caja de donde salió: así cada pantalla lo ve como siempre,
 * el flujo lo cuenta como salida y la caja baja. Tiene que alcanzar.
 */
export async function sacarDeCaja({ caja, destino, socioId, cuentaId, fecha, importe, concepto, usuarioId, transaction, datosSocio = {} }) {
  const imp = r2(importe);
  const texto = String(concepto || "").trim();
  let creado;
  if (destino === "prestamo_empresa") {
    const cuenta = cuentaId ? await CuentaRelacionada.findByPk(Number(cuentaId), { transaction }) : null;
    if (!cuenta) throw new CajaError("Elegí la empresa a la que se le prestó.");
    creado = await ObligacionRelacionada.create({
      cuenta_id: cuenta.id, sentido: "nos_deben", fecha, tipo: "dinero", moneda: "ARS", importe: imp,
      concepto: (texto || `Préstamo desde la ${caja.nombre}`).slice(0, 500), caja_id: caja.id, creado_por_id: usuarioId || null,
    }, { transaction });
  } else {
    const socio = socioId ? await Socio.findByPk(Number(socioId), { transaction }) : null;
    if (!socio) throw new CajaError(destino === "retiro" ? "Elegí el socio que retiró la plata." : "Elegí el socio al que se le prestó.");
    creado = await MovimientoSocio.create({
      socio_id: socio.id, tipo: destino === "retiro" ? "retiro" : PRESTAMO_AL_SOCIO, fecha, importe: imp, forma: "efectivo",
      descripcion: (texto || `Desde la ${caja.nombre}`).slice(0, 300), caja_id: caja.id, creado_por_id: usuarioId || null,
      ...datosSocio, // el rubro, el concepto y la referencia, si se cargó desde Gastos o Socios
    }, { transaction });
  }
  await verificarSaldoDeCaja(caja.id, { transaction });
  return creado;
}

/** Borra un retiro o un préstamo que salió de la caja: la plata vuelve a la caja. Devuelve su fecha. */
export async function borrarSalidaDeCaja({ cajaId, clase, id, transaction }) {
  if (clase === "prestamo_empresa") {
    const o = await ObligacionRelacionada.findOne({ where: { id: Number(id), caja_id: Number(cajaId) }, transaction });
    if (!o) throw new CajaError("Ese préstamo no salió de esta caja.", 404);
    // Con cobros o intereses no se borra: quedarían colgados de un préstamo que ya no está.
    if (await CancelacionImputacion.count({ where: { obligacion_id: o.id }, transaction })) {
      throw new CajaError("Ese préstamo ya tiene cobros imputados en Deudas y créditos: borrá primero esos cobros.");
    }
    if (await ObligacionRelacionada.count({ where: { interes_de_id: o.id }, transaction })) {
      throw new CajaError("Ese préstamo tiene intereses registrados en Deudas y créditos: borrá primero esos intereses.");
    }
    await o.destroy({ transaction });
    return o.fecha;
  }
  const m = await MovimientoSocio.findOne({
    where: { id: Number(id), caja_id: Number(cajaId), tipo: { [Op.in]: TIPOS_SOCIO_DESDE_CAJA } }, transaction,
  });
  if (!m) throw new CajaError("Ese movimiento no salió de esta caja.", 404);
  await m.destroy({ transaction });
  return m.fecha;
}

/** El cheque deja de ser de la caja (vuelve a ser un cheque sin gasto). */
export async function quitarCheque({ cajaId, chequeId, transaction }) {
  const ch = await Cheque.findByPk(chequeId, { transaction });
  if (!ch || ch.caja_id !== Number(cajaId)) throw new CajaError("Ese cheque no es de esta caja.", 404);
  await ch.update({ caja_id: null }, { transaction });
  await verificarSaldoDeCaja(Number(cajaId), { transaction });
}

/**
 * Lo que pasó por la caja, en orden y con el saldo que va quedando: lo que se
 * le entregó, los cheques debitados, cada gasto pagado y lo que devolvió.
 * Los cheques sin debitar van aparte: todavía no son plata en la caja.
 */
export async function movimientosDeCaja(cajaId, { transaction } = {}) {
  const renglones = [];
  for (const m of await MovimientoCaja.findAll({ where: { caja_id: cajaId }, transaction })) {
    const entra = m.tipo === "entrega";
    renglones.push({
      fecha: String(m.fecha).slice(0, 10), clase: m.tipo, movimiento_id: m.id, medio: m.medio,
      importe: r2(entra ? Number(m.importe) : -Number(m.importe)),
      detalle: entra ? `Se le entregó (${m.medio})` : `Devolvió (${m.medio})`,
      referencia: m.referencia || null, observaciones: m.observaciones || null,
    });
  }
  const cheques = await Cheque.findAll({ where: { caja_id: cajaId }, transaction });
  for (const ch of cheques.filter((c) => c.estado === "pagado" && c.fecha_pago)) {
    renglones.push({
      fecha: String(ch.fecha_pago).slice(0, 10), clase: "cheque", cheque_id: ch.id, numero: ch.numero,
      importe: r2(ch.importe), detalle: `Cheque N° ${ch.numero}${ch.banco ? ` (${ch.banco})` : ""}, debitado`,
    });
  }
  const pagos = await Pago.findAll({
    where: { caja_id: cajaId, estado: "confirmado" },
    include: [{
      model: PagoImputacion, as: "imputaciones", required: false,
      include: [
        { model: Gasto, as: "gasto", required: false, include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }] },
        { model: GastoAdministrativo, as: "gastoAdmin", required: false },
      ],
    }],
    transaction,
  });
  for (const p of pagos) {
    const g = (p.imputaciones || []).map((i) => i.gasto || i.gastoAdmin).find(Boolean);
    const i0 = (p.imputaciones || [])[0];
    renglones.push({
      fecha: String(p.fecha).slice(0, 10), clase: "pago", pago_id: p.id,
      gasto_id: i0?.gasto_id || null, gasto_admin_id: i0?.gasto_admin_id || null,
      importe: -r2(p.importe),
      detalle: g?.descripcion || "Pago sin comprobante",
      proveedor: g?.proveedor || null,
      destino: i0?.gasto_id ? (g?.obra?.nombre || "Obra") : (i0?.gasto_admin_id ? "Casa central" : null),
      desde_el_gasto: p.referencia === MARCA_CAJA || p.origen === "contado",
    });
  }
  // Los retiros y préstamos que salieron de la caja.
  const aSocios = await MovimientoSocio.findAll({
    where: { caja_id: cajaId, tipo: { [Op.in]: TIPOS_SOCIO_DESDE_CAJA } },
    include: [{ model: Socio, as: "socio", attributes: ["nombre"], paranoid: false }], transaction,
  });
  for (const m of aSocios) {
    const retiro = m.tipo === "retiro";
    renglones.push({
      fecha: String(m.fecha).slice(0, 10), clase: retiro ? "retiro" : "prestamo_socio", salida_id: m.id,
      importe: -r2(m.importe), detalle: `${retiro ? "Retiro de" : "Préstamo a"} ${m.socio?.nombre || "un socio"}`,
      referencia: m.descripcion || null,
    });
  }
  const aEmpresas = await ObligacionRelacionada.findAll({
    where: { caja_id: cajaId }, include: [{ model: CuentaRelacionada, as: "cuenta", attributes: ["nombre"], paranoid: false }], transaction,
  });
  for (const o of aEmpresas) {
    renglones.push({
      fecha: String(o.fecha).slice(0, 10), clase: "prestamo_empresa", salida_id: o.id,
      importe: -r2(o.importe), detalle: `Préstamo a ${o.cuenta?.nombre || "otra empresa"}`, referencia: o.concepto || null,
    });
  }
  // Lo que entra el mismo día va antes que lo que se paga con eso.
  const orden = { entrega: 0, cheque: 0, pago: 1, retiro: 1, prestamo_socio: 1, prestamo_empresa: 1, devolucion: 2 };
  renglones.sort((a, b) => a.fecha.localeCompare(b.fecha) || orden[a.clase] - orden[b.clase]);
  let saldo = 0;
  for (const r of renglones) { saldo = r2(saldo + r.importe); r.saldo = saldo; }
  const pendientes = (await chequesPendientes(cajaId, transaction)).map((c) => ({
    id: c.id, numero: c.numero, importe: r2(c.importe), fecha_vencimiento: c.fecha_vencimiento, estado: c.estado, banco: c.banco,
  }));
  return { renglones, pendientes, saldo };
}

/** Cada caja con su saldo de hoy y lo que tiene en cheques sin debitar. */
export async function listarCajas({ transaction } = {}) {
  const cajas = await Caja.findAll({ include: [{ model: Socio, as: "socio", attributes: ["id", "nombre"] }], order: [["activa", "DESC"], ["nombre", "ASC"]], transaction });
  const salida = [];
  for (const c of cajas) {
    const pend = await chequesPendientes(c.id, transaction);
    salida.push({
      ...c.toJSON(), saldo: await saldoDeCaja(c.id, { transaction }),
      en_cheques_sin_debitar: r2(pend.reduce((s, x) => s + Number(x.importe), 0)),
    });
  }
  return salida;
}

/**
 * Para el flujo de caja: cada caja en el período, con cuánto tenía al empezar,
 * cuánto se le entregó, cuánto pagó, cuánto devolvió y con cuánto quedó. Solo
 * las que tuvieron algo. Lo que queda es plata de la empresa que tiene esa
 * persona: es parte del saldo al cierre.
 */
export async function resumenDeCajas({ desde, hasta, transaction } = {}) {
  const cajas = await Caja.findAll({ paranoid: false, include: [{ model: Socio, as: "socio", attributes: ["id", "nombre"] }], transaction });
  const enRango = (campo) => ({ [campo]: { [Op.between]: [desde, hasta] } });
  const salida = [];
  for (const c of cajas) {
    const alInicio = await saldoDeCaja(c.id, { hasta: diaAnterior(desde), transaction });
    const entregado = r2(
      (await MovimientoCaja.sum("importe", { where: { caja_id: c.id, tipo: "entrega", ...enRango("fecha") }, transaction }) || 0) +
      (await Cheque.sum("importe", { where: { caja_id: c.id, estado: "pagado", ...enRango("fecha_pago") }, transaction }) || 0));
    const devuelto = r2(await MovimientoCaja.sum("importe", { where: { caja_id: c.id, tipo: "devolucion", ...enRango("fecha") }, transaction }) || 0);
    const pagado = r2(await Pago.sum("importe", { where: { caja_id: c.id, estado: "confirmado", ...enRango("fecha") }, transaction }) || 0);
    const retirosPrestamos = await retirosYPrestamos(c.id, enRango("fecha"), transaction);
    const alCierre = r2(alInicio + entregado - devuelto - pagado - retirosPrestamos);
    if (![alInicio, entregado, devuelto, pagado, retirosPrestamos, alCierre].some((x) => Math.abs(x) > 0.005)) continue;
    salida.push({
      id: c.id, nombre: c.nombre, socio: c.socio?.nombre || null,
      al_inicio: alInicio, entregado, pagado, retiros_prestamos: retirosPrestamos, devuelto, al_cierre: alCierre,
    });
  }
  return salida;
}
