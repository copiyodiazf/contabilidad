import { sequelize, DataTypes } from "../database.js";

// Las pólizas de caución que la empresa presenta al comitente.
//
// En las obras de Municipalidad el fondo de reparo está sustituido por póliza:
// en vez de retenerle la plata, MDF presenta un seguro. Ahí no hay activo, pero
// sí una PRIMA que es costo de la obra y una VIGENCIA que si se vence sin
// renovar le puede frenar el cobro de los certificados.
const PolizaGarantia = sequelize.define(
  "PolizaGarantia",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    tipo: {
      type: DataTypes.ENUM(
        "anticipo_financiero",
        "cumplimiento_contrato",
        "fondo_reparo",
        "otra"
      ),
      allowNull: false,
    },
    aseguradora: { type: DataTypes.STRING, allowNull: false },
    numero: { type: DataTypes.STRING, allowNull: false },
    monto_asegurado: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    prima: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    fecha_emision: { type: DataTypes.DATEONLY, allowNull: false },
    fecha_vencimiento: { type: DataTypes.DATEONLY, allowNull: true },
    estado: {
      type: DataTypes.ENUM("vigente", "vencida", "devuelta", "anulada"),
      allowNull: false,
      defaultValue: "vigente",
    },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "polizas_garantia", freezeTableName: true, timestamps: true, paranoid: true }
);

export default PolizaGarantia;
