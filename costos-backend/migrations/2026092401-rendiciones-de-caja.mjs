// Rendiciones de caja: el folio de gastos que pagó un socio y el cheque con
// que se le devuelve. Ver models/RendicionCaja.js y utils/rendiciones.js.
//
// La tabla nueva, y la columna rendicion_id en los pagos del socio (de qué
// rendición es el gasto) y en sus movimientos (gastos del folio y cheques).
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());

  if (!tablas.includes("rendiciones_caja")) {
    await qi.createTable("rendiciones_caja", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      numero: { type: Sequelize.INTEGER, allowNull: false, unique: true },
      socio_id: { type: Sequelize.INTEGER, allowNull: false },
      fecha: { type: Sequelize.DATEONLY, allowNull: false },
      observaciones: { type: Sequelize.STRING(300), allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await qi.addIndex("rendiciones_caja", ["socio_id"]);
    console.log("   ✅ rendiciones_caja");
  }

  for (const tabla of ["pagos", "movimientos_socio"]) {
    if (!tablas.includes(tabla)) continue;
    const cols = await qi.describeTable(tabla);
    if (cols.rendicion_id) continue;
    await qi.addColumn(tabla, "rendicion_id", { type: Sequelize.INTEGER, allowNull: true });
    await qi.addIndex(tabla, ["rendicion_id"]);
    console.log(`   ✅ ${tabla}.rendicion_id`);
  }
}

export async function down() {}
