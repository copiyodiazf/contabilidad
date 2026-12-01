// La caja en poder de una persona (utils/cajas.js): los pagos hechos desde ella
// (`pagos.caja_id`) y los cheques que se le dieron para ella (`cheques.caja_id`).
// Las tablas `cajas` y `movimientos_caja` las crea sync(). Idempotente.

export async function up({ queryInterface, Sequelize }) {
  for (const tabla of ["pagos", "cheques"]) {
    const cols = await queryInterface.describeTable(tabla);
    if (!cols.caja_id) {
      await queryInterface.addColumn(tabla, "caja_id", { type: Sequelize.INTEGER, allowNull: true });
      console.log(`   ✅ ${tabla}.caja_id`);
    }
  }
}

export async function down() {}
