// La depreciación de los bienes de uso llevada al costo, leída de la base.
//
//   - Un bien asignado a una obra: su depreciación es costo de esa obra.
//   - Un bien de la oficina (obra_id null): su depreciación es gasto de
//     estructura y entra en el prorrateo como un gasto administrativo más,
//     uno por mes (ver prorratearPeriodo).
//
// Sin `hasta`, se cuenta hasta hoy: la depreciación de meses que no llegaron
// todavía no es costo de nadie.

import { Op } from "sequelize";
import BienUso from "../models/BienUso.js";
import { hoyArgentina } from "./fechas.js";
import { depreciacionPorMes, finDeMes } from "./inversiones.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

function tope(hasta) {
  const hoy = hoyArgentina();
  return hasta && String(hasta) < hoy ? String(hasta) : hoy;
}

// El mes entra si su último día cae dentro del rango: es la fecha con la que
// se registra la cuota del mes.
function mesEnRango(clave, desde, hasta) {
  const f = finDeMes(clave);
  if (desde && f < String(desde)) return false;
  // El mes en curso todavía no terminó, pero su cuota ya corre: se toma igual.
  return clave <= String(hasta).slice(0, 7);
}

/** { total, porMes: { "AAAA-MM": monto } } de los bienes de una obra. */
export async function depreciacionDeObra(obraId, { fecha_desde, fecha_hasta } = {}) {
  const hasta = tope(fecha_hasta);
  const bienes = await BienUso.findAll({ where: { obra_id: obraId } });
  const porMes = {};
  for (const b of bienes) {
    for (const [clave, monto] of Object.entries(depreciacionPorMes(b, null, hasta))) {
      if (!mesEnRango(clave, fecha_desde, hasta)) continue;
      porMes[clave] = r2((porMes[clave] || 0) + monto);
    }
  }
  const total = r2(Object.values(porMes).reduce((s, v) => s + v, 0));
  return { total, porMes };
}

/**
 * La depreciación de los bienes de la oficina como gastos administrativos
 * sintéticos, uno por mes, con la forma que usa el prorrateo.
 */
export async function depreciacionOficinaComoGastos({ fecha_desde, fecha_hasta } = {}) {
  const hasta = tope(fecha_hasta);
  const bienes = await BienUso.findAll({ where: { obra_id: { [Op.is]: null } } });
  const porMes = {};
  for (const b of bienes) {
    for (const [clave, monto] of Object.entries(depreciacionPorMes(b, null, hasta))) {
      if (!mesEnRango(clave, fecha_desde, hasta)) continue;
      porMes[clave] = r2((porMes[clave] || 0) + monto);
    }
  }
  return Object.keys(porMes).sort().filter((c) => porMes[c] > 0).map((clave) => ({
    id: `dep-${clave}`,
    fecha: finDeMes(clave),
    monto: porMes[clave],
    descripcion: `Depreciación bienes de uso de la oficina (${clave})`,
    categoria: "depreciacion",
    sintetico: true,
  }));
}

/**
 * La depreciación de TODOS los bienes de uso por mes, la de las obras y la de
 * la oficina juntas: es lo que consume la empresa entera, que es la mirada del
 * informe anual. Con `obraId` se limita a los bienes de esa obra.
 */
export async function depreciacionGlobalPorMes({ fecha_desde, fecha_hasta, obraId = null } = {}) {
  const hasta = tope(fecha_hasta);
  const bienes = await BienUso.findAll({ where: obraId ? { obra_id: obraId } : {} });
  const porMes = {};
  for (const b of bienes) {
    for (const [clave, monto] of Object.entries(depreciacionPorMes(b, null, hasta))) {
      if (!mesEnRango(clave, fecha_desde, hasta)) continue;
      porMes[clave] = r2((porMes[clave] || 0) + monto);
    }
  }
  const total = r2(Object.values(porMes).reduce((s, v) => s + v, 0));
  return { total, porMes };
}
