// Agrega `fecha_desactivacion` a la tabla `obras`.
// Sirve para que el prorrateo de gastos administrativos sea reproducible en el
// tiempo: una obra participa del reparto SOLO entre su fecha_activacion y su
// fecha_desactivacion. Cerrar una obra ya no cambia los períodos pasados.
// Idempotente: si la columna ya existe (p. ej. creada por sync en una base
// nueva), no hace nada.

export async function up({ queryInterface, Sequelize }) {
  const tabla = await queryInterface.describeTable("obras");
  if (!tabla.fecha_desactivacion) {
    await queryInterface.addColumn("obras", "fecha_desactivacion", {
      type: Sequelize.DATEONLY,
      allowNull: true,
    });
  }
}

export async function down({ queryInterface }) {
  const tabla = await queryInterface.describeTable("obras");
  if (tabla.fecha_desactivacion) {
    await queryInterface.removeColumn("obras", "fecha_desactivacion");
  }
}
