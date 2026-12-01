// ── Cheques emitidos antes de que llegue la factura ──────────────────────
// A veces Compras entrega el cheque antes de que llegue la factura de la
// compra. El cheque se carga suelto, sin gasto (Cheques → Agregar cheque →
// "Todavía sin gasto"), y cuando llega la factura se vincula: desde el gasto
// ("Usar un cheque ya emitido") o desde Cheques ("Vincular").
//
// Mientras está suelto no es costo de nada. Si se debita antes de vincularlo,
// la plata salió igual: el flujo de caja lo muestra como "Cheques sin gasto
// asignado" (utils/flujoCajaLineas.js) hasta que se vincule, y al vincularlo
// se registra su pago contra el gasto en la fecha en que se debitó.

import Cheque from "../models/Cheque.js";
import { registrarPagosDeCheque } from "./pagosDeCheques.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const pesos = (n) => `$${Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const vivo = (c) => !["anulado", "rechazado"].includes(String(c.estado || "").toLowerCase());

// Un cheque dado a una caja (utils/cajas.js) tampoco está suelto: es plata para esa caja.
export const DUENIOS = ["gasto_id", "gasto_admin_id", "cancelacion_id", "movimiento_socio_id", "caja_id"];
export const TIPOS_CHEQUE = ["cheque", "echeq"];

export const sinDuenio = (ch) => DUENIOS.every((k) => !ch[k]);

// Los cheques ya emitidos que llegan para vincular traen solo su id: se
// completan con los datos del papel, así las validaciones del gasto (número,
// importe, vencimiento, que no pasen las facturas) los ven como son. El
// importe es el que se le asigna al gasto (una parte, si el cheque paga
// varios gastos); sin importe, todo lo que el cheque tiene sin asignar.
export async function completarChequesVinculados(lista) {
  for (const ch of lista || []) {
    if (!ch?.vincular_cheque_id || ch.id) continue;
    const c = await Cheque.findByPk(Number(ch.vincular_cheque_id));
    if (!c) continue;
    const parte = Number(ch.importe) > 0 ? r2(ch.importe) : Number(c.importe);
    Object.assign(ch, {
      numero: c.numero, importe: parte, banco: c.banco, fecha_emision: c.fecha_emision,
      fecha_vencimiento: c.fecha_vencimiento, cuenta_bancaria_id: c.cuenta_bancaria_id, origen: "propio",
    });
  }
  return lista;
}

// ── Un cheque que paga varios gastos que llegan de a uno ─────────────────
// Se carga el gasto de $200.000 con dos cheques de $2.000.000: cada cheque
// lleva lo que dice el papel (`importe_papel`) y la parte de ESTE gasto. Lo
// que falta asignar queda como una parte sin gasto del mismo cheque (mismo
// grupo), y los gastos que llegan después toman su parte de ahí ("Usar un
// cheque ya emitido"). Así el cheque nunca pierde su importe real: el banco
// debita $2.000.000 y el flujo de caja los ve, asignados o no.
//
// La parte sin gasto no se edita a mano: se recalcula siempre como papel −
// lo asignado, cuando un gasto toma, cambia o suelta su parte, y cuando se
// borra o se restaura un gasto.
export async function recalcularSobrante(grupoId, { transaction } = {}) {
  if (!grupoId) return null;
  const partes = await Cheque.findAll({ where: { grupo_id: grupoId }, order: [["id", "ASC"]], transaction });
  const papel = Math.max(0, ...partes.map((p) => Number(p.importe_papel || 0)));
  if (!(papel > 0) || !partes.length) return null;
  // Anulado o rechazado el papel, no hay nada que repartir.
  if (partes.some((p) => !vivo(p))) return null;
  const sobrantes = partes.filter(sinDuenio);
  const asignado = r2(partes.filter((p) => !sinDuenio(p)).reduce((s, p) => s + Number(p.importe || 0), 0));
  const resto = r2(papel - asignado);
  const ref = partes[0];
  if (resto < -0.005) {
    throw new VinculoChequeError(
      `El cheque N° ${ref.numero} es de ${pesos(papel)} y lo asignado a gastos suma ${pesos(asignado)}: ` +
      `pasa por ${pesos(-resto)}. Bajá la parte de algún gasto.`
    );
  }
  // Una sola parte sin gasto: si quedaron varias (de cheques sueltos que se
  // unieron), se juntan en la primera.
  const [sobrante, ...demas] = sobrantes;
  for (const d of demas) await d.destroy({ force: true, transaction });
  if (resto > 0.005) {
    if (sobrante) {
      if (Math.abs(Number(sobrante.importe) - resto) > 0.005) await sobrante.update({ importe: resto }, { transaction });
      return sobrante;
    }
    return Cheque.create({
      numero: ref.numero, banco: ref.banco, cuenta_bancaria_id: ref.cuenta_bancaria_id,
      fecha_emision: ref.fecha_emision, fecha_vencimiento: ref.fecha_vencimiento, fecha_pago: ref.fecha_pago,
      beneficiario: ref.beneficiario, estado: ref.estado, origen: ref.origen || "propio",
      tipo: ref.tipo || null, importe: resto, importe_papel: papel, grupo_id: grupoId,
      concepto: "Sin asignar todavía: paga otros gastos que llegan después",
    }, { transaction });
  }
  if (sobrante) await sobrante.destroy({ force: true, transaction });
  return null;
}

// Los grupos de cheques de un gasto (o de varios cheques): para recalcular
// sus sobrantes después de cambiarlos.
export async function gruposDe(where, { transaction, paranoid = true } = {}) {
  const chs = await Cheque.findAll({ where, attributes: ["grupo_id", "importe_papel"], transaction, paranoid });
  return [...new Set(chs.filter((c) => c.grupo_id && c.importe_papel).map((c) => c.grupo_id))];
}
export async function recalcularSobrantes(grupos, { transaction } = {}) {
  for (const g of grupos || []) await recalcularSobrante(g, { transaction });
}

export class VinculoChequeError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
    this.codigo = "VINCULO_CHEQUE";
  }
}

/**
 * Engancha un cheque suelto a un gasto (`duenio`: { gasto_id } o
 * { gasto_admin_id }).
 *
 * Un echeq va también a un gasto cargado "con cheque", y al revés: antes se
 * rechazaba ("cambiá la forma de pago del gasto") y la contadora de MDF no
 * pudo atar los echeqs del Galicia debitados en octubre de 2026, porque carga
 * los echeqs en gastos con forma de pago "cheque" (30/11/2026). Para la plata
 * los dos son lo mismo: el cheque conserva su tipo.
 */
export async function vincularChequeSuelto(chequeId, { duenio, conceptoPorDefecto = null, importe = null, transaction }) {
  const ch = await Cheque.findByPk(Number(chequeId), { transaction });
  if (!ch) throw new VinculoChequeError("El cheque que se quiere vincular ya no existe.");
  if (!sinDuenio(ch)) throw new VinculoChequeError(`El cheque N° ${ch.numero} ya está vinculado a otro pago.`);
  if (["anulado", "rechazado"].includes(ch.estado)) throw new VinculoChequeError(`El cheque N° ${ch.numero} está ${ch.estado}.`);
  const libre = Number(ch.importe);
  const parte = Number(importe) > 0 ? r2(importe) : libre;
  if (parte > libre + 0.005) {
    throw new VinculoChequeError(`Al cheque N° ${ch.numero} le quedan ${pesos(libre)} sin asignar: no alcanza para ${pesos(parte)}.`);
  }
  const concepto = conceptoPorDefecto || ch.concepto || null;

  // Una parte: el cheque sigue pagando otros gastos. Lo que queda sin
  // asignar lo recalcula recalcularSobrante.
  if (parte < libre - 0.005) {
    const grupo = ch.grupo_id || ch.id;
    await ch.update({ grupo_id: grupo, importe_papel: ch.importe_papel || libre }, { transaction });
    const nueva = await Cheque.create({
      ...duenio, numero: ch.numero, banco: ch.banco, cuenta_bancaria_id: ch.cuenta_bancaria_id,
      fecha_emision: ch.fecha_emision, fecha_vencimiento: ch.fecha_vencimiento, fecha_pago: ch.fecha_pago,
      beneficiario: ch.beneficiario, estado: ch.estado, origen: ch.origen || "propio", tipo: ch.tipo,
      importe: parte, importe_papel: ch.importe_papel || libre, grupo_id: grupo, concepto,
    }, { transaction });
    await recalcularSobrante(grupo, { transaction });
    if (nueva.estado === "pagado") await registrarPagosDeCheque(nueva, { fecha: nueva.fecha_pago, transaction, soloEsta: true });
    return nueva;
  }

  await ch.update({ ...duenio, concepto }, { transaction });
  // Ya debitado: el gasto queda pagado en la fecha del débito.
  if (ch.estado === "pagado") await registrarPagosDeCheque(ch, { fecha: ch.fecha_pago, transaction, soloEsta: true });
  return ch;
}
