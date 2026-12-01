// Rubros y conceptos de gasto, y socios.
//
//   · rubros_flujo: lo que pide el formulario (período, bien de uso, destino).
//   · gastos: concepto, período y bien de uso. gastos_administrativos: concepto
//     y bien de uso (el período ya lo tenía).
//   · La semilla del catálogo (las hojas de las contadoras).
//   · Lo ya cargado se ubica en su rubro según su subtipo o categoría.
//   · El combustible de obra pasa de Gastos generales a Equipos y maquinarias
//     (decisión del 17/09/2026).
//
// Las tablas nuevas (conceptos_gasto, socios, movimientos_socio) las crea
// sync() antes de las migraciones. Idempotente.

import { sembrarCatalogoGastos, MAPEO_OBRA, MAPEO_ADMIN } from "../utils/catalogoGastosSeed.js";

async function agregarSiFalta(qi, tabla, columna, def) {
  const cols = await qi.describeTable(tabla);
  if (!cols[columna]) {
    await qi.addColumn(tabla, columna, def);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const bool = { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false };
  await agregarSiFalta(qi, "rubros_flujo", "pide_periodo", bool);
  await agregarSiFalta(qi, "rubros_flujo", "pide_bien", bool);
  await agregarSiFalta(qi, "rubros_flujo", "destino", { type: Sequelize.STRING(20), allowNull: false, defaultValue: "gasto" });
  await agregarSiFalta(qi, "rubros_flujo", "movimiento_socio", { type: Sequelize.STRING(20), allowNull: true });
  await agregarSiFalta(qi, "rubros_flujo", "subtipo", { type: Sequelize.STRING(30), allowNull: true });
  await agregarSiFalta(qi, "rubros_flujo", "categoria_admin", { type: Sequelize.STRING(30), allowNull: true });
  // La usa el modelo desde 2026092101: tiene que existir antes de sembrar.
  await agregarSiFalta(qi, "rubros_flujo", "a_cuenta_impuesto", { type: Sequelize.STRING(20), allowNull: true });
  await agregarSiFalta(qi, "conceptos_gasto", "a_cuenta_impuesto", { type: Sequelize.STRING(20), allowNull: true });

  const int = { type: Sequelize.INTEGER, allowNull: true };
  await agregarSiFalta(qi, "gastos", "concepto_id", int);
  await agregarSiFalta(qi, "gastos", "periodo", { type: Sequelize.STRING(7), allowNull: true });
  await agregarSiFalta(qi, "gastos", "bien_uso_id", int);
  await agregarSiFalta(qi, "gastos_administrativos", "concepto_id", int);
  await agregarSiFalta(qi, "gastos_administrativos", "bien_uso_id", int);

  const r = await sembrarCatalogoGastos();
  console.log(`   ✅ catálogo de gastos: ${r.rubrosCreados} rubros y ${r.conceptosCreados} conceptos nuevos`);

  const sql = qi.sequelize;
  const idRubro = async (nombre) => (await sql.query("SELECT id FROM rubros_flujo WHERE nombre = ?", { replacements: [nombre] }))[0][0]?.id;
  const idConcepto = async (rubroId, nombre) =>
    (await sql.query("SELECT id FROM conceptos_gasto WHERE rubro_id = ? AND nombre = ?", { replacements: [rubroId, nombre] }))[0][0]?.id;

  // El combustible de obra es de Equipos y maquinarias.
  const cRubro = await idRubro("COMBUSTIBLE");
  const [, movidos] = await sql.query(
    "UPDATE gastos SET tipo = 'equipos', rubro_flujo_id = COALESCE(rubro_flujo_id, ?) WHERE tipo = 'gastos_generales' AND subtipo = 'combustible'",
    { replacements: [cRubro] }
  );
  if (movidos?.affectedRows) console.log(`   ✅ ${movidos.affectedRows} gasto(s) de combustible pasaron a Equipos y maquinarias`);

  for (const [tipo, subtipo, rubro, concepto] of MAPEO_OBRA) {
    const rid = await idRubro(rubro);
    if (!rid) continue;
    const cid = concepto ? await idConcepto(rid, concepto) : null;
    await sql.query(
      `UPDATE gastos SET rubro_flujo_id = ?, concepto_id = COALESCE(concepto_id, ?)
        WHERE rubro_flujo_id IS NULL AND tipo = ? AND ${subtipo === null ? "1=1" : "subtipo = ?"}`,
      { replacements: subtipo === null ? [rid, cid, tipo] : [rid, cid, tipo, subtipo] }
    );
  }
  for (const [categoria, rubro] of MAPEO_ADMIN) {
    const rid = await idRubro(rubro);
    if (!rid) continue;
    await sql.query(
      "UPDATE gastos_administrativos SET rubro_flujo_id = ? WHERE rubro_flujo_id IS NULL AND categoria = ?",
      { replacements: [rid, categoria] }
    );
  }
}

export async function down() {
  // No se deshace: el catálogo ya puede estar editado y los gastos clasificados.
}
