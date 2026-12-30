import { sequelize, DataTypes } from "../database.js";

// Con qué quedó enganchado un movimiento del banco. Un renglón por destino:
//
//   - un débito puede pagar VARIOS gastos (el VEP de AFIP que paga el F.931 de
//     cuatro obras, cargado como cuatro gastos): un renglón por gasto, cada uno
//     con su importe;
//   - un destino puede recibir VARIOS movimientos (los 281 débitos del impuesto
//     del mes contra el gasto "según extracto" que carga la contadora): cada
//     movimiento con su renglón.
//
// La regla que cuida esto es la de siempre: lo enganchado a un destino no puede
// pasar lo que vale (sería pagarlo dos veces). Las columnas cheque_id, gasto_id
// y gasto_admin_id de movimientos_bancarios siguen llenándose cuando el enganche
// es uno solo de esos tipos, para lo que ya las leía.
//
// tipo: cheque · gasto · gasto_admin · socio (movimientos_socio) · inversion
//       (inversiones_financieras) · cobro (cobros_sin_imputar) · certificado ·
//       rescate (el cobro de una inversión) · anticipo (anticipos_obra) · fondos
//       (movimientos_fondos) · obligacion (obligaciones_relacionadas) ·
//       cancelacion (cancelaciones_relacionadas)

export const TIPOS_ENGANCHE = [
  "cheque", "gasto", "gasto_admin", "socio", "inversion", "rescate", "cobro", "certificado",
  "anticipo", "fondos", "obligacion", "cancelacion",
  // La plata que se le da a la caja de un socio (o que devuelve): movimientos_caja.
  "caja",
];

const MovimientoBancarioEnganche = sequelize.define(
  "MovimientoBancarioEnganche",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    movimiento_id: { type: DataTypes.INTEGER, allowNull: false },
    tipo: { type: DataTypes.STRING(20), allowNull: false },
    destino_id: { type: DataTypes.INTEGER, allowNull: false },
    // La parte del movimiento que corresponde a este destino. Positiva, salvo la
    // diferencia con el extracto que resta: lo del sistema + la diferencia = el banco.
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    // Lo que se registró por la diferencia con el banco (utils/diferenciaExtracto.js):
    // suma para el tope del mes y se borra al soltar el renglón.
    es_diferencia: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  {
    tableName: "movimientos_bancarios_enganches",
    freezeTableName: true,
    timestamps: true,
    indexes: [{ fields: ["movimiento_id"] }, { fields: ["tipo", "destino_id"] }],
  }
);

export default MovimientoBancarioEnganche;
