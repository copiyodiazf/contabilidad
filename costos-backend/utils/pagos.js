// Saldos: cuánto de cada comprobante está cubierto y cuánto se debe.
//
// Un gasto está PAGADO cuando salió la plata: solo cuentan los pagos
// confirmados. Así lo definieron las contadoras: entregar un cheque no paga la
// factura, la paga el cheque cuando se debita.
//
//   salido        → confirmados. Es lo pagado de verdad.
//   comprometido  → previstos (un cheque entregado que no venció). El gasto
//                   sigue debiéndose, pero ya hay con qué pagarlo.
//   saldo         → total − salido. Lo que falta pagar.
//   disponible    → total − (salido + comprometido). Lo que todavía se puede
//                   imputar sin pagar dos veces lo mismo.
//
// Los anulados no cuentan para nada.

import { Op } from "sequelize";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import Cheque from "../models/Cheque.js";
import { verificarPeriodo } from "./periodos.js";
import { esFecha, esFechaNoFutura } from "./validacion.js";
import { cajaParaPagar, verificarSaldoDeCaja } from "./cajas.js";

export const VIGENTES = ["previsto", "confirmado"];

const redondear = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Imputaciones de un comprobante, con el pago que las originó.
export async function imputacionesDe(duenio, transaction) {
  return PagoImputacion.findAll({
    where: duenio,
    include: [{ model: Pago, as: "pago", required: true }],
    order: [[{ model: Pago, as: "pago" }, "fecha", "ASC"]],
    transaction,
  });
}

// { total, cubierto, salido, comprometido, saldo, disponible, esta_pagado } de un comprobante.
export function calcularSaldo(monto, imputaciones) {
  let cubierto = 0;
  let salido = 0;
  for (const i of imputaciones || []) {
    const estado = i.pago?.estado;
    if (estado === "anulado") continue;
    const imp = Number(i.importe) || 0;
    cubierto += imp;
    if (estado === "confirmado") salido += imp;
  }
  cubierto = redondear(cubierto);
  salido = redondear(salido);
  const total = redondear(monto);
  return {
    total,
    cubierto,
    salido,
    comprometido: redondear(cubierto - salido),
    saldo: redondear(total - salido),
    disponible: redondear(total - cubierto),
    // Un centavo de diferencia es redondeo, no deuda. En centavos enteros, como
    // la regla de oro: con decimales 1.347,88 − 1.347,87 da 0,0100000000002 y
    // el gasto figuraba debiendo un centavo (auditoría del 19/11/2026).
    esta_pagado: Math.round(total * 100) - Math.round(salido * 100) <= 1,
    // Ojo: se pagó de más. Casi siempre es un pago imputado dos veces.
    sobrepagado: Math.round(cubierto * 100) - Math.round(total * 100) > 1,
  };
}

// Lo mismo pero para muchos comprobantes de una, sin una consulta por cada uno.
// El listado de gastos necesita esto en cada carga: hacerlo de a uno sería
// una consulta por fila.
export async function saldosDe(campo, ids, transaction) {
  if (!ids || ids.length === 0) return new Map();

  const imputaciones = await PagoImputacion.findAll({
    where: { [campo]: { [Op.in]: ids } },
    include: [{ model: Pago, as: "pago", required: true }],
    transaction,
  });

  const porId = new Map();
  for (const i of imputaciones) {
    const id = i[campo];
    if (!porId.has(id)) porId.set(id, []);
    porId.get(id).push(i);
  }
  return porId;
}

const plata = (n) => `$${redondear(n).toLocaleString("es-AR")}`;

// Error de negocio: se está imputando más de lo que la factura debe.
export class ImputacionExcedidaError extends Error {
  constructor({ descripcion, saldo, intento, enCheques = 0, ampliable = false }) {
    super(
      `No se puede imputar ${plata(intento)} a "${descripcion}": ` +
      `solo quedan ${plata(saldo)} por pagar` +
      (enCheques > 0
        ? ` (hay ${plata(enCheques)} en cheques ya entregados que todavía no se debitaron, y esos también la pagan). ` +
          `Si lo que querés registrar es que se debitó uno de esos cheques, no es un pago nuevo: ` +
          `marcá ese cheque como debitado, en Registrar pago o en Dinero → Cheques. `
        : ". ") +
      (ampliable
        ? `Si esta plata es otra parte del mismo gasto (por ejemplo, el 30% pagado en dos transferencias), ` +
          `se puede sumar al gasto y el gasto pasa a valer esa parte más sus cheques.`
        : `Si el comprobante ya está cancelado, revisá si el pago no está cargado dos veces.`)
    );
    this.name = "ImputacionExcedidaError";
    this.status = 409;
    this.codigo = "IMPUTACION_EXCEDIDA";
    // El gasto podría crecer con este pago: la pantalla ofrece hacerlo.
    this.ampliable = ampliable;
  }
}

/**
 * Lo que un comprobante tiene comprometido en cheques entregados que todavía
 * no se debitaron y que no tienen pago propio.
 *
 * Un cheque entregado no es un pago —el pago lo registra el débito—, pero la
 * plata ya está comprometida: si además se registra una transferencia por el
 * mismo gasto, cuando el cheque se debite habrá salido más de lo que se debía.
 * Por eso, para saber cuánto se puede pagar todavía, estos cheques cuentan.
 *
 * `excluirChequeId`: el cheque con el que se está pagando ahora (no se cuenta
 * contra sí mismo).
 */
export async function enChequesPendientes(duenio, { excluirChequeId = null, transaction } = {}) {
  const cheques = await Cheque.findAll({ where: { ...duenio, estado: "pendiente" }, transaction });
  if (!cheques.length) return 0;
  const conPago = new Set(
    (await Pago.findAll({
      where: { cheque_id: { [Op.in]: cheques.map((c) => c.id) }, estado: { [Op.ne]: "anulado" } },
      attributes: ["cheque_id"],
      transaction,
    })).map((p) => p.cheque_id)
  );
  return redondear(
    cheques
      .filter((c) => c.id !== Number(excluirChequeId) && !conPago.has(c.id))
      // En un gasto en dólares, lo que el cheque cancela (utils/moneda.js).
      .reduce((s, c) => s + Number(c.importe_cancela ?? c.importe ?? 0), 0)
  );
}

// Lo pagado más lo comprometido en cheques supera el comprobante.
export class ExcesoDePagoError extends Error {
  constructor({ total, pagos, cheques }) {
    super(
      `Con este cambio el comprobante quedaría pagado de más: vale ${plata(total)}, ` +
      `tiene ${plata(pagos)} en pagos registrados` +
      (cheques > 0 ? ` y ${plata(cheques)} en cheques entregados sin debitar` : "") +
      `, en total ${plata(pagos + cheques)}. La suma de todos los medios de pago no puede ` +
      `pasar el monto del comprobante: corregí o anulá el pago que sobra.`
    );
    this.name = "ExcesoDePagoError";
    this.status = 409;
    this.codigo = "PAGO_EXCEDIDO";
  }
}

export function responderSiExceso(res, err) {
  if (err instanceof ExcesoDePagoError) {
    res.status(409).json({ message: err.message, codigo: err.codigo });
    return true;
  }
  return false;
}

/**
 * La regla que vale siempre, entre por donde entre la plata:
 *
 *   pagos registrados + cheques entregados sin debitar  ≤  monto del comprobante
 *
 * Un pago puede ir en partes y en medios distintos (30% por transferencia y el
 * resto en cheque), y un pago puede cubrir varias facturas. Lo que no puede es
 * pasarse. Se llama después de cualquier cambio que mueva el monto o los
 * medios: alta de un cheque, edición del gasto, pago nuevo.
 */
// ¿`a` pasa a `b` por más de un centavo? En centavos enteros: comparar con
// decimales (a > b + 0,01) falla con montos como 13,45 o 2.546.998,71, donde
// un centavo de redondeo parecía pasarse.
export const pasaMasDeUnCentavo = (a, b) => Math.round(Number(a || 0) * 100) > Math.round(Number(b || 0) * 100) + 1;

export async function verificarQueNoExcede(duenio, { monto, transaction }) {
  const s = calcularSaldo(monto, await imputacionesDe(duenio, transaction));
  const cheques = await enChequesPendientes(duenio, { transaction });
  // En centavos enteros: con decimales, 899.999,99 + 0,01 da 899.999,9999…
  // y un centavo de redondeo (lo normal al partir un monto en 3 cheques)
  // parecía pasarse. Se tolera 1 centavo, igual que en el resto del sistema.
  if (pasaMasDeUnCentavo(s.cubierto + cheques, s.total)) {
    throw new ExcesoDePagoError({ total: s.total, pagos: s.cubierto, cheques });
  }
}

export function responderSiImputacionExcedida(res, err) {
  if (err instanceof ImputacionExcedidaError) {
    res.status(409).json({ message: err.message, codigo: err.codigo, ampliable: !!err.ampliable });
    return true;
  }
  return false;
}

// Un sueldo o jornal no es como una factura de materiales que se carga y se
// paga después: se registra y se paga en el mismo momento, salvo que se pague
// con cheque (que se paga cuando se debita) o lo haya pagado un socio de su
// bolsillo (eso ya lo deja pagado sincronizarPagoDeSocio, por otro lado). Sin
// esto, las contadoras tenían que ir a registrar un segundo paso para algo
// que en la realidad ya salió de la caja al momento de cargarlo.
export async function pagarAlRegistrar({ duenio, monto, fecha, forma, usuarioId, transaction }) {
  const importe = redondear(monto);
  if (!(importe > 0)) return null;
  const pago = await Pago.create(
    {
      fecha, medio: forma, importe, estado: "confirmado",
      observaciones: "Pagado al registrar el gasto.",
      creado_por_id: usuarioId,
      // La marca que permite reconocerlo después: si se corrige el gasto, este
      // pago se ajusta con él. Uno cargado a mano no se toca nunca.
      origen: "registro",
    },
    { transaction }
  );
  await PagoImputacion.create({ pago_id: pago.id, ...duenio, importe }, { transaction });
  return pago;
}

/**
 * Se corrigió un sueldo que se pagó al registrarlo: el pago lo acompaña.
 *
 * Sin esto, corregir el monto de un jornal de $250.000 a $200.000 lo dejaba
 * pagado de más, y corregirlo a $300.000 lo dejaba "debiendo" $50.000 que en
 * realidad ya se pagaron.
 *
 *   - sigue correspondiendo (personal propio, sin cheque, sin socio): el pago
 *     automático pasa a valer lo que el gasto menos lo que se haya pagado a
 *     mano por otro lado;
 *   - ya no corresponde (lo pasaron a cheque, lo pagó un socio, dejó de ser
 *     sueldo): el pago automático se va.
 * Solo toca el pago que puso el sistema al registrar. Si nunca hubo uno (un
 * gasto viejo, anterior a esto) no crea nada: podría duplicar un pago cargado
 * a mano.
 */
export async function ajustarPagoAlRegistrar({ duenio, corresponde, monto, fecha, forma, transaction }) {
  const autos = await Pago.findAll({
    where: { origen: "registro", estado: { [Op.ne]: "anulado" } },
    include: [{ model: PagoImputacion, as: "imputaciones", where: duenio, required: true }],
    transaction,
  });
  if (!autos.length) return;

  const [auto, ...repetidos] = autos;
  for (const r of repetidos) {
    await PagoImputacion.destroy({ where: { pago_id: r.id }, transaction });
    await r.destroy({ transaction });
  }

  const idsAuto = new Set(autos.map((a) => a.id));
  const otros = (await imputacionesDe(duenio, transaction))
    .filter((i) => !idsAuto.has(i.pago_id) && i.pago?.estado !== "anulado")
    .reduce((s, i) => s + Number(i.importe || 0), 0);
  const importe = redondear(Number(monto) - otros);

  if (!corresponde || !(importe > 0)) {
    await PagoImputacion.destroy({ where: { pago_id: auto.id }, transaction });
    await auto.destroy({ transaction });
    return;
  }
  await auto.update({ importe, fecha, medio: forma }, { transaction });
  await PagoImputacion.update({ importe }, { where: { pago_id: auto.id }, transaction });
}

// Los medios con que se puede pagar "en el momento" la parte de un gasto con
// cheques que no va en cheque.
export const MEDIOS_CONTADO = ["efectivo", "transferencia", "debito_automatico"];

/**
 * Lo que un gasto con cheques tiene pagado "en el momento": los pagos que no
 * son de un cheque, sumados por lo que cada uno le imputa a ESE comprobante
 * (un pago puede repartirse entre varias facturas).
 *
 * Sirve para dos cosas: saber cuánto vale el gasto (sus cheques más esto) y
 * mostrar con qué medios se pagó esa parte.
 */
export async function partesContadoDe(duenio, transaction) {
  const imputaciones = await PagoImputacion.findAll({
    where: duenio,
    include: [{
      model: Pago, as: "pago", required: true,
      // origen "contado": los que se cargaron diciendo que son parte de este
      // gasto. Un pago común no agranda el gasto, lo cancela.
      where: { estado: { [Op.ne]: "anulado" }, cheque_id: null, origen: "contado", medio: { [Op.in]: MEDIOS_CONTADO } },
    }],
    transaction,
  });
  return imputaciones
    .map((i) => ({
      pago_id: i.pago_id, importe: redondear(i.importe), medio: i.pago.medio,
      fecha: String(i.pago.fecha).slice(0, 10), origen: i.pago.origen, caja_id: i.pago.caja_id || null,
    }))
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.pago_id - b.pago_id);
}

/**
 * Lo mismo para muchos gastos de una: Map gasto_id → partes.
 *
 * El costo de la obra cuenta cada parte en SU fecha (una transferencia hoy y
 * otra la semana que viene), así que necesita las fechas, no solo la suma.
 */
export async function partesContadoPorGasto(gastoIds, transaction) {
  return partesContadoPorComprobante("gasto_id", gastoIds, transaction);
}

// Lo mismo, diciendo el campo: "gasto_id" para la obra, "gasto_admin_id" para
// la oficina.
export async function partesContadoPorComprobante(campo, ids, transaction) {
  const mapa = new Map();
  if (!ids || !ids.length) return mapa;
  const imputaciones = await PagoImputacion.findAll({
    where: { [campo]: { [Op.in]: ids } },
    include: [{
      model: Pago, as: "pago", required: true,
      where: { estado: { [Op.ne]: "anulado" }, cheque_id: null, origen: "contado", medio: { [Op.in]: MEDIOS_CONTADO } },
    }],
    transaction,
  });
  for (const i of imputaciones) {
    const id = i[campo];
    if (!mapa.has(id)) mapa.set(id, []);
    mapa.get(id).push({
      importe: redondear(i.importe), medio: i.pago.medio, fecha: String(i.pago.fecha).slice(0, 10), caja_id: i.pago.caja_id || null,
    });
  }
  for (const partes of mapa.values()) partes.sort((a, b) => a.fecha.localeCompare(b.fecha));
  return mapa;
}

/**
 * Las partes pagadas en el momento de un gasto, para contarlas en el costo.
 * Si el gasto quedó con monto_contado pero sin pagos (un gasto viejo), esa
 * parte se cuenta en la fecha del gasto: es mejor eso que perderla.
 */
export function contadoDeGasto(gasto, mapa) {
  const partes = mapa?.get(gasto.id);
  if (partes && partes.length) return partes;
  const monto = Number(gasto.monto_contado || 0);
  return monto > 0 ? [{ importe: monto, medio: gasto.medio_contado, fecha: String(gasto.fecha).slice(0, 10) }] : [];
}

// La suma de esas partes, y el medio si todas se pagaron con el mismo.
export function resumirContado(partes) {
  const monto = redondear((partes || []).reduce((s, p) => s + Number(p.importe || 0), 0));
  const medios = new Set((partes || []).map((p) => p.medio));
  return { monto, medio: medios.size === 1 ? [...medios][0] : null };
}

/**
 * Los pagos de las partes que se pagaron en el momento en un gasto con cheques
 * (pago mixto: 30% por transferencia, otro 20% por otra transferencia y el
 * resto en cheque a su vencimiento).
 *
 * Esa plata ya salió al registrar el gasto, así que sus pagos se registran
 * solos, confirmados y con la fecha que tenga cada parte (la del gasto si no
 * se aclara). Si después se corrige el gasto, los pagos lo acompañan: cambian
 * de importe, de medio o de fecha, se agregan los que falten y se van los que
 * sobren. Solo toca los pagos que puso el sistema (origen "contado"), nunca
 * uno cargado a mano.
 *
 * Una parte puede salir de la caja de un socio (`caja_id`; 22/12/2026): la pala
 * cargadora de MDF se pagó con $ 11.000.000 de la caja de un socio, una
 * transferencia y dos cheques. Hasta entonces la caja se podía elegir solo si
 * pagaba el gasto entero, y esa parte quedaba como efectivo de la empresa.
 */
export async function sincronizarPagosContado({ duenio, partes, fecha, usuarioId = null, transaction }) {
  const existentes = await Pago.findAll({
    where: { origen: "contado", estado: { [Op.ne]: "anulado" } },
    include: [{ model: PagoImputacion, as: "imputaciones", where: duenio, required: true }],
    order: [["fecha", "ASC"], ["id", "ASC"]],
    transaction,
  });
  const quedan = (partes || [])
    .map((p) => ({ importe: redondear(p.importe), medio: p.medio, fecha: p.fecha || fecha, caja_id: p.caja_id }))
    .filter((p) => p.importe > 0);
  const cajasDeAntes = existentes.map((p) => p.caja_id).filter(Boolean);
  for (const id of new Set(quedan.map((p) => p.caja_id).filter(Boolean))) {
    await cajaParaPagar(id, { yaLaUsaba: cajasDeAntes.includes(id), transaction });
  }

  // Los que ya estaban se reusan en orden: así corregir un importe no borra y
  // vuelve a crear el pago (perdiendo su historia) por cada edición del gasto.
  for (let i = 0; i < Math.max(existentes.length, quedan.length); i++) {
    const pago = existentes[i];
    const parte = quedan[i];
    // Cada parte es plata que salió en su fecha: crearla, moverla o borrarla
    // cambia ese mes. Antes un gasto de noviembre con una transferencia del
    // 28/09 dejaba un pago confirmado en septiembre cerrado.
    if (pago && parte) {
      // Quien no habla de la caja (una pantalla vieja) no la saca, salvo que cambie el medio.
      const caja = parte.caja_id === undefined ? (parte.medio === "efectivo" ? pago.caja_id : null) : parte.caja_id;
      const cambia = redondear(pago.importe) !== parte.importe || pago.medio !== parte.medio || (pago.caja_id || null) !== (caja || null) ||
        String(pago.fecha).slice(0, 10) !== String(parte.fecha).slice(0, 10);
      if (cambia) await verificarPeriodo([pago.fecha, parte.fecha], transaction, "un pago hecho en el momento");
      await pago.update({ importe: parte.importe, medio: parte.medio, fecha: parte.fecha, caja_id: caja || null }, { transaction });
      await PagoImputacion.update({ importe: parte.importe }, { where: { pago_id: pago.id }, transaction });
    } else if (pago) {
      await verificarPeriodo(pago.fecha, transaction, "un pago hecho en el momento");
      await PagoImputacion.destroy({ where: { pago_id: pago.id }, transaction });
      await pago.destroy({ transaction });
    } else {
      await verificarPeriodo(parte.fecha, transaction, "un pago hecho en el momento");
      const nuevo = await Pago.create({
        fecha: parte.fecha, medio: parte.medio, importe: parte.importe, estado: "confirmado", origen: "contado",
        observaciones: "Parte pagada en el momento; el resto va en cheque.",
        creado_por_id: usuarioId, caja_id: parte.caja_id || null,
      }, { transaction });
      await PagoImputacion.create({ pago_id: nuevo.id, ...duenio, importe: parte.importe }, { transaction });
    }
  }
  // Cada caja tiene que alcanzar para lo que se pagó con ella.
  for (const id of new Set(quedan.map((p) => p.caja_id).filter(Boolean))) await verificarSaldoDeCaja(id, { transaction });
  return quedan.length;
}

/**
 * Las partes pagadas en el momento, leídas del cuerpo del pedido:
 *   { partes: [{ importe, medio, fecha, caja_id }], monto, medio, valido }
 * Lo que salió de la caja de un socio (`caja_id`) es siempre efectivo.
 *
 * Aceptan dos formas: `pagos_contado` (la lista, que puede traer dos
 * transferencias) o `monto_contado` + `medio_contado` (una sola parte, como
 * lo manda una pantalla vieja).
 *
 * Valen para cualquier gasto, se pague como se pague: un gasto con cheques
 * vale sus cheques más estas partes, y uno sin cheques queda pagado (entero o
 * en parte) por ellas.
 */
export function leerContado(body) {
  let crudas = body?.pagos_contado;
  if (typeof crudas === "string") {
    try { crudas = JSON.parse(crudas); } catch { return { partes: [], monto: 0, medio: null, valido: false }; }
  }
  if (!Array.isArray(crudas)) {
    const m = body?.monto_contado;
    const vacio = m === undefined || m === null || m === "" || Number(m) === 0;
    if (vacio) return { partes: [], monto: 0, medio: null, valido: true, vino: m !== undefined };
    crudas = [{ importe: m, medio: body?.medio_contado, fecha: body?.fecha_contado }];
  }
  const partes = crudas
    .filter((p) => p && !(p.importe === undefined || p.importe === null || p.importe === "" || Number(p.importe) === 0))
    .map((p) => ({
      importe: redondear(p.importe), medio: Number(p.caja_id) > 0 ? "efectivo" : p.medio, fecha: p.fecha ? String(p.fecha).slice(0, 10) : null,
      caja_id: p.caja_id === undefined ? undefined : (Number(p.caja_id) || null),
    }));
  // La fecha también: "31/10/2026" llegaba a la base y daba un 500, y una del
  // año que viene dejaba un pago confirmado en el futuro.
  const valido = partes.every((p) => Number.isFinite(p.importe) && p.importe > 0 && MEDIOS_CONTADO.includes(p.medio) &&
    (!p.fecha || (esFecha(p.fecha) && esFechaNoFutura(p.fecha))));
  const { monto, medio } = resumirContado(partes);
  return valido
    ? { partes, monto, medio, valido, vino: true }
    : { partes: [], monto: 0, medio: null, valido: false, vino: true };
}
