// Un gasto de casa central también se puede repartir: dentro de una factura,
// una parte queda como gasto de estructura (se prorratea entre las obras
// activas, como siempre) y el resto se asigna directo a una o más obras.
// Ver utils/repartoGasto.js.
//
// Las filas van en la misma tabla que el reparto de obra (gasto_obras), con
// gasto_admin_id en vez de gasto_id. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());

  if (tablas.includes("gasto_obras")) {
    const cols = await qi.describeTable("gasto_obras");
    if (!cols.gasto_admin_id) {
      await qi.addColumn("gasto_obras", "gasto_admin_id", { type: Sequelize.INTEGER, allowNull: true });
      await qi.addIndex("gasto_obras", ["gasto_admin_id"]);
      console.log("   ✅ gasto_obras.gasto_admin_id");
    }
    if (cols.gasto_id && cols.gasto_id.allowNull === false) {
      await qi.changeColumn("gasto_obras", "gasto_id", { type: Sequelize.INTEGER, allowNull: true });
      console.log("   ✅ gasto_obras.gasto_id acepta vacío (filas de oficina)");
    }
  }

  if (tablas.includes("gastos_administrativos")) {
    const cols = await qi.describeTable("gastos_administrativos");
    if (!cols.reparto_multiple) {
      await qi.addColumn("gastos_administrativos", "reparto_multiple", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });
      console.log("   ✅ gastos_administrativos.reparto_multiple");
    }
  }
}

export async function down() {}
