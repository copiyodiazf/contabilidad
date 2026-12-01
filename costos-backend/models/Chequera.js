import { sequelize, DataTypes } from "../database.js";

// Una chequera física retirada del banco: los números que se pueden usar para
// emitir cheques de esa cuenta (utils/chequeras.js). Ej.: BSE MDF, del
// 15465325 al 15465400.
//
// Una cuenta que tiene chequeras cargadas solo acepta cheques físicos con
// números de una chequera activa; una que no tiene ninguna, cualquiera (así no
// se trabó la carga mientras no estaban cargadas). Los echeqs no tienen
// chequera y no se controlan.

const Chequera = sequelize.define(
  "Chequera",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    cuenta_bancaria_id: { type: DataTypes.INTEGER, allowNull: false },
    desde: { type: DataTypes.BIGINT, allowNull: false },
    hasta: { type: DataTypes.BIGINT, allowNull: false },
    fecha_retiro: { type: DataTypes.DATEONLY, allowNull: true },
    // Una terminada o perdida se desactiva: sus números dejan de aceptarse.
    activa: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    observaciones: { type: DataTypes.STRING(300), allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "chequeras", freezeTableName: true, timestamps: true, paranoid: true }
);

export default Chequera;
