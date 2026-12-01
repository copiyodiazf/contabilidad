import { sequelize, DataTypes } from "../database.js";

// Los bancos con los que trabaja la empresa, para elegir en los cheques en vez
// de escribirlo cada vez. Escrito a mano, el mismo banco aparecía como "Bse",
// "BSE" y "Banco Santiago del Estero", y no había forma de juntar los cheques
// de un banco.
//
// Es de cada empresa y NO se comparte: MDF y Falube no operan con los mismos
// bancos. (Los proveedores sí se comparten; ver utils/empresaHermana.js.)
//
// No confundir con CuentaBancaria: aquella es una cuenta propia desde la que
// se emiten cheques ("BSE MDF", con su número); esto es solo el nombre del
// banco, que sirve también para el cheque de un tercero.

const Banco = sequelize.define(
  "Banco",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nombre: { type: DataTypes.STRING(100), allowNull: false },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "bancos", freezeTableName: true, timestamps: true }
);

export default Banco;
