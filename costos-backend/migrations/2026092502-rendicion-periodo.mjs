// La rendición de caja cubre un período (desde–hasta), no una fecha: es el
// lapso en que el socio fue pagando los gastos del folio. Las que ya estaban
// toman su fecha como desde y hasta. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());
  if (!tablas.includes("rendiciones_caja")) return;
  const cols = await qi.describeTable("rendiciones_caja");
  for (const nombre of ["desde", "hasta"]) {
    if (cols[nombre]) continue;
    await qi.addColumn("rendiciones_caja", nombre, { type: Sequelize.DATEONLY, allowNull: true });
    console.log(`   ✅ rendiciones_caja.${nombre}`);
  }
  await qi.sequelize.query("UPDATE rendiciones_caja SET desde = fecha WHERE desde IS NULL");
  await qi.sequelize.query("UPDATE rendiciones_caja SET hasta = fecha WHERE hasta IS NULL");
}

export async function down() {}
