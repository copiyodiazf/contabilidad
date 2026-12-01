import { sequelize, DataTypes } from "../database.js";

// Un cobro de certificado que entró al banco y todavía no se sabe de qué obra
// es: la contadora lo ve en el extracto ("Gobierno de Santiago del Estero
// $85.683.210") antes de tener el detalle. Ya es plata que entró, así que
// cuenta en la caja desde el día del cobro, como "sin obra asignada". Cuando
// llega el dato, se imputa a uno o varios certificados o anticipos (que
// guardan cobro_sin_imputar_id): una transferencia del Gobierno suele pagar
// certificados de varias obras. Lo imputado no se guarda: sale de sumar lo
// que apunta acá (utils/cobrosSinImputar.js).
const CobroSinImputar = sequelize.define(
  "CobroSinImputar",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    // Quién pagó: "Gobierno de Santiago del Estero", "Municipalidad"…
    pagador: { type: DataTypes.STRING(150), allowNull: true },
    // N° de transferencia u orden de pago, como figura en el extracto.
    referencia: { type: DataTypes.STRING(120), allowNull: true },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "cobros_sin_imputar", freezeTableName: true, timestamps: true, paranoid: true }
);

export default CobroSinImputar;
