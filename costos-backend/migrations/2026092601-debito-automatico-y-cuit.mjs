// Débito automático como forma de pago, y CUIT del contratista o empleado.
//
//   · gastos.forma_pago, gastos_administrativos.forma_pago y pagos.medio
//     aceptan "debito_automatico".
//   · gastos.cuit y gastos_administrativos.cuit: en sueldos y jornales no hay
//     proveedor ni factura, hay un contratista o empleado y su CUIT.
// Idempotente.

async function agregarSiFalta(qi, tabla, columna, def) {
  const cols = await qi.describeTable(tabla);
  if (!cols[columna]) {
    await qi.addColumn(tabla, columna, def);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

async function ampliarEnum(qi, Sequelize, tabla, columna, valores, def) {
  const cols = await qi.describeTable(tabla);
  if (!String(cols[columna]?.type || "").includes("'debito_automatico'")) {
    await qi.changeColumn(tabla, columna, { ...def, type: Sequelize.ENUM(...valores) });
    console.log(`   ✅ ${tabla}.${columna} acepta débito automático`);
  }
}

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const formas = ["efectivo", "transferencia", "echeq", "cheque", "debito_automatico"];
  await ampliarEnum(qi, Sequelize, "gastos", "forma_pago", formas, { allowNull: false });
  await ampliarEnum(qi, Sequelize, "gastos_administrativos", "forma_pago", formas, { allowNull: false });
  await ampliarEnum(qi, Sequelize, "pagos", "medio", ["efectivo", "transferencia", "cheque", "tarjeta", "otro", "debito_automatico"], { allowNull: false });
  await agregarSiFalta(qi, "gastos", "cuit", { type: Sequelize.STRING(20), allowNull: true });
  await agregarSiFalta(qi, "gastos_administrativos", "cuit", { type: Sequelize.STRING(20), allowNull: true });
}

export async function down() {}
