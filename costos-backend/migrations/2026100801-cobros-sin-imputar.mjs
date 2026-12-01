// Cobros de certificados sin obra asignada (pedido de un socio, 08/10/2026): la
// contadora ve en el extracto una transferencia del Gobierno o de la
// Municipalidad y todavía no sabe de qué obra es. Se carga como cobro sin
// imputar —ya es plata que entró— y después se imputa a uno o varios
// certificados o anticipos (certificados.cobro_sin_imputar_id,
// anticipos_obra.cobro_sin_imputar_id). Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tablas.includes("cobros_sin_imputar")) {
    await queryInterface.createTable("cobros_sin_imputar", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      fecha: { type: Sequelize.DATEONLY, allowNull: false },
      importe: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      pagador: { type: Sequelize.STRING(150), allowNull: true },
      referencia: { type: Sequelize.STRING(120), allowNull: true },
      observaciones: { type: Sequelize.TEXT, allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });
    console.log("   ✅ cobros_sin_imputar");
  }
  for (const tabla of ["certificados", "anticipos_obra"]) {
    const cols = await queryInterface.describeTable(tabla);
    if (!cols.cobro_sin_imputar_id) {
      await queryInterface.addColumn(tabla, "cobro_sin_imputar_id", { type: Sequelize.INTEGER, allowNull: true });
      console.log(`   ✅ ${tabla}.cobro_sin_imputar_id`);
    }
  }
}

export async function down() {}
