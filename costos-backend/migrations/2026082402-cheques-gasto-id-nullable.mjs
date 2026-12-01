// `cheques.gasto_id` quedó NOT NULL en la base (viene de cuando el cheque solo
// podía colgar de un gasto de obra), aunque el modelo lo declara opcional desde
// que existen los cheques de gastos administrativos.
//
// Efecto: al guardar un cheque de gasto administrativo, gasto_id se insertaba
// como 0 y la foreign key contra `gastos` lo rechazaba. Es decir, los cheques de
// gastos administrativos nunca se pudieron guardar (la carga fallaba con un 500).
//
// Un cheque cuelga de un gasto de obra O de un gasto administrativo: las dos
// columnas tienen que poder ser NULL.
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const t = await queryInterface.describeTable("cheques");
  if (t.gasto_id && t.gasto_id.allowNull === false) {
    await queryInterface.changeColumn("cheques", "gasto_id", {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
  }
}

export async function down({ queryInterface, Sequelize }) {
  // No se revierte: volver a NOT NULL rompería los cheques de gastos
  // administrativos, que por diseño no tienen gasto_id.
}
