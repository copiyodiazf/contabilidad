import { sequelize, DataTypes } from "../database.js";

// Cargas sociales y reglas de horas extra, con vigencia.
//
// Las cargas sociales no son un detalle: entre aportes, contribuciones, cuota
// UOCRA, seguro de vida y fondo de cese laboral, el costo real de un jornal es
// bastante más alto que el jornal. Sin este porcentaje el costo de obra queda
// subestimado y el margen que muestra el sistema es mentira.
//
// Igual que los jornales, es una serie con fechas: liquidar un período viejo
// tiene que usar los parámetros de ese período.

const ParametroManoObra = sequelize.define(
  "ParametroManoObra",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },

    // Porcentaje sobre el bruto. 0 = sin cargas (no debería quedar así).
    cargas_sociales_pct: { type: DataTypes.DECIMAL(6, 3), allowNull: false, defaultValue: 0 },

    // Horas de la jornada normal. Lo que exceda cuenta como extra.
    jornada_horas: { type: DataTypes.DECIMAL(4, 2), allowNull: false, defaultValue: 8 },
    factor_extra_50: { type: DataTypes.DECIMAL(4, 2), allowNull: false, defaultValue: 1.5 },
    factor_extra_100: { type: DataTypes.DECIMAL(4, 2), allowNull: false, defaultValue: 2 },

    // Qué hacer con un día presente sin hora de salida (hoy es el 9% de los
    // registros). true = se paga la jornada normal y se avisa; false = el día
    // queda a revisar y no se liquida hasta que alguien complete el horario.
    dia_sin_salida_paga_jornada: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },

    vigencia_desde: { type: DataTypes.DATEONLY, allowNull: false },
    vigencia_hasta: { type: DataTypes.DATEONLY, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "parametros_mano_obra",
    freezeTableName: true,
    timestamps: true,
  }
);

// Los parámetros que corresponden a una fecha. null si no hay ninguno cargado:
// la liquidación se niega a calcular antes que inventar un porcentaje.
ParametroManoObra.vigenteEn = async function (fecha, opciones = {}) {
  const { Op } = sequelize.Sequelize;
  return ParametroManoObra.findOne({
    where: {
      vigencia_desde: { [Op.lte]: fecha },
      [Op.or]: [{ vigencia_hasta: null }, { vigencia_hasta: { [Op.gte]: fecha } }],
    },
    order: [["vigencia_desde", "DESC"]],
    ...opciones,
  });
};

export default ParametroManoObra;
