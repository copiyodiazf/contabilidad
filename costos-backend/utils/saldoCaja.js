// El saldo de caja: con cuánto arranca un período y cuánto cambió en él.
//
// Lo leen el informe anual y el flujo de caja (de un mes o de varios), que
// tienen que decir lo mismo. Antes el flujo del mes no mostraba saldo: la
// contadora veía lo que entró y salió pero no con qué arrancaba el mes (pedido
// de un socio, 07/10/2026).
//
// El saldo es TODA la plata, sea resultado o no: cobros de certificados y
// anticipos (y los que entraron sin obra asignada), menos todo lo que salió neto (gastos, préstamos, socios,
// inversiones...), que son las líneas de utils/flujoCajaLineas.js. Arranca del
// saldo inicial de cada año (saldos_iniciales_caja, lo carga administración en
// el informe anual); sin él, se calcula con todo lo cargado antes.

import Certificado from "../models/Certificado.js";
import Obra from "../models/Obra.js";
import SaldoInicialCaja from "../models/SaldoInicialCaja.js";
import { lineasDeCaja, unMesDespues } from "./flujoCajaLineas.js";
import { cobrosDeAnticipo } from "./anticiposObra.js";
import { sinImputarEnRango } from "./cobrosSinImputar.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

// El día anterior a una fecha AAAA-MM-DD, a mano (Date corre un día según la zona).
export function diaAnterior(f) {
  const [a, m, d] = String(f).slice(0, 10).split("-").map(Number);
  const x = new Date(Date.UTC(a, m - 1, d - 1));
  return x.toISOString().slice(0, 10);
}

// La fecha en que un certificado cobrado entró a la caja (null si no se cobró).
export const fechaDeCobro = (c) => (c.estado === "cobrado" ? String(c.fecha_cobro || unMesDespues(c.fecha_presentacion)).slice(0, 10) : null);

/**
 * Cuánto cambió la plata entre dos fechas (inclusive): lo cobrado de
 * certificados y anticipos menos lo que salió neto. Con `lineas` se usan esas
 * (las que el llamador ya trajo) en vez de volver a pedirlas.
 */
export async function cambioDeCaja({ desde, hasta, obraId = null, lineas = null }) {
  if (String(desde) > String(hasta)) return 0;
  const ls = lineas || (await lineasDeCaja({ desde, hasta })).lineas;
  const salidasNetas = ls.filter((l) => !obraId || l.obra_id === obraId).reduce((s, l) => s + l.importe, 0);
  const enRango = (f) => !!f && f >= desde && f <= hasta;
  const certificados = await Certificado.findAll({ where: obraId ? { obra_id: obraId, estado: "cobrado" } : { estado: "cobrado" } });
  const cobrado = certificados.map((c) => ({ f: fechaDeCobro(c), m: Number(c.monto) })).filter((x) => enRango(x.f)).reduce((s, x) => s + x.m, 0);
  // Los anticipos de las obras que existen, como el informe anual.
  const obras = obraId ? [obraId] : (await Obra.findAll({ attributes: ["id"] })).map((o) => o.id);
  const anticipos = [...(await cobrosDeAnticipo(obras)).values()].flat()
    .filter((c) => enRango(c.fecha_cobro)).reduce((s, c) => s + c.monto, 0);
  // Lo cobrado sin obra asignada todavía no es de ninguna obra, pero ya entró.
  const sinObra = obraId ? 0 : await sinImputarEnRango(desde, hasta);
  return r2(cobrado + anticipos + sinObra - salidasNetas);
}

/**
 * El saldo de caja al 1 de enero: el cargado por administración o, si no hay,
 * el que da todo lo cargado en los años anteriores. Por obra no hay cargado.
 * → { importe, origen: "cargado" | "calculado" }
 */
export async function saldoInicialDelAnio(anio, { obraId = null } = {}) {
  const cargado = obraId ? null : await SaldoInicialCaja.findOne({ where: { anio } });
  if (cargado) return { importe: r2(cargado.importe), origen: "cargado" };
  return { importe: await cambioDeCaja({ desde: "2000-01-01", hasta: `${anio - 1}-12-31`, obraId }), origen: "calculado" };
}

/**
 * El saldo con que arranca una fecha: el del 1 de enero de su año más lo que
 * cambió hasta el día anterior. Es el saldo de cierre del mes anterior.
 * → { importe, origen, anio, al_1_de_enero }
 */
export async function saldoAlInicioDe(fecha, { obraId = null } = {}) {
  const anio = Number(String(fecha).slice(0, 4));
  const inicial = await saldoInicialDelAnio(anio, { obraId });
  const enero = `${anio}-01-01`;
  const cambio = String(fecha).slice(0, 10) > enero ? await cambioDeCaja({ desde: enero, hasta: diaAnterior(fecha), obraId }) : 0;
  return { importe: r2(inicial.importe + cambio), origen: inicial.origen, anio, al_1_de_enero: inicial.importe };
}
