// La tabla de lo que se configura desde la pantalla (models/Configuracion.js):
// la primera es a quién va el correo de cheques de los lunes. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (tablas.includes("configuracion")) return;
  await queryInterface.createTable("configuracion", {
    clave: { type: Sequelize.STRING(80), primaryKey: true },
    valor: { type: Sequelize.TEXT, allowNull: true },
    actualizado_por_id: { type: Sequelize.INTEGER, allowNull: true },
    createdAt: { type: Sequelize.DATE, allowNull: false },
    updatedAt: { type: Sequelize.DATE, allowNull: false },
  });
  console.log("   ✅ configuracion");
}

export async function down() {}
