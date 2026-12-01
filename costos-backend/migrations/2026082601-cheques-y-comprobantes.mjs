// Datos que pidieron las contadoras para poder filtrar y conciliar.
//
// CHEQUES
//   Hoy un cheque solo guarda número, importe, vencimiento y banco. Falta:
//   - fecha_emision: cuándo se libró (distinta del vencimiento)
//   - fecha_pago:    cuándo se debitó de verdad. Hoy el estado dice "pagado"
//                    pero no queda registro de CUÁNDO, y sin eso no hay contra
//                    qué conciliar el extracto bancario.
//   - beneficiario:  a nombre de quién salió. No siempre es el proveedor del
//                    gasto (cheques de terceros, pagos por cuenta de otro).
//   - concepto:      por qué se pagó. Se completa solo desde el gasto.
//   - estado 'anulado': un cheque anulado sigue visible pero NO suma a los
//                    totales de la obra.
//
// COMPROBANTES
//   El número de factura no existía en ninguna parte del sistema. Es la llave
//   para cruzar un cheque contra la factura que paga, y el mismo dato que va a
//   pedir el libro IVA más adelante.
//   Los gastos administrativos además no tenían proveedor.
// Idempotente.

async function agregarSiFalta(queryInterface, tabla, columna, definicion) {
  const cols = await queryInterface.describeTable(tabla);
  if (!cols[columna]) {
    await queryInterface.addColumn(tabla, columna, definicion);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

export async function up({ queryInterface, Sequelize }) {
  // ── cheques ──────────────────────────────────────────────────────────────
  await agregarSiFalta(queryInterface, "cheques", "fecha_emision", { type: Sequelize.DATEONLY, allowNull: true });
  await agregarSiFalta(queryInterface, "cheques", "fecha_pago", { type: Sequelize.DATEONLY, allowNull: true });
  await agregarSiFalta(queryInterface, "cheques", "beneficiario", { type: Sequelize.STRING, allowNull: true });
  await agregarSiFalta(queryInterface, "cheques", "concepto", { type: Sequelize.STRING, allowNull: true });

  // 'anulado' como tercer estado posible.
  const cheques = await queryInterface.describeTable("cheques");
  if (cheques.estado && !String(cheques.estado.type).includes("anulado")) {
    await queryInterface.sequelize.query(
      `ALTER TABLE cheques MODIFY COLUMN estado ENUM('pendiente','pagado','anulado') NOT NULL DEFAULT 'pendiente'`
    );
    console.log("   ✅ cheques.estado admite 'anulado'");
  }

  // ── comprobantes: número de factura ──────────────────────────────────────
  await agregarSiFalta(queryInterface, "gastos", "nro_comprobante", { type: Sequelize.STRING, allowNull: true });
  await agregarSiFalta(queryInterface, "gastos_administrativos", "nro_comprobante", { type: Sequelize.STRING, allowNull: true });
  await agregarSiFalta(queryInterface, "gastos_administrativos", "proveedor", { type: Sequelize.STRING, allowNull: true });

  // Los cheques que ya estaban pagados no tienen fecha de pago y no hay forma
  // de saberla: se deja en null y la pantalla lo muestra como "sin registrar".
}

export async function down({ queryInterface }) {
  const quitar = async (tabla, columna) => {
    const cols = await queryInterface.describeTable(tabla);
    if (cols[columna]) await queryInterface.removeColumn(tabla, columna);
  };
  for (const c of ["fecha_emision", "fecha_pago", "beneficiario", "concepto"]) await quitar("cheques", c);
  await quitar("gastos", "nro_comprobante");
  await quitar("gastos_administrativos", "nro_comprobante");
  await quitar("gastos_administrativos", "proveedor");
  // El enum de estado no se revierte: volver atrás rompería los anulados.
}
