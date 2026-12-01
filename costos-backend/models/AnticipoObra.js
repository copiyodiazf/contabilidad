import { sequelize, DataTypes } from "../database.js";

// Un cobro del anticipo financiero de una obra: cuánto entró y cuándo.
//
// Antes el anticipo no se cargaba: el sistema lo calculaba solo —40% del
// contrato si la obra era municipal, 20% si era provincial— y lo daba por
// cobrado en la "fecha de cobro del anticipo" de la obra. Una migración había
// completado esa fecha copiando la de activación, así que en el Jardín N° 12
// aparecían $638 millones cobrados el día que arrancó la obra sin que nadie los
// hubiera cargado ni cobrado.
//
// Ahora el anticipo existe cuando alguien carga el cobro, con el monto y la
// fecha reales. El monto es el que entró, ya con sus retenciones y sumas: no
// se compara contra ningún porcentaje del contrato ni deja saldo pendiente.

const AnticipoObra = sequelize.define(
  "AnticipoObra",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    fecha_cobro: { type: DataTypes.DATEONLY, allowNull: false },
    monto: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    observaciones: { type: DataTypes.STRING(300), allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    // Si salió de imputar un cobro que entró sin obra asignada (models/CobroSinImputar.js).
    cobro_sin_imputar_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "anticipos_obra", freezeTableName: true, timestamps: true }
);

export default AnticipoObra;
