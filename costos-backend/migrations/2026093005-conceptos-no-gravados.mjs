// Lo que una factura suma SIN IVA: los impuestos al combustible de un ticket
// de nafta (ICL e IDC), el sellado provincial de una póliza, tasas y
// percepciones.
//
// Sin este dato el sistema dividía el total entero por 1,21 y le calculaba IVA
// a esos conceptos, que no lo llevan. En un ticket de YPF de $20.000 eran $527
// de crédito fiscal que no existían, y en una póliza de caución $164. El error
// iba siempre para el mismo lado: crédito de más.
//
// Idempotente: revisa si la columna ya está antes de agregarla.

const TABLAS = ["gastos", "gastos_administrativos", "facturas_gasto"];

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const existentes = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());

  for (const tabla of TABLAS) {
    if (!existentes.includes(tabla)) continue;
    const cols = await qi.describeTable(tabla);
    if (cols.no_gravado) continue;
    await qi.addColumn(tabla, "no_gravado", {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: false,
      defaultValue: 0,
      comment: "Lo que la factura suma sin IVA: impuestos al combustible, sellados, tasas, percepciones.",
    });
    console.log(`   ✅ ${tabla}.no_gravado`);
  }
}

export async function down() {}
