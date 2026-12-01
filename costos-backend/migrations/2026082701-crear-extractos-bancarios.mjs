// Conciliación bancaria: el extracto que manda el banco y sus movimientos.
//
// Las contadoras hoy concilian a mano: imprimen el resumen del banco y lo van
// tildando contra los cheques del sistema. Con estas dos tablas el extracto
// entra al sistema y queda un registro de qué movimiento se enganchó con qué
// cheque o gasto, quién lo confirmó y cuándo.
//
// El importe va CON SIGNO (negativo = salió plata). Un solo campo con signo en
// vez de dos columnas débito/crédito: de esa ambigüedad salen la mitad de los
// errores al leer un resumen.
// Idempotente.

const nombresDe = (tablas) => tablas.map((t) => (typeof t === "string" ? t : t.tableName));

export async function up({ queryInterface, Sequelize }) {
  const tablas = nombresDe(await queryInterface.showAllTables());

  if (!tablas.includes("extractos_bancarios")) {
    await queryInterface.createTable("extractos_bancarios", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      banco: { type: Sequelize.STRING, allowNull: true },
      cuenta: { type: Sequelize.STRING, allowNull: true },
      periodo_desde: { type: Sequelize.DATEONLY, allowNull: true },
      periodo_hasta: { type: Sequelize.DATEONLY, allowNull: true },
      saldo_inicial: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
      saldo_final: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
      archivo_nombre: { type: Sequelize.STRING, allowNull: true },
      archivo_url: { type: Sequelize.STRING(500), allowNull: true },
      archivo_public_id: { type: Sequelize.STRING, allowNull: true },
      archivo_resource_type: { type: Sequelize.STRING, allowNull: true },
      origen_parseo: {
        type: Sequelize.ENUM("planilla", "claude"),
        allowNull: false,
        defaultValue: "planilla",
      },
      observaciones: { type: Sequelize.TEXT, allowNull: true },
      subido_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });
    console.log("   ✅ tabla extractos_bancarios");
  }

  if (!tablas.includes("movimientos_bancarios")) {
    await queryInterface.createTable("movimientos_bancarios", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      extracto_id: { type: Sequelize.INTEGER, allowNull: false },
      orden: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      fecha: { type: Sequelize.DATEONLY, allowNull: false },
      descripcion: { type: Sequelize.TEXT, allowNull: true },
      referencia: { type: Sequelize.STRING, allowNull: true },
      importe: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      saldo: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
      estado: {
        type: Sequelize.ENUM("pendiente", "conciliado", "ignorado"),
        allowNull: false,
        defaultValue: "pendiente",
      },
      cheque_id: { type: Sequelize.INTEGER, allowNull: true },
      gasto_id: { type: Sequelize.INTEGER, allowNull: true },
      gasto_admin_id: { type: Sequelize.INTEGER, allowNull: true },
      conciliado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      conciliado_at: { type: Sequelize.DATE, allowNull: true },
      sugerencia_aplicada: { type: Sequelize.JSON, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });

    await queryInterface.addIndex("movimientos_bancarios", ["extracto_id"]);
    await queryInterface.addIndex("movimientos_bancarios", ["cheque_id"]);
    // El buscador de candidatos entra siempre por importe y fecha.
    await queryInterface.addIndex("movimientos_bancarios", ["fecha"]);
    await queryInterface.addIndex("movimientos_bancarios", ["estado"]);
    console.log("   ✅ tabla movimientos_bancarios");
  }
}

export async function down({ queryInterface }) {
  const tablas = nombresDe(await queryInterface.showAllTables());
  // Primero los movimientos: tienen la referencia al extracto.
  if (tablas.includes("movimientos_bancarios")) await queryInterface.dropTable("movimientos_bancarios");
  if (tablas.includes("extractos_bancarios")) await queryInterface.dropTable("extractos_bancarios");
}
