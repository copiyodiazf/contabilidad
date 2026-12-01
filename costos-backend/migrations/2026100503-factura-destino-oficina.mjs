// Cada factura de un gasto dice a dónde va, también "la oficina", con su
// propio rubro (pedido de un socio, 05/10/2026). Se carga desde cualquier lado:
// una obra, casa central o Gastos → Materiales.
//   facturas_gasto.oficina          la factura va entera a la oficina
//   facturas_gasto.rubro_flujo_id   el rubro de la parte de la oficina (vacío: el del gasto)
//   facturas_gasto.concepto_id
//   gasto_obras.oficina             la parte de un gasto de OBRA que va a la
//                                   oficina: es estructura y se prorratea
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const agregar = async (tabla, nombre, def) => {
    const cols = await queryInterface.describeTable(tabla);
    if (cols[nombre]) return;
    await queryInterface.addColumn(tabla, nombre, def);
    console.log(`   ✅ ${tabla}.${nombre}`);
  };
  await agregar("facturas_gasto", "oficina", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });
  await agregar("facturas_gasto", "rubro_flujo_id", { type: Sequelize.INTEGER, allowNull: true });
  await agregar("facturas_gasto", "concepto_id", { type: Sequelize.INTEGER, allowNull: true });
  await agregar("gasto_obras", "oficina", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });
}

export async function down() {}
