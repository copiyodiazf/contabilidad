import { sequelize, DataTypes } from "../database.js";

// El dólar oficial del Banco Nación de cada fecha, guardado la primera vez que
// se pide. Así una fecha ya consultada no depende de internet, y la
// cotización con que se cargó un gasto no cambia si la fuente la corrige
// después. Ver utils/moneda.js.
const CotizacionDolar = sequelize.define(
  "CotizacionDolar",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    fecha: { type: DataTypes.DATEONLY, allowNull: false, unique: true },
    compra: { type: DataTypes.DECIMAL(14, 4), allowNull: true },
    venta: { type: DataTypes.DECIMAL(14, 4), allowNull: false },
    fuente: { type: DataTypes.STRING(60), allowNull: true },
  },
  { tableName: "cotizaciones_dolar", freezeTableName: true, timestamps: true }
);

export default CotizacionDolar;
