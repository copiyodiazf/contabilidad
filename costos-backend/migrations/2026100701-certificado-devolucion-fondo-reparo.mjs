// De lo cobrado de un certificado, cuánto fue devolución del fondo de reparo
// (Jardín 12, 07/10/2026): la Municipalidad paga cada certificado en dos
// transferencias el mismo día, el cobro y la devolución del fondo de reparo.
// El certificado se sigue cargando por el total que entró; esto solo dice
// cómo se compone, para que el flujo de caja lo pueda abrir.
// null = no hubo devolución. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("certificados");
  if (cols.devolucion_fondo_reparo) return;
  await queryInterface.addColumn("certificados", "devolucion_fondo_reparo", { type: Sequelize.DECIMAL(15, 2), allowNull: true });
  console.log("   ✅ certificados.devolucion_fondo_reparo");
}

export async function down() {}
