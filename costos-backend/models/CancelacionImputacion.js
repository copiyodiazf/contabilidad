import { sequelize, DataTypes } from "../database.js";

// Cuánto de una devolución (o cobro) va a cada deuda (o crédito).
// Muchos a muchos, igual que pago_imputaciones con las facturas.
//
//   importe                 lo que se cancela de la deuda, medido como la
//                           deuda: en su moneda y, si es de materiales, a la
//                           cotización del día que se recibió. Es lo que baja
//                           el saldo.
//   cantidad                en materiales: las unidades que se cancelan.
//   cotizacion_devolucion   en materiales: el precio unitario el día que se
//                           devuelve. En dólares pagados en pesos no se usa
//                           (el tipo de cambio está en la cancelación).
//   importe_pagado          lo que se entregó por esta deuda, en la moneda de
//                           la devolución (o el valor del material devuelto).
//   diferencia              lo entregado menos lo que valía al recibirlo:
//                           diferencia de cotización (materiales) o de cambio
//                           (dólares pagados en pesos), en `moneda_diferencia`.

const CancelacionImputacion = sequelize.define(
  "CancelacionImputacion",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    cancelacion_id: { type: DataTypes.INTEGER, allowNull: false },
    obligacion_id: { type: DataTypes.INTEGER, allowNull: false },
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    cantidad: { type: DataTypes.DECIMAL(15, 3), allowNull: true },
    cotizacion_devolucion: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    importe_pagado: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    diferencia: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    moneda_diferencia: { type: DataTypes.STRING(3), allowNull: true },
  },
  { tableName: "cancelacion_imputaciones", freezeTableName: true, timestamps: true }
);

export default CancelacionImputacion;
