// Legajo de empleados: CUIT, tipo (obra / administrativo) y sueldo mensual.
//
//   · empleados.cuit, empleados.tipo, empleados.sueldo_mensual.
//   · empleados.categoria acepta el sereno (UOCRA) y las categorías de UECARA
//     (CCT 660/13) para el personal administrativo que se carga a mano.
// Idempotente.

import { TODAS_LAS_CATEGORIAS, TIPOS_EMPLEADO } from "../models/Empleado.js";

async function agregarSiFalta(qi, tabla, columna, def) {
  const cols = await qi.describeTable(tabla);
  if (!cols[columna]) {
    await qi.addColumn(tabla, columna, def);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const cols = await qi.describeTable("empleados");
  if (!String(cols.categoria?.type || "").includes("'maestranza de segunda'")) {
    await qi.changeColumn("empleados", "categoria", {
      type: Sequelize.ENUM(...TODAS_LAS_CATEGORIAS),
      allowNull: false,
    });
    console.log("   ✅ empleados.categoria acepta sereno y categorías UECARA");
  }
  await agregarSiFalta(qi, "empleados", "cuit", { type: Sequelize.STRING(13), allowNull: true });
  await agregarSiFalta(qi, "empleados", "tipo", {
    type: Sequelize.ENUM(...TIPOS_EMPLEADO), allowNull: false, defaultValue: "obra",
  });
  await agregarSiFalta(qi, "empleados", "sueldo_mensual", { type: Sequelize.DECIMAL(15, 2), allowNull: true });
}

export async function down() {}
