// El plan de cuentas de arranque, armado para una empresa de obra pública
// argentina.
//
// No es un plan genérico con los rubros de un manual: tiene las cuentas que
// esta empresa necesita de verdad y que en un plan estándar no están.
//
//   Derechos a facturar          la obra ejecutada y no certificada (RT 54)
//   Certificados cobrados por adelantado   el otro lado de la misma moneda
//   Fondo de reparo a cobrar     lo que el comitente retiene de garantía
//   Anticipo financiero a devengar  el 40% que se cobra al arrancar y se
//                                devuelve de a poco en cada certificado
//   Fondo de cese laboral        ley 22.250, que reemplaza la indemnización
//   Impuesto a los débitos y créditos   ley 25.413, que en una constructora
//                                que mueve mucha plata no es menor
//   SIRCREB a recuperar          las retenciones bancarias de IIBB
//
// ── Las claves del sistema ───────────────────────────────────────────────
//
// Las cuentas que usan los asientos automáticos llevan `clave`. Los
// automatismos buscan por esa clave y NO por el código: si mañana el contador
// renumera el plan —cosa que pasa—, los automatismos siguen andando.
//
// Cambiar el código de una cuenta es seguro. Cambiarle la clave, no.

import CuentaContable from "../models/CuentaContable.js";

// [código, nombre, tipo, imputable, clave]
// La naturaleza (deudora/acreedora) se deduce del tipo: activo y gasto suben
// por el debe; pasivo, patrimonio e ingreso, por el haber.
const PLAN = [
  ["1", "ACTIVO", "activo", false, null],
  ["1.1", "ACTIVO CORRIENTE", "activo", false, null],
  ["1.1.1", "Caja y bancos", "activo", false, null],
  ["1.1.1.01", "Caja", "activo", true, "caja"],
  ["1.1.1.02", "Banco cuenta corriente", "activo", true, "banco"],
  ["1.1.1.03", "Valores a depositar", "activo", true, "valores_a_depositar"],

  ["1.1.2", "Créditos por ventas", "activo", false, null],
  ["1.1.2.01", "Deudores por certificados", "activo", true, "deudores_certificados"],
  // El activo de la RT 54: obra ejecutada que todavía no se certificó.
  ["1.1.2.02", "Derechos a facturar", "activo", true, "derechos_a_facturar"],
  // Lo que el comitente retiene de cada certificado como garantía.
  ["1.1.2.03", "Fondo de reparo a cobrar", "activo", true, "fondo_reparo"],

  ["1.1.3", "Otros créditos", "activo", false, null],
  ["1.1.3.01", "IVA crédito fiscal", "activo", true, "iva_credito"],
  ["1.1.3.02", "Retenciones de IIBB sufridas", "activo", true, "retenciones_iibb"],
  ["1.1.3.03", "Retenciones de Ganancias sufridas", "activo", true, "retenciones_ganancias"],
  ["1.1.3.04", "SIRCREB a recuperar", "activo", true, "sircreb"],
  ["1.1.3.05", "Anticipos a proveedores", "activo", true, "anticipos_proveedores"],
  // Lo que otra empresa del grupo (Falube, MDF, una UTE) nos debe.
  ["1.1.3.06", "Créditos con empresas relacionadas", "activo", true, "creditos_relacionadas"],
  // Retiros de los socios (al debe) y lo que aportan o se les reintegra.
  ["1.1.3.07", "Socios - cuenta particular", "activo", true, "socios_cuenta_particular"],
  // Pagos a cuenta de impuestos: saldo a favor, no costo.
  ["1.1.3.08", "Retenciones y percepciones de IVA", "activo", true, "percepciones_iva"],
  ["1.1.3.09", "Anticipos de Ganancias", "activo", true, "anticipos_ganancias"],

  ["1.1.4", "Bienes de cambio", "activo", false, null],
  ["1.1.4.01", "Materiales en obra", "activo", true, "materiales_stock"],
  ["1.1.4.02", "Obras en curso", "activo", true, "obras_en_curso"],

  ["1.1.5", "Inversiones", "activo", false, null],
  // Plazos fijos, fondos comunes, títulos y moneda extranjera, por lo invertido.
  ["1.1.5.01", "Inversiones financieras", "activo", true, "inversiones_financieras"],
  // Lo devengado de un plazo fijo que todavía no se cobró.
  ["1.1.5.02", "Intereses a cobrar", "activo", true, "intereses_a_cobrar"],

  ["1.2", "ACTIVO NO CORRIENTE", "activo", false, null],
  ["1.2.1", "Bienes de uso", "activo", false, null],
  ["1.2.1.01", "Maquinarias y equipos", "activo", true, "bienes_de_uso"],
  ["1.2.1.02", "Rodados", "activo", true, "rodados"],
  ["1.2.1.99", "Amortización acumulada", "activo", true, "amortizacion_acumulada"],

  ["2", "PASIVO", "pasivo", false, null],
  ["2.1", "PASIVO CORRIENTE", "pasivo", false, null],
  ["2.1.1", "Deudas comerciales", "pasivo", false, null],
  ["2.1.1.01", "Proveedores", "pasivo", true, "proveedores"],
  ["2.1.1.02", "Cheques de pago diferido a pagar", "pasivo", true, "cheques_a_pagar"],
  ["2.1.1.03", "Subcontratistas", "pasivo", true, "subcontratistas"],

  ["2.1.2", "Deudas fiscales", "pasivo", false, null],
  ["2.1.2.01", "IVA débito fiscal", "pasivo", true, "iva_debito"],
  ["2.1.2.02", "IVA a pagar", "pasivo", true, "iva_a_pagar"],
  ["2.1.2.03", "Ingresos brutos a pagar", "pasivo", true, "iibb_a_pagar"],
  ["2.1.2.04", "Retenciones a depositar", "pasivo", true, "retenciones_a_depositar"],

  ["2.1.3", "Deudas sociales", "pasivo", false, null],
  ["2.1.3.01", "Sueldos y jornales a pagar", "pasivo", true, "sueldos_a_pagar"],
  ["2.1.3.02", "Cargas sociales a pagar", "pasivo", true, "cargas_sociales_a_pagar"],
  // Ley 22.250: en la construcción reemplaza a la indemnización por despido.
  ["2.1.3.03", "Fondo de cese laboral", "pasivo", true, "fondo_cese"],

  ["2.1.4", "Anticipos y cobros por adelantado", "pasivo", false, null],
  // El 40% que se cobra al arrancar la obra y se devuelve en cada certificado.
  ["2.1.4.01", "Anticipo financiero a devengar", "pasivo", true, "anticipo_financiero"],
  // El pasivo de la RT 54: certificado por encima de lo ejecutado.
  ["2.1.4.02", "Certificados cobrados por adelantado", "pasivo", true, "cobrado_por_adelantado"],

  // Lo que le debemos a otra empresa del grupo: por ejemplo, la factura del
  // corralón que pagó Falube por nosotros.
  ["2.1.5", "Deudas con empresas relacionadas", "pasivo", false, null],
  ["2.1.5.01", "Deudas con empresas relacionadas", "pasivo", true, "deudas_relacionadas"],

  ["3", "PATRIMONIO NETO", "patrimonio", false, null],
  ["3.1", "Capital y resultados", "patrimonio", false, null],
  ["3.1.1.01", "Capital social", "patrimonio", true, "capital"],
  ["3.1.2.01", "Resultados no asignados", "patrimonio", true, "resultados_no_asignados"],
  ["3.1.2.02", "Resultado del ejercicio", "patrimonio", true, "resultado_ejercicio"],

  ["4", "INGRESOS", "ingreso", false, null],
  ["4.1", "Ingresos por obra", "ingreso", false, null],
  ["4.1.1.01", "Certificados de obra", "ingreso", true, "ingresos_certificados"],
  // El ingreso devengado por grado de avance, que es lo que exige la RT 54.
  ["4.1.1.02", "Obra ejecutada devengada", "ingreso", true, "ingresos_devengados"],
  ["4.2.1.01", "Otros ingresos", "ingreso", true, "otros_ingresos"],
  ["4.2.1.02", "Intereses y resultados de inversiones", "ingreso", true, "intereses_ganados"],
  ["4.2.1.03", "Resultado por venta de bienes de uso", "ingreso", true, "resultado_venta_bienes"],

  ["5", "COSTO DE OBRA", "gasto", false, null],
  ["5.1", "Costo directo", "gasto", false, null],
  ["5.1.1.01", "Mano de obra", "gasto", true, "costo_mano_obra"],
  ["5.1.1.02", "Cargas sociales", "gasto", true, "costo_cargas_sociales"],
  ["5.1.1.03", "Materiales", "gasto", true, "costo_materiales"],
  ["5.1.1.04", "Equipos", "gasto", true, "costo_equipos"],
  ["5.1.1.05", "Subcontratos", "gasto", true, "costo_subcontratos"],
  ["5.1.1.06", "Gastos generales de obra", "gasto", true, "costo_gastos_generales"],
  // Lo que la obra consume de los equipos y rodados que trabajan en ella.
  ["5.1.1.07", "Depreciación de bienes de uso en obra", "gasto", true, "costo_depreciacion"],

  ["6", "GASTOS", "gasto", false, null],
  ["6.1", "Gastos de estructura", "gasto", false, null],
  ["6.1.1.01", "Gastos de administración", "gasto", true, "gastos_administracion"],
  ["6.1.1.02", "Honorarios profesionales", "gasto", true, "honorarios"],
  ["6.1.1.03", "Seguros y pólizas de caución", "gasto", true, "seguros"],
  ["6.1.1.04", "Amortizaciones de bienes de uso", "gasto", true, "amortizaciones"],

  ["6.2", "Gastos financieros", "gasto", false, null],
  ["6.2.1.01", "Gastos y comisiones bancarias", "gasto", true, "gastos_bancarios"],
  // Ley 25.413: en una constructora que mueve mucha plata, no es menor.
  ["6.2.1.02", "Impuesto a los débitos y créditos", "gasto", true, "impuesto_debitos_creditos"],
  ["6.2.1.03", "Intereses", "gasto", true, "intereses"],
  ["6.2.1.04", "Diferencias de cambio", "gasto", true, "diferencias_cambio"],
  ["6.2.1.05", "Pérdidas por inversiones", "gasto", true, "perdidas_inversiones"],
  ["6.2.1.06", "Pérdida por baja de bienes de uso", "gasto", true, "perdida_bienes_uso"],

  ["6.3", "Impuestos", "gasto", false, null],
  ["6.3.1.01", "Ingresos brutos", "gasto", true, "gasto_iibb"],
  ["6.3.1.02", "Tasa de inspección de obra", "gasto", true, "tasa_inspeccion"],
  ["6.3.1.03", "Sellados", "gasto", true, "sellados"],
];

// Activo y gasto suben por el DEBE. Pasivo, patrimonio e ingreso, por el HABER.
export function naturalezaDe(tipo) {
  return tipo === "activo" || tipo === "gasto" ? "deudora" : "acreedora";
}

function padreDe(codigo) {
  const i = codigo.lastIndexOf(".");
  return i < 0 ? null : codigo.slice(0, i);
}

/**
 * Carga el plan si no está. No pisa nada de lo que ya haya: si el contador
 * renombró o desactivó una cuenta, esa decisión gana.
 */
export async function sembrarPlanDeCuentas({ transaction } = {}) {
  const existentes = await CuentaContable.findAll({ attributes: ["codigo"], transaction });
  const ya = new Set(existentes.map((c) => c.codigo));

  let creadas = 0;
  for (const [codigo, nombre, tipo, imputable, clave] of PLAN) {
    if (ya.has(codigo)) continue;
    await CuentaContable.create({
      codigo,
      nombre,
      tipo,
      naturaleza: naturalezaDe(tipo),
      imputable,
      padre_codigo: padreDe(codigo),
      nivel: codigo.split(".").length,
      clave_sistema: clave,
      activa: true,
      // Las del plan base no se borran: hay automatismos que las necesitan.
      del_sistema: true,
    }, { transaction });
    creadas++;
  }

  return { creadas, total: PLAN.length };
}

export const PLAN_BASE = PLAN;
