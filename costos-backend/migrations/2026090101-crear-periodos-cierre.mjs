// Cierre de períodos contables.
//
// Un mes cerrado es un mes que ya se informó: sus números no se tocan más.
// Hasta ahora cualquiera podía editar un gasto de un mes ya presentado y el
// informe de la contadora dejaba de coincidir con el sistema sin que nadie se
// enterara.
//
// La fila no se borra al reabrir: pasa a estado "abierto" guardando quién y
// por qué. Reabrir un mes ya informado es justo lo que después hay que poder
// explicar.
// Idempotente.

const nombresDe = (tablas) => tablas.map((t) => (typeof t === "string" ? t : t.tableName));

export async function up({ queryInterface, Sequelize }) {
  const tablas = nombresDe(await queryInterface.showAllTables());
  if (tablas.includes("periodos_cierre")) return;

  await queryInterface.createTable("periodos_cierre", {
    id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
    anio: { type: Sequelize.INTEGER, allowNull: false },
    mes: { type: Sequelize.INTEGER, allowNull: false },
    estado: {
      type: Sequelize.ENUM("cerrado", "abierto"),
      allowNull: false,
      defaultValue: "cerrado",
    },
    cerrado_por_id: { type: Sequelize.INTEGER, allowNull: true },
    cerrado_at: { type: Sequelize.DATE, allowNull: true },
    observaciones: { type: Sequelize.TEXT, allowNull: true },
    reabierto_por_id: { type: Sequelize.INTEGER, allowNull: true },
    reabierto_at: { type: Sequelize.DATE, allowNull: true },
    motivo_reapertura: { type: Sequelize.TEXT, allowNull: true },
    createdAt: { type: Sequelize.DATE, allowNull: false },
    updatedAt: { type: Sequelize.DATE, allowNull: false },
  });

  // Un mes no puede estar cerrado dos veces.
  await queryInterface.addIndex("periodos_cierre", ["anio", "mes"], {
    unique: true,
    name: "periodos_cierre_anio_mes",
  });

  console.log("   ✅ tabla periodos_cierre");
}

export async function down({ queryInterface }) {
  const tablas = nombresDe(await queryInterface.showAllTables());
  if (tablas.includes("periodos_cierre")) await queryInterface.dropTable("periodos_cierre");
}
