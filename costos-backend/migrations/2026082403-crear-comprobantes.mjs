// Tabla única de comprobantes para gastos de obra, gastos administrativos y
// certificados, con varios archivos por movimiento.
//
// Antes el comprobante vivía en columnas de `gastos` (comprobante_nombre/url/
// public_id/resource_type): un solo archivo, y solo para gastos de obra. No se
// podía adjuntar la factura de luz de un gasto administrativo, ni el respaldo
// de un certificado, ni factura + remito de una misma compra.
//
// Los comprobantes que ya estaban cargados se copian a la tabla nueva. Las
// columnas viejas de `gastos` NO se borran: quedan como respaldo por si hay que
// volver atrás (el código ya no las usa).
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tablas = await queryInterface.showAllTables();
  const existe = tablas.map((t) => (typeof t === "string" ? t : t.tableName)).includes("comprobantes");

  if (!existe) {
    await queryInterface.createTable("comprobantes", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      gasto_id: { type: Sequelize.INTEGER, allowNull: true },
      gasto_admin_id: { type: Sequelize.INTEGER, allowNull: true },
      certificado_id: { type: Sequelize.INTEGER, allowNull: true },
      tipo: {
        type: Sequelize.ENUM("factura", "remito", "recibo", "certificado", "orden_pago", "otro"),
        allowNull: false,
        defaultValue: "otro",
      },
      nombre: { type: Sequelize.STRING, allowNull: false },
      url: { type: Sequelize.STRING(500), allowNull: false },
      public_id: { type: Sequelize.STRING, allowNull: true },
      resource_type: { type: Sequelize.STRING, allowNull: true },
      subido_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });

    await queryInterface.addIndex("comprobantes", ["gasto_id"]);
    await queryInterface.addIndex("comprobantes", ["gasto_admin_id"]);
    await queryInterface.addIndex("comprobantes", ["certificado_id"]);
  }

  // Copiar los comprobantes viejos de `gastos` (solo los que todavía no se copiaron).
  const colsGastos = await queryInterface.describeTable("gastos");
  if (colsGastos.comprobante_url) {
    await queryInterface.sequelize.query(`
      INSERT INTO comprobantes
        (gasto_id, tipo, nombre, url, public_id, resource_type, subido_por_id, createdAt, updatedAt)
      SELECT
        g.id,
        'otro',
        COALESCE(NULLIF(g.comprobante_nombre, ''), 'comprobante'),
        g.comprobante_url,
        g.comprobante_public_id,
        g.comprobante_resource_type,
        g.creado_por_id,
        COALESCE(g.createdAt, NOW()),
        NOW()
      FROM gastos g
      WHERE g.comprobante_url IS NOT NULL
        AND g.comprobante_url <> ''
        AND NOT EXISTS (
          SELECT 1 FROM comprobantes c WHERE c.gasto_id = g.id AND c.url = g.comprobante_url
        )
    `);
  }
}

export async function down({ queryInterface }) {
  const tablas = await queryInterface.showAllTables();
  const existe = tablas.map((t) => (typeof t === "string" ? t : t.tableName)).includes("comprobantes");
  // Los comprobantes viejos siguen en las columnas de `gastos`, así que
  // volver atrás no pierde los que ya estaban antes de esta migración.
  if (existe) await queryInterface.dropTable("comprobantes");
}
