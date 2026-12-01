// Mano de obra: el puente entre la asistencia diaria y el costo de la obra.
//
// En construcción la mano de obra es entre el 30% y el 50% del costo de una
// obra. Hasta ahora entraba como un Gasto de tipo "mano_obra" con un número
// escrito a mano, mientras el dato para calcularlo —quién trabajó, en qué obra
// y qué día— ya se cargaba todos los días en el sistema de asistencia.
//
// Estas tablas cierran ese circuito:
//   empleados + asistencias   espejo local de lo que se carga en asistencia
//   mapeo_obras               la obra de acá contra la obra de allá (los id NO coinciden)
//   jornales                  cuánto vale cada categoría, CON VIGENCIA
//   parametros_mano_obra      cargas sociales y horas extra, también con vigencia
//   liquidaciones + items     la quincena calculada y CONGELADA
//
// Dos decisiones que valen la pena explicar:
//
// 1. Espejo local en vez de consultar en vivo. La liquidación tiene que ser
//    reproducible: si alguien corrige una asistencia de marzo, la quincena que
//    ya se pagó no puede cambiar sola. Además el sistema de asistencia corre
//    en otra base (Aiven) y no puede ser una dependencia dura para liquidar.
//
// 2. Jornales y cargas sociales son DATOS, no constantes. La UOCRA los
//    actualiza seguido y hay que poder liquidar agosto con el jornal de agosto.
//    Por eso llevan vigencia_desde y se cargan por pantalla.
//
// Idempotente.

const nombresDe = (tablas) => tablas.map((t) => (typeof t === "string" ? t : t.tableName));

// Las mismas categorías que usa el sistema de asistencia, para que el espejo
// entre sin traducción.
const CATEGORIAS = ["ayudante", "medio oficial", "oficial", "oficial especializado", "capataz"];

export async function up({ queryInterface, Sequelize }) {
  const tablas = nombresDe(await queryInterface.showAllTables());

  // ---------------------------------------------------------------- empleados
  if (!tablas.includes("empleados")) {
    await queryInterface.createTable("empleados", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      // De dónde vino. "asistencia" = importado; "manual" = cargado acá.
      origen: { type: Sequelize.STRING(30), allowNull: false, defaultValue: "asistencia" },
      // El id que tiene en el sistema de origen. Es la llave para reimportar
      // sin duplicar.
      origen_id: { type: Sequelize.INTEGER, allowNull: true },
      nombre: { type: Sequelize.STRING, allowNull: false },
      apellido: { type: Sequelize.STRING, allowNull: false },
      dni: { type: Sequelize.STRING(20), allowNull: true },
      categoria: { type: Sequelize.ENUM(...CATEGORIAS), allowNull: false },
      fecha_ingreso: { type: Sequelize.DATEONLY, allowNull: true },
      activo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      // Obra "de base" del empleado en el sistema de origen, ya mapeada a la
      // obra de acá. La asistencia manda: un empleado puede aparecer trabajando
      // en otra obra y el costo va donde estuvo, no donde figura asignado.
      obra_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });
    await queryInterface.addIndex("empleados", ["origen", "origen_id"], {
      name: "empleados_origen_unico",
      unique: true,
    });
    await queryInterface.addIndex("empleados", ["activo"]);
    console.log("   ✅ tabla empleados");
  }

  // -------------------------------------------------------------- asistencias
  if (!tablas.includes("asistencias")) {
    await queryInterface.createTable("asistencias", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      empleado_id: { type: Sequelize.INTEGER, allowNull: false },
      // Obra de ESTE sistema, ya mapeada.
      obra_id: { type: Sequelize.INTEGER, allowNull: false },
      fecha: { type: Sequelize.DATEONLY, allowNull: false },
      presente: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      horario_ingreso: { type: Sequelize.TIME, allowNull: true },
      horario_salida: { type: Sequelize.TIME, allowNull: true },
      observacion: { type: Sequelize.TEXT, allowNull: true },
      origen: { type: Sequelize.STRING(30), allowNull: false, defaultValue: "asistencia" },
      origen_id: { type: Sequelize.INTEGER, allowNull: true },
      // Cuándo se trajo. Sirve para saber si el espejo está al día.
      importado_at: { type: Sequelize.DATE, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    // Un empleado no puede tener dos registros el mismo día en la misma obra.
    await queryInterface.addIndex("asistencias", ["obra_id", "empleado_id", "fecha"], {
      name: "asistencias_dia_unico",
      unique: true,
    });
    // La liquidación entra siempre por obra + rango de fechas.
    await queryInterface.addIndex("asistencias", ["obra_id", "fecha"]);
    console.log("   ✅ tabla asistencias");
  }

  // ------------------------------------------------------------- mapeo_obras
  // Los id de obra NO coinciden entre los dos sistemas: la obra 1 de asistencia
  // no es la obra 1 de costos. Sin esta tabla el costo cae en la obra
  // equivocada, en silencio, que es la peor forma de fallar.
  if (!tablas.includes("mapeo_obras")) {
    await queryInterface.createTable("mapeo_obras", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      obra_id: { type: Sequelize.INTEGER, allowNull: false },
      origen: { type: Sequelize.STRING(30), allowNull: false, defaultValue: "asistencia" },
      origen_obra_id: { type: Sequelize.INTEGER, allowNull: false },
      // Guardado para que en la pantalla se vea contra qué obra se mapeó, sin
      // tener que ir a preguntarle a la otra base.
      origen_obra_nombre: { type: Sequelize.STRING, allowNull: true },
      activo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    // Una obra de allá apunta a una sola obra de acá.
    await queryInterface.addIndex("mapeo_obras", ["origen", "origen_obra_id"], {
      name: "mapeo_obras_origen_unico",
      unique: true,
    });
    await queryInterface.addIndex("mapeo_obras", ["obra_id"]);
    console.log("   ✅ tabla mapeo_obras");
  }

  // ----------------------------------------------------------------- jornales
  // Con vigencia: liquidar agosto tiene que usar el jornal de agosto, aunque en
  // octubre el valor sea otro. vigencia_hasta en NULL = vigente.
  if (!tablas.includes("jornales")) {
    await queryInterface.createTable("jornales", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      categoria: { type: Sequelize.ENUM(...CATEGORIAS), allowNull: false },
      // Valor del día de trabajo, en bruto y sin cargas.
      monto: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      vigencia_desde: { type: Sequelize.DATEONLY, allowNull: false },
      vigencia_hasta: { type: Sequelize.DATEONLY, allowNull: true },
      observacion: { type: Sequelize.STRING, allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("jornales", ["categoria", "vigencia_desde"], {
      name: "jornales_categoria_vigencia",
      unique: true,
    });
    console.log("   ✅ tabla jornales");
  }

  // ------------------------------------------------------ parametros_mano_obra
  // Cargas sociales y horas extra. También con vigencia, por el mismo motivo.
  if (!tablas.includes("parametros_mano_obra")) {
    await queryInterface.createTable("parametros_mano_obra", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      // Porcentaje sobre el bruto: aportes, contribuciones, UOCRA, seguro,
      // fondo de cese. Sin esto el costo de obra queda subestimado casi a la
      // mitad.
      cargas_sociales_pct: { type: Sequelize.DECIMAL(6, 3), allowNull: false, defaultValue: 0 },
      // Horas de la jornada normal. Lo que exceda es extra.
      jornada_horas: { type: Sequelize.DECIMAL(4, 2), allowNull: false, defaultValue: 8 },
      // Multiplicadores sobre el valor hora.
      factor_extra_50: { type: Sequelize.DECIMAL(4, 2), allowNull: false, defaultValue: 1.5 },
      factor_extra_100: { type: Sequelize.DECIMAL(4, 2), allowNull: false, defaultValue: 2 },
      // Si un día presente no tiene hora de salida no se pueden calcular las
      // extras. true = se paga la jornada normal; false = se marca para revisar
      // y no se liquida hasta que alguien complete el horario.
      dia_sin_salida_paga_jornada: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      vigencia_desde: { type: Sequelize.DATEONLY, allowNull: false },
      vigencia_hasta: { type: Sequelize.DATEONLY, allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("parametros_mano_obra", ["vigencia_desde"], {
      name: "parametros_mano_obra_vigencia",
      unique: true,
    });
    console.log("   ✅ tabla parametros_mano_obra");
  }

  // ------------------------------------------------------------ liquidaciones
  // La quincena. Nace en borrador y se puede recalcular todo lo que haga falta;
  // al cerrarla se congela en un snapshot y recién ahí genera el Gasto.
  if (!tablas.includes("liquidaciones")) {
    await queryInterface.createTable("liquidaciones", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      obra_id: { type: Sequelize.INTEGER, allowNull: false },
      periodo: { type: Sequelize.STRING(7), allowNull: false }, // AAAA-MM
      quincena: { type: Sequelize.INTEGER, allowNull: false }, // 1 o 2
      fecha_desde: { type: Sequelize.DATEONLY, allowNull: false },
      fecha_hasta: { type: Sequelize.DATEONLY, allowNull: false },
      estado: {
        type: Sequelize.ENUM("borrador", "cerrada", "anulada"),
        allowNull: false,
        defaultValue: "borrador",
      },
      total_bruto: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      total_cargas: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      total: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      // El Gasto de tipo mano_obra que generó al cerrarse. Así la comparativa,
      // el costo real y el prorrateo la toman sin cambiar nada.
      gasto_id: { type: Sequelize.INTEGER, allowNull: true },
      // Congelado al cerrar: jornales y parámetros usados, y el detalle. Si
      // mañana cambia el jornal, esta quincena sigue diciendo lo mismo.
      snapshot: { type: Sequelize.JSON, allowNull: true },
      // Días presentes sin hora de salida u otros avisos, para que no pasen
      // desapercibidos.
      advertencias: { type: Sequelize.JSON, allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      cerrado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      cerrada_at: { type: Sequelize.DATE, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });
    // Una sola liquidación por obra y quincena.
    await queryInterface.addIndex("liquidaciones", ["obra_id", "periodo", "quincena"], {
      name: "liquidaciones_obra_periodo_unico",
      unique: true,
    });
    await queryInterface.addIndex("liquidaciones", ["estado"]);
    console.log("   ✅ tabla liquidaciones");
  }

  // ------------------------------------------------------- liquidacion_items
  // El detalle por empleado. Es lo que permite contestar "¿por qué le pagamos
  // esto?" sin recalcular nada.
  if (!tablas.includes("liquidacion_items")) {
    await queryInterface.createTable("liquidacion_items", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      liquidacion_id: { type: Sequelize.INTEGER, allowNull: false },
      empleado_id: { type: Sequelize.INTEGER, allowNull: false },
      // Copiados al momento de liquidar: si el empleado cambia de categoría
      // después, la quincena vieja sigue mostrando la que se le pagó.
      categoria: { type: Sequelize.ENUM(...CATEGORIAS), allowNull: false },
      jornal_aplicado: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      dias_trabajados: { type: Sequelize.DECIMAL(6, 2), allowNull: false, defaultValue: 0 },
      dias_ausente: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      horas_extra_50: { type: Sequelize.DECIMAL(6, 2), allowNull: false, defaultValue: 0 },
      horas_extra_100: { type: Sequelize.DECIMAL(6, 2), allowNull: false, defaultValue: 0 },
      importe_jornales: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      importe_extras: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      bruto: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      cargas: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      total: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      // Días que no se pudieron calcular (presente sin hora de salida).
      dias_a_revisar: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      detalle: { type: Sequelize.JSON, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("liquidacion_items", ["liquidacion_id"]);
    await queryInterface.addIndex("liquidacion_items", ["empleado_id"]);
    console.log("   ✅ tabla liquidacion_items");
  }
}

export async function down({ queryInterface }) {
  const tablas = nombresDe(await queryInterface.showAllTables());
  // De la hoja hacia la raíz: los items referencian la liquidación, la
  // asistencia referencia al empleado.
  const orden = [
    "liquidacion_items",
    "liquidaciones",
    "parametros_mano_obra",
    "jornales",
    "asistencias",
    "mapeo_obras",
    "empleados",
  ];
  for (const t of orden) {
    if (tablas.includes(t)) await queryInterface.dropTable(t);
  }
}
