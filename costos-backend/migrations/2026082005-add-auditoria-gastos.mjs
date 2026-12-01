// Auditoría de gastos: quién lo creó, quién lo editó por última vez y quién lo
// mandó a la papelera. Guarda el id del usuario (FK lógica a `usuarios`).
// Idempotente.

const COLS = ["creado_por_id", "editado_por_id", "eliminado_por_id"];

export async function up({ queryInterface, Sequelize }) {
  const t = await queryInterface.describeTable("gastos");
  for (const c of COLS) {
    if (!t[c]) {
      await queryInterface.addColumn("gastos", c, { type: Sequelize.INTEGER, allowNull: true });
    }
  }
}

export async function down({ queryInterface }) {
  const t = await queryInterface.describeTable("gastos");
  for (const c of COLS) {
    if (t[c]) await queryInterface.removeColumn("gastos", c);
  }
}
