// Pago mixto desde el alta: una parte con cheque, otra pagada en el momento.
//
//   · gastos.monto_contado / medio_contado y lo mismo en gastos_administrativos:
//     la parte de un gasto con cheques que se pagó en el acto (transferencia,
//     efectivo o débito). Un gasto con cheques vale sus cheques MÁS esa parte.
//   · pagos.origen acepta "contado": el pago de esa parte, que el sistema
//     registra solo y ajusta si se corrige el gasto.
// Idempotente.

const ORIGENES = ["manual", "migracion", "conciliacion", "cheque", "registro", "contado"];
const MEDIOS = ["efectivo", "transferencia", "debito_automatico"];

async function agregarSiFalta(qi, tabla, columna, def) {
  const cols = await qi.describeTable(tabla);
  if (!cols[columna]) {
    await qi.addColumn(tabla, columna, def);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  for (const tabla of ["gastos", "gastos_administrativos"]) {
    await agregarSiFalta(qi, tabla, "monto_contado", { type: Sequelize.DECIMAL(15, 2), allowNull: true });
    await agregarSiFalta(qi, tabla, "medio_contado", { type: Sequelize.ENUM(...MEDIOS), allowNull: true });
  }
  const cols = await qi.describeTable("pagos");
  if (!String(cols.origen?.type || "").includes("'contado'")) {
    await qi.changeColumn("pagos", "origen", {
      type: Sequelize.ENUM(...ORIGENES), allowNull: false, defaultValue: "manual",
    });
    console.log("   ✅ pagos.origen acepta 'contado'");
  }
}

export async function down() {}
