// Cheques de terceros: un cheque que libró otro (Falube, un cliente) y que se
// usó para pagar un gasto. No sale de nuestra cuenta: la empresa que lo aportó
// queda como acreedora. La deuda se registra sola en Cuentas con otras
// empresas, atada al cheque, y se actualiza o se va con él.

import { Op } from "sequelize";
import Cheque from "../models/Cheque.js";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import CancelacionImputacion from "../models/CancelacionImputacion.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import { borrarDeudasSinDevoluciones } from "./deudaConDevoluciones.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

export class DeudaChequeError extends Error {
  constructor(message) { super(message); this.status = 400; }
}

export const esDeTercero = (ch) => ch?.origen === "tercero";

// Cada cheque de tercero necesita saber a qué empresa se le debe.
export function chequesDeTercerosValidos(lista) {
  return (lista || []).every((ch) => !esDeTercero(ch) || Number(ch.cuenta_relacionada_id) > 0);
}

async function borrarDeuda(obligacionId, transaction) {
  const imputada = await CancelacionImputacion.count({ where: { obligacion_id: obligacionId }, transaction });
  if (imputada) {
    throw new DeudaChequeError(
      "La deuda por ese cheque de tercero ya tiene devoluciones imputadas en Cuentas con otras empresas: sacalas antes de cambiar el cheque."
    );
  }
  await ObligacionRelacionada.destroy({ where: { id: obligacionId }, transaction });
}

/**
 * Deja las deudas de los cheques de terceros de un gasto como están sus cheques.
 * @param duenio  { gasto_id } o { gasto_admin_id }
 */
export async function sincronizarDeudasDeCheques({ duenio, fecha, descripcion, usuarioId, transaction }) {
  const cheques = await Cheque.findAll({ where: duenio, transaction });
  const vivos = new Set();

  for (const ch of cheques) {
    const debeTenerDeuda = esDeTercero(ch) && ch.cuenta_relacionada_id && ch.estado !== "anulado";
    if (!debeTenerDeuda) {
      if (ch.obligacion_id) {
        await borrarDeuda(ch.obligacion_id, transaction);
        await ch.update({ obligacion_id: null }, { transaction });
      }
      continue;
    }
    const cuenta = await CuentaRelacionada.findByPk(ch.cuenta_relacionada_id, { transaction });
    if (!cuenta) throw new DeudaChequeError("La empresa elegida para el cheque de tercero no existe.");
    const datos = {
      cuenta_id: cuenta.id, sentido: "debemos", fecha, tipo: "dinero", moneda: "ARS", importe: r2(ch.importe),
      concepto: `Cheque N° ${ch.numero}${ch.librador ? ` de ${ch.librador}` : ""} usado para pagar: ${descripcion || "gasto"}`.slice(0, 500),
      ...duenio, cheque_id: ch.id,
    };
    let deuda = ch.obligacion_id ? await ObligacionRelacionada.findByPk(ch.obligacion_id, { transaction }) : null;
    if (deuda) {
      await deuda.update(datos, { transaction });
    } else {
      deuda = await ObligacionRelacionada.create({ ...datos, creado_por_id: usuarioId || null }, { transaction });
      await ch.update({ obligacion_id: deuda.id }, { transaction });
    }
    vivos.add(deuda.id);
  }

  // Deudas de cheques que ya no están (se sacaron del gasto).
  const huerfanas = await ObligacionRelacionada.findAll({
    where: { ...duenio, cheque_id: { [Op.ne]: null } }, transaction,
  });
  for (const o of huerfanas) {
    if (!vivos.has(o.id) && !cheques.some((c) => c.id === o.cheque_id && c.obligacion_id === o.id)) {
      await borrarDeuda(o.id, transaction);
    }
  }
}

// Gasto a la papelera / restaurado. Con devoluciones imputadas, no se borra.
export async function quitarDeudasDeCheques(duenio, { transaction }) {
  await borrarDeudasSinDevoluciones({ ...duenio, cheque_id: { [Op.ne]: null } }, { transaction });
}
export async function restaurarDeudasDeCheques(duenio, { transaction }) {
  await ObligacionRelacionada.restore({ where: { ...duenio, cheque_id: { [Op.ne]: null } }, transaction });
}
