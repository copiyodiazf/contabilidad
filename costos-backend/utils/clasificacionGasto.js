// Rubro, concepto, período y bien de uso de un gasto: validarlos y traducirlos
// a lo que el resto del sistema ya entiende (subtipo del gasto de obra,
// categoría del gasto administrativo).

import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import BienUso from "../models/BienUso.js";

const vacio = (v) => v === undefined || v === null || v === "" || v === "null";
const ES_PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/;

// El tipo del gasto de obra, en el idioma del catálogo.
export const CATEGORIA_DE_TIPO = {
  mano_obra: "mano_obra", materiales: "materiales", equipos: "equipos",
  gastos_generales: "gastos_generales", inversiones: "inversiones",
  administrativos: "administrativos_financieros",
};
// Casa central (se prorratea) admite gastos de cualquier categoría.
export const CATEGORIAS_ADMIN_CATALOGO = [
  "administrativos_financieros", "materiales", "equipos", "inversiones", "mano_obra", "gastos_generales",
];

// Pagos a cuenta de impuestos: el saldo a favor de cada uno y su cuenta contable.
export const IMPUESTOS_A_CUENTA = {
  iva: { texto: "IVA (retenciones y percepciones)", cuenta: "percepciones_iva" },
  ganancias: { texto: "Ganancias (retenciones y percepciones)", cuenta: "retenciones_ganancias" },
  anticipo_ganancias: { texto: "Anticipos de Ganancias", cuenta: "anticipos_ganancias" },
  iibb: { texto: "Ingresos Brutos (retenciones y percepciones)", cuenta: "retenciones_iibb" },
};

export class ClasificacionError extends Error {
  constructor(message, extra = {}) {
    super(message);
    this.status = 400;
    Object.assign(this, extra);
  }
}

/**
 * @param {Object} b          { rubro_flujo_id, concepto_id, periodo, bien_uso_id }
 * @param {Object} opciones   { categorias: [...permitidas], anterior: {rubro_flujo_id, concepto_id} }
 * @returns {null | { rubro, concepto, datos: {rubro_flujo_id, concepto_id, periodo, bien_uso_id}, subtipo, categoria_admin }}
 *          null si no vino rubro (se carga como antes).
 */
export async function resolverClasificacion(b, { categorias, anterior = {}, transaction } = {}) {
  if (vacio(b.rubro_flujo_id)) {
    if (!vacio(b.concepto_id)) throw new ClasificacionError("Elegí el rubro antes del concepto.");
    return null;
  }
  const rubro = await RubroFlujo.findByPk(Number(b.rubro_flujo_id), { transaction });
  if (!rubro) throw new ClasificacionError("El rubro no existe.");
  const mismoRubro = Number(anterior.rubro_flujo_id) === rubro.id;
  // Uno desactivado se puede conservar al editar, pero no elegir de nuevo.
  if (!rubro.activo && !mismoRubro) throw new ClasificacionError(`El rubro "${rubro.nombre}" está desactivado.`);
  if (categorias && !categorias.includes(rubro.categoria)) {
    throw new ClasificacionError(`El rubro "${rubro.nombre}" no corresponde a este tipo de gasto.`);
  }
  if (rubro.destino === "socio") {
    throw new ClasificacionError(`"${rubro.nombre}" no es un gasto: se registra en Socios.`, { codigo: "VA_A_SOCIOS" });
  }
  if (rubro.destino === "otras_empresas") {
    throw new ClasificacionError(`"${rubro.nombre}" no es un gasto: se registra en Cuentas con otras empresas.`, { codigo: "VA_A_OTRAS_EMPRESAS" });
  }
  if (rubro.destino === "ingreso" || rubro.naturaleza === "ingreso") {
    throw new ClasificacionError(`"${rubro.nombre}" no es un gasto: es un ingreso, se carga en Ingresos → Otros ingresos.`, { codigo: "ES_INGRESO" });
  }

  const conceptos = await ConceptoGasto.findAll({ where: { rubro_id: rubro.id }, transaction });
  let concepto = null;
  if (!vacio(b.concepto_id)) {
    concepto = conceptos.find((c) => c.id === Number(b.concepto_id));
    if (!concepto) throw new ClasificacionError("El concepto no es de ese rubro.");
    if (!concepto.activo && Number(anterior.concepto_id) !== concepto.id) {
      throw new ClasificacionError(`El concepto "${concepto.nombre}" está desactivado.`);
    }
  } else if (conceptos.some((c) => c.activo)) {
    throw new ClasificacionError(`Elegí el concepto de "${rubro.nombre}".`);
  }

  const pidePeriodo = rubro.pide_periodo || !!concepto?.pide_periodo;
  const periodo = vacio(b.periodo) ? null : String(b.periodo).slice(0, 7);
  if (periodo && !ES_PERIODO.test(periodo)) throw new ClasificacionError("El período va como AAAA-MM.");
  if (pidePeriodo && !periodo) {
    throw new ClasificacionError(`"${concepto?.nombre || rubro.nombre}" necesita el período (mes y año) al que corresponde.`);
  }

  let bienUsoId = null;
  if (!vacio(b.bien_uso_id)) {
    const bien = await BienUso.findByPk(Number(b.bien_uso_id), { transaction });
    if (!bien) throw new ClasificacionError("El vehículo o la máquina elegida no existe en Bienes de uso.");
    bienUsoId = bien.id;
  }

  return {
    rubro, concepto,
    datos: {
      rubro_flujo_id: rubro.id, concepto_id: concepto?.id || null, periodo, bien_uso_id: bienUsoId,
      // Retención, percepción o anticipo: no es costo (ver IMPUESTOS_A_CUENTA).
      a_cuenta_impuesto: concepto?.a_cuenta_impuesto || rubro.a_cuenta_impuesto || null,
    },
    subtipo: concepto?.subtipo || rubro.subtipo || null,
    categoria_admin: rubro.categoria_admin || null,
  };
}

// El rubro propio de cada factura (facturas_gasto.rubro_flujo_id): solo para
// lo que la factura deja en la oficina; lo que va a una obra va con el rubro
// del gasto. `vaALaOficina(f)` dice si la factura deja algo en la oficina.
// Normaliza la lista en el lugar: rubro_flujo_id y concepto_id quedan como
// números o null. Lanza ClasificacionError con el número de la factura.
export async function clasificarFacturas(lista, { vaALaOficina, transaction } = {}) {
  for (const [i, f] of (lista || []).entries()) {
    const rotulo = f.nro_comprobante ? `la factura N° ${f.nro_comprobante}` : `la factura ${i + 1}`;
    if (vacio(f.rubro_flujo_id) || (vaALaOficina && !vaALaOficina(f))) {
      f.rubro_flujo_id = null;
      f.concepto_id = null;
      continue;
    }
    let c;
    try {
      c = await resolverClasificacion(
        { rubro_flujo_id: f.rubro_flujo_id, concepto_id: f.concepto_id },
        { categorias: CATEGORIAS_ADMIN_CATALOGO, transaction }
      );
    } catch (e) {
      if (e instanceof ClasificacionError) throw new ClasificacionError(`En ${rotulo}: ${e.message}`);
      throw e;
    }
    // Un bien de uso o un pago a cuenta de impuestos tienen su propio circuito.
    if (c.rubro.categoria === "inversiones") {
      throw new ClasificacionError(`En ${rotulo}: un bien de uso no va como parte de una compra, se carga en Inversiones.`);
    }
    if (c.datos.a_cuenta_impuesto) {
      throw new ClasificacionError(`En ${rotulo}: una retención o percepción va en su propio gasto.`);
    }
    f.rubro_flujo_id = c.datos.rubro_flujo_id;
    f.concepto_id = c.datos.concepto_id;
  }
  return lista;
}

// La categoría del gasto administrativo que corresponde a un rubro.
export function categoriaAdminDe(clasif) {
  const c = clasif.rubro.categoria;
  if (c === "materiales" || c === "equipos" || c === "inversiones") return c;
  // Mano de obra de casa central = sueldos; gastos generales, "otro".
  if (c === "mano_obra") return "sueldo";
  if (c === "gastos_generales") return "otro";
  const k = clasif.categoria_admin;
  return ["sueldo", "servicios", "alquiler", "vehiculos", "impuestos", "otro"].includes(k) ? k : "otro";
}

// ── Sueldos y jornales: el período ───────────────────────────────────────
// Mensual (el mes) o quincenal (el mes y la quincena: 1 = del 1 al 15,
// 2 = del 16 a fin de mes). Obligatorio en todo gasto de personal.
export const TIPOS_PERIODO_SUELDO = ["mensual", "quincenal"];

/** ¿Es un gasto de sueldos y jornales? */
export function esDePersonal({ tipo, clasif }) {
  if (tipo === "mano_obra") return true;
  if (!clasif) return false;
  return clasif.rubro.categoria === "mano_obra" || categoriaAdminDe(clasif) === "sueldo";
}

/**
 * ¿Un gasto YA GUARDADO es un sueldo o jornal de personal propio?
 *
 * Es el criterio para que se pague en el mismo acto en que se registra. Sirve
 * para un gasto de obra (tipo y rubro) y para uno de casa central (categoría).
 * El subcontratista queda afuera: es otra relación comercial y se le paga
 * después, como a un proveedor.
 */
export async function esSueldoPropio(g, { transaction } = {}) {
  if (g.subtipo === "subcontratista") return false;
  if (g.categoria === "sueldo") return true;
  const rubro = g.rubro_flujo_id ? await RubroFlujo.findByPk(g.rubro_flujo_id, { transaction }) : null;
  const clasif = rubro ? { rubro, categoria_admin: rubro.categoria_admin || null } : null;
  return esDePersonal({ tipo: g.tipo, clasif });
}

export function periodoDeSueldo(b) {
  const periodo = vacio(b.periodo) ? null : String(b.periodo).slice(0, 7);
  if (!periodo || !ES_PERIODO.test(periodo)) {
    throw new ClasificacionError("En sueldos y jornales hay que indicar el período (mes y año).");
  }
  if (!TIPOS_PERIODO_SUELDO.includes(b.periodo_tipo)) {
    throw new ClasificacionError("Indicá si el período es mensual o quincenal.");
  }
  const quincena = b.periodo_tipo === "quincenal" ? Number(b.quincena) : null;
  if (b.periodo_tipo === "quincenal" && quincena !== 1 && quincena !== 2) {
    throw new ClasificacionError("Elegí la quincena: primera (1 al 15) o segunda (16 a fin de mes).");
  }
  return { periodo, periodo_tipo: b.periodo_tipo, quincena };
}

export function responderSiClasificacion(res, err) {
  if (!(err instanceof ClasificacionError)) return false;
  res.status(400).json({ message: err.message, codigo: err.codigo || null });
  return true;
}
