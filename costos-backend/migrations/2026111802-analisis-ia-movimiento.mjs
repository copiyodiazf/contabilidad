// Lo que dijo la IA de un movimiento del banco que quedó sin propuesta
// (`movimientos_bancarios.analisis_ia`, utils/conciliacionIA.js): qué es, dónde
// se carga y por qué. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("movimientos_bancarios");
  if (!cols.analisis_ia) {
    await queryInterface.addColumn("movimientos_bancarios", "analisis_ia", { type: Sequelize.JSON, allowNull: true });
    console.log("   ✅ movimientos_bancarios.analisis_ia");
  }
}

export async function down() {}
