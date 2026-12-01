// El Excel del resumen del banco clasificado: lo que armaba la contadora a mano
// (arriba el saldo del banco, después cada sección con sus renglones y su
// subtotal, al final lo pendiente). Sale de GET /extractos/:id/hoja, así que
// tiene lo mismo que la pantalla. Lleva el encabezado de la empresa
// (utils/excelMarca.js).

import { marca } from "../config/empresa.js";
import { argb, FILA_INICIO, nuevoLibro, hojaConMarca, cabeceraTabla, filaDato, filaTotal, descargarLibro } from "./excelMarca.js";

const DINERO = '"$" #,##0.00;[Red]-"$" #,##0.00';
const fecha = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
// Lo que entró va en azul y lo que salió en el color de la empresa: se distinguen
// también por el texto "(entró)" / "(salió)" de cada sección.
const AZUL_ENTRA = "#2A78D6";

export async function descargarHojaExtracto(hoja) {
  const libro = await nuevoLibro();
  const e = hoja.extracto || {};
  const s = hoja.saldo || {};
  const periodo = `${fecha(e.periodo_desde)} al ${fecha(e.periodo_hasta)}`;
  const h = hojaConMarca(libro, "Extracto clasificado", {
    titulo: "Extracto bancario clasificado",
    bajada: `${e.banco || "Resumen bancario"}${e.cuenta ? ` · cuenta ${e.cuenta}` : ""} · ${periodo}`,
    // La fecha puede ser un rango ("01/09/2026 a 30/09/2026", el lote del banco).
    columnas: [23, 50, 48, 24, 18, 10],
    apaisada: true,
  });
  const N = 6;

  // ── La cuenta del saldo ──
  let f = FILA_INICIO;
  const cuenta = [
    ["Saldo al inicio", s.saldo_inicial],
    ["Créditos (entró)", s.creditos],
    ["Débitos (salió)", s.debitos],
    ["Saldo al cierre según el banco", s.saldo_final],
    ["Saldo al cierre calculado", s.saldo_calculado],
  ];
  for (const [t, v] of cuenta) {
    const fila = h.getRow(f++);
    fila.getCell(2).value = t;
    fila.getCell(5).value = v === null || v === undefined ? null : Number(v);
    fila.getCell(5).numFmt = DINERO;
    for (const c of [2, 3, 4, 5]) fila.getCell(c).border = { bottom: { style: "thin", color: { argb: argb(marca.borde) } } };
    if (/según el banco/.test(t)) for (const c of [2, 5]) fila.getCell(c).font = { bold: true, color: { argb: argb(marca.acento) } };
  }
  f++;

  // ── Cada sección con sus renglones y su subtotal ──
  for (const sec of hoja.secciones || []) {
    const entra = sec.sentido === "credito";
    const color = argb(entra ? AZUL_ENTRA : marca.acento);
    const t = h.getRow(f++);
    t.getCell(1).value = `${sec.nombre.toUpperCase()}${entra ? "  (entró)" : "  (salió)"}`;
    for (let k = 1; k <= N; k++) {
      t.getCell(k).fill = { type: "pattern", pattern: "solid", fgColor: { argb: color } };
      t.getCell(k).font = { bold: true, color: { argb: "FFFFFFFF" } };
    }
    t.height = 20;
    const cab = cabeceraTabla(h.getRow(f++), ["Fecha", "Lo que dice el banco", "Lo que es en el sistema", "Obra", "Importe", "Movim."], { derecha: [4, 5] });
    // La cabecera de cada sección va en suave, para que no compita con el título de la sección.
    cab.eachCell((c) => {
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(marca.suave) } };
      c.font = { bold: true, size: 10, color: { argb: argb(marca.texto) } };
    });
    sec.renglones.forEach((r, k) => {
      const fila = h.getRow(f++);
      fila.getCell(1).value = r.hasta && r.hasta !== r.fecha ? `${fecha(r.fecha)} a ${fecha(r.hasta)}` : fecha(r.fecha);
      fila.getCell(2).value = r.descripcion || "";
      fila.getCell(3).value = r.detalle || "";
      fila.getCell(4).value = r.obra || "";
      fila.getCell(5).value = Number(r.importe);
      fila.getCell(5).numFmt = DINERO;
      fila.getCell(6).value = r.movimientos > 1 ? r.movimientos : null;
      filaDato(fila, N, { suave: k % 2 === 1 });
      for (const c of [2, 3]) fila.getCell(c).alignment = { vertical: "middle", wrapText: true };
    });
    const sub = h.getRow(f);
    sub.getCell(4).value = "Subtotal";
    sub.getCell(4).alignment = { horizontal: "right" };
    sub.getCell(5).value = Number(sec.total);
    sub.getCell(5).numFmt = DINERO;
    filaTotal(sub, N);
    f += 2;
  }

  await descargarLibro(libro, `Extracto ${e.banco || "banco"} ${String(e.periodo_hasta || "").slice(0, 7)} - clasificado.xlsx`);
}
