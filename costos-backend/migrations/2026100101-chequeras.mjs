// Las chequeras físicas de cada cuenta emisora. Ver models/Chequera.js.
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());
  if (tablas.includes("chequeras")) return;
  await queryInterface.createTable("chequeras", {
    id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
    cuenta_bancaria_id: { type: Sequelize.INTEGER, allowNull: false },
    desde: { type: Sequelize.BIGINT, allowNull: false },
    hasta: { type: Sequelize.BIGINT, allowNull: false },
    fecha_retiro: { type: Sequelize.DATEONLY, allowNull: true },
    activa: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
    observaciones: { type: Sequelize.STRING(300), allowNull: true },
    creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
    createdAt: { type: Sequelize.DATE, allowNull: false },
    updatedAt: { type: Sequelize.DATE, allowNull: false },
    deletedAt: { type: Sequelize.DATE, allowNull: true },
  });
  console.log("   ✅ chequeras");
}

export async function down() {}
