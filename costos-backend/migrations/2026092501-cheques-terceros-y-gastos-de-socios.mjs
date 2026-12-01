// Cheques de terceros y gastos pagados por un socio.
//
//   · cheques: origen (propio | tercero), librador, CUIT, la empresa a la que
//     se le debe y la deuda registrada en Cuentas con otras empresas.
//   · obligaciones_relacionadas.cheque_id: la deuda que nació de ese cheque.
//   · pagos.socio_id: el gasto lo pagó un socio de su bolsillo.
//   · movimientos_socio: gasto_id, gasto_admin_id, pago_id (tipo gasto_pagado).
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
  const int = { type: Sequelize.INTEGER, allowNull: true };
  await agregarSiFalta(qi, "cheques", "origen", { type: Sequelize.STRING(10), allowNull: false, defaultValue: "propio" });
  await agregarSiFalta(qi, "cheques", "librador", { type: Sequelize.STRING(150), allowNull: true });
  await agregarSiFalta(qi, "cheques", "librador_cuit", { type: Sequelize.STRING(20), allowNull: true });
  await agregarSiFalta(qi, "cheques", "cuenta_relacionada_id", int);
  await agregarSiFalta(qi, "cheques", "obligacion_id", int);
  await agregarSiFalta(qi, "obligaciones_relacionadas", "cheque_id", int);
  await agregarSiFalta(qi, "pagos", "socio_id", int);
  await agregarSiFalta(qi, "movimientos_socio", "gasto_id", int);
  await agregarSiFalta(qi, "movimientos_socio", "gasto_admin_id", int);
  await agregarSiFalta(qi, "movimientos_socio", "pago_id", int);
}

export async function down() {}
