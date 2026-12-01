// pagos.origen acepta "registro": el pago que el sistema le pone a un sueldo o
// jornal al registrarlo. Con esa marca se lo puede ajustar cuando se corrige
// el gasto, sin tocar nunca un pago cargado a mano.
//
// Los que ya se habían creado se reconocen por el texto que llevaban.
// Idempotente.

const ORIGENES = ["manual", "migracion", "conciliacion", "cheque", "registro"];

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("pagos");
  if (!String(cols.origen?.type || "").includes("'registro'")) {
    await queryInterface.changeColumn("pagos", "origen", {
      type: Sequelize.ENUM(...ORIGENES),
      allowNull: false,
      defaultValue: "manual",
    });
    console.log("   ✅ pagos.origen acepta 'registro'");
  }
  await queryInterface.sequelize.query(
    "UPDATE pagos SET origen = 'registro' WHERE origen = 'manual' AND observaciones = 'Pagado al registrar el gasto.'"
  );
}

export async function down() {}
