import { sequelize, DataTypes } from "../database.js";

// Lo que se le devuelve a otra empresa ("pagamos") o lo que se cobra de ella
// ("cobramos") para cancelar deudas o créditos entre las dos.
//
// No es un gasto: es plata (o material) que se mueve entre empresas. Qué
// deudas cancela vive en cancelacion_imputaciones, porque una devolución puede
// cubrir varias deudas, o una sola en parte.
//
// ── Cómo se devuelve ─────────────────────────────────────────────────────
//   dinero      en pesos o dólares; efectivo, transferencia, echeq, cheque
//               físico o compensación. Una deuda en dólares se puede devolver
//               en pesos al `tipo_cambio` del día.
//   materiales  devolviendo el material. El valor al devolverlo sale de la
//               cotización de cada imputación.
//
// Con echeq o cheque físico se guardan número, banco y fechas de emisión,
// vencimiento y cobro. Si el cheque lo EMITE esta empresa (una devolución que
// pagamos), además se crea en la tabla de cheques (`cheque_id`) para que
// aparezca en Cheques, en el aviso semanal y en la conciliación.

export const SENTIDOS_CANCELACION = ["pagamos", "cobramos"];
export const FORMAS_CANCELACION = ["dinero", "materiales"];
export const MEDIOS_CANCELACION = ["efectivo", "transferencia", "echeq", "cheque", "compensacion", "otro", "materiales"];
export const MEDIOS_CON_CHEQUE = ["echeq", "cheque"];

const CancelacionRelacionada = sequelize.define(
  "CancelacionRelacionada",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    cuenta_id: { type: DataTypes.INTEGER, allowNull: false },
    sentido: { type: DataTypes.ENUM(...SENTIDOS_CANCELACION), allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },

    forma: { type: DataTypes.ENUM(...FORMAS_CANCELACION), allowNull: false, defaultValue: "dinero" },
    moneda: { type: DataTypes.ENUM("ARS", "USD"), allowNull: false, defaultValue: "ARS" },
    // Lo que se entregó, en `moneda`. En materiales: el valor a la cotización
    // del día de la devolución.
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    // Pesos por dólar del día, cuando una deuda en dólares se devuelve en pesos.
    tipo_cambio: { type: DataTypes.DECIMAL(15, 4), allowNull: true },

    medio: { type: DataTypes.ENUM(...MEDIOS_CANCELACION), allowNull: false, defaultValue: "transferencia" },
    banco: { type: DataTypes.STRING, allowNull: true },
    referencia: { type: DataTypes.STRING, allowNull: true },

    // Con echeq o cheque físico.
    cheque_id: { type: DataTypes.INTEGER, allowNull: true },
    cheque_numero: { type: DataTypes.STRING, allowNull: true },
    cheque_banco: { type: DataTypes.STRING, allowNull: true },
    cheque_fecha_emision: { type: DataTypes.DATEONLY, allowNull: true },
    cheque_fecha_vencimiento: { type: DataTypes.DATEONLY, allowNull: true },
    cheque_fecha_cobro: { type: DataTypes.DATEONLY, allowNull: true },

    observaciones: { type: DataTypes.TEXT, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },

    // Una compensación son dos movimientos: el que cancela lo que le debemos
    // ("pagamos") y el que cancela, por lo mismo, lo que nos debe ("cobramos").
    // Cada uno apunta al otro: se crean y se borran juntos y, como no se movió
    // plata, no entran al flujo de caja (POST /:id/compensaciones).
    compensa_con_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "cancelaciones_relacionadas", freezeTableName: true, timestamps: true, paranoid: true }
);

export default CancelacionRelacionada;
