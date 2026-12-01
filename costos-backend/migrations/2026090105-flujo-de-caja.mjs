// Flujo de caja: el catálogo de rubros y los movimientos de fondos.
//
// Sale del informe que las contadoras arman todos los meses. Dos cosas nuevas:
//
//   rubros_flujo       El catálogo de ~50 rubros agrupados en las 6 categorías
//                      del informe. Cada rubro dice si es GASTO, MOVIMIENTO DE
//                      FONDOS o INVERSIÓN, que es lo que decide si suma al
//                      costo o si es solo plata que se movió.
//
//   movimientos_fondos Lo que sale de caja sin ser gasto: préstamos a MDF,
//                      reintegro de socio, depósitos, aportes a la UTE.
//                      En el informe de julio fueron $306M sobre $493M — el
//                      62%. Hoy no tenían dónde ir: como gasto administrativo
//                      se prorratearían entre todas las obras y arruinarían el
//                      costo y el margen de cada una.
//
// También se agrega `rubro_flujo_id` a gastos y gastos administrativos, en
// NULL: los que ya están cargados no tienen rubro y el informe los agrupa por
// tipo hasta que alguien los clasifique. Nada se rompe por no tenerlo.
// Idempotente.

const nombresDe = (tablas) => tablas.map((t) => (typeof t === "string" ? t : t.tableName));

async function agregarSiFalta(queryInterface, tabla, columna, definicion) {
  const cols = await queryInterface.describeTable(tabla);
  if (!cols[columna]) {
    await queryInterface.addColumn(tabla, columna, definicion);
    console.log(`   ✅ ${tabla}.${columna}`);
  }
}

export async function up({ queryInterface, Sequelize }) {
  const tablas = nombresDe(await queryInterface.showAllTables());

  if (!tablas.includes("rubros_flujo")) {
    await queryInterface.createTable("rubros_flujo", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      nombre: { type: Sequelize.STRING, allowNull: false },
      categoria: {
        type: Sequelize.ENUM(
          "mano_obra", "materiales", "gastos_generales",
          "administrativos_financieros", "equipos", "inversiones"
        ),
        allowNull: false,
      },
      naturaleza: {
        type: Sequelize.ENUM("gasto", "movimiento", "inversion"),
        allowNull: false,
        defaultValue: "gasto",
      },
      orden: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      activo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      observacion: { type: Sequelize.STRING, allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    // Dos rubros con el mismo nombre serían dos filas del informe que dicen lo
    // mismo y suman por separado.
    await queryInterface.addIndex("rubros_flujo", ["nombre"], { unique: true, name: "rubros_flujo_nombre" });
    await queryInterface.addIndex("rubros_flujo", ["categoria"]);
    console.log("   ✅ tabla rubros_flujo");
  }

  if (!tablas.includes("movimientos_fondos")) {
    await queryInterface.createTable("movimientos_fondos", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      fecha: { type: Sequelize.DATEONLY, allowNull: false },
      rubro_id: { type: Sequelize.INTEGER, allowNull: false },
      descripcion: { type: Sequelize.TEXT, allowNull: false },
      importe: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      sentido: { type: Sequelize.ENUM("salida", "entrada"), allowNull: false, defaultValue: "salida" },
      contraparte: { type: Sequelize.STRING, allowNull: true },
      forma_pago: {
        type: Sequelize.ENUM("efectivo", "transferencia", "cheque", "otro"),
        allowNull: false,
        defaultValue: "transferencia",
      },
      banco: { type: Sequelize.STRING, allowNull: true },
      referencia: { type: Sequelize.STRING, allowNull: true },
      obra_id: { type: Sequelize.INTEGER, allowNull: true },
      observaciones: { type: Sequelize.TEXT, allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      eliminado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });
    await queryInterface.addIndex("movimientos_fondos", ["fecha"]);
    await queryInterface.addIndex("movimientos_fondos", ["rubro_id"]);
    console.log("   ✅ tabla movimientos_fondos");
  }

  // El rubro de cada gasto, para que el informe lo pueda abrir con el mismo
  // detalle que usan ellas. En NULL: lo que ya está cargado se agrupa por tipo
  // hasta que alguien lo clasifique.
  await agregarSiFalta(queryInterface, "gastos", "rubro_flujo_id", { type: Sequelize.INTEGER, allowNull: true });
  await agregarSiFalta(queryInterface, "gastos_administrativos", "rubro_flujo_id", { type: Sequelize.INTEGER, allowNull: true });
}

export async function down({ queryInterface }) {
  const quitar = async (tabla, columna) => {
    const cols = await queryInterface.describeTable(tabla);
    if (cols[columna]) await queryInterface.removeColumn(tabla, columna);
  };
  await quitar("gastos", "rubro_flujo_id");
  await quitar("gastos_administrativos", "rubro_flujo_id");

  const tablas = nombresDe(await queryInterface.showAllTables());
  if (tablas.includes("movimientos_fondos")) await queryInterface.dropTable("movimientos_fondos");
  if (tablas.includes("rubros_flujo")) await queryInterface.dropTable("rubros_flujo");
}
