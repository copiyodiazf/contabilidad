// Fondo de reparo y garantías: el activo que hoy no está en ningún lado.
//
// ── El fondo de reparo ───────────────────────────────────────────────────
//
// De cada certificado el comitente retiene un porcentaje (típicamente 5%) como
// garantía de que la obra no va a tener vicios. Esa plata NO se pierde: se
// devuelve, la mitad en la recepción provisoria y la mitad en la definitiva.
//
// Contablemente es un CRÉDITO: plata de la empresa que está en poder del
// comitente. Hoy el sistema no la registra en ninguna parte, así que en una
// obra de 200 millones hay 10 millones que no figuran como activo de nadie.
//
// ── Las pólizas ──────────────────────────────────────────────────────────
//
// En las obras de Municipalidad el fondo de reparo está SUSTITUIDO POR PÓLIZA:
// en vez de que le retengan la plata, la empresa presenta un seguro de caución.
// Ahí no hay activo que registrar —no le retuvieron nada— pero sí hay dos cosas
// que hoy tampoco están:
//
//   la PRIMA, que es un costo real de la obra, y
//   la VIGENCIA, que si se vence sin renovar el comitente puede intimar o
//   retener los certificados hasta que se regularice.
//
// Por eso van juntas: son las dos caras de la misma garantía, y modelar solo
// una dejaría afuera justamente el caso que MDF tiene hoy.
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

  // ── Cómo maneja el fondo de reparo cada obra ───────────────────────────
  // Arranca en 'sin_definir' a propósito. Poner 'retenido' por defecto haría
  // que el sistema empiece a informar un activo que en las obras de Muni no
  // existe; que alguien lo elija una vez por obra es más barato que corregir
  // un balance.
  await agregarSiFalta(queryInterface, "obras", "fondo_reparo_modalidad", {
    type: Sequelize.ENUM("sin_definir", "retenido", "poliza", "no_aplica"),
    allowNull: false,
    defaultValue: "sin_definir",
  });

  if (!tablas.includes("fondo_reparo_movimientos")) {
    await queryInterface.createTable("fondo_reparo_movimientos", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      obra_id: { type: Sequelize.INTEGER, allowNull: false },

      // De qué certificado salió la retención. En NULL para las devoluciones y
      // para las retenciones cargadas a mano de obras viejas.
      certificado_id: { type: Sequelize.INTEGER, allowNull: true },

      // retencion  → le retuvieron plata: el activo sube
      // devolucion → se la devolvieron: el activo baja
      // ajuste     → corrección con explicación obligatoria
      tipo: {
        type: Sequelize.ENUM("retencion", "devolucion", "ajuste"),
        allowNull: false,
      },
      // Solo para las devoluciones: dice en qué instancia se devolvió, que es
      // lo que después hay que reclamar cuando no llega.
      motivo_devolucion: {
        type: Sequelize.ENUM("recepcion_provisoria", "recepcion_definitiva", "otro"),
        allowNull: true,
      },
      fecha: { type: Sequelize.DATEONLY, allowNull: false },
      // Siempre positivo: el signo lo pone el tipo. Guardar negativos haría que
      // un tipo mal cargado invierta el saldo sin que se note.
      importe: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      descripcion: { type: Sequelize.STRING, allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });
    await queryInterface.addIndex("fondo_reparo_movimientos", ["obra_id", "fecha"], {
      name: "fondo_reparo_obra_fecha",
    });
    // Un certificado retiene una sola vez. Sin esto, reimportar los
    // certificados del otro sistema duplicaría el activo.
    await queryInterface.addIndex("fondo_reparo_movimientos", ["certificado_id", "tipo"], {
      name: "fondo_reparo_certificado_tipo",
    });
    console.log("   ✅ fondo_reparo_movimientos");
  }

  if (!tablas.includes("polizas_garantia")) {
    await queryInterface.createTable("polizas_garantia", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      obra_id: { type: Sequelize.INTEGER, allowNull: false },
      tipo: {
        type: Sequelize.ENUM(
          "anticipo_financiero",   // garantiza el anticipo que ya cobró
          "cumplimiento_contrato", // que va a terminar la obra
          "fondo_reparo",          // sustituye la retención
          "otra"
        ),
        allowNull: false,
      },
      aseguradora: { type: Sequelize.STRING, allowNull: false },
      numero: { type: Sequelize.STRING, allowNull: false },
      monto_asegurado: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      // La prima es lo que la póliza CUESTA. Es un gasto de la obra, y si la
      // póliza sustituye al fondo de reparo es el precio de no tener la plata
      // retenida: sin este número no se puede comparar una modalidad con la otra.
      prima: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
      fecha_emision: { type: Sequelize.DATEONLY, allowNull: false },
      fecha_vencimiento: { type: Sequelize.DATEONLY, allowNull: true },
      estado: {
        type: Sequelize.ENUM("vigente", "vencida", "devuelta", "anulada"),
        allowNull: false,
        defaultValue: "vigente",
      },
      observaciones: { type: Sequelize.TEXT, allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });
    await queryInterface.addIndex("polizas_garantia", ["obra_id"], { name: "polizas_obra" });
    await queryInterface.addIndex("polizas_garantia", ["fecha_vencimiento"], {
      name: "polizas_vencimiento",
    });
    console.log("   ✅ polizas_garantia");
  }
}

export async function down({ queryInterface }) {
  const tablas = nombresDe(await queryInterface.showAllTables());
  if (tablas.includes("polizas_garantia")) await queryInterface.dropTable("polizas_garantia");
  if (tablas.includes("fondo_reparo_movimientos")) {
    await queryInterface.dropTable("fondo_reparo_movimientos");
  }
  const cols = await queryInterface.describeTable("obras");
  if (cols.fondo_reparo_modalidad) {
    await queryInterface.removeColumn("obras", "fondo_reparo_modalidad");
  }
}
