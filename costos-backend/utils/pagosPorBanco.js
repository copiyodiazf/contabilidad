// Lo que un gasto con cheques pagó además por el banco.
//
// Un gasto con cheques se concilia por sus cheques, pero puede tener otras partes
// pagadas por transferencia. La pala cargadora de MDF (gasto 513) se pagó con la
// caja de un socio, dos transferencias y dos cheques: las transferencias estaban
// cargadas y Conciliación no las encontraba ni buscándolas, porque dejaba afuera
// todo gasto con forma de pago "cheque" (30/12/2026).
//
// Quedan afuera lo que no pasó por la cuenta de la empresa: el efectivo, la caja de
// un socio, lo que puso un socio, lo que pagó otra empresa y el saldo a favor.
import { QueryTypes } from "sequelize";
import { sequelize } from "../database.js";
import { FORMAS_CON_CHEQUES } from "./cheques.js";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const POR_EL_BANCO = `p.deletedAt IS NULL AND pi.deletedAt IS NULL AND p.estado = 'confirmado' AND p.cheque_id IS NULL
  AND p.caja_id IS NULL AND p.socio_id IS NULL AND p.rendicion_id IS NULL AND COALESCE(p.pagado_por_tercero, 0) = 0
  AND p.medio NOT IN ('efectivo', 'cheque', 'echeq', 'saldo_a_favor')`;
const COLUMNA = { gasto: "gasto_id", gasto_admin: "gasto_admin_id" };

/** Los ids de los gastos con algún pago por el banco entre esas fechas (la fecha del pago, no la del gasto). */
export async function gastosPagadosPorBanco(tipo, desde, hasta, { transaction } = {}) {
  const col = COLUMNA[tipo];
  const filas = await sequelize.query(
    `SELECT DISTINCT pi.${col} id FROM pago_imputaciones pi JOIN pagos p ON p.id = pi.pago_id
     WHERE pi.${col} IS NOT NULL AND ${POR_EL_BANCO} AND p.fecha BETWEEN :desde AND :hasta`,
    { type: QueryTypes.SELECT, transaction, replacements: { desde, hasta } });
  return filas.map((f) => f.id);
}

/** A cada gasto con cheques le agrega `partes_banco`: [{ fecha, importe }]. Los demás quedan igual. */
export async function conPartesDelBanco(tipo, gastos, { transaction } = {}) {
  const ids = gastos.filter((g) => FORMAS_CON_CHEQUES.includes(g.forma_pago)).map((g) => g.id);
  if (!ids.length) return gastos;
  const col = COLUMNA[tipo];
  const filas = await sequelize.query(
    `SELECT pi.${col} id, DATE_FORMAT(p.fecha, '%Y-%m-%d') fecha, SUM(pi.importe + COALESCE(pi.diferencia_cambio, 0)) importe
     FROM pago_imputaciones pi JOIN pagos p ON p.id = pi.pago_id
     WHERE pi.${col} IN (:ids) AND ${POR_EL_BANCO} GROUP BY pi.${col}, p.id, p.fecha ORDER BY p.fecha, p.id`,
    { type: QueryTypes.SELECT, transaction, replacements: { ids } });
  const partes = new Map();
  for (const f of filas) partes.set(f.id, [...(partes.get(f.id) || []), { fecha: f.fecha, importe: r2(f.importe) }]);
  return gastos.map((g) => (FORMAS_CON_CHEQUES.includes(g.forma_pago) ? { ...g, partes_banco: partes.get(g.id) || [] } : g));
}
