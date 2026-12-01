// Lee un importe escrito a mano por una persona, en formato argentino o no.
//
// Antes cada pantalla tenía su propio lector y borraba todos los puntos: el
// importe que llega del servidor ("50000.00") propuesto tal cual en un cuadro
// se leía 5.000.000, y "150.000" sin coma se leía como 150. Las dos cosas
// pasaron en Registrar pago y en Cheques (auditoría del 19/11/2026).
//
//   "1.234.567,89" → 1234567.89     "150.000" → 150000
//   "50000.00"     → 50000          "50000,5" → 50000.5
//   "$ 1.000"      → 1000           "abc", "1,2,3", "" → NaN
export function leerImporte(texto) {
  const t = String(texto ?? "").replace(/\$/g, "").replace(/\s/g, "");
  if (!t) return NaN;
  if (t.includes(",")) {
    // La coma es el decimal: los puntos son miles y van de a tres.
    if (!/^-?\d{1,3}(\.\d{3})*(,\d+)?$|^-?\d+(,\d+)?$/.test(t)) return NaN;
    return Number(t.replace(/\./g, "").replace(",", "."));
  }
  // Sin coma: "150.000" o "1.500.000" son miles; "50000.00" o "1500.5", decimal.
  if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, ""));
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return NaN;
}

// El importe como lo escribiría una persona, para proponerlo en un cuadro y
// que leerImporte lo vuelva a leer igual.
export function importeParaEditar(n) {
  return Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
