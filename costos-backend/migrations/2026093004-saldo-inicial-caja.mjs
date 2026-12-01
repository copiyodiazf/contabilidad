
// El saldo de caja al empezar cada año. Ver models/SaldoInicialCaja.js.
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());
  if (tablas.includes("saldos_iniciales_caja")) return;

  await qi.createTable("saldos_iniciales_caja", {
    id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
    anio: { type: Sequelize.INTEGER, allowNull: false, unique: true },
    importe: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
    observaciones: { type: Sequelize.STRING(300), allowNull: true },
    creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
    createdAt: { type: Sequelize.DATE, allowNull: false },
    updatedAt: { type: Sequelize.DATE, allowNull: false },
  });
  console.log("   ✅ saldos_iniciales_caja");
}

export async function down() {}
