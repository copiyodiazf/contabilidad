import { sequelize, DataTypes } from "../database.js";

export const ESTADOS_ASIENTO = ["borrador", "confirmado", "reversado"];

// Un asiento del libro diario.
//
// Confirmado NO se edita ni se borra: se REVERSA con un contraasiento. Un
// libro al que se le pueden sacar renglones no se puede auditar, y el libro
// diario es justamente lo que se audita.
//
// El `numero` se asigna al CONFIRMAR, no al crear: un borrador que se descarta
// no puede dejar un hueco en la numeración correlativa.
const AsientoContable = sequelize.define(
  "AsientoContable",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    numero: { type: DataTypes.INTEGER, allowNull: true },
    ejercicio: { type: DataTypes.INTEGER, allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    descripcion: { type: DataTypes.STRING(500), allowNull: false },
    estado: {
      type: DataTypes.ENUM(...ESTADOS_ASIENTO),
      allowNull: false,
      defaultValue: "borrador",
    },
    tipo: {
      type: DataTypes.ENUM("manual", "automatico", "reversion"),
      allowNull: false,
      defaultValue: "manual",
    },
    // De dónde salió. Es la llave de la idempotencia: regenerar un período no
    // puede duplicar los asientos que ya existen.
    origen_tipo: { type: DataTypes.STRING(40), allowNull: true },
    origen_id: { type: DataTypes.INTEGER, allowNull: true },
    obra_id: { type: DataTypes.INTEGER, allowNull: true },
    reversa_a_id: { type: DataTypes.INTEGER, allowNull: true },
    reversado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    motivo_reversion: { type: DataTypes.STRING(500), allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    confirmado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    confirmado_at: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: "asientos_contables", freezeTableName: true, timestamps: true }
);

export default AsientoContable;
