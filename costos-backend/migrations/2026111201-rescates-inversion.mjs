// Una inversión puede tener varios rescates (models/RescateInversion.js). La
// tabla `rescates_inversion` la crea sync(). Acá cada inversión que ya estaba
// cobrada pasa a tener su rescate final, con la fecha y el monto de siempre:
// ningún informe cambia. Los enganches de la conciliación que apuntaban a la
// inversión como "rescate" pasan a apuntar a ese rescate. Idempotente: no le
// agrega otro rescate a la inversión que ya tiene uno.

export async function up({ queryInterface }) {
  const q = (sql, replacements) => queryInterface.sequelize.query(sql, { replacements });
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tablas.includes("rescates_inversion")) {
    // sync() la crea antes de las migraciones; si no está, no hay dónde pasarlas.
    console.log("   ⚠️  rescates_inversion no existe todavía: se pasan en el próximo arranque");
    throw new Error("Falta la tabla rescates_inversion");
  }
  const [cobradas] = await q(`
    SELECT i.id, i.fecha_cancelacion, i.monto_cobrado, i.creado_por_id
      FROM inversiones_financieras i
     WHERE i.estado = 'cancelada' AND i.fecha_cancelacion IS NOT NULL AND i.deletedAt IS NULL
       AND NOT EXISTS (SELECT 1 FROM rescates_inversion r WHERE r.inversion_id = i.id)`);
  let enganches = 0;
  for (const i of cobradas) {
    const [id] = await q(`
      INSERT INTO rescates_inversion (inversion_id, fecha, monto, final, creado_por_id, createdAt, updatedAt)
      VALUES (:inv, :fecha, :monto, 1, :usuario, NOW(), NOW())`,
      { inv: i.id, fecha: i.fecha_cancelacion, monto: Number(i.monto_cobrado || 0), usuario: i.creado_por_id ?? null });
    if (tablas.includes("movimientos_bancarios_enganches")) {
      const [r] = await q(`UPDATE movimientos_bancarios_enganches SET destino_id = :rescate WHERE tipo = 'rescate' AND destino_id = :inv`,
        { rescate: id, inv: i.id });
      enganches += r?.affectedRows ?? 0;
    }
  }
  if (cobradas.length) console.log(`   ✅ ${cobradas.length} inversiones cobradas con su rescate final (${enganches} enganches de la conciliación)`);
}

export async function down() {}
