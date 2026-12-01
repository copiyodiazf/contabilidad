import { sequelize, DataTypes } from "../database.js";

// Un extracto bancario subido para conciliar: el resumen de una cuenta en un
// período. El archivo original queda guardado (Cloudinary) porque es el
// respaldo de la conciliación: si alguien discute un movimiento, hay que poder
// volver al PDF que mandó el banco.

const ExtractoBancario = sequelize.define(
  "ExtractoBancario",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    banco: { type: DataTypes.STRING, allowNull: true },
    cuenta: { type: DataTypes.STRING, allowNull: true },
    // El CUIT del titular, como lo trae el archivo del banco: con él se reconoce
    // la plata entre cuentas propias aunque el servidor no tenga ARCA_CUIT.
    cuit_titular: { type: DataTypes.STRING(11), allowNull: true },
    periodo_desde: { type: DataTypes.DATEONLY, allowNull: true },
    periodo_hasta: { type: DataTypes.DATEONLY, allowNull: true },
    saldo_inicial: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    saldo_final: { type: DataTypes.DECIMAL(15, 2), allowNull: true },

    archivo_nombre: { type: DataTypes.STRING, allowNull: true },
    archivo_url: { type: DataTypes.STRING, allowNull: true },
    archivo_public_id: { type: DataTypes.STRING, allowNull: true },
    archivo_resource_type: { type: DataTypes.STRING, allowNull: true },

    // Cómo se leyó el archivo. Sirve para saber de quién desconfiar cuando un
    // movimiento salió mal: la planilla se lee sola; el PDF con texto (el del
    // BSE) se lee por columnas y se controla con el saldo de cada renglón
    // ("pdf"); el escaneado o con otro formato lo lee Claude.
    origen_parseo: {
      type: DataTypes.ENUM("planilla", "claude", "pdf"),
      allowNull: false,
      defaultValue: "planilla",
    },
    // Lo que dijo el lector cuando algo no cerró (ej: no encontró columnas).
    observaciones: { type: DataTypes.TEXT, allowNull: true },

    subido_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "extractos_bancarios", freezeTableName: true, timestamps: true, paranoid: true }
);

export default ExtractoBancario;
