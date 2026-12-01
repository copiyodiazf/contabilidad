// Cruce contra "Mis Comprobantes" de ARCA.
//
// ── Qué resuelve ─────────────────────────────────────────────────────────
//
// "Mis Comprobantes" es la lista de TODAS las facturas que tienen el CUIT de
// la empresa: la versión de los hechos según ARCA, no según lo que alguien se
// acordó de cargar.
//
// Cruzarla contra los gastos del sistema encuentra tres cosas:
//
//   1. Facturas que existen en ARCA y nadie cargó. Es la más valiosa: la obra
//      parece más barata de lo que es, el margen mejor de lo que es, y se
//      pierde el IVA crédito fiscal si no se computa a tiempo.
//   2. Gastos cargados sin factura fiscal detrás. Puede ser legítimo (un
//      remito, alguien que no factura) o un número mal tipeado.
//   3. Diferencias de importe: cargado 340.000, facturado 348.000.
//
// ── El CUIT del proveedor ────────────────────────────────────────────────
//
// ARCA identifica por CUIT; este sistema, por un nombre escrito a mano.
// "Corralón San José" y "CORRALON SAN JOSE SRL" no se cruzan solos. Por eso
// se agrega el CUIT al proveedor: es lo que hace que el cruce sea exacto en
// vez de adivinado.
//
// Va en NULL para los que ya están: cargarlo es trabajo de a poco, y el cruce
// funciona igual —peor, por nombre— mientras tanto.
//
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

  await agregarSiFalta(queryInterface, "proveedores", "cuit", {
    type: Sequelize.STRING(13), allowNull: true,
  });

  if (!tablas.includes("comprobantes_arca")) {
    await queryInterface.createTable("comprobantes_arca", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },

      // emitido  → lo hizo MDF
      // recibido → se lo hicieron a MDF (el que importa para el cruce)
      lado: { type: Sequelize.ENUM("emitido", "recibido"), allowNull: false, defaultValue: "recibido" },

      fecha: { type: Sequelize.DATEONLY, allowNull: false },
      tipo_comprobante: { type: Sequelize.STRING(60), allowNull: true },
      punto_venta: { type: Sequelize.STRING(10), allowNull: true },
      numero: { type: Sequelize.STRING(30), allowNull: true },

      // La contraparte: quién emitió (si es recibido) o a quién (si es emitido).
      cuit_contraparte: { type: Sequelize.STRING(13), allowNull: true },
      razon_social: { type: Sequelize.STRING, allowNull: true },

      // Los importes que ARCA informa. Neto e IVA vienen separados: es lo que
      // permite computar el crédito fiscal sin volver a mirar la factura.
      importe_total: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      neto_gravado: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
      iva: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
      exento: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
      otros_tributos: { type: Sequelize.DECIMAL(15, 2), allowNull: true },

      cae: { type: Sequelize.STRING(20), allowNull: true },
      moneda: { type: Sequelize.STRING(10), allowNull: true },

      // ── El resultado del cruce ───────────────────────────────────────
      // sin_cruzar   todavía no se buscó
      // cruzado      se encontró el gasto
      // sin_gasto    está en ARCA y no en el sistema  ← el hallazgo caro
      // ignorado     alguien decidió que no corresponde cargarlo
      estado: {
        type: Sequelize.ENUM("sin_cruzar", "cruzado", "sin_gasto", "ignorado"),
        allowNull: false,
        defaultValue: "sin_cruzar",
      },
      gasto_id: { type: Sequelize.INTEGER, allowNull: true },
      gasto_admin_id: { type: Sequelize.INTEGER, allowNull: true },
      // Cuánta confianza tiene el cruce y por qué. Se guarda para que quien
      // revisa pueda desconfiar de los flojos sin tener que recalcular.
      confianza: { type: Sequelize.STRING(20), allowNull: true },
      motivo_cruce: { type: Sequelize.STRING(300), allowNull: true },
      observacion: { type: Sequelize.STRING(300), allowNull: true },

      importacion_id: { type: Sequelize.INTEGER, allowNull: true },
      cruzado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });

    await queryInterface.addIndex("comprobantes_arca", ["fecha"], { name: "arca_fecha" });
    await queryInterface.addIndex("comprobantes_arca", ["estado"], { name: "arca_estado" });
    // La llave contra la duplicación: subir el mismo mes dos veces no puede
    // duplicar los comprobantes. Un comprobante es único por emisor, tipo,
    // punto de venta y número.
    await queryInterface.addIndex(
      "comprobantes_arca",
      ["cuit_contraparte", "tipo_comprobante", "punto_venta", "numero"],
      { name: "arca_identidad" }
    );
    console.log("   ✅ comprobantes_arca");
  }

  if (!tablas.includes("importaciones_arca")) {
    await queryInterface.createTable("importaciones_arca", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      lado: { type: Sequelize.ENUM("emitido", "recibido"), allowNull: false, defaultValue: "recibido" },
      periodo_desde: { type: Sequelize.DATEONLY, allowNull: true },
      periodo_hasta: { type: Sequelize.DATEONLY, allowNull: true },
      archivo_nombre: { type: Sequelize.STRING, allowNull: true },
      filas_leidas: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      importados: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      duplicados: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      descartados: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      // Qué columnas se reconocieron. Cuando un archivo sale mal, es lo
      // primero que hay que mirar.
      columnas_detectadas: { type: Sequelize.TEXT, allowNull: true },
      subido_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    console.log("   ✅ importaciones_arca");
  }
}

export async function down({ queryInterface }) {
  const tablas = nombresDe(await queryInterface.showAllTables());
  if (tablas.includes("comprobantes_arca")) await queryInterface.dropTable("comprobantes_arca");
  if (tablas.includes("importaciones_arca")) await queryInterface.dropTable("importaciones_arca");
  const cols = await queryInterface.describeTable("proveedores");
  if (cols.cuit) await queryInterface.removeColumn("proveedores", "cuit");
}
