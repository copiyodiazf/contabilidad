// El anticipo financiero de las obras: lo que se cobró, tal cual se cargó.
//
// No se calcula ni se compara contra nada. El anticipo real sale con
// retenciones que restan e importes que suman, propios de cada contrato: el
// "40% del contrato" que usaba el sistema no era ni siquiera una buena
// referencia, y mostrar un "faltan cobrar" contra ese número solo confundía.
// Anticipos y certificados se cobran completos: lo cargado es lo que entró.

import { Op } from "sequelize";
import AnticipoObra from "../models/AnticipoObra.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

/** Los cobros de anticipo de varias obras: Map obra_id → [{ id, fecha_cobro, monto, observaciones }]. */
export async function cobrosDeAnticipo(obraIds = null) {
  const where = obraIds ? { obra_id: { [Op.in]: obraIds } } : {};
  const filas = await AnticipoObra.findAll({ where, order: [["fecha_cobro", "ASC"], ["id", "ASC"]] });
  const porObra = new Map();
  for (const f of filas) {
    const lista = porObra.get(f.obra_id) || [];
    lista.push({
      id: f.id, fecha_cobro: String(f.fecha_cobro).slice(0, 10),
      monto: r2(f.monto), observaciones: f.observaciones || null,
      cobro_sin_imputar_id: f.cobro_sin_imputar_id || null,
    });
    porObra.set(f.obra_id, lista);
  }
  return porObra;
}

/** El anticipo de una obra, para las pantallas: lo cobrado y cada cobro. */
export function resumenAnticipo(cobros = []) {
  return { cobrado: r2(cobros.reduce((s, c) => s + c.monto, 0)), cobros };
}
