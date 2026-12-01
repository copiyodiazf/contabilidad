// Separar el comprobante del pago.
//
// El gasto era las dos cosas a la vez: la factura y la plata que sale. Con eso
// no se puede representar una factura pagada en cuotas, un cheque que paga dos
// facturas, una factura impaga (= lo que le debemos al proveedor), ni un pago
// que hizo un tercero. Y sin eso no hay libro diario, ni libro IVA, ni cuenta
// corriente de proveedores.
//
// ESTA MIGRACIÓN NO CAMBIA NINGÚN NÚMERO EXISTENTE.
// Crea las tablas nuevas y las llena deduciendo, de lo que ya está cargado, el
// pago que corresponde. Los gastos, cheques y totales quedan exactamente igual;
// a partir de ahora, además, existe el pago como cosa aparte.
//
// El backfill:
//   efectivo / transferencia → un pago confirmado en la fecha del gasto
//   echeq                    → un pago por CHEQUE (no uno por gasto), porque es
//                              lo que refleja la realidad: cada cheque sale en
//                              su fecha. Confirmado si el cheque está pagado,
//                              previsto si todavía no.
//   cheques anulados         → NO generan pago: no salió ni va a salir plata.
//
// Idempotente: si ya hay pagos migrados, no vuelve a crearlos.

const nombresDe = (tablas) => tablas.map((t) => (typeof t === "string" ? t : t.tableName));

export async function up({ queryInterface, Sequelize }) {
  const tablas = nombresDe(await queryInterface.showAllTables());

  if (!tablas.includes("pagos")) {
    await queryInterface.createTable("pagos", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      fecha: { type: Sequelize.DATEONLY, allowNull: false },
      medio: { type: Sequelize.ENUM("efectivo", "transferencia", "cheque", "tarjeta", "otro"), allowNull: false },
      importe: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      estado: {
        type: Sequelize.ENUM("previsto", "confirmado", "anulado"),
        allowNull: false,
        defaultValue: "confirmado",
      },
      cheque_id: { type: Sequelize.INTEGER, allowNull: true },
      banco: { type: Sequelize.STRING, allowNull: true },
      referencia: { type: Sequelize.STRING, allowNull: true },
      pagado_por_tercero: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      tercero: { type: Sequelize.STRING, allowNull: true },
      observaciones: { type: Sequelize.TEXT, allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      origen: {
        type: Sequelize.ENUM("manual", "migracion", "conciliacion"),
        allowNull: false,
        defaultValue: "manual",
      },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });
    await queryInterface.addIndex("pagos", ["fecha"]);
    await queryInterface.addIndex("pagos", ["cheque_id"]);
    await queryInterface.addIndex("pagos", ["estado"]);
    console.log("   ✅ tabla pagos");
  }

  if (!tablas.includes("pago_imputaciones")) {
    await queryInterface.createTable("pago_imputaciones", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      pago_id: { type: Sequelize.INTEGER, allowNull: false },
      gasto_id: { type: Sequelize.INTEGER, allowNull: true },
      gasto_admin_id: { type: Sequelize.INTEGER, allowNull: true },
      importe: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });
    await queryInterface.addIndex("pago_imputaciones", ["pago_id"]);
    await queryInterface.addIndex("pago_imputaciones", ["gasto_id"]);
    await queryInterface.addIndex("pago_imputaciones", ["gasto_admin_id"]);
    console.log("   ✅ tabla pago_imputaciones");
  }

  // ── Backfill ───────────────────────────────────────────────────────────
  const sql = queryInterface.sequelize;
  const [[ya]] = await sql.query("SELECT COUNT(*) n FROM pagos WHERE origen = 'migracion'");
  if (Number(ya.n) > 0) {
    console.log(`   ℹ️  ya había ${ya.n} pago(s) migrados: no se vuelve a hacer`);
    return;
  }

  // 1) Gastos de obra que NO son echeq: un pago en la fecha del gasto.
  await sql.query(`
    INSERT INTO pagos (fecha, medio, importe, estado, origen, createdAt, updatedAt)
    SELECT g.fecha, g.forma_pago, g.monto_total, 'confirmado', 'migracion', NOW(), NOW()
    FROM gastos g
    WHERE g.deletedAt IS NULL AND g.forma_pago <> 'echeq' AND g.monto_total > 0
  `);
  // Se imputa emparejando 1 a 1: al N-ésimo gasto de una firma (fecha +
  // importe + forma de pago) le toca el N-ésimo pago de esa misma firma.
  //
  // Antes esto era un GROUP BY que elegía un pago cualquiera del grupo. Fallaba
  // de dos maneras: Aiven lo rechaza por only_full_group_by —y el MariaDB de
  // desarrollo no, así que pasó las pruebas y explotó en el primer despliegue—
  // y, peor, si dos gastos tenían la misma fecha, importe y forma de pago, los
  // DOS podían quedar imputados al MISMO pago. El total cerraba igual, pero un
  // gasto figuraba pagado dos veces y otro sin pagar.
  await sql.query(`
    INSERT INTO pago_imputaciones (pago_id, gasto_id, importe, createdAt, updatedAt)
    SELECT p.id, g.id, g.monto_total, NOW(), NOW()
    FROM (
      SELECT id, fecha, monto_total, forma_pago,
             ROW_NUMBER() OVER (PARTITION BY fecha, monto_total, forma_pago ORDER BY id) AS n
      FROM gastos
      WHERE deletedAt IS NULL AND forma_pago <> 'echeq' AND monto_total > 0
    ) g
    JOIN (
      SELECT id, fecha, importe, medio,
             ROW_NUMBER() OVER (PARTITION BY fecha, importe, medio ORDER BY id) AS n
      FROM pagos
      WHERE origen = 'migracion'
    ) p ON p.fecha = g.fecha AND p.importe = g.monto_total
       AND p.medio = g.forma_pago AND p.n = g.n
  `);

  // 2) Gastos administrativos que NO son echeq.
  await sql.query(`
    INSERT INTO pagos (fecha, medio, importe, estado, origen, createdAt, updatedAt)
    SELECT ga.fecha, ga.forma_pago, ga.monto, 'confirmado', 'migracion', NOW(), NOW()
    FROM gastos_administrativos ga
    WHERE ga.deletedAt IS NULL AND ga.forma_pago <> 'echeq' AND ga.monto > 0
  `);
  // Mismo emparejamiento 1 a 1 que arriba, por la misma razón.
  await sql.query(`
    INSERT INTO pago_imputaciones (pago_id, gasto_admin_id, importe, createdAt, updatedAt)
    SELECT p.id, ga.id, ga.monto, NOW(), NOW()
    FROM (
      SELECT id, fecha, monto, forma_pago,
             ROW_NUMBER() OVER (PARTITION BY fecha, monto, forma_pago ORDER BY id) AS n
      FROM gastos_administrativos
      WHERE deletedAt IS NULL AND forma_pago <> 'echeq' AND monto > 0
    ) ga
    JOIN (
      SELECT id, fecha, importe, medio,
             ROW_NUMBER() OVER (PARTITION BY fecha, importe, medio ORDER BY id) AS n
      FROM pagos
      WHERE origen = 'migracion'
    ) p ON p.fecha = ga.fecha AND p.importe = ga.monto
       AND p.medio = ga.forma_pago AND p.n = ga.n
  `);

  // 3) Cheques: un pago por cheque. La fecha real es la de pago si se conoce;
  //    si no, la de vencimiento (que es cuando el banco lo va a debitar).
  await sql.query(`
    INSERT INTO pagos (fecha, medio, importe, estado, cheque_id, banco, origen, createdAt, updatedAt)
    SELECT COALESCE(c.fecha_pago, c.fecha_vencimiento), 'cheque', c.importe,
           CASE WHEN c.estado = 'pagado' THEN 'confirmado' ELSE 'previsto' END,
           c.id, c.banco, 'migracion', NOW(), NOW()
    FROM cheques c
    WHERE c.deletedAt IS NULL AND c.estado <> 'anulado' AND c.importe > 0
  `);
  // Acá el emparejamiento es exacto: cada pago tiene su cheque_id.
  await sql.query(`
    INSERT INTO pago_imputaciones (pago_id, gasto_id, gasto_admin_id, importe, createdAt, updatedAt)
    SELECT p.id, c.gasto_id, c.gasto_admin_id, c.importe, NOW(), NOW()
    FROM pagos p
    JOIN cheques c ON c.id = p.cheque_id
    WHERE p.origen = 'migracion' AND p.cheque_id IS NOT NULL
      AND (c.gasto_id IS NOT NULL OR c.gasto_admin_id IS NOT NULL)
  `);

  const [[r]] = await sql.query("SELECT COUNT(*) n FROM pagos WHERE origen = 'migracion'");
  const [[i]] = await sql.query("SELECT COUNT(*) n FROM pago_imputaciones");
  console.log(`   ✅ ${r.n} pago(s) y ${i.n} imputación(es) deducidos de lo que ya estaba cargado`);
}

export async function down({ queryInterface }) {
  const tablas = nombresDe(await queryInterface.showAllTables());
  if (tablas.includes("pago_imputaciones")) await queryInterface.dropTable("pago_imputaciones");
  if (tablas.includes("pagos")) await queryInterface.dropTable("pagos");
}
