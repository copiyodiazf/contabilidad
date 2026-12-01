// Cheques rechazados y cuenta emisora de cada cheque.
//
//   · cheques.estado acepta "rechazado"; fecha y motivo del rechazo, el
//     cheque que lo reemplaza y los gastos (comisión, multa BCRA) que generó.
//   · cheques.cuenta_bancaria_id: desde qué cuenta se emitió (la tabla
//     cuentas_bancarias la crea sync).
//   · Catálogo: "Multa BCRA por cheque rechazado".
// Idempotente.

import { sembrarCatalogoGastos } from "../utils/catalogoGastosSeed.js";

async function agregarSiFalta(qi, tabla, columna, def) {
  const cols = await qi.describeTable(tabla);
  if (!cols[columna]) {
    await qi.addColumn(tabla, columna, def);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const cols = await qi.describeTable("cheques");
  if (!String(cols.estado?.type || "").includes("'rechazado'")) {
    await qi.changeColumn("cheques", "estado", {
      type: Sequelize.ENUM("pendiente", "pagado", "anulado", "rechazado"),
      allowNull: false, defaultValue: "pendiente",
    });
    console.log('   ✅ cheques.estado acepta "rechazado"');
  }
  const int = { type: Sequelize.INTEGER, allowNull: true };
  await agregarSiFalta(qi, "cheques", "cuenta_bancaria_id", int);
  await agregarSiFalta(qi, "cheques", "fecha_rechazo", { type: Sequelize.DATEONLY, allowNull: true });
  await agregarSiFalta(qi, "cheques", "motivo_rechazo", { type: Sequelize.STRING(200), allowNull: true });
  await agregarSiFalta(qi, "cheques", "reemplazado_por_id", int);
  await agregarSiFalta(qi, "cheques", "reemplaza_a_id", int);
  await agregarSiFalta(qi, "cheques", "rechazo_gasto_comision_id", int);
  await agregarSiFalta(qi, "cheques", "rechazo_gasto_multa_id", int);

  const r = await sembrarCatalogoGastos();
  if (r.conceptosCreados) console.log(`   ✅ ${r.conceptosCreados} concepto(s) nuevo(s) en el catálogo`);
}

export async function down() {}
