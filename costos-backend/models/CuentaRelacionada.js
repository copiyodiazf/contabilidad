import { sequelize, DataTypes } from "../database.js";

// Otra empresa (o persona) con la que la empresa se presta plata o se paga
// cosas: Falube y MDF entre sí, cada UTE, Segundo Siglo, cada socio.
//
// La oficina de compras compra para las dos empresas: a veces Falube paga una
// factura que es de MDF, o al revés. Eso no es un gasto de quien pagó ni deja
// saldada la deuda de quien usó el material: nace una deuda entre las dos, que
// sigue abierta hasta que se devuelve. Esta es la cuenta donde se lleva.

export const TIPOS_CUENTA = ["empresa", "ute", "socio", "otro"];

const CuentaRelacionada = sequelize.define(
  "CuentaRelacionada",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nombre: { type: DataTypes.STRING, allowNull: false },
    tipo: { type: DataTypes.ENUM(...TIPOS_CUENTA), allowNull: false, defaultValue: "empresa" },
    cuit: { type: DataTypes.STRING(20), allowNull: true },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "cuentas_relacionadas", freezeTableName: true, timestamps: true, paranoid: true }
);

export default CuentaRelacionada;
