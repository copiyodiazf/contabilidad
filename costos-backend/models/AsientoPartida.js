import { sequelize, DataTypes } from "../database.js";

// Un renglón del asiento.
//
// Debe y haber van en dos columnas y no en una con signo: así es como se lee
// un libro diario, y un error de signo salta a la vista en vez de esconderse
// adentro de un número negativo.
//
// Una partida es debe O haber, nunca las dos.
const AsientoPartida = sequelize.define(
  "AsientoPartida",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    asiento_id: { type: DataTypes.INTEGER, allowNull: false },
    cuenta_id: { type: DataTypes.INTEGER, allowNull: false },
    debe: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    haber: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    detalle: { type: DataTypes.STRING(300), allowNull: true },
    // La obra en la partida —y no solo en el asiento— permite un mayor por
    // obra sin tener que abrir una cuenta por obra, que haría un plan
    // inmanejable a los cinco proyectos.
    obra_id: { type: DataTypes.INTEGER, allowNull: true },
    orden: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  { tableName: "asiento_partidas", freezeTableName: true, timestamps: true }
);

export default AsientoPartida;
