// La devolución del fondo de reparo que se presenta y se cobra aparte
// (pedido de un socio, 08/10/2026). En Parque de la Chacarera el fondo de reparo
// del certificado 6 se presentó un mes después que el certificado y se cobra
// otro día: no es una parte del cobro (como en el Jardín 12, donde llegaban las
// dos transferencias juntas) y la contadora no tenía dónde cargarlo. Ahora un
// certificado tiene un tipo: "certificado" o "devolucion_fondo_reparo".
// Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("certificados");
  if (!cols.tipo) {
    await queryInterface.addColumn("certificados", "tipo", {
      type: Sequelize.STRING(30), allowNull: false, defaultValue: "certificado",
    });
    console.log("   ✅ certificados.tipo");
  }
}

export async function down() {}
