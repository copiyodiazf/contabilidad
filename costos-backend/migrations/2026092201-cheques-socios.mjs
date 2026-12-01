// Cheques de los movimientos de socios.
//
//   · cheques.movimiento_socio_id: el cheque que la empresa emite para un
//     retiro o reintegro vive en Cheques (vencimientos, aviso, conciliación).
//   · movimientos_socio.cheque_*: los datos del cheque, emitido o recibido.
// Idempotente.

async function agregarSiFalta(qi, tabla, columna, def) {
  const cols = await qi.describeTable(tabla);
  if (!cols[columna]) {
    await qi.addColumn(tabla, columna, def);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  await agregarSiFalta(qi, "cheques", "movimiento_socio_id", { type: Sequelize.INTEGER, allowNull: true });
  await agregarSiFalta(qi, "movimientos_socio", "cheque_numero", { type: Sequelize.STRING(50), allowNull: true });
  await agregarSiFalta(qi, "movimientos_socio", "cheque_banco", { type: Sequelize.STRING(100), allowNull: true });
  await agregarSiFalta(qi, "movimientos_socio", "cheque_fecha_emision", { type: Sequelize.DATEONLY, allowNull: true });
  await agregarSiFalta(qi, "movimientos_socio", "cheque_fecha_vencimiento", { type: Sequelize.DATEONLY, allowNull: true });
  await agregarSiFalta(qi, "movimientos_socio", "cheque_fecha_cobro", { type: Sequelize.DATEONLY, allowNull: true });
}

export async function down() {}
