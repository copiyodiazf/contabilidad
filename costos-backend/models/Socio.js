import { sequelize, DataTypes } from "../database.js";

// Un socio de la empresa. Sus retiros, aportes y reintegros NO son gastos:
// no suman al costo ni se prorratean. Se llevan en su propia cuenta.

const Socio = sequelize.define(
  "Socio",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nombre: { type: DataTypes.STRING(150), allowNull: false },
    cuit: { type: DataTypes.STRING(20), allowNull: true },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
  },
  { tableName: "socios", freezeTableName: true, timestamps: true }
);

export default Socio;
