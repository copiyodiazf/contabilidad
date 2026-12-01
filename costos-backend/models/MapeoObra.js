import { sequelize, DataTypes } from "../database.js";

// La obra de acá contra la obra del sistema de asistencia.
//
// Los id NO coinciden entre los dos sistemas: la obra 1 de asistencia no es la
// obra 1 de costos. Sin esta tabla el costo de mano de obra caería en la obra
// equivocada sin que nadie se entere, que es la peor forma de fallar.
//
// Se configura una vez por obra, a mano, desde la pantalla de mapeo. Una obra
// del origen apunta a una sola obra de acá; al revés puede haber varias (dos
// obras de asistencia que en costos son la misma).

const MapeoObra = sequelize.define(
  "MapeoObra",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },

    obra_id: { type: DataTypes.INTEGER, allowNull: false },

    origen: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "asistencia" },
    origen_obra_id: { type: DataTypes.INTEGER, allowNull: false },
    // Copiado del origen para poder mostrar contra qué obra se mapeó sin ir a
    // preguntarle a la otra base.
    origen_obra_nombre: { type: DataTypes.STRING, allowNull: true },

    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  {
    tableName: "mapeo_obras",
    freezeTableName: true,
    timestamps: true,
  }
);

export default MapeoObra;
