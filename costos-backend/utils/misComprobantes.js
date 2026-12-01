// Leer el archivo de "Mis Comprobantes" de ARCA.
//
// ── Por qué por encabezados y no por posición ────────────────────────────
//
// ARCA cambia el export cada tanto: agrega una columna, le cambia el nombre,
// reordena. Un lector atado a "la columna 3 es el importe" se rompe con el
// primer cambio y encima falla en silencio: sigue leyendo, pero el número
// equivocado.
//
// Este busca las columnas por el NOMBRE del encabezado, con varios alias por
// campo. Si no encuentra las mínimas, dice que no pudo en vez de inventar.
//
// Es el mismo enfoque que usa el lector de extractos bancarios, que ya
// sobrevivió a tres formatos de banco distintos.
//
// ── Los importes en formato argentino ────────────────────────────────────
//
// La planilla se lee DOS veces, por la misma razón que el extracto: con
// raw:true la librería lee "350.000,00" como el número 350, porque toma el
// punto como separador decimal. Las fechas se toman del crudo (vienen como
// Date, sin ambigüedad) y la plata del texto, que aNumero() sabe interpretar.
//
// Este error ya nos pasó una vez con el extracto del banco. No se repite.

import XLSX from "xlsx";
import { aNumero, aFechaISO } from "./extractoBancario.js";

// Los alias de cada campo. Se comparan normalizados: sin acentos, en
// mayúsculas y sin signos, así que "Nº" y "Nro." caen en lo mismo.
const ENCABEZADOS = {
  fecha: ["FECHA", "FECHA DE EMISION", "FECHA EMISION", "FECHA COMPROBANTE", "FECHA DEL COMPROBANTE"],
  tipo: ["TIPO", "TIPO DE COMPROBANTE", "TIPO COMPROBANTE", "COMPROBANTE"],
  punto_venta: ["PUNTO DE VENTA", "PUNTO VENTA", "PTO VENTA", "PTOVTA", "PTO DE VTA"],
  numero: [
    "NUMERO", "NUMERO DESDE", "NRO", "NRO COMPROBANTE", "NUMERO DE COMPROBANTE",
    "NUMERO COMPROBANTE", "N COMPROBANTE", "COMPROBANTE NRO",
  ],
  cuit: [
    "NRO DOC EMISOR", "NRO DOC RECEPTOR", "CUIT", "CUIT EMISOR", "CUIT RECEPTOR",
    "NUMERO DE DOCUMENTO", "NRO DOCUMENTO", "DOCUMENTO EMISOR", "DOCUMENTO RECEPTOR",
    "NRO DOC VENDEDOR", "NRO DOC COMPRADOR",
  ],
  razon_social: [
    "DENOMINACION EMISOR", "DENOMINACION RECEPTOR", "RAZON SOCIAL", "DENOMINACION",
    "EMISOR", "RECEPTOR", "DENOMINACION VENDEDOR", "DENOMINACION COMPRADOR",
    "NOMBRE", "PROVEEDOR", "CLIENTE",
  ],
  importe_total: [
    "IMP TOTAL", "IMPORTE TOTAL", "TOTAL", "IMP TOTAL ARS", "IMPORTE",
  ],
  neto_gravado: [
    "IMP NETO GRAVADO", "NETO GRAVADO", "IMPORTE NETO GRAVADO", "NETO", "IMP NETO",
  ],
  iva: ["IVA", "IMP IVA", "IMPORTE IVA", "TOTAL IVA"],
  exento: [
    "IMP OP EXENTAS", "IMP NETO NO GRAVADO", "NO GRAVADO", "EXENTO", "OPERACIONES EXENTAS",
  ],
  otros_tributos: [
    "OTROS TRIBUTOS", "IMP OTROS TRIBUTOS", "IMPUESTOS INTERNOS", "PERCEPCIONES",
  ],
  cae: ["CAE", "CAI", "CAE CAI", "CODIGO DE AUTORIZACION", "COD AUTORIZACION"],
  moneda: ["MONEDA", "MON", "TIPO DE MONEDA"],
};

// Mínimo para que el archivo sirva: sin fecha no se puede ubicar en el tiempo,
// y sin importe no hay nada que cruzar.
const OBLIGATORIOS = ["fecha", "importe_total"];

export function limpiarEncabezado(v) {
  return String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Busca en las primeras filas cuál es la del encabezado y qué columna es qué.
 *
 * ARCA suele poner un par de filas de título antes de la tabla, así que se
 * miran las primeras 15.
 */
export function detectarColumnas(filas) {
  for (let i = 0; i < Math.min(filas.length, 15); i++) {
    const fila = (filas[i] || []).map(limpiarEncabezado);
    const mapa = {};

    for (const [campo, alias] of Object.entries(ENCABEZADOS)) {
      // Primero la coincidencia exacta, que es la confiable.
      let idx = fila.findIndex((celda) => celda && alias.includes(celda));
      // Después, que el encabezado EMPIECE con el alias: cubre los
      // "Imp. Total ARS" y los "Fecha de Emisión (dd/mm/aaaa)" sin que un
      // alias corto se coma una columna que no es.
      if (idx < 0) {
        idx = fila.findIndex(
          (celda) => celda && alias.some((a) => a.length > 3 && celda.startsWith(a))
        );
      }
      if (idx >= 0 && !Object.values(mapa).includes(idx)) mapa[campo] = idx;
    }

    if (OBLIGATORIOS.every((c) => mapa[c] !== undefined)) {
      return { fila: i, mapa, encabezados: fila };
    }
  }
  return null;
}

/**
 * Lee la planilla y devuelve los comprobantes.
 *
 * @returns {Object} { ok, comprobantes, columnas, descartadas, razon }
 */
export function leerMisComprobantes(buffer, { lado = "recibido" } = {}) {
  let wb;
  try {
    // CSV = texto: sin raw, la librería lee "04/09/2026" con el mes primero.
    // Mismo arreglo y mismo motivo que en leerPlanilla() de extractoBancario.js.
    const b = buffer || [];
    const esBinario = (b[0] === 0x50 && b[1] === 0x4b) || (b[0] === 0xd0 && b[1] === 0xcf);
    wb = XLSX.read(buffer, { type: "buffer", cellDates: true, raw: !esBinario });
  } catch (e) {
    return { ok: false, razon: `No se pudo abrir el archivo: ${e.message}` };
  }

  const hoja = wb.Sheets[wb.SheetNames[0]];
  if (!hoja) return { ok: false, razon: "El archivo no tiene ninguna hoja." };

  // Dos lecturas: fechas del crudo, plata del texto. Ver el comentario de
  // arriba — con una sola, "350.000,00" se lee como 350.
  const crudo = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: "", raw: true });
  const texto = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: "", raw: false });

  const cab = detectarColumnas(texto);
  if (!cab) {
    return {
      ok: false,
      razon:
        "No se reconocieron las columnas del archivo. Se esperaba al menos una columna de fecha " +
        "y una de importe total. Si el export de ARCA cambió, hay que agregar el nombre nuevo " +
        "a los alias de utils/misComprobantes.js.",
      encabezados_vistos: (texto[0] || []).map(limpiarEncabezado).filter(Boolean).slice(0, 20),
    };
  }

  const { fila: filaCab, mapa } = cab;
  const comprobantes = [];
  const descartadas = [];

  for (let i = filaCab + 1; i < texto.length; i++) {
    const fT = texto[i] || [];
    const fC = crudo[i] || [];
    if (fT.every((c) => c === "" || c === null || c === undefined)) continue;

    // Fecha: primero el crudo (Date o serial de Excel), y si no, el texto.
    const fecha = aFechaISO(fC[mapa.fecha]) || aFechaISO(fT[mapa.fecha]);
    // Sin fecha es una fila de totales, un subtítulo o un pie de página.
    if (!fecha) { descartadas.push(i + 1); continue; }

    const plata = (campo) => {
      const col = mapa[campo];
      if (col === undefined) return null;
      const v = aNumero(fT[col]);
      return v === null || v === undefined ? aNumero(fC[col]) : v;
    };
    const txt = (campo) => {
      const col = mapa[campo];
      if (col === undefined) return null;
      const v = String(fT[col] ?? fC[col] ?? "").trim();
      return v === "" ? null : v;
    };

    const total = plata("importe_total");
    // Un comprobante sin importe no se puede cruzar contra nada.
    if (total === null || total === undefined) { descartadas.push(i + 1); continue; }

    comprobantes.push({
      lado,
      fecha,
      tipo_comprobante: txt("tipo"),
      punto_venta: soloDigitos(txt("punto_venta")),
      numero: soloDigitos(txt("numero")),
      cuit_contraparte: soloDigitos(txt("cuit")),
      razon_social: txt("razon_social"),
      // ARCA informa las notas de crédito con importe positivo y el tipo dice
      // que son NC. Se guarda tal cual viene y el signo lo interpreta el que
      // cruza: cambiarlo acá escondería de dónde salió el número.
      importe_total: total,
      neto_gravado: plata("neto_gravado"),
      iva: plata("iva"),
      exento: plata("exento"),
      otros_tributos: plata("otros_tributos"),
      cae: txt("cae"),
      moneda: txt("moneda"),
      fila: i + 1,
    });
  }

  return {
    ok: true,
    comprobantes,
    columnas: mapa,
    encabezados: cab.encabezados.filter(Boolean),
    fila_encabezado: filaCab + 1,
    descartadas,
    // Que se vea qué NO se encontró: si falta el CUIT, el cruce va a ser por
    // nombre y conviene saberlo antes de mirar los resultados.
    faltantes: Object.keys(ENCABEZADOS).filter((c) => mapa[c] === undefined),
  };
}

function soloDigitos(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\D/g, "");
  return s === "" ? null : s;
}

/** ¿Es una nota de crédito? Resta en vez de sumar. */
export function esNotaDeCredito(tipo) {
  return /CREDITO/i.test(String(tipo || "").normalize("NFD").replace(/[̀-ͯ]/g, ""));
}

export const _interno = { ENCABEZADOS, OBLIGATORIOS, soloDigitos };
