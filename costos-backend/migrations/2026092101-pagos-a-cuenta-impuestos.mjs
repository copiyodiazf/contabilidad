// Retenciones, percepciones y anticipos: pagos a cuenta de impuestos.
//
// No son costo: son saldo a favor contra el impuesto. No se prorratean, en
// contabilidad van a su cuenta de activo y en el flujo de caja tienen su
// propio renglón. Decisión del 17/09/2026.
//
//   · conceptos_gasto / rubros_flujo / gastos / gastos_administrativos:
//     a_cuenta_impuesto (iva | ganancias | anticipo_ganancias | iibb)
//   · "Retenciones y percepciones" de ARCA se abre en IVA y Ganancias.
//   · Lo ya cargado con esos conceptos queda marcado.
// Idempotente.

import { sembrarCatalogoGastos } from "../utils/catalogoGastosSeed.js";

async function agregarSiFalta(qi, tabla, columna, def) {
  const cols = await qi.describeTable(tabla);
  if (!cols[columna]) {
    await qi.addColumn(tabla, columna, def);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

// [rubro, concepto, impuesto]
const MARCAS = [
  ["IMPUESTOS Y COMISIONES BANCARIAS", "Percepciones de IVA", "iva"],
  ["IMPUESTOS NACIONALES", "Anticipo de Ganancias", "anticipo_ganancias"],
  ["IMPUESTOS NACIONALES", "Retenciones y percepciones de IVA", "iva"],
  ["IMPUESTOS NACIONALES", "Retenciones y percepciones de Ganancias", "ganancias"],
  ["IMPUESTOS PROVINCIALES", "Retenciones y percepciones", "iibb"],
];

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const def = { type: Sequelize.STRING(20), allowNull: true };
  for (const t of ["conceptos_gasto", "rubros_flujo", "gastos", "gastos_administrativos"]) {
    await agregarSiFalta(qi, t, "a_cuenta_impuesto", def);
  }
  const sql = qi.sequelize;

  // El de ARCA sin especificar pasa a ser el de IVA (se agrega el de Ganancias).
  await sql.query(`
    UPDATE conceptos_gasto c JOIN rubros_flujo r ON r.id = c.rubro_id
       SET c.nombre = 'Retenciones y percepciones de IVA'
     WHERE r.nombre = 'IMPUESTOS NACIONALES' AND c.nombre = 'Retenciones y percepciones'`);
  await sembrarCatalogoGastos();

  for (const [rubro, concepto, impuesto] of MARCAS) {
    await sql.query(`
      UPDATE conceptos_gasto c JOIN rubros_flujo r ON r.id = c.rubro_id
         SET c.a_cuenta_impuesto = ?
       WHERE r.nombre = ? AND c.nombre = ? AND c.a_cuenta_impuesto IS NULL`,
      { replacements: [impuesto, rubro, concepto] });
  }
  for (const tabla of ["gastos", "gastos_administrativos"]) {
    await sql.query(`
      UPDATE ${tabla} g JOIN conceptos_gasto c ON c.id = g.concepto_id
         SET g.a_cuenta_impuesto = c.a_cuenta_impuesto
       WHERE c.a_cuenta_impuesto IS NOT NULL AND g.a_cuenta_impuesto IS NULL`);
  }
  console.log("   ✅ retenciones, percepciones y anticipos: pagos a cuenta de impuestos");
}

export async function down() {}
