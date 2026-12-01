// Notas de débito y de crédito entre los comprobantes de un gasto.
//
// Un proveedor que factura de más manda una nota de crédito; uno que cobra un
// flete o un ajuste aparte, una de débito. Van en la misma lista de facturas
// del gasto: la de débito suma y la de crédito resta, importe e IVA.
//
// Agrega facturas_gasto.clase (lo cargado queda como "factura"). Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tabla = await queryInterface.describeTable("facturas_gasto");
  if (!tabla.clase) {
    await queryInterface.addColumn("facturas_gasto", "clase", {
      type: Sequelize.STRING(20), allowNull: false, defaultValue: "factura",
    });
    console.log("   ✅ facturas_gasto.clase (factura / nota de débito / nota de crédito)");
  }
}

export async function down({ queryInterface }) {
  const tabla = await queryInterface.describeTable("facturas_gasto");
  if (tabla.clase) await queryInterface.removeColumn("facturas_gasto", "clase");
}
