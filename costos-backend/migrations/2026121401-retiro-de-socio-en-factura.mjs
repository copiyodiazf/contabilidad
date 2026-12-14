// Una factura de un gasto (o una parte) puede ir a un RETIRO DE SOCIO
// (`socio_id` en gasto_obras y en facturas_gasto). Lo pidió Falube el
// 14/12/2026: compraron materiales en varias facturas pagadas con un solo
// cheque, y una de las facturas es material que se llevó un socio. Esa parte
// no es costo de la empresa: es un retiro del socio (utils/repartoGasto.js,
// sincronizarRetirosDelReparto). Idempotente: sync() crea las columnas en una
// base nueva; en las que ya tienen las tablas, falta agregarlas.

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  for (const tabla of ["gasto_obras", "facturas_gasto"]) {
    if (!tablas.includes(tabla)) continue;
    const cols = await queryInterface.describeTable(tabla);
    if (!cols.socio_id) {
      await queryInterface.addColumn(tabla, "socio_id", { type: Sequelize.INTEGER, allowNull: true });
      console.log(`   ✅ ${tabla}.socio_id`);
    }
  }
}

export async function down() {}
