// Fechas ancladas a la zona horaria de Argentina.
//
// `new Date().toISOString().split("T")[0]` parecía servir para "hoy", pero
// toISOString pasa por UTC: en Argentina (UTC-3), después de las 21:00 devuelve
// el día SIGUIENTE. Los gastos cargados de noche en la obra quedaban con la
// fecha equivocada y caían en el mes que no era al filtrar.
//
// Mismo criterio que utils/fechas.js del backend, para que las dos puntas
// coincidan siempre.

const TZ = "America/Argentina/Buenos_Aires";

// "YYYY-MM-DD" del día de hoy en Argentina (formato de los <input type="date">).
export function hoyArgentina() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
}

// "YYYY-MM" del mes actual en Argentina (para los <input type="month">).
export function mesArgentina() {
  return hoyArgentina().slice(0, 7);
}

// "YYYY-MM-DD" → "DD/MM/AAAA" para mostrar.
export function formatFecha(f) {
  if (!f) return "—";
  const d = new Date(String(f).slice(0, 10) + "T00:00:00");
  if (Number.isNaN(d.getTime())) return "—";
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}
