// Cuántos dólares salen en cada venta o uso (`rescates_inversion.cantidad`).
// Lo pidió la contadora de Falube el 25/11/2026: compran dólares, los guardan
// hasta que suba el cambio y después los usan, y quiere ver cuántos quedan
// (Dinero → Dólares, utils/dolares.js). El rescate guardaba solo los pesos.
// La tabla la crea sync() en una base nueva; en las que ya la tienen falta la
// columna. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tablas.includes("rescates_inversion")) return;
  const cols = await queryInterface.describeTable("rescates_inversion");
  if (!cols.cantidad) {
    await queryInterface.addColumn("rescates_inversion", "cantidad", { type: Sequelize.DECIMAL(18, 6), allowNull: true });
    console.log("   ✅ rescates_inversion.cantidad");
  }
}

export async function down() {}
