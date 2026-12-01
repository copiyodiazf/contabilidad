import { sequelize, DataTypes } from "../database.js";

export const TIPOS_GASTO = ["mano_obra", "materiales", "equipos", "gastos_generales"];

export const NOMBRE_TIPO = {
  mano_obra: "Mano de obra",
  materiales: "Materiales",
  equipos: "Equipos",
  gastos_generales: "Gastos generales",
};

// Una línea del presupuesto.
//
// El `tipo` es el mismo que el de los gastos y es la llave de la comparación:
// está SIEMPRE. El `rubro_flujo_id` abre más fino pero solo existe donde
// alguien lo clasificó, así que es opcional — presupuestar solo por rubro
// dejaría afuera la mitad de la plata del informe.
const PresupuestoItem = sequelize.define(
  "PresupuestoItem",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    presupuesto_id: { type: DataTypes.INTEGER, allowNull: false },
    tipo: { type: DataTypes.ENUM(...TIPOS_GASTO), allowNull: false },
    rubro_flujo_id: { type: DataTypes.INTEGER, allowNull: true },
    descripcion: { type: DataTypes.STRING, allowNull: true },
    monto: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  },
  { tableName: "presupuesto_items", freezeTableName: true, timestamps: true }
);

export default PresupuestoItem;
