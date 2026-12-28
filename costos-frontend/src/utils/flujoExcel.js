// El flujo de caja en Excel (pedido de un socio, 09/10/2026): lo mismo que la
// pantalla y el PDF —los mismos conceptos, la devolución del fondo de reparo
// aparte, los mismos recuadros de gastos— pero en planillas que la contadora
// puede filtrar, ordenar y sumar. La hoja "Pagos" es una tabla con cada pago
// que salió, con filtros: es lo que más se usa para controlar contra el banco.
//
// Cada hoja lleva el encabezado de la empresa (utils/excelMarca.js).

import { marca } from "../config/empresa.js";
import { detalleDePago } from "./numeroGasto.js";
import { argb, DINERO, FILA_INICIO, nuevoLibro, hojaConMarca, cabeceraTabla, seccion, filaDato, filaTotal, descargarLibro } from "./excelMarca.js";

// "2026-09-02" → fecha de Excel (a medianoche UTC: sin correrse un día por la zona).
const fechaExcel = (f) => {
  const m = String(f || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
};
const n2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const importe = (celda, v) => { celda.value = n2(v); celda.numFmt = DINERO; celda.alignment = { horizontal: "right" }; };

/**
 * Arma y descarga el Excel.
 * @param {object} d  { informe, conceptos, tarjetas, pagos, categorias, periodo, empresa }
 */
export async function descargarFlujoExcel(d) {
  const libro = await nuevoLibro();
  const i = d.informe;
  const bajada = `${d.periodo} · criterio caja: lo que efectivamente entró y salió`;
  const diferencia = i.diferencia ?? n2(Number(i.ingresos?.total || 0) - Number(i.salidas || 0));

  // ── Resumen ──────────────────────────────────────────────────────────
  const r = hojaConMarca(libro, "Resumen", { titulo: "Flujo de caja", bajada, columnas: [52, 20, 34] });
  let f = seccion(r, FILA_INICIO, "La cuenta del período", 3);
  const cuentas = [
    ["Ingresos (lo que entró)", i.ingresos?.total],
    ["Egresos (lo que salió)", -Number(i.salidas || 0)],
    ["Diferencia", diferencia],
    [null, null],
    ["Saldo al inicio", i.saldo_inicial],
    ["Diferencia del período", diferencia],
    ["Saldo al cierre", i.saldo_final],
    // De ese saldo, lo que tiene cada socio en su caja (Dinero → Cajas de socios).
    ...((i.cajas || []).length ? [
      ...i.cajas.map((c) => [`   en la ${c.nombre}`, c.al_cierre]),
      ["   en los bancos y la caja de la empresa", Number(i.saldo_final || 0) - i.cajas.reduce((s, c) => s + Number(c.al_cierre || 0), 0)],
    ] : []),
  ];
  for (const [t, v] of cuentas) {
    if (t) {
      const fila = r.getRow(f);
      fila.getCell(1).value = t;
      importe(fila.getCell(2), v);
      filaDato(fila, 2, { negrita: /^(Diferencia|Saldo al cierre)$/.test(t), suave: t === "Saldo al cierre" });
    }
    f++;
  }
  f++;
  f = seccion(r, f, "Ingresos por concepto", 3);
  cabeceraTabla(r.getRow(f++), ["Concepto", "Importe", "¿Es resultado?"], { derecha: [1] });
  d.conceptos.forEach((c, k) => {
    const fila = r.getRow(f++);
    fila.getCell(1).value = c.texto;
    importe(fila.getCell(2), c.total);
    fila.getCell(3).value = c.clase !== "mov" ? "Sí"
      : c.clave === "rescates" ? "No: ya era de la empresa"
        : c.clave === "rendiciones" ? "No: era plata de la empresa" : "No: se devuelve";
    fila.getCell(3).alignment = { indent: 1 };
    filaDato(fila, 3, { suave: k % 2 === 1 });
  });
  const ti = r.getRow(f);
  ti.getCell(1).value = "Total de ingresos"; importe(ti.getCell(2), i.ingresos?.total);
  filaTotal(ti, 3); f += 2;

  f = seccion(r, f, "Egresos según qué son", 3);
  cabeceraTabla(r.getRow(f++), ["Tipo", "Importe", "Qué incluye"], { derecha: [1] });
  d.tarjetas.filter((x) => x.clave !== "total").forEach((t, k) => {
    const fila = r.getRow(f++);
    fila.getCell(1).value = t.nombre; importe(fila.getCell(2), t.total); fila.getCell(3).value = t.pie;
    fila.getCell(3).alignment = { indent: 1 };
    filaDato(fila, 3, { suave: k % 2 === 1 });
  });
  const te = r.getRow(f);
  te.getCell(1).value = "Total de egresos"; importe(te.getCell(2), i.salidas);
  filaTotal(te, 3); f += 2;

  f = seccion(r, f, "Egresos por categoría", 3);
  cabeceraTabla(r.getRow(f++), ["Categoría", "Importe"], { derecha: [1] });
  d.categorias.forEach((c, k) => {
    const total = c.total ?? (c.rubros || []).reduce((s, x) => s + Number(x.total || 0), 0);
    const fila = r.getRow(f++);
    fila.getCell(1).value = c.nombre; importe(fila.getCell(2), total);
    filaDato(fila, 2, { suave: k % 2 === 1 });
  });
  f++;
  if ((i.gasto_por_obra || []).length) {
    f = seccion(r, f, "Costo de cada obra (lo que salió)", 3);
    cabeceraTabla(r.getRow(f++), ["Obra", "Importe"], { derecha: [1] });
    i.gasto_por_obra.forEach((o, k) => {
      const fila = r.getRow(f++);
      fila.getCell(1).value = o.obra; importe(fila.getCell(2), o.total);
      filaDato(fila, 2, { suave: k % 2 === 1 });
    });
    f++;
  }
  if ((i.advertencias || []).length) {
    f = seccion(r, f, "Para tener en cuenta", 3);
    for (const a of i.advertencias) {
      r.getCell(f, 1).value = "• " + a;
      r.mergeCells(f, 1, f, 3);
      r.getCell(f, 1).alignment = { wrapText: true, vertical: "top" };
      r.getCell(f, 1).font = { color: { argb: argb(marca.texto) } };
      r.getRow(f).height = Math.max(15, Math.ceil(a.length / 95) * 15);
      f++;
    }
  }

  // ── Mes a mes (cuando se pidió más de un mes) ────────────────────────
  if ((i.meses || []).length > 1) {
    const m = hojaConMarca(libro, "Mes a mes", { titulo: "Flujo de caja mes a mes", bajada, columnas: [14, 20, 20, 20, 20, 20], filaFija: FILA_INICIO });
    cabeceraTabla(m.getRow(FILA_INICIO), ["Mes", "Saldo al inicio", "Ingresos", "Egresos", "Diferencia", "Saldo al cierre"], { derecha: [1, 2, 3, 4, 5] });
    i.meses.forEach((x, k) => {
      const fila = m.getRow(FILA_INICIO + 1 + k);
      fila.values = [x.periodo, n2(x.saldo_inicial), n2(x.ingresos), n2(x.salidas), n2(x.diferencia), n2(x.saldo_final)];
      for (let c = 2; c <= 6; c++) fila.getCell(c).numFmt = DINERO;
      filaDato(fila, 6, { suave: k % 2 === 1 });
    });
  }

  // ── Ingresos: cada concepto con lo que lo forma ──────────────────────
  const ing = hojaConMarca(libro, "Ingresos", { titulo: "Ingresos del flujo de caja", bajada, columnas: [70, 20, 20], filaFija: FILA_INICIO });
  cabeceraTabla(ing.getRow(FILA_INICIO), ["Concepto y detalle", "Importe", "Subtotal"], { derecha: [1, 2] });
  f = FILA_INICIO + 1;
  for (const c of d.conceptos) {
    const fila = ing.getRow(f++);
    fila.getCell(1).value = c.texto + (c.nota ? ` (${c.nota})` : "");
    importe(fila.getCell(3), c.total);
    filaDato(fila, 3, { suave: true });
    fila.eachCell((x) => { x.font = { bold: true, color: { argb: argb(marca.acento) } }; });
    for (const it of c.items || []) {
      const fi = ing.getRow(f++);
      fi.getCell(1).value = it.texto; fi.getCell(1).alignment = { indent: 1 };
      importe(fi.getCell(2), it.importe);
      filaDato(fi, 3);
      for (const p of it.partes || []) {
        const fp = ing.getRow(f++);
        fp.getCell(1).value = p.texto; fp.getCell(1).alignment = { indent: 3 };
        importe(fp.getCell(2), p.importe);
        fp.font = { color: { argb: argb(marca.textoSuave) }, size: 10 };
      }
    }
  }
  const tot = ing.getRow(f + 1);
  tot.getCell(1).value = "Total de ingresos"; importe(tot.getCell(3), i.ingresos?.total);
  filaTotal(tot, 3);

  // ── Egresos por rubro ────────────────────────────────────────────────
  const eg = hojaConMarca(libro, "Egresos por rubro", { titulo: "Egresos por categoría y rubro", bajada, columnas: [36, 44, 28, 20], filaFija: FILA_INICIO });
  cabeceraTabla(eg.getRow(FILA_INICIO), ["Categoría", "Rubro", "Qué es", "Importe"], { derecha: [3] });
  f = FILA_INICIO + 1;
  let k = 0;
  for (const c of d.categorias) {
    for (const rb of c.rubros || []) {
      const fila = eg.getRow(f++);
      fila.values = [c.nombre, rb.rubro, d.nombreNaturaleza?.[rb.naturaleza] || rb.naturaleza || "", n2(rb.total)];
      fila.getCell(4).numFmt = DINERO;
      filaDato(fila, 4, { suave: k++ % 2 === 1 });
    }
  }
  const teg = eg.getRow(f + 1);
  teg.getCell(1).value = "Total de egresos"; importe(teg.getCell(4), i.salidas);
  filaTotal(teg, 4);

  // ── Pagos: cada pago que salió, con filtros ──────────────────────────
  // Antes era una "tabla" de Excel con uno de sus estilos fijos (azules): con
  // filtros y el total sumado, pero sin los colores de la empresa.
  const pg = hojaConMarca(libro, "Pagos", { titulo: "Cada pago que salió", bajada, columnas: [12, 30, 34, 24, 32, 46, 30, 18], apaisada: true, filaFija: FILA_INICIO });
  const pagos = [...d.pagos].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  cabeceraTabla(pg.getRow(FILA_INICIO), ["Fecha", "Categoría", "Rubro", "Qué es", "Proveedor", "Detalle", "Obra", "Importe"], { derecha: [7] });
  if (pagos.length) {
    pagos.forEach((p, j) => {
      const fila = pg.getRow(FILA_INICIO + 1 + j);
      fila.values = [
        fechaExcel(p.fecha), p.categoriaNombre || "", p.rubro || "", d.nombreNaturaleza?.[p.naturaleza] || p.naturaleza || "",
        p.proveedor || "", detalleDePago(p), p.obra || "Oficina y estructura", n2(p.importe),
      ];
      fila.getCell(1).numFmt = "dd/mm/yyyy";
      fila.getCell(8).numFmt = DINERO;
      filaDato(fila, 8, { suave: j % 2 === 1 });
    });
    const ultima = FILA_INICIO + pagos.length;
    pg.autoFilter = { from: { row: FILA_INICIO, column: 1 }, to: { row: ultima, column: 8 } };
    const tp = pg.getRow(ultima + 1);
    tp.getCell(7).value = `Total (${pagos.length} ${pagos.length === 1 ? "pago" : "pagos"})`;
    tp.getCell(7).alignment = { horizontal: "right" };
    tp.getCell(8).value = { formula: `SUBTOTAL(9,H${FILA_INICIO + 1}:H${ultima})`, result: n2(pagos.reduce((s, p) => s + Number(p.importe || 0), 0)) };
    tp.getCell(8).numFmt = DINERO;
    filaTotal(tp, 8);
  } else {
    pg.getCell(FILA_INICIO + 1, 1).value = "No salió plata en el período.";
  }

  await descargarLibro(libro, `Flujo de caja - ${d.periodo}.xlsx`);
}
