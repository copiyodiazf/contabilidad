// La lista de rubros del informe de flujo de caja.
//
// Transcrita del informe de julio 2026 de Falube. Es una SEMILLA, no la
// verdad: se carga la primera vez y desde ahí se edita por pantalla. Si las
// contadoras cambian un nombre o agregan un rubro, manda la base, no este
// archivo.
//
// La `naturaleza` de cada uno es una PROPUESTA mía y hay que confirmarla con
// ellas: es la que decide si el rubro suma al costo o si es solo plata que se
// movió. Los que marqué como movimiento están comentados con el porqué.

import RubroFlujo from "../models/RubroFlujo.js";

// [nombre, categoría, naturaleza, observación]
export const RUBROS = [
  // ── Equipos y maquinarias ──────────────────────────────────────────────
  ["COMBUSTIBLE", "equipos", "gasto"],
  ["ESTACIONAMIENTO", "equipos", "gasto"],
  ["LAVADO", "equipos", "gasto"],
  ["LUBRICANTES", "equipos", "gasto"],
  ["REPARACION AMAROK", "equipos", "gasto"],
  ["REPARACION HERRAMIENTAS", "equipos", "gasto"],
  ["REPUESTOS", "equipos", "gasto"],
  ["SERVICE", "equipos", "gasto"],

  // ── Gastos generales de obra ───────────────────────────────────────────
  ["ALIMENTACION", "gastos_generales", "gasto"],
  ["ALOJAMIENTO", "gastos_generales", "gasto"],
  ["LIMPIEZA", "gastos_generales", "gasto"],
  ["REPARACION HERRAMIENTAS OBRA", "gastos_generales", "gasto"],
  ["SERVICIOS P/OBRAS", "gastos_generales", "gasto"],
  ["SERVICIOS VIDRIERIA", "gastos_generales", "gasto"],
  ["VIATICOS EMPLEADOS OFICINA", "gastos_generales", "gasto"],
  ["VIATICOS GERENCIA", "gastos_generales", "gasto"],
  ["VIATICOS OBREROS", "gastos_generales", "gasto"],
  ["VIATICOS TECNICOS", "gastos_generales", "gasto"],
  ["VIATICOS VIDRIERIA", "gastos_generales", "gasto"],
  ["VIGILANCIA", "gastos_generales", "gasto"],

  // ── Gastos administrativos y financieros ───────────────────────────────
  ["AGUINALDO GALPON", "administrativos_financieros", "gasto"],
  ["AGUINALDO OFICINA", "administrativos_financieros", "gasto"],
  ["AJUSTES", "administrativos_financieros", "gasto"],
  ["ALQUILER VIDRIERIA", "administrativos_financieros", "gasto"],
  ["GASTOS ADMINISTRATIVOS", "administrativos_financieros", "gasto"],
  ["GASTOS BANCARIOS", "administrativos_financieros", "gasto"],
  ["GASTOS DE CERTIFICADO", "administrativos_financieros", "gasto"],
  ["GASTOS DE OFICINA", "administrativos_financieros", "gasto"],
  ["GASTOS OPERATIVOS", "administrativos_financieros", "gasto"],
  ["GRATIFICACION AL PERSONAL", "administrativos_financieros", "gasto"],
  ["HONORARIOS PROFESIONALES", "administrativos_financieros", "gasto"],
  ["HORAS EXTRAS LOGISTICA", "administrativos_financieros", "gasto"],
  ["IMP LABORALES OFICINA", "administrativos_financieros", "gasto"],
  ["IMPUESTOS NACIONALES", "administrativos_financieros", "gasto"],
  ["MOVILIZACION", "administrativos_financieros", "gasto"],
  ["PLANES IMPOSITIVOS", "administrativos_financieros", "gasto"],
  ["SERVICIOS VIDRIERIA ADM", "administrativos_financieros", "gasto"],
  ["SUELDOS GALPON", "administrativos_financieros", "gasto"],
  ["SUELDOS OFICINA", "administrativos_financieros", "gasto"],

  // Los que NO son gasto. Son el 62% del informe de julio, así que
  // clasificarlos mal arruinaría el costo de todas las obras.
  ["DEPOSITO 2", "administrativos_financieros", "movimiento",
   "Es un depósito, no un gasto: la plata sigue siendo de la empresa."],
  ["GASTOS UTE", "administrativos_financieros", "movimiento",
   "Aportes a la UTE. Fue el 41% del informe de julio: si entrara como gasto prorrateado, destruiría el costo de todas las obras."],
  ["PAGO A CUENTA S.SIGLO", "administrativos_financieros", "movimiento",
   "Pago a cuenta: se imputa después contra lo que corresponda."],
  ["PRESTAMOS AL PERSONAL", "administrativos_financieros", "movimiento",
   "Se descuenta del sueldo: vuelve."],
  ["PRESTAMOS CAMARA", "administrativos_financieros", "movimiento"],
  ["PRESTAMOS MDF SRL", "administrativos_financieros", "movimiento",
   "Préstamo a la empresa hermana: sale y vuelve, no es costo."],
  ["PRESTAMOS S.SIGLO", "administrativos_financieros", "movimiento"],
  ["REINTEGRO DE SOCIO", "administrativos_financieros", "movimiento",
   "Devolución de aportes del socio, no un gasto de la empresa."],

  // ── Materiales y suministros de obra ───────────────────────────────────
  // En el informe están separados por CÓMO se pagaron. Eso es forma de pago,
  // no rubro: el sistema ya la guarda en cada gasto, así que acá va uno solo
  // y el informe puede abrirlo por forma de pago si lo quieren ver así.
  ["MATERIALES", "materiales", "gasto",
   "El informe los separa por forma de pago (cheque / transferencia). Eso el sistema ya lo tiene en cada gasto."],
  ["MATERIALES MSDF SRL", "materiales", "gasto"],

  // ── Mano de obra directa ───────────────────────────────────────────────
  ["AGUINALDO OBREROS", "mano_obra", "gasto"],
  ["AGUINALDO TECNICOS", "mano_obra", "gasto"],
  ["AGUINALDO VIDRIERIA", "mano_obra", "gasto"],
  ["HONORARIOS TECNICOS", "mano_obra", "gasto"],
  ["IMPUESTOS LABORALES OBRA", "mano_obra", "gasto"],
  ["JORNALES", "mano_obra", "gasto"],
  ["JORNALES HERRERIA", "mano_obra", "gasto"],
  ["JORNALES VIDRIERIA", "mano_obra", "gasto"],
  ["LIQUIDACION FINAL", "mano_obra", "gasto"],
  ["PERFORACION P/ JIRAFAS", "mano_obra", "gasto"],
  ["SEGURO OBREROS", "mano_obra", "gasto"],
  ["SUBCONTRATISTAS", "mano_obra", "gasto"],

  // ── Inversiones y adquisiciones ────────────────────────────────────────
  ["RODADOS (PLAN ROMBO)", "inversiones", "inversion",
   "Un bien de uso, no un gasto del mes."],
];

// Carga el catálogo si está vacío. No pisa lo que ya haya: una vez que las
// contadoras lo tocan, manda la base.
export async function sembrarRubrosFlujo({ transaction } = {}) {
  const cuantos = await RubroFlujo.count({ transaction });
  if (cuantos > 0) return { creados: 0, yaHabia: cuantos };

  const filas = RUBROS.map(([nombre, categoria, naturaleza, observacion], i) => ({
    nombre, categoria, naturaleza, observacion: observacion || null, orden: i, activo: true,
  }));
  await RubroFlujo.bulkCreate(filas, { transaction });
  return { creados: filas.length, yaHabia: 0 };
}
