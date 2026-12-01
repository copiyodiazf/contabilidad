// Agrega la columna `deletedAt` a las tablas financieras para habilitar el
// soft-delete (paranoid) de Sequelize: borrar deja de ser definitivo — el
// registro se marca con fecha de borrado y se puede restaurar. Idempotente.

const TABLAS = ["gastos", "gastos_administrativos", "cheques", "certificados", "obras"];

export async function up({ queryInterface, Sequelize }) {
  for (const tabla of TABLAS) {
    const cols = await queryInterface.describeTable(tabla);
    if (!cols.deletedAt) {
      await queryInterface.addColumn(tabla, "deletedAt", {
        type: Sequelize.DATE,
        allowNull: true,
      });
    }
  }
}

export async function down({ queryInterface }) {
  for (const tabla of TABLAS) {
    const cols = await queryInterface.describeTable(tabla);
    if (cols.deletedAt) {
      await queryInterface.removeColumn(tabla, "deletedAt");
    }
  }
}
