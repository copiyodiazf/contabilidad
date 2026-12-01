import { sequelize, DataTypes } from "../database.js";

// Un bien de uso: un rodado, una máquina, muebles y útiles o un equipo de
// computación.
//
// Comprarlo no es un costo del mes: lo que se "gasta" es su depreciación, año
// a año, durante su vida útil. Si está asignado a una obra, esa depreciación
// suma al costo de la obra; si es de la oficina, entra en el prorrateo como
// gasto de estructura. Ver utils/inversiones.js.

export const CLASES = ["rodados", "maquinarias", "muebles_utiles", "computacion"];

const BienUso = sequelize.define(
  "BienUso",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    clase: { type: DataTypes.ENUM(...CLASES), allowNull: false },
    descripcion: { type: DataTypes.STRING(300), allowNull: false },
    // Patente, número de serie, número de chasis.
    identificacion: { type: DataTypes.STRING(100), allowNull: true },

    fecha_alta: { type: DataTypes.DATEONLY, allowNull: false },
    valor_origen: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    vida_util_anios: { type: DataTypes.INTEGER, allowNull: false },
    valor_residual: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },

    // En qué obra está. null = en la oficina.
    obra_id: { type: DataTypes.INTEGER, allowNull: true },
    // La factura de compra, si se registró como gasto.
    gasto_id: { type: DataTypes.INTEGER, allowNull: true },
    gasto_admin_id: { type: DataTypes.INTEGER, allowNull: true },

    fecha_baja: { type: DataTypes.DATEONLY, allowNull: true },
    motivo_baja: { type: DataTypes.STRING(300), allowNull: true },
    valor_venta: { type: DataTypes.DECIMAL(15, 2), allowNull: true },

    observaciones: { type: DataTypes.TEXT, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "bienes_uso", freezeTableName: true, timestamps: true, paranoid: true }
);

export default BienUso;
