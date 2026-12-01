import { sequelize, DataTypes } from "../database.js";

// Cada movimiento del fondo de reparo de una obra.
//
// El saldo (retenido − devuelto) es un CRÉDITO de la empresa: plata suya que
// está en poder del comitente hasta la recepción definitiva.
//
// El importe se guarda siempre POSITIVO y el signo lo pone `tipo`. Guardar
// negativos permitiría que un tipo mal cargado invierta el saldo sin que se
// note en la pantalla.
const FondoReparoMovimiento = sequelize.define(
  "FondoReparoMovimiento",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    certificado_id: { type: DataTypes.INTEGER, allowNull: true },
    tipo: { type: DataTypes.ENUM("retencion", "devolucion", "ajuste"), allowNull: false },
    motivo_devolucion: {
      type: DataTypes.ENUM("recepcion_provisoria", "recepcion_definitiva", "otro"),
      allowNull: true,
    },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    descripcion: { type: DataTypes.STRING, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "fondo_reparo_movimientos",
    freezeTableName: true,
    timestamps: true,
    paranoid: true,
  }
);

export default FondoReparoMovimiento;
