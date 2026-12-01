// Dar de baja a un usuario en vez de borrarlo.
//
// Borrarlo era peligroso: sus notas de pedido se borraban en cascada, y en
// todo lo demás —cada gasto que cargó, cada período que cerró, cada asiento
// que confirmó— se perdía quién lo había hecho. Dado de baja no puede entrar,
// pero la historia queda como estaba.
//
// Idempotente: revisa si las columnas ya están.

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());
  if (!tablas.includes("usuarios")) return;
  const cols = await qi.describeTable("usuarios");
  if (!cols.activo) {
    await qi.addColumn("usuarios", "activo", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true });
    console.log("   ✅ usuarios.activo");
  }
  if (!cols.dado_de_baja_at) {
    await qi.addColumn("usuarios", "dado_de_baja_at", { type: Sequelize.DATE, allowNull: true });
    console.log("   ✅ usuarios.dado_de_baja_at");
  }
}

export async function down() {}
