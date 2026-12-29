// El número de cada gasto, igual en todas las pantallas (pedido de la contadora
// de MDF, 28/12/2026: quería nombrar cada gasto por su número y no se veía).
//
// Es el mismo que muestra el Registro de cambios. Los gastos de obra y los de
// casa central se numeran por separado: hay un 513 de obra y otro de oficina.
// En los listados va solo el número, porque la columna Destino ya dice de cuál
// es. Suelto (flujo de caja, PDF, Excel) va con la aclaración. Antes decía
// "Obra 513" y se leía como la obra número 513 (un socio, 29/12/2026).
export const numeroGasto = (origen, id) => `Gasto ${id} (${origen === "obra" ? "obra" : "oficina"})`;

// Cómo se nombra un pago del flujo de caja (pantalla, PDF y Excel): lo que dice
// el gasto, su concepto, las facturas que lo forman (cuando tienen rubro propio)
// y el número de gasto con que se busca.
export function detalleDePago(p) {
  return [
    p.detalle && p.detalle !== p.proveedor ? p.detalle : null,
    p.concepto || null,
    p.facturas?.length ? `Fact. ${p.facturas.join(", ")}` : null,
    p.gasto ? numeroGasto(p.gasto.origen, p.gasto.id) : null,
  ].filter(Boolean).join(" · ");
}

// Lo que se escribe en el buscador: "513", "#513", "N° 513" o "Gasto 513
// (obra)", como lo muestra el flujo; también "Obra 513" u "Oficina 513". Con la
// palabra se busca solo de ese lado. Vacío → null; algo que no es un número →
// id 0, que no encuentra nada (en vez de traer todo).
export function leerNumeroGasto(texto) {
  const t = String(texto ?? "").trim();
  if (!t) return null;
  const m = t.match(/^(?:gasto\s*)?(obra|oficina)?\s*(?:#|n[°ºo]?\.?)?\s*(\d{1,9})\s*(?:\(?\s*(obra|oficina)\s*\)?)?$/i);
  if (!m) return { id: 0, origen: null };
  const lado = m[1] || m[3];
  return { id: Number(m[2]), origen: lado ? lado.toLowerCase().replace("oficina", "admin") : null };
}
