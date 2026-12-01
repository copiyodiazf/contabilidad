// El motivo de cada corrección o borrado (`registro_cambios.motivo`). Lo pidieron
// las contadoras el 23/11/2026: corregir, anular o borrar un registro pide decir
// por qué (utils/motivo.js), y el registro de cambios lo guarda con lo demás.
// La tabla la crea sync() en una base nueva; en las que ya la tienen falta la
// columna. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tablas.includes("registro_cambios")) return;
  const cols = await queryInterface.describeTable("registro_cambios");
  if (!cols.motivo) {
    await queryInterface.addColumn("registro_cambios", "motivo", { type: Sequelize.STRING(500), allowNull: true });
    console.log("   ✅ registro_cambios.motivo");
  }
}

export async function down() {}
