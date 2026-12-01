import { sequelize, DataTypes } from "../database.js";

// Una cuenta desde la que se emiten cheques: "BSE MDF", "BSE Falube",
// "Galicia MDF". La contadora separa los pagos por cuenta, y la conciliación
// se hace contra el extracto de cada una.

const CuentaBancaria = sequelize.define(
  "CuentaBancaria",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    // Cómo se la reconoce: "BSE MDF".
    nombre: { type: DataTypes.STRING(100), allowNull: false },
    banco: { type: DataTypes.STRING(100), allowNull: true },
    // De quién es la cuenta: la propia empresa u otra (Falube, una UTE).
    titular: { type: DataTypes.STRING(150), allowNull: true },
    numero: { type: DataTypes.STRING(50), allowNull: true },
    activa: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "cuentas_bancarias", freezeTableName: true, timestamps: true }
);

export default CuentaBancaria;
