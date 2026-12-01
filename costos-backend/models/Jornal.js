import { sequelize, DataTypes } from "../database.js";
import { CATEGORIAS } from "./Empleado.js";

// Cuánto vale el día de trabajo de cada categoría, con vigencia.
//
// La UOCRA actualiza los básicos varias veces al año. Liquidar agosto tiene que
// usar el jornal de agosto aunque en octubre el valor sea otro, así que el
// jornal no es un número único: es una serie con fechas.
//
// vigencia_hasta en NULL = vigente. Al cargar un valor nuevo para una categoría
// se cierra el anterior; eso lo hace la ruta, no el modelo.

const Jornal = sequelize.define(
  "Jornal",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },

    categoria: { type: DataTypes.ENUM(...CATEGORIAS), allowNull: false },
    // Bruto y sin cargas: las cargas se aplican después, sobre el total.
    monto: { type: DataTypes.DECIMAL(15, 2), allowNull: false },

    vigencia_desde: { type: DataTypes.DATEONLY, allowNull: false },
    vigencia_hasta: { type: DataTypes.DATEONLY, allowNull: true },

    observacion: { type: DataTypes.STRING, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "jornales",
    freezeTableName: true,
    timestamps: true,
  }
);

// El jornal que corresponde a una categoría en una fecha dada.
//
// Devuelve null si no hay ninguno cargado para esa fecha, en vez de asumir cero.
// Un jornal en cero es una liquidación en cero que nadie mira: mejor que la
// pantalla diga "falta cargar el jornal de oficial para agosto".
Jornal.vigenteEn = async function (categoria, fecha, opciones = {}) {
  const { Op } = sequelize.Sequelize;
  return Jornal.findOne({
    where: {
      categoria,
      vigencia_desde: { [Op.lte]: fecha },
      [Op.or]: [{ vigencia_hasta: null }, { vigencia_hasta: { [Op.gte]: fecha } }],
    },
    order: [["vigencia_desde", "DESC"]],
    ...opciones,
  });
};

export default Jornal;
