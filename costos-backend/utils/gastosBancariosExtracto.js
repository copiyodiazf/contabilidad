// ── Los gastos del banco del extracto, por el total del mes ───────────────
// Impuesto a los débitos y créditos, comisiones, IVA de las comisiones,
// sellados, intereses: el banco los cobra solo y muchas veces el único papel es
// el extracto. El sistema los junta y propone el LOTE entero, y la contadora lo
// acepta todo junto (pedido de un socio, 05/10/2026). Nada se aplica solo.
//
// Se comparan por CONCEPTO y por MES, no renglón por renglón: la contadora carga
// un solo gasto por concepto "según extracto BSE" (el impuesto a los débitos de
// septiembre 2026 son 281 renglones del banco y un gasto de ella). Antes el lote
// buscaba un gasto igual a cada renglón, no lo encontraba, y proponía 287 gastos
// nuevos: duplicaba lo que ella ya había cargado. Ahora, por cada concepto del mes:
//
//   ya_registrados  hay un gasto del concepto en el mes por el mismo total: se
//                   enganchan todos los renglones con ese gasto;
//   a_corregir      hay uno solo, por otro importe (el de septiembre decía
//                   $237.519,04 y el banco $2.375.119,04): se propone corregirlo;
//   a_registrar     no hay ninguno: se registra UNO por el total, como lo carga ella;
//   a_revisar       hay varios que no suman lo mismo, o falta el concepto en el
//                   catálogo: se mira a mano.

import { Op } from "sequelize";
import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Obra from "../models/Obra.js";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import { diasEntre, reglaBancaria as reglaDelMotor, REGLAS_BANCARIAS } from "./conciliacion.js";
import { bancoDeNombre } from "./extractoBancario.js";
import { hoyArgentina } from "./fechas.js";
import { calcularReparto } from "../routes/gastosAdmin.js";

const fmt = (n) => Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
// Hasta cuántos días antes del mes se mira si hay un cargo igual del mes
// anterior (solo para avisarlo).
export const DIAS_YA_REGISTRADO = 45;
const sinAcento = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const ddmm = (iso) => String(iso).slice(0, 10).split("-").reverse().slice(0, 2).join("/");
const correr = (iso, dias) => { const d = new Date(String(iso).slice(0, 10) + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); };
const finDeMes = (mes) => { const [a, m] = mes.split("-").map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };

/** ¿Es un gasto del banco? Devuelve la regla (con su etiqueta) o null. */
export const reglaBancaria = reglaDelMotor;

/** El rubro y el concepto del catálogo para una regla, o el motivo por el que no hay. */
export function conceptoPara(regla, catalogo) {
  const rubro = catalogo.find((r) => sinAcento(r.nombre) === sinAcento(regla.rubro));
  if (!rubro) return { error: `falta el rubro "${regla.rubro}" en Rubros y conceptos` };
  const activos = (rubro.conceptos || []).filter((c) => c.activo !== false);
  if (!activos.length) return { rubro, concepto: null };
  for (const clave of regla.conceptos || []) {
    const exacto = clave.startsWith("=");
    const k = sinAcento(exacto ? clave.slice(1) : clave);
    const c = activos.find((x) => (exacto ? sinAcento(x.nombre) === k : sinAcento(x.nombre).includes(k)));
    if (c) return { rubro, concepto: c };
  }
  return { error: `el rubro "${rubro.nombre}" no tiene un concepto para "${regla.etiqueta}"` };
}

/** De qué banco es un gasto: a nombre de quién se cargó, o "Según extracto BSE…" en la descripción. */
export function bancoDelGasto(g) {
  return bancoDeNombre(g?.proveedor) || bancoDeNombre(g?.descripcion) || null;
}

// Los gastos del concepto que le tocan a este resumen. Con dos bancos (MDF: el
// BSE y el Galicia), la contadora carga un gasto por concepto y por banco, a
// nombre del banco. Antes el lote no miraba el banco y en octubre el resumen del
// Galicia proponía corregir el IVA del BSE ($1.685,25 → $74.143,37) y el del BSE
// el impuesto a los créditos del Galicia. Ahora: los de otro banco no cuentan;
// si hay alguno a nombre de este banco, solo esos; si no, los que no dicen banco.
// Y no se toma un gasto que el motor ya propuso para otro movimiento del resumen
// (el "Deb. Autom. De Serv." del Galicia, cargado con el concepto de mantenimiento).
function deEsteBanco(lista, bancoExtracto, reservados) {
  const libres = lista.filter((x) => !reservados.has(`gasto_admin:${x.id}`));
  if (!bancoExtracto) return { gastos: libres, deOtroBanco: [] };
  const deOtroBanco = libres.filter((x) => bancoDelGasto(x) && bancoDelGasto(x) !== bancoExtracto);
  const propios = libres.filter((x) => bancoDelGasto(x) === bancoExtracto);
  const sinBanco = libres.filter((x) => !bancoDelGasto(x));
  // `sinBanco`: los que no dicen banco cuando hay propios; el lote los suma solo
  // si con ellos el total da justo lo del banco (ver armarLote).
  return { gastos: propios.length ? propios : sinBanco, deOtroBanco, sinBanco: propios.length ? sinBanco : [] };
}

/**
 * Arma el lote a partir de los movimientos del extracto (lo que devuelve
 * armarDetalle). Solo débitos pendientes que son del banco.
 * `enganchado`: Map("gasto_admin:id" → importe ya enganchado por otros movimientos).
 * `reservados`: Set("gasto_admin:id") de lo que el motor propuso para otros movimientos del resumen.
 */
export async function loteBancario(filas, { banco = null, enganchado = new Map(), reservados = new Set(), periodo = null, transaction } = {}) {
  const rubros = await RubroFlujo.findAll({ where: { activo: true }, transaction });
  const conceptos = await ConceptoGasto.findAll({ transaction });
  const catalogo = rubros.map((r) => ({ ...r.toJSON(), conceptos: conceptos.filter((c) => c.rubro_id === r.id).map((c) => c.toJSON()) }));
  // Los gastos de los rubros del banco en los meses del resumen (y el mes y medio
  // de antes, para avisar los cargos fijos que se repiten), de una sola vez.
  const meses = [...new Set(filas.filter((m) => m.estado === "pendiente" && Number(m.importe) < 0 && reglaBancaria(m.descripcion || ""))
    .map((m) => String(m.fecha).slice(0, 7)))].sort();
  const rubroIds = [...new Set(REGLAS_BANCARIAS.map((r) => catalogo.find((c) => sinAcento(c.nombre) === sinAcento(r.rubro))?.id).filter(Boolean))];
  const gastos = meses.length && rubroIds.length
    ? (await GastoAdministrativo.findAll({
      where: { rubro_flujo_id: { [Op.in]: rubroIds }, fecha: { [Op.between]: [correr(`${meses[0]}-01`, -DIAS_YA_REGISTRADO), correr(finDeMes(meses[meses.length - 1]), 7)] } },
      order: [["fecha", "ASC"], ["id", "ASC"]], transaction,
    })).map((g) => g.toJSON())
    : [];
  return armarLote(filas, { catalogo, gastos, banco, enganchado, reservados, periodo });
}

// ¿El resumen trae el mes entero? Con unos días de margen: el primer día hábil
// puede ser el 3 o el 4, y el último, el 28 o el 29. Solo se pregunta por un mes
// que ya terminó: el que está en curso no puede venir entero, y ahí se trabaja
// con lo que hay, como siempre.
export function mesCompleto(mes, periodo, hoy = hoyArgentina()) {
  if (!periodo?.desde || !periodo?.hasta || mes >= String(hoy).slice(0, 7)) return true;
  return periodo.desde <= correr(`${mes}-01`, 4) && periodo.hasta >= correr(finDeMes(mes), -4);
}

/**
 * ¿Cada gasto es justo lo de su tramo? El tramo de un gasto son los renglones
 * desde el gasto anterior hasta su fecha; el último se lleva lo que queda.
 * `gastos`: [{ id, descripcion, fecha, libre }]. Devuelve { pares, tramos } o null.
 */
export function porTramos(movs, gastos) {
  const dia = (x) => String(x || "").slice(0, 10);
  const g = [...gastos].sort((a, b) => dia(a.fecha).localeCompare(dia(b.fecha)) || a.id - b.id);
  const m = [...movs].sort((a, b) => dia(a.fecha).localeCompare(dia(b.fecha)));
  const pares = [], tramos = [];
  let i = 0;
  for (const [k, x] of g.entries()) {
    const hasta = k === g.length - 1 ? "9999-12-31" : dia(x.fecha);
    const tramo = [];
    while (i < m.length && dia(m[i].fecha) <= hasta) tramo.push(m[i++]);
    const suma = r2(tramo.reduce((s, y) => s + Math.abs(Number(y.importe)), 0));
    if (!tramo.length || Math.abs(suma - Number(x.libre)) >= 0.01) return null;
    for (const y of tramo) pares.push({ movimiento_id: y.id, destino_id: x.id });
    tramos.push({ destino_id: x.id, gasto: x.descripcion, fecha_gasto: x.fecha, importe: suma, cantidad: tramo.length, desde: dia(tramo[0].fecha), hasta: dia(tramo[tramo.length - 1].fecha) });
  }
  return { pares, tramos };
}

/**
 * Como porTramos, pero el corte lo dice el importe y no la fecha del gasto.
 *
 * En el Galicia de octubre de MDF la contadora cargó el impuesto en dos gastos
 * con la misma fecha (30/10): el primero con lo del 20 al 30 y, cuando el
 * extracto mostró la diferencia, otro con lo del 01 al 16 (01/12/2026). Por
 * fecha no se podían separar. Si en algún orden de los gastos los renglones del
 * banco, en orden de fecha, se cortan en tramos seguidos que dan al centavo cada
 * gasto, cada renglón va al gasto de su tramo. Hasta 5 gastos (120 órdenes).
 */
export function porTramosPorImporte(movs, gastos) {
  if (!gastos.length || gastos.length > 5) return null;
  const dia = (x) => String(x || "").slice(0, 10);
  const m = [...movs].sort((a, b) => dia(a.fecha).localeCompare(dia(b.fecha)) || (Number(a.orden) || 0) - (Number(b.orden) || 0) || a.id - b.id);
  const ordenes = (lista) => (lista.length <= 1 ? [lista] : lista.flatMap((x, i) => ordenes([...lista.slice(0, i), ...lista.slice(i + 1)]).map((r) => [x, ...r])));
  for (const orden of ordenes(gastos)) {
    const pares = [], tramos = [];
    let i = 0, bien = true;
    for (const [k, x] of orden.entries()) {
      const tramo = [];
      let suma = 0;
      const ultimo = k === orden.length - 1;
      while (i < m.length && (ultimo || suma < Number(x.libre) - 0.005)) { suma = r2(suma + Math.abs(Number(m[i].importe))); tramo.push(m[i++]); }
      if (!tramo.length || Math.abs(suma - Number(x.libre)) >= 0.01) { bien = false; break; }
      for (const y of tramo) pares.push({ movimiento_id: y.id, destino_id: x.id });
      tramos.push({ destino_id: x.id, gasto: x.descripcion, fecha_gasto: x.fecha, importe: suma, cantidad: tramo.length, desde: dia(tramo[0].fecha), hasta: dia(tramo[tramo.length - 1].fecha) });
    }
    if (bien && i === m.length) return { pares, tramos };
  }
  return null;
}

/**
 * Reparte los renglones del banco entre gastos que suman justo lo mismo.
 * Primero, día por día: si los renglones de un día suman lo que los gastos con
 * esa fecha, van a esos gastos (los de igual importe, uno a uno). Lo que queda
 * se reparte en orden de fecha; un renglón puede quedar partido entre dos
 * gastos. Trabaja en centavos. `gastos`: [{ id, fecha, libre }].
 * Devuelve { partes: [{ movimiento_id, destino_id, importe }], porDia, enOrden, partidos } o null.
 */
export function porReparto(movs, gastos) {
  const dia = (x) => String(x || "").slice(0, 10);
  const c = (n) => Math.round(Math.abs(Number(n)) * 100);
  const total = (l, f) => l.reduce((s, x) => s + f(x), 0);
  if (!movs.length || !gastos.length || total(movs, (m) => c(m.importe)) !== total(gastos, (g) => c(g.libre))) return null;
  const restoM = new Map(movs.map((m) => [m.id, c(m.importe)]));
  const restoG = new Map(gastos.map((g) => [g.id, c(g.libre)]));
  const partes = [];
  const dar = (m, g, cent) => {
    const ya = partes.find((p) => p.movimiento_id === m.id && p.destino_id === g.id);
    if (ya) ya.cent += cent; else partes.push({ movimiento_id: m.id, destino_id: g.id, cent });
    restoM.set(m.id, restoM.get(m.id) - cent); restoG.set(g.id, restoG.get(g.id) - cent);
  };
  const llenar = (ms, gs) => {
    for (const m of ms) for (const g of gs) {
      if (restoM.get(m.id) <= 0) break;
      const cent = Math.min(restoM.get(m.id), restoG.get(g.id));
      if (cent > 0) dar(m, g, cent);
    }
  };
  const porFecha = (a, b) => dia(a.fecha).localeCompare(dia(b.fecha)) || (Number(a.orden) || 0) - (Number(b.orden) || 0) || a.id - b.id;
  const m = [...movs].sort(porFecha), g = [...gastos].sort(porFecha);
  let porDia = 0;
  for (const d of [...new Set(m.map((x) => dia(x.fecha)))]) {
    const ms = m.filter((x) => dia(x.fecha) === d), gs = g.filter((x) => dia(x.fecha) === d);
    if (!gs.length || total(ms, (x) => restoM.get(x.id)) !== total(gs, (x) => restoG.get(x.id))) continue;
    for (const x of ms) { const igual = gs.find((y) => restoG.get(y.id) === restoM.get(x.id)); if (igual) dar(x, igual, restoM.get(x.id)); }
    llenar(ms, gs);
    porDia += ms.length;
  }
  const quedan = m.filter((x) => restoM.get(x.id) > 0);
  llenar(quedan, g.filter((x) => restoG.get(x.id) > 0));
  if ([...restoM.values(), ...restoG.values()].some((v) => v !== 0)) return null;
  const partesDe = new Map();
  for (const p of partes) partesDe.set(p.movimiento_id, (partesDe.get(p.movimiento_id) || 0) + 1);
  return {
    partes: partes.map((p) => ({ movimiento_id: p.movimiento_id, destino_id: p.destino_id, importe: p.cent / 100 })),
    porDia, enOrden: quedan.length, partidos: [...partesDe.values()].filter((n) => n > 1).length,
  };
}

/** La cuenta del lote, sin tocar la base: `gastos` son los de casa central de los rubros del banco. */
export function armarLote(filas, { catalogo, gastos = [], banco = null, enganchado = new Map(), reservados = new Set(), periodo = null }) {
  const bancoExtracto = bancoDeNombre(banco);
  const dia = (x) => String(x || "").slice(0, 10);
  // Los grupos: un concepto en un mes.
  const grupos = new Map();
  for (const m of filas) {
    if (m.estado !== "pendiente" || !(Number(m.importe) < 0)) continue;
    const regla = reglaBancaria(`${m.descripcion || ""}`);
    if (!regla) continue;
    const mes = String(m.fecha).slice(0, 7);
    const k = `${mes}|${regla.rubro}|${regla.clave}`;
    if (!grupos.has(k)) grupos.set(k, { clave: k, mes, regla, movs: [] });
    grupos.get(k).movs.push(m);
  }

  const lote = { a_registrar: [], ya_registrados: [], a_corregir: [], a_revisar: [] };
  for (const g of grupos.values()) {
    const movs = g.movs.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    const importe = r2(movs.reduce((s, m) => s + Math.abs(Number(m.importe)), 0));
    const desde = String(movs[0].fecha).slice(0, 10), hasta = String(movs[movs.length - 1].fecha).slice(0, 10);
    const etiqueta = g.regla.ley ? `Impuesto a los ${g.regla.clave === "creditos" ? "créditos" : "débitos"} (ley 25.413)` : g.regla.etiqueta;
    const base = {
      clave: g.clave, etiqueta, importe, cantidad: movs.length, desde, hasta, fecha: hasta, mes: g.mes, ley: !!g.regla.ley,
      movimiento_ids: movs.map((m) => m.id), movimiento_id: movs[0].id,
      descripcion: movs.length === 1 ? movs[0].descripcion : `${etiqueta}: ${movs.length} débitos del ${ddmm(desde)} al ${ddmm(hasta)}`,
    };
    // Con una parte de un mes ya terminado, el total no se puede comparar con lo
    // que cargó la contadora para el mes entero: proponía corregir el gasto a la
    // parte (el Excel del Galicia de octubre llegaba al 20/10 y se subió en
    // noviembre). Se mira cuando esté el mes completo.
    if (!mesCompleto(g.mes, periodo)) {
      const d = periodo.desde > `${g.mes}-01` ? periodo.desde : `${g.mes}-01`, h = periodo.hasta < finDeMes(g.mes) ? periodo.hasta : finDeMes(g.mes);
      lote.a_revisar.push({ ...base, mes_incompleto: true,
        motivo: `este resumen trae del ${ddmm(d)} al ${ddmm(h)}: el total del mes no se puede comparar con lo cargado. Se concilia con el resumen del mes completo` });
      continue;
    }
    const cc = conceptoPara(g.regla, catalogo);
    if (cc.error) { lote.a_revisar.push({ ...base, motivo: cc.error }); continue; }
    Object.assign(base, { rubro_id: cc.rubro.id, rubro: cc.rubro.nombre, concepto_id: cc.concepto?.id || null, concepto: cc.concepto?.nombre || null });

    // Los gastos de ese concepto en el mes (hasta una semana después: el del 30 se carga el 1°).
    const delConcepto = (x) => x.rubro_flujo_id === cc.rubro.id && (!cc.concepto || x.concepto_id === cc.concepto.id);
    const entre = (x, d, h) => dia(x.fecha) >= d && dia(x.fecha) <= h;
    // La semana siguiente trae también los gastos del mes que sigue: en el BSE
    // de julio de MDF, los 27 impuestos del 03 al 07/08 (período 08/2026, los
    // del resumen de agosto) se sumaban a los de julio, la pantalla decía que
    // "suman justo lo del banco" con $ 283.847,86 de menos en julio, y la
    // contadora borró lo que había cargado bien (07/12/2026). Uno del mes
    // siguiente que dice ser de ese mes (su período) no es de este resumen.
    const finMes = finDeMes(g.mes), mesQueSigue = correr(finMes, 1).slice(0, 7);
    const enLaVentana = (x) => entre(x, `${g.mes}-01`, finMes) ||
      (entre(x, correr(finMes, 1), correr(finMes, 7)) && String(x.periodo || "").slice(0, 7) !== mesQueSigue);
    const { gastos: enElMes, deOtroBanco, sinBanco } = deEsteBanco(gastos.filter((x) => delConcepto(x) && enLaVentana(x)), bancoExtracto, reservados);
    const libre = (x) => r2(Number(x.monto) - (enganchado.get(`gasto_admin:${x.id}`) || 0));
    const sumaDe = (l) => r2(l.reduce((s, x) => s + libre(x), 0));
    const todos = enElMes.filter((x) => libre(x) > 0.009);
    // Y los de la semana siguiente que quedan cuentan solo si hacen falta: si
    // no hay ninguno del mes (el del 30 se carga el 1°) o si con ellos el total
    // da justo lo del banco y sin ellos no.
    const delMes = todos.filter((x) => dia(x.fecha) <= finMes), cola = todos.filter((x) => dia(x.fecha) > finMes);
    const disponibles = !delMes.length || !cola.length ? todos
      : Math.abs(sumaDe(delMes) - importe) >= 0.01 && Math.abs(sumaDe(todos) - importe) < 0.01 ? todos : delMes;
    // Un gasto del concepto que no dice el banco cuenta si con él el total da
    // justo lo del banco: la contadora de MDF cargó la diferencia de octubre sin
    // poner "Galicia" (01/12/2026) y el lote le seguía proponiendo corregir el
    // otro gasto, que con eso quedaba contado dos veces.
    const sinBancoLibres = (sinBanco || []).filter((x) => libre(x) > 0.009);
    if (sinBancoLibres.length && Math.abs(sumaDe(disponibles) - importe) >= 0.01 && Math.abs(sumaDe([...disponibles, ...sinBancoLibres]) - importe) < 0.01) {
      disponibles.push(...sinBancoLibres);
      base.nota_sin_banco = `${sinBancoLibres.map((x) => `"${x.descripcion}"`).join(" y ")} no ${sinBancoLibres.length > 1 ? "dicen" : "dice"} el banco, pero con ${sinBancoLibres.length > 1 ? "ellos" : "él"} el total da justo lo del banco.`;
    }
    const resumen = (x) => ({ id: x.id, descripcion: x.descripcion, fecha: x.fecha, monto: Number(x.monto), libre: libre(x) });
    if (deOtroBanco.length) base.otro_banco = deOtroBanco.map((x) => ({ id: x.id, descripcion: x.descripcion, banco: bancoDelGasto(x), monto: Number(x.monto) }));

    if (!disponibles.length) {
      // Uno igual de un mes anterior es el cargo de ese mes, no este: las
      // comisiones fijas se repiten todos los meses por el mismo importe (la de
      // mantenimiento de $2.025 de agosto, cargada el 31/08, frenaba la de
      // septiembre). Se registra igual y se avisa, para que se vea.
      const antes = deEsteBanco(gastos.filter((x) => delConcepto(x) && entre(x, correr(`${g.mes}-01`, -DIAS_YA_REGISTRADO), correr(`${g.mes}-01`, -1))), bancoExtracto, reservados).gastos;
      const igual = [...antes].reverse().find((x) => Math.abs(Number(x.monto) - importe) < 0.01);
      const notas = [];
      if (igual) notas.push(`Hay uno igual del ${ddmm(igual.fecha)} ("${igual.descripcion}"): es el del mes anterior, este es otro cargo.`);
      if (deOtroBanco.length) notas.push(`El de este mes cargado a nombre de ${deOtroBanco.map((x) => x.banco || bancoDelGasto(x)).filter((v, i, a) => a.indexOf(v) === i).join(" y ")} es del otro resumen: no se toca.`);
      lote.a_registrar.push(notas.length ? { ...base, nota: notas.join(" ") } : base);
      continue;
    }
    const suma = r2(disponibles.reduce((s, x) => s + libre(x), 0));
    if (disponibles.length === 1) {
      const x = disponibles[0];
      if (Math.abs(libre(x) - importe) < 0.01) { lote.ya_registrados.push({ ...base, gastos: [resumen(x)], destino_id: x.id, gasto: x.descripcion, fecha_gasto: x.fecha }); continue; }
      // Corregible si es el gasto "según extracto": lo que tiene es lo que se le cargó, sin otro enganche.
      const yaTiene = enganchado.get(`gasto_admin:${x.id}`) || 0;
      if (yaTiene > 0) { lote.a_revisar.push({ ...base, gastos: [resumen(x)], importe_sistema: libre(x), motivo: `el gasto "${x.descripcion}" ya tiene $${fmt(yaTiene)} enganchados de otro resumen: revisalo a mano` }); continue; }
      lote.a_corregir.push({ ...base, gastos: [resumen(x)], destino_id: x.id, gasto: x.descripcion, fecha_gasto: x.fecha,
        importe_sistema: Number(x.monto), diferencia: r2(importe - Number(x.monto)) });
      continue;
    }
    // Varios gastos del concepto en el mes: se enganchan solo si se pueden aparear uno a uno.
    if (Math.abs(suma - importe) < 0.01 && disponibles.length === movs.length) {
      const resto = [...disponibles];
      const pares = movs.map((m) => { const i = resto.findIndex((x) => Math.abs(libre(x) - Math.abs(Number(m.importe))) < 0.01); return i >= 0 ? [m.id, resto.splice(i, 1)[0]] : null; });
      if (pares.every(Boolean)) { lote.ya_registrados.push({ ...base, gastos: disponibles.map(resumen), pares: pares.map(([m, x]) => ({ movimiento_id: m, destino_id: x.id })), gasto: `${disponibles.length} gastos`, fecha_gasto: disponibles[0].fecha }); continue; }
    }
    lote.a_revisar.push({ ...base, gastos: disponibles.map(resumen), importe_sistema: suma,
      motivo: Math.abs(suma - importe) < 0.01
        ? `hay ${disponibles.length} gastos de este concepto en el mes que suman justo lo del banco ($${fmt(importe)}), pero no se pueden aparear con los renglones: engancharlos a mano`
        : `hay ${disponibles.length} gastos de este concepto en el mes que suman $${fmt(suma)} y el banco dice $${fmt(importe)}: engancharlos a mano` });
  }

  // Por tramos. En el BSE de octubre de MDF la contadora cargó el impuesto ley
  // 25.413 en dos gastos —el del 20/10 con todo lo del 01 al 20, y el del 31/10
  // con lo del 22 al 30—, con débitos y créditos juntos. Concepto por concepto no
  // se apareaba y quedaban 45 renglones para revisar, con la plata cargada al
  // centavo. Si cada gasto es justo lo de su tramo, cada renglón va al gasto de
  // su tramo. Los créditos se juntan con los débitos solo si no tienen gasto propio.
  const porId = new Map(filas.map((m) => [m.id, m]));
  for (const r of [...lote.a_revisar]) {
    if (!(r.gastos?.length >= 2)) continue;
    const hermano = r.ley ? lote.a_registrar.find((x) => x.mes === r.mes && x.ley && x.clave !== r.clave) : null;
    for (const juntos of hermano ? [[r], [r, hermano]] : [[r]]) {
      const ids = juntos.flatMap((x) => x.movimiento_ids);
      const renglones = ids.map((id) => porId.get(id)).filter(Boolean);
      const t = porTramos(renglones, r.gastos) || porTramosPorImporte(renglones, r.gastos);
      if (!t) continue;
      for (const x of juntos) { const l = lote.a_revisar.includes(x) ? lote.a_revisar : lote.a_registrar; l.splice(l.indexOf(x), 1); }
      const desde = t.tramos[0].desde, hasta = t.tramos[t.tramos.length - 1].hasta;
      const etiqueta = juntos.length > 1 ? "Impuesto a los débitos y créditos (ley 25.413)" : r.etiqueta;
      lote.ya_registrados.push({
        clave: juntos.map((x) => x.clave).join("+"), etiqueta, importe: r2(t.tramos.reduce((s, x) => s + x.importe, 0)), cantidad: ids.length,
        desde, hasta, fecha: hasta, mes: r.mes, ley: r.ley, movimiento_ids: ids, movimiento_id: ids[0],
        descripcion: `${etiqueta}: ${ids.length} débitos del ${ddmm(desde)} al ${ddmm(hasta)}`,
        rubro_id: r.rubro_id, rubro: r.rubro, concepto_id: r.concepto_id, concepto: r.concepto,
        gastos: r.gastos, pares: t.pares, tramos: t.tramos,
        gasto: `${t.tramos.length} gastos, por tramos`, fecha_gasto: t.tramos[t.tramos.length - 1].fecha_gasto,
        nota: `Cargado en ${t.tramos.length} tramos${juntos.length > 1 ? ", con débitos y créditos juntos" : ""}: ${t.tramos
          .map((x) => `el gasto "${x.gasto}" del ${ddmm(x.fecha_gasto)} ($ ${fmt(x.importe)}) son los ${x.cantidad} renglones del ${ddmm(x.desde)} al ${ddmm(x.hasta)}`).join("; ")}. Coincide al centavo.${r.nota_sin_banco ? " " + r.nota_sin_banco : ""}`,
      });
      break;
    }
  }

  // Por reparto. Los gastos suman justo lo del banco, pero ni uno a uno ni por
  // tramos se aparean con los renglones: en el BSE de julio de MDF, 96 débitos
  // del impuesto contra 39 gastos (uno por día casi siempre, y uno grande con
  // el resto), y la contadora los tenía que enganchar a mano (10/12/2026).
  // Como la plata da justa, se reparten (`porReparto`): un renglón puede quedar
  // partido entre dos gastos.
  for (const r of [...lote.a_revisar]) {
    // Solo los que dicen «suman justo, pero no se pueden aparear»: el gasto que
    // ya tiene plata enganchada de otro resumen sigue para revisar a mano.
    if (r.mes_incompleto || !(r.gastos?.length >= 2) || !/no se pueden aparear/.test(r.motivo || "") || Math.abs(r.importe_sistema - r.importe) >= 0.01) continue;
    const renglones = r.movimiento_ids.map((id) => porId.get(id)).filter(Boolean);
    const rep = porReparto(renglones, r.gastos);
    if (!rep) continue;
    lote.a_revisar.splice(lote.a_revisar.indexOf(r), 1);
    const { motivo, importe_sistema, ...resto } = r;
    lote.ya_registrados.push({
      ...resto, partes: rep.partes, gasto: `${r.gastos.length} gastos, repartidos`, fecha_gasto: r.gastos[r.gastos.length - 1]?.fecha,
      nota: `Los ${r.gastos.length} gastos suman justo lo del banco y se reparten entre los ${renglones.length} renglones: ` +
        `${rep.porDia ? `${rep.porDia} renglones con los gastos de su mismo día` : "ninguno coincide por día"}` +
        `${rep.enOrden ? `, ${rep.enOrden} en orden de fecha` : ""}${rep.partidos ? ` (${rep.partidos} quedan partidos entre dos gastos)` : ""}. Coincide al centavo.${r.nota_sin_banco ? " " + r.nota_sin_banco : ""}`,
    });
  }

  // Un concepto que la contadora sumó dentro de otro: en el BSE de octubre cargó
  // el impuesto a los créditos ($76.800) dentro del de débitos ($353.152,02 =
  // $276.352,02 + $76.800) y la comisión de $6.000 dentro del mantenimiento
  // ($8.025). El lote proponía registrar los $76.800 aparte: quedaban dos veces.
  // Si lo que sobra en un concepto es justo lo que falta en otro, se dice.
  const sobra = (x) => r2((x.importe_sistema ?? 0) - x.importe);
  for (const r of [...lote.a_registrar]) {
    const corregir = lote.a_corregir.find((x) => x.mes === r.mes && sobra(x) > 0.009 && Math.abs(sobra(x) - r.importe) < 0.01);
    if (corregir) {
      r.nota = [r.nota, `Estaba sumado en "${corregir.gasto}" ($ ${fmt(corregir.importe_sistema)}): al aplicar el lote se separa, sin cambiar el total.`].filter(Boolean).join(" ");
      corregir.nota = `Tiene sumados los $ ${fmt(r.importe)} de ${r.etiqueta}, que se registran aparte.`;
      continue;
    }
    const revisar = lote.a_revisar.find((x) => x.mes === r.mes && x.importe_sistema !== undefined && sobra(x) > 0.009 && Math.abs(sobra(x) - r.importe) < 0.01);
    if (revisar) {
      lote.a_registrar.splice(lote.a_registrar.indexOf(r), 1);
      lote.a_revisar.push({ ...r, motivo: `parece estar sumado en ${revisar.etiqueta}: lo cargado ahí pasa al banco en $ ${fmt(sobra(revisar))}, justo esto. Si es así, corregí ese gasto antes; registrarlo ahora lo contaría dos veces` });
      revisar.motivo += `. Lo de más ($ ${fmt(sobra(revisar))}) es lo mismo que ${r.etiqueta}: puede estar sumado acá`;
    }
  }
  const total = (l) => r2(l.reduce((s, x) => s + x.importe, 0));
  lote.total_a_registrar = total(lote.a_registrar);
  lote.total_ya_registrados = total(lote.ya_registrados);
  lote.total_a_corregir = total(lote.a_corregir);
  lote.total_a_revisar = total(lote.a_revisar);
  return lote;
}

// El pago que deja el banco: débito automático, confirmado, en la fecha del extracto.
async function pagarPorDebito(gasto, importe, fecha, banco, usuarioId, transaction) {
  const pago = await Pago.create({
    fecha, medio: "debito_automatico", importe, estado: "confirmado",
    banco: banco || null, referencia: "Débito del banco (extracto)", creado_por_id: usuarioId ?? null,
  }, { transaction });
  await PagoImputacion.create({ pago_id: pago.id, gasto_admin_id: gasto.id, importe }, { transaction });
  return pago;
}

/**
 * El gasto de casa central de un concepto del banco en el mes: con su rubro y
 * concepto, por el total, pagado por débito automático en la fecha del último
 * renglón, repartido entre las obras como cualquier gasto de estructura.
 */
export async function registrarGastoBancario({ item, banco, usuarioId, transaction }) {
  const concepto = item.concepto_id ? await ConceptoGasto.findByPk(item.concepto_id, { transaction }) : null;
  const rubro = await RubroFlujo.findByPk(item.rubro_id, { transaction });
  const aCuenta = concepto?.a_cuenta_impuesto || rubro?.a_cuenta_impuesto || null;
  const obras = await Obra.findAll({ paranoid: false, transaction });
  const reparto = calcularReparto(obras, item.fecha);
  const mes = item.fecha.slice(5, 7) + "/" + item.fecha.slice(0, 4);
  const descripcion = item.cantidad > 1
    ? `Según extracto${banco ? ` ${banco}` : ""} ${mes}: ${item.etiqueta}, ${item.cantidad} débitos del ${ddmm(item.desde)} al ${ddmm(item.hasta)}`
    : `${item.descripcion}${banco ? ` (extracto ${banco})` : ""}`;
  const g = await GastoAdministrativo.create({
    fecha: item.fecha, descripcion: descripcion.slice(0, 255),
    categoria: "impuestos", monto: item.importe, forma_pago: "debito_automatico", periodo: item.fecha.slice(0, 7),
    proveedor: banco || null, rubro_flujo_id: rubro?.id || null, concepto_id: concepto?.id || null,
    a_cuenta_impuesto: aCuenta, prorrateo_snapshot: reparto.length ? reparto : null,
  }, { transaction });
  // El banco ya lo debitó: queda pagado ese día.
  await pagarPorDebito(g, item.importe, item.fecha, banco, usuarioId, transaction);
  return g;
}

// Lo que el lote no puede hacer solo y la contadora tiene que corregir desde
// el gasto: es un aviso para ella, no una falla del servidor (409).
export class LoteBancarioError extends Error {}

/**
 * Corrige el importe del gasto del banco del mes con el total del extracto.
 * Solo el gasto "según extracto": sin IVA discriminado y con a lo sumo un pago
 * que lo cubre entero (lo que deja el formulario o el lote). Si tiene otra
 * cosa, se corrige a mano desde el gasto: acá no se adivina.
 * IVA discriminado es IVA de verdad. Un gasto sin comprobante guarda el neto
 * gravado igual al monto y el IVA en cero: antes se miraba también el neto, y
 * ningún impuesto del banco cargado desde el formulario se podía corregir
 * («tiene IVA discriminado», BSE de septiembre de MDF, 16/12/2026).
 */
export async function corregirGastoBancario({ item, banco, usuarioId, transaction }) {
  const g = await GastoAdministrativo.findByPk(item.destino_id, { transaction });
  if (!g) throw new LoteBancarioError(`El gasto "${item.gasto}" ya no existe.`);
  if (Math.abs(Number(g.monto) - item.importe_sistema) >= 0.01) throw new LoteBancarioError(`El gasto "${g.descripcion}" cambió desde que se abrió el resumen.`);
  if (Number(g.iva) >= 0.01) throw new LoteBancarioError(`El gasto "${g.descripcion}" tiene IVA discriminado ($ ${fmt(g.iva)}): corregilo desde el gasto.`);
  const imputaciones = await PagoImputacion.findAll({ where: { gasto_admin_id: g.id }, include: [{ model: Pago, as: "pago", required: true, where: { estado: "confirmado" } }], transaction });
  if (imputaciones.length > 1) throw new LoteBancarioError(`El gasto "${g.descripcion}" tiene ${imputaciones.length} pagos: corregilo a mano desde el gasto.`);
  const imp = imputaciones[0];
  if (imp) {
    const otras = await PagoImputacion.count({ where: { pago_id: imp.pago_id }, transaction });
    if (otras > 1 || Math.abs(Number(imp.importe) - Number(g.monto)) >= 0.01) throw new LoteBancarioError(`El pago del gasto "${g.descripcion}" cubre otras cosas: corregilo a mano desde el gasto.`);
  }
  const antes = Number(g.monto);
  // Sin IVA, el neto gravado es el monto (menos lo no gravado): acompaña la corrección.
  const datos = { monto: item.importe };
  if (Number(g.neto_gravado) > 0) datos.neto_gravado = r2(Math.max(0, item.importe - Number(g.no_gravado || 0)));
  await g.update(datos, { transaction });
  if (imp) {
    await imp.update({ importe: item.importe }, { transaction });
    await imp.pago.update({ importe: item.importe }, { transaction });
  } else {
    await pagarPorDebito(g, item.importe, item.fecha, banco, usuarioId, transaction);
  }
  return { gasto: g, antes };
}
