// El reparto de una nota de crédito entre obras va en negativo: le resta a la
// obra. Antes se guardaba en positivo y le sumaba (en Falube, una NC de
// Estación Ferretero cargaba de más a Parque de la Chacarera). Esto corrige
// lo ya guardado. Idempotente: -ABS deja en negativo lo que ya lo estaba.

export async function up({ queryInterface }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());
  if (!tablas.includes("gasto_obras") || !tablas.includes("facturas_gasto")) return;
  const [r] = await queryInterface.sequelize.query(`
    UPDATE gasto_obras go
    JOIN facturas_gasto f ON f.id = go.factura_gasto_id
    SET go.importe = -ABS(go.importe)
    WHERE f.clase = 'nota_credito' AND go.importe > 0
  `);
  const n = r?.affectedRows ?? r?.changedRows ?? 0;
  if (n) console.log(`   ✅ reparto de notas de crédito en negativo: ${n} fila(s)`);
}

export async function down() {}
