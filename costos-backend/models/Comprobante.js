import { sequelize, DataTypes } from "../database.js";

// Respaldo de un movimiento: factura del corralón, certificado del
// subcontratista, factura de luz, comprobante de cobro de un certificado.
//
// Una sola tabla para los tres módulos: un comprobante cuelga de un gasto de
// obra, de un gasto administrativo O de un certificado (solo una de las tres
// claves tiene valor). Antes los comprobantes vivían en columnas de `gastos`,
// así que solo se podía adjuntar UN archivo y solo a los gastos de obra.

export const TIPOS_COMPROBANTE = ["factura", "remito", "recibo", "certificado", "orden_pago", "otro"];

const Comprobante = sequelize.define(
  "Comprobante",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gasto_id: { type: DataTypes.INTEGER, allowNull: true },
    gasto_admin_id: { type: DataTypes.INTEGER, allowNull: true },
    certificado_id: { type: DataTypes.INTEGER, allowNull: true },
    // Para distinguir factura de remito cuando una misma compra trae los dos.
    tipo: {
      type: DataTypes.ENUM(...TIPOS_COMPROBANTE),
      allowNull: false,
      defaultValue: "otro",
    },
    nombre: { type: DataTypes.STRING, allowNull: false },
    // Las URL de Cloudinary son largas; 500 para no truncarlas nunca.
    url: { type: DataTypes.STRING(500), allowNull: false },
    // Necesarios para poder borrar el archivo remoto.
    public_id: { type: DataTypes.STRING, allowNull: true },
    resource_type: { type: DataTypes.STRING, allowNull: true },
    subido_por_id: { type: DataTypes.INTEGER, allowNull: true },
    // La huella del archivo: con ella se encuentra lo que la IA leyó de él
    // (lecturas_comprobante) sin volver a leerlo ni a pagarlo.
    sha256: { type: DataTypes.STRING(64), allowNull: true },
  },
  { tableName: "comprobantes", freezeTableName: true, timestamps: true, paranoid: true }
);

export default Comprobante;
