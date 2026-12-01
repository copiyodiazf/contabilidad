import { sequelize, DataTypes } from "../database.js";

// Espejo local de la asistencia diaria.
//
// Por qué copiarla en vez de leerla en vivo: la liquidación tiene que ser
// reproducible. Si alguien corrige una asistencia de marzo, la quincena que ya
// se pagó no puede cambiar sola. Además el sistema de origen corre en otra
// base y no puede ser una dependencia dura para poder liquidar.
//
// `obra_id` es la obra de ESTE sistema, ya traducida por mapeo_obras. La obra
// que manda es la de la asistencia, no la obra de base del empleado: si un
// oficial estuvo tres días en otra obra, el costo va donde estuvo.

const Asistencia = sequelize.define(
  "Asistencia",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },

    empleado_id: { type: DataTypes.INTEGER, allowNull: false },
    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },

    presente: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    horario_ingreso: { type: DataTypes.TIME, allowNull: true },
    horario_salida: { type: DataTypes.TIME, allowNull: true },
    observacion: { type: DataTypes.TEXT, allowNull: true },

    origen: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "asistencia" },
    origen_id: { type: DataTypes.INTEGER, allowNull: true },
    // Cuándo se trajo del origen. Sirve para saber si el espejo está al día.
    importado_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: "asistencias",
    freezeTableName: true,
    timestamps: true,
  }
);

// Horas efectivas del día, o null si no se puede saber.
//
// Un presente sin hora de salida no es un error de carga necesariamente: puede
// ser que el capataz cargó la entrada a la mañana y no volvió a tocar la
// pantalla. Devolver null en vez de 0 obliga a decidir qué hacer con ese día
// en vez de liquidarlo como si no hubiera trabajado.
Asistencia.prototype.horasTrabajadas = function () {
  if (!this.presente) return 0;
  if (!this.horario_ingreso || !this.horario_salida) return null;

  const aMinutos = (hhmmss) => {
    const [h, m] = String(hhmmss).split(":").map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    return h * 60 + m;
  };

  const ent = aMinutos(this.horario_ingreso);
  const sal = aMinutos(this.horario_salida);
  if (ent === null || sal === null) return null;

  // Salida menor que entrada = cruzó la medianoche. No es lo habitual en obra,
  // pero si pasa hay que sumarle el día en vez de devolver un negativo.
  const minutos = sal >= ent ? sal - ent : sal + 24 * 60 - ent;
  return Math.round((minutos / 60) * 100) / 100;
};

export default Asistencia;
