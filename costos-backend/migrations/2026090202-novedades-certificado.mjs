// Novedades de certificados: lo que deja el aviso de certificaciones para que
// la pantalla pueda preguntar "llegó el certificado 2 de Jardín 12, ¿lo
// facturás?".
//
// Es una tabla y no un cálculo al vuelo porque la pregunta necesita memoria:
// un certificado sin factura puede llevar tres meses ahí porque alguien
// decidió no facturarlo, y eso no es una novedad. Lo que es novedad es que
// llegó algo desde la última vez que alguien miró.
//
// Idempotente.

const nombresDe = (tablas) => tablas.map((t) => (typeof t === "string" ? t : t.tableName));

export async function up({ queryInterface, Sequelize }) {
  const tablas = nombresDe(await queryInterface.showAllTables());
  if (tablas.includes("novedades_certificado")) return;

  await queryInterface.createTable("novedades_certificado", {
    id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
    obra_id: { type: Sequelize.INTEGER, allowNull: false },
    certificado_id: { type: Sequelize.INTEGER, allowNull: true },
    // Copiados, no referenciados: la novedad tiene que poder decir de qué obra
    // habla aunque después se borre.
    obra_nombre: { type: Sequelize.STRING, allowNull: false },
    certificado_numero: { type: Sequelize.STRING, allowNull: true },
    evento: {
      type: Sequelize.ENUM("nuevo", "actualizado", "anulado", "atencion"),
      allowNull: false,
      defaultValue: "nuevo",
    },
    mensaje: { type: Sequelize.STRING(500), allowNull: false },
    requiere_atencion: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
    visto_at: { type: Sequelize.DATE, allowNull: true },
    visto_por_id: { type: Sequelize.INTEGER, allowNull: true },
    createdAt: { type: Sequelize.DATE, allowNull: false },
    updatedAt: { type: Sequelize.DATE, allowNull: false },
  });

  // La consulta de todos los días es "¿qué hay sin ver?".
  await queryInterface.addIndex("novedades_certificado", ["visto_at"], {
    name: "novedades_sin_ver",
  });
  // Un mismo certificado no genera dos veces la misma novedad sin ver: si el
  // aviso llega repetido, se actualiza la que ya está.
  await queryInterface.addIndex("novedades_certificado", ["certificado_id", "evento"], {
    name: "novedades_certificado_evento",
  });
  console.log("   ✅ novedades_certificado");
}

export async function down({ queryInterface }) {
  const tablas = nombresDe(await queryInterface.showAllTables());
  if (tablas.includes("novedades_certificado")) {
    await queryInterface.dropTable("novedades_certificado");
  }
}
