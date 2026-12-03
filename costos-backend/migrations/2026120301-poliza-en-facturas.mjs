// La póliza de caución de cada factura (`facturas_gasto.poliza_*`).
//
// Lo pidieron las contadoras el 03/12/2026: las facturas de la aseguradora
// (Alba) llegan en lote, una por póliza, y cada una es de una obra y de uno de
// cuatro tipos: mantenimiento de oferta, ejecución de contrato, anticipo
// financiero o sustitución del fondo de reparo. Se cargan factura por factura,
// cada una a su obra, y queda el número de póliza, el endoso, la vigencia y la
// suma asegurada (Gastos → Seguros y pólizas → Pólizas de caución).
// La tabla la crea sync() en una base nueva; en las que ya la tienen faltan
// las columnas. Idempotente.

const COLUMNAS = {
  poliza_tipo: (S) => ({ type: S.STRING(30), allowNull: true }),
  poliza_numero: (S) => ({ type: S.STRING(40), allowNull: true }),
  poliza_endoso: (S) => ({ type: S.STRING(20), allowNull: true }),
  poliza_desde: (S) => ({ type: S.DATEONLY, allowNull: true }),
  poliza_hasta: (S) => ({ type: S.DATEONLY, allowNull: true }),
  poliza_suma_asegurada: (S) => ({ type: S.DECIMAL(15, 2), allowNull: true }),
};

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tablas.includes("facturas_gasto")) return;
  const cols = await queryInterface.describeTable("facturas_gasto");
  for (const [nombre, def] of Object.entries(COLUMNAS)) {
    if (cols[nombre]) continue;
    await queryInterface.addColumn("facturas_gasto", nombre, def(Sequelize));
    console.log(`   ✅ facturas_gasto.${nombre}`);
  }
}

export async function down() {}
