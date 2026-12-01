// Cuentas con otras empresas: deudas en dinero (pesos o dólares) o en
// materiales, y devoluciones con echeq o cheque físico.
//
// Si las tablas se crearon con la versión anterior, acá se les agregan las
// columnas nuevas. Si se crean ahora, ya nacen completas y esto no hace nada.
// Lo que ya estaba cargado queda como deuda en dinero, en pesos, que es lo que
// era. Idempotente.

async function columnas(queryInterface, tabla) {
  try {
    return await queryInterface.describeTable(tabla);
  } catch {
    return null;   // la tabla todavía no existe
  }
}

async function agregar(queryInterface, tabla, cols, nombre, definicion) {
  if (cols[nombre]) return;
  await queryInterface.addColumn(tabla, nombre, definicion);
  console.log(`   ✅ ${tabla}.${nombre}`);
}

export async function up({ queryInterface, Sequelize }) {
  const S = Sequelize;

  let cols = await columnas(queryInterface, "obligaciones_relacionadas");
  if (cols) {
    const t = "obligaciones_relacionadas";
    await agregar(queryInterface, t, cols, "tipo", { type: S.ENUM("dinero", "materiales"), allowNull: false, defaultValue: "dinero" });
    await agregar(queryInterface, t, cols, "moneda", { type: S.ENUM("ARS", "USD"), allowNull: false, defaultValue: "ARS" });
    await agregar(queryInterface, t, cols, "tipo_cambio", { type: S.DECIMAL(15, 4), allowNull: true });
    await agregar(queryInterface, t, cols, "material_descripcion", { type: S.STRING(300), allowNull: true });
    await agregar(queryInterface, t, cols, "material_unidad", { type: S.STRING(30), allowNull: true });
    await agregar(queryInterface, t, cols, "cantidad", { type: S.DECIMAL(15, 3), allowNull: true });
    await agregar(queryInterface, t, cols, "cotizacion_recepcion", { type: S.DECIMAL(15, 2), allowNull: true });
  }

  cols = await columnas(queryInterface, "cancelaciones_relacionadas");
  if (cols) {
    const t = "cancelaciones_relacionadas";
    await agregar(queryInterface, t, cols, "forma", { type: S.ENUM("dinero", "materiales"), allowNull: false, defaultValue: "dinero" });
    await agregar(queryInterface, t, cols, "moneda", { type: S.ENUM("ARS", "USD"), allowNull: false, defaultValue: "ARS" });
    await agregar(queryInterface, t, cols, "tipo_cambio", { type: S.DECIMAL(15, 4), allowNull: true });
    await agregar(queryInterface, t, cols, "cheque_id", { type: S.INTEGER, allowNull: true });
    await agregar(queryInterface, t, cols, "cheque_numero", { type: S.STRING, allowNull: true });
    await agregar(queryInterface, t, cols, "cheque_banco", { type: S.STRING, allowNull: true });
    await agregar(queryInterface, t, cols, "cheque_fecha_emision", { type: S.DATEONLY, allowNull: true });
    await agregar(queryInterface, t, cols, "cheque_fecha_vencimiento", { type: S.DATEONLY, allowNull: true });
    await agregar(queryInterface, t, cols, "cheque_fecha_cobro", { type: S.DATEONLY, allowNull: true });
    // El medio suma "echeq" y "materiales".
    if (!String(cols.medio?.type || "").includes("'echeq'")) {
      await queryInterface.changeColumn(t, "medio", {
        type: S.ENUM("efectivo", "transferencia", "echeq", "cheque", "compensacion", "otro", "materiales"),
        allowNull: false, defaultValue: "transferencia",
      });
      console.log(`   ✅ ${t}.medio acepta echeq y materiales`);
    }
  }

  cols = await columnas(queryInterface, "cancelacion_imputaciones");
  if (cols) {
    const t = "cancelacion_imputaciones";
    await agregar(queryInterface, t, cols, "cantidad", { type: S.DECIMAL(15, 3), allowNull: true });
    await agregar(queryInterface, t, cols, "cotizacion_devolucion", { type: S.DECIMAL(15, 2), allowNull: true });
    await agregar(queryInterface, t, cols, "importe_pagado", { type: S.DECIMAL(15, 2), allowNull: true });
    await agregar(queryInterface, t, cols, "diferencia", { type: S.DECIMAL(15, 2), allowNull: false, defaultValue: 0 });
    await agregar(queryInterface, t, cols, "moneda_diferencia", { type: S.STRING(3), allowNull: true });
  }

  cols = await columnas(queryInterface, "cheques");
  if (cols) await agregar(queryInterface, "cheques", cols, "cancelacion_id", { type: S.INTEGER, allowNull: true });
}

export async function down() {
  // No se deshace: borrar estas columnas perdería deudas en dólares y en materiales.
}
