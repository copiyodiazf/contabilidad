// Gastos administrativos de una obra.
//
// Un gasto administrativo puede ser de UNA obra (el gasto de certificado, el
// sellado de su licitación) y no de casa central: va entero a esa obra y no
// se prorratea. gastos.tipo acepta "administrativos". Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const gastos = await queryInterface.describeTable("gastos");
  if (!String(gastos.tipo?.type || "").includes("'administrativos'")) {
    await queryInterface.changeColumn("gastos", "tipo", {
      type: Sequelize.ENUM("mano_obra", "materiales", "equipos", "gastos_generales", "inversiones", "administrativos"),
      allowNull: false,
    });
    console.log('   ✅ gastos.tipo acepta "administrativos"');
  }
}

export async function down() {}
