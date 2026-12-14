// El seguro del personal se reparte por CANTIDAD DE PERSONAS, y ahora la
// cantidad se guarda (pedido de Aylen, Falube, 14/12/2026): en un mes hay
// varios pagos a la aseguradora porque se van sumando obreros, y la nómina del
// mes en Seguros muestra cuántos cubre cada pago en cada obra.
//   - gasto_obras.personas: cuántas personas de esa obra (u otra empresa) cubre el pago;
//   - gastos_administrativos.personas_oficina: las de la oficina, el galpón y los
//     supervisores, que no tienen fila (lo que no va a ninguna obra es oficina).
// Un reparto por importe deja las dos en null. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  const agregar = async (tabla, columna) => {
    if (!tablas.includes(tabla)) return;
    const cols = await queryInterface.describeTable(tabla);
    if (cols[columna]) return;
    await queryInterface.addColumn(tabla, columna, { type: Sequelize.INTEGER, allowNull: true });
    console.log(`   ✅ ${tabla}.${columna}`);
  };
  await agregar("gasto_obras", "personas");
  await agregar("gastos_administrativos", "personas_oficina");
}

export async function down() {}
