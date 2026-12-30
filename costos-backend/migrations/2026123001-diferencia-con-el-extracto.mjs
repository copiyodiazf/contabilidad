// «Diferencia con el extracto» (pedido de un socio, 30/12/2026): el banco a veces
// cobra unos pesos o centavos distintos de lo cargado. Al conciliar se registra
// esa diferencia y queda enganchada al mismo renglón, marcada con esta columna:
// así se suma para el tope del mes y se borra al soltar el renglón.
// Idempotente. El concepto y el rubro se crean la primera vez que se usan
// (utils/diferenciaExtracto.js).

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => String(t.tableName || t).toLowerCase());
  if (!tablas.includes("movimientos_bancarios_enganches")) return;
  const cols = await queryInterface.describeTable("movimientos_bancarios_enganches");
  if (cols.es_diferencia) return;
  await queryInterface.addColumn("movimientos_bancarios_enganches", "es_diferencia", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });
  console.log("   ✅ movimientos_bancarios_enganches.es_diferencia");
}

export async function down() {}
