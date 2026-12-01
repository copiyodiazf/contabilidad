import { sequelize, DataTypes } from "../database.js";

const Obra = sequelize.define(
  "Obra",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nombre: { type: DataTypes.STRING, allowNull: false },
    descripcion: { type: DataTypes.TEXT, allowNull: true },
    monto_total: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      defaultValue: 0,
    },
    activa: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    // Desde cuándo la obra participa del prorrateo de gastos administrativos.
    fecha_activacion: { type: DataTypes.DATEONLY, allowNull: true },
    // Hasta cuándo participa del prorrateo (cuando se cierra/termina la obra).
    // null = sigue participando. Hace el prorrateo reproducible en el tiempo:
    // cerrar una obra no altera los períodos pasados.
    fecha_desactivacion: { type: DataTypes.DATEONLY, allowNull: true },
    // Origen de la obra → define el % de anticipo financiero (muni 40% / provincia 20%).
    tipo: { type: DataTypes.ENUM("muni", "provincia"), allowNull: true },
    // Cuándo entró la plata del anticipo. NO es la fecha de activación: una
    // obra puede arrancar (y gastar) meses antes de cobrarlo. null = pendiente.
    fecha_cobro_anticipo: { type: DataTypes.DATEONLY, allowNull: true },
    // Fondo de reparo (garantía) que retienen de cada certificado, en %. 0 = no retienen.
    fondo_reparo_pct: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },

    // Cómo maneja el fondo de reparo esta obra. Arranca sin definir a
    // propósito: en las obras de Municipalidad está sustituido por póliza y
    // asumir "retenido" haría que el sistema informe un activo inexistente.
    fondo_reparo_modalidad: {
      type: DataTypes.ENUM("sin_definir", "retenido", "poliza", "no_aplica"),
      allowNull: false,
      defaultValue: "sin_definir",
    },
  },
  { tableName: "obras", freezeTableName: true, timestamps: true, paranoid: true }
);

export default Obra;