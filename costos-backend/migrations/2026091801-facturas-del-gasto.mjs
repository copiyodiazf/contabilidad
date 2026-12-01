// Un gasto puede tener varias facturas.
//
// El caso que lo pidió: una compra de materiales de una misma nota de pedido
// que el proveedor facturó en dos comprobantes, y se pagó con cheques por el
// total. Hasta ahora había que cargarla como dos gastos y partir los cheques
// entre ellos, que no es lo que pasó.
//
// Cada gasto que ya existe pasa a tener UNA factura con lo que tenía cargado
// (número, tipo, alícuota, neto e IVA). El gasto conserva esos campos como
// resumen, así nada de lo que ya se ve cambia. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tablas = await queryInterface.showAllTables();
  const existe = tablas.map((t) => (typeof t === "string" ? t : t.tableName)).includes("facturas_gasto");

  if (!existe) {
    await queryInterface.createTable("facturas_gasto", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      gasto_id: { type: Sequelize.INTEGER, allowNull: true },
      gasto_admin_id: { type: Sequelize.INTEGER, allowNull: true },
      nro_comprobante: { type: Sequelize.STRING, allowNull: true },
      fecha: { type: Sequelize.DATEONLY, allowNull: true },
      tipo_comprobante: { type: Sequelize.STRING(20), allowNull: true },
      alicuota_iva: { type: Sequelize.DECIMAL(5, 2), allowNull: true },
      monto_total: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      neto_gravado: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
      iva: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      iva_origen: { type: Sequelize.STRING(10), allowNull: true },
      orden: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("facturas_gasto", ["gasto_id"], { name: "facturas_gasto_gasto" });
    await queryInterface.addIndex("facturas_gasto", ["gasto_admin_id"], { name: "facturas_gasto_admin" });
    console.log("   ✅ facturas_gasto");
  }

  // Cada comprobante de ARCA se cruza contra UNA factura: si el gasto tiene
  // dos, cada una tiene su comprobante.
  const cols = await queryInterface.describeTable("comprobantes_arca");
  if (!cols.factura_id) {
    await queryInterface.addColumn("comprobantes_arca", "factura_id", { type: Sequelize.INTEGER, allowNull: true });
    console.log("   ✅ comprobantes_arca.factura_id");
  }

  const sql = queryInterface.sequelize;
  const [[ya]] = await sql.query("SELECT COUNT(*) n FROM facturas_gasto");
  if (Number(ya.n) > 0) return;

  // Lo que ya está cargado: una factura por gasto que tenga algo que guardar.
  await sql.query(`
    INSERT INTO facturas_gasto
      (gasto_id, nro_comprobante, fecha, tipo_comprobante, alicuota_iva, monto_total,
       neto_gravado, iva, iva_origen, orden, createdAt, updatedAt)
    SELECT g.id, g.nro_comprobante, g.fecha, g.tipo_comprobante, g.alicuota_iva, g.monto_total,
           g.neto_gravado, g.iva, g.iva_origen, 0, NOW(), NOW()
      FROM gastos g
     WHERE g.deletedAt IS NULL
       AND (g.nro_comprobante IS NOT NULL OR g.tipo_comprobante IS NOT NULL)
  `);
  await sql.query(`
    INSERT INTO facturas_gasto
      (gasto_admin_id, nro_comprobante, fecha, tipo_comprobante, alicuota_iva, monto_total,
       neto_gravado, iva, iva_origen, orden, createdAt, updatedAt)
    SELECT g.id, g.nro_comprobante, g.fecha, g.tipo_comprobante, g.alicuota_iva, g.monto,
           g.neto_gravado, g.iva, g.iva_origen, 0, NOW(), NOW()
      FROM gastos_administrativos g
     WHERE g.deletedAt IS NULL
       AND (g.nro_comprobante IS NOT NULL OR g.tipo_comprobante IS NOT NULL)
  `);
  const [[r]] = await sql.query("SELECT COUNT(*) n FROM facturas_gasto");
  console.log(`   ✅ ${r.n} factura(s) tomadas de los gastos que ya estaban`);
}

export async function down({ queryInterface }) {
  await queryInterface.dropTable("facturas_gasto");
}
