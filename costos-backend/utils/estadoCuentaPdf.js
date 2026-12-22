// El estado de cuenta con otra empresa, en PDF (pedido de la contadora de MDF,
// 02/12/2026): cómo se compone la deuda y cómo se fue pagando, para bajarlo y
// mandarlo.
//
// Sale de lo mismo que muestra la pantalla (GET /api/cuentas-relacionadas/:id,
// `detalleDeCuenta`) y hace las mismas cuentas:
//   - arriba, lo que nos prestó, lo que le devolvimos y lo que le seguimos
//     debiendo (y al revés), solo lo vencido; lo que es por cheques que todavía
//     no vencieron va aparte y no suma (un socio, 16/11/2026);
//   - mes a mes, como una cuenta corriente (utils/cuentaCorriente.js, la misma
//     cuenta que el "Mes a mes" de la pantalla);
//   - cada deuda o crédito con lo que se le devolvió y lo que queda;
//   - cada devolución o cobro, con a qué deuda se imputó.
// Pesos y dólares no se mezclan nunca, y los materiales van aparte: qué
// material y cuánto debe cada uno, sin sumar a la plata (un socio, 22/12/2026).

import PDFDocument from "pdfkit";
import { empresa, marca } from "../config/empresa.js";
import { fechaCorta, encabezadoPdf, piesPdf } from "./marcaPapeles.js";
import { cuentaCorrienteMensual } from "./cuentaCorriente.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const num = (n) => Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cant = (n) => Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: 3 });
const SIMBOLO = { ARS: "$", USD: "US$" };
const plata = (m, n) => `${SIMBOLO[m] || "$"} ${num(n)}`;
const MONEDAS = ["ARS", "USD"];
const MEDIO = { efectivo: "Efectivo", transferencia: "Transferencia", echeq: "Echeq", cheque: "Cheque físico",
  compensacion: "Compensación", otro: "Otro", materiales: "Devolución de material" };
const ESTADO = { pendiente: "Pendiente", parcial: "Pagada en parte", saldada: "Saldada" };
const nombreMes = (mes) => {
  const [a, m] = String(mes).split("-").map(Number);
  const t = new Date(Date.UTC(a, m - 1, 15)).toLocaleDateString("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};
// Positivo = le debemos; negativo = nos debe.
const textoSaldo = (v, debemos = "le debemos", nosDebe = "nos debe") => (Math.abs(v) < 0.005 ? "en cero" : v > 0 ? debemos : nosDebe);

/** Las mismas cuentas de arriba de la pantalla (resumenVencido), por moneda. */
export function resumenDeCuenta(detalle) {
  const out = {};
  for (const m of MONEDAS) {
    const s = detalle?.saldos?.por_moneda?.[m] || {};
    const av = detalle?.a_vencer?.por_moneda?.[m] || { debemos: 0, nos_deben: 0 };
    const debemos = r2((s.debemos || 0) - av.debemos), saldoDebemos = r2((s.saldo_debemos || 0) - av.debemos);
    const nosDeben = r2((s.nos_deben || 0) - av.nos_deben), saldoNosDeben = r2((s.saldo_nos_deben || 0) - av.nos_deben);
    const compensado = r2((detalle?.cancelaciones || [])
      .filter((c) => c.compensa_con_id && c.sentido === "pagamos" && (c.moneda || "ARS") === m)
      .reduce((t, c) => t + Number(c.importe || 0), 0));
    out[m] = {
      hay: (s.debemos || 0) > 0 || (s.nos_deben || 0) > 0,
      nos_presto: debemos, le_devolvimos: r2(s.pagado || 0), le_debemos: saldoDebemos,
      le_prestamos: nosDeben, nos_devolvio: r2(s.cobrado || 0), nos_debe: saldoNosDeben,
      compensado, a_vencer_debemos: r2(av.debemos || 0), a_vencer_nos_deben: r2(av.nos_deben || 0),
      neto: r2(saldoDebemos - saldoNosDeben), neto_a_vencer: r2((av.debemos || 0) - (av.nos_deben || 0)),
    };
  }
  return out;
}

// De dónde salió una deuda: el gasto, la obra y el comprobante.
function origenTexto(o) {
  const g = o.origen;
  if (!g) return "";
  return [g.proveedor, g.nro_comprobante ? `comp. ${g.nro_comprobante}` : null, g.obra, g.borrado ? "(gasto borrado)" : null].filter(Boolean).join(" · ");
}
function conceptoDe(o) {
  let t = o.concepto || "";
  if (o.interes_de_id) t = `Interés${o.interes_mes ? ` de ${nombreMes(o.interes_mes)}` : ""}: ${t}`;
  return t;
}
function estadoDe(o) {
  if (o.a_vencer && o.cheque) return `A vencer: cheque ${o.cheque.numero}, vence ${fechaCorta(o.cheque.fecha_vencimiento)}`;
  if (o.a_vencer) return "A vencer";
  return ESTADO[o.estado] || o.estado || "";
}
function comoDe(c) {
  if (c.compensa_con_id) return "Compensación (sin plata)";
  if (c.forma === "materiales") return "Devolución de material";
  const partes = [MEDIO[c.medio] || c.medio || ""];
  if (c.cheque) partes.push(`N° ${c.cheque.numero}${c.cheque.banco ? ` ${c.cheque.banco}` : ""}${c.cheque.fecha_vencimiento ? `, vence ${fechaCorta(c.cheque.fecha_vencimiento)}` : ""}`);
  else if (c.banco) partes.push(c.banco);
  if (c.referencia) partes.push(`ref. ${c.referencia}`);
  return partes.filter(Boolean).join(" · ");
}

/**
 * El PDF. `detalle` es lo que devuelve detalleDeCuenta(id) (lo mismo que ve la
 * pantalla). Devuelve un Buffer.
 */
export function pdfDeCuenta(detalle) {
  return new Promise((resolve, reject) => {
    const M = marca, X0 = 36, ANCHO = 523, LIMITE = 780;
    const nombre = detalle.cuenta?.nombre || "otra empresa";
    const titulo = `Cuenta con ${nombre}`;
    const doc = new PDFDocument({ size: "A4", margins: { top: 36, bottom: 40, left: X0, right: X0 }, bufferPages: true,
      info: { Title: `${titulo} — ${empresa.nombre}`, Author: empresa.sistema } });
    const partes = [];
    doc.on("data", (c) => partes.push(c));
    doc.on("end", () => resolve(Buffer.concat(partes)));
    doc.on("error", reject);

    const resumen = resumenDeCuenta(detalle);
    const monedas = MONEDAS.filter((m) => resumen[m].hay);
    const cc = cuentaCorrienteMensual(detalle);
    let y = encabezadoPdf(doc, { titulo, bajada: "Estado de cuenta: cómo se compone la deuda y cómo se fue pagando", x: X0, ancho: ANCHO });

    const paginaNueva = (seguir = "") => {
      doc.addPage();
      y = 36;
      if (seguir) {
        doc.font("Helvetica-Bold").fontSize(9).fillColor(M.acento).text(`${titulo} — ${seguir} (continúa)`, X0, y, { width: ANCHO });
        y += 16;
      }
    };
    const lugar = (alto, seguir) => { if (y + alto > LIMITE) paginaNueva(seguir); };
    const tituloSeccion = (t, bajada = "") => {
      lugar(48);
      y += 6;
      doc.font("Helvetica-Bold").fontSize(12).fillColor(M.acento).text(t, X0, y, { width: ANCHO });
      y += 16;
      if (bajada) {
        doc.font("Helvetica").fontSize(8).fillColor(M.textoSuave).text(bajada, X0, y, { width: ANCHO });
        y += doc.heightOfString(bajada, { width: ANCHO }) + 4;
      }
    };

    // Una tabla con renglones de alto variable (el concepto largo baja de renglón).
    // cols: [{ t, w, der }]; filas: [[celda...]], celda = texto o { t, b (negrita), c (color), s (texto chico abajo) }.
    const tabla = (cols, filas, { seguir = "", total = null } = {}) => {
      const xs = cols.reduce((a, c, i) => [...a, i ? a[i - 1] + cols[i - 1].w : X0], []);
      const cab = () => {
        doc.rect(X0, y, ANCHO, 17).fill(M.acento);
        doc.font("Helvetica-Bold").fontSize(7.6).fillColor("#FFFFFF");
        cols.forEach((c, i) => doc.text(c.t, xs[i] + 4, y + 5, { width: c.w - 8, align: c.der ? "right" : "left", lineBreak: false, ellipsis: true }));
        y += 17;
      };
      const celda = (v) => (v && typeof v === "object" ? v : { t: v });
      const altoDe = (fila) => Math.max(14, ...fila.map((v, i) => {
        const c = celda(v);
        doc.font(c.b ? "Helvetica-Bold" : "Helvetica").fontSize(8);
        let h = doc.heightOfString(String(c.t ?? ""), { width: cols[i].w - 8 });
        if (c.s) { doc.fontSize(6.8); h += doc.heightOfString(String(c.s), { width: cols[i].w - 8 }) + 1; }
        return h + 6;
      }));
      lugar(17 + 16, seguir);
      cab();
      filas.forEach((fila, k) => {
        const h = altoDe(fila);
        if (y + h > LIMITE) { paginaNueva(seguir); cab(); }
        if (k % 2 === 1) doc.rect(X0, y, ANCHO, h).fill(M.suave);
        fila.forEach((v, i) => {
          const c = celda(v);
          doc.font(c.b ? "Helvetica-Bold" : "Helvetica").fontSize(8).fillColor(c.c || M.texto)
            .text(String(c.t ?? ""), xs[i] + 4, y + 3.5, { width: cols[i].w - 8, align: cols[i].der ? "right" : "left" });
          if (c.s) {
            const hp = doc.heightOfString(String(c.t ?? ""), { width: cols[i].w - 8 });
            doc.font("Helvetica").fontSize(6.8).fillColor(M.textoSuave).text(String(c.s), xs[i] + 4, y + 4 + hp, { width: cols[i].w - 8, align: cols[i].der ? "right" : "left" });
          }
        });
        y += h;
        doc.moveTo(X0, y).lineTo(X0 + ANCHO, y).lineWidth(0.4).strokeColor(M.borde).stroke();
      });
      if (total) {
        lugar(18, seguir);
        doc.rect(X0, y, ANCHO, 17).fill(M.suave);
        total.forEach((v, i) => {
          if (v == null || v === "") return;
          doc.font("Helvetica-Bold").fontSize(8).fillColor(M.acento).text(String(v), xs[i] + 4, y + 5, { width: cols[i].w - 8, align: cols[i].der ? "right" : "left", lineBreak: false });
        });
        y += 17;
      }
      y += 8;
    };

    const materiales = detalle.materiales || [];
    if (!monedas.length && !materiales.length) {
      doc.font("Helvetica").fontSize(11).fillColor(M.textoSuave).text("Todavía no tiene deudas ni créditos cargados.", X0, y + 10, { width: ANCHO, align: "center" });
    }

    // ── 1. El saldo, de un vistazo ──────────────────────────────────────────
    for (const m of monedas) {
      const r = resumen[m];
      const en = m === "USD" ? " (en dólares)" : "";
      lugar(110);
      const w = (ANCHO - 16) / 3, hB = 92;
      const bloques = [
        { t: `Nos prestó${en}`, filas: [["Total que nos prestó", r.nos_presto], ["Le devolvimos", r.le_devolvimos]], fin: ["Le seguimos debiendo", r.le_debemos],
          extra: r.a_vencer_debemos ? `Además ${plata(m, r.a_vencer_debemos)} en cheques que todavía no vencieron (no suman)` : (r.compensado && m === "ARS" ? `De lo devuelto, ${plata(m, r.compensado)} compensado sin plata` : "") },
        { t: `Le prestamos${en}`, filas: [["Total que le prestamos", r.le_prestamos], ["Nos devolvió", r.nos_devolvio]], fin: ["Nos sigue debiendo", r.nos_debe],
          extra: r.a_vencer_nos_deben ? `Además ${plata(m, r.a_vencer_nos_deben)} en cheques que todavía no vencieron (no suman)` : (r.compensado && m === "ARS" ? `De lo cobrado, ${plata(m, r.compensado)} compensado sin plata` : "") },
        { t: `Saldo de la cuenta${en}`, neto: true },
      ];
      bloques.forEach((b, i) => {
        const x = X0 + i * (w + 8);
        doc.roundedRect(x, y, w, hB, 5).fillAndStroke(b.neto ? M.acento : M.suave, M.borde);
        if (b.neto) {
          doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#FFFFFF").text(b.t.toUpperCase(), x + 10, y + 9, { width: w - 20, characterSpacing: 0.5 });
          doc.font("Helvetica").fontSize(9).fillColor("#FFFFFF").text(`En total ${textoSaldo(r.neto)}`, x + 10, y + 26, { width: w - 20 });
          doc.font("Helvetica-Bold").fontSize(16).fillColor("#FFFFFF").text(plata(m, Math.abs(r.neto)), x + 10, y + 40, { width: w - 20 });
          doc.font("Helvetica").fontSize(6.8).fillColor("#FFFFFF").text(
            Math.abs(r.neto_a_vencer) > 0.005 ? `Con lo a vencer, ${textoSaldo(r.neto + r.neto_a_vencer, "le vamos a deber", "nos va a deber")} ${plata(m, Math.abs(r.neto + r.neto_a_vencer))}` : "Lo que le seguimos debiendo menos lo que nos sigue debiendo",
            x + 10, y + 64, { width: w - 20 });
          return;
        }
        doc.rect(x, y + 6, 2.5, hB - 12).fill(M.acento);
        doc.font("Helvetica-Bold").fontSize(7.5).fillColor(M.textoSuave).text(b.t.toUpperCase(), x + 10, y + 8, { width: w - 18, characterSpacing: 0.5 });
        b.filas.forEach(([et, v], k) => {
          doc.font("Helvetica").fontSize(8).fillColor(M.texto).text(et, x + 10, y + 22 + k * 12, { width: w - 18, lineBreak: false });
          doc.text(plata(m, v), x + 10, y + 22 + k * 12, { width: w - 18, align: "right", lineBreak: false });
        });
        // Lo que queda, en su renglón y más grande: es lo que se mira.
        doc.font("Helvetica-Bold").fontSize(7.5).fillColor(M.acento).text(b.fin[0], x + 10, y + 47, { width: w - 18, lineBreak: false });
        doc.font("Helvetica-Bold").fontSize(11).fillColor(M.acento).text(plata(m, b.fin[1]), x + 10, y + 56, { width: w - 18, align: "right", lineBreak: false });
        if (b.extra) doc.font("Helvetica").fontSize(6.4).fillColor(M.textoSuave).text(b.extra, x + 10, y + 72, { width: w - 18, height: 18, ellipsis: true });
      });
      y += hB + 12;
    }
    const dif = detalle?.saldos?.diferencias || {};
    const difs = MONEDAS.filter((m) => Math.abs(dif[m] || 0) > 0.005).map((m) => plata(m, dif[m]));
    if (difs.length) {
      doc.font("Helvetica").fontSize(8).fillColor(M.textoSuave).text(`Diferencias de cotización y de cambio acumuladas: ${difs.join("  ·  ")}`, X0, y, { width: ANCHO });
      y += 14;
    }

    // ── 2. Mes a mes ────────────────────────────────────────────────────────
    for (const m of monedas) {
      const filas = cc[m] || [];
      if (!filas.length) continue;
      tituloSeccion(`Mes a mes${m === "USD" ? " (en dólares)" : ""}`,
        "Cada devolución o cobro cuenta en el mes en que se hizo, aunque pague deudas de meses anteriores. Lo compensado baja los dos lados por lo mismo y no cambia el saldo. Lo que es por cheques que todavía no vencieron no suma.");
      const sal = (v) => ({ t: num(Math.abs(v)), s: textoSaldo(v) });
      tabla(
        [{ t: "Mes", w: 79 }, { t: "Al empezar", w: 74, der: true }, { t: "+ Nos prestó", w: 74, der: true }, { t: "- Le devolvimos", w: 74, der: true },
          { t: "- Le prestamos", w: 74, der: true }, { t: "+ Nos devolvió", w: 74, der: true }, { t: "Al terminar", w: 74, der: true }],
        filas.map((f) => [nombreMes(f.mes), sal(f.inicial), f.nos_presto ? num(f.nos_presto) : "-",
          { t: f.le_devolvimos ? num(f.le_devolvimos) : "-", s: f.compensado ? `compensado ${num(f.compensado)}` : "" },
          f.le_prestamos ? num(f.le_prestamos) : "-",
          { t: f.nos_devolvio ? num(f.nos_devolvio) : "-", s: f.compensado ? `compensado ${num(f.compensado)}` : "" },
          { ...sal(f.final), b: true }]),
        { seguir: "Mes a mes" },
      );
    }

    // ── 3. Cómo se compone la deuda ─────────────────────────────────────────
    const obligaciones = detalle.obligaciones || [];
    const cancelaciones = detalle.cancelaciones || [];
    // Lo que se le devolvió a cada deuda, con la fecha y cómo: "cómo se fue pagando" de esa deuda.
    const pagosDe = new Map();
    for (const c of cancelaciones) for (const i of c.imputaciones || []) {
      if (!pagosDe.has(i.obligacion_id)) pagosDe.set(i.obligacion_id, []);
      pagosDe.get(i.obligacion_id).push(`${fechaCorta(c.fecha)} ${comoDe(c)}: ${plata(c.moneda || "ARS", i.importe)}`);
    }
    for (const [sentido, nombreSec, devuelto] of [["debemos", "Lo que nos prestó", "Le devolvimos"], ["nos_deben", "Lo que le prestamos", "Nos devolvió"]]) {
      for (const m of monedas) {
        const lista = obligaciones.filter((o) => o.sentido === sentido && o.tipo !== "materiales" && (o.moneda || "ARS") === m);
        if (!lista.length) continue;
        const sec = `${nombreSec}${m === "USD" ? " (en dólares)" : ""}`;
        tituloSeccion(`Cómo se compone: ${sec.toLowerCase()}`,
          "Cada deuda con lo que se le devolvió, cuándo y cómo, y lo que queda. Lo que es por un cheque que todavía no venció no suma en el saldo de arriba.");
        // La suma de la columna, con lo a vencer (que arriba va aparte).
        const tot = lista.reduce((a, o) => ({ i: a.i + (o.importe || 0), c: a.c + (o.cancelado || 0), s: a.s + (o.saldo || 0) }), { i: 0, c: 0, s: 0 });
        tabla(
          [{ t: "Fecha", w: 52 }, { t: "Concepto", w: 196 }, { t: "Importe", w: 70, der: true }, { t: devuelto, w: 70, der: true }, { t: "Queda", w: 65, der: true }, { t: "Estado", w: 70 }],
          lista.map((o) => {
            // Una deuda pagada de a muchas veces no puede ocupar más que la hoja: las últimas se cuentan.
            const todos = pagosDe.get(o.id) || [];
            const pagos = todos.length > 12 ? [...todos.slice(0, 12), `y ${todos.length - 12} pagos más`] : todos;
            const detalleDeuda = [origenTexto(o), o.observaciones, pagos.length ? `Pagos: ${pagos.join(" | ")}` : ""].filter(Boolean).join("\n");
            const gris = o.estado === "saldada" ? M.textoSuave : undefined;
            return [fechaCorta(o.fecha), { t: conceptoDe(o), s: detalleDeuda, c: gris }, { t: num(o.importe), c: gris }, { t: num(o.cancelado), c: gris },
              { t: num(o.saldo), b: o.saldo > 0.005 && !o.a_vencer, c: gris }, { t: estadoDe(o), c: o.a_vencer ? "#B45309" : (gris || M.texto) }];
          }),
          { seguir: sec, total: ["", `Total (${lista.length})`, num(tot.i), num(tot.c), num(tot.s), ""] },
        );
      }
    }

    // ── Materiales, aparte de la plata ──────────────────────────────────────
    if (materiales.length) {
      tituloSeccion("Materiales prestados", "Van por cantidad y aparte: no suman al saldo en plata ni al flujo de caja.");
      const lado = (l) => ({ t: l.pendiente > 0 ? cant(l.pendiente) : "-", b: l.pendiente > 0, s: l.devuelto > 0 ? `prestado ${cant(l.prestado)}, devuelto ${cant(l.devuelto)}` : "" });
      tabla(
        [{ t: "Material", w: 243 }, { t: "Unidad", w: 80 }, { t: "Le debemos", w: 100, der: true }, { t: "Nos debe", w: 100, der: true }],
        materiales.map((x) => [x.material, x.unidad || "", lado(x.debemos), lado(x.nos_deben)]), { seguir: "Materiales prestados" });
      tabla(
        [{ t: "Fecha", w: 52 }, { t: "Quién prestó", w: 78 }, { t: "Material", w: 183 }, { t: "Cantidad", w: 70, der: true }, { t: "Devuelto", w: 70, der: true }, { t: "Falta", w: 70, der: true }],
        obligaciones.filter((o) => o.tipo === "materiales").map((o) => [fechaCorta(o.fecha), o.sentido === "debemos" ? "Nos prestó" : "Le prestamos",
          { t: `${o.material_descripcion || "material"}${o.material_unidad ? ` (${o.material_unidad})` : ""}`, s: [o.concepto !== o.material_descripcion ? o.concepto : "", o.observaciones].filter(Boolean).join(" · ") },
          cant(o.cantidad), cant(o.cantidad_devuelta), { t: cant(o.cantidad_pendiente), b: o.cantidad_pendiente > 0 }]),
        { seguir: "Materiales prestados" });
    }

    // ── 4. Cómo se fue pagando ──────────────────────────────────────────────
    if (cancelaciones.length) {
      tituloSeccion("Cómo se fue pagando", "Cada devolución o cobro, en orden de fecha, con a qué deuda se imputó.");
      const deuda = new Map(obligaciones.map((o) => [o.id, o]));
      tabla(
        [{ t: "Fecha", w: 52 }, { t: "Qué", w: 78 }, { t: "Cómo", w: 135 }, { t: "Importe", w: 78, der: true }, { t: "A qué deuda se imputó", w: 180 }],
        // Un cobro imputado a muchas deudas (el de Falube del 03/11 paga 33) se
        // parte en renglones de a 20 imputaciones: un renglón no puede ser más
        // alto que la hoja.
        cancelaciones.flatMap((c) => {
          const que = c.compensa_con_id ? "Compensación" : c.sentido === "pagamos" ? "Le devolvimos" : "Nos devolvió";
          const imps = (c.imputaciones || []).map((i) => {
            const o = deuda.get(i.obligacion_id);
            const de = `${o ? fechaCorta(o.fecha) + " " : ""}${i.material || i.concepto || "deuda"}`;
            if (i.cantidad) return `${de}: ${cant(i.cantidad)} ${i.unidad || ""}`.trim();
            return `${de}: ${plata(c.moneda || "ARS", i.importe)}`;
          });
          const tandas = [];
          for (let k = 0; k < Math.max(1, imps.length); k += 20) tandas.push(imps.slice(k, k + 20).join("\n") || "-");
          return tandas.map((t, k) => (k === 0
            ? [fechaCorta(c.fecha), que, { t: comoDe(c), s: c.observaciones || "" }, { t: c.forma === "materiales" ? "-" : plata(c.moneda || "ARS", c.importe), b: true }, t]
            : ["", { t: "(sigue)", c: M.textoSuave }, "", "", t]));
        }),
        { seguir: "Cómo se fue pagando" },
      );
    }

    piesPdf(doc, `${empresa.nombre} · ${titulo}`, { x: X0, ancho: ANCHO });
    doc.end();
  });
}

/** El nombre del archivo: "Cuenta con Falube al 02-12-2026.pdf". */
export function nombreDelPdf(detalle, hoy) {
  const limpio = String(detalle?.cuenta?.nombre || "otra empresa").replace(/[\\/:*?"<>|]+/g, " ").trim();
  return `Cuenta con ${limpio} al ${String(hoy).slice(0, 10).split("-").reverse().join("-")}.pdf`;
}
