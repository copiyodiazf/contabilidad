import XLSX from "xlsx";
import { esCuit as cuitConVerificador } from "./validacion.js";
import { TODAS_LAS_CATEGORIAS, CATEGORIAS_OBRA } from "../models/Empleado.js";

// Lee la nómina de personal en blanco que manda la empresa (una planilla con
// "Nombre y Apellido", "Sector" y "Cuit") y propone cómo cargar a cada uno.
//
// No escribe nada: devuelve la propuesta para revisarla en pantalla. El nombre
// viene en una sola celda y no siempre en el mismo orden ("Apellido Nombre
// Nazarena" empieza por el apellido), así que la separación es una sugerencia
// que se corrige antes de confirmar.

const sinAcentos = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
export const soloDigitos = (v) => String(v || "").replace(/\D/g, "");

// El CUIT con dígito verificador vive en utils/validacion.js: es el mismo
// que usan los proveedores. Se re-exporta con su nombre de siempre.
export { esCuit as cuitConVerificador } from "./validacion.js";

// "un socio Daniel Diaz Figueroa" → nombre "un socio Daniel", apellido "Diaz Figueroa".
// Con cuatro palabras o más, las dos últimas son apellido; si no, la última.
export function partirNombre(completo) {
  const p = String(completo || "").trim().split(/\s+/).filter(Boolean);
  if (p.length <= 1) return { nombre: p[0] || "", apellido: "" };
  const enApellido = p.length >= 4 ? 2 : 1;
  return { nombre: p.slice(0, -enApellido).join(" "), apellido: p.slice(-enApellido).join(" ") };
}

// El sector de la planilla → la categoría del legajo, comparando sin acentos
// ni mayúsculas ("Tecnico" es "técnico").
export function categoriaDeSector(sector) {
  const s = sinAcentos(sector);
  const categoria = TODAS_LAS_CATEGORIAS.find((c) => sinAcentos(c) === s) || null;
  if (!categoria) return { categoria: null, tipo: null };
  return { categoria, tipo: CATEGORIAS_OBRA.includes(categoria) ? "obra" : "administrativo" };
}

// Las filas de la planilla: busca el encabezado en vez de suponer en qué fila está.
export function leerNomina(buffer) {
  const wb = XLSX.read(buffer, { type: "buffer" });
  const filas = [];
  for (const nombreHoja of wb.SheetNames) {
    const datos = XLSX.utils.sheet_to_json(wb.Sheets[nombreHoja], { header: 1, raw: false, defval: "" });
    const iEnc = datos.findIndex((f) => f.some((c) => /nombre/i.test(c)) && f.some((c) => /cuit|cuil/i.test(c)));
    if (iEnc < 0) continue;
    const enc = datos[iEnc].map((c) => sinAcentos(c));
    const col = {
      nombre: enc.findIndex((c) => c.includes("nombre")),
      sector: enc.findIndex((c) => c.includes("sector") || c.includes("categoria") || c.includes("puesto")),
      cuit: enc.findIndex((c) => c.includes("cuit") || c.includes("cuil")),
    };
    datos.slice(iEnc + 1).forEach((f, i) => {
      const nombre = String(f[col.nombre] || "").trim();
      if (!nombre) return;
      filas.push({
        hoja: nombreHoja,
        fila: iEnc + i + 2,
        nombre_completo: nombre,
        sector: col.sector >= 0 ? String(f[col.sector] || "").trim() : "",
        cuit: col.cuit >= 0 ? soloDigitos(f[col.cuit]) : "",
      });
    });
  }
  return filas;
}

// La propuesta de carga de cada fila, marcando lo que ya está o lo que falla.
export function proponerCarga(filas, existentes) {
  const porCuit = new Map(existentes.filter((e) => e.cuit).map((e) => [soloDigitos(e.cuit), e]));
  const vistos = new Set();
  return filas.map((f) => {
    const { nombre, apellido } = partirNombre(f.nombre_completo);
    const { categoria, tipo } = categoriaDeSector(f.sector);
    const p = { ...f, nombre, apellido, categoria, tipo, estado: "nuevo", mensaje: null };
    const ya = porCuit.get(f.cuit);
    if (ya) Object.assign(p, { estado: "existe", mensaje: `Ya está cargado: ${ya.apellido}, ${ya.nombre}` });
    else if (!cuitConVerificador(f.cuit)) Object.assign(p, { estado: "error", mensaje: "CUIT inválido" });
    else if (vistos.has(f.cuit)) Object.assign(p, { estado: "error", mensaje: "CUIT repetido en la planilla" });
    else if (!categoria) Object.assign(p, { estado: "error", mensaje: `Sector "${f.sector}" desconocido` });
    vistos.add(f.cuit);
    return p;
  });
}
