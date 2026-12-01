// Los colores de los gráficos, por QUÉ es cada cosa y no por el lugar que
// ocupa: si la torta ordenaba de mayor a menor y pintaba por posición, la mano
// de obra salía azul un mes y naranja el otro. Así cada categoría tiene siempre
// su color, en la torta, en las barras y en el informe anual.
//
// Son los seis primeros de la paleta de referencia de visualización, validados
// contra el fondo de las tarjetas (#F5F7FF): pasan las pruebas de daltonismo.
// Naranja, aqua, amarillo y rosa tienen poco contraste con el fondo, así que
// van siempre con su nombre y su importe al lado (la leyenda), nunca solos.

export const COLOR_CATEGORIA = {
  mano_obra: "#2a78d6",
  materiales: "#eb6834",
  gastos_generales: "#1baf7a",
  administrativos_financieros: "#eda100",
  equipos: "#e87ba4",
  inversiones: "#008300",
};

// Lo que entra: lo que es resultado en color, lo que no (se devuelve o ya era
// de la empresa) en gris.
export const COLOR_ENTRADA = {
  certificados: "#2a78d6",
  // Validado con el de certificados y el de anticipos al lado (dataviz): CVD y normal pasan.
  fondo_reparo: "#c2569b",
  anticipos: "#1baf7a",
  otros: "#eda100",
  rescates: "#c3c7d6",
  // La plata de un cheque que tenía un socio: tampoco es resultado, gris como los otros dos.
  rendiciones: "#a9b3a0",
  prestamos: "#8a8fa8",
};

// Lo que sale sin ser costo, dentro de cada categoría de gastos.
export const COLOR_NO_COSTO = {
  movimiento: "#8a8fa8",
  a_cuenta: "#a9aec0",
  inversion: "#c3c7d6",
};

export const NOMBRE_NATURALEZA = {
  gasto: "Costo (obra o estructura)",
  movimiento: "Movimiento de fondos",
  a_cuenta: "A cuenta de impuestos",
  inversion: "Inversión",
  ingreso: "Ingreso",
};

// "$58,9 M", "$950 mil": para el centro de la torta, donde no entra el importe entero.
export function pesosCorto(v) {
  const n = Number(v) || 0;
  const a = Math.abs(n);
  const s = n < 0 ? "-" : "";
  if (a >= 1e6) return `${s}$${(a / 1e6).toLocaleString("es-AR", { maximumFractionDigits: a >= 1e8 ? 0 : 1 })} M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toLocaleString("es-AR", { maximumFractionDigits: 0 })} mil`;
  return `${s}$${a.toLocaleString("es-AR", { maximumFractionDigits: 0 })}`;
}
