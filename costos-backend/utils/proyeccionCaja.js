// La proyección de caja: con cuánta plata se cierra el mes en curso y el
// siguiente (pedido de un socio, 05/11/2026).
//
// Lo que se decidió:
//   - GASTOS: cada rubro proyecta el promedio de lo que salió en los tres meses
//     anteriores. Es el mismo "gastos por categoría" del flujo de caja
//     (utils/flujoCajaLineas.js), rubro por rubro. Si los cheques que vencen
//     ese mes en un rubro suman más que el promedio, va lo de los cheques: esa
//     plata ya está comprometida, y un mes de compras grandes el promedio la
//     subestima.
//   - INGRESOS: los dan los gerentes (models/CobroEsperado.js). No se
//     promedian: un certificado de $170 M que se corre cinco días cambia el
//     mes entero, y el sistema no sabe qué está presentado (los certificados
//     se cargan el día que se cobran).
//
// Más allá del mes siguiente no se proyecta. El 1° de cada mes ya están
// entregados entre el 82 y el 100 % de los cheques que vencen en él. El 1° del
// mes anterior, solo la mitad (Falube, septiembre a noviembre de 2026): los
// cheques se dan a 30 días.
//
// Lo que no es gasto —préstamos con otras empresas, socios, inversiones— no se
// promedia: en MDF fue de $0,4 M a $237 M por mes entre mayo y julio. Entra solo
// lo que ya tiene un cheque entregado.

import { Op } from "sequelize";
import Cheque from "../models/Cheque.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import RubroFlujo, { CATEGORIAS_FLUJO, NOMBRE_CATEGORIA } from "../models/RubroFlujo.js";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import CobroEsperado from "../models/CobroEsperado.js";
import Obra from "../models/Obra.js";
import { lineasDeCaja, categoriaDeTipo } from "./flujoCajaLineas.js";
import { IMPUESTOS_A_CUENTA } from "./clasificacionGasto.js";
import { estaAnulado, estaRechazado } from "./cheques.js";
import { saldoAlInicioDe } from "./saldoCaja.js";
import { NOMBRES_MES } from "./periodos.js";
import { hoyArgentina } from "./fechas.js";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const dia = (f) => (f ? String(f).slice(0, 10) : null);
const MESES_BASE = 3;
// Lo que se promedia: el gasto y lo pagado a cuenta de impuestos (las
// percepciones salen con cada compra). Movimientos e inversiones, no.
const SE_PROMEDIA = new Set(["gasto", "a_cuenta"]);

export const CONCEPTOS_COBRO = {
  certificado: "Certificado",
  anticipo: "Anticipo",
  fondo_reparo: "Devolución del fondo de reparo",
  redeterminacion: "Redeterminación de precios",
  otro: "Otro",
};
export const CONFIANZAS = ["seguro", "probable", "dudoso"];

export function esMesValido(m) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ""));
}
export function mesCorrido(m, n) {
  let [a, x] = m.split("-").map(Number);
  x += n;
  while (x > 12) { x -= 12; a++; }
  while (x < 1) { x += 12; a--; }
  return `${a}-${String(x).padStart(2, "0")}`;
}
const ultimoDia = (m) => {
  const [a, x] = m.split("-").map(Number);
  return `${m}-${String(new Date(Date.UTC(a, x, 0)).getUTCDate()).padStart(2, "0")}`;
};
export const nombreDeMes = (m) => `${NOMBRES_MES[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
// Las categorías del informe; lo que no cae en ninguna va a administrativos, como en el flujo.
const categoriaDe = (c) => (CATEGORIAS_FLUJO.includes(c) ? c : "administrativos_financieros");
const clave = (categoria, rubro) => `${categoriaDe(categoria)}|${rubro}`;

// El rubro de un cheque es el de su gasto, nombrado igual que en el flujo de
// caja (renglonesDeGasto en utils/flujoCajaLineas.js): si no, el cheque y el
// promedio caerían en renglones distintos del mismo rubro.
function rubroDelGasto(g, esAdmin, rubros) {
  const rubro = g.rubro_flujo_id ? rubros.get(g.rubro_flujo_id) : null;
  const categoria = rubro?.categoria || (esAdmin
    ? ({ materiales: "materiales", equipos: "equipos", inversiones: "inversiones" }[g.categoria] || "administrativos_financieros")
    : categoriaDeTipo(g.tipo));
  const nombre = g.a_cuenta_impuesto
    ? `A cuenta de impuestos — ${IMPUESTOS_A_CUENTA[g.a_cuenta_impuesto]?.texto || g.a_cuenta_impuesto}`
    : rubro?.nombre || (esAdmin ? `(${g.categoria || "sin clasificar"})` : `(${g.subtipo || g.tipo || "sin clasificar"})`);
  const naturaleza = g.a_cuenta_impuesto ? "a_cuenta" : (rubro?.naturaleza || "gasto");
  return { categoria, rubro: nombre, naturaleza };
}

// Los cheques propios que vencen hasta el último mes proyectado, ya
// clasificados: o en un rubro de gasto, o como plata que sale y no es gasto.
async function chequesClasificados(hasta) {
  const cheques = (await Cheque.findAll({
    where: { origen: "propio", fecha_vencimiento: { [Op.lte]: hasta } },
    include: [
      { model: Gasto, as: "gasto", required: false },
      { model: GastoAdministrativo, as: "gastoAdmin", required: false },
    ],
  })).filter((c) => !estaAnulado(c) && !estaRechazado(c));
  const rubros = new Map((await RubroFlujo.findAll()).map((r) => [r.id, r]));
  // Un cheque que pagó un préstamo o algo por cuenta de otra empresa es esa plata, no un gasto.
  const conDeuda = new Set((cheques.length ? await ObligacionRelacionada.findAll({
    where: { cheque_id: { [Op.in]: cheques.map((c) => c.id) } }, attributes: ["cheque_id"],
  }) : []).map((o) => o.cheque_id));

  return cheques.map((c) => {
    const base = {
      id: c.id, numero: c.numero, importe: r2(c.importe), estado: c.estado,
      vencimiento: dia(c.fecha_vencimiento), beneficiario: c.beneficiario || null,
      detalle: c.concepto || null,
    };
    if (c.caja_id) return { ...base, es_gasto: false, rubro: "Cheque para la caja de un socio" };
    if (c.cancelacion_id || conDeuda.has(c.id)) return { ...base, es_gasto: false, rubro: "Préstamo o devolución con otra empresa" };
    if (c.movimiento_socio_id) return { ...base, es_gasto: false, rubro: "Movimiento de un socio" };
    const g = c.gasto || c.gastoAdmin;
    // El cheque de un gasto que está en la papelera: se fue con su gasto.
    if ((c.gasto_id || c.gasto_admin_id) && !g) return null;
    if (!g) return { ...base, es_gasto: true, categoria: "administrativos_financieros", rubro: "Cheques sin gasto asignado" };
    const r = rubroDelGasto(g, !c.gasto, rubros);
    return { ...base, es_gasto: SE_PROMEDIA.has(r.naturaleza), categoria: r.categoria, rubro: r.rubro };
  }).filter(Boolean);
}

/**
 * La proyección de `mes` (AAAA-MM) y del siguiente.
 * @param {{ mes?: string, hoy?: string }} opciones
 */
export async function proyeccionDeCaja({ mes, hoy = hoyArgentina() } = {}) {
  const primero = mes || hoy.slice(0, 7);
  const proyectados = [primero, mesCorrido(primero, 1)];
  const base = [3, 2, 1].map((n) => mesCorrido(primero, -n));
  const finProyeccion = ultimoDia(proyectados[1]);

  // ── El promedio de cada rubro: lo que salió en los tres meses anteriores ──
  const { lineas: lineasBase } = await lineasDeCaja({ desde: `${base[0]}-01`, hasta: ultimoDia(base[2]) });
  const promedios = new Map(); // clave -> { categoria, rubro, por_mes: [a, b, c] }
  const totalBase = base.map(() => 0);
  for (const l of lineasBase) {
    // Lo que pagó otra empresa por nosotros no sale de esta caja.
    if (!(l.importe > 0) || !SE_PROMEDIA.has(l.naturaleza) || l.pagado_por_otra_empresa) continue;
    const i = base.indexOf(dia(l.fecha).slice(0, 7));
    if (i < 0) continue;
    const k = clave(l.categoria, l.rubro);
    const p = promedios.get(k) || { categoria: categoriaDe(l.categoria), rubro: l.rubro, por_mes: base.map(() => 0) };
    p.por_mes[i] = r2(p.por_mes[i] + l.importe);
    totalBase[i] = r2(totalBase[i] + l.importe);
    promedios.set(k, p);
  }

  // ── Lo que salió de verdad en los meses proyectados, hasta hoy ──
  const real = new Map(); // mes -> clave -> importe
  if (`${primero}-01` <= hoy) {
    const hasta = hoy < finProyeccion ? hoy : finProyeccion;
    const { lineas } = await lineasDeCaja({ desde: `${primero}-01`, hasta });
    for (const l of lineas) {
      if (!(l.importe > 0) || !SE_PROMEDIA.has(l.naturaleza) || l.pagado_por_otra_empresa) continue;
      const m = dia(l.fecha).slice(0, 7);
      const porClave = real.get(m) || new Map();
      const k = clave(l.categoria, l.rubro);
      porClave.set(k, r2((porClave.get(k) || 0) + l.importe));
      real.set(m, porClave);
    }
  }

  // ── Los cheques: lo que vence en cada mes, y lo vencido sin debitar ──
  const cheques = await chequesClasificados(finProyeccion);
  const vencidos = cheques.filter((c) => c.estado === "pendiente" && c.vencimiento < `${primero}-01`);

  // ── Lo que esperan cobrar los gerentes ──
  const cobros = (await CobroEsperado.findAll({
    where: { estado: "esperado", fecha_esperada: { [Op.lte]: finProyeccion } },
    include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"], paranoid: false }],
    order: [["fecha_esperada", "ASC"], ["id", "ASC"]],
  })).map((c) => ({
    id: c.id, obra_id: c.obra_id, obra: c.obra?.nombre || null, concepto: c.concepto,
    concepto_nombre: CONCEPTOS_COBRO[c.concepto] || c.concepto, detalle: c.detalle || null,
    importe: r2(c.importe), fecha_esperada: dia(c.fecha_esperada), confianza: c.confianza,
    informado_por: c.informado_por || null, observaciones: c.observaciones || null,
    // Esperado para antes de este mes y todavía sin marcar: se sigue esperando, en este mes.
    atrasado: dia(c.fecha_esperada) < `${primero}-01`,
  }));

  const inicio = await saldoAlInicioDe(`${primero}-01`);
  let saldo = inicio.importe;
  let saldoSeguro = inicio.importe;
  const meses = proyectados.map((m, i) => {
    const desde = `${m}-01`, hasta = ultimoDia(m);
    const delMes = cheques.filter((c) => c.vencimiento >= desde && c.vencimiento <= hasta);

    // Cada rubro: el promedio, los cheques del mes, y el mayor de los dos.
    const chequesPorClave = new Map();
    for (const c of delMes.filter((c) => c.es_gasto)) {
      const k = clave(c.categoria, c.rubro);
      const x = chequesPorClave.get(k) || { categoria: categoriaDe(c.categoria), rubro: c.rubro, importe: 0, cheques: [] };
      x.importe = r2(x.importe + c.importe);
      x.cheques.push(c);
      chequesPorClave.set(k, x);
    }
    const realDelMes = desde <= hoy ? real.get(m) || new Map() : null;
    const porCategoria = new Map(CATEGORIAS_FLUJO.map((c) => [c, []]));
    for (const k of new Set([...promedios.keys(), ...chequesPorClave.keys()])) {
      const p = promedios.get(k), ch = chequesPorClave.get(k);
      const promedio = p ? r2(p.por_mes.reduce((s, x) => s + x, 0) / MESES_BASE) : 0;
      const enCheques = ch?.importe || 0;
      const proyectado = Math.max(promedio, enCheques);
      if (proyectado <= 0.005) continue;
      const categoria = (p || ch).categoria;
      porCategoria.get(categoria).push({
        rubro: (p || ch).rubro, promedio, por_mes: p ? p.por_mes : base.map(() => 0),
        cheques: enCheques, cantidad_cheques: ch?.cheques.length || 0,
        proyectado: r2(proyectado), fuente: enCheques > promedio ? "cheques" : "promedio",
        real: realDelMes ? r2(realDelMes.get(k) || 0) : null,
      });
    }
    const categorias = CATEGORIAS_FLUJO.map((c) => {
      const rubros = porCategoria.get(c).sort((a, b) => b.proyectado - a.proyectado);
      return {
        categoria: c, nombre: NOMBRE_CATEGORIA[c],
        total: r2(rubros.reduce((s, r) => s + r.proyectado, 0)),
        real: realDelMes ? r2(rubros.reduce((s, r) => s + r.real, 0)) : null,
        rubros,
      };
    }).filter((c) => c.rubros.length);
    const gastos = r2(categorias.reduce((s, c) => s + c.total, 0));

    // Lo que sale y no es gasto, con cheque ya entregado.
    const movimientos = delMes.filter((c) => !c.es_gasto);
    const totalMovimientos = r2(movimientos.reduce((s, c) => s + c.importe, 0));
    // Lo vencido sin débito marcado sale en el primer mes: o salió y falta marcarlo, o sale en cualquier momento.
    const vencidosDelMes = i === 0 ? vencidos : [];
    const totalVencidos = r2(vencidosDelMes.reduce((s, c) => s + c.importe, 0));

    const cobrosDelMes = cobros.filter((c) => (i === 0 ? c.fecha_esperada <= hasta : c.fecha_esperada >= desde && c.fecha_esperada <= hasta));
    const porConfianza = Object.fromEntries(CONFIANZAS.map((n) => [n, r2(cobrosDelMes.filter((c) => c.confianza === n).reduce((s, c) => s + c.importe, 0))]));
    const ingresos = r2(cobrosDelMes.reduce((s, c) => s + c.importe, 0));

    const egresos = r2(gastos + totalMovimientos + totalVencidos);
    const saldoInicial = saldo, saldoInicialSeguro = saldoSeguro;
    saldo = r2(saldo + ingresos - egresos);
    saldoSeguro = r2(saldoSeguro + porConfianza.seguro - egresos);
    return {
      periodo: m, nombre: nombreDeMes(m), en_curso: desde <= hoy && hoy <= hasta,
      saldo_inicial: saldoInicial, saldo_inicial_seguro: saldoInicialSeguro,
      ingresos: { total: ingresos, ...porConfianza, cobros: cobrosDelMes },
      gastos: {
        total: gastos,
        // Cuánto del gasto proyectado ya está firmado en cheques.
        en_cheques: r2(categorias.reduce((s, c) => s + c.rubros.reduce((x, r) => x + Math.min(r.cheques, r.proyectado), 0), 0)),
        real: realDelMes ? r2(categorias.reduce((s, c) => s + (c.real || 0), 0)) : null,
        categorias,
      },
      movimientos: { total: totalMovimientos, cheques: movimientos },
      vencidos: { total: totalVencidos, cheques: vencidosDelMes },
      egresos,
      saldo_final: saldo,
      saldo_final_seguro: saldoSeguro,
    };
  });

  // ── Lo que hace falta saber para leerla ──
  const advertencias = [];
  const plata = (n) => `$${Number(n).toLocaleString("es-AR", { maximumFractionDigits: 0 })}`;
  if (inicio.origen === "calculado") {
    advertencias.push(`El saldo con que arranca ${nombreDeMes(primero).toLowerCase()} lo calcula el sistema con lo cargado (no hay saldo inicial del año cargado). Si no coincide con el banco, escribí el real arriba.`);
  }
  base.forEach((m, i) => {
    if (totalBase[i] <= 0) advertencias.push(`En ${nombreDeMes(m).toLowerCase()} no figura ningún gasto pagado: el promedio lo cuenta como cero y la proyección queda corta.`);
  });
  if (vencidos.length) {
    advertencias.push(`${vencidos.length} cheque(s) vencidos por ${plata(vencidos.reduce((s, c) => s + c.importe, 0))} no tienen el débito marcado: se cuentan como salida de ${nombreDeMes(primero).toLowerCase()}. Si ya se debitaron, marcarlos en Cheques; si no, se cuentan dos veces.`);
  }
  const atrasados = cobros.filter((c) => c.atrasado);
  if (atrasados.length) {
    advertencias.push(`${atrasados.length} cobro(s) esperados para antes de ${nombreDeMes(primero).toLowerCase()} siguen sin marcarse: se cuentan en este mes. Si entraron, marcalos cobrados; si no van a entrar, descartalos.`);
  }
  for (const m of meses.filter((x) => !x.ingresos.cobros.length)) {
    advertencias.push(`No hay cobros esperados cargados para ${m.nombre.toLowerCase()}: la proyección de ese mes no tiene ingresos.`);
  }
  for (const m of meses.filter((x) => /-(06|12)$/.test(x.periodo))) {
    advertencias.push(`En ${m.nombre.toLowerCase()} se paga el aguinaldo y el promedio no lo trae: los sueldos y jornales de ese mes van a ser cerca de un 50 % más.`);
  }

  return { hoy, base, base_nombres: base.map(nombreDeMes), saldo_inicial_origen: inicio.origen, meses, advertencias };
}
