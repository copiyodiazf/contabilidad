import { sequelize, DataTypes } from "../database.js";

// Un mes cerrado es un mes que ya se informó: no se le tocan más los números.
//
// Sin esto, hoy alguien puede editar un gasto de un mes que la contadora ya
// presentó, y el informe deja de coincidir con el sistema sin que nadie se
// entere. Con libro IVA y balances en el horizonte eso pasa de incómodo a
// inaceptable.
//
// La fila NO se borra al reabrir: queda con estado "abierto" y con quién y por
// qué lo reabrió. Reabrir un período cerrado es exactamente el movimiento que
// después hay que poder explicar.

const PeriodoCierre = sequelize.define(
  "PeriodoCierre",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    anio: { type: DataTypes.INTEGER, allowNull: false },
    mes: { type: DataTypes.INTEGER, allowNull: false, comment: "1 a 12" },

    estado: {
      type: DataTypes.ENUM("cerrado", "abierto"),
      allowNull: false,
      defaultValue: "cerrado",
    },

    cerrado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    cerrado_at: { type: DataTypes.DATE, allowNull: true },
    observaciones: { type: DataTypes.TEXT, allowNull: true },

    reabierto_por_id: { type: DataTypes.INTEGER, allowNull: true },
    reabierto_at: { type: DataTypes.DATE, allowNull: true },
    motivo_reapertura: { type: DataTypes.TEXT, allowNull: true },
  },
  {
    tableName: "periodos_cierre",
    freezeTableName: true,
    timestamps: true,
    indexes: [{ unique: true, fields: ["anio", "mes"] }],
  }
);

export default PeriodoCierre;
