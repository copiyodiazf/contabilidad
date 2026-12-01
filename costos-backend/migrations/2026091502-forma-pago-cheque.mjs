// Forma de pago "cheque": el cheque físico, además del echeq.
//
// Para el sistema funcionan igual (número, banco, vencimiento, el monto del
// gasto es la suma de sus cheques y el costo se imputa al vencer cada uno),
// pero la contadora necesita saber cuál es cuál: el físico se entrega en mano
// y se deposita, el echeq circula por el banco. Ver utils/cheques.js.
//
// Solo AGREGA un valor al ENUM: los gastos existentes no cambian. Idempotente.

const TABLAS = ["gastos", "gastos_administrativos"];
const VALORES = ["efectivo", "transferencia", "echeq", "cheque"];

export async function up({ queryInterface, Sequelize }) {
  for (const tabla of TABLAS) {
    const cols = await queryInterface.describeTable(tabla);
    if (String(cols.forma_pago?.type || "").includes("'cheque'")) continue;
    await queryInterface.changeColumn(tabla, "forma_pago", {
      type: Sequelize.ENUM(...VALORES), allowNull: false,
    });
    console.log(`   ✅ ${tabla}.forma_pago acepta "cheque"`);
  }
}

export async function down({ queryInterface, Sequelize }) {
  // Solo se puede volver atrás si ningún gasto usa "cheque".
  for (const tabla of TABLAS) {
    await queryInterface.changeColumn(tabla, "forma_pago", {
      type: Sequelize.ENUM("efectivo", "transferencia", "echeq"), allowNull: false,
    });
  }
}
