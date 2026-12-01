// Saldo a favor con un proveedor. Ver utils/saldoAFavor.js.
//   - gastos.saldo_a_favor y gastos_administrativos.saldo_a_favor: lo que se
//     pagó de más sobre la factura y quedó a favor de la empresa.
//   - pagos.medio suma "saldo_a_favor": pagar una factura con ese saldo.
//   - usos_saldo_a_favor: en qué se usó (una factura) o si el proveedor lo
//     devolvió en plata.
// Idempotente.

const MEDIOS = ["efectivo", "transferencia", "cheque", "tarjeta", "otro", "debito_automatico", "saldo_a_favor"];

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());

  for (const tabla of ["gastos", "gastos_administrativos"]) {
    if (!tablas.includes(tabla)) continue;
    const cols = await qi.describeTable(tabla);
    if (cols.saldo_a_favor) continue;
    await qi.addColumn(tabla, "saldo_a_favor", {
      type: Sequelize.DECIMAL(15, 2), allowNull: true,
      comment: "Lo que los pagos pasan la factura y quedó a favor de la empresa con el proveedor",
    });
    console.log(`   ✅ ${tabla}.saldo_a_favor`);
  }

  if (tablas.includes("pagos")) {
    const cols = await qi.describeTable("pagos");
    if (!String(cols.medio?.type).includes("'saldo_a_favor'")) {
      await qi.changeColumn("pagos", "medio", { type: Sequelize.ENUM(...MEDIOS), allowNull: false });
      console.log("   ✅ pagos.medio: saldo_a_favor");
    }
  }

  if (!tablas.includes("usos_saldo_a_favor")) {
    await qi.createTable("usos_saldo_a_favor", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      tipo: { type: Sequelize.ENUM("aplicado", "devuelto"), allowNull: false },
      proveedor: { type: Sequelize.STRING, allowNull: true },
      cuit: { type: Sequelize.STRING(20), allowNull: true },
      fecha: { type: Sequelize.DATEONLY, allowNull: false },
      importe: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      pago_id: { type: Sequelize.INTEGER, allowNull: true },
      medio: { type: Sequelize.STRING(30), allowNull: true },
      observaciones: { type: Sequelize.STRING(300), allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });
    console.log("   ✅ usos_saldo_a_favor");
  }
}

export async function down() {}
