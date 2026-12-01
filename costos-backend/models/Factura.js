import { sequelize, DataTypes } from "../database.js";

// La factura de un certificado de obra.
//
// Tabla aparte y no columnas en `certificados` porque una factura puede
// anularse y reemplazarse: el certificado es uno, las facturas pueden ser
// varias a lo largo del tiempo.
//
// Mientras no tenga CAE es un borrador, no una factura: el CAE es lo que ARCA
// devuelve y lo único que la hace válida.

const Factura = sequelize.define(
  "Factura",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    certificado_id: { type: DataTypes.INTEGER, allowNull: false },

    tipo: { type: DataTypes.STRING(5), allowNull: false, defaultValue: "B" },
    punto_venta: { type: DataTypes.INTEGER, allowNull: true },
    numero: { type: DataTypes.STRING(20), allowNull: true },
    fecha_emision: { type: DataTypes.DATEONLY, allowNull: true },

    // Copiados al emitir: si mañana cambia el receptor, la factura vieja sigue
    // diciendo a quién se le hizo.
    cuit_receptor: { type: DataTypes.STRING(13), allowNull: true },
    razon_social_receptor: { type: DataTypes.STRING, allowNull: true },

    concepto: { type: DataTypes.TEXT, allowNull: true },
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },

    estado: {
      type: DataTypes.ENUM("pendiente", "emitida", "anulada"),
      allowNull: false,
      defaultValue: "pendiente",
    },

    via: { type: DataTypes.ENUM("manual", "arca"), allowNull: false, defaultValue: "manual" },
    cae: { type: DataTypes.STRING(20), allowNull: true },
    cae_vencimiento: { type: DataTypes.DATEONLY, allowNull: true },

    motivo_anulacion: { type: DataTypes.TEXT, allowNull: true },
    emitida_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "facturas", freezeTableName: true, timestamps: true, paranoid: true }
);

// Número completo para mostrar: 0003-00000127.
Factura.prototype.numeroCompleto = function () {
  if (!this.punto_venta || !this.numero) return null;
  return `${String(this.punto_venta).padStart(4, "0")}-${String(this.numero).padStart(8, "0")}`;
};

export default Factura;
