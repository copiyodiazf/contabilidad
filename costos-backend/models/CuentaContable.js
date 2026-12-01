import { sequelize, DataTypes } from "../database.js";

export const TIPOS_CUENTA = ["activo", "pasivo", "patrimonio", "ingreso", "gasto"];

export const NOMBRE_TIPO_CUENTA = {
  activo: "Activo",
  pasivo: "Pasivo",
  patrimonio: "Patrimonio neto",
  ingreso: "Ingresos",
  gasto: "Gastos y costos",
};

// Una cuenta del plan.
//
// Solo las IMPUTABLES (las hojas del árbol) reciben asientos. Las de arriba
// son títulos que suman: imputar a "1.1 ACTIVO CORRIENTE" haría que el total
// de un rubro deje de ser la suma de sus cuentas.
//
// `clave_sistema` es cómo la encuentran los asientos automáticos. Se busca por
// clave y no por código a propósito: renumerar el plan es normal, y con la
// clave los automatismos siguen andando.
const CuentaContable = sequelize.define(
  "CuentaContable",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    codigo: { type: DataTypes.STRING(20), allowNull: false, unique: true },
    nombre: { type: DataTypes.STRING, allowNull: false },
    tipo: { type: DataTypes.ENUM(...TIPOS_CUENTA), allowNull: false },
    naturaleza: { type: DataTypes.ENUM("deudora", "acreedora"), allowNull: false },
    imputable: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    padre_codigo: { type: DataTypes.STRING(20), allowNull: true },
    nivel: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    clave_sistema: { type: DataTypes.STRING(50), allowNull: true },
    activa: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    del_sistema: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: "cuentas_contables", freezeTableName: true, timestamps: true }
);

export default CuentaContable;
