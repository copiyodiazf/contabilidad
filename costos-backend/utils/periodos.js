// Guardia de períodos cerrados.
//
// Regla: si el mes de la fecha contable de un registro está cerrado, no se
// crea, no se edita y no se borra. Ni siquiera un admin — para eso está
// reabrir el período, que deja constancia de quién y por qué.
//
// Cuidado con las ediciones: hay que mirar la fecha VIEJA y la NUEVA. Mover un
// gasto desde un mes abierto hacia uno cerrado ensucia el mes cerrado igual
// que editarlo adentro, y sacarlo de un mes cerrado le cambia el total a un
// mes ya informado.

import PeriodoCierre from "../models/PeriodoCierre.js";

export class PeriodoCerradoError extends Error {
  constructor(anio, mes, detalle = "") {
    const nombre = NOMBRES_MES[mes - 1] || mes;
    super(
      `${nombre} de ${anio} está cerrado: ese mes ya se informó y no se le pueden tocar los números${detalle}. ` +
      `Si hay que corregir algo, un administrador tiene que reabrir el período primero (queda registrado quién y por qué).`
    );
    this.name = "PeriodoCerradoError";
    this.status = 409;
    this.codigo = "PERIODO_CERRADO";
    this.anio = anio;
    this.mes = mes;
  }
}

export const NOMBRES_MES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];

// "2026-08-15" → { anio: 2026, mes: 8 }.  Se parte el string a mano en vez de
// usar Date: `new Date("2026-08-01")` es medianoche UTC, que en Argentina cae
// el 31 de julio, y un gasto del 1° caería en el mes anterior.
export function anioMesDe(fecha) {
  const m = String(fecha || "").match(/^(\d{4})-(\d{2})/);
  if (!m) return null;
  return { anio: Number(m[1]), mes: Number(m[2]) };
}

// Los meses cerrados, como set de "AAAA-MM". Se consulta la tabla entera
// porque son doce filas por año: no vale la pena una consulta por gasto.
export async function mesesCerrados(transaction) {
  const filas = await PeriodoCierre.findAll({ where: { estado: "cerrado" }, transaction });
  return new Set(filas.map((f) => `${f.anio}-${String(f.mes).padStart(2, "0")}`));
}

export async function estaCerrado(fecha, transaction) {
  const p = anioMesDe(fecha);
  if (!p) return false;
  const fila = await PeriodoCierre.findOne({
    where: { anio: p.anio, mes: p.mes, estado: "cerrado" },
    transaction,
  });
  return !!fila;
}

// Lanza PeriodoCerradoError si alguna de las fechas cae en un mes cerrado.
// `fechas` puede traer la vieja y la nueva; los null se ignoran.
export async function verificarPeriodo(fechas, transaction, contexto = "") {
  const lista = (Array.isArray(fechas) ? fechas : [fechas]).filter(Boolean);
  if (lista.length === 0) return;

  const cerrados = await mesesCerrados(transaction);
  if (cerrados.size === 0) return;   // nadie cerró nada todavía: camino libre

  for (const f of lista) {
    const p = anioMesDe(f);
    if (!p) continue;
    if (cerrados.has(`${p.anio}-${String(p.mes).padStart(2, "0")}`)) {
      throw new PeriodoCerradoError(p.anio, p.mes, contexto ? ` (${contexto})` : "");
    }
  }
}

export function responderSiPeriodoCerrado(res, err) {
  if (err instanceof PeriodoCerradoError) {
    res.status(409).json({ message: err.message, codigo: err.codigo, anio: err.anio, mes: err.mes });
    return true;
  }
  return false;
}
