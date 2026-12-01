// El CUIT del titular de la cuenta del resumen (`extractos_bancarios.cuit_titular`).
// La conciliación reconoce la plata entre cuentas propias por el CUIT de la
// empresa, y hasta ahora lo sacaba solo de ARCA_CUIT del servidor. Los archivos
// del banco ya lo traen: el CSV del BSE ("CUIT Cuenta"), el resumen del Galicia
// ("CUIT del Responsable Impositivo") y el listado a pedido del BSE ("CUIL").
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("extractos_bancarios");
  if (!cols.cuit_titular) {
    await queryInterface.addColumn("extractos_bancarios", "cuit_titular", { type: Sequelize.STRING(11), allowNull: true });
    console.log("   ✅ extractos_bancarios.cuit_titular");
  }
}

export async function down() {}
