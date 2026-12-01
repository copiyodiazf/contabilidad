// Plan de cuentas y libro diario: partida doble.
//
// ── Por qué ahora ────────────────────────────────────────────────────────
//
// Hasta acá el sistema sabe todo lo que pasa —gastos, pagos, certificados,
// facturas, liquidaciones, fondo de reparo— pero lo sabe en el idioma de la
// obra, no en el del contador. Cada cierre, alguien traduce eso a asientos a
// mano en otro lado.
//
// Esto pone el idioma contable adentro: un plan de cuentas y un libro diario
// donde cada movimiento del sistema se convierte en un asiento.
//
// ── Las tres reglas que no se negocian ───────────────────────────────────
//
//   1. DEBE = HABER. Un asiento que no balancea no es un asiento.
//
//   2. Un asiento confirmado NO se edita ni se borra: se REVERSA con un
//      contraasiento. Borrar un asiento deja un libro que no se puede
//      auditar, y el libro diario es justamente lo que se audita.
//
//   3. Solo las cuentas IMPUTABLES (las hojas del árbol) reciben movimientos.
//      Imputar a "1.1 ACTIVO CORRIENTE" haría que los totales de los rubros
//      dejen de ser la suma de sus cuentas.
//
// ── Los asientos automáticos ─────────────────────────────────────────────
//
// La mayoría de los asientos los genera el sistema desde lo que ya está
// cargado. Cada asiento automático guarda de dónde salió (origen_tipo +
// origen_id): es lo que permite regenerar un período sin duplicar nada.
//
// Idempotente.

const nombresDe = (tablas) => tablas.map((t) => (typeof t === "string" ? t : t.tableName));

export async function up({ queryInterface, Sequelize }) {
  const tablas = nombresDe(await queryInterface.showAllTables());

  // ── El plan de cuentas ─────────────────────────────────────────────────
  if (!tablas.includes("cuentas_contables")) {
    await queryInterface.createTable("cuentas_contables", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },

      // Jerárquico y con puntos: 1.1.2.03. El orden alfabético del código es
      // el orden del plan, que es como lo lee un contador.
      codigo: { type: Sequelize.STRING(20), allowNull: false },
      nombre: { type: Sequelize.STRING, allowNull: false },

      tipo: {
        type: Sequelize.ENUM("activo", "pasivo", "patrimonio", "ingreso", "gasto"),
        allowNull: false,
      },
      // De qué lado suma la cuenta. Un activo sube por el DEBE; un pasivo, por
      // el HABER. Guardarlo evita tener que deducirlo del tipo en cada informe.
      naturaleza: { type: Sequelize.ENUM("deudora", "acreedora"), allowNull: false },

      // Solo las hojas reciben asientos. Las de arriba son títulos que suman.
      imputable: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      padre_codigo: { type: Sequelize.STRING(20), allowNull: true },
      nivel: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },

      // Las cuentas que el sistema usa para armar los asientos automáticos se
      // identifican por una clave estable, no por el código: si mañana alguien
      // renumera el plan, los automatismos siguen encontrando su cuenta.
      clave_sistema: { type: Sequelize.STRING(50), allowNull: true },

      activa: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      // Una cuenta del sistema no se puede borrar: hay automatismos que la
      // necesitan y quedarían apuntando a la nada.
      del_sistema: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },

      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("cuentas_contables", ["codigo"], {
      unique: true, name: "cuentas_codigo",
    });
    await queryInterface.addIndex("cuentas_contables", ["clave_sistema"], {
      unique: true, name: "cuentas_clave_sistema",
    });
    console.log("   ✅ cuentas_contables");
  }

  // ── Los asientos ───────────────────────────────────────────────────────
  if (!tablas.includes("asientos_contables")) {
    await queryInterface.createTable("asientos_contables", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },

      // Correlativo por ejercicio. Se asigna al CONFIRMAR, no al crear: un
      // borrador que se descarta no puede dejar un hueco en la numeración.
      numero: { type: Sequelize.INTEGER, allowNull: true },
      ejercicio: { type: Sequelize.INTEGER, allowNull: false },

      fecha: { type: Sequelize.DATEONLY, allowNull: false },
      descripcion: { type: Sequelize.STRING(500), allowNull: false },

      estado: {
        type: Sequelize.ENUM("borrador", "confirmado", "reversado"),
        allowNull: false,
        defaultValue: "borrador",
      },

      // manual  → lo cargó una persona
      // automatico → lo generó el sistema desde un gasto, un pago, etc.
      // reversion → es el contraasiento de otro
      tipo: {
        type: Sequelize.ENUM("manual", "automatico", "reversion"),
        allowNull: false,
        defaultValue: "manual",
      },

      // De dónde salió, para no generarlo dos veces al regenerar un período.
      origen_tipo: { type: Sequelize.STRING(40), allowNull: true },
      origen_id: { type: Sequelize.INTEGER, allowNull: true },

      // La obra, cuando el asiento es de una obra. Permite un mayor por obra
      // sin tener una cuenta por obra, que haría un plan inmanejable.
      obra_id: { type: Sequelize.INTEGER, allowNull: true },

      // El asiento que este reversa, y el que lo reversó a él.
      reversa_a_id: { type: Sequelize.INTEGER, allowNull: true },
      reversado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      motivo_reversion: { type: Sequelize.STRING(500), allowNull: true },

      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      confirmado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      confirmado_at: { type: Sequelize.DATE, allowNull: true },

      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("asientos_contables", ["fecha"], { name: "asientos_fecha" });
    await queryInterface.addIndex("asientos_contables", ["ejercicio", "numero"], {
      name: "asientos_numero",
    });
    // La llave de la idempotencia: un origen genera un solo asiento vivo.
    await queryInterface.addIndex("asientos_contables", ["origen_tipo", "origen_id"], {
      name: "asientos_origen",
    });
    console.log("   ✅ asientos_contables");
  }

  // ── Las partidas ───────────────────────────────────────────────────────
  if (!tablas.includes("asiento_partidas")) {
    await queryInterface.createTable("asiento_partidas", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      asiento_id: { type: Sequelize.INTEGER, allowNull: false },
      cuenta_id: { type: Sequelize.INTEGER, allowNull: false },

      // Una partida es debe O haber, nunca las dos. Guardarlas en dos columnas
      // —y no en una con signo— es como se lee un libro diario, y hace que un
      // error de signo salte a la vista en vez de esconderse.
      debe: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      haber: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },

      detalle: { type: Sequelize.STRING(300), allowNull: true },
      obra_id: { type: Sequelize.INTEGER, allowNull: true },
      orden: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },

      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("asiento_partidas", ["asiento_id"], { name: "partidas_asiento" });
    // El mayor de una cuenta es la consulta de todos los días.
    await queryInterface.addIndex("asiento_partidas", ["cuenta_id"], { name: "partidas_cuenta" });
    console.log("   ✅ asiento_partidas");
  }
}

export async function down({ queryInterface }) {
  const tablas = nombresDe(await queryInterface.showAllTables());
  if (tablas.includes("asiento_partidas")) await queryInterface.dropTable("asiento_partidas");
  if (tablas.includes("asientos_contables")) await queryInterface.dropTable("asientos_contables");
  if (tablas.includes("cuentas_contables")) await queryInterface.dropTable("cuentas_contables");
}
