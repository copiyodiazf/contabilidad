import { sequelize, DataTypes } from "../database.js";

// Cada archivo de "Mis Comprobantes" que se sube.
//
// Guarda qué columnas se reconocieron: cuando un archivo sale mal, es lo
// primero que hay que mirar, y sin eso hay que adivinar.
const ImportacionArca = sequelize.define(
  "ImportacionArca",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    lado: { type: DataTypes.ENUM("emitido", "recibido"), allowNull: false, defaultValue: "recibido" },
    periodo_desde: { type: DataTypes.DATEONLY, allowNull: true },
    periodo_hasta: { type: DataTypes.DATEONLY, allowNull: true },
    archivo_nombre: { type: DataTypes.STRING, allowNull: true },
    filas_leidas: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    importados: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    duplicados: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    descartados: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    columnas_detectadas: { type: DataTypes.TEXT, allowNull: true },
    subido_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "importaciones_arca", freezeTableName: true, timestamps: true }
);

export default ImportacionArca;
