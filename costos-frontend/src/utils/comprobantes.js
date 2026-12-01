// Helpers de comprobantes, compartidos por gastos de obra, gastos
// administrativos y certificados.

const RAW = import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_URL || "";
const URL_BACKEND = RAW ? RAW.replace(/\/api$/, "").replace(/\/+$/, "") : "";

export const MAX_ARCHIVOS = 5;
export const MAX_MB = 10;

export const TIPOS_COMPROBANTE = [
  { valor: "factura", label: "Factura" },
  { valor: "remito", label: "Remito" },
  { valor: "recibo", label: "Recibo" },
  { valor: "certificado", label: "Certificado" },
  { valor: "orden_pago", label: "Orden de pago" },
  { valor: "otro", label: "Otro" },
];

export function labelTipo(t) {
  return TIPOS_COMPROBANTE.find((x) => x.valor === t)?.label || "Otro";
}

// Cloudinary devuelve una URL completa (http...). Los registros viejos guardan
// una ruta local (/uploads/...) que sí necesita el prefijo del backend.
export function comprobanteHref(url) {
  return /^https?:\/\//.test(url || "") ? url : URL_BACKEND + (url || "");
}

export function iconoComprobante(nombre) {
  if (!nombre) return "fas fa-paperclip";
  const ext = String(nombre).split(".").pop().toLowerCase();
  if (["jpg", "jpeg", "png", "webp", "gif"].includes(ext)) return "fas fa-image";
  if (ext === "pdf") return "fas fa-file-pdf";
  if (["xls", "xlsx"].includes(ext)) return "fas fa-file-excel";
  return "fas fa-paperclip";
}

export function formatTamanio(bytes) {
  if (!bytes && bytes !== 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Mete los comprobantes en el FormData con el formato que espera la API:
// los archivos en `comprobantes`, sus tipos en el mismo orden, y los ids que
// el usuario sacó en `comprobantes_eliminar`.
export function agregarComprobantesAFormData(fd, nuevos = [], eliminar = []) {
  for (const n of nuevos) fd.append("comprobantes", n.file);
  if (nuevos.length > 0) fd.append("comprobantes_tipos", JSON.stringify(nuevos.map((n) => n.tipo || "otro")));
  if (eliminar.length > 0) fd.append("comprobantes_eliminar", JSON.stringify(eliminar));
}
