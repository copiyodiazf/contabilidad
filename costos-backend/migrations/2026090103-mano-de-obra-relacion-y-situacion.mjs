// Mano de obra: de quién depende cada persona y cómo está registrada.
//
// La liquidación estaba escrita como si todos fueran empleados propios en
// blanco. La realidad de MDF tiene tres poblaciones distintas y cada una se
// calcula distinto:
//
//   1. Propio en blanco
//      MDF paga sueldo + cargas. Genera recibo. Costo de obra: todo.
//
//   2. Propio en período de prueba (todavía no está en blanco)
//      MDF paga el sueldo. NO genera recibo ni cargas.
//      Costo de obra: el sueldo.
//
//   3. Del subcontratista, pero en blanco en MDF
//      El sueldo lo paga EL SUBCONTRATISTA dentro de su liquidación.
//      MDF paga LAS CARGAS SOCIALES y le emite el recibo, por una cantidad de
//      HORAS PACTADAS (no por las horas que marcó la asistencia).
//      Costo de obra: SOLO las cargas. El sueldo ya está adentro del
//      certificado del subcontratista, así que contarlo acá sería contarlo dos
//      veces.
//
// Ese renglón 3 —las cargas sociales de la gente del subcontratista— es plata
// que MDF paga todos los meses y que hasta ahora no aparecía en el costo de
// ninguna obra: no está en la liquidación (que asumía que todos eran propios)
// ni en el certificado del subcontratista.
//
// Nada de esto viene del sistema de asistencia, así que se marca acá. Se deja
// en NULL a propósito: el sistema NO adivina la situación registral de nadie.
// La liquidación avisa "falta clasificar a estas personas" y no las liquida.
// Idempotente.

async function agregarSiFalta(queryInterface, tabla, columna, definicion) {
  const cols = await queryInterface.describeTable(tabla);
  if (!cols[columna]) {
    await queryInterface.addColumn(tabla, columna, definicion);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

export async function up({ queryInterface, Sequelize }) {
  // ── empleados ──────────────────────────────────────────────────────────
  await agregarSiFalta(queryInterface, "empleados", "relacion", {
    type: Sequelize.ENUM("propio", "subcontratista"),
    allowNull: true,
  });
  await agregarSiFalta(queryInterface, "empleados", "subcontratista", {
    type: Sequelize.STRING,
    allowNull: true,
  });
  await agregarSiFalta(queryInterface, "empleados", "situacion", {
    type: Sequelize.ENUM("en_blanco", "periodo_prueba", "no_registrado"),
    allowNull: true,
  });
  // Desde cuándo está en blanco. Alguien puede pasar a blanco un día 10, en el
  // medio de una quincena: los días de antes se liquidan como período de
  // prueba y los de después en blanco. Mismo criterio de vigencia que ya usan
  // los jornales.
  await agregarSiFalta(queryInterface, "empleados", "fecha_blanco", {
    type: Sequelize.DATEONLY,
    allowNull: true,
  });
  // Solo para la gente del subcontratista: las horas por las que MDF lo tiene
  // registrado. Las cargas salen de acá, no de la asistencia.
  await agregarSiFalta(queryInterface, "empleados", "horas_pactadas_quincena", {
    type: Sequelize.DECIMAL(6, 2),
    allowNull: true,
  });

  // ── liquidacion_items: quién paga qué, congelado ──────────────────────
  await agregarSiFalta(queryInterface, "liquidacion_items", "relacion", {
    type: Sequelize.ENUM("propio", "subcontratista"), allowNull: true,
  });
  await agregarSiFalta(queryInterface, "liquidacion_items", "situacion", {
    type: Sequelize.ENUM("en_blanco", "periodo_prueba", "no_registrado", "mixta"), allowNull: true,
  });
  await agregarSiFalta(queryInterface, "liquidacion_items", "subcontratista", {
    type: Sequelize.STRING, allowNull: true,
  });
  await agregarSiFalta(queryInterface, "liquidacion_items", "horas_pactadas", {
    type: Sequelize.DECIMAL(6, 2), allowNull: true,
  });
  // El bruto se parte según quién lo paga. La suma de los dos es el bruto total
  // de la persona; solo el primero es plata de MDF.
  await agregarSiFalta(queryInterface, "liquidacion_items", "bruto_a_cargo_empresa", {
    type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0,
  });
  await agregarSiFalta(queryInterface, "liquidacion_items", "bruto_a_cargo_subcontratista", {
    type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0,
  });
  // Lo que esta persona le suma al costo de la obra. NO es bruto + cargas
  // siempre: para la gente del subcontratista son solo las cargas.
  await agregarSiFalta(queryInterface, "liquidacion_items", "costo_obra", {
    type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0,
  });
  await agregarSiFalta(queryInterface, "liquidacion_items", "genera_recibo", {
    type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false,
  });

  // ── liquidaciones: los totales separados ──────────────────────────────
  await agregarSiFalta(queryInterface, "liquidaciones", "total_bruto_subcontratado", {
    type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0,
  });
  // Cuántas personas generan recibo en esta quincena. Es la nómina, que NO
  // coincide con la lista de gente cuyo sueldo paga MDF.
  await agregarSiFalta(queryInterface, "liquidaciones", "cantidad_recibos", {
    type: Sequelize.INTEGER, allowNull: false, defaultValue: 0,
  });
}

export async function down({ queryInterface }) {
  const quitar = async (tabla, columna) => {
    const cols = await queryInterface.describeTable(tabla);
    if (cols[columna]) await queryInterface.removeColumn(tabla, columna);
  };
  for (const c of ["relacion", "subcontratista", "situacion", "fecha_blanco", "horas_pactadas_quincena"]) {
    await quitar("empleados", c);
  }
  for (const c of ["relacion", "situacion", "subcontratista", "horas_pactadas",
                   "bruto_a_cargo_empresa", "bruto_a_cargo_subcontratista", "costo_obra", "genera_recibo"]) {
    await quitar("liquidacion_items", c);
  }
  for (const c of ["total_bruto_subcontratado", "cantidad_recibos"]) {
    await quitar("liquidaciones", c);
  }
}
