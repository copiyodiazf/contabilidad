import { sequelize, DataTypes } from "../database.js";

// Una caja en poder de una persona: plata de la empresa que tiene un socio
// para ir pagando gastos (utils/cajas.js). La propuso la contadora de MDF
// (27/10/2026): un socio recibió plata, pagó gastos de un mes y lo que le quedó
// lo gastó el mes siguiente. Sin caja, ese resto se cargaba como "gastos sin
// rendir" (un gasto que no era tal) o salía entero con el cheque, sin rubro.
//
// La caja no guarda su saldo: sale de lo que se le entregó (entregas y cheques
// debitados) menos lo que se pagó desde ella y lo que devolvió.
const Caja = sequelize.define(
  "Caja",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nombre: { type: DataTypes.STRING(120), allowNull: false },
    // De quién es. Puede no ser un socio (un encargado), y entonces vale el nombre.
    socio_id: { type: DataTypes.INTEGER, allowNull: true },
    activa: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "cajas", freezeTableName: true, timestamps: true, paranoid: true }
);

export default Caja;
