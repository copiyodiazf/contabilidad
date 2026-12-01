// Repara columnas que el modelo declara pero que sync() nunca agregó a tablas
// existentes (deriva de esquema en la base de desarrollo). En una base nueva
// estas columnas se crean solas al hacer sync; acá se agregan si faltan.
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const obras = await queryInterface.describeTable("obras");
  if (!obras.fecha_activacion) {
    await queryInterface.addColumn("obras", "fecha_activacion", { type: Sequelize.DATEONLY, allowNull: true });
  }
  if (!obras.tipo) {
    await queryInterface.addColumn("obras", "tipo", { type: Sequelize.ENUM("muni", "provincia"), allowNull: true });
  }
  if (!obras.fondo_reparo_pct) {
    await queryInterface.addColumn("obras", "fondo_reparo_pct", { type: Sequelize.DECIMAL(5, 2), allowNull: false, defaultValue: 0 });
  }

  const cheques = await queryInterface.describeTable("cheques");
  if (!cheques.gasto_admin_id) {
    await queryInterface.addColumn("cheques", "gasto_admin_id", { type: Sequelize.INTEGER, allowNull: true });
  }
}

export async function down({ queryInterface }) {
  const obras = await queryInterface.describeTable("obras");
  if (obras.fondo_reparo_pct) await queryInterface.removeColumn("obras", "fondo_reparo_pct");
  if (obras.tipo) await queryInterface.removeColumn("obras", "tipo");
  if (obras.fecha_activacion) await queryInterface.removeColumn("obras", "fecha_activacion");

  const cheques = await queryInterface.describeTable("cheques");
  if (cheques.gasto_admin_id) await queryInterface.removeColumn("cheques", "gasto_admin_id");
}
