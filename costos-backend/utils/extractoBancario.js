// Lee un extracto bancario y lo convierte en filas: fecha, descripción,
// referencia, importe con signo y saldo.
//
// Tres caminos, y el orden importa:
//   1. Si es una planilla (Excel/CSV) con encabezados reconocibles, se lee
//      sola. Es exacto, gratis y reproducible.
//   2. Si es un PDF con texto y la tabla Fecha · Débitos · Créditos · Saldo
//      (el del BSE), se lee por columnas (utils/extractoPdf.js), también sin
//      IA, y se controla con el saldo de cada renglón.
//   3. Si no —foto, PDF escaneado, o una planilla con formato raro—, lo lee
//      Claude. Cada banco arma el resumen distinto y mantener un parser por
//      banco es una batalla perdida.
//
// Lo que devuelve el paso 3 se valida igual que los otros: fechas que existan,
// importes que sean números, y el saldo de cada renglón si el banco lo trae.
// La IA lee, no decide.

import Anthropic from "@anthropic-ai/sdk";
import * as XLSX from "xlsx";
import { leerPdfPorColumnas } from "./extractoPdf.js";

let _client = null;
function getClient() {
  if (!_client) _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return _client;
}

// El mismo modelo que lee las facturas; se cambia con IA_MODELO_EXTRACTOS.
const MODELO = process.env.IA_MODELO_EXTRACTOS || process.env.IA_MODELO_FACTURAS || "claude-sonnet-5";

// ── Normalización de valores ─────────────────────────────────────────────

// "1.234.567,89" (AR) · "1,234,567.89" (US) · "1234567.89" · "(1.234,56)" → número
export function aNumero(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  if (typeof valor === "number") return isFinite(valor) ? valor : null;

  let s = String(valor).trim();
  if (!s) return null;

  // Paréntesis = negativo, como en contabilidad.
  let negativo = /^\(.*\)$/.test(s);
  s = s.replace(/[()]/g, "");
  if (/-\s*$/.test(s)) { negativo = true; s = s.replace(/-\s*$/, ""); }   // "1.234,56-"

  s = s.replace(/[^0-9.,\-]/g, "");   // saca $, espacios, "ARS"
  if (!s) return null;
  if (s.startsWith("-")) { negativo = true; s = s.slice(1); }

  const ultimaComa = s.lastIndexOf(",");
  const ultimoPunto = s.lastIndexOf(".");
  if (ultimaComa > -1 && ultimoPunto > -1) {
    // El separador decimal es el que está más a la derecha.
    if (ultimaComa > ultimoPunto) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (ultimaComa > -1) {
    // Una sola coma: decimal si deja 1 o 2 dígitos, si no es separador de miles.
    const decimales = s.length - ultimaComa - 1;
    s = decimales <= 2 ? s.replace(",", ".") : s.replace(/,/g, "");
  } else if (ultimoPunto > -1) {
    const decimales = s.length - ultimoPunto - 1;
    if (decimales === 3 && s.split(".").length > 2) s = s.replace(/\./g, "");
  }

  const n = Number(s);
  if (!isFinite(n)) return null;
  return negativo ? -Math.abs(n) : n;
}

// "15/08/2026" · "2026-08-15" · "15-08-26" · serial de Excel → "2026-08-15"
export function aFechaISO(valor) {
  if (valor === null || valor === undefined || valor === "") return null;

  // Excel guarda fechas como días desde 1900; XLSX las devuelve como Date.
  if (valor instanceof Date && !isNaN(valor)) {
    return `${valor.getUTCFullYear()}-${String(valor.getUTCMonth() + 1).padStart(2, "0")}-${String(valor.getUTCDate()).padStart(2, "0")}`;
  }
  // El número de serie (días desde el 30/12/1899), redondeado al día más
  // cercano como hace la librería con cellDates. XLSX.SSF no viene en el
  // import de ESM: llamarlo acá rompía la lectura.
  if (typeof valor === "number" && valor > 20000 && valor < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(valor) * 864e5);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  }

  const s = String(valor).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;

  // dd/mm/aaaa — en Argentina el día va primero, siempre.
  m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/);
  if (m) {
    let [, d, mes, anio] = m;
    if (anio.length === 2) anio = Number(anio) > 70 ? `19${anio}` : `20${anio}`;
    const iso = `${anio}-${mes.padStart(2, "0")}-${d.padStart(2, "0")}`;
    return fechaValida(iso) ? iso : null;
  }
  return null;
}

export function fechaValida(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return false;
  const d = new Date(iso + "T00:00:00Z");
  return !isNaN(d) && d.toISOString().slice(0, 10) === iso;
}

// ── Camino 1: planilla con encabezados ───────────────────────────────────

const ENCABEZADOS = {
  fecha: ["FECHA", "FEC", "F. MOV", "FECHA MOV", "FECHA MOVIMIENTO", "FECHA OPERACION", "DIA"],
  descripcion: ["DESCRIPCION", "CONCEPTO", "DETALLE", "MOVIMIENTO", "REFERENCIA OPERACION", "GLOSA", "LEYENDA"],
  // "N° de Comprobante" (CSV del BSE) y "Número de Comprobante" (Galicia).
  referencia: ["REFERENCIA", "COMPROBANTE", "NRO COMPROBANTE", "N COMPROBANTE", "N DE COMPROBANTE", "NRO DE COMPROBANTE",
    "NUMERO DE COMPROBANTE", "NUMERO", "NRO", "OPERACION", "CHEQUE", "NRO CHEQUE"],
  debito: ["DEBITO", "DEBITOS", "DEBE", "EGRESO", "EGRESOS", "SALIDA", "IMPORTE DEBITO"],
  credito: ["CREDITO", "CREDITOS", "HABER", "INGRESO", "INGRESOS", "ENTRADA", "IMPORTE CREDITO"],
  importe: ["IMPORTE", "MONTO", "VALOR"],
  saldo: ["SALDO", "SALDO ACTUAL", "SALDO PARCIAL"],
};

const limpiar = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Busca en las primeras filas cuál es la del encabezado y qué columna es qué.
export function detectarColumnas(filas) {
  for (let i = 0; i < Math.min(filas.length, 15); i++) {
    const fila = filas[i].map(limpiar);
    const mapa = {};
    for (const [campo, alias] of Object.entries(ENCABEZADOS)) {
      const idx = fila.findIndex((celda) => celda && alias.includes(celda));
      if (idx >= 0) mapa[campo] = idx;
    }
    // Sirve si al menos hay fecha y alguna forma de saber el importe.
    const tieneImporte = mapa.importe !== undefined || mapa.debito !== undefined || mapa.credito !== undefined;
    if (mapa.fecha !== undefined && tieneImporte) return { fila: i, mapa };
  }
  return null;
}

// Abre la planilla. Un CSV (o el "xls" que algunos bancos exportan como HTML)
// es texto: ver la explicación en leerHoja.
function abrirLibro(buffer) {
  const b = buffer || [];
  const esBinario = (b[0] === 0x50 && b[1] === 0x4b) || (b[0] === 0xd0 && b[1] === 0xcf);
  const deDos = esBinario ? null : textoDeDos(buffer);
  if (deDos !== null) return XLSX.read(deDos, { type: "string", cellDates: true, raw: true });
  return XLSX.read(buffer, { type: "buffer", cellDates: true, raw: !esBinario });
}

// La página de códigos 850 (la de DOS), de 0x80 a 0xFF.
const CP850 = "ÇüéâäàåçêëèïîìÄÅ" + "ÉæÆôöòûùÿÖÜø£Ø×ƒ" + "áíóúñÑªº¿®¬½¼¡«»" + "░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐" +
  "└┴┬├─┼ãÃ╚╔╩╦╠═╬¤" + "ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀" + "ÓßÔÒõÕµþÞÚÛÙýÝ¯´" + "­±‗¾¶§÷¸°¨·¹³²■ ";
// Las letras del castellano en la 850 que en Windows-1252 son signos que un
// extracto no trae: é ü É á í ó ú ñ Ñ ª º Á Ü.
const LETRAS_850 = new Set([0x82, 0x81, 0x90, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xb5, 0x9a]);

// Un CSV guardado desde Excel como «CSV (MS-DOS)» viene en la página 850, no en
// UTF-8 ni en Windows-1252. Así subió la contadora de MDF el Galicia de agosto
// («extracto agosto1.csv», 17/12/2026): «Débitos» y «Créditos» llegaban con un
// signo en lugar de la é, los títulos no se reconocían y la hoja se leía como
// si no los tuviera. Se perdían el banco y las leyendas (a quién se pagó y su
// CUIT), y el lote, sin banco, miraba también los impuestos del BSE. Devuelve
// el texto si el archivo es de DOS; si no (UTF-8, o Windows-1252, con sus
// letras de 0xC0 en adelante), null y se lee como siempre.
function textoDeDos(buffer) {
  try { new TextDecoder("utf-8", { fatal: true }).decode(buffer); return null; } catch { /* no es UTF-8 */ }
  let deDos = 0, deWindows = 0;
  for (const x of buffer) {
    if (LETRAS_850.has(x)) deDos++;
    else if (x >= 0xc0) deWindows++;
  }
  if (deDos === 0 || deDos <= deWindows) return null;
  let s = "";
  for (const x of buffer) s += x < 0x80 ? String.fromCharCode(x) : CP850[x - 0x80];
  return s;
}

// La primera hoja de la planilla (el formato de un banco: una sola hoja).
export function leerPlanilla(buffer) {
  const wb = abrirLibro(buffer);
  return leerHoja(wb.Sheets[wb.SheetNames[0]]);
}

// El banco por el nombre de la pestaña: la contadora arma un Excel con una
// pestaña por banco ("bse", "galicia"). Se nombra igual que lo nombra el lector
// del PDF, porque el saldo se empalma con el resumen anterior del MISMO banco.
export function bancoDeNombre(nombre) {
  const s = limpiar(nombre);
  if (/\bBSE\b|SANTIAGO/.test(s)) return "BSE";
  if (/GALICIA/.test(s)) return "Galicia";
  if (/NACION/.test(s)) return "Banco Nación";
  if (/MACRO/.test(s)) return "Macro";
  if (/ICBC/.test(s)) return "ICBC";
  if (/SANTANDER/.test(s)) return "Santander";
  return null;
}

// Todas las pestañas que son un resumen de banco, cada una por separado. La
// contadora de MDF arma un Excel con una pestaña por banco y otra con su
// clasificación (noviembre 2026, "resumen octubre.xlsx": galicia, bse y Hoja1).
// Antes se leía solo la primera, y como no tenía títulos se la mandaba a la IA,
// que la rechazaba (error 400): el BSE ni se miraba. La de la clasificación no
// trae saldo, así que no se toma por un resumen.
export function leerLibro(buffer) {
  const wb = abrirLibro(buffer);
  const hojas = [];
  for (const nombre of wb.SheetNames) {
    const lectura = leerHoja(wb.Sheets[nombre]);
    if (lectura.ok) hojas.push({ ...lectura, hoja: nombre, banco: bancoDeNombre(nombre) || lectura.banco || null });
  }
  return hojas;
}

// Si casi todos los renglones con algo son UNA celda con tabulaciones adentro,
// es un texto pegado: se parte cada uno en sus columnas. Si no, null.
export function desplegarPegado(filas) {
  const llenas = (f) => (f || []).filter((c) => String(c ?? "").trim() !== "");
  const conDatos = (filas || []).filter((f) => llenas(f).length > 0);
  if (conDatos.length < 2) return null;
  const pegados = conDatos.filter((f) => llenas(f).length === 1 && String(llenas(f)[0]).includes("\t"));
  if (pegados.length < conDatos.length * 0.8) return null;
  return filas.map((f) => {
    const l = llenas(f);
    return l.length === 1 && String(l[0]).includes("\t") ? String(l[0]).split("\t").map((x) => x.trim()) : f;
  });
}

function leerHoja(hoja) {
  if (!hoja) return { ok: false, razon: "La planilla no tiene hojas" };
  // Un CSV (o el "xls" que algunos bancos exportan como HTML) es texto: si se
  // deja que la librería interprete sus valores, lee "04/09/2026" con el mes
  // primero (4 de septiembre → 9 de abril) cada vez que el día es ≤ 12. Para
  // esos archivos se pide todo como texto y la fecha la lee aFechaISO(), que
  // pone el día primero. Los xlsx/xls de verdad (zip u OLE) sí traen la fecha
  // como fecha y no tienen ese problema.
  //
  // Con cellDates la librería redondea la fecha al día más cercano, y así tiene
  // que ser: el Excel del Galicia de agosto guarda cada movimiento como el día
  // ANTERIOR a las 23:59:12 (el débito del 01/09 viene como 31/08 23:59:12, y
  // Excel lo muestra como 31/08). El mismo movimiento en el Excel de septiembre
  // viene como 01/09 a secas, y solo redondeando empalman los saldos de los dos
  // resúmenes. No cambiarlo por el día que muestra la celda (se probó el 22/10).

  // La planilla se lee DOS veces, y no es un capricho:
  //
  //   raw:true  → devuelve el valor interno de la celda. Sirve para las fechas
  //               (vienen como Date, sin ambigüedad de formato), pero MIENTE
  //               con los importes en formato argentino: la librería lee
  //               "350.000,00" como el número 350, porque toma el punto como
  //               separador decimal. Un importe mal leído acá se convierte en
  //               una conciliación mal hecha, así que no se usa para plata.
  //
  //   raw:false → devuelve el texto tal como se ve ("350.000,00"), que es lo
  //               que aNumero() sabe interpretar bien en los dos formatos.
  //
  // Entonces: fechas del crudo, importes del texto.
  let crudo = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: "", raw: true });
  let texto = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: "", raw: false });
  // El extracto PEGADO en una planilla: cada renglón entero en una sola celda,
  // con las columnas separadas por tabulaciones. Así arma la contadora de MDF el
  // «extracto agosto.xltx» (16/12/2026). Se despliega en columnas y se lee igual
  // que el CSV del banco (los importes vienen como texto: "$ 105.688,06").
  const desplegado = desplegarPegado(texto);
  if (desplegado) { texto = desplegado; crudo = desplegado; }

  const cab = detectarColumnas(texto);
  if (!cab) {
    const sinTitulos = leerSinEncabezados(crudo, texto);
    return sinTitulos || { ok: false, razon: "No se reconocieron las columnas de la planilla" };
  }

  const { fila: filaCab, mapa } = cab;
  // El Galicia pone a quién se le pagó en columnas aparte ("Leyendas
  // Adicionales 1 a 4": nombre, CUIT, concepto, banco) y el cliente puede
  // anotar algo ("Observaciones Cliente"): van a la descripción, que es donde
  // el motor busca el CUIT y el nombre.
  const extras = (texto[filaCab] || []).map((c, i) => (/^(LEYENDAS? ADICIONAL|OBSERVACION)/.test(limpiar(c)) ? i : -1)).filter((i) => i >= 0);
  const movimientos = [];
  const descartadas = [];

  for (let i = filaCab + 1; i < texto.length; i++) {
    const fT = texto[i] || [];
    const fC = crudo[i] || [];
    if (fT.every((c) => c === "" || c === null)) continue;

    // Fecha: primero el valor crudo (Date o serial), y si no, el texto.
    const fecha = aFechaISO(fC[mapa.fecha]) || aFechaISO(fT[mapa.fecha]);
    if (!fecha) { descartadas.push(i + 1); continue; }   // totales, subtítulos, pies de página

    // Plata: siempre del texto. Si la celda no tiene formato, cae al crudo.
    const plata = (col) => (col === undefined ? null : aNumero(fT[col]) ?? aNumero(fC[col]));

    // Débito/crédito en columnas separadas, o una sola columna con signo.
    let importe = null;
    if (mapa.debito !== undefined || mapa.credito !== undefined) {
      const deb = plata(mapa.debito);
      const cre = plata(mapa.credito);
      if (deb) importe = -Math.abs(deb);
      else if (cre) importe = Math.abs(cre);
    }
    if (importe === null && mapa.importe !== undefined) importe = plata(mapa.importe);
    if (importe === null || importe === 0) { descartadas.push(i + 1); continue; }

    movimientos.push({
      fecha,
      descripcion: [fT[mapa.descripcion], ...extras.map((i) => fT[i])].map((x) => String(x ?? "").trim()).filter(Boolean).join(" · ") || null,
      referencia: mapa.referencia !== undefined ? String(fT[mapa.referencia] ?? "").trim() || null : null,
      importe,
      saldo: plata(mapa.saldo),
    });
  }

  if (movimientos.length === 0) {
    return { ok: false, razon: "Se reconocieron las columnas pero no había ninguna fila con fecha e importe" };
  }
  // Las "Leyendas Adicionales" son del Excel del Galicia: así el resumen sale con
  // su banco aunque no se lo escriba (se pueden subir los dos archivos juntos).
  const esGalicia = (texto[filaCab] || []).some((c) => /^LEYENDAS? ADICIONAL/.test(limpiar(c)));
  // El CSV del BSE trae el CUIT del titular en su propia columna ("CUIT Cuenta").
  const titulos = (texto[filaCab] || []).map(limpiar);
  const colCuit = titulos.findIndex((c) => /^CUIT( CUENTA| TITULAR)?$/.test(c));
  const cuitTitular = colCuit >= 0 ? (texto.slice(filaCab + 1).map((f) => String(f[colCuit] || "").replace(/\D/g, "")).find((c) => c.length === 11) || null) : null;
  // Y es el único con "Cuenta" y "CUIT Cuenta" (el reporte de la banca empresa, "BEE_Reporte_….csv"): sin
  // esto el resumen quedaba sin banco, el lote miraba también los impuestos cargados del Galicia y proponía
  // corregir el del Galicia con lo del BSE (MDF, octubre, 19/11/2026). La cuenta viene en su columna.
  const colCuenta = titulos.indexOf("CUENTA");
  const esBse = !esGalicia && colCuenta >= 0 && titulos.includes("CUIT CUENTA");
  const cuenta = esBse ? (texto.slice(filaCab + 1).map((f) => String(f[colCuenta] ?? "").trim()).find(Boolean) || null) : null;
  return { ok: true, movimientos, descartadas, origen: "planilla", ...(esGalicia ? { banco: "Galicia" } : {}), ...(esBse ? { banco: "BSE", cuenta } : {}),
    ...(cuitTitular ? { cuit_titular: cuitTitular } : {}) };
}

// ── Camino 1 bis: una hoja sin títulos ───────────────────────────────────
// La contadora copia los movimientos de cada banco a su propio Excel sin la
// fila de títulos. Sin títulos no se sabe qué columna es qué, así que se
// deduce por lo que tienen adentro y se CONFIRMA CON EL SALDO: saldo anterior
// + importe tiene que dar el saldo de cada renglón. Se prueban todas las
// combinaciones (un importe con signo, o débito y crédito separados) y se toma
// la que cierra; si ninguna cierra en casi todos los renglones, la hoja no se
// lee. Así la columna del CUIT o del número de cuenta, que también son números,
// nunca se toma por plata.
const esFechaTexto = (t) => /^\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}$/.test(t) || /^\d{4}-\d{2}-\d{2}/.test(t);

export function leerSinEncabezados(crudo, texto) {
  const filas = texto
    .map((fT, i) => ({ fT: fT || [], fC: crudo[i] || [] }))
    .filter(({ fT }) => fT.some((c) => String(c ?? "").trim() !== ""));
  if (filas.length < 3) return null;
  const ancho = Math.max(...filas.map(({ fT }) => fT.length));
  const celda = (f, j) => String(f.fT[j] ?? "").trim();

  // La fecha: la columna donde casi todos los renglones traen una fecha. Del
  // valor crudo (Date) primero: el texto de una celda de fecha viene con el
  // formato de la PC ("10/1/26" puede ser 1 de octubre).
  let colFecha = -1, mejorFecha = 0;
  for (let j = 0; j < ancho; j++) {
    const n = filas.filter((f) => f.fC[j] instanceof Date || esFechaTexto(celda(f, j))).length;
    if (n > mejorFecha) { mejorFecha = n; colFecha = j; }
  }
  if (colFecha < 0 || mejorFecha < filas.length * 0.8) return null;
  const conFecha = filas.filter((f) => f.fC[colFecha] instanceof Date || esFechaTexto(celda(f, colFecha)));

  // Las columnas con números (vacío o "$ -" es cero). Las que repiten el mismo
  // valor en todos los renglones (el CUIT, la cuenta) no son plata.
  const valor = (f, j) => { const t = celda(f, j); if (!t || /^\$?\s*-\s*$/.test(t)) return 0; const n = aNumero(t); return n === null ? NaN : n; };
  const numericas = [];
  for (let j = 0; j < ancho; j++) {
    if (j === colFecha) continue;
    const vals = conFecha.map((f) => valor(f, j));
    if (vals.some((v) => Number.isNaN(v))) continue;
    if (!vals.some((v) => v !== 0)) continue;
    if (new Set(vals.map((v) => Math.round(v * 100))).size === 1) continue;
    numericas.push(j);
  }

  // ¿Cuántos renglones cierran con el saldo? En orden (el saldo de cada uno es
  // el anterior más su importe) o al revés (el banco que lista primero lo último).
  const cierra = (imps, saldos) => {
    let asc = 0, desc = 0;
    for (let i = 1; i < imps.length; i++) {
      if (Math.abs(saldos[i - 1] + imps[i] - saldos[i]) < 0.015) asc++;
      if (Math.abs(saldos[i] + imps[i - 1] - saldos[i - 1]) < 0.015) desc++;
    }
    const pares = imps.length - 1;
    return asc >= desc ? { fraccion: asc / pares, orden: "asc" } : { fraccion: desc / pares, orden: "desc" };
  };
  let mejor = null;
  const probar = (cols, imps, saldos) => {
    if (imps.every((v) => v === 0)) return;
    const r = cierra(imps, saldos);
    if (!mejor || r.fraccion > mejor.fraccion) mejor = { ...r, ...cols, imps };
  };
  for (const s of numericas) {
    const saldos = conFecha.map((f) => valor(f, s));
    for (const i of numericas) if (i !== s) probar({ saldo: s, importe: i }, conFecha.map((f) => valor(f, i)), saldos);
    for (const d of numericas) for (const c of numericas) {
      if (d === s || c === s || d === c) continue;
      probar({ saldo: s, debito: d, credito: c }, conFecha.map((f) => Math.abs(valor(f, c)) - Math.abs(valor(f, d))), saldos);
    }
  }
  if (!mejor || mejor.fraccion < 0.9) return null;

  const usadas = new Set([colFecha, mejor.saldo, mejor.importe, mejor.debito, mejor.credito].filter((x) => x !== undefined));
  const otras = [...Array(ancho).keys()].filter((j) => !usadas.has(j));
  // La descripción: la columna con más texto. La referencia: números enteros
  // que cambian de renglón a renglón (el comprobante o el número de cheque).
  const largo = (j) => conFecha.reduce((a, f) => a + (aNumero(celda(f, j)) === null ? celda(f, j).length : 0), 0);
  const colDesc = otras.sort((a, b) => largo(b) - largo(a))[0];
  const colRef = otras.find((j) => j !== colDesc && numericas.includes(j)
    && conFecha.every((f) => !celda(f, j) || /^\d{1,15}$/.test(celda(f, j))));
  // La cuenta: una columna que repite lo mismo y tiene letras ("CC $ 0010…").
  const colCuenta = otras.find((j) => j !== colDesc && new Set(conFecha.map((f) => celda(f, j))).size === 1 && /[A-Z]/i.test(celda(conFecha[0], j)) && /\d{6,}/.test(celda(conFecha[0], j)));

  let movimientos = conFecha.map((f, k) => ({
    fecha: aFechaISO(f.fC[colFecha]) || aFechaISO(celda(f, colFecha)),
    descripcion: colDesc !== undefined ? celda(f, colDesc) || null : null,
    referencia: colRef !== undefined && celda(f, colRef) && celda(f, colRef) !== "0" ? celda(f, colRef) : null,
    importe: Math.round(mejor.imps[k] * 100) / 100,
    saldo: valor(f, mejor.saldo),
  })).filter((m) => m.importe !== 0);
  if (mejor.orden === "desc") movimientos = movimientos.reverse();
  if (!movimientos.length) return null;

  const primero = movimientos[0], ultimo = movimientos[movimientos.length - 1];
  return {
    ok: true,
    origen: "planilla",
    sin_titulos: true,
    movimientos,
    descartadas: [],
    cuenta: colCuenta !== undefined ? celda(conFecha[0], colCuenta) : null,
    saldo_inicial: Math.round((primero.saldo - primero.importe) * 100) / 100,
    saldo_final: ultimo.saldo,
    renglones_que_cierran: Math.round(mejor.fraccion * 1000) / 10,
  };
}

// ── Camino 2: Claude ─────────────────────────────────────────────────────

function planillaATexto(buffer) {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const hoja = wb.Sheets[wb.SheetNames[0]];
  // raw:false por el mismo motivo que en leerPlanilla: hay que mandarle a
  // Claude los importes como se ven, no como los interpretó la librería.
  return XLSX.utils
    .sheet_to_json(hoja, { header: 1, defval: "", raw: false })
    .filter((f) => f.some((c) => c !== null && c !== ""))
    .map((f) => f.join(" | "))
    .join("\n");
}

const PROMPT = `Sos un asistente que lee resúmenes de cuenta bancarios argentinos.

Extraé TODOS los movimientos del documento adjunto.

Respondé ÚNICAMENTE con un JSON válido, sin texto adicional:
{
  "banco": "<nombre del banco si figura, si no null>",
  "cuenta": "<número de cuenta o CBU si figura, si no null>",
  "periodo_desde": "<AAAA-MM-DD o null>",
  "periodo_hasta": "<AAAA-MM-DD o null>",
  "saldo_inicial": "<número o null>",
  "saldo_final": "<número o null>",
  "movimientos": [
    {
      "fecha": "AAAA-MM-DD",
      "descripcion": "<el texto del concepto tal como aparece>",
      "referencia": "<número de cheque, de operación o de comprobante si el resumen lo trae en columna aparte; si no, null>",
      "importe": "<número CON SIGNO: negativo si salió plata (débito), positivo si entró (crédito)>",
      "saldo": "<saldo después del movimiento, o null>"
    }
  ]
}

Reglas:
- El signo del importe es lo más importante: débito/debe/egreso = NEGATIVO, crédito/haber/ingreso = POSITIVO.
- Los números van sin separador de miles y con punto decimal: "1.234.567,89" → "1234567.89".
- Las fechas van en formato AAAA-MM-DD. En Argentina "05/08/2026" es 5 de agosto, NO 8 de mayo.
- NO incluyas filas de totales, subtotales, saldo inicial ni saldo final como movimientos.
- Copiá la descripción tal como está, sin resumirla ni corregirla: se usa para reconocer números de cheque.
- Si el documento tiene varias páginas, incluí los movimientos de todas.
- Si no encontrás movimientos, devolvé "movimientos": [].
- No inventes movimientos ni completes datos que no estén en el documento.`;

function partesDeContenido(buffer, mimetype) {
  const norm = String(mimetype || "").split(";")[0].trim().toLowerCase();

  if (norm.startsWith("image/")) {
    const validos = ["image/jpeg", "image/png", "image/gif", "image/webp"];
    return [{
      type: "image",
      source: { type: "base64", media_type: validos.includes(norm) ? norm : "image/jpeg", data: buffer.toString("base64") },
    }];
  }
  if (norm === "application/pdf") {
    return [{
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: buffer.toString("base64") },
    }];
  }
  if (norm.includes("spreadsheet") || norm.includes("excel")) {
    return [{ type: "text", text: `Contenido de la planilla:\n\n${planillaATexto(buffer)}` }];
  }
  return [{ type: "text", text: buffer.toString("utf8").slice(0, 200000) }];
}

export async function leerConClaude(buffer, mimetype) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return { ok: false, razon: "Falta configurar ANTHROPIC_API_KEY en el servidor para poder leer PDFs e imágenes" };
  }
  try {
    const partes = partesDeContenido(buffer, mimetype);
    partes.push({ type: "text", text: PROMPT });

    // El modelo razona antes de contestar, y el razonamiento cuenta dentro de
    // max_tokens. Con un resumen escaneado se pasaba los 16.000 tokens pensando y
    // no llegaba a escribir los movimientos: "formato no válido" (la contadora, Galicia
    // de abril, 16/12/2026). Leer una tabla no necesita mucho razonamiento
    // (effort "low"), y con más lugar para contestar la respuesta va en partes
    // (stream), así un resumen largo no se corta por tiempo.
    const r = await getClient().messages.stream({
      model: MODELO,
      max_tokens: 48000,
      output_config: { effort: "low" },
      messages: [{ role: "user", content: partes }],
    }).finalMessage();

    if (r.stop_reason === "refusal") return { ok: false, razon: "La IA no quiso leer el documento" };
    // La respuesta puede empezar con bloques de razonamiento: se toma el texto.
    const texto = (r.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    const json = texto.match(/\{[\s\S]*\}/);
    if (!json) {
      return { ok: false, razon: r.stop_reason === "max_tokens" ? "La lectura de la IA quedó cortada (el resumen es muy largo): subilo en partes o en CSV/Excel" : "El lector no devolvió un resultado con formato válido" };
    }

    const p = JSON.parse(json[0]);
    return {
      ok: true,
      origen: "claude",
      // "Banco Galicia" → "Galicia": con ese nombre se empalma con el resumen anterior.
      banco: bancoDeNombre(p.banco) || p.banco || null,
      cuenta: p.cuenta || null,
      periodo_desde: aFechaISO(p.periodo_desde),
      periodo_hasta: aFechaISO(p.periodo_hasta),
      saldo_inicial: aNumero(p.saldo_inicial),
      saldo_final: aNumero(p.saldo_final),
      movimientos: p.movimientos || [],
    };
  } catch (err) {
    console.error("⛔ leerConClaude:", err.message);
    return { ok: false, razon: err.message };
  }
}

// ── Validación: todo lo que sale de acá tiene fecha e importe de verdad ───
// Se aplica a los dos caminos por igual. Lo que no pasa se descarta y se
// informa: es preferible que falte un movimiento a que entre uno inventado.
export function validarMovimientos(crudos) {
  const validos = [];
  const rechazados = [];

  for (const m of crudos || []) {
    const fecha = aFechaISO(m.fecha);
    const importe = aNumero(m.importe);
    if (!fecha || !fechaValida(fecha)) { rechazados.push({ movimiento: m, razon: "fecha inválida" }); continue; }
    if (importe === null || importe === 0) { rechazados.push({ movimiento: m, razon: "importe inválido o en cero" }); continue; }

    validos.push({
      fecha,
      descripcion: m.descripcion ? String(m.descripcion).trim().slice(0, 1000) : null,
      referencia: m.referencia ? String(m.referencia).trim().slice(0, 255) : null,
      importe,
      saldo: aNumero(m.saldo),
    });
  }
  return { validos, rechazados };
}

// ── El saldo de cada renglón ─────────────────────────────────────────────
// Si el banco trae el saldo después de cada movimiento, saldo anterior +
// importe tiene que dar ese saldo. Es la forma de saber que no falta ni sobra
// ningún renglón, sobre todo en lo que leyó la IA.
export function renglonesQueNoCierran(movimientos, saldoInicial = null) {
  const conSaldo = movimientos.filter((m) => m.saldo !== null && m.saldo !== undefined);
  if (conSaldo.length < 2) return [];
  let saldo = saldoInicial ?? Math.round((Number(movimientos[0].saldo) - Number(movimientos[0].importe)) * 100) / 100;
  const malos = [];
  for (const m of movimientos) {
    const esperado = Math.round((saldo + Number(m.importe)) * 100) / 100;
    if (m.saldo !== null && m.saldo !== undefined && Math.abs(esperado - Number(m.saldo)) > 0.005) malos.push({ ...m, saldo_calculado: esperado });
    saldo = m.saldo ?? esperado;
  }
  return malos;
}

// ── Un importe con el signo al revés ─────────────────────────────────────
// El Excel del BSE de noviembre de MDF (24/12/2026) traía 24 débitos sin el signo
// menos (los impuestos y seis renglones escritos a mano): entraron como $ 1,6 M de
// plata que entró, y no se les proponía nada. El saldo dice la verdad: si de un
// renglón al otro bajó justo lo que el importe dice que subió, es un débito.
//
// Se da vuelta SOLO lo que el saldo demuestra: el mismo importe, al centavo, con el
// signo contrario. Un renglón que no cierra por otra cosa (falta un movimiento, un
// importe mal escrito) queda como está y se avisa, como siempre. Y solo si la planilla
// va del más viejo al más nuevo: al revés, cada saldo se compara con el renglón que no es.
//
// Devuelve las posiciones de los renglones que están al revés.
export function signosAlReves(movimientos, saldoInicial = null) {
  const num = (x) => (x === null || x === undefined ? null : Number(x));
  const cent = (x) => Math.round(x * 100);
  const cambio = (i) => {
    const antes = i > 0 ? num(movimientos[i - 1].saldo) : num(saldoInicial);
    const despues = num(movimientos[i].saldo);
    return antes === null || despues === null ? null : cent(despues) - cent(antes);
  };
  let enOrden = 0, alReves = 0;
  const lista = [];
  for (let i = 0; i < movimientos.length; i++) {
    const importe = cent(Number(movimientos[i].importe));
    const c = cambio(i);
    if (c !== null && Math.abs(c) === Math.abs(importe)) enOrden++;
    if (c !== null && importe !== 0 && c === -importe) lista.push(i);
    // La misma cuenta como si la planilla fuera del más nuevo al más viejo.
    if (i > 0 && c !== null && Math.abs(c) === Math.abs(cent(Number(movimientos[i - 1].importe)))) alReves++;
  }
  return enOrden > alReves && enOrden * 2 >= movimientos.length ? lista : [];
}

export const avisoDeSignos = (cuantos) => (cuantos === 1
  ? "Un renglón venía con el signo al revés: se corrigió con el saldo del banco."
  : `${cuantos} renglones venían con el signo al revés: se corrigieron con el saldo del banco.`);

function conSignosCorregidos(movimientos, saldoInicial = null) {
  const lista = new Set(signosAlReves(movimientos, saldoInicial));
  return { cuantos: lista.size, movimientos: lista.size ? movimientos.map((m, i) => (lista.has(i) ? { ...m, importe: -m.importe } : m)) : movimientos };
}

// ── Un resumen es un mes ─────────────────────────────────────────────────
// El CSV del BSE se baja por fechas y trae a veces días de otros meses (MDF
// bajó del 25/09 al 03/11 para conciliar octubre). Esos días no son de este
// resumen, y hacen daño: los impuestos del banco se comparan por el total del
// mes, y con seis días de septiembre el lote proponía bajar el impuesto de
// septiembre de $ 380.098 a $ 152.187; con el 03/11, registrar uno de noviembre
// que después se iba a cargar entero. Se cargan solo los del mes que más
// movimientos tiene (o el que se pide) y se dice cuántos quedaron afuera
// (pedido de un socio, 19/11/2026). El saldo arranca en el del renglón anterior al
// mes, así el control de cada renglón y el empalme con el mes anterior siguen.
const NOMBRES_MES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const nombreDeMes = (mes) => `${NOMBRES_MES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;
const finDelMes = (mes) => { const [a, m] = mes.split("-").map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
export function soloUnMes(lectura, mes = null) {
  const movs = lectura.movimientos || [];
  const delMes = (m) => String(m.fecha).slice(0, 7);
  const cuantos = new Map();
  for (const m of movs) cuantos.set(delMes(m), (cuantos.get(delMes(m)) || 0) + 1);
  // El de más movimientos; si empatan, el más nuevo.
  const elegido = mes || [...cuantos].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]?.[0];
  if (!elegido) return lectura;
  const indices = movs.map((m, i) => (delMes(m) === elegido ? i : -1)).filter((i) => i >= 0);
  const afuera = movs.length - indices.length;
  if (!afuera) return lectura;
  const quedan = indices.map((i) => movs[i]);
  if (!quedan.length) return { ...lectura, movimientos: [], fuera_del_mes: { mes: elegido, cantidad: afuera, por_mes: Object.fromEntries(cuantos) } };
  const primero = indices[0];
  const antes = movs[primero - 1];
  const saldoInicial = antes && antes.saldo !== null && antes.saldo !== undefined ? Number(antes.saldo)
    : movs[primero].saldo !== null && movs[primero].saldo !== undefined ? r2(Number(movs[primero].saldo) - Number(movs[primero].importe))
      : lectura.saldo_inicial !== null && lectura.saldo_inicial !== undefined ? r2(Number(lectura.saldo_inicial) + movs.slice(0, primero).reduce((s, m) => s + Number(m.importe), 0))
        : null;
  const ultimo = quedan[quedan.length - 1];
  const saldoFinal = ultimo.saldo !== null && ultimo.saldo !== undefined ? Number(ultimo.saldo)
    : saldoInicial !== null ? r2(saldoInicial + quedan.reduce((s, m) => s + Number(m.importe), 0)) : null;
  // Lo que el archivo cubre de ese mes: si trae días de antes, el mes arranca el 1°; si trae de después, termina el último día.
  const hayAntes = movs.some((m) => delMes(m) < elegido), hayDespues = movs.some((m) => delMes(m) > elegido);
  const periodoDesde = hayAntes ? `${elegido}-01` : [lectura.periodo_desde, quedan[0].fecha].filter((f) => f && String(f).slice(0, 7) === elegido)[0] || quedan[0].fecha;
  const periodoHasta = hayDespues ? finDelMes(elegido) : [lectura.periodo_hasta, ultimo.fecha].filter((f) => f && String(f).slice(0, 7) === elegido)[0] || ultimo.fecha;
  const porMes = [...cuantos].filter(([k]) => k !== elegido).sort((a, b) => a[0].localeCompare(b[0]));
  const aviso = `Se cargaron solo los ${quedan.length} movimientos de ${nombreDeMes(elegido)}: ${afuera} de otros meses quedaron afuera (${porMes.map(([k, n]) => `${n} de ${nombreDeMes(k)}`).join(", ")}).`;
  return {
    ...lectura, movimientos: quedan, saldo_inicial: saldoInicial, saldo_final: saldoFinal, periodo_desde: periodoDesde, periodo_hasta: periodoHasta,
    observaciones: [lectura.observaciones, aviso].filter(Boolean).join(" "),
    fuera_del_mes: { mes: elegido, cantidad: afuera, por_mes: Object.fromEntries(porMes), aviso },
  };
}

// ── Punto de entrada ─────────────────────────────────────────────────────
export async function parsearExtracto(buffer, mimetype, nombre = "") {
  const esPdf = /\.pdf$/i.test(nombre) || String(mimetype || "").includes("pdf");
  if (esPdf) {
    const porColumnas = await leerPdfPorColumnas(buffer);
    if (porColumnas.ok) {
      const { validos, rechazados } = validarMovimientos(porColumnas.movimientos);
      if (validos.length === porColumnas.movimientos.length) {
        return { ...porColumnas, movimientos: validos };
      }
      console.log(`ℹ️  PDF leído por columnas con ${rechazados.length} renglón(es) inválidos; se lo lee con Claude.`);
    } else {
      console.log(`ℹ️  El PDF no se pudo leer por columnas (${porColumnas.razon}); se lo lee con Claude.`);
    }
  }

  const esPlanilla =
    // .xltx/.xltm: un MODELO de Excel (la contadora de MDF guarda así los extractos).
    /\.(xlsx|xls|csv|xltx|xltm|xlsm)$/i.test(nombre) ||
    String(mimetype || "").includes("spreadsheet") ||
    String(mimetype || "").includes("excel") ||
    String(mimetype || "").includes("csv");

  // Con una planilla se intenta primero leerla sola: es exacto y no cuesta.
  // Se leen todas sus pestañas: si hay más de un banco (una pestaña cada uno),
  // vuelve un resumen por banco en `varias`.
  if (esPlanilla) {
    const hojas = leerLibro(buffer).map((h) => {
      const { validos: leidos, rechazados } = validarMovimientos(h.movimientos);
      const { movimientos: validos, cuantos: alReves } = conSignosCorregidos(leidos, h.saldo_inicial ?? null);
      const avisos = [];
      if (alReves) avisos.push(avisoDeSignos(alReves));
      if (rechazados.length) avisos.push(`${rechazados.length} fila(s) se descartaron por fecha o importe inválido.`);
      if (h.sin_titulos) avisos.push(`La pestaña «${h.hoja}» no tenía títulos: las columnas se dedujeron y cierran con el saldo del banco en el ${String(h.renglones_que_cierran).replace(".", ",")} % de los renglones.`);
      return {
        ok: true, origen: "planilla", hoja: h.hoja, banco: h.banco || null, cuenta: h.cuenta || null, cuit_titular: h.cuit_titular || null,
        saldo_inicial: h.saldo_inicial ?? null, saldo_final: h.saldo_final ?? null,
        movimientos: validos, observaciones: avisos.length ? avisos.join(" ") : null,
      };
    }).filter((h) => h.movimientos.length > 0);
    if (hojas.length === 1) return hojas[0];
    if (hojas.length > 1) return { ok: true, origen: "planilla", varias: hojas };
    // La planilla no se dejó leer: se la pasa a Claude como texto.
    console.log("ℹ️  Planilla no reconocida; se la lee con Claude.");
  }

  const conIA = await leerConClaude(buffer, mimetype);
  if (!conIA.ok) return conIA;

  const { validos: leidos, rechazados } = validarMovimientos(conIA.movimientos);
  const { movimientos: validos, cuantos: alReves } = conSignosCorregidos(leidos, conIA.saldo_inicial);
  if (validos.length === 0) {
    return { ok: false, razon: "No se encontró ningún movimiento válido en el archivo" };
  }
  const avisos = [];
  if (alReves) avisos.push(avisoDeSignos(alReves));
  if (rechazados.length) avisos.push(`${rechazados.length} movimiento(s) se descartaron por fecha o importe inválido.`);
  const malos = renglonesQueNoCierran(validos, conIA.saldo_inicial);
  if (malos.length) {
    avisos.push(`${malos.length} renglón(es) no cierran con el saldo del banco (el primero: ${malos[0].fecha.split("-").reverse().join("/")}): puede faltar o sobrar un movimiento. Revisalo contra el archivo.`);
  }
  return { ...conIA, movimientos: validos, observaciones: avisos.length ? avisos.join(" ") : null };
}
