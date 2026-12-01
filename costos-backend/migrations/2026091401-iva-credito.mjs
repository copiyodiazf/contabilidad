// IVA crédito fiscal en los gastos.
//
// Los gastos se cargan con el IVA incluido. Para llevar el IVA de cada mes hay
// que saber qué tipo de comprobante respalda cada uno —solo A y M dan crédito
// fiscal— y separar el neto del IVA.
//
// Van en las dos tablas: los gastos de obra y los administrativos. El alquiler
// de la oficina con factura A también da crédito, y sin él el mes queda corto.
//
// Los gastos que ya existen quedan SIN tipo (null) y con IVA 0. No se adivina:
// tomarlos como A inventaría crédito fiscal que quizás no existe, y tomarlos
// como B lo perdería. El informe del mes los muestra aparte para que alguien
// diga qué son. Idempotente.

async function agregarSiFalta(queryInterface, tabla, columna, definicion) {
  const cols = await queryInterface.describeTable(tabla);
  if (!cols[columna]) {
    await queryInterface.addColumn(tabla, columna, definicion);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

const TABLAS = ["gastos", "gastos_administrativos"];

export async function up({ queryInterface, Sequelize }) {
  for (const tabla of TABLAS) {
    await agregarSiFalta(queryInterface, tabla, "tipo_comprobante", {
      type: Sequelize.STRING(20), allowNull: true,
    });
    await agregarSiFalta(queryInterface, tabla, "alicuota_iva", {
      type: Sequelize.DECIMAL(5, 2), allowNull: true,
    });
    await agregarSiFalta(queryInterface, tabla, "neto_gravado", {
      type: Sequelize.DECIMAL(15, 2), allowNull: true,
    });
    await agregarSiFalta(queryInterface, tabla, "iva", {
      type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0,
    });
    await agregarSiFalta(queryInterface, tabla, "iva_origen", {
      type: Sequelize.STRING(10), allowNull: true,
    });
  }
}

export async function down({ queryInterface }) {
  for (const tabla of TABLAS) {
    const cols = await queryInterface.describeTable(tabla);
    for (const c of ["tipo_comprobante", "alicuota_iva", "neto_gravado", "iva", "iva_origen"]) {
      if (cols[c]) await queryInterface.removeColumn(tabla, c);
    }
  }
}
