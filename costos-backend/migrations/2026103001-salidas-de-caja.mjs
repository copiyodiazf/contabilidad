// Lo que sale de la caja de un socio sin ser un gasto (utils/cajas.js): un
// retiro de un socio o un préstamo a un socio (`movimientos_socio.caja_id`) y un
// préstamo a otra empresa (`obligaciones_relacionadas.caja_id`). Idempotente.

export async function up({ queryInterface, Sequelize }) {
  for (const tabla of ["movimientos_socio", "obligaciones_relacionadas"]) {
    const cols = await queryInterface.describeTable(tabla);
    if (!cols.caja_id) {
      await queryInterface.addColumn(tabla, "caja_id", { type: Sequelize.INTEGER, allowNull: true });
      console.log(`   ✅ ${tabla}.caja_id`);
    }
  }
}

export async function down() {}
