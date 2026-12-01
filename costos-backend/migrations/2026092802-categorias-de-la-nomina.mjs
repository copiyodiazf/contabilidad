// empleados.categoria acepta los sectores de la nómina de la empresa (técnico,
// contable, administrativa, logística, compras, recursos humanos) y socio
// gerente, fuera de convenio.
// Idempotente.

import { TODAS_LAS_CATEGORIAS } from "../models/Empleado.js";

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("empleados");
  if (!String(cols.categoria?.type || "").includes("'socio gerente'")) {
    await queryInterface.changeColumn("empleados", "categoria", {
      type: Sequelize.ENUM(...TODAS_LAS_CATEGORIAS),
      allowNull: false,
    });
    console.log("   ✅ empleados.categoria acepta los sectores de la nómina");
  }
}

export async function down() {}
