import { sequelize, DataTypes } from "../database.js";

// Lo que la IA leyó de un comprobante: el detalle de la factura (renglones,
// cantidades, neto, IVA por alícuota, percepciones, total) para mostrarlo en
// el gasto y compararlo con lo que se cargó. Ver utils/lecturaFactura.js.
//
// Se guarda por la huella del ARCHIVO (sha256), no por el gasto: la misma
// factura subida dos veces, o leída antes de guardar el gasto, se lee una sola
// vez. Cada lectura es una llamada a la API que se paga.

const LecturaComprobante = sequelize.define(
  "LecturaComprobante",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    sha256: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    // El JSON de la lectura. TEXT y no JSON: en MariaDB 10.4 el tipo JSON es un
    // LONGTEXT y según el driver vuelve como texto o como objeto.
    datos: {
      type: DataTypes.TEXT("long"), allowNull: false,
      get() { try { return JSON.parse(this.getDataValue("datos")); } catch { return null; } },
      set(v) { this.setDataValue("datos", JSON.stringify(v ?? null)); },
    },
    modelo: { type: DataTypes.STRING(60), allowNull: true },
    tokens_entrada: { type: DataTypes.INTEGER, allowNull: true },
    tokens_salida: { type: DataTypes.INTEGER, allowNull: true },
    // Estimado con la lista de precios del modelo (utils/lecturaFactura.js).
    costo_usd: { type: DataTypes.DECIMAL(10, 4), allowNull: true },
    leido_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "lecturas_comprobante", freezeTableName: true, timestamps: true }
);

export default LecturaComprobante;
