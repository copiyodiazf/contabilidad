import { sequelize, DataTypes } from "../database.js";
import { CATEGORIAS, RELACIONES, SITUACIONES } from "./Empleado.js";

// El renglón por empleado de una quincena.
//
// La categoría y el jornal se copian al liquidar: si mañana el empleado asciende
// de medio oficial a oficial, la quincena vieja tiene que seguir mostrando lo
// que efectivamente se le pagó. Es lo que permite contestar "¿por qué le
// pagamos esto?" sin recalcular nada.

const LiquidacionItem = sequelize.define(
  "LiquidacionItem",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },

    liquidacion_id: { type: DataTypes.INTEGER, allowNull: false },
    empleado_id: { type: DataTypes.INTEGER, allowNull: false },

    // Congelados al momento de liquidar.
    categoria: { type: DataTypes.ENUM(...CATEGORIAS), allowNull: false },
    jornal_aplicado: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },

    // También se congelan la relación y la situación: si el mes que viene la
    // persona pasa a blanco, la quincena vieja tiene que seguir mostrando cómo
    // se la liquidó entonces. "mixta" = cambió en el medio de la quincena.
    relacion: { type: DataTypes.ENUM(...RELACIONES), allowNull: true },
    situacion: { type: DataTypes.ENUM(...SITUACIONES, "mixta"), allowNull: true },
    subcontratista: { type: DataTypes.STRING, allowNull: true },

    // Las horas por las que se lo tiene registrado (gente del subcontratista).
    horas_pactadas: { type: DataTypes.DECIMAL(6, 2), allowNull: true },

    dias_trabajados: { type: DataTypes.DECIMAL(6, 2), allowNull: false, defaultValue: 0 },
    dias_ausente: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },

    horas_extra_50: { type: DataTypes.DECIMAL(6, 2), allowNull: false, defaultValue: 0 },
    horas_extra_100: { type: DataTypes.DECIMAL(6, 2), allowNull: false, defaultValue: 0 },

    importe_jornales: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    importe_extras: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    bruto: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    cargas: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    total: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },

    // El bruto partido según QUIÉN lo paga. Para un empleado propio va todo a
    // la empresa; para uno del subcontratista, todo al subcontratista.
    bruto_a_cargo_empresa: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    bruto_a_cargo_subcontratista: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },

    // Lo que esta persona le suma al costo de la obra. OJO: no es bruto +
    // cargas siempre. Para la gente del subcontratista son SOLO las cargas: su
    // sueldo ya está adentro del certificado, y contarlo acá sería contarlo
    // dos veces.
    costo_obra: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },

    // Si entra en la nómina de MDF. No coincide con quién cobra de MDF.
    genera_recibo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },

    // Días presentes que no se pudieron calcular por falta de hora de salida.
    dias_a_revisar: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },

    // Día por día: fecha, horas, si tuvo extras. Es el respaldo del renglón.
    detalle: {
      type: DataTypes.JSON,
      allowNull: true,
      get() {
        const v = this.getDataValue("detalle");
        if (typeof v !== "string") return v;
        try {
          return JSON.parse(v);
        } catch {
          return null;
        }
      },
    },
  },
  {
    tableName: "liquidacion_items",
    freezeTableName: true,
    timestamps: true,
  }
);

export default LiquidacionItem;
