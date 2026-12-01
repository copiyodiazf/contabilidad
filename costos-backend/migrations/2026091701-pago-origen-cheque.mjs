// Pagos que nacen de un cheque debitado.
//
// Cuando se marca un cheque como pagado (a mano o al conciliar el extracto),
// el sistema registra solo el pago del gasto. Ese pago queda con origen
// "cheque" para distinguirlo de los que carga una persona. Solo agrega un
// valor al ENUM. Idempotente.

const VALORES = ["manual", "migracion", "conciliacion", "cheque"];

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("pagos");
  if (String(cols.origen?.type || "").includes("'cheque'")) return;
  await queryInterface.changeColumn("pagos", "origen", {
    type: Sequelize.ENUM(...VALORES), allowNull: false, defaultValue: "manual",
  });
  console.log('   ✅ pagos.origen acepta "cheque"');
}

export async function down({ queryInterface, Sequelize }) {
  await queryInterface.changeColumn("pagos", "origen", {
    type: Sequelize.ENUM("manual", "migracion", "conciliacion"), allowNull: false, defaultValue: "manual",
  });
}
