
// Documentos descontados: cheques a fecha futura que el banco paga hoy,
// quedándose con los intereses. Ver models/DocumentoDescontado.js.
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());
  if (tablas.includes("documentos_descontados")) return;

  await qi.createTable("documentos_descontados", {
    id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
    fecha: { type: Sequelize.DATEONLY, allowNull: false },
    cuenta_bancaria_id: { type: Sequelize.INTEGER, allowNull: true },
    numero: { type: Sequelize.STRING(50), allowNull: false },
    banco: { type: Sequelize.STRING(100), allowNull: true },
    librador: { type: Sequelize.STRING(150), allowNull: true },
    fecha_vencimiento: { type: Sequelize.DATEONLY, allowNull: false },
    importe: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
    importe_acreditado: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
    origen: { type: Sequelize.ENUM("certificado", "prestamo", "otro"), allowNull: false },
    certificado_id: { type: Sequelize.INTEGER, allowNull: true },
    cuenta_relacionada_id: { type: Sequelize.INTEGER, allowNull: true },
    concepto: { type: Sequelize.STRING(300), allowNull: true },
    obligacion_id: { type: Sequelize.INTEGER, allowNull: true },
    gasto_admin_id: { type: Sequelize.INTEGER, allowNull: true },
    certificado_estado_previo: { type: Sequelize.STRING(20), allowNull: true },
    certificado_cobro_previo: { type: Sequelize.DATEONLY, allowNull: true },
    observaciones: { type: Sequelize.TEXT, allowNull: true },
    creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
    createdAt: { type: Sequelize.DATE, allowNull: false },
    updatedAt: { type: Sequelize.DATE, allowNull: false },
  });
  await qi.addIndex("documentos_descontados", ["fecha"]);
  console.log("   ✅ documentos_descontados");
}

export async function down() {}
