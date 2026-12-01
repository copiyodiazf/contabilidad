// Los ingresos funcionan igual que los gastos: rubro y, adentro, conceptos.
//
// Hasta ahora un "otro ingreso" (el banco que reintegra comisiones, intereses)
// se cargaba solo con un rubro, y los rubros de ingreso vivían mezclados con
// los de gastos: en la carga de un gasto de oficina se ofrecía "Devolución de
// comisiones bancarias" como si fuera un gasto, y el catálogo lo mostraba como
// "inversión". Ahora:
//   - los rubros de ingreso tienen destino "ingreso" (el que los separa de los
//     gastos en el catálogo y en los formularios);
//   - el movimiento de fondos guarda también el concepto, como un gasto.
//
// Idempotente: revisa la columna antes de agregarla, y marcar el destino de un
// rubro que ya lo tiene no cambia nada.

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());

  if (tablas.includes("movimientos_fondos")) {
    const cols = await qi.describeTable("movimientos_fondos");
    if (!cols.concepto_id) {
      await qi.addColumn("movimientos_fondos", "concepto_id", { type: Sequelize.INTEGER, allowNull: true });
      console.log("   ✅ movimientos_fondos.concepto_id");
    }
  }

  if (tablas.includes("rubros_flujo")) {
    const [r] = await qi.sequelize.query(
      "UPDATE rubros_flujo SET destino = 'ingreso' WHERE naturaleza = 'ingreso' AND destino <> 'ingreso'"
    );
    const n = r?.affectedRows ?? r?.changedRows ?? 0;
    if (n) console.log(`   ✅ ${n} rubro(s) de ingreso separados de los de gastos`);
  }
}

export async function down() {}
