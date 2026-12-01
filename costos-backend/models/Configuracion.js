import { sequelize, DataTypes } from "../database.js";

// Lo que se configura desde la pantalla en vez de en el servidor (Render), para
// no depender de un deploy: por ahora, a quién va el correo de cheques de los
// lunes (utils/chequesAVencer.js). Una fila por clave; cada empresa tiene su
// base, así que cada una tiene lo suyo.
const Configuracion = sequelize.define(
  "Configuracion",
  {
    clave: { type: DataTypes.STRING(80), primaryKey: true },
    valor: { type: DataTypes.TEXT, allowNull: true },
    actualizado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "configuracion", freezeTableName: true, timestamps: true }
);

export default Configuracion;
