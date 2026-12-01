// Facturas a nombre de la empresa por un gasto de otra empresa: solo cuenta el
// IVA. Ver models/FacturaOtraEmpresa.js.
//   - facturas_otra_empresa
//   - comprobantes_arca.factura_otra_empresa_id: el cruce contra ARCA.
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());

  if (!tablas.includes("facturas_otra_empresa")) {
    await qi.createTable("facturas_otra_empresa", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      cuenta_id: { type: Sequelize.INTEGER, allowNull: false },
      fecha: { type: Sequelize.DATEONLY, allowNull: false },
      proveedor: { type: Sequelize.STRING, allowNull: true },
      cuit: { type: Sequelize.STRING(20), allowNull: true },
      clase: { type: Sequelize.ENUM("factura", "nota_debito", "nota_credito"), allowNull: false, defaultValue: "factura" },
      tipo_comprobante: { type: Sequelize.STRING(20), allowNull: false },
      nro_comprobante: { type: Sequelize.STRING(40), allowNull: true },
      alicuota_iva: { type: Sequelize.DECIMAL(5, 2), allowNull: true },
      monto_total: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      no_gravado: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      neto_gravado: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
      iva: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      iva_origen: { type: Sequelize.STRING(20), allowNull: true },
      descripcion: { type: Sequelize.STRING(300), allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });
    console.log("   ✅ facturas_otra_empresa");
  }

  if (tablas.includes("comprobantes_arca")) {
    const cols = await qi.describeTable("comprobantes_arca");
    if (!cols.factura_otra_empresa_id) {
      await qi.addColumn("comprobantes_arca", "factura_otra_empresa_id", { type: Sequelize.INTEGER, allowNull: true });
      console.log("   ✅ comprobantes_arca.factura_otra_empresa_id");
    }
  }
}

export async function down() {}
