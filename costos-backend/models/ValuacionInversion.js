import { sequelize, DataTypes } from "../database.js";

// Lo que valía una inversión en una fecha: el valor de la cuotaparte de un
// fondo, la cotización de un título o el tipo de cambio del día. Se cargan
// cada tanto (por ejemplo a fin de mes) y la última define la ganancia o
// pérdida acumulada mientras la inversión sigue vigente.

const ValuacionInversion = sequelize.define(
  "ValuacionInversion",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    inversion_id: { type: DataTypes.INTEGER, allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    // Precio por cuotaparte, por título o tipo de cambio (si se conoce).
    valor_unitario: { type: DataTypes.DECIMAL(18, 6), allowNull: true },
    // Lo que valía todo, en la moneda de la inversión.
    valor_total: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    observaciones: { type: DataTypes.STRING(300), allowNull: true },
  },
  { tableName: "valuaciones_inversion", freezeTableName: true, timestamps: true }
);

export default ValuacionInversion;
