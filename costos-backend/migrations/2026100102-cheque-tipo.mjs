// El tipo de un cheque (físico o echeq), para los que se emiten antes de que
// llegue la factura y todavía no tienen gasto: el tipo de los demás se sabe
// por lo que pagan. Ver utils/chequesSinGasto.js. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("cheques");
  if (cols.tipo) return;
  await queryInterface.addColumn("cheques", "tipo", {
    type: Sequelize.STRING(10), allowNull: true,
    comment: "cheque (físico) o echeq; se guarda en los emitidos sin gasto",
  });
  console.log("   ✅ cheques.tipo");
}

export async function down() {}
