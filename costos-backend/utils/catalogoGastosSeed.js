// Rubros y conceptos de gasto: la semilla sale de las hojas que escribieron
// las contadoras (septiembre 2026). Se carga una vez; desde ahí manda la base
// y lo editan ellas en Gastos → Rubros y conceptos.
//
// Cada rubro es un renglón del informe de flujo de caja (rubros_flujo): si ya
// existía uno con el mismo nombre se reusa y se le agregan los conceptos.

import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";

// [nombre, categoría, naturaleza, opciones, conceptos]
// Un concepto es un nombre o [nombre, opciones].
export const CATALOGO = [
  // ── Mano de obra directa ───────────────────────────────────────────────
  ["SUBCONTRATISTAS", "mano_obra", "gasto", { subtipo: "subcontratista" }, []],
  ["JORNALES", "mano_obra", "gasto", { subtipo: "propio" }, []],
  ["HONORARIOS PROFESIONALES DE OBRA", "mano_obra", "gasto", { subtipo: "propio" }, []],
  ["HONORARIOS TECNICOS", "mano_obra", "gasto", { subtipo: "propio" }, ["Ingenieros", "Técnicos"]],

  // ── Materiales y suministros de obra ───────────────────────────────────
  ["MATERIALES", "materiales", "gasto", { categoria_admin: "materiales" }, []],

  // ── Gastos generales de obra ───────────────────────────────────────────
  ["JORNAL SERENO", "gastos_generales", "gasto", {}, []],
  ["VIATICOS", "gastos_generales", "gasto", {}, ["Hospedaje", "Refrigerios"]],
  ["LIMPIEZA DE OBRA", "gastos_generales", "gasto", {}, []],
  ["ROPA DE TRABAJO", "gastos_generales", "gasto", {}, []],
  ["FLETES", "gastos_generales", "gasto", {}, []],
  ["ALQUILERES DE OBRA", "gastos_generales", "gasto", {}, ["Baños químicos", "Módulo habitacional (obrador)"]],
  // Los de antes, para que lo ya cargado tenga dónde caer.
  ["SELLADO, TIMBRADO Y ESCRIBANO", "gastos_generales", "gasto", { subtipo: "sellado" }, []],
  ["SEGUROS DEL PERSONAL DE OBRA", "gastos_generales", "gasto", { subtipo: "seguros" }, []],
  ["POLIZA DE CAUCION", "gastos_generales", "gasto", { subtipo: "caucion" }, []],
  ["LIBRERIA Y PAÑOL", "gastos_generales", "gasto", { subtipo: "libreria" }, []],

  // ── Equipos y maquinarias ──────────────────────────────────────────────
  ["COMBUSTIBLE", "equipos", "gasto", { subtipo: "combustible", categoria_admin: "equipos" }, []],
  ["LUBRICANTES", "equipos", "gasto", { subtipo: "mantenimiento", categoria_admin: "equipos" }, []],
  ["REPUESTOS DE VEHICULOS", "equipos", "gasto", { subtipo: "mantenimiento", categoria_admin: "vehiculos", pide_bien: true }, []],
  ["REPARACION DE VEHICULOS", "equipos", "gasto", { subtipo: "mantenimiento", categoria_admin: "vehiculos", pide_bien: true }, []],
  ["REPUESTOS DE MAQUINARIAS", "equipos", "gasto", { subtipo: "mantenimiento", categoria_admin: "equipos", pide_bien: true }, []],
  ["REPARACION DE MAQUINARIAS", "equipos", "gasto", { subtipo: "mantenimiento", categoria_admin: "equipos", pide_bien: true }, []],
  ["ALQUILER DE MAQUINARIAS", "equipos", "gasto", { subtipo: "alquiler", categoria_admin: "equipos" }, []],
  ["COMPRA DE EQUIPOS Y HERRAMIENTAS", "equipos", "gasto", { subtipo: "compra", categoria_admin: "equipos" }, []],

  // ── Inversiones y adquisiciones ────────────────────────────────────────
  ["BIENES DE USO", "inversiones", "inversion", { categoria_admin: "inversiones" }, [
    ["Maquinaria", { subtipo: "maquinaria" }], ["Rodado", { subtipo: "rodado" }],
    ["Herramientas", { subtipo: "herramientas" }], ["Computación", { subtipo: "computacion" }],
    ["Mobiliario", { subtipo: "mobiliario" }], ["Otros", { subtipo: "otros" }],
  ]],

  // ── Gastos administrativos y financieros ───────────────────────────────
  ["IMPUESTOS Y COMISIONES BANCARIAS", "administrativos_financieros", "gasto", { categoria_admin: "impuestos" }, [
    "Impuesto a los débitos Ley 25.413", "Impuesto a los créditos Ley 25.413", "IVA",
    "Intereses sobre saldos deudores", "Intereses sobre adelanto de fondos", "Sellado",
    "Comisión por cheque", ["Percepciones de IVA", { a_cuenta_impuesto: "iva" }], "Comisión por cheque rechazado",
    "Multa BCRA por cheque rechazado",
  ]],
  // Retenciones, percepciones y anticipos: pagos a cuenta de impuestos, no costo.
  ["IMPUESTOS NACIONALES", "administrativos_financieros", "gasto", { categoria_admin: "impuestos", pide_periodo: true }, [
    "IVA", "Ganancias", ["Anticipo de Ganancias", { a_cuenta_impuesto: "anticipo_ganancias" }], "Plan de pagos ARCA",
    ["Retenciones y percepciones de IVA", { a_cuenta_impuesto: "iva" }],
    ["Retenciones y percepciones de Ganancias", { a_cuenta_impuesto: "ganancias" }],
  ]],
  ["IMPUESTOS PROVINCIALES", "administrativos_financieros", "gasto", { categoria_admin: "impuestos", pide_periodo: true }, [
    "Ingresos Brutos", ["Retenciones y percepciones", { a_cuenta_impuesto: "iibb" }],
  ]],
  ["IMPUESTOS MUNICIPALES", "administrativos_financieros", "gasto", { categoria_admin: "impuestos", pide_periodo: true }, [
    "Tasa municipal", "Multas municipales",
  ]],
  ["SUELDOS ADMINISTRATIVOS", "administrativos_financieros", "gasto", { categoria_admin: "sueldo", pide_periodo: true }, [
    "Sueldo", "Sueldo de gerencia", "Horas extras", "Bonos", "Vacaciones", "Aguinaldo", "Anticipo de sueldo",
  ]],
  ["GASTOS DE LICITACION Y CERTIFICACION", "administrativos_financieros", "gasto", { categoria_admin: "otro" }, [
    "Sellado", "Timbrado", "Pago Colegio de Arquitectos", "Pago Consejo Profesional de Ciencias Económicas",
  ]],
  ["IMPUESTOS LABORALES", "administrativos_financieros", "gasto", { categoria_admin: "impuestos", pide_periodo: true }, [
    "F.931", "IERIC", "FODECO",
  ]],
  ["APORTE SINDICAL", "administrativos_financieros", "gasto", { categoria_admin: "impuestos", pide_periodo: true }, ["UOCRA", "UECARA"]],
  ["CESE LABORAL", "administrativos_financieros", "gasto", { categoria_admin: "sueldo" }, ["Fondo de cese"]],
  ["SERVICIOS", "administrativos_financieros", "gasto", { categoria_admin: "servicios", pide_periodo: true }, [
    "Luz", "Agua potable (boleta)", "Bidones de agua (dispenser)", "Internet",
  ]],
  ["ALQUILER DE OFICINA", "administrativos_financieros", "gasto", { categoria_admin: "alquiler", pide_periodo: true }, []],
  ["GASTOS DE OFICINA", "administrativos_financieros", "gasto", { categoria_admin: "otro" }, [
    "Papelería", "Limpieza", "Gratificación al personal",
  ]],
  ["HONORARIOS PROFESIONALES", "administrativos_financieros", "gasto", { categoria_admin: "otro" }, ["Jurídico", "Contable"]],
  ["JUICIO LABORAL", "administrativos_financieros", "gasto", { categoria_admin: "otro" }, []],
  ["GASTOS DE GALPON", "administrativos_financieros", "gasto", { categoria_admin: "otro" }, []],

  // No son gastos: van a su propio apartado.
  ["RETIRO DE SOCIO", "administrativos_financieros", "movimiento",
    { destino: "socio", movimiento_socio: "retiro", observacion: "Se registra en Socios: no es gasto ni se prorratea." }, []],
  ["APORTE DE SOCIO", "administrativos_financieros", "movimiento",
    { destino: "socio", movimiento_socio: "aporte", observacion: "Se registra en Socios: es plata que entra." }, []],
  ["REINTEGRO DE SOCIO", "administrativos_financieros", "movimiento",
    { destino: "socio", movimiento_socio: "reintegro", observacion: "Se registra en Socios: devolución al socio, no un gasto." }, []],
  ["DEUDAS CON OTRAS EMPRESAS", "administrativos_financieros", "movimiento",
    { destino: "otras_empresas", observacion: "Pagos y cobros hechos por o para otra empresa: Cuentas con otras empresas." }, []],
  ["PRESTAMOS CON OTRAS EMPRESAS", "administrativos_financieros", "movimiento",
    { destino: "otras_empresas", observacion: "Se registran en Cuentas con otras empresas." }, []],
];

const OPCIONES_RUBRO = ["pide_periodo", "pide_bien", "destino", "movimiento_socio", "subtipo", "categoria_admin"];

/** Carga lo que falte del catálogo. No borra ni renombra nada de lo que haya. */
export async function sembrarCatalogoGastos({ transaction } = {}) {
  let rubrosCreados = 0, conceptosCreados = 0;
  const maxOrden = (await RubroFlujo.max("orden", { transaction })) || 0;

  for (const [i, [nombre, categoria, naturaleza, opciones, conceptos]] of CATALOGO.entries()) {
    let rubro = await RubroFlujo.findOne({ where: { nombre }, transaction });
    const datos = {};
    for (const k of OPCIONES_RUBRO) if (opciones[k] !== undefined) datos[k] = opciones[k];
    if (!rubro) {
      rubro = await RubroFlujo.create({
        nombre, categoria, naturaleza, orden: maxOrden + i + 1, activo: true,
        observacion: opciones.observacion || null, ...datos,
      }, { transaction });
      rubrosCreados++;
    } else {
      // Ya existía (del informe de flujo de caja): se le agrega lo que pide el formulario.
      await rubro.update({ ...datos, ...(naturaleza !== "gasto" ? { naturaleza } : {}) }, { transaction });
    }

    const existentes = await ConceptoGasto.findAll({ where: { rubro_id: rubro.id }, transaction });
    const nombres = new Set(existentes.map((c) => c.nombre.toLowerCase()));
    for (const [j, c] of conceptos.entries()) {
      const [nombreC, op = {}] = Array.isArray(c) ? c : [c];
      if (nombres.has(nombreC.toLowerCase())) continue;
      await ConceptoGasto.create({
        rubro_id: rubro.id, nombre: nombreC, orden: j,
        pide_periodo: !!op.pide_periodo, pide_bien: !!op.pide_bien, subtipo: op.subtipo || null,
        a_cuenta_impuesto: op.a_cuenta_impuesto || null,
      }, { transaction });
      conceptosCreados++;
    }
  }
  return { rubrosCreados, conceptosCreados };
}

// Lo ya cargado, en su rubro nuevo. Solo los que no tienen rubro.
//   [tipo, subtipo, rubro, concepto]
export const MAPEO_OBRA = [
  ["mano_obra", "subcontratista", "SUBCONTRATISTAS"],
  ["mano_obra", "propio", "JORNALES"],
  ["equipos", "alquiler", "ALQUILER DE MAQUINARIAS"],
  ["equipos", "compra", "COMPRA DE EQUIPOS Y HERRAMIENTAS"],
  ["gastos_generales", "sellado", "SELLADO, TIMBRADO Y ESCRIBANO"],
  ["gastos_generales", "seguros", "SEGUROS DEL PERSONAL DE OBRA"],
  ["gastos_generales", "caucion", "POLIZA DE CAUCION"],
  ["gastos_generales", "libreria", "LIBRERIA Y PAÑOL"],
  ["materiales", null, "MATERIALES"],
  ["inversiones", "maquinaria", "BIENES DE USO", "Maquinaria"],
  ["inversiones", "rodado", "BIENES DE USO", "Rodado"],
  ["inversiones", "herramientas", "BIENES DE USO", "Herramientas"],
  ["inversiones", "computacion", "BIENES DE USO", "Computación"],
  ["inversiones", "mobiliario", "BIENES DE USO", "Mobiliario"],
  ["inversiones", "otros", "BIENES DE USO", "Otros"],
];
//   [categoría admin, rubro]
export const MAPEO_ADMIN = [
  ["sueldo", "SUELDOS ADMINISTRATIVOS"],
  ["servicios", "SERVICIOS"],
  ["alquiler", "ALQUILER DE OFICINA"],
  ["materiales", "MATERIALES"],
  ["inversiones", "BIENES DE USO"],
];
