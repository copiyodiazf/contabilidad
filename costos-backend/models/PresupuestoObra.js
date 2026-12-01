import { sequelize, DataTypes } from "../database.js";

export const MOTIVOS_PRESUPUESTO = [
  "original", "redeterminacion", "adicional", "replanteo", "correccion",
];

export const NOMBRE_MOTIVO = {
  original: "Presupuesto original",
  redeterminacion: "Redeterminación de precios",
  adicional: "Adicional de obra",
  replanteo: "Replanteo",
  correccion: "Corrección",
};

// Cuánto se espera GASTAR en la obra. El pliego dice lo que se cobra; esto
// dice lo que se espera que cueste, y entre los dos está el margen.
//
// Versionado: en obra pública el presupuesto cambia (redeterminación,
// adicional, replanteo). Pisarlo perdería contra qué se venía midiendo y un
// desvío explicado por una redeterminación parecería un descontrol.
const PresupuestoObra = sequelize.define(
  "PresupuestoObra",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    motivo: {
      type: DataTypes.ENUM(...MOTIVOS_PRESUPUESTO),
      allowNull: false,
      defaultValue: "original",
    },
    descripcion: { type: DataTypes.STRING, allowNull: true },
    vigente_desde: { type: DataTypes.DATEONLY, allowNull: false },
    // Una sola vigente por obra: el informe compara contra ESA.
    vigente: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "presupuestos_obra", freezeTableName: true, timestamps: true }
);

export default PresupuestoObra;
