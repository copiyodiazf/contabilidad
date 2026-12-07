// Gastos que paga otra empresa por nosotros (Falube, una UTE).
//
// Pasa seguido entre MDF y Falube: una le paga a un proveedor, un sueldo o un
// subcontratista de la otra. El gasto queda pagado (el proveedor no reclama
// nada) pero la plata no salió de nuestra caja: le quedamos debiendo a esa
// empresa. Antes, en el formulario del gasto "¿Quién lo pagó?" solo ofrecía la
// empresa o un socio, y desde Registrar pago había que escribir el nombre a
// mano y después ir a cargar la deuda aparte (pedido de un socio, 09/10/2026).
//
// Ahora el pago queda marcado como pagado por un tercero y la deuda nace sola
// en Deudas y créditos, atada al pago: así no se cuenta como plata que salió
// (ya figura el pago, que no pasó por la caja) y se cancela cuando se le
// devuelve a la empresa.

import { Op } from "sequelize";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import CancelacionImputacion from "../models/CancelacionImputacion.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import { borrarDeudasSinDevoluciones } from "./deudaConDevoluciones.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
// Así se reconoce el pago que dejó el formulario del gasto (el de Registrar
// pago lo maneja quien lo cargó, no el gasto).
export const MARCA_OTRA_EMPRESA = "Pagado por otra empresa";

export class OtraEmpresaError extends Error {
  constructor(message) { super(message); this.status = 400; }
}

const medioDe = (forma) => (["efectivo", "transferencia", "debito_automatico"].includes(forma) ? forma : "otro");
const conceptoDe = (descripcion) => `Pagó por nosotros: ${descripcion || "gasto"}`.slice(0, 500);

async function pagosDeOtraEmpresaDe(duenio, transaction) {
  const imps = await PagoImputacion.findAll({ where: duenio, transaction });
  if (!imps.length) return [];
  return Pago.findAll({
    where: {
      id: { [Op.in]: imps.map((i) => i.pago_id) }, pagado_por_tercero: true, socio_id: null,
      referencia: MARCA_OTRA_EMPRESA, estado: { [Op.ne]: "anulado" },
    },
    order: [["id", "ASC"]], transaction,
  });
}

async function verificarSinDevoluciones(deuda, transaction) {
  const imputada = await CancelacionImputacion.sum("importe", { where: { obligacion_id: deuda.id }, transaction });
  return r2(imputada || 0);
}

/**
 * La deuda con la otra empresa por un pago que ella hizo. La crea, o la deja
 * como el pago (importe, fecha, empresa). `duenio` va a la deuda para que se
 * sepa de qué gasto viene.
 */
export async function fijarDeudaDePago({ pago, cuenta, duenio = {}, descripcion, usuarioId, transaction }) {
  const datos = {
    cuenta_id: cuenta.id, sentido: "debemos", fecha: pago.fecha, tipo: "dinero", moneda: "ARS",
    importe: r2(pago.importe), concepto: conceptoDe(descripcion), pago_id: pago.id,
    gasto_id: duenio.gasto_id || null, gasto_admin_id: duenio.gasto_admin_id || null,
  };
  const deuda = await ObligacionRelacionada.findOne({ where: { pago_id: pago.id }, transaction });
  if (!deuda) return ObligacionRelacionada.create({ ...datos, creado_por_id: usuarioId || null }, { transaction });
  const devuelto = await verificarSinDevoluciones(deuda, transaction);
  if (devuelto > 0 && (deuda.cuenta_id !== cuenta.id || devuelto > datos.importe + 0.01)) {
    throw new OtraEmpresaError(
      `A ${cuenta.nombre} ya se le devolvieron $${devuelto.toLocaleString("es-AR")} de este pago en Deudas y créditos: ` +
      "para cambiar la empresa o bajar el importe, primero sacá esa devolución."
    );
  }
  await deuda.update(datos, { transaction });
  return deuda;
}

/** La empresa que pagó el gasto (su id en Cuentas con otras empresas) o null. */
export async function cuentaQuePagoElGasto(duenio, transaction) {
  const pagos = await pagosDeOtraEmpresaDe(duenio, transaction);
  if (!pagos.length) return null;
  const deuda = await ObligacionRelacionada.findOne({ where: { pago_id: pagos[0].id }, transaction });
  return deuda?.cuenta_id || null;
}

/**
 * Desde el formulario del gasto: "lo pagó otra empresa". Deja un único pago de
 * esa empresa por el total del gasto, con su deuda (o ninguno, si se sacó).
 */
export async function sincronizarPagoDeOtraEmpresa({ duenio, cuentaId, monto, fecha, forma, descripcion, usuarioId, transaction }) {
  const existentes = await pagosDeOtraEmpresaDe(duenio, transaction);
  const id = cuentaId ? Number(cuentaId) : null;

  // Sacaron la marca: el pago y su deuda se van (si no se le devolvió nada).
  if (!id) {
    for (const p of existentes) {
      const deuda = await ObligacionRelacionada.findOne({ where: { pago_id: p.id }, transaction });
      if (deuda) {
        if (await verificarSinDevoluciones(deuda, transaction)) {
          throw new OtraEmpresaError("La deuda con esa empresa ya tiene devoluciones en Deudas y créditos: sacalas antes de cambiar quién lo pagó.");
        }
        await deuda.destroy({ transaction });
      }
      await PagoImputacion.destroy({ where: { pago_id: p.id }, transaction });
      await p.destroy({ transaction });
    }
    return null;
  }

  const cuenta = await CuentaRelacionada.findByPk(id, { transaction });
  if (!cuenta) throw new OtraEmpresaError("La empresa elegida no existe en Cuentas con otras empresas.");
  const importe = r2(monto);
  if (!(importe > 0)) throw new OtraEmpresaError("El gasto tiene que tener importe para que lo pague otra empresa.");

  let pago = existentes[0];
  for (const extra of existentes.slice(1)) {
    await ObligacionRelacionada.destroy({ where: { pago_id: extra.id }, transaction });
    await PagoImputacion.destroy({ where: { pago_id: extra.id }, transaction });
    await extra.destroy({ transaction });
  }
  if (pago) {
    await pago.update({ fecha, importe, medio: medioDe(forma), tercero: cuenta.nombre }, { transaction });
    await PagoImputacion.update({ importe }, { where: { pago_id: pago.id }, transaction });
  } else {
    pago = await Pago.create({
      fecha, medio: medioDe(forma), importe, estado: "confirmado",
      pagado_por_tercero: true, tercero: cuenta.nombre, socio_id: null,
      referencia: MARCA_OTRA_EMPRESA, creado_por_id: usuarioId, origen: "manual",
    }, { transaction });
    await PagoImputacion.create({ pago_id: pago.id, ...duenio, importe }, { transaction });
  }
  await fijarDeudaDePago({ pago, cuenta, duenio, descripcion, usuarioId, transaction });
  return pago;
}

// Gasto a la papelera / restaurado: la deuda con la otra empresa lo acompaña. Si
// ya se le devolvió algo, no se borra (utils/deudaConDevoluciones.js).
export async function quitarDeudasDePagos(duenio, { transaction }) {
  await borrarDeudasSinDevoluciones({ ...duenio, pago_id: { [Op.ne]: null }, cheque_id: null, sentido: "debemos" }, { transaction });
}
// Un pago que se borra solo (sin el gasto): también se lleva su deuda. Antes el
// gasto quedaba sin pagar y se le seguía debiendo a la empresa.
export async function quitarDeudaDelPago(pagoId, { transaction }) {
  await borrarDeudasSinDevoluciones({ pago_id: pagoId, sentido: "debemos" }, { transaction, que: "ese pago" });
}
export async function restaurarDeudasDePagos(duenio, { transaction }) {
  await ObligacionRelacionada.restore({ where: { ...duenio, pago_id: { [Op.ne]: null }, cheque_id: null, sentido: "debemos" }, transaction });
}
