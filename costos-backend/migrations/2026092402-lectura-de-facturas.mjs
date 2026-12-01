// La lectura de facturas con IA: la tabla con lo leído de cada archivo y la
// huella (sha256) en cada comprobante, para encontrar su lectura sin volver a
// pagarla. Ver models/LecturaComprobante.js y utils/lecturaFactura.js.
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());

  if (!tablas.includes("lecturas_comprobante")) {
    await qi.createTable("lecturas_comprobante", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      sha256: { type: Sequelize.STRING(64), allowNull: false, unique: true },
      datos: { type: Sequelize.TEXT("long"), allowNull: false },
      modelo: { type: Sequelize.STRING(60), allowNull: true },
      tokens_entrada: { type: Sequelize.INTEGER, allowNull: true },
      tokens_salida: { type: Sequelize.INTEGER, allowNull: true },
      costo_usd: { type: Sequelize.DECIMAL(10, 4), allowNull: true },
      leido_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    console.log("   ✅ lecturas_comprobante");
  }

  if (tablas.includes("comprobantes")) {
    const cols = await qi.describeTable("comprobantes");
    if (!cols.sha256) {
      await qi.addColumn("comprobantes", "sha256", { type: Sequelize.STRING(64), allowNull: true });
      await qi.addIndex("comprobantes", ["sha256"]);
      console.log("   ✅ comprobantes.sha256");
    }
  }
}

export async function down() {}
