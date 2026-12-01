import { sequelize, DataTypes } from "../database.js";

// Una rendición de caja: el folio que trae un socio con los gastos que pagó
// de su bolsillo, y que la empresa le devuelve con un cheque.
//
// No guarda importes ni estado: salen de los movimientos del socio que la
// nombran (movimientos_socio.rendicion_id). Los "gasto_pagado" son los gastos
// del folio y los "reintegro" son los cheques con que se le devuelve. Así la
// rendición nunca puede decir algo distinto de la cuenta del socio.
// Ver utils/rendiciones.js.

const RendicionCaja = sequelize.define(
  "RendicionCaja",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    // Lo pone la contadora (sigue la numeración que traían de antes del sistema);
    // la pantalla propone el siguiente al más alto. Es lo que se anota en el folio
    // y en el cheque, y no se repite.
    numero: { type: DataTypes.INTEGER, allowNull: false, unique: true },
    socio_id: { type: DataTypes.INTEGER, allowNull: false },
    // El día en que se abrió (lo pone el sistema).
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    // El período que cubre: desde cuándo hasta cuándo el socio fue pagando.
    desde: { type: DataTypes.DATEONLY, allowNull: true },
    hasta: { type: DataTypes.DATEONLY, allowNull: true },
    observaciones: { type: DataTypes.STRING(300), allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "rendiciones_caja", freezeTableName: true, timestamps: true }
);

export default RendicionCaja;
