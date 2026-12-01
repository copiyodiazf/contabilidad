// Gastos generales de obra: el cuarto tipo de gasto directo.
//
// El sistema tenía dos cajones y ninguno servía para esto:
//
//   · Gasto de obra (mano_obra / materiales / equipos) → va a una obra, pero
//     ninguna de las tres categorías describe un sellado de escribano.
//   · Gasto administrativo → SIEMPRE se prorratea entre todas las obras.
//
// Pero hay gastos que son administrativos por naturaleza y de UNA obra sola:
// el sellado, el timbrado y el escribano de la licitación de esa obra; el
// seguro del personal de esa obra; la póliza de caución de cada certificado;
// el combustible y la librería del pañolero de esa obra.
//
// Cargarlos como "materiales" ensucia el análisis de materiales. Cargarlos
// como administrativos es peor: se repartirían entre obras que no tienen nada
// que ver.
//
// Se resuelve como un cuarto tipo de gasto DE OBRA, no tocando el prorrateo.
// Así hereda todo lo que ya funciona —comprobantes, cheques, pagos, filtros,
// cierre de períodos— y entra al costo real y a la comparativa por el mismo
// camino que los otros tres.
// Idempotente.

const TIPOS = "'mano_obra','materiales','equipos','gastos_generales'";

export async function up({ queryInterface }) {
  const cols = await queryInterface.describeTable("gastos");
  if (cols.tipo && String(cols.tipo.type).includes("gastos_generales")) return;

  await queryInterface.sequelize.query(
    `ALTER TABLE gastos MODIFY COLUMN tipo ENUM(${TIPOS}) NOT NULL`
  );
  console.log("   ✅ gastos.tipo admite 'gastos_generales'");
}

export async function down({ queryInterface }) {
  // Volver atrás con gastos ya cargados de ese tipo los dejaría en un valor
  // que la columna no admite, así que primero hay que ver si hay alguno.
  const [[r]] = await queryInterface.sequelize.query(
    "SELECT COUNT(*) n FROM gastos WHERE tipo = 'gastos_generales'"
  );
  if (Number(r.n) > 0) {
    throw new Error(
      `Hay ${r.n} gasto(s) generales de obra cargados. Reclasificalos antes de revertir esta migración.`
    );
  }
  await queryInterface.sequelize.query(
    `ALTER TABLE gastos MODIFY COLUMN tipo ENUM('mano_obra','materiales','equipos') NOT NULL`
  );
}
