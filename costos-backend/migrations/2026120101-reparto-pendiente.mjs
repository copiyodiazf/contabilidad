// Un pago que todavía falta repartir entre las obras
// (`gastos_administrativos.reparto_pendiente`). Lo pidió la contadora de
// Falube el 01/12/2026 para los seguros: el seguro del personal se le paga
// todo junto a la misma aseguradora (Sura) y ella lo quiere registrar cuando
// sale y repartirlo después entre las obras (Gastos → Seguros, routes/seguros.js).
// Mientras está pendiente es un gasto de oficina como cualquiera.
// La tabla la crea sync() en una base nueva; en las que ya la tienen falta la
// columna. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tablas.includes("gastos_administrativos")) return;
  const cols = await queryInterface.describeTable("gastos_administrativos");
  if (!cols.reparto_pendiente) {
    await queryInterface.addColumn("gastos_administrativos", "reparto_pendiente", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });
    console.log("   ✅ gastos_administrativos.reparto_pendiente");
  }
}

export async function down() {}
