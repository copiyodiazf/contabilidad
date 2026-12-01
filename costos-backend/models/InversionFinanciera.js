import { sequelize, DataTypes } from "../database.js";

// Una inversión financiera de la empresa: plazo fijo, fondo común de
// inversión, títulos valores o compra de moneda extranjera.
//
// No es un gasto ni un costo de obra: es plata de la empresa colocada. Lo que
// sí es resultado son sus intereses (ganados o perdidos) y lo que falta
// devengar. Ver utils/inversiones.js para cómo se calculan.

export const TIPOS = ["titulos", "moneda_extranjera", "plazo_fijo", "fci"];
export const ESTADOS = ["vigente", "cancelada"];

const InversionFinanciera = sequelize.define(
  "InversionFinanciera",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tipo: { type: DataTypes.ENUM(...TIPOS), allowNull: false },
    descripcion: { type: DataTypes.STRING(300), allowNull: false },
    // Banco, agente de bolsa, sociedad gerente del fondo.
    entidad: { type: DataTypes.STRING, allowNull: true },
    // La moneda del capital y de las valuaciones. En moneda extranjera es ARS:
    // se invierten pesos y se valúa en pesos al tipo de cambio del día.
    moneda: { type: DataTypes.ENUM("ARS", "USD"), allowNull: false, defaultValue: "ARS" },

    fecha_confeccion: { type: DataTypes.DATEONLY, allowNull: false },
    fecha_vencimiento: { type: DataTypes.DATEONLY, allowNull: true },

    capital: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    // Cuotapartes, títulos o dólares comprados, y a qué precio.
    cantidad: { type: DataTypes.DECIMAL(18, 6), allowNull: true },
    precio_compra: { type: DataTypes.DECIMAL(18, 6), allowNull: true },
    // Tasa nominal anual, en %. Plazo fijo, o un título que paga interés.
    tna: { type: DataTypes.DECIMAL(8, 4), allowNull: true },

    estado: { type: DataTypes.ENUM(...ESTADOS), allowNull: false, defaultValue: "vigente" },
    // Al cobrarla, rescatarla o venderla.
    fecha_cancelacion: { type: DataTypes.DATEONLY, allowNull: true },
    monto_cobrado: { type: DataTypes.DECIMAL(15, 2), allowNull: true },

    referencia: { type: DataTypes.STRING, allowNull: true },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "inversiones_financieras", freezeTableName: true, timestamps: true, paranoid: true }
);

export default InversionFinanciera;
