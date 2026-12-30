// Lee un resumen de cuenta en PDF CON TEXTO (el que baja del homebanking del
// BSE) por la posición de cada palabra, sin IA.
//
// Por qué: el resumen del BSE de septiembre 2026 tiene 51 páginas y 596
// movimientos. Leído por la IA cuesta, tarda, y nadie garantiza que no se
// saltee un renglón. Leído por columnas es exacto, gratis y, sobre todo,
// CONTROLABLE: cada renglón trae el saldo que arrastra el banco, así que
// saldo anterior − débito + crédito tiene que dar el saldo del renglón. Si en
// algún renglón no da, se sabe cuál es. Y el encabezado trae el total y la
// cantidad de débitos y de créditos, que también se comparan.
//
// Cómo se arma cada movimiento (así es el resumen del BSE):
//   - el renglón del movimiento es el que tiene un importe en la columna de
//     Saldos; la fecha está en ese renglón o uno o dos puntos más abajo;
//   - el importe va en Débitos o en Créditos según la columna donde termina
//     (los importes están alineados a la derecha, debajo de su encabezado);
//   - la descripción es el texto de ese renglón, y lo que sigue abajo hasta el
//     próximo movimiento es su continuación (quién cobra, su CUIT, el canal).
//
// Si el PDF no tiene ese encabezado (Fecha … Débitos … Créditos … Saldo), no es
// para este lector: devuelve ok:false y el resumen lo lee la IA.

import { aNumero, fechaValida } from "./extractoBancario.js";
import { esCuit } from "./validacion.js";

// El CUIT del titular de la cuenta, de lo que está arriba de la tabla: "CUIT del
// Responsable Impositivo : 20-12345678-6" (Galicia), "CUIL 20123456786" (BSE a pedido).
function cuitDelTitular(palabras, hastaY = Infinity) {
  const arriba = palabras.filter((p) => p.y < hastaY);
  // El resumen de cuenta corriente del BSE (el de MDF) pone primero el CUIT del
  // banco y el del titular aparte, debajo de "CUIT/CUIL/CDI": se toma ese.
  const rotulo = arriba.find((p) => /^CUIT\/CUIL\/CDI$/.test(sinAcento(p.t)));
  if (rotulo) {
    const debajo = arriba.filter((p) => p.y > rotulo.y && p.y < rotulo.y + 25 && Math.abs(p.x0 - rotulo.x0) < 40)
      .map((p) => p.t.replace(/\D/g, "")).find((c) => c.length === 11 && esCuit(c));
    if (debajo) return debajo;
  }
  const texto = arriba.sort((a, b) => a.y - b.y || a.x0 - b.x0).map((p) => p.t).join(" ");
  for (const m of texto.matchAll(/C\.?U\.?I\.?[TL]\.?[^0-9]{0,40}?(\d{2}-?\d{8}-?\d)/gi)) {
    // El del banco no es el del titular ("CUIT del Banco: CUIT: 20-12345678-6").
    if (/BANCO/.test(sinAcento(texto.slice(Math.max(0, m.index - 20), m.index + 20)))) continue;
    const c = m[1].replace(/\D/g, "");
    if (esCuit(c)) return c;
  }
  return null;
}

const ES_IMPORTE = /^-?\(?[\d.]+,\d{2}\)?-?$/;
// El BSE escribe el año entero; el resumen del Galicia, con dos cifras ("01/10/26").
const ES_FECHA = /^(\d{2})\/(\d{2})\/(\d{4}|\d{2})$/;
const PIE = /TRANSPORTE|PAGINA|FECHA\.? IMPRESION|SALDO RESUMEN|MOV\. NORMAL|HOJA NRO|CONTRAASIENTOS|ING\. ?BRUT/;
// Donde empieza el pie de la página (o el cuadro final del IVA computable):
// de ahí para abajo nada es continuación de un movimiento.
const COMIENZO_DEL_PIE = /^TRANSPORTE|^FECHA\.? IMPRESION|^IMPRESO EN|^LOS IMPORTES DE|^PAGINA|IMPUESTO COMPUTABLE|^IVA:$/;
const sinAcento = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// pdfjs se carga recién al leer un PDF: es pesado y la mayoría de los pedidos no lo usan.
async function abrirPdf(buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const data = new Uint8Array(buffer.buffer ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) : buffer);
  // isEvalSupported:false: el PDF viene de afuera y no tiene por qué ejecutar nada.
  return pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
}

// Con la cuenta en descubierto, el BSE escribe el saldo con un espacio después del
// menos: "- 2.157.579,43". No se reconocía como importe, el renglón no contaba como
// movimiento y su texto quedaba pegado al anterior: en marzo de Falube se perdieron
// 5 débitos por $ 4.199.449,49 (30/12/2026).
const sinEspacioDelMenos = (t) => (/^-\s+[\d.]+,\d{2}$/.test(t) ? t.replace(/\s+/, "") : t);

// Las palabras de una página con su posición (y de arriba hacia abajo).
async function palabrasDe(pagina, { juntar = true } = {}) {
  const alto = pagina.getViewport({ scale: 1 }).height;
  const { items } = await pagina.getTextContent();
  const ps = items
    .filter((it) => String(it.str || "").trim())
    .map((it) => ({ t: sinEspacioDelMenos(String(it.str).trim()), x0: it.transform[4], x1: it.transform[4] + it.width, y: alto - it.transform[5] }));
  return juntar ? juntarPartidas(ps) : ps;
}

// El resumen de cuenta corriente del BSE de MDF (hecho con Quadient) parte las
// palabras con tilde en pedazos pegados: "D" "É" "BITO", "Impuesto a los D" "é"
// "bitos". Sin juntarlos, el lector no encontraba los títulos de la tabla y el
// resumen iba a la IA (la contadora, BSE de septiembre, 16/12/2026). Se juntan solo los
// pedazos del mismo renglón que se tocan (sin espacio entre uno y otro).
function juntarPartidas(ps) {
  const orden = [...ps].sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const out = [];
  for (const p of orden) {
    const u = out[out.length - 1];
    const hueco = u ? p.x0 - u.x1 : Infinity;
    if (u && Math.abs(u.y - p.y) < 0.5 && hueco > -0.5 && hueco < 0.8) { u.t += p.t; u.x1 = p.x1; }
    else out.push({ ...p });
  }
  return out;
}

// El encabezado de la tabla: Fecha, Débitos, Créditos y Saldo(s) en el mismo renglón.
function encabezado(palabras) {
  const en = (rx) => palabras.filter((p) => rx.test(sinAcento(p.t)));
  for (const f of en(/^FECHA$/)) {
    const mismo = (rx) => en(rx).find((p) => Math.abs(p.y - f.y) < 3);
    const deb = mismo(/^DEBITOS?$/), cred = mismo(/^CREDITOS?$/), saldo = mismo(/^SALDOS?$/);
    if (!(deb && cred && saldo)) continue;
    // El resumen de cuenta corriente del BSE de MDF: CONCEPTO, después COMPROB y
    // NRO. HOJA, y los títulos solo en la primera página (16/12/2026).
    const conc = mismo(/^CONCEPTO$/), comp = mismo(/^COMPROB\.?$/), hoja = mismo(/HOJA$/);
    const conComprob = conc && comp && hoja && comp.x0 > conc.x1
      ? { concepto: conc.x0, comprob: comp.x0, hoja: hoja.x0, hojaX1: hoja.x1 } : null;
    return { y: f.y, debito: deb.x1, credito: cred.x1, saldo: saldo.x1, saldoX0: saldo.x0, conComprob };
  }
  return null;
}

/** Los totales que trae el encabezado del BSE: importe y cantidad de débitos y de créditos, y el saldo anterior. */
function totalesDelEncabezado(palabras) {
  const importes = palabras.filter((p) => ES_IMPORTE.test(p.t));
  const anterior = palabras.find((p) => /SALDO RESUMEN ANTERIOR/.test(sinAcento(p.t)));
  const saldoAnterior = anterior ? importes.filter((p) => Math.abs(p.y - anterior.y) < 3 && p.x0 > anterior.x0).sort((a, b) => a.x0 - b.x0)[0] : null;
  // "Débitos Cantidad … Créditos Cantidad" arriba, y abajo los importes y las cantidades.
  const deb = palabras.find((p) => /^DEBITOS$/.test(sinAcento(p.t)) && p.y < (anterior?.y ?? 1e9));
  const cred = palabras.find((p) => /^CREDITOS$/.test(sinAcento(p.t)) && p.y < (anterior?.y ?? 1e9));
  if (!deb || !cred) return { saldo_anterior: saldoAnterior ? aNumero(saldoAnterior.t) : null };
  const filaTotales = importes.filter((p) => p.y > deb.y && p.y < deb.y + 30);
  const cantidades = palabras.filter((p) => /^\d{1,6}$/.test(p.t) && p.y > deb.y && p.y < deb.y + 30);
  const cerca = (lista, x) => lista.sort((a, b) => Math.abs(a.x0 - x) - Math.abs(b.x0 - x))[0];
  const impDeb = filaTotales.filter((p) => p.x1 < cred.x0 - 20);
  const impCred = filaTotales.filter((p) => p.x0 > deb.x1 + 20 && p.x0 >= cred.x0 - 60);
  return {
    saldo_anterior: saldoAnterior ? aNumero(saldoAnterior.t) : null,
    debitos: impDeb.length ? aNumero(cerca(impDeb, deb.x0).t) : null,
    creditos: impCred.length ? aNumero(cerca(impCred, cred.x0).t) : null,
    cantidad_debitos: cantidades.length ? Number(cerca(cantidades.filter((p) => p.x0 < cred.x0), deb.x1 + 60)?.t) || null : null,
    cantidad_creditos: cantidades.length ? Number(cerca(cantidades.filter((p) => p.x0 > cred.x0), cred.x1 + 60)?.t) || null : null,
  };
}

// ── "Movimientos de cuentas entre fechas" (BSE, a pedido) ────────────────
// El homebanking del BSE también baja un listado "a pedido" (MovCta_<cuenta>_…pdf)
// con otras columnas: Fecha Real · Fec. Mov. · Trx. · Descrip · Comprob. · Cont ·
// Débito · Crédito · Saldo · Hoja · Orig. Cada renglón trae las tres columnas de
// plata (la que no corresponde en 0,00, el débito con signo menos) y el saldo; la
// descripción va a la altura del renglón (a veces un punto más arriba) y lo que
// sigue abajo es su continuación (en un DEBIN, el CUIT y el nombre del otro).
// Falube bajó así el de octubre 2026 de su cuenta corriente: 30 páginas, 490
// movimientos, y el lector del resumen no lo reconocía.
function encabezadoEntreFechas(palabras) {
  const en = (rx) => palabras.filter((p) => rx.test(sinAcento(p.t)));
  for (const f of en(/^FEC\.? ?MOV\.?$/)) {
    const mismo = (rx) => en(rx).find((p) => Math.abs(p.y - f.y) < 3);
    const trx = mismo(/^TRX\.?$/), comprob = mismo(/^COMPROB/), deb = mismo(/^DEBITOS?$/), saldo = mismo(/^SALDOS?$/);
    if (trx && comprob && deb && saldo) return { y: f.y, trx: trx.x0, comprob: comprob.x0, hoja: mismo(/^HOJA$/)?.x0 ?? saldo.x1 + 25 };
  }
  return null;
}
const FECHA_CORTA = /(\d{2})\/(\d{2})\/(\d{2,4})/g;
const PIE_ENTRE_FECHAS = /SOLO PARA USO INTERNO|^PAG\.? \d+ DE \d+/;

async function leerEntreFechas(doc) {
  const movimientos = [];
  let banco = null, cuenta = null, desde = null, hasta = null, cuitTitular = null;
  for (let n = 1; n <= doc.numPages; n++) {
    const palabras = await palabrasDe(await doc.getPage(n));
    if (n === 1) {
      const todo = sinAcento(palabras.map((p) => p.t).join(" "));
      cuitTitular = cuitDelTitular(palabras, encabezadoEntreFechas(palabras)?.y);
      if (/SANTIAGO DEL ESTERO S\.?A/.test(todo)) banco = "BSE";
      const tipo = palabras.find((p) => /CUENTA CORRIENTE|CAJA DE AHORRO/.test(sinAcento(p.t)));
      cuenta = tipo ? palabras.find((p) => /^\d{8,14}$/.test(p.t) && Math.abs(p.y - tipo.y) < 22)?.t || null : null;
      const per = todo.match(/DESDE EL (\d{2})\/(\d{2})\/(\d{4}) AL (\d{2})\/(\d{2})\/(\d{4})/);
      if (per) { desde = `${per[3]}-${per[2]}-${per[1]}`; hasta = `${per[6]}-${per[5]}-${per[4]}`; }
    }
    const cab = encabezadoEntreFechas(palabras);
    if (!cab) continue;
    const pie = Math.min(...palabras.filter((p) => p.y > cab.y + 2 && PIE_ENTRE_FECHAS.test(sinAcento(p.t))).map((p) => p.y), Infinity);
    const cuerpo = palabras.filter((p) => p.y > cab.y + 2 && p.y < pie - 1).sort((a, b) => a.y - b.y || a.x0 - b.x0);
    // El renglón de un movimiento: la fecha (y hora) en la primera columna.
    const filas = [];
    for (const f of cuerpo.filter((p) => p.x0 < cab.trx - 5 && /\d{2}\/\d{2}\/\d{2}/.test(p.t))) {
      if (filas.some((x) => Math.abs(x.y - f.y) < 1)) continue;
      filas.push({ y: f.y, fecha: f, banda: cuerpo.filter((p) => Math.abs(p.y - f.y) <= 2.5) });
    }
    filas.forEach((f, k) => {
      // La fecha del movimiento es la de "Fec. Mov.": la última que aparece en la columna de fechas.
      const fechas = [...f.banda.filter((p) => p.x0 < cab.trx - 5).map((p) => p.t).join(" ").matchAll(FECHA_CORTA)];
      const [, d, m, a] = fechas[fechas.length - 1];
      const iso = `${a.length === 2 ? "20" + a : a}-${m}-${d}`;
      // La plata: débito, crédito y saldo, en ese orden de izquierda a derecha.
      const plata = f.banda.filter((p) => ES_IMPORTE.test(p.t) && p.x0 > cab.comprob).sort((x, y) => x.x0 - y.x0);
      if (plata.length < 2) return;
      const saldoP = plata[plata.length - 1];
      const resto = plata.slice(0, -1);
      const debito = resto.length >= 2 ? Math.abs(aNumero(resto[0].t)) : (/^-/.test(resto[0].t) ? Math.abs(aNumero(resto[0].t)) : 0);
      const credito = resto.length >= 2 ? Math.abs(aNumero(resto[1].t)) : (/^-/.test(resto[0].t) ? 0 : Math.abs(aNumero(resto[0].t)));
      const comprob = f.banda.find((p) => /^\d+$/.test(p.t) && p.x0 >= cab.comprob - 15 && p.x0 < cab.comprob + 45);
      const enDesc = (p) => p.x0 > cab.trx + 12 && p.x0 < cab.comprob - 5;
      const texto = [f.banda.filter(enDesc).sort((x, y) => x.x0 - y.x0).map((p) => p.t).join(" ")];
      // La continuación: lo de la columna de la descripción hasta el próximo renglón.
      const hastaY = filas[k + 1] ? filas[k + 1].y - 2.5 : Infinity;
      const renglones = [];
      for (const p of cuerpo.filter((p) => p.y > f.y + 2.5 && p.y < hastaY && enDesc(p))) {
        const r = renglones.find((x) => Math.abs(x.y - p.y) < 2);
        if (r) r.ps.push(p); else renglones.push({ y: p.y, ps: [p] });
      }
      for (const r of renglones) texto.push(r.ps.sort((x, y) => x.x0 - y.x0).map((p) => p.t).join(" "));
      movimientos.push({
        pagina: n, fecha: iso, referencia: comprob?.t || null,
        descripcion: texto.filter(Boolean).join(" · ").slice(0, 1000) || null,
        importe: r2(credito - debito), saldo: aNumero(saldoP.t),
      });
    });
  }
  return { movimientos, banco, cuenta, desde, hasta, cuitTitular };
}

/**
 * @returns {{ ok, origen:"pdf", banco, cuenta, periodo_desde, periodo_hasta, saldo_inicial, saldo_final,
 *             movimientos:[{fecha, descripcion, referencia, importe, saldo}], control:{...}, observaciones } | { ok:false, razon }}
 */
export async function leerPdfPorColumnas(buffer) {
  let doc;
  try { doc = await abrirPdf(buffer); } catch (e) { return { ok: false, razon: `no se pudo abrir el PDF (${e.message})` }; }

  // El listado "a pedido" tiene sus propias columnas.
  if (encabezadoEntreFechas(await palabrasDe(await doc.getPage(1)))) {
    const l = await leerEntreFechas(doc);
    return controlar(l.movimientos, { banco: l.banco, cuenta: l.cuenta, totales: null, desde: l.desde, hasta: l.hasta, cuitTitular: l.cuitTitular });
  }

  const movimientos = [];
  let totales = null, banco = null, cuenta = null, hayEncabezado = false, cuitTitular = null;
  // El de MDF trae los títulos solo en la primera página: las demás usan sus columnas.
  let columnasPrevias = null, saldoFinalDelBanco = null;
  for (let n = 1; n <= doc.numPages; n++) {
    const palabras = await palabrasDe(await doc.getPage(n));
    if (n === 1) {
      const todo = sinAcento(palabras.map((p) => p.t).join(" "));
      if (/SANTIAGO DEL ESTERO S\.?A/.test(todo) || /BANCO DE SANTIAGO DEL ESTERO/.test(todo)) banco = "BSE";
      else if (/NACION ARGENTINA/.test(todo)) banco = "Banco Nación";
      else if (/GALICIA/.test(todo)) banco = "Galicia";
      // La cuenta, de las palabras SIN juntar: así quedó guardada en los resúmenes
      // de Falube ya cargados, y con ella se empalma el resumen con el anterior.
      const crudas = await palabrasDe(await doc.getPage(1), { juntar: false });
      const cbu = crudas.find((p) => /^CBU$/.test(sinAcento(p.t)));
      if (cbu) cuenta = crudas.filter((p) => /^\d{6,}$/.test(p.t) && Math.abs(p.y - cbu.y) < 14 && p.x0 > cbu.x0).map((p) => p.t).join("") || null;
      totales = totalesDelEncabezado(palabras);
      cuitTitular = cuitDelTitular(palabras, encabezado(palabras)?.y);
    }
    let cab = encabezado(palabras);
    if (!cab && columnasPrevias) cab = { ...columnasPrevias, y: -Infinity };
    if (!cab) continue;
    if (cab.conComprob && cab.y !== -Infinity) columnasPrevias = cab;
    hayEncabezado = true;
    // El saldo final que imprime el banco al pie (el de MDF), para controlar.
    if (cab.conComprob) {
      const sf = palabras.find((p) => /^SALDO FINAL$/.test(sinAcento(p.t)));
      const imp = sf && palabras.filter((p) => ES_IMPORTE.test(p.t) && p.y > sf.y && p.y < sf.y + 30 && p.x1 > sf.x0 - 20).sort((a, b) => a.y - b.y)[0];
      if (imp) saldoFinalDelBanco = aNumero(imp.t);
    }
    // La columna de Saldos empieza a mitad de camino desde la columna de plata que tiene al lado.
    // El BSE pone Débitos y después Créditos; el resumen del Galicia, Crédito y después Débito.
    const corteCredSaldo = (Math.max(cab.debito, cab.credito) + cab.saldo) / 2;
    // Cada importe va a la columna cuyo encabezado le queda más cerca (están alineados a la derecha).
    const columnaDe = (p) => (Math.abs(p.x1 - cab.debito) <= Math.abs(p.x1 - cab.credito) ? "debito" : "credito");
    const pie = Math.min(...palabras.filter((p) => p.y > cab.y + 2 && COMIENZO_DEL_PIE.test(sinAcento(p.t))).map((p) => p.y), Infinity);
    const cuerpo = palabras.filter((p) => p.y > cab.y + 2 && p.y < pie - 1).sort((a, b) => a.y - b.y || a.x0 - b.x0);
    // Los renglones de movimiento: un importe en la columna de Saldos y una fecha a ±3 puntos.
    const anclas = cuerpo.filter((p) => ES_IMPORTE.test(p.t) && p.x1 > corteCredSaldo && p.x0 >= cab.saldoX0 - 40);
    const filas = [];
    for (const a of anclas) {
      const banda = cuerpo.filter((p) => Math.abs(p.y - a.y) <= 2.5);
      if (banda.some((p) => PIE.test(sinAcento(p.t)))) continue;
      const fecha = banda.find((p) => ES_FECHA.test(p.t)) || cuerpo.find((p) => ES_FECHA.test(p.t) && Math.abs(p.y - a.y) <= 3);
      if (!fecha) continue;
      if (filas.some((f) => Math.abs(f.y - a.y) < 1)) continue;
      filas.push({ y: a.y, saldo: a, fecha, banda });
    }
    // En el de MDF, la descripción de un movimiento puede empezar un renglón
    // ARRIBA del de la fecha (el DEBIN: "Débito por DEBIN - CUIT V: …") y seguir
    // abajo: cada renglón suelto de la columna del concepto va al movimiento que
    // le queda más cerca. Si no, el CUIT quedaba en el movimiento anterior.
    const sueltos = new Map();
    if (cab.conComprob) {
      const cc = cab.conComprob;
      const enBanda = new Set(filas.flatMap((f) => f.banda));
      const libres = cuerpo.filter((p) => !enBanda.has(p) && p.x0 >= cc.concepto - 10 && p.x1 <= cc.comprob - 2 && !ES_IMPORTE.test(p.t) && !ES_FECHA.test(p.t));
      const renglones = [];
      for (const p of libres) {
        const r = renglones.find((x) => Math.abs(x.y - p.y) < 2);
        if (r) r.ps.push(p); else renglones.push({ y: p.y, ps: [p] });
      }
      for (const r of renglones) {
        const t = r.ps.sort((a, b) => a.x0 - b.x0).map((p) => p.t).join(" ");
        if (PIE.test(sinAcento(t))) continue;
        const cerca = filas.map((f) => ({ f, d: r.y - f.y })).sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0];
        // Arriba, solo el renglón pegado (no el encabezado de la página); abajo, la continuación.
        if (!cerca || (cerca.d < 0 && -cerca.d > 12) || cerca.d > 20) continue;
        if (!sueltos.has(cerca.f)) sueltos.set(cerca.f, { arriba: [], abajo: [] });
        sueltos.get(cerca.f)[cerca.d < 0 ? "arriba" : "abajo"].push({ y: r.y, t });
      }
    }
    filas.forEach((f, k) => {
      const [, d, m, aa] = f.fecha.t.match(ES_FECHA);
      const iso = `${aa.length === 2 ? "20" + aa : aa}-${m}-${d}`;
      const plata = f.banda.filter((p) => ES_IMPORTE.test(p.t) && p !== f.saldo && p.x1 > f.fecha.x1 + 150);
      // Lo que dice cada columna, con su signo: qué significa el menos se decide al final,
      // con el resumen entero (ver más abajo).
      const debitos = [], creditos = [];
      for (const p of plata) {
        if (p.x1 > corteCredSaldo) continue;
        (columnaDe(p) === "debito" ? debitos : creditos).push({ v: Math.abs(aNumero(p.t)), negativo: /-$|^-|^\(/.test(p.t) });
      }
      if (cab.conComprob) {
        // El de MDF: el concepto a la izquierda, el comprobante en su columna y el
        // número de hoja (que no dice nada) afuera.
        const cc = cab.conComprob;
        const resto = f.banda.filter((p) => p !== f.fecha && !plata.includes(p) && p !== f.saldo).sort((a, b) => a.x0 - b.x0);
        const comprob = resto.filter((p) => p.x0 >= cc.comprob - 15 && p.x1 <= cc.hoja - 2).map((p) => p.t).join(" ").trim();
        const concepto = resto.filter((p) => p.x1 <= cc.comprob - 2).map((p) => p.t).join(" ");
        const extra = sueltos.get(f) || { arriba: [], abajo: [] };
        const texto = [...extra.arriba.sort((a, b) => a.y - b.y).map((x) => x.t), concepto, ...extra.abajo.sort((a, b) => a.y - b.y).map((x) => x.t)];
        movimientos.push({
          pagina: n, fecha: iso, referencia: comprob && comprob !== "0" ? comprob : null, codigo: null,
          descripcion: texto.filter(Boolean).join(" · ").slice(0, 1000) || null,
          debitos, creditos, saldo: aNumero(f.saldo.t),
        });
        return;
      }
      // Lo de la izquierda: el comprobante y el código del movimiento (números sueltos).
      const izq = f.banda.filter((p) => p !== f.fecha && !plata.includes(p) && p !== f.saldo).sort((a, b) => a.x0 - b.x0);
      const ids = [];
      let i = 0;
      while (i < izq.length && /^(\d+|-)$/.test(izq[i].t)) { if (izq[i].t !== "-") ids.push(izq[i].t); i++; }
      const desde = izq[i]?.x0 ?? f.fecha.x1 + 120;
      const texto = [izq.slice(i).map((p) => p.t).join(" ")];
      // La continuación: lo que está entre este renglón y el próximo, a la altura de la descripción.
      const hasta = filas[k + 1] ? filas[k + 1].y - 2.5 : Infinity;
      const abajo = cuerpo.filter((p) => p.y > f.y + 2.5 && p.y < hasta && p.x0 >= desde - 10 && !f.banda.includes(p) && !ES_IMPORTE.test(p.t));
      const renglones = [];
      for (const p of abajo) {
        const r = renglones.find((x) => Math.abs(x.y - p.y) < 2);
        if (r) r.ps.push(p); else renglones.push({ y: p.y, ps: [p] });
      }
      for (const r of renglones) {
        const t = r.ps.sort((a, b) => a.x0 - b.x0).map((p) => p.t).join(" ");
        if (!PIE.test(sinAcento(t))) texto.push(t);
      }
      movimientos.push({
        pagina: n, fecha: iso, referencia: ids[0] || null, codigo: ids[1] || null,
        descripcion: texto.filter(Boolean).join(" · ").slice(0, 1000) || null,
        debitos, creditos, saldo: aNumero(f.saldo.t),
      });
    });
  }
  if (!hayEncabezado) return { ok: false, razon: "el PDF no tiene la tabla Fecha · Débitos · Créditos · Saldo" };
  // El menos en la columna de débitos: en el BSE es un contraasiento (resta un
  // débito del resumen anterior) y casi no aparece; el resumen del Galicia
  // imprime así todos los débitos. Si la mayoría lo trae, es la forma de escribirlos.
  const enDebitos = movimientos.flatMap((m) => m.debitos);
  const debitosConSigno = enDebitos.length > 0 && enDebitos.filter((x) => x.negativo).length > enDebitos.length / 2;
  const suma = (lista, signoEsNormal) => lista.reduce((s, x) => s + (x.negativo && !signoEsNormal ? -x.v : x.v), 0);
  for (const m of movimientos) {
    m.importe = r2(suma(m.creditos, false) - suma(m.debitos, debitosConSigno));
    delete m.debitos; delete m.creditos;
  }
  const leido = controlar(movimientos, { banco, cuenta, totales, cuitTitular });
  if (leido.ok && saldoFinalDelBanco != null && Math.abs(saldoFinalDelBanco - leido.saldo_final) > 0.005) {
    leido.observaciones = [leido.observaciones, `El banco dice saldo final $${saldoFinalDelBanco} y la cuenta da $${leido.saldo_final}.`].filter(Boolean).join(" ");
  }
  if (leido.ok && saldoFinalDelBanco != null) leido.control.saldo_final_del_banco = saldoFinalDelBanco;
  return leido;
}

// ── El control: el saldo de cada renglón y los totales del encabezado ──
function controlar(movimientos, { banco, cuenta, totales, desde = null, hasta = null, cuitTitular = null }) {
  if (!movimientos.length) return { ok: false, razon: "se encontró la tabla pero ningún movimiento" };
  if (movimientos.some((m) => !fechaValida(m.fecha))) return { ok: false, razon: "hay movimientos con fechas que no existen" };

  const primero = movimientos[0];
  const saldoInicial = totales?.saldo_anterior ?? r2(primero.saldo - primero.importe);
  let saldo = saldoInicial;
  const noCierran = [];
  for (const m of movimientos) {
    const esperado = r2(saldo + m.importe);
    if (m.saldo !== null && Math.abs(esperado - m.saldo) > 0.005) noCierran.push({ fecha: m.fecha, pagina: m.pagina, referencia: m.referencia, importe: m.importe, saldo_banco: m.saldo, saldo_calculado: esperado });
    saldo = m.saldo ?? esperado;
  }
  const deb = movimientos.filter((m) => m.importe < 0), cred = movimientos.filter((m) => m.importe > 0);
  const control = {
    saldo_inicial: saldoInicial, saldo_final: saldo,
    debitos: r2(-deb.reduce((s, m) => s + m.importe, 0)), creditos: r2(cred.reduce((s, m) => s + m.importe, 0)),
    cantidad_debitos: deb.length, cantidad_creditos: cred.length,
    encabezado: totales, renglones_que_no_cierran: noCierran.slice(0, 20), cantidad_que_no_cierran: noCierran.length,
  };
  const avisos = [];
  if (noCierran.length) {
    avisos.push(`${noCierran.length} renglón(es) no cierran con el saldo del banco (el primero: ${noCierran[0].fecha.split("-").reverse().join("/")}, pág. ${noCierran[0].pagina}). Revisá esos movimientos contra el PDF.`);
  }
  const t = totales || {};
  if (t.debitos != null && Math.abs(t.debitos - control.debitos) > 0.005) avisos.push(`El banco dice $${t.debitos} de débitos y se leyeron $${control.debitos}.`);
  if (t.creditos != null && Math.abs(t.creditos - control.creditos) > 0.005) avisos.push(`El banco dice $${t.creditos} de créditos y se leyeron $${control.creditos}.`);
  if (t.cantidad_debitos && t.cantidad_debitos !== control.cantidad_debitos) avisos.push(`El banco dice ${t.cantidad_debitos} débitos y se leyeron ${control.cantidad_debitos}.`);
  if (t.cantidad_creditos && t.cantidad_creditos !== control.cantidad_creditos) avisos.push(`El banco dice ${t.cantidad_creditos} créditos y se leyeron ${control.cantidad_creditos}.`);

  return {
    ok: true, origen: "pdf", banco, cuenta, cuit_titular: cuitTitular,
    periodo_desde: desde || movimientos[0].fecha, periodo_hasta: hasta || movimientos[movimientos.length - 1].fecha,
    saldo_inicial: saldoInicial, saldo_final: saldo,
    movimientos: movimientos.map(({ pagina, codigo, ...m }) => m),
    control, observaciones: avisos.length ? avisos.join(" ") : null,
  };
}
