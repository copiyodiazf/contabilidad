// Compensar en Deudas y créditos (`cancelaciones_relacionadas.compensa_con_id`).
// Lo pidió la contadora de MDF el 27/11/2026: deudas de julio con Falube que
// ya estaban pagas no se podían dar por canceladas sin cargar plata otra vez.
// Una compensación cancela lo que le debemos contra lo que nos debe, sin plata:
// son dos movimientos que se apuntan entre sí y no entran al flujo de caja.
// La tabla la crea sync() en una base nueva; en las que ya la tienen falta la
// columna. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tablas.includes("cancelaciones_relacionadas")) return;
  const cols = await queryInterface.describeTable("cancelaciones_relacionadas");
  if (!cols.compensa_con_id) {
    await queryInterface.addColumn("cancelaciones_relacionadas", "compensa_con_id", { type: Sequelize.INTEGER, allowNull: true });
    console.log("   ✅ cancelaciones_relacionadas.compensa_con_id");
  }
}

export async function down() {}
