import { sequelize, DataTypes } from "../database.js";

// Qué parte de qué comprobante cancela un pago.
//
// Es la tabla del medio de una relación de muchos a muchos, y por eso existe:
//   · un pago puede cancelar VARIAS facturas (un cheque que paga dos)
//   · una factura puede necesitar VARIOS pagos (tres cuotas)
//
// El `importe` es la clave: no se imputa "el pago", se imputa CUÁNTO de ese
// pago va a cada factura. Un cheque de $100.000 puede ir $70.000 a una factura
// y $30.000 a otra.

const PagoImputacion = sequelize.define(
  "PagoImputacion",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    pago_id: { type: DataTypes.INTEGER, allowNull: false },

    // Una de las dos, nunca las dos: el comprobante es de obra o administrativo.
    gasto_id: { type: DataTypes.INTEGER, allowNull: true },
    gasto_admin_id: { type: DataTypes.INTEGER, allowNull: true },

    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    // Contra una factura en dólares: `importe` es lo que cancela en pesos al
    // cambio de la factura, importe_moneda los dólares que cancela, y
    // diferencia_cambio lo que salió de más (o de menos) en pesos por pagarla
    // otro día. importe + diferencia_cambio = lo que salió de verdad.
    importe_moneda: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    diferencia_cambio: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    // Se fue a la papelera con su gasto y vuelve con él (utils/pagosDeGastoBorrado.js).
    borrado_con_el_gasto: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: "pago_imputaciones", freezeTableName: true, timestamps: true, paranoid: true }
);

export default PagoImputacion;
