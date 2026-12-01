import { sequelize, DataTypes } from "../database.js";

// Las bajas de cada empleado (utils/empleadosBajas.js): cuándo dejó de trabajar
// y por qué. Mientras la baja está abierta (sin reingreso) el empleado figura
// inactivo; si vuelve, la baja queda en la historia con la fecha en que volvió.
//   fecha       el último día que trabajó
//   obra_id     la obra en la que estaba (su tramo se cerró ese día)
//   reingreso   el día en que volvió (NULL: sigue de baja)
const EmpleadoBaja = sequelize.define(
  "EmpleadoBaja",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    empleado_id: { type: DataTypes.INTEGER, allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    motivo: { type: DataTypes.STRING(30), allowNull: false },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
    obra_id: { type: DataTypes.INTEGER, allowNull: true },
    reingreso: { type: DataTypes.DATEONLY, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "empleados_bajas", freezeTableName: true, timestamps: true }
);

export default EmpleadoBaja;
