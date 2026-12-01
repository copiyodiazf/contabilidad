// Fecha de cobro del anticipo financiero, separada de la fecha de activación.
//
// Hasta ahora eran el mismo dato: se asumía que el anticipo se cobra el día
// que arranca la obra. La Escuela 22 mostró que no siempre: se empezó a
// gestionar en febrero, se gastó por adelantado, se frenó por falta de fondos
// y el anticipo recién se cobra meses después. Con un solo dato, o la
// comparativa mostraba un anticipo cobrado que no llegó, o la obra absorbía
// gastos administrativos de los meses en que estuvo parada.
//
//   fecha_activacion      desde cuándo la obra está en marcha (prorrateo)
//   fecha_cobro_anticipo  cuándo entró la plata del anticipo (null = pendiente)
//
// Las obras que ya tienen tipo (muni / provincia) arrancan con la fecha de
// activación como fecha de cobro, que es lo que el sistema asumía hasta hoy:
// así nada de lo que ya se ve cambia. Se completa SOLO al crear la columna:
// si la migración se vuelve a correr no pisa lo que alguien haya corregido.

export async function up({ queryInterface, Sequelize }) {
  const cols = await queryInterface.describeTable("obras");
  if (cols.fecha_cobro_anticipo) return;

  await queryInterface.addColumn("obras", "fecha_cobro_anticipo", {
    type: Sequelize.DATEONLY, allowNull: true,
  });
  const [r] = await queryInterface.sequelize.query(
    "UPDATE obras SET fecha_cobro_anticipo = fecha_activacion " +
    "WHERE tipo IS NOT NULL AND fecha_activacion IS NOT NULL"
  );
  console.log(`   ✅ obras.fecha_cobro_anticipo (${r?.affectedRows ?? 0} obra/s con la fecha de activación)`);
}

export async function down({ queryInterface }) {
  const cols = await queryInterface.describeTable("obras");
  if (cols.fecha_cobro_anticipo) await queryInterface.removeColumn("obras", "fecha_cobro_anticipo");
}
