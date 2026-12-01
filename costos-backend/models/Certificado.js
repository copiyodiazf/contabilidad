import { sequelize, DataTypes } from "../database.js";

// Certificado de avance de obra. Se presenta y se cobra ~1 mes después.
// El neto que entra = monto − amortización del anticipo − fondo de reparo.
// estado: 'presentado' | 'cobrado'
const Certificado = sequelize.define(
  "Certificado",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    numero: { type: DataTypes.STRING, allowNull: false },
    monto: { type: DataTypes.DECIMAL(15, 2), allowNull: false }, // bruto certificado
    fecha_presentacion: { type: DataTypes.DATEONLY, allowNull: false },
    estado: {
      type: DataTypes.ENUM("presentado", "cobrado"),
      allowNull: false,
      defaultValue: "presentado",
    },
    fecha_cobro: { type: DataTypes.DATEONLY, allowNull: true }, // real, si ya se cobró
    observaciones: { type: DataTypes.TEXT, allowNull: true },
    // De lo cobrado (que está en `monto`), cuánto fue devolución del fondo de
    // reparo: hay comitentes que lo devuelven junto con el certificado, en otra
    // transferencia. No suma nada: solo abre el cobro en sus dos partes.
    devolucion_fondo_reparo: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    // "certificado" o "devolucion_fondo_reparo": la devolución que se presenta
    // y se cobra aparte del certificado (Parque de la Chacarera, cert. 6). Es
    // plata que entra como un certificado, pero no se factura ni se le retiene
    // fondo de reparo; `numero` es el del certificado cuyo fondo se devuelve.
    tipo: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "certificado" },
    // El fondo de reparo que se cobra aparte va siempre atado al certificado
    // cuyo fondo se devuelve (pedido de un socio, 21/10/2026): antes el número se
    // escribía a mano y podía no ser de ningún certificado de la obra.
    certificado_origen_id: { type: DataTypes.INTEGER, allowNull: true },
    // Si se cobró con un cobro que entró sin obra asignada y después se imputó
    // a este certificado (models/CobroSinImputar.js).
    cobro_sin_imputar_id: { type: DataTypes.INTEGER, allowNull: true },

    // ── Importado del sistema de certificaciones ─────────────────────────
    // origen + origen_id identifican al certificado del otro sistema: es la
    // llave para reimportar sin duplicar.
    origen: { type: DataTypes.STRING(30), allowNull: true },
    origen_id: { type: DataTypes.INTEGER, allowNull: true },

    // Los dos números que definen el importe a facturar, que NO es `monto`:
    // monto es el neto que la obra cobra; a facturar va subtotal menos la
    // devolución del anticipo.
    subtotal: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    deduccion_anticipo: { type: DataTypes.DECIMAL(15, 2), allowNull: true },

    // El período que certifica. Va en el concepto de la factura.
    periodo_desde: { type: DataTypes.DATEONLY, allowNull: true },
    periodo_hasta: { type: DataTypes.DATEONLY, allowNull: true },

    // Define a quién se le factura y con qué regla se calcula el importe.
    reparticion: {
      type: DataTypes.ENUM("municipalidad_sgo", "direccion_arquitectura"),
      allowNull: true,
    },

    importado_at: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: "certificados", freezeTableName: true, timestamps: true, paranoid: true }
);

export default Certificado;
