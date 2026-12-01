// Las seis categorías con las que se registran los gastos.
//
// Son las mismas del informe de flujo de caja que arman las contadoras: se
// registra con el mismo idioma con el que después se lee.
//
// Cualquier gasto, de cualquier categoría, va a UNA OBRA (entero a esa obra) o
// a CASA CENTRAL (se reparte entre las obras en el prorrateo).
//
//   tipoObra  el tipo del gasto cuando el destino es una obra
//   catalogo  la categoría de rubros (Gastos → Rubros y conceptos)
//   admin     las categorías viejas de gasto administrativo: solo para ubicar
//             los gastos de casa central cargados antes de tener rubro
//
// "Inversiones y adquisiciones" son bienes de uso: no suman al costo del mes
// ni se prorratean (suma su depreciación).

export const DESTINO_CENTRAL = "Casa central";

export const CATEGORIAS_GASTO = [
  {
    id: "mano_obra", texto: "Mano de obra directa", corto: "mano de obra",
    icono: "fa-person-digging", ayuda: "jornales, subcontratistas, honorarios técnicos",
    tipoObra: "mano_obra", catalogo: "mano_obra", admin: [],
  },
  {
    id: "administrativos", texto: "Gastos administrativos y financieros", corto: "gasto administrativo",
    icono: "fa-building", ayuda: "impuestos, sueldos, servicios, gastos de certificado, retiros de socios",
    tipoObra: "administrativos", catalogo: "administrativos_financieros",
    admin: ["sueldo", "servicios", "alquiler", "vehiculos", "impuestos", "otro"],
  },
  {
    id: "materiales", texto: "Materiales y suministros de obra", corto: "materiales",
    icono: "fa-cubes", ayuda: "corralón, ferretería, hierro, cemento",
    tipoObra: "materiales", catalogo: "materiales", admin: ["materiales"],
  },
  {
    id: "gastos_generales", texto: "Gastos generales de obra", corto: "gasto general de obra",
    icono: "fa-clipboard-list", ayuda: "sellados, seguros, pólizas, viáticos, fletes",
    tipoObra: "gastos_generales", catalogo: "gastos_generales", admin: [],
  },
  {
    id: "inversiones", texto: "Inversiones y adquisiciones", corto: "inversión",
    icono: "fa-truck-ramp-box", ayuda: "máquinas, rodados, herramientas, computadoras",
    tipoObra: "inversiones", catalogo: "inversiones", admin: ["inversiones"],
    ruta: "Inversiones",
    nota: "La factura de compra no suma al costo del mes: lo que suma es la depreciación del bien, que se carga en la solapa Bienes de uso.",
  },
  {
    id: "equipos", texto: "Equipos y maquinarias", corto: "equipos",
    icono: "fa-tractor", ayuda: "alquiler, mantenimiento, repuestos, combustible de máquinas",
    tipoObra: "equipos", catalogo: "equipos", admin: ["equipos"],
  },
];

export function categoriaPorId(id) {
  return CATEGORIAS_GASTO.find((c) => c.id === id) || null;
}

// ¿Este gasto de casa central es de esta categoría? Por su rubro, o por la
// categoría vieja si se cargó antes de tener rubro.
export function gastoCentralEsDe(cat, g) {
  if (g.rubroFlujo?.categoria) return g.rubroFlujo.categoria === cat.catalogo;
  return (cat.admin || []).includes(g.categoria);
}

export const LABEL_CATEGORIA_ADMIN = {
  sueldo: "Sueldos administrativos", servicios: "Servicios", alquiler: "Alquiler oficina",
  vehiculos: "Mantenimiento vehículos", impuestos: "Impuestos", otro: "Otro",
  materiales: "Materiales (casa central)", equipos: "Equipos (casa central)", inversiones: "Inversiones (casa central)",
};

export const LABEL_SUBTIPO = {
  propio: "Personal propio", subcontratista: "Subcontratista",
  compra: "Compra", alquiler: "Alquiler", mantenimiento: "Mantenimiento",
  sellado: "Sellado y escribano", seguros: "Seguros del personal",
  caucion: "Póliza de caución", combustible: "Combustible",
  libreria: "Librería y pañol", otros: "Otros",
  maquinaria: "Maquinaria", rodado: "Rodado", herramientas: "Herramientas",
  computacion: "Computación", mobiliario: "Mobiliario",
};

// Estado de una obra para elegirla como destino.
export function estadoObra(obra, hoy) {
  if (obra.fecha_desactivacion && String(obra.fecha_desactivacion).slice(0, 10) <= hoy) return "cerrada";
  if (!obra.fecha_activacion) return "en_gestion";
  return "activa";
}
