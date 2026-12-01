import { sequelize, DataTypes } from "../database.js";

// Por qué obras pasó cada empleado y desde cuándo (utils/empleadosObras.js).
// La obra de hoy está también en empleados.obra_id, que es lo que leen los
// listados; esto es la historia, para saber quiénes tenía una obra en un mes.
//   desde  el primer día en la obra (NULL: estaba desde antes de que se
//          llevara la historia)
//   hasta  el último día (NULL: sigue ahí)
const EmpleadoObra = sequelize.define(
  "EmpleadoObra",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    empleado_id: { type: DataTypes.INTEGER, allowNull: false },
    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    desde: { type: DataTypes.DATEONLY, allowNull: true },
    hasta: { type: DataTypes.DATEONLY, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "empleados_obras", freezeTableName: true, timestamps: true }
);

export default EmpleadoObra;
