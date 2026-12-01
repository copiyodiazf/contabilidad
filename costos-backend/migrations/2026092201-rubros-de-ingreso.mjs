// La naturaleza "ingreso" en el catálogo de rubros, y el rubro con el que la
// contadora venía anotando las devoluciones del banco.
//
// Hasta ahora el único ingreso del sistema era el certificado de obra. Pero en
// la planilla hay una clasificación entera, INGRESOS NO OPERACIONALES, con
// plata que entra y no se devuelve: el banco que reintegra comisiones o el
// impuesto a los débitos que cobró de más. Entre enero y julio son diez
// renglones. No son préstamos —eso hay que devolverlo y es un movimiento—:
// mejoran el resultado del mes.
//
// Idempotente: mira el ENUM antes de tocarlo y el rubro antes de crearlo.

export async function up({ queryInterface }) {
  const qi = queryInterface;
  const tablas = (await qi.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());
  if (!tablas.includes("rubros_flujo")) return;

  const [cols] = await qi.sequelize.query("SHOW COLUMNS FROM rubros_flujo LIKE 'naturaleza'");
  const tipo = String(cols[0]?.Type || "");
  if (!tipo.includes("'ingreso'")) {
    await qi.sequelize.query(
      "ALTER TABLE rubros_flujo MODIFY naturaleza ENUM('gasto','movimiento','inversion','ingreso') NOT NULL DEFAULT 'gasto'"
    );
    console.log("   ✅ rubros_flujo.naturaleza acepta 'ingreso'");
  }

  const [ya] = await qi.sequelize.query(
    "SELECT id FROM rubros_flujo WHERE nombre = 'DEVOLUCION DE COMISIONES BANCARIAS'"
  );
  if (!ya.length) {
    await qi.sequelize.query(
      "INSERT INTO rubros_flujo (nombre, categoria, naturaleza, activo, orden, observacion, createdAt, updatedAt) " +
      "VALUES ('DEVOLUCION DE COMISIONES BANCARIAS', 'administrativos_financieros', 'ingreso', 1, 0, " +
      "'Lo que el banco devuelve de comisiones o del impuesto a los débitos. Entra como ingreso, igual que en la planilla.', NOW(), NOW())"
    );
    console.log("   ✅ rubro DEVOLUCION DE COMISIONES BANCARIAS");
  }
}

export async function down() {}
