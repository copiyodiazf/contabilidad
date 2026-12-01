// Un cheque que paga varias facturas.
//
// Cada gasto guarda SU parte del cheque (su propia fila, con el importe de esa
// factura): así el monto de cada gasto y el costo de cada obra siguen bien.
// Las filas del mismo cheque físico comparten `grupo_id` (el id de la primera),
// y con eso el sistema lo muestra como UN cheque por el total: en la pantalla
// de cheques, en el aviso de WhatsApp y en la conciliación contra el banco.
//
// null = el cheque paga una sola factura (todo lo que ya existe). Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("cheques");
  if (cols.grupo_id) return;
  await queryInterface.addColumn("cheques", "grupo_id", { type: Sequelize.INTEGER, allowNull: true });
  await queryInterface.addIndex("cheques", ["grupo_id"], { name: "cheques_grupo_id" });
  console.log("   ✅ cheques.grupo_id");
}

export async function down({ queryInterface }) {
  const cols = await queryInterface.describeTable("cheques");
  if (!cols.grupo_id) return;
  await queryInterface.removeIndex("cheques", "cheques_grupo_id");
  await queryInterface.removeColumn("cheques", "grupo_id");
}
