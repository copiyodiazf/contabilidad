// Pólizas de caución: las facturas de la aseguradora llegan en lote, una por
// póliza, y cada una va a la obra que garantiza (pedido de las contadoras,
// 03/12/2026). Lo mismo que costos-backend/utils/polizas.js, para la pantalla.

export const TIPOS_POLIZA = [
  { valor: "mantenimiento_oferta", texto: "Mantenimiento de oferta" },
  { valor: "ejecucion_contrato", texto: "Ejecución de contrato" },
  { valor: "anticipo_financiero", texto: "Anticipo financiero" },
  { valor: "garantia_anticipos", texto: "Garantía de anticipos" },
  { valor: "sustitucion_fondo_reparo", texto: "Sustitución de fondo de reparo" },
];
export const nombreTipoPoliza = (v) => TIPOS_POLIZA.find((t) => t.valor === v)?.texto || v || "";

// Un rubro de póliza de caución ("POLIZA DE CAUCION", "POLIZAS DE OBRAS EN
// CURSO"...): igual que en routes/seguros.js.
export function esRubroDeCaucion(r) {
  if (!r) return false;
  return r.subtipo === "caucion" || /CAUCI|P[OÓ]LIZA/i.test(String(r.nombre || ""));
}

// El número como lo guarda el servidor: sin "N°" ni ceros de adelante, así
// "000000971060" y "971060" son la misma póliza.
export function normalizarNumeroPoliza(v) {
  const t = String(v ?? "").trim();
  if (!t) return "";
  const limpio = t.replace(/^(p[oó]liza\s*)?(n[°º.]?\s*)?/i, "").replace(/\s+/g, "");
  return /^\d+$/.test(limpio) ? String(Number(limpio)) : limpio.toUpperCase();
}

// El endoso que sigue: 16 → 17. Si no es un número, nada.
export function endosoSiguiente(e) {
  const t = String(e ?? "").trim();
  return /^\d+$/.test(t) ? String(Number(t) + 1) : "";
}

const meses = (a, b) => {
  const [ya, ma, da] = a.split("-").map(Number);
  const [yb, mb, db] = b.split("-").map(Number);
  return da === db ? (yb - ya) * 12 + (mb - ma) : null;
};
const sumarMeses = (iso, n) => {
  const [y, m, d] = iso.split("-").map(Number);
  const f = new Date(Date.UTC(y, m - 1 + n, d));
  // 31/01 + 1 mes no existe: el último día del mes.
  if (f.getUTCDate() !== d) f.setUTCDate(0);
  return f.toISOString().slice(0, 10);
};
const sumarDias = (iso, n) => {
  const f = new Date(`${iso}T12:00:00Z`);
  f.setUTCDate(f.getUTCDate() + n);
  return f.toISOString().slice(0, 10);
};

// La vigencia que sigue a la última factura de una póliza: empieza donde
// terminó la anterior y dura lo mismo (Alba factura de a tres meses:
// 22/08 al 22/11, 22/11 al 22/02).
export function vigenciaSiguiente(desde, hasta) {
  if (!hasta) return { desde: "", hasta: "" };
  if (!desde) return { desde: hasta, hasta: "" };
  const m = meses(desde, hasta);
  if (m && m > 0) return { desde: hasta, hasta: sumarMeses(hasta, m) };
  const dias = Math.round((new Date(`${hasta}T12:00:00Z`) - new Date(`${desde}T12:00:00Z`)) / 86400000);
  return { desde: hasta, hasta: dias > 0 ? sumarDias(hasta, dias) : "" };
}

// Los campos de póliza de una factura nueva, vacíos.
export const polizaVacia = () => ({
  poliza_tipo: "", poliza_numero: "", poliza_endoso: "", poliza_desde: "", poliza_hasta: "", poliza_suma_asegurada: "",
});
