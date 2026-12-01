// Guarda en cada gasto administrativo la foto del reparto entre obras al
// momento de cargarlo: [{ obra_id, obra_nombre, pct }].
//
// Antes el prorrateo se recalculaba siempre con el monto de obra actual, así que
// cambiar el monto de una obra (redeterminación) o darla de baja reescribía el
// reparto de meses ya cerrados. Con la foto, lo pasado queda quieto.
//
// Los gastos anteriores a esta migración quedan con snapshot NULL y se siguen
// calculando al vuelo (mismo resultado que hoy). Se pueden congelar después con
// POST /api/gastos-admin/recalcular-prorrateo.
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const t = await queryInterface.describeTable("gastos_administrativos");
  if (!t.prorrateo_snapshot) {
    await queryInterface.addColumn("gastos_administrativos", "prorrateo_snapshot", {
      type: Sequelize.JSON,
      allowNull: true,
    });
  }
}

export async function down({ queryInterface }) {
  const t = await queryInterface.describeTable("gastos_administrativos");
  if (t.prorrateo_snapshot) {
    await queryInterface.removeColumn("gastos_administrativos", "prorrateo_snapshot");
  }
}
