// ── Intereses de los préstamos con otras empresas ────────────────────────
// Un préstamo (deuda o crédito en dinero) puede llevar un interés mensual.
// Cada vez que se cumple un mes desde que se dio, el interés de ese mes se
// calcula sobre el capital que se seguía debiendo al cumplirse (lo devuelto
// ese mismo día paga con el interés, no lo achica). Es interés simple: no se
// cobran intereses sobre intereses. Queda "a registrar" hasta que se registra; al
// registrarlo se crea una deuda o un crédito de intereses, aparte del capital
// y enganchado al préstamo (interes_de_id), que se cancela como cualquier
// otra. Lo pidió un socio: ir viendo lo que se debe de capital y lo que se debe
// de intereses, en los dos sentidos.
//
// En el resultado, el interés es ganancia (nos deben) o costo (debemos) en
// el mes en que se devenga (routes/informes.js, criterio devengado). En la
// caja, recién cuando se cobra o se paga (utils/flujoCajaLineas.js); al
// registrarlo no se mueve plata.

import { Op } from "sequelize";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import CancelacionImputacion from "../models/CancelacionImputacion.js";
import CancelacionRelacionada from "../models/CancelacionRelacionada.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import { hoyArgentina } from "./fechas.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const dia = (f) => String(f).slice(0, 10);

// La fecha en que se cumple el mes `k` de un préstamo dado el `fecha`. Si el
// mes no tiene ese día (un 31), el último del mes.
export function cumpleMes(fecha, k) {
  const [a, m, d] = dia(fecha).split("-").map(Number);
  const ultimo = new Date(a, m - 1 + k + 1, 0).getDate();
  const f = new Date(a, m - 1 + k, Math.min(d, ultimo));
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}-${String(f.getDate()).padStart(2, "0")}`;
}

/**
 * Los meses de interés cumplidos y todavía no registrados de los préstamos
 * con tasa (de una cuenta, o de todas).
 */
export async function interesesPendientes({ cuentaId = null, hasta = hoyArgentina(), transaction } = {}) {
  const prestamos = await ObligacionRelacionada.findAll({
    where: {
      tipo: "dinero", interes_de_id: null, tasa_interes_mensual: { [Op.gt]: 0 },
      ...(cuentaId ? { cuenta_id: Number(cuentaId) } : {}),
    },
    order: [["fecha", "ASC"], ["id", "ASC"]], transaction,
  });
  if (!prestamos.length) return [];
  const ids = prestamos.map((p) => p.id);
  const registrados = await ObligacionRelacionada.findAll({
    where: { interes_de_id: { [Op.in]: ids } }, attributes: ["interes_de_id", "interes_mes"], transaction,
  });
  const yaEsta = new Set(registrados.map((x) => `${x.interes_de_id}:${x.interes_mes}`));
  // Lo que se canceló de cada préstamo, con la fecha en que se canceló.
  const imps = await CancelacionImputacion.findAll({
    where: { obligacion_id: { [Op.in]: ids } },
    include: [{ model: CancelacionRelacionada, as: "cancelacion", attributes: ["fecha"], required: true }],
    transaction,
  });
  const cuentas = new Map((await CuentaRelacionada.findAll({ paranoid: false, transaction })).map((c) => [c.id, c.nombre]));

  const lista = [];
  for (const p of prestamos) {
    const cancelado = (f) => r2(imps.filter((i) => i.obligacion_id === p.id && dia(i.cancelacion.fecha) < f)
      .reduce((s, i) => s + Number(i.importe || 0), 0));
    for (let k = 1; k <= 600; k++) {
      const f = cumpleMes(p.fecha, k);
      if (f > hasta) break;
      const capital = r2(Number(p.importe) - cancelado(f));
      if (capital <= 0.01) break; // ya está devuelto: no genera más intereses
      if (yaEsta.has(`${p.id}:${k}`)) continue;
      lista.push({
        obligacion_id: p.id, cuenta_id: p.cuenta_id, cuenta: cuentas.get(p.cuenta_id) || null,
        sentido: p.sentido, moneda: p.moneda, concepto: p.concepto, mes: k, fecha: f,
        capital, tasa: Number(p.tasa_interes_mensual), interes: r2(capital * Number(p.tasa_interes_mensual) / 100),
      });
    }
  }
  return lista;
}

/**
 * Registra los intereses pedidos ({ obligacion_id, mes }), o todos los
 * pendientes de la cuenta. Se recalculan acá: no se confía en el importe que
 * mande la pantalla.
 */
export async function registrarIntereses({ items = null, cuentaId = null, usuarioId = null, transaction }) {
  const pendientes = await interesesPendientes({ cuentaId, transaction });
  const pedidos = items ? new Set(items.map((i) => `${Number(i.obligacion_id)}:${Number(i.mes)}`)) : null;
  const creados = [];
  for (const x of pendientes) {
    if (pedidos && !pedidos.has(`${x.obligacion_id}:${x.mes}`)) continue;
    if (!(x.interes > 0)) continue;
    creados.push(await ObligacionRelacionada.create({
      cuenta_id: x.cuenta_id, sentido: x.sentido, fecha: x.fecha, tipo: "dinero", moneda: x.moneda,
      importe: x.interes, concepto: `Intereses del mes ${x.mes} (${x.tasa}% mensual sobre $${x.capital.toLocaleString("es-AR")}) — ${x.concepto}`,
      interes_de_id: x.obligacion_id, interes_mes: x.mes, creado_por_id: usuarioId,
    }, { transaction }));
  }
  return creados;
}
