// Agrega a `gastos` los campos que Cloudinary necesita para poder BORRAR un
// comprobante después de subirlo: el public_id y el resource_type
// ("image" para JPG/PNG/PDF, "raw" para Excel).
// `comprobante_url` pasa a guardar la URL completa de Cloudinary (secure_url)
// en vez de la ruta local /uploads/... — no requiere cambio de tipo.
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tabla = await queryInterface.describeTable("gastos");
  if (!tabla.comprobante_public_id) {
    await queryInterface.addColumn("gastos", "comprobante_public_id", {
      type: Sequelize.STRING,
      allowNull: true,
    });
  }
  if (!tabla.comprobante_resource_type) {
    await queryInterface.addColumn("gastos", "comprobante_resource_type", {
      type: Sequelize.STRING,
      allowNull: true,
    });
  }
}

export async function down({ queryInterface }) {
  const tabla = await queryInterface.describeTable("gastos");
  if (tabla.comprobante_public_id) {
    await queryInterface.removeColumn("gastos", "comprobante_public_id");
  }
  if (tabla.comprobante_resource_type) {
    await queryInterface.removeColumn("gastos", "comprobante_resource_type");
  }
}
