
// Un gasto repartido entre varias obras.
//
//   · gasto_obras: quién se lleva cuánto (ver models/GastoObra.js). Opcional:
//     el gasto que no tiene filas vale entero por su obra_id de siempre.
//   · facturas_gasto.obra_id / cuenta_relacionada_id: a dónde va cada factura
//     del gasto, cuando el gasto se reparte.
//   · gastos.reparto_multiple: el tilde de "este gasto va a más de una obra".
// Idempotente.

async function agregarSiFalta(qi, tabla, columna, def) {
  const cols = await qi.describeTable(tabla);
  if (!cols[columna]) {
    await qi.addColumn(tabla, columna, def);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;

  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());

  // items_factura fue un intento que no quedo: las contadoras cargan el monto
  // que va a cada obra, no el detalle renglon por renglon. Nunca salio a
  // produccion, asi que se borra si alguna base de desarrollo la creo.
  if (tablas.includes("items_factura")) {
    await qi.dropTable("items_factura");
    console.log("   🗑  items_factura (no se usa)");
  }

  if (!tablas.includes("gasto_obras")) {
    await qi.createTable("gasto_obras", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      gasto_id: { type: Sequelize.INTEGER, allowNull: false },
      obra_id: { type: Sequelize.INTEGER, allowNull: true },
      cuenta_relacionada_id: { type: Sequelize.INTEGER, allowNull: true },
      importe: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      factura_gasto_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await qi.addIndex("gasto_obras", ["gasto_id"]);
    await qi.addIndex("gasto_obras", ["obra_id"]);
    console.log("   ✅ gasto_obras");
  }

  // El destino de una factura que va entera a una obra. La que se reparte no
  // lo usa: sus partes son filas de gasto_obras.
  await agregarSiFalta(qi, "facturas_gasto", "obra_id", { type: Sequelize.INTEGER, allowNull: true });
  await agregarSiFalta(qi, "facturas_gasto", "cuenta_relacionada_id", { type: Sequelize.INTEGER, allowNull: true });

  await agregarSiFalta(qi, "gastos", "reparto_multiple", {
    type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false,
  });
}

export async function down() {}
