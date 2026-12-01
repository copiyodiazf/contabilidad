import { sequelize, DataTypes } from "../database.js";

// La novedad que deja el aviso de certificaciones: "llegó el certificado N° 2
// de la obra Jardín 12".
//
// Existe como tabla y no como un cálculo al vuelo porque la pregunta que hay
// que contestar es "¿pasó algo desde la última vez que miré?", y eso necesita
// memoria. Un certificado sin factura no alcanza: puede llevar tres meses ahí
// porque alguien decidió no facturarlo todavía, y no es una novedad.
//
// Se marcan como vistas, no se borran: si alguien la cierra sin querer, el
// certificado sigue en la lista de pendientes de siempre.
const NovedadCertificado = sequelize.define(
  "NovedadCertificado",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    certificado_id: { type: DataTypes.INTEGER, allowNull: true },

    // Copiados, no referenciados: la novedad tiene que poder decir de qué obra
    // y qué certificado habla aunque después se borre alguno de los dos.
    obra_nombre: { type: DataTypes.STRING, allowNull: false },
    certificado_numero: { type: DataTypes.STRING, allowNull: true },

    evento: {
      type: DataTypes.ENUM("nuevo", "actualizado", "anulado", "atencion"),
      allowNull: false,
      defaultValue: "nuevo",
    },
    mensaje: { type: DataTypes.STRING(500), allowNull: false },

    // 'atencion' es la que no se puede resolver sola: una factura ya emitida
    // cuyo certificado cambió o se anuló. Esa no se marca vista sin que
    // alguien la lea de verdad.
    requiere_atencion: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },

    visto_at: { type: DataTypes.DATE, allowNull: true },
    visto_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "novedades_certificado", freezeTableName: true, timestamps: true }
);

export default NovedadCertificado;
