import { sequelize, DataTypes } from "../database.js";

// Un documento descontado: un cheque a fecha futura que el banco paga hoy,
// quedándose con una parte como interés por adelantar la plata.
//
//   cheque de $10.000.000 a 60 días → el banco acredita $9.700.000 hoy
//   los $300.000 de diferencia son GASTO FINANCIERO de la empresa
//
// El descuento en sí no es un ingreso: la plata que entra es la del cheque, y
// el cheque vino de algo —el cobro de un certificado, un préstamo de otra
// empresa—. Por eso se carga con su ORIGEN, y según el origen el sistema hace
// lo que corresponde: marca el certificado como cobrado, o deja la deuda con
// la empresa que prestó. Lo único que agrega el descuento es el costo de los
// intereses, que se registra solo como un gasto de oficina ya pagado (el banco
// se lo quedó).
//
// Lo que el descuento generó queda anotado acá (certificado, obligación,
// gasto) para poder deshacerlo entero si el documento se borra.

export const ORIGENES_DOCUMENTO = ["certificado", "prestamo", "otro"];

const DocumentoDescontado = sequelize.define(
  "DocumentoDescontado",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },

    // El día que el banco acreditó la plata: es la fecha de todo lo que genera.
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    cuenta_bancaria_id: { type: DataTypes.INTEGER, allowNull: true },

    // El cheque, como está en el papel.
    numero: { type: DataTypes.STRING(50), allowNull: false },
    banco: { type: DataTypes.STRING(100), allowNull: true },
    librador: { type: DataTypes.STRING(150), allowNull: true },
    fecha_vencimiento: { type: DataTypes.DATEONLY, allowNull: false },
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    // Lo que el banco puso en la cuenta. La diferencia con el importe son los
    // intereses: se guarda lo que se ve en el extracto, no la tasa.
    importe_acreditado: { type: DataTypes.DECIMAL(15, 2), allowNull: false },

    origen: { type: DataTypes.ENUM(...ORIGENES_DOCUMENTO), allowNull: false },
    certificado_id: { type: DataTypes.INTEGER, allowNull: true },
    cuenta_relacionada_id: { type: DataTypes.INTEGER, allowNull: true },
    concepto: { type: DataTypes.STRING(300), allowNull: true },

    // Lo que el sistema creó a partir del descuento.
    obligacion_id: { type: DataTypes.INTEGER, allowNull: true },
    gasto_admin_id: { type: DataTypes.INTEGER, allowNull: true },
    // Cómo estaba el certificado antes, para devolverlo a ese estado si el
    // documento se borra (no se puede suponer "presentado": podría haber
    // tenido otra fecha de cobro estimada).
    certificado_estado_previo: { type: DataTypes.STRING(20), allowNull: true },
    certificado_cobro_previo: { type: DataTypes.DATEONLY, allowNull: true },

    observaciones: { type: DataTypes.TEXT, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "documentos_descontados", freezeTableName: true, timestamps: true }
);

export default DocumentoDescontado;
