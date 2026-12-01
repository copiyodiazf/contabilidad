import { sequelize, DataTypes } from "../database.js";

// En qué se usó un saldo a favor con un proveedor (utils/saldoAFavor.js).
//
// El saldo nace cuando los cheques (o lo pagado en el momento) pasan la
// factura: queda en el gasto, en `saldo_a_favor`. Se consume de dos maneras:
//   - "aplicado": se usó para pagar otra factura del mismo proveedor. Hay un
//     pago con medio "saldo_a_favor" (`pago_id`), que no mueve la caja.
//   - "devuelto": el proveedor devolvió la plata. Entra a la caja.
// El proveedor es el mismo si tiene el mismo CUIT; sin CUIT, el mismo nombre.

const UsoSaldoAFavor = sequelize.define(
  "UsoSaldoAFavor",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    tipo: { type: DataTypes.ENUM("aplicado", "devuelto"), allowNull: false },
    proveedor: { type: DataTypes.STRING, allowNull: true },
    cuit: { type: DataTypes.STRING(20), allowNull: true },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    pago_id: { type: DataTypes.INTEGER, allowNull: true },
    // Solo en la devolución: cómo entró la plata (transferencia, efectivo, cheque).
    medio: { type: DataTypes.STRING(30), allowNull: true },
    observaciones: { type: DataTypes.STRING(300), allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    // El pago que lo usó se fue a la papelera con su gasto (utils/pagosDeGastoBorrado.js).
    borrado_con_el_gasto: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: "usos_saldo_a_favor", freezeTableName: true, timestamps: true, paranoid: true }
);

export default UsoSaldoAFavor;
