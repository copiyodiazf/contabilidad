// El anticipo de la obra pasa a cargarse cuando se cobra.
//
// Hasta ahora se calculaba (40% del contrato en obra municipal, 20% en
// provincial) y se daba por cobrado en `obras.fecha_cobro_anticipo`. Esa fecha
// la había completado una migración anterior copiando la de activación, así que
// en muchas obras el "cobro" no lo cargó nadie: es la fecha en que arrancó.
//
// Qué se pasa a la tabla nueva:
//   - si la fecha de cobro es DISTINTA de la de activación, alguien la cargó a
//     mano: se respeta como un cobro, con el monto calculado de antes y una
//     nota para que se revise contra el cobro real;
//   - si es IGUAL, la puso la migración: no se pasa. Ese anticipo desaparece de
//     los ingresos hasta que alguien cargue el cobro de verdad.
//
// La columna vieja queda, pero el sistema deja de leerla.
// Idempotente: solo convierte si la tabla está vacía.

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());

  if (!tablas.includes("anticipos_obra")) {
    await qi.createTable("anticipos_obra", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      obra_id: { type: Sequelize.INTEGER, allowNull: false },
      fecha_cobro: { type: Sequelize.DATEONLY, allowNull: false },
      monto: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      observaciones: { type: Sequelize.STRING(300), allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await qi.addIndex("anticipos_obra", ["obra_id"]);
    console.log("   ✅ anticipos_obra");
  }

  const [[{ n }]] = await qi.sequelize.query("SELECT COUNT(*) n FROM anticipos_obra");
  if (Number(n) > 0) return;

  const cols = await qi.describeTable("obras");
  if (!cols.fecha_cobro_anticipo) return;

  const [obras] = await qi.sequelize.query(
    "SELECT id, nombre, tipo, monto_total, fecha_activacion, fecha_cobro_anticipo FROM obras " +
    "WHERE fecha_cobro_anticipo IS NOT NULL AND tipo IN ('muni','provincia')"
  );
  const ahora = new Date();
  let pasadas = 0, descartadas = 0;
  for (const o of obras) {
    const cobro = String(o.fecha_cobro_anticipo).slice(0, 10);
    const activacion = o.fecha_activacion ? String(o.fecha_activacion).slice(0, 10) : null;
    if (cobro === activacion) { descartadas++; continue; }
    const pct = o.tipo === "muni" ? 40 : 20;
    const monto = Math.round(Number(o.monto_total) * pct) / 100;
    if (!(monto > 0)) continue;
    await qi.bulkInsert("anticipos_obra", [{
      obra_id: o.id, fecha_cobro: cobro, monto,
      observaciones: `Pasado del dato anterior: el monto se calculó como el ${pct}% del contrato. Revisalo contra el cobro real.`,
      createdAt: ahora, updatedAt: ahora,
    }]);
    pasadas++;
  }
  if (pasadas) console.log(`   ✅ ${pasadas} anticipo(s) cargados a mano pasados como cobro`);
  if (descartadas) console.log(`   ⚠️  ${descartadas} anticipo(s) con la fecha de activación copiada: se cargan cuando se cobren`);
}

export async function down() {}
