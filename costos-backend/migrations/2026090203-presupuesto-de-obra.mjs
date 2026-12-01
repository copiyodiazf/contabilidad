// Presupuesto de obra: cuánto se espera GASTAR, abierto por rubro.
//
// ── El número que faltaba ────────────────────────────────────────────────
//
// El pliego dice lo que MDF COBRA. Nadie tenía cargado lo que espera GASTAR,
// y entre los dos está el margen. Sin este dato:
//
//   · el margen proyectado no se puede calcular (hoy sale en null)
//   · no hay forma de avisar a mitad de obra que un rubro se está yendo:
//     "llevás gastado el 90% de mano de obra y la obra va por el 60%"
//
// El costo real y el avance ya están. Faltaba contra qué compararlos.
//
// ── Por qué versionado ───────────────────────────────────────────────────
//
// En obra pública el presupuesto cambia: una redeterminación, un adicional, un
// replanteo de la mitad para adelante. Si el presupuesto se pisara, se perdería
// contra qué se venía midiendo, y un desvío que se explicaba por una
// redeterminación pasaría a parecer un descontrol.
//
// Por eso cada cambio es una VERSIÓN nueva y las viejas quedan. Una sola está
// vigente por obra, y el informe siempre compara contra esa.
//
// Idempotente.

const nombresDe = (tablas) => tablas.map((t) => (typeof t === "string" ? t : t.tableName));

export async function up({ queryInterface, Sequelize }) {
  const tablas = nombresDe(await queryInterface.showAllTables());

  if (!tablas.includes("presupuestos_obra")) {
    await queryInterface.createTable("presupuestos_obra", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      obra_id: { type: Sequelize.INTEGER, allowNull: false },
      version: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },

      // Por qué se armó esta versión. En una redeterminación es el dato que
      // después explica el salto entre una versión y la siguiente.
      motivo: {
        type: Sequelize.ENUM("original", "redeterminacion", "adicional", "replanteo", "correccion"),
        allowNull: false,
        defaultValue: "original",
      },
      descripcion: { type: Sequelize.STRING, allowNull: true },
      vigente_desde: { type: Sequelize.DATEONLY, allowNull: false },

      // Una sola vigente por obra: el informe compara contra ESA.
      vigente: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },

      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("presupuestos_obra", ["obra_id", "vigente"], {
      name: "presupuesto_obra_vigente",
    });
    await queryInterface.addIndex("presupuestos_obra", ["obra_id", "version"], {
      unique: true, name: "presupuesto_obra_version",
    });
    console.log("   ✅ presupuestos_obra");
  }

  if (!tablas.includes("presupuesto_items")) {
    await queryInterface.createTable("presupuesto_items", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      presupuesto_id: { type: Sequelize.INTEGER, allowNull: false },

      // El tipo es el mismo que el de los gastos. Es la llave de la
      // comparación: el rubro es más fino pero solo está donde alguien lo
      // clasificó, y el tipo está SIEMPRE. Presupuestar por algo que la mitad
      // de los gastos no tiene daría un informe con la mitad de la plata
      // afuera.
      tipo: {
        type: Sequelize.ENUM("mano_obra", "materiales", "equipos", "gastos_generales"),
        allowNull: false,
      },
      // Opcional, para abrir más fino donde se pueda.
      rubro_flujo_id: { type: Sequelize.INTEGER, allowNull: true },

      descripcion: { type: Sequelize.STRING, allowNull: true },
      monto: { type: Sequelize.DECIMAL(15, 2), allowNull: false },

      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("presupuesto_items", ["presupuesto_id"], {
      name: "presupuesto_items_cabecera",
    });
    console.log("   ✅ presupuesto_items");
  }
}

export async function down({ queryInterface }) {
  const tablas = nombresDe(await queryInterface.showAllTables());
  if (tablas.includes("presupuesto_items")) await queryInterface.dropTable("presupuesto_items");
  if (tablas.includes("presupuestos_obra")) await queryInterface.dropTable("presupuestos_obra");
}
