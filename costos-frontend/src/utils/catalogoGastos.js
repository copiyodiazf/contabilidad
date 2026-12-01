// Rubros y conceptos de gasto (los edita cada empresa en Gastos → Rubros y conceptos).
import api from "../config/axios.Config.js";

let cache = null;
let cuando = 0;

/** Los rubros activos con sus conceptos activos. Se guarda un minuto. */
export async function cargarCatalogo({ forzar = false } = {}) {
  if (!forzar && cache && Date.now() - cuando < 60000) return cache;
  const { data } = await api.get("/catalogo-gastos", { params: { activos: 1 } });
  // Los rubros de ingreso son del mismo catálogo pero no son gastos: se cargan
  // en Ingresos → Otros ingresos. Si llegaban acá, se ofrecían al cargar un
  // gasto de oficina.
  cache = (data.rubros || []).filter((r) => r.destino !== "ingreso" && r.naturaleza !== "ingreso");
  cuando = Date.now();
  return cache;
}

export function olvidarCatalogo() { cache = null; }

// El tipo del gasto de obra, en el idioma del catálogo.
export const CATEGORIA_DE_TIPO = {
  mano_obra: "mano_obra", materiales: "materiales", equipos: "equipos",
  gastos_generales: "gastos_generales", inversiones: "inversiones",
  administrativos: "administrativos_financieros",
};

// La categoría administrativa de siempre → la del catálogo.
export function categoriaCatalogoDeAdmin(cat) {
  return ["materiales", "equipos", "inversiones"].includes(cat) ? cat : "administrativos_financieros";
}

export const TEXTO_MOVIMIENTO_SOCIO = { retiro: "Retiro", aporte: "Préstamo", reintegro: "Reintegro" };

/** Lo que pide el formulario para un rubro y concepto elegidos. */
export function requisitos(rubro, concepto) {
  return {
    periodo: !!(rubro?.pide_periodo || concepto?.pide_periodo),
    bien: !!(rubro?.pide_bien || concepto?.pide_bien),
    conceptos: (rubro?.conceptos || []).length > 0,
  };
}
