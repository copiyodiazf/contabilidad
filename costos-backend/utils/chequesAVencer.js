// Los cheques que vencen en un período, como los necesita quien tiene que
// tener la plata en el banco: número, proveedor, vencimiento, obra e importe.
// Lo comparten los recuadros de Cheques (cada período se ve, y se baja en Excel
// o en PDF) y el correo de los lunes a las 9 con los de la semana (pedido de
// un socio, 16/10/2026). El aviso de WhatsApp de los lunes sigue aparte.
//
// Un cheque que paga varias facturas sale UNA vez, por lo que dice el papel:
// es lo que el banco va a debitar. Así el total de la lista es el mismo que el
// del recuadro (/cheques/vencimientos), que también suma todas sus partes.

import { Op } from "sequelize";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import Cheque from "../models/Cheque.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import GastoObra from "../models/GastoObra.js";
import Obra from "../models/Obra.js";
import Configuracion from "../models/Configuracion.js";
import { unirCompartidos, estaAnulado } from "./cheques.js";
import { etiquetaDeBanco } from "./bancoDeCheque.js";
import { hoyArgentinaDate, aISODate } from "./fechas.js";
import { empresa, marca } from "../config/empresa.js";
import { sendMail } from "./mailer.js";
import { fechaCorta, ahoraTexto, leerLogo, medidasJpeg, encabezadoPdf, piesPdf } from "./marcaPapeles.js";

export { fechaCorta };
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const pesos = (n) => Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ── Los períodos ─────────────────────────────────────────────────────────
// La semana de los cheques va de sábado a viernes: la del recuadro "Esta
// semana", la del aviso de WhatsApp y la del correo de los lunes. Lo que vence
// el sábado o el domingo se debita el lunes, así que el lunes ya lo incluye.
// `cual` 0 es la actual, 1 la que viene.
export function semanaDeCheques(hoy, cual = 0) {
  const dia = hoy.getDay(); // 0=dom ... 6=sab
  const sab = new Date(hoy);
  sab.setDate(hoy.getDate() + (dia === 6 ? 0 : -(dia + 1)) + 7 * cual);
  const vie = new Date(sab);
  vie.setDate(sab.getDate() + 6);
  return { desde: aISODate(sab), hasta: aISODate(vie) };
}
export function mesDeCheques(hoy, cual = 0) {
  const ini = new Date(hoy.getFullYear(), hoy.getMonth() + cual, 1);
  const fin = new Date(hoy.getFullYear(), hoy.getMonth() + cual + 1, 0);
  return { desde: aISODate(ini), hasta: aISODate(fin) };
}
export function periodosDeCheques(hoy = hoyArgentinaDate()) {
  const ayer = new Date(hoy); ayer.setDate(hoy.getDate() - 1);
  return [
    { clave: "vencidos", nombre: "Vencidos sin debitar", desde: null, hasta: aISODate(ayer) },
    { clave: "esta_semana", nombre: "Esta semana", ...semanaDeCheques(hoy, 0) },
    { clave: "proxima_semana", nombre: "La semana que viene", ...semanaDeCheques(hoy, 1) },
    { clave: "este_mes", nombre: "Este mes", ...mesDeCheques(hoy, 0) },
    { clave: "proximo_mes", nombre: "El mes que viene", ...mesDeCheques(hoy, 1) },
  ];
}

// La 1Q y la 2Q de un mes, como las cuenta la contadora: del 1 al 15 y del 16
// a fin de mes (pedido del 30/10/2026). Las dos del mismo mes, que se elige
// ("AAAA-MM"; sin mes, el de hoy): la primera versión mostraba la quincena en
// curso y la siguiente, y a fin de mes salían una de octubre y otra de
// noviembre, y un socio lo vio desprolijo.
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const esMes = (s) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || ""));
export function mesDeQuincenas(mes, hoy = hoyArgentinaDate()) {
  const [anio, m] = esMes(mes) ? String(mes).split("-").map(Number) : [hoy.getFullYear(), hoy.getMonth() + 1];
  return { anio, m, mes: `${anio}-${String(m).padStart(2, "0")}`, nombre: `${MESES[m - 1]} de ${anio}` };
}
export function quincenasDelMes(mes, hoy = hoyArgentinaDate()) {
  const { anio, m, mes: aaaamm, nombre } = mesDeQuincenas(mes, hoy);
  const ultimo = new Date(anio, m, 0).getDate();
  return [1, 2].map((q) => ({
    clave: `quincena_${q}`, mes: aaaamm, nombre: `${q}Q`, frase: `la ${q}ª quincena de ${nombre} (${q}Q)`,
    desde: `${aaaamm}-${q === 1 ? "01" : "16"}`, hasta: `${aaaamm}-${q === 1 ? "15" : ultimo}`,
  }));
}

// ── De quién es y de qué obra ────────────────────────────────────────────
// Un gasto repartido entre obras (utils/repartoGasto.js) dice todas; uno de
// casa central es de la oficina, salvo lo que va directo a una obra.
function obrasDeParte(p) {
  const deReparto = (rep) => (rep || []).map((x) => x.oficina ? "Oficina" : x.obra?.nombre
    || (x.cuenta_relacionada_id ? "Otra empresa" : x.socio_id ? "Retiro de socio" : null)).filter(Boolean);
  if (p.gasto) {
    const rep = deReparto(p.gasto.reparto);
    return rep.length ? rep : [p.gasto.obra?.nombre || "Sin obra"];
  }
  if (p.gastoAdmin) return ["Casa central", ...deReparto(p.gastoAdmin.reparto)];
  if (p.cancelacion) return ["Devolución a otra empresa"];
  if (p.movimientoSocio) return [`Socio${p.movimientoSocio.socio?.nombre ? `: ${p.movimientoSocio.socio.nombre}` : ""}`];
  if (p.origen === "tercero") return ["Cheque de tercero"];
  return ["Sin gasto asignado"];
}
const proveedorDeParte = (p) => p.gasto?.proveedor || p.gastoAdmin?.proveedor || p.beneficiario || p.movimientoSocio?.socio?.nombre || null;

// Los pendientes que vencen entre `desde` y `hasta` (sin `desde`: todo lo
// vencido hasta `hasta`), uno por papel, ordenados por vencimiento y número.
export async function chequesAVencer({ desde = null, hasta }) {
  const cheques = await Cheque.findAll({
    where: { estado: "pendiente", fecha_vencimiento: desde ? { [Op.between]: [desde, hasta] } : { [Op.lte]: hasta } },
    include: [
      { model: Gasto, as: "gasto", required: false, include: [
        { model: Obra, as: "obra", attributes: ["id", "nombre"] },
        { model: GastoObra, as: "reparto", required: false, include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }] },
      ] },
      { model: GastoAdministrativo, as: "gastoAdmin", required: false, include: [
        { model: GastoObra, as: "reparto", required: false, include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }] },
      ] },
      { association: "cancelacion", required: false },
      { association: "movimientoSocio", required: false, include: [{ association: "socio", attributes: ["id", "nombre"] }] },
      { association: "cuentaBancaria", required: false, attributes: ["id", "nombre", "banco"] },
    ],
  });
  return filasDeCheques(cheques);
}

// Los renglones de una lista de cheques, uno por papel, por vencimiento y
// número. Los usan los recuadros (todos pendientes) y el listado de Cheques
// exportado (con su estado: los anulados se ven pero no suman, como en la
// pantalla). El banco se escribe siempre igual (utils/bancoDeCheque.js):
// "BSE Falube" y "BSE" eran la misma cuenta y salían separadas.
export function filasDeCheques(cheques) {
  const unicos = (a) => [...new Set(a.filter(Boolean))];
  const filas = unirCompartidos(cheques).map((ch) => ({
    id: ch.id,
    numero: String(ch.numero),
    proveedor: unicos(ch.partes.map(proveedorDeParte)).join(" / ") || "—",
    vencimiento: String(ch.fecha_vencimiento).slice(0, 10),
    obra: unicos(ch.partes.flatMap(obrasDeParte)).join(", "),
    importe: r2(ch.importe),
    cuenta: etiquetaDeBanco(ch.cuentaBancaria?.banco || ch.banco || ch.cuentaBancaria?.nombre),
    facturas: ch.partes.length,
    estado: ch.estado,
    fecha_pago: ch.fecha_pago ? String(ch.fecha_pago).slice(0, 10) : null,
    suma: !estaAnulado(ch),
  }));
  const num = (f) => Number(String(f.numero).replace(/\D/g, "")) || 0;
  filas.sort((a, b) => a.vencimiento.localeCompare(b.vencimiento) || num(a) - num(b));
  return filas;
}

// Un período por su clave (esta_semana, proxima_semana…, o quincena_1 y
// quincena_2 del `mes`), con sus cheques.
export async function periodoConCheques(clave, hoy = hoyArgentinaDate(), { mes } = {}) {
  const p = [...periodosDeCheques(hoy), ...quincenasDelMes(mes, hoy)].find((x) => x.clave === clave);
  if (!p) return null;
  const cheques = await chequesAVencer(p);
  return { ...p, cheques, cantidad: cheques.length, total: r2(cheques.reduce((s, c) => s + c.importe, 0)) };
}

// "Cheques que vencen la semana que viene", "Cheques vencidos sin debitar",
// "Cheques que vencen la 2ª quincena de octubre de 2026 (2Q)".
// El listado exportado trae su propio título y, en vez del período, sus filtros.
export const tituloDe = (p) => p.titulo || (p.clave === "vencidos" ? "Cheques vencidos sin debitar" : `Cheques que vencen ${p.frase || p.nombre.toLowerCase()}`);
const rangoEnTexto = (p) => p.subtitulo || (p.desde ? `del ${fechaCorta(p.desde)} al ${fechaCorta(p.hasta)}` : `hasta el ${fechaCorta(p.hasta)}`);
const bajadaDe = (p) => (p.titulo ? mayus(rangoEnTexto(p)) : `${mayus(rangoEnTexto(p))} · pendientes de débito`);
const etiquetaTotal = (p) => (p.titulo ? "Total" : "Total a cubrir");
const sinCheques = (p) => p.vacio || "No hay cheques pendientes en este período.";
const estadoTexto = (c) => (c.estado === "pagado" ? `Debitado${c.fecha_pago ? ` ${fechaCorta(c.fecha_pago)}` : ""}`
  : c.estado === "rechazado" ? "Rechazado" : c.estado === "anulado" ? "Anulado" : "Pendiente");
export const nombreDeArchivo = (p, ext) => (p.archivo ? `${p.archivo}.${ext}`
  : `${tituloDe(p)} ${p.desde ? `${fechaCorta(p.desde)} al ${fechaCorta(p.hasta)}` : `al ${fechaCorta(p.hasta)}`}`.replace(/\//g, "-") + `.${ext}`);

// ── Cómo se presentan: con la marca de la empresa ────────────────────────
// Los tres papeles (PDF, Excel y correo) llevan el logo y los colores de la
// empresa que los arma (config/empresa.js → marca) y los cheques agrupados
// por día de vencimiento, con lo que hay que tener ese día y en cada banco:
// es como se lee para saber cuánta plata poner. La primera versión salía en
// blanco y negro, sin logo, y un socio la vio "seca" (16/10/2026).
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const diaDe = (iso) => { const [a, m, d] = String(iso).slice(0, 10).split("-").map(Number); return DIAS[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]; };
const mayus = (s) => String(s || "").charAt(0).toUpperCase() + String(s || "").slice(1);
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const cuentaCorta = (c) => String(c || "").trim().toUpperCase() || "SIN BANCO";

// Los cheques de un período por día de vencimiento, y lo que sale de cada
// banco. Lo anulado de un listado se ve en su día pero no suma.
export function resumenDelPeriodo(p) {
  const porDia = new Map(), porCuenta = new Map();
  for (const c of p.cheques) {
    const d = porDia.get(c.vencimiento) || { fecha: c.vencimiento, dia: diaDe(c.vencimiento), cheques: [], total: 0 };
    d.cheques.push(c); porDia.set(c.vencimiento, d);
    if (c.suma === false) continue;
    d.total = r2(d.total + c.importe);
    const k = cuentaCorta(c.cuenta);
    porCuenta.set(k, r2((porCuenta.get(k) || 0) + c.importe));
  }
  return {
    dias: [...porDia.values()],
    cuentas: [...porCuenta.entries()].map(([cuenta, total]) => ({ cuenta, total })).sort((a, b) => b.total - a.total),
  };
}

// ── Excel ────────────────────────────────────────────────────────────────
export async function excelDeCheques(p) {
  const M = marca, color = (hex) => `FF${hex.replace("#", "").toUpperCase()}`;
  const { dias, cuentas } = resumenDelPeriodo(p);
  // El listado exportado suma la columna Estado (pendiente, debitado, anulado).
  const TIT = ["N° de cheque", "Banco", "Proveedor", "Vencimiento", "Día", "Obra", ...(p.conEstado ? ["Estado"] : []), "Importe"];
  const NC = TIT.length, LI = String.fromCharCode(64 + NC);
  const libro = new ExcelJS.Workbook();
  libro.creator = empresa.sistema;
  libro.created = new Date();
  const fino = { style: "thin", color: { argb: color(M.borde) } };
  const pie = `&L&8${empresa.sistema} · ${tituloDe(p)}&R&8Página &P de &N`;
  const ponerLogo = (ws, altoPx) => {
    const logo = leerLogo();
    if (!logo) return;
    const m = medidasJpeg(logo) || { ancho: 2, alto: 1 };
    ws.addImage(libro.addImage({ buffer: logo, extension: "jpeg" }), { tl: { col: 0.15, row: 0.2 }, ext: { width: Math.round(altoPx * m.ancho / m.alto), height: altoPx } });
  };
  const encabezado = (ws, columnas, desde, hasta, tamTitulo = 17) => {
    ws.mergeCells(`${desde}1:${hasta}1`); ws.mergeCells(`${desde}2:${hasta}2`); ws.mergeCells(`${desde}3:${hasta}3`); ws.mergeCells(`${desde}4:${hasta}4`);
    ws.getCell(`${desde}1`).value = empresa.razonSocial.toUpperCase();
    ws.getCell(`${desde}1`).font = { size: 9, color: { argb: color(M.textoSuave) } };
    ws.getCell(`${desde}2`).value = tituloDe(p);
    ws.getCell(`${desde}2`).font = { size: tamTitulo, bold: true, color: { argb: color(M.acento) } };
    ws.getCell(`${desde}3`).value = bajadaDe(p);
    ws.getCell(`${desde}3`).font = { size: 11, color: { argb: color(M.texto) } };
    ws.getCell(`${desde}4`).value = `Generado el ${ahoraTexto()}`;
    ws.getCell(`${desde}4`).font = { size: 8.5, italic: true, color: { argb: color(M.textoSuave) } };
    for (const c of [`${desde}1`, `${desde}2`, `${desde}3`, `${desde}4`]) ws.getCell(c).alignment = { horizontal: "right", vertical: "middle" };
    [16, 26, 18, 15].forEach((h, i) => { ws.getRow(i + 1).height = h; });
    // Una franja del color de la empresa debajo del encabezado.
    for (let c = 1; c <= columnas; c++) ws.getCell(5, c).border = { bottom: { style: "medium", color: { argb: color(M.acento) } } };
    ws.getRow(5).height = 6;
  };
  const cabeceraTabla = (fila, textos, derecha = []) => {
    textos.forEach((t, i) => {
      const c = fila.getCell(i + 1);
      c.value = t;
      c.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: color(M.acento) } };
      c.alignment = { vertical: "middle", horizontal: derecha.includes(i) ? "right" : "left", indent: 1 };
    });
    fila.height = 22;
  };

  // ── Hoja 1: los cheques ──
  const ws = libro.addWorksheet("Cheques", {
    views: [{ state: "frozen", ySplit: 8, showGridLines: false }],
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "8:8",
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.2, footer: 0.3 } },
    headerFooter: { oddFooter: pie },
  });
  ws.columns = [{ width: 15 }, { width: 11 }, { width: 38 }, { width: 13 }, { width: 11 }, { width: 38 }, ...(p.conEstado ? [{ width: 18 }] : []), { width: 18 }];
  ponerLogo(ws, 72);
  encabezado(ws, NC, "C", LI);
  // Los bancos y el total, antes de la tabla.
  const r6 = ws.getRow(6);
  r6.getCell(3).value = plural(p.cantidad, "cheque", "cheques");
  r6.getCell(3).font = { bold: true, size: 11, color: { argb: color(M.texto) } };
  r6.getCell(NC - 1).value = etiquetaTotal(p);
  r6.getCell(NC - 1).alignment = { horizontal: "right" };
  r6.getCell(NC - 1).font = { size: 10, color: { argb: color(M.textoSuave) } };
  r6.getCell(NC).value = p.total;
  r6.getCell(NC).numFmt = '"$" #,##0.00';
  r6.getCell(NC).font = { bold: true, size: 13, color: { argb: color(M.acento) } };
  r6.height = 20;
  ws.mergeCells(`C7:${LI}7`);
  ws.getCell("C7").value = cuentas.length ? `Por banco: ${cuentas.map((c) => `${c.cuenta} $ ${pesos(c.total)}`).join("   ·   ")}` : "";
  ws.getCell("C7").font = { size: 9, color: { argb: color(M.textoSuave) } };
  cabeceraTabla(ws.getRow(8), TIT, [NC - 1]);
  let n = 9;
  dias.forEach((d, k) => {
    // Cada día con su fondo: así se ve qué cheques se debitan juntos.
    const fondo = k % 2 ? null : { type: "pattern", pattern: "solid", fgColor: { argb: color(M.suave) } };
    for (const c of d.cheques) {
      const [a, m, dd] = c.vencimiento.split("-").map(Number);
      const fila = ws.getRow(n++);
      fila.values = [c.numero, cuentaCorta(c.cuenta), c.proveedor, new Date(Date.UTC(a, m - 1, dd)), mayus(d.dia), c.obra,
        ...(p.conEstado ? [estadoTexto(c)] : []), c.importe];
      fila.getCell(1).font = { bold: true, color: { argb: color(M.texto) } };
      fila.getCell(4).numFmt = "dd/mm/yyyy";
      fila.getCell(NC).numFmt = '"$" #,##0.00';
      fila.getCell(NC).font = { bold: true, color: { argb: color(M.texto) } };
      fila.eachCell({ includeEmpty: true }, (celda, col) => {
        if (col > NC) return;
        if (fondo) celda.fill = fondo;
        celda.border = { bottom: fino };
        celda.alignment = { vertical: "middle", indent: col === NC ? 0 : 1, horizontal: col === NC ? "right" : "left", wrapText: col === 3 || col === 6 };
        // Un anulado se ve tachado y no suma, como en la pantalla.
        if (c.suma === false) celda.font = { ...(celda.font || {}), strike: true, color: { argb: color(M.textoSuave) } };
      });
      // Excel no agranda solo una fila escrita así: el alto va según el texto más largo.
      const renglones = Math.max(1, Math.ceil(String(c.proveedor).length / 36), Math.ceil(String(c.obra).length / 36));
      fila.height = renglones > 1 ? 14 * renglones + 4 : 18;
    }
  });
  if (!p.cheques.length) {
    ws.mergeCells(`A${n}:${LI}${n}`);
    ws.getCell(`A${n}`).value = sinCheques(p);
    ws.getCell(`A${n}`).font = { italic: true, color: { argb: color(M.textoSuave) } };
    n++;
  }
  const total = ws.getRow(n);
  total.getCell(NC - 1).value = `Total (${plural(p.cantidad, "cheque", "cheques")})`;
  // Con anulados en la lista, la suma de la columna no es el total: va el número.
  const hayAnulados = p.cheques.some((c) => c.suma === false);
  total.getCell(NC).value = p.cheques.length && !hayAnulados ? { formula: `SUM(${LI}9:${LI}${n - 1})`, result: p.total } : p.total;
  total.getCell(NC).numFmt = '"$" #,##0.00';
  for (let c = 1; c <= NC; c++) {
    const celda = total.getCell(c);
    celda.font = { bold: true, size: 11, color: { argb: color(M.acento) } };
    celda.border = { top: { style: "medium", color: { argb: color(M.acento) } } };
    celda.alignment = { horizontal: c >= NC - 1 ? "right" : "left", vertical: "middle" };
  }
  total.height = 22;
  if (p.cheques.length) ws.autoFilter = { from: "A8", to: `${LI}${n - 1}` };

  // ── Hoja 2: por día y por banco ──
  const rs = libro.addWorksheet("Por día y banco", { views: [{ showGridLines: false }], headerFooter: { oddFooter: pie },
    pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  rs.columns = [{ width: 20 }, { width: 18 }, { width: 14 }, { width: 24 }];
  ponerLogo(rs, 56);
  encabezado(rs, 4, "B", "D", 13);
  cabeceraTabla(rs.getRow(7), ["Día", "Fecha", "Cheques", p.titulo ? "Total" : "Hay que tener"], [2, 3]);
  let j = 8;
  for (const d of dias) {
    const [a, m, dd] = d.fecha.split("-").map(Number);
    const f = rs.getRow(j++);
    f.values = [mayus(d.dia), new Date(Date.UTC(a, m - 1, dd)), d.cheques.length, d.total];
    f.getCell(2).numFmt = "dd/mm/yyyy";
    f.getCell(4).numFmt = '"$" #,##0.00';
    f.getCell(4).font = { bold: true };
    f.eachCell({ includeEmpty: true }, (c, col) => { if (col <= 4) { c.border = { bottom: fino }; c.alignment = { horizontal: col >= 3 ? "right" : "left", indent: col >= 3 ? 0 : 1 }; } });
  }
  j++;
  cabeceraTabla(rs.getRow(j++), ["Banco", "", "", "Total"], [3]);
  for (const c of cuentas) {
    const f = rs.getRow(j++);
    f.values = [c.cuenta, "", "", c.total];
    f.getCell(4).numFmt = '"$" #,##0.00';
    f.getCell(4).font = { bold: true };
    f.eachCell({ includeEmpty: true }, (x, col) => { if (col <= 4) { x.border = { bottom: fino }; x.alignment = { horizontal: col === 4 ? "right" : "left", indent: col === 4 ? 0 : 1 }; } });
  }
  return Buffer.from(await libro.xlsx.writeBuffer());
}

// ── PDF ──────────────────────────────────────────────────────────────────
export function pdfDeCheques(p) {
  return new Promise((resolve, reject) => {
    const M = marca, X0 = 36, ANCHO = 523, LIMITE = 770;
    const doc = new PDFDocument({ size: "A4", margins: { top: 36, bottom: 40, left: X0, right: X0 }, bufferPages: true,
      info: { Title: `${tituloDe(p)} — ${empresa.nombre}`, Author: empresa.sistema } });
    const partes = [];
    doc.on("data", (c) => partes.push(c));
    doc.on("end", () => resolve(Buffer.concat(partes)));
    doc.on("error", reject);
    const titulo = tituloDe(p);
    const { dias, cuentas } = resumenDelPeriodo(p);
    // N° · proveedor · vencimiento · obra · (estado) · importe: suman el ancho útil de A4.
    const COLS = p.conEstado
      ? [{ t: "N° de cheque", w: 78 }, { t: "Proveedor", w: 126 }, { t: "Vencimiento", w: 60 }, { t: "Obra", w: 112 }, { t: "Estado", w: 62 }, { t: "Importe", w: 85, der: true }]
      : [{ t: "N° de cheque", w: 84 }, { t: "Proveedor", w: 150 }, { t: "Vencimiento", w: 64 }, { t: "Obra", w: 135 }, { t: "Importe", w: 90, der: true }];
    const IMP = COLS.length - 1;
    const XS = COLS.reduce((a, c, i) => [...a, i ? a[i - 1] + COLS[i - 1].w : X0], []);
    const linea = (t, i, y, o = {}) => doc.text(String(t ?? ""), XS[i] + 6, y, { width: COLS[i].w - 12, height: 11, lineBreak: false, ellipsis: true, align: COLS[i].der ? "right" : "left", ...o });
    // El proveedor y la obra largos bajan a un segundo renglón en vez de cortarse.
    const dosLineas = (t, i, y) => {
      const w = COLS[i].w - 12, texto = String(t ?? "");
      if (doc.heightOfString(texto, { width: w }) <= 11) return linea(texto, i, y + 9);
      doc.text(texto, XS[i] + 6, y + 3.5, { width: w, height: 20, ellipsis: true });
    };

    // ── Encabezado: el logo, el título y una franja con el color de la empresa ──
    const yT = encabezadoPdf(doc, { titulo, bajada: bajadaDe(p).replace(" · ", "  ·  "), x: X0, ancho: ANCHO });

    // ── Tres recuadros: cuántos, cuánto y de qué banco ──
    const hT = 54;
    const tarjetas = [{ w: 112, et: "CHEQUES", v: String(p.cantidad) }, { w: 190, et: etiquetaTotal(p).toUpperCase(), v: `$ ${pesos(p.total)}` },
      { w: ANCHO - 112 - 190 - 16, et: cuentas.length > 1 ? "POR BANCO" : "BANCO", lineas: cuentas.slice(0, 3).map((c) => [c.cuenta, `$ ${pesos(c.total)}`]) }];
    let xx = X0;
    for (const t of tarjetas) {
      doc.roundedRect(xx, yT, t.w, hT, 5).fillAndStroke(M.suave, M.borde);
      doc.rect(xx, yT + 6, 2.5, hT - 12).fill(M.acento);
      doc.font("Helvetica-Bold").fontSize(7).fillColor(M.textoSuave).text(t.et, xx + 12, yT + 9, { width: t.w - 20, characterSpacing: 0.6 });
      if (t.v) doc.font("Helvetica-Bold").fontSize(t.w < 150 ? 20 : 16).fillColor(M.acento).text(t.v, xx + 12, yT + 23, { width: t.w - 20, lineBreak: false });
      else if (!t.lineas.length) doc.font("Helvetica").fontSize(9).fillColor(M.textoSuave).text("—", xx + 12, yT + 25);
      else t.lineas.forEach(([cta, imp], i) => {
        doc.font("Helvetica-Bold").fontSize(8.5).fillColor(M.texto).text(cta, xx + 12, yT + 21 + i * 10.5, { width: 90, lineBreak: false, ellipsis: true, height: 10 });
        doc.font("Helvetica").fontSize(8.5).fillColor(M.texto).text(imp, xx + 12, yT + 21 + i * 10.5, { width: t.w - 24, align: "right", lineBreak: false });
      });
      xx += t.w + 8;
    }

    // ── La tabla, día por día ──
    let y = yT + hT + 18;
    const cabecera = () => {
      doc.rect(X0, y, ANCHO, 19).fill(M.acento);
      doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#FFFFFF");
      COLS.forEach((c, i) => linea(c.t, i, y + 6));
      y += 19;
    };
    const paginaNueva = () => {
      doc.addPage();
      y = 36;
      doc.font("Helvetica-Bold").fontSize(9).fillColor(M.acento).text(`${titulo} (continúa)`, X0, y, { width: ANCHO });
      y += 16;
      cabecera();
    };
    cabecera();
    if (!p.cheques.length) {
      doc.rect(X0, y, ANCHO, 34).fill(M.suave);
      doc.font("Helvetica").fontSize(10).fillColor(M.textoSuave).text(sinCheques(p), X0, y + 12, { width: ANCHO, align: "center" });
      y += 34;
    }
    for (const d of dias) {
      if (y > LIMITE - 45) paginaNueva();
      // El día, con lo que hay que tener en el banco ese día.
      doc.rect(X0, y, ANCHO, 18).fill(M.suave);
      doc.rect(X0, y, 3, 18).fill(M.detalle);
      doc.font("Helvetica-Bold").fontSize(8.5).fillColor(M.acento).text(`${mayus(d.dia)} ${fechaCorta(d.fecha)}`, X0 + 10, y + 5.5, { width: 200, lineBreak: false });
      doc.font("Helvetica").fontSize(8).fillColor(M.textoSuave).text(`${plural(d.cheques.length, "cheque", "cheques")}  ·  `, X0, y + 6, { width: ANCHO - 100, align: "right", lineBreak: false });
      doc.font("Helvetica-Bold").fontSize(8.5).fillColor(M.acento).text(`$ ${pesos(d.total)}`, XS[IMP], y + 5.5, { width: COLS[IMP].w - 6, align: "right", lineBreak: false });
      y += 18;
      for (const c of d.cheques) {
        if (y > LIMITE - 24) paginaNueva();
        // Un anulado se ve en gris y no suma, como en la pantalla.
        const tinta = c.suma === false ? M.textoSuave : M.texto;
        doc.font("Helvetica-Bold").fontSize(8.5).fillColor(tinta); linea(c.numero, 0, y + 5);
        doc.font("Helvetica").fontSize(6.8).fillColor(M.textoSuave); linea(cuentaCorta(c.cuenta), 0, y + 15);
        doc.font("Helvetica").fontSize(8.5).fillColor(tinta);
        dosLineas(c.proveedor, 1, y); linea(fechaCorta(c.vencimiento), 2, y + 9); dosLineas(c.obra, 3, y);
        if (p.conEstado) { doc.fontSize(7.8).fillColor(c.suma === false ? "#B91C1C" : M.textoSuave); linea(estadoTexto(c), 4, y + 9.5); doc.fontSize(8.5).fillColor(tinta); }
        doc.font("Helvetica-Bold"); linea(c.suma === false ? `($ ${pesos(c.importe)})` : `$ ${pesos(c.importe)}`, IMP, y + 9);
        y += 25;
        doc.moveTo(X0, y).lineTo(X0 + ANCHO, y).lineWidth(0.5).strokeColor(M.borde).stroke();
      }
    }
    // ── El total ──
    if (y > LIMITE - 36) paginaNueva();
    y += 10;
    const wTot = 270;
    doc.roundedRect(X0 + ANCHO - wTot, y, wTot, 28, 5).fill(M.acento);
    doc.font("Helvetica").fontSize(9).fillColor("#FFFFFF").text(`Total  ·  ${plural(p.cantidad, "cheque", "cheques")}`, X0 + ANCHO - wTot + 12, y + 10, { width: 130, lineBreak: false });
    doc.font("Helvetica-Bold").fontSize(13).fillColor("#FFFFFF").text(`$ ${pesos(p.total)}`, X0 + ANCHO - wTot + 12, y + 7.5, { width: wTot - 24, align: "right", lineBreak: false });

    // ── El pie de cada hoja ──
    piesPdf(doc, `${empresa.sistema}  ·  ${titulo}`, { x: X0, ancho: ANCHO });
    doc.end();
  });
}

// ── El correo de los lunes ───────────────────────────────────────────────
const escapar = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const CID_LOGO = "logo-empresa";

export function htmlDelCorreo(semana, vencidos, { conLogo = false } = {}) {
  const M = marca;
  const { dias, cuentas } = resumenDelPeriodo(semana);
  const td = (t, est = "") => `<td style="padding:8px 10px;border-bottom:1px solid ${M.borde};${est}">${t}</td>`;
  const th = (t, der = false) => `<th style="padding:9px 10px;background:${M.acento};color:#ffffff;font-size:12px;white-space:nowrap;text-align:${der ? "right" : "left"};">${t}</th>`;
  const filas = dias.map((d) =>
    `<tr><td colspan="4" style="padding:7px 10px;background:${M.suave};border-left:3px solid ${M.detalle};color:${M.acento};font-weight:bold;">${mayus(d.dia)} ${fechaCorta(d.fecha)}
       <span style="font-weight:normal;color:${M.textoSuave};"> · ${plural(d.cheques.length, "cheque", "cheques")}</span></td>
     <td style="padding:7px 10px;background:${M.suave};color:${M.acento};font-weight:bold;text-align:right;white-space:nowrap;">$ ${pesos(d.total)}</td></tr>` +
    d.cheques.map((c) => `<tr>${td(`<strong>${escapar(c.numero)}</strong><br><span style="font-size:11px;color:${M.textoSuave};">${escapar(cuentaCorta(c.cuenta))}</span>`)}${td(escapar(c.proveedor))}${td(fechaCorta(c.vencimiento), "white-space:nowrap;")}${td(escapar(c.obra))}${td(`<strong>$ ${pesos(c.importe)}</strong>`, "text-align:right;white-space:nowrap;")}</tr>`).join("")
  ).join("");
  const tarjeta = (et, v) => `<td style="padding:10px 14px;background:${M.suave};border:1px solid ${M.borde};border-left:3px solid ${M.acento};border-radius:6px;vertical-align:top;">
      <div style="font-size:10px;letter-spacing:.06em;color:${M.textoSuave};font-weight:bold;">${et}</div><div style="margin-top:4px;color:${M.acento};font-weight:bold;font-size:18px;">${v}</div></td>`;
  return `<div style="font-family:Arial,Helvetica,sans-serif;color:${M.texto};max-width:780px;margin:0 auto;">
  <table style="width:100%;border-collapse:collapse;"><tr>
    <td style="vertical-align:middle;">${conLogo ? `<img src="cid:${CID_LOGO}" alt="${escapar(empresa.nombre)}" style="height:58px;max-width:160px;">` : `<strong style="color:${M.acento};font-size:18px;">${escapar(empresa.nombre)}</strong>`}</td>
    <td style="vertical-align:middle;text-align:right;">
      <div style="font-size:10px;letter-spacing:.08em;color:${M.textoSuave};">${escapar(empresa.razonSocial.toUpperCase())}</div>
      <div style="font-size:20px;font-weight:bold;color:${M.acento};margin-top:2px;">Cheques de esta semana</div>
      <div style="font-size:13px;color:${M.texto};margin-top:2px;">Vencen ${rangoEnTexto(semana)} y todavía no están debitados</div>
    </td></tr></table>
  <div style="height:3px;background:${M.acento};margin:12px 0 2px;"></div><div style="height:1px;background:${M.detalle};margin-bottom:14px;"></div>
  <table style="border-collapse:separate;border-spacing:8px 0;margin:0 -8px 14px;"><tr>
    ${tarjeta("CHEQUES", String(semana.cantidad))}${tarjeta("TOTAL A CUBRIR", `$ ${pesos(semana.total)}`)}
    ${cuentas.length ? tarjeta(cuentas.length > 1 ? "POR BANCO" : "BANCO", `<span style="font-size:13px;">${cuentas.map((c) => `${escapar(c.cuenta)} $ ${pesos(c.total)}`).join("<br>")}</span>`) : ""}
  </tr></table>
  ${semana.cheques.length ? `<table style="border-collapse:collapse;width:100%;font-size:13px;">
    <thead><tr>${th("N° de cheque")}${th("Proveedor")}${th("Vencimiento")}${th("Obra")}${th("Importe", true)}</tr></thead>
    <tbody>${filas}</tbody>
    <tfoot><tr><td colspan="4" style="padding:10px;text-align:right;font-weight:bold;color:${M.acento};border-top:2px solid ${M.acento};">Total (${plural(semana.cantidad, "cheque", "cheques")})</td>
      <td style="padding:10px;text-align:right;font-weight:bold;white-space:nowrap;color:${M.acento};font-size:15px;border-top:2px solid ${M.acento};">$ ${pesos(semana.total)}</td></tr></tfoot>
  </table>` : `<p style="padding:14px;background:${M.suave};border-radius:6px;text-align:center;"><strong>No hay cheques pendientes para esta semana.</strong></p>`}
  ${vencidos?.cantidad ? `<p style="margin-top:14px;padding:10px 14px;background:#fef2f2;color:#991b1b;border-left:3px solid #dc2626;border-radius:6px;font-size:13px;">
    Además hay <strong>${vencidos.cantidad} cheque${vencidos.cantidad === 1 ? "" : "s"} vencido${vencidos.cantidad === 1 ? "" : "s"} sin marcar como debitado${vencidos.cantidad === 1 ? "" : "s"}</strong>
    por $ ${pesos(vencidos.total)}: se revisan en Cheques → "Vencidos sin debitar".</p>` : ""}
  <p style="margin-top:18px;padding-top:10px;border-top:1px solid ${M.borde};font-size:11px;color:${M.textoSuave};">Van adjuntos en Excel y en PDF. Lo envía el ${escapar(empresa.sistema)} todos los lunes a las 9.</p>
</div>`;
}

// A quién se manda: lo que el administrador escribió en Cheques → "Aviso de los
// lunes" (tabla configuracion); si nunca se guardó nada, EMAIL_CHEQUES_SEMANA
// del servidor. Una o varias direcciones, separadas por coma. Cada empresa
// tiene su base, así que cada una tiene las suyas.
export const CLAVE_DESTINATARIOS = "aviso_cheques_destinatarios";
export const separarDirecciones = (texto) => String(texto || "").split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
export const esCorreo = (x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x);

export async function destinatariosDelAviso() {
  const fila = await Configuracion.findByPk(CLAVE_DESTINATARIOS);
  const desdePantalla = fila?.valor != null;
  const texto = desdePantalla ? fila.valor : process.env.EMAIL_CHEQUES_SEMANA;
  const destinatarios = separarDirecciones(texto).filter(esCorreo);
  return { destinatarios, origen: destinatarios.length ? (desdePantalla ? "pantalla" : "servidor") : null };
}

export class DireccionInvalida extends Error {}
// Lo que se guarda desde la pantalla. Vacío vuelve a lo del servidor (si hay).
export async function guardarDestinatariosDelAviso(texto, usuarioId = null) {
  const partes = separarDirecciones(texto);
  const malas = partes.filter((x) => !esCorreo(x));
  if (malas.length) throw new DireccionInvalida(`${malas.length === 1 ? "Esto no es" : "Esto no son"} un correo: ${malas.join(", ")}`);
  if (!partes.length) await Configuracion.destroy({ where: { clave: CLAVE_DESTINATARIOS } });
  else await Configuracion.upsert({ clave: CLAVE_DESTINATARIOS, valor: [...new Set(partes)].join(", "), actualizado_por_id: usuarioId });
  return destinatariosDelAviso();
}

export async function enviarChequesDeLaSemana({ hoy = hoyArgentinaDate() } = {}) {
  const { destinatarios: para } = await destinatariosDelAviso();
  if (!para.length) return { ok: false, message: "No hay ninguna dirección para el aviso: se carga en Cheques → Aviso de los lunes." };
  const semana = await periodoConCheques("esta_semana", hoy);
  const vencidos = await periodoConCheques("vencidos", hoy);
  const asunto = `${empresa.corto} — Cheques de la semana ${fechaCorta(semana.desde)} al ${fechaCorta(semana.hasta)}: ` +
    (semana.cantidad ? `${semana.cantidad} por $ ${pesos(semana.total)}` : "ninguno");
  const logo = leerLogo();
  const adjuntos = [
    { filename: nombreDeArchivo(semana, "xlsx"), content: await excelDeCheques(semana) },
    { filename: nombreDeArchivo(semana, "pdf"), content: await pdfDeCheques(semana) },
    // El logo va dentro del correo (cid), no como un adjunto más.
    ...(logo ? [{ filename: marca.logo, content: logo, cid: CID_LOGO, contentDisposition: "inline" }] : []),
  ];
  const r = await sendMail(para.join(", "), asunto, htmlDelCorreo(semana, vencidos, { conLogo: !!logo }), { attachments: adjuntos });
  return { ...r, destinatarios: para, cantidad: semana.cantidad, total: semana.total,
    message: r.ok ? `Enviado a ${para.join(", ")}: ${semana.cantidad} cheque${semana.cantidad === 1 ? "" : "s"} por $ ${pesos(semana.total)}.` : r.message };
}
