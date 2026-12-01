// Inversiones y adquisiciones, y las categorías administrativas que faltaban.
//
// Las contadoras registran por las seis categorías de su informe de flujo de
// caja. Dos no tenían dónde caer:
//
//   · INVERSIONES Y ADQUISICIONES (una máquina, una computadora, un rodado):
//     es un bien de uso, no un costo del mes. Se agrega como tipo de gasto de
//     obra y como categoría administrativa; ninguno de los dos suma al costo
//     de la obra ni entra en el prorrateo.
//   · MATERIALES y EQUIPOS con destino Administración (lo que se compra para
//     la oficina o el depósito): se agregan como categorías administrativas.
//
// Solo agrega valores a los ENUM: lo cargado no cambia. Idempotente.

export async function up({ queryInterface, Sequelize }) {
  const gastos = await queryInterface.describeTable("gastos");
  if (!String(gastos.tipo?.type || "").includes("'inversiones'")) {
    await queryInterface.changeColumn("gastos", "tipo", {
      type: Sequelize.ENUM("mano_obra", "materiales", "equipos", "gastos_generales", "inversiones"),
      allowNull: false,
    });
    console.log('   ✅ gastos.tipo acepta "inversiones"');
  }

  const admin = await queryInterface.describeTable("gastos_administrativos");
  if (!String(admin.categoria?.type || "").includes("'inversiones'")) {
    await queryInterface.changeColumn("gastos_administrativos", "categoria", {
      type: Sequelize.ENUM("sueldo", "servicios", "alquiler", "vehiculos", "impuestos", "otro", "materiales", "equipos", "inversiones"),
      allowNull: false,
    });
    console.log('   ✅ gastos_administrativos.categoria acepta materiales, equipos e inversiones');
  }
}

export async function down() {
  // No se deshace: quitar los valores rompería los gastos que ya los usen.
}
