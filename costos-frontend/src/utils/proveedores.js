// El listado de proveedores para la carga de gastos: nombre y CUIT.
//
// Es el mismo en MDF y en Falube (se sincronizan por CUIT; ver
// costos-backend/utils/empresaHermana.js). Se trae una vez por minuto.
import api from "../config/axios.Config.js";

let cache = null;
let cuando = 0;

export async function cargarProveedores({ forzar = false } = {}) {
  if (!forzar && cache && Date.now() - cuando < 60000) return cache;
  try {
    const { data } = await api.get("/proveedores/listado");
    cache = Array.isArray(data) ? data : [];
    cuando = Date.now();
  } catch {
    cache = cache || [];
  }
  return cache;
}

export function olvidarProveedores() { cache = null; }

const soloDigitos = (v) => String(v || "").replace(/\D/g, "");
const clave = (v) => String(v || "").trim().toLowerCase();

/** El proveedor por su nombre exacto (sin mayúsculas ni espacios de más). */
export function porNombre(lista, nombre) {
  const n = clave(nombre);
  return n ? (lista || []).find((p) => clave(p.nombre) === n) || null : null;
}

/** El proveedor por su CUIT, con o sin guiones. */
export function porCuit(lista, cuit) {
  const c = soloDigitos(cuit);
  return c.length === 11 ? (lista || []).find((p) => soloDigitos(p.cuit) === c) || null : null;
}

/** 20123456786 → 20-12345678-6, para mostrarlo como se lee. */
export function formatoCuit(cuit) {
  const d = soloDigitos(cuit);
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : cuit || "";
}

/** CUIT con dígito verificador: la misma cuenta que hace el servidor. */
export function cuitValido(cuit) {
  const d = soloDigitos(cuit);
  if (d.length !== 11) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((s, p, i) => s + p * Number(d[i]), 0);
  let dv = 11 - (suma % 11);
  if (dv === 11) dv = 0;
  if (dv === 10) dv = 9;
  return dv === Number(d[10]);
}
