// La conciliación engancha un movimiento del banco con más de un destino (un
// débito que paga varios gastos) y con más tipos de destino (socios,
// inversiones, cobros, certificados…), y el lote del banco engancha muchos
// movimientos a un mismo gasto (el total del mes). Para eso, la tabla de
// enganches. Además, el PDF del banco que se lee por columnas, sin IA, se anota
// como origen "pdf". Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tablas.includes("movimientos_bancarios_enganches")) {
    await queryInterface.createTable("movimientos_bancarios_enganches", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      movimiento_id: { type: Sequelize.INTEGER, allowNull: false },
      tipo: { type: Sequelize.STRING(20), allowNull: false },
      destino_id: { type: Sequelize.INTEGER, allowNull: false },
      importe: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("movimientos_bancarios_enganches", ["movimiento_id"]);
    await queryInterface.addIndex("movimientos_bancarios_enganches", ["tipo", "destino_id"]);
    console.log("   ✅ movimientos_bancarios_enganches");
  }

  // Lo que ya estaba conciliado pasa a la tabla nueva (un enganche por movimiento).
  const [sinPasar] = await queryInterface.sequelize.query(`
    SELECT m.id, m.importe, m.cheque_id, m.gasto_id, m.gasto_admin_id FROM movimientos_bancarios m
    WHERE m.estado = 'conciliado' AND m.deletedAt IS NULL
      AND NOT EXISTS (SELECT 1 FROM movimientos_bancarios_enganches e WHERE e.movimiento_id = m.id)`);
  for (const m of sinPasar) {
    const [tipo, destino] = m.cheque_id ? ["cheque", m.cheque_id] : m.gasto_id ? ["gasto", m.gasto_id] : m.gasto_admin_id ? ["gasto_admin", m.gasto_admin_id] : [null, null];
    if (!tipo) continue;
    await queryInterface.sequelize.query(
      `INSERT INTO movimientos_bancarios_enganches (movimiento_id, tipo, destino_id, importe, createdAt, updatedAt) VALUES (?, ?, ?, ?, NOW(), NOW())`,
      { replacements: [m.id, tipo, destino, Math.abs(Number(m.importe))] }
    );
  }
  if (sinPasar.length) console.log(`   ✅ ${sinPasar.length} conciliación(es) pasadas a la tabla de enganches`);

  const cols = await queryInterface.describeTable("extractos_bancarios");
  if (cols.origen_parseo && !/'pdf'/.test(cols.origen_parseo.type)) {
    await queryInterface.changeColumn("extractos_bancarios", "origen_parseo", {
      type: Sequelize.ENUM("planilla", "claude", "pdf"), allowNull: false, defaultValue: "planilla",
    });
    console.log("   ✅ extractos_bancarios.origen_parseo acepta 'pdf'");
  }
}

export async function down() {}
