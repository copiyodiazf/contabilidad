// Período de sueldos y jornales: mensual o quincenal, y qué quincena.
//
// gastos y gastos_administrativos: periodo_tipo (mensual | quincenal) y
// quincena (1 = del 1 al 15, 2 = del 16 a fin de mes). Los gastos que generó
// la liquidación de quincena se completan con su período. Idempotente.

async function agregarSiFalta(qi, tabla, columna, def) {
  const cols = await qi.describeTable(tabla);
  if (!cols[columna]) {
    await qi.addColumn(tabla, columna, def);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  for (const t of ["gastos", "gastos_administrativos"]) {
    await agregarSiFalta(qi, t, "periodo_tipo", { type: Sequelize.STRING(10), allowNull: true });
    await agregarSiFalta(qi, t, "quincena", { type: Sequelize.INTEGER, allowNull: true });
  }
  const tablas = (await qi.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (tablas.includes("liquidaciones")) {
    await qi.sequelize.query(`
      UPDATE gastos g JOIN liquidaciones l ON l.gasto_id = g.id
         SET g.periodo = l.periodo, g.periodo_tipo = 'quincenal', g.quincena = l.quincena
       WHERE g.periodo_tipo IS NULL`);
  }
}

export async function down() {}
