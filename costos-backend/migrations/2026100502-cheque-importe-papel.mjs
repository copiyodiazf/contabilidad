// Un cheque que paga varios gastos que llegan de a uno (utils/chequesSinGasto.js):
// cheques.importe_papel es lo que dice el papel (lo que debita el banco).
// Cada gasto tiene su parte y lo que falta asignar queda en una parte sin
// gasto, que se recalcula sola. null = un cheque común.
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("cheques");
  if (cols.importe_papel) return;
  await queryInterface.addColumn("cheques", "importe_papel", { type: Sequelize.DECIMAL(15, 2), allowNull: true });
  console.log("   ✅ cheques.importe_papel");
}

export async function down() {}
