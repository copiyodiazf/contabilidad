// Cambio de contraseña.
//
// El sistema no tenía forma de cambiarla: el administrador creaba el usuario
// con una contraseña y esa quedaba para siempre. Eso obliga a que la
// contraseña inicial viaje por WhatsApp o por mail y se quede ahí, escrita,
// en el teléfono de dos personas.
//
// `debe_cambiar_password` marca a los usuarios que todavía usan la contraseña
// con la que los crearon. La pantalla se los recuerda hasta que la cambien.
//
// No bloquea el acceso a propósito: un bloqueo duro con un error deja a la
// persona afuera del sistema sin poder hacer nada, y el remedio sería peor
// que la enfermedad. Avisa fuerte y deja trabajar.
//
// Arranca en TRUE para los usuarios que ya existen, porque todos ellos están
// exactamente en esa situación. Idempotente.

async function agregarSiFalta(queryInterface, tabla, columna, definicion) {
  const cols = await queryInterface.describeTable(tabla);
  if (!cols[columna]) {
    await queryInterface.addColumn(tabla, columna, definicion);
    console.log(`   ✅ ${tabla}.${columna}`);
    return true;
  }
  return false;
}

export async function up({ queryInterface, Sequelize }) {
  const creada = await agregarSiFalta(queryInterface, "usuarios", "debe_cambiar_password", {
    type: Sequelize.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  });

  // Solo al crearla: si ya existía, respetar lo que cada usuario haya hecho.
  if (creada) {
    await queryInterface.sequelize.query(
      "UPDATE usuarios SET debe_cambiar_password = true"
    );
    console.log("   ℹ️  los usuarios existentes quedan marcados para cambiarla");
  }

  await agregarSiFalta(queryInterface, "usuarios", "password_cambiada_at", {
    type: Sequelize.DATE,
    allowNull: true,
  });
}

export async function down({ queryInterface }) {
  const cols = await queryInterface.describeTable("usuarios");
  if (cols.debe_cambiar_password) {
    await queryInterface.removeColumn("usuarios", "debe_cambiar_password");
  }
  if (cols.password_cambiada_at) {
    await queryInterface.removeColumn("usuarios", "password_cambiada_at");
  }
}
