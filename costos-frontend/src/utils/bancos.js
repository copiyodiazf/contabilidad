// Los bancos con los que trabaja la empresa, para elegir en los cheques.
// Son de cada empresa: MDF y Falube no operan con los mismos.
import api from "../config/axios.Config.js";

let cache = null;
let cuando = 0;

export async function cargarBancos({ forzar = false } = {}) {
  if (!forzar && cache && Date.now() - cuando < 60000) return cache;
  try {
    const { data } = await api.get("/bancos", { params: { activos: 1 } });
    cache = Array.isArray(data) ? data : [];
    cuando = Date.now();
  } catch {
    cache = cache || [];
  }
  return cache;
}

export function olvidarBancos() { cache = null; }
