// Gastos y pagos en dólares. Ver utils/moneda.js.
//
// Los importes de siempre (monto_total, monto, importe) siguen en PESOS, al
// cambio del gasto: así el costo, los saldos y la regla de oro no cambian.
// Lo nuevo guarda en qué moneda vino cada cosa, a qué cambio, y la diferencia
// de cambio que aparece cuando una factura en dólares se paga otro día.
// Idempotente.

async function agregar(qi, tabla, columnas, existentes) {
  if (!existentes.includes(tabla)) return;
  const cols = await qi.describeTable(tabla);
  for (const [nombre, def] of Object.entries(columnas)) {
    if (cols[nombre]) continue;
    await qi.addColumn(tabla, nombre, def);
    console.log(`   ✅ ${tabla}.${nombre}`);
  }
}

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());

  if (!tablas.includes("cotizaciones_dolar")) {
    await qi.createTable("cotizaciones_dolar", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      fecha: { type: Sequelize.DATEONLY, allowNull: false, unique: true },
      compra: { type: Sequelize.DECIMAL(14, 4), allowNull: true },
      venta: { type: Sequelize.DECIMAL(14, 4), allowNull: false },
      fuente: { type: Sequelize.STRING(60), allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    console.log("   ✅ cotizaciones_dolar");
  }

  const monedaDelComprobante = {
    moneda: { type: Sequelize.STRING(3), allowNull: false, defaultValue: "ARS" },
    tipo_cambio: { type: Sequelize.DECIMAL(14, 4), allowNull: true },
    monto_moneda: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
  };
  await agregar(qi, "gastos", monedaDelComprobante, tablas);
  await agregar(qi, "gastos_administrativos", monedaDelComprobante, tablas);

  await agregar(qi, "cheques", {
    tipo_cambio: { type: Sequelize.DECIMAL(14, 4), allowNull: true },
    importe_cancela: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
  }, tablas);

  await agregar(qi, "pagos", {
    moneda: { type: Sequelize.STRING(3), allowNull: false, defaultValue: "ARS" },
    importe_moneda: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
    tipo_cambio: { type: Sequelize.DECIMAL(14, 4), allowNull: true },
  }, tablas);

  await agregar(qi, "pago_imputaciones", {
    importe_moneda: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
    diferencia_cambio: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
  }, tablas);
}

export async function down() {}
