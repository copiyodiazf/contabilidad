import { sequelize, DataTypes } from "../database.js";

// Lo que entra a una caja o vuelve de ella al banco, sin cheque de por medio
// (utils/cajas.js):
//   entrega     la empresa le da plata (transferencia o efectivo)
//   devolucion  devuelve lo que no gastó
// Ninguno de los dos es gasto ni ingreso: la plata cambia de lugar, sigue
// siendo de la empresa. Lo entregado con un cheque no va acá: es el cheque
// (cheques.caja_id), que entra a la caja cuando se debita.
export const TIPOS_MOVIMIENTO_CAJA = ["entrega", "devolucion"];
export const MEDIOS_MOVIMIENTO_CAJA = ["transferencia", "efectivo"];

const MovimientoCaja = sequelize.define(
  "MovimientoCaja",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    caja_id: { type: DataTypes.INTEGER, allowNull: false },
    tipo: { type: DataTypes.STRING(20), allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    medio: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "transferencia" },
    referencia: { type: DataTypes.STRING(100), allowNull: true },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "movimientos_caja", freezeTableName: true, timestamps: true, paranoid: true }
);

export default MovimientoCaja;
