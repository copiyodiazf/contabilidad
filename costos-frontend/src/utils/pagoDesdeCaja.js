// Una parte del pago que sale de la caja de un socio (22/12/2026). En la lista
// de medios la caja es una opción más; por dentro es efectivo con su `caja_id`.
// Lo usan los dos formularios de gastos (obra y oficina).

/** Lo que muestra el desplegable de una parte: el medio, o la caja. */
export const medioDeParte = (p) => (p.caja_id ? `caja:${p.caja_id}` : p.medio);

/** Lo que se eligió en el desplegable, puesto en la parte. */
export function ponerMedio(p, valor) {
  const v = String(valor || "");
  const caja = v.startsWith("caja:") ? Number(v.slice(5)) : null;
  p.caja_id = caja;
  p.medio = caja ? "efectivo" : v;
}

/** Las cajas para elegir: las abiertas y las que el gasto ya usa. */
export function cajasDePartes(cajas, partes) {
  const usadas = new Set((partes || []).map((p) => Number(p.caja_id)).filter(Boolean));
  return (cajas || []).filter((c) => c.activa || usadas.has(c.id));
}

/** "Caja de un socio (tiene $ 14.762.239,43)": con el saldo se distinguen dos del mismo nombre. */
export const textoCaja = (c) =>
  `${c.nombre} (tiene $${Number(c.saldo || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`;
