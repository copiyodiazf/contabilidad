// Intereses de los préstamos con otras empresas (utils/interesesPrestamos.js).
//   - tasa_interes_mensual: el % mensual del préstamo (capital)
//   - interes_de_id / interes_mes: la deuda o el crédito de intereses de un
//     mes, enganchada a su préstamo
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("obligaciones_relacionadas");
  const agregar = async (nombre, def) => {
    if (cols[nombre]) return;
    await queryInterface.addColumn("obligaciones_relacionadas", nombre, def);
    console.log(`   ✅ obligaciones_relacionadas.${nombre}`);
  };
  await agregar("tasa_interes_mensual", { type: Sequelize.DECIMAL(7, 4), allowNull: true });
  await agregar("interes_de_id", { type: Sequelize.INTEGER, allowNull: true });
  await agregar("interes_mes", { type: Sequelize.INTEGER, allowNull: true });
}

export async function down() {}
