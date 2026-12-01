// El fondo de reparo que se cobra aparte va siempre atado al certificado cuyo
// fondo se devuelve (pedido de un socio, 21/10/2026): `certificado_origen_id`. Antes
// el número se escribía a mano y podía no ser de ningún certificado de la obra.
// Los que ya estaban se vinculan con el certificado de su mismo número en la obra
// (en producción no había ninguno cargado aparte). Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("certificados");
  if (!cols.certificado_origen_id) {
    await queryInterface.addColumn("certificados", "certificado_origen_id", { type: Sequelize.INTEGER, allowNull: true });
    console.log("   ✅ certificados.certificado_origen_id");
  }
  const vivo = cols.deletedAt ? "AND c.deletedAt IS NULL" : "";
  const [r] = await queryInterface.sequelize.query(`
    UPDATE certificados d
      JOIN certificados c ON c.obra_id = d.obra_id AND c.tipo <> 'devolucion_fondo_reparo' AND TRIM(c.numero) = TRIM(d.numero) ${vivo}
       SET d.certificado_origen_id = c.id
     WHERE d.tipo = 'devolucion_fondo_reparo' AND d.certificado_origen_id IS NULL`);
  if (r?.affectedRows) console.log(`   ✅ ${r.affectedRows} fondo(s) de reparo vinculados a su certificado`);
}

export async function down() {}
