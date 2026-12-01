// Facturación de certificados de obra.
//
// Hoy el certificado se carga dos veces: en el sistema de certificaciones, que
// es donde se arma, y otra vez a mano en Ingresos de este sistema. Además, para
// facturarlo alguien tiene que abrir la planilla, buscar el subtotal, restarle
// la devolución del anticipo y tipear todo en el portal de ARCA.
//
// Estas tablas cierran ese circuito:
//   certificados (+columnas)   el certificado importado, con lo que hace falta
//                              para facturarlo
//   receptores_factura         a quién se le factura: CUIT y razón social del
//                              comitente, cargados por pantalla
//   facturas                   la factura de cada certificado
//
// El importe a facturar NO es el subtotal ni el total neto:
//
//   Municipalidad:  subtotal − devolución del anticipo financiero
//
//   El fondo de reparo y la tasa de inspección son retenciones que el
//   comitente hace AL PAGAR: no salen de la factura. La devolución del
//   anticipo sí, porque es plata que ya se facturó y se está devolviendo.
//
//   Dirección de Arquitectura: TODAVÍA SIN DEFINIR. El sistema no adivina:
//   marca esos certificados y se niega a proponer una factura hasta que la
//   regla esté cargada.
//
// Idempotente.

const nombresDe = (tablas) => tablas.map((t) => (typeof t === "string" ? t : t.tableName));

const REPARTICIONES = ["municipalidad_sgo", "direccion_arquitectura"];

export async function up({ queryInterface, Sequelize }) {
  const tablas = nombresDe(await queryInterface.showAllTables());

  // ── certificados: de dónde vino y con qué números se factura ──────────────
  if (tablas.includes("certificados")) {
    const cols = await queryInterface.describeTable("certificados");
    const agregar = async (nombre, definicion) => {
      if (!cols[nombre]) {
        await queryInterface.addColumn("certificados", nombre, definicion);
        console.log(`   ✅ certificados.${nombre}`);
      }
    };

    // Espejo: qué certificado del otro sistema es éste. Es la llave para
    // reimportar sin duplicar.
    await agregar("origen", { type: Sequelize.STRING(30), allowNull: true });
    await agregar("origen_id", { type: Sequelize.INTEGER, allowNull: true });

    // Los dos números que definen el importe a facturar. Vienen calculados del
    // sistema de certificaciones; acá no se recalculan.
    await agregar("subtotal", { type: Sequelize.DECIMAL(15, 2), allowNull: true });
    await agregar("deduccion_anticipo", { type: Sequelize.DECIMAL(15, 2), allowNull: true });

    // El período que certifica. Va en el concepto de la factura.
    await agregar("periodo_desde", { type: Sequelize.DATEONLY, allowNull: true });
    await agregar("periodo_hasta", { type: Sequelize.DATEONLY, allowNull: true });

    // Quién es el comitente. Define a quién se le factura y con qué regla se
    // calcula el importe.
    await agregar("reparticion", { type: Sequelize.ENUM(...REPARTICIONES), allowNull: true });

    await agregar("importado_at", { type: Sequelize.DATE, allowNull: true });

    const indices = await queryInterface.showIndex("certificados");
    if (!indices.some((i) => i.name === "certificados_origen_unico")) {
      await queryInterface.addIndex("certificados", ["origen", "origen_id"], {
        name: "certificados_origen_unico",
        unique: true,
      });
      console.log("   ✅ índice certificados_origen_unico");
    }
  }

  // ── receptores_factura ────────────────────────────────────────────────────
  // A quién se le factura. NO va escrito en el código: un CUIT mal cargado es
  // una factura para anular, y quien tiene el dato correcto —el de la
  // constancia de inscripción de ARCA— es la contadora, no el programador.
  if (!tablas.includes("receptores_factura")) {
    await queryInterface.createTable("receptores_factura", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      // Con qué repartición del sistema de certificaciones se corresponde.
      reparticion: { type: Sequelize.ENUM(...REPARTICIONES), allowNull: false },
      cuit: { type: Sequelize.STRING(13), allowNull: false },
      // Tal cual figura en ARCA, no como se lo llama en la calle.
      razon_social: { type: Sequelize.STRING, allowNull: false },
      domicilio: { type: Sequelize.STRING, allowNull: true },
      // IVA Sujeto Exento, No Alcanzado, Responsable Inscripto...
      condicion_iva: { type: Sequelize.STRING(60), allowNull: true },
      // Factura B: el IVA no se discrimina, va incluido en el precio.
      tipo_comprobante: { type: Sequelize.STRING(5), allowNull: false, defaultValue: "B" },
      activo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      observacion: { type: Sequelize.STRING, allowNull: true },
      creado_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex("receptores_factura", ["reparticion"], {
      name: "receptores_factura_reparticion_unica",
      unique: true,
    });
    console.log("   ✅ tabla receptores_factura");
  }

  // ── facturas ──────────────────────────────────────────────────────────────
  // Tabla aparte y no columnas en certificados, porque una factura puede
  // anularse y reemplazarse: el certificado es uno, las facturas pueden ser
  // varias a lo largo del tiempo.
  if (!tablas.includes("facturas")) {
    await queryInterface.createTable("facturas", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      certificado_id: { type: Sequelize.INTEGER, allowNull: false },

      tipo: { type: Sequelize.STRING(5), allowNull: false, defaultValue: "B" },
      punto_venta: { type: Sequelize.INTEGER, allowNull: true },
      numero: { type: Sequelize.STRING(20), allowNull: true },
      fecha_emision: { type: Sequelize.DATEONLY, allowNull: true },

      // Copiados al emitir: si mañana cambia el receptor, la factura vieja
      // sigue diciendo a quién se le hizo.
      cuit_receptor: { type: Sequelize.STRING(13), allowNull: true },
      razon_social_receptor: { type: Sequelize.STRING, allowNull: true },

      // "Certificado N° 2 correspondiente a la obra Jardín Municipal N° 12"
      concepto: { type: Sequelize.TEXT, allowNull: true },
      importe: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },

      estado: {
        type: Sequelize.ENUM("pendiente", "emitida", "anulada"),
        allowNull: false,
        defaultValue: "pendiente",
      },

      // Cómo se emitió: a mano en el portal de ARCA, o por web service.
      via: { type: Sequelize.ENUM("manual", "arca"), allowNull: false, defaultValue: "manual" },
      // El CAE es lo que hace válida a la factura. Sin él es un borrador.
      cae: { type: Sequelize.STRING(20), allowNull: true },
      cae_vencimiento: { type: Sequelize.DATEONLY, allowNull: true },

      // Por qué se anuló, y con qué nota de crédito.
      motivo_anulacion: { type: Sequelize.TEXT, allowNull: true },

      emitida_por_id: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE, allowNull: true },
    });
    await queryInterface.addIndex("facturas", ["certificado_id"]);
    await queryInterface.addIndex("facturas", ["estado"]);
    console.log("   ✅ tabla facturas");
  }
}

export async function down({ queryInterface }) {
  const tablas = nombresDe(await queryInterface.showAllTables());
  if (tablas.includes("facturas")) await queryInterface.dropTable("facturas");
  if (tablas.includes("receptores_factura")) await queryInterface.dropTable("receptores_factura");

  if (tablas.includes("certificados")) {
    const cols = await queryInterface.describeTable("certificados");
    for (const c of [
      "origen", "origen_id", "subtotal", "deduccion_anticipo",
      "periodo_desde", "periodo_hasta", "reparticion", "importado_at",
    ]) {
      if (cols[c]) await queryInterface.removeColumn("certificados", c);
    }
  }
}
