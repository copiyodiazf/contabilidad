// ── Diferencia con el extracto ────────────────────────────────────────────
// El banco a veces mueve unos pesos o centavos distintos de lo cargado (un
// cheque de $ 100.000 debitado por $ 100.012,40). Antes, hasta $1 se enganchaba
// igual y la diferencia no quedaba en ningún lado; más de $1 no se podía. Con
// eso el saldo del sistema se iba corriendo del saldo del banco (pedido de
// un socio, 30/12/2026).
//
// Al conciliar se puede registrar esa diferencia:
//   - si el banco nos dejó con menos plata (cobró de más, o acreditó de menos),
//     es un gasto de oficina, en Impuestos y comisiones bancarias;
//   - si nos dejó con más, es un ingreso (Otros ingresos).
// Queda con la fecha del banco y enganchada al mismo renglón, con signo: lo del
// sistema + la diferencia = lo que dice el banco. Al soltar el renglón, se borra.
//
// Es para el redondeo, no para tapar un gasto mal cargado: entre todas las del
// mes no pueden pasar TOPE_DIFERENCIAS_MES (lo definió un socio).

import { QueryTypes } from "sequelize";
import { sequelize } from "../database.js";
import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import MovimientoFondos from "../models/MovimientoFondos.js";
import { BANCARIOS } from "./conciliacion.js";
import { registrarGastoBancario } from "./gastosBancariosExtracto.js";
import { borrarGastoAdmin } from "./borrarGastoAdmin.js";
import { verificarPeriodo, NOMBRES_MES } from "./periodos.js";

export const TOPE_DIFERENCIAS_MES = 1000;
export const NOMBRE_DIFERENCIA = "Diferencia con el extracto";
const RUBRO_INGRESO = "DIFERENCIA CON EL EXTRACTO";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fmt = (n) => Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Lo que se le explica a la persona: no es una falla del servidor.
export class DiferenciaError extends Error {}

/** Cuánto se lleva registrado de diferencias en el mes ("AAAA-MM"), sin importar el signo ni el banco. */
export async function diferenciasDelMes(mes, transaction) {
  const [f] = await sequelize.query(
    `SELECT COALESCE(SUM(ABS(e.importe)), 0) total FROM movimientos_bancarios_enganches e
       JOIN movimientos_bancarios m ON m.id = e.movimiento_id
      WHERE e.es_diferencia = 1 AND m.estado = 'conciliado' AND m.deletedAt IS NULL
        AND m.fecha >= :desde AND m.fecha < DATE_ADD(:desde, INTERVAL 1 MONTH)`,
    { type: QueryTypes.SELECT, transaction, replacements: { desde: `${mes}-01` } }
  );
  return r2(f.total);
}

async function rubroDeGasto(transaction) {
  const rubro = await RubroFlujo.findOne({ where: { nombre: BANCARIOS }, transaction });
  if (!rubro) throw new DiferenciaError(`Falta el rubro "${BANCARIOS}" en Rubros y conceptos`);
  const [concepto] = await ConceptoGasto.findOrCreate({
    where: { rubro_id: rubro.id, nombre: NOMBRE_DIFERENCIA }, defaults: { orden: 900 }, transaction,
  });
  return { rubro, concepto };
}

async function rubroDeIngreso(transaction) {
  const [rubro] = await RubroFlujo.findOrCreate({
    where: { nombre: RUBRO_INGRESO },
    defaults: { categoria: "administrativos_financieros", naturaleza: "ingreso", destino: "ingreso", orden: 903,
      observacion: "Lo que el banco cobró de menos o acreditó de más. Lo registra la conciliación." },
    transaction,
  });
  return rubro;
}

/**
 * Registra la diferencia de un renglón del banco.
 * `diferencia`: lo que dice el banco − lo cargado, los dos en positivo.
 * Devuelve el enganche ({ tipo, destino_id, importe con signo, es_diferencia }).
 */
export async function registrarDiferencia({ movimiento, diferencia, cargado, conQue, banco, usuarioId, transaction }) {
  const fecha = String(movimiento.fecha).slice(0, 10);
  const mes = fecha.slice(0, 7);
  const monto = r2(Math.abs(diferencia));
  const llevado = await diferenciasDelMes(mes, transaction);
  if (r2(llevado + monto) > TOPE_DIFERENCIAS_MES) {
    throw new DiferenciaError(
      `la diferencia es de $${fmt(monto)} y en ${NOMBRES_MES[Number(mes.slice(5)) - 1].toLowerCase()} ` +
      `${llevado > 0 ? `ya hay $${fmt(llevado)} registrados en diferencias` : "todavía no hay ninguna registrada"}: ` +
      `el tope es $${fmt(TOPE_DIFERENCIAS_MES)} por mes. Corregí el importe de lo cargado`
    );
  }
  await verificarPeriodo(fecha, transaction, "la diferencia con el extracto se registra en ese mes");

  const esDebito = Number(movimiento.importe) < 0;
  const descripcion = `${NOMBRE_DIFERENCIA}: el banco dice $${fmt(Math.abs(Number(movimiento.importe)))} y estaba cargado $${fmt(cargado)}${conQue ? ` (${conQue})` : ""}`.slice(0, 220);
  // Un débito más grande, o un crédito más chico: nos quedó menos plata.
  if (esDebito === diferencia > 0) {
    const { rubro, concepto } = await rubroDeGasto(transaction);
    const g = await registrarGastoBancario({
      item: { rubro_id: rubro.id, concepto_id: concepto.id, fecha, importe: monto, cantidad: 1, descripcion }, banco, usuarioId, transaction,
    });
    return { tipo: "gasto_admin", destino_id: g.id, importe: r2(diferencia), es_diferencia: true };
  }
  const rubro = await rubroDeIngreso(transaction);
  const f = await MovimientoFondos.create({
    fecha, rubro_id: rubro.id, descripcion, importe: monto, sentido: "entrada", forma_pago: "otro",
    banco: banco || null, contraparte: banco || null, creado_por_id: usuarioId ?? null,
  }, { transaction });
  return { tipo: "fondos", destino_id: f.id, importe: r2(diferencia), es_diferencia: true };
}

/** Al soltar el renglón, lo que se había registrado por su diferencia se va con él. */
export async function borrarDiferencias(enganches, { usuarioId, transaction }) {
  for (const e of enganches.filter((x) => x.es_diferencia)) {
    if (e.tipo === "gasto_admin") {
      const g = await GastoAdministrativo.findByPk(e.destino_id, { transaction });
      if (g) await borrarGastoAdmin(g, { transaction });
    } else if (e.tipo === "fondos") {
      const f = await MovimientoFondos.findByPk(e.destino_id, { transaction });
      if (!f) continue;
      await verificarPeriodo(f.fecha, transaction, "la diferencia con el extracto está en ese mes");
      await f.update({ eliminado_por_id: usuarioId ?? null }, { transaction });
      await f.destroy({ transaction });
    }
  }
}
