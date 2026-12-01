// Rendiciones de caja.
//
// Un socio va pagando gastos de distintos rubros de su bolsillo y un día
// llega todo junto, en un folio. La empresa le devuelve con un cheque o una
// transferencia, que puede no coincidir con el folio: si es más, el socio
// queda debiendo; si es menos, se le sigue debiendo a él.
//
// La contadora proponía cargar el cheque como un INGRESO de "caja chica" y
// después los gastos pagados en efectivo desde esa caja. No se hizo así
// porque esa plata no entró a la empresa: con el ingreso inventado el mes
// mostraba de más en ingresos y de más en gastos, y el total de egresos dejaba
// de coincidir con su planilla. En su lugar:
//
//   - cada gasto del folio se carga como "lo pagó el socio", con su rendición:
//     queda pagado y NO mueve la caja (la plata la puso el socio);
//   - el pago de la rendición es lo único que mueve la caja (el cheque cuando
//     se debita, la transferencia en su fecha), y el flujo lo abre en los
//     rubros de los gastos que paga (aperturaDeReintegros);
//   - lo que el pago pasa del folio es un adelanto al socio (movimiento, no
//     gasto); lo que no alcanza se le sigue debiendo y se paga con otro.
//
// La rendición no guarda importes: todo sale de los movimientos del socio que
// la nombran, así nunca dice algo distinto de la cuenta del socio.

import { Op } from "sequelize";
import RendicionCaja from "../models/RendicionCaja.js";
import MovimientoSocio, { GASTO_PAGADO } from "../models/MovimientoSocio.js";
import Cheque from "../models/Cheque.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

export const ESTADOS_RENDICION = {
  abierta: "Abierta",
  cheque_entregado: "Cheque entregado",
  pagada: "Pagada",
};

export class RendicionError extends Error {
  constructor(message) { super(message); this.status = 400; }
}

// El cheque vigente de cada reintegro: el último que no fue rechazado (un
// rechazado y reemplazado queda como historia, como en Socios).
async function chequesDeMovimientos(movIds, transaction) {
  const mapa = new Map();
  if (!movIds.length) return mapa;
  const cheques = await Cheque.findAll({
    where: { movimiento_socio_id: { [Op.in]: movIds } }, order: [["id", "ASC"]], transaction,
  });
  for (const c of cheques) {
    const previo = mapa.get(c.movimiento_socio_id);
    if (!previo || c.estado !== "rechazado" || previo.estado === "rechazado") mapa.set(c.movimiento_socio_id, c);
  }
  return mapa;
}

// Un reintegro cuenta mientras su cheque no esté anulado.
const cuenta = (cheque) => !cheque || cheque.estado !== "anulado";

/**
 * Lo que dice cada rendición: sus gastos, sus pagos, la diferencia y el
 * estado. Devuelve un Map id → resumen. Los pagos van en `cheques` y
 * `total_cheques` (los nombres de cuando solo se pagaba con cheque): una
 * transferencia figura ahí con su referencia y ya pagada en su fecha.
 *
 *   diferencia > 0  la empresa le sigue debiendo al socio
 *   diferencia < 0  el socio quedó debiendo (el pago pasó el folio)
 */
export async function resumirRendiciones(ids, { transaction } = {}) {
  const mapa = new Map();
  if (!ids.length) return mapa;
  const movs = await MovimientoSocio.findAll({
    where: { rendicion_id: { [Op.in]: ids } }, order: [["id", "ASC"]], transaction,
  });
  const cheques = await chequesDeMovimientos(movs.filter((m) => m.tipo === "reintegro").map((m) => m.id), transaction);

  for (const id of ids) {
    const propios = movs.filter((m) => m.rendicion_id === id);
    const gastos = propios.filter((m) => m.tipo === GASTO_PAGADO);
    const reintegros = propios.filter((m) => m.tipo === "reintegro" && cuenta(cheques.get(m.id)));
    const total_gastos = r2(gastos.reduce((s, m) => s + Number(m.importe), 0));
    const total_cheques = r2(reintegros.reduce((s, m) => s + Number(m.importe), 0));
    const estado = !reintegros.length ? "abierta"
      : reintegros.every((m) => cheques.get(m.id)?.estado === "pagado" || !["cheque", "echeq"].includes(m.forma)) ? "pagada"
      : "cheque_entregado";
    mapa.set(id, {
      cantidad_gastos: new Set(gastos.map((m) => `${m.gasto_id || ""}-${m.gasto_admin_id || ""}`)).size,
      total_gastos, total_cheques,
      diferencia: r2(total_gastos - total_cheques),
      estado, estado_texto: ESTADOS_RENDICION[estado],
      cheques: reintegros.map((m) => {
        if (!["cheque", "echeq"].includes(m.forma)) {
          return {
            movimiento_id: m.id, cheque_id: null, forma: m.forma, numero: m.referencia || null, banco: null,
            importe: r2(m.importe), fecha_emision: m.fecha, fecha_vencimiento: null,
            estado: "pagado", fecha_pago: m.fecha,
          };
        }
        const c = cheques.get(m.id);
        return {
          movimiento_id: m.id, cheque_id: c?.id || null, forma: m.forma,
          numero: c?.numero || m.cheque_numero, banco: c?.banco || m.cheque_banco,
          importe: r2(m.importe), fecha_emision: c?.fecha_emision || m.cheque_fecha_emision || m.fecha,
          fecha_vencimiento: c?.fecha_vencimiento || m.cheque_fecha_vencimiento,
          estado: c?.estado || "pendiente", fecha_pago: c?.fecha_pago || null,
        };
      }),
    });
  }
  return mapa;
}

export async function resumenDe(id, opciones) {
  return (await resumirRendiciones([id], opciones)).get(id);
}

/**
 * Que un gasto pueda ir a esa rendición: que exista, que sea del socio que
 * pagó y que siga abierta. Una ya pagada no suma gastos: el pago se hizo por
 * lo que había en el folio.
 */
export async function verificarRendicionElegible(rendicionId, socioId, { transaction } = {}) {
  const rendicion = await RendicionCaja.findByPk(Number(rendicionId), { transaction });
  if (!rendicion) throw new RendicionError("La rendición de caja elegida no existe.");
  if (rendicion.socio_id !== Number(socioId)) {
    throw new RendicionError(`La rendición de caja N° ${rendicion.numero} es de otro socio.`);
  }
  const resumen = await resumenDe(rendicion.id, { transaction });
  if (resumen.estado !== "abierta") {
    throw new RendicionError(
      `La rendición de caja N° ${rendicion.numero} ya se pagó: no se le pueden sumar gastos. ` +
      "Elegí una abierta o creá una nueva."
    );
  }
  return rendicion;
}

/** Si la rendición ya tiene su pago, sus gastos no se pueden sacar ni pasar a otra. */
export async function verificarQueSigueAbierta(rendicionId, { transaction } = {}) {
  if (!rendicionId) return;
  const rendicion = await RendicionCaja.findByPk(rendicionId, { transaction });
  if (!rendicion) return;
  const resumen = await resumenDe(rendicion.id, { transaction });
  if (resumen.estado !== "abierta") {
    throw new RendicionError(
      `Este gasto está en la rendición de caja N° ${rendicion.numero}, que ya se pagó: ` +
      "se puede corregir el importe, pero no sacarlo de la rendición ni pasarlo a otro socio."
    );
  }
}

/** El próximo número: el correlativo de la empresa. */
export async function proximoNumero(transaction) {
  const max = await RendicionCaja.max("numero", { transaction });
  return (Number(max) || 0) + 1;
}

/**
 * Cómo abre el flujo de caja cada pago de una rendición (cheque o transferencia).
 *
 * Los pagos cubren el folio en el orden en que se cargaron: el primero va
 * entero a los gastos hasta cubrirlos, y lo que sobra es un adelanto al socio.
 * En ese orden y no en proporción, para que cargar un segundo pago (el que
 * cubre lo que faltaba) no cambie cómo se leyó el primero en un mes ya visto.
 *
 * Devuelve un Map idDeReintegro → { rendicion, a_gastos, adelanto, gastos }.
 * `gastos` son los del folio con su importe, para repartir `a_gastos` en
 * proporción: un cheque que cubre $350.000 de un folio de $400.000 paga el
 * 87,5% de cada gasto, y el resto de cada uno se sigue debiendo.
 */
export async function aperturaDeReintegros(reintegros, { transaction } = {}) {
  const mapa = new Map();
  const ids = [...new Set(reintegros.map((m) => m.rendicion_id).filter(Boolean))];
  if (!ids.length) return mapa;
  const rendiciones = new Map((await RendicionCaja.findAll({ where: { id: { [Op.in]: ids } }, transaction })).map((r) => [r.id, r]));
  const movs = await MovimientoSocio.findAll({
    where: { rendicion_id: { [Op.in]: ids } }, order: [["id", "ASC"]], transaction,
  });
  const cheques = await chequesDeMovimientos(movs.filter((m) => m.tipo === "reintegro").map((m) => m.id), transaction);

  for (const id of ids) {
    const propios = movs.filter((m) => m.rendicion_id === id);
    const porGasto = new Map();
    for (const m of propios.filter((x) => x.tipo === GASTO_PAGADO)) {
      const clave = m.gasto_id ? `g${m.gasto_id}` : `a${m.gasto_admin_id}`;
      const g = porGasto.get(clave) || { gasto_id: m.gasto_id || null, gasto_admin_id: m.gasto_admin_id || null, importe: 0 };
      g.importe = r2(g.importe + Number(m.importe));
      porGasto.set(clave, g);
    }
    const gastos = [...porGasto.values()].filter((g) => g.importe > 0);
    const total = r2(gastos.reduce((s, g) => s + g.importe, 0));
    let cubierto = 0;
    for (const m of propios.filter((x) => x.tipo === "reintegro" && cuenta(cheques.get(x.id)))) {
      const importe = r2(m.importe);
      const aGastos = r2(Math.min(importe, Math.max(0, total - cubierto)));
      cubierto = r2(cubierto + importe);
      mapa.set(m.id, {
        rendicion: { id, numero: rendiciones.get(id)?.numero },
        a_gastos: aGastos, adelanto: r2(importe - aGastos), total_gastos: total, gastos,
      });
    }
  }
  return mapa;
}

/** Reparte un importe entre los gastos en proporción, sin perder centavos. */
export function repartirEnGastos(importe, gastos) {
  const total = gastos.reduce((s, g) => s + g.importe, 0);
  if (!(total > 0) || !(importe > 0)) return [];
  let asignado = 0;
  return gastos.map((g, i) => {
    const parte = i === gastos.length - 1 ? r2(importe - asignado) : r2(importe * g.importe / total);
    asignado = r2(asignado + parte);
    return { ...g, parte };
  });
}
