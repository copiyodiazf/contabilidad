import { sequelize, DataTypes } from "../database.js";

export const ESTADOS_CRUCE = ["sin_cruzar", "cruzado", "sin_gasto", "ignorado"];

export const NOMBRE_ESTADO_CRUCE = {
  sin_cruzar: "Sin cruzar",
  cruzado: "Cruzado con un gasto",
  sin_gasto: "Está en ARCA y no en el sistema",
  ignorado: "Ignorado a propósito",
};

// Un comprobante tal como lo informa ARCA en "Mis Comprobantes".
//
// Es la versión de los hechos según el fisco, no según lo que alguien se
// acordó de cargar. Por eso NO se edita desde el sistema: lo que se edita es
// el gasto, y este queda como la referencia contra la que se compara.
const ComprobanteArca = sequelize.define(
  "ComprobanteArca",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    lado: { type: DataTypes.ENUM("emitido", "recibido"), allowNull: false, defaultValue: "recibido" },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    tipo_comprobante: { type: DataTypes.STRING(60), allowNull: true },
    punto_venta: { type: DataTypes.STRING(10), allowNull: true },
    numero: { type: DataTypes.STRING(30), allowNull: true },
    cuit_contraparte: { type: DataTypes.STRING(13), allowNull: true },
    razon_social: { type: DataTypes.STRING, allowNull: true },
    importe_total: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    neto_gravado: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    iva: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    exento: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    otros_tributos: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    cae: { type: DataTypes.STRING(20), allowNull: true },
    moneda: { type: DataTypes.STRING(10), allowNull: true },
    estado: {
      type: DataTypes.ENUM(...ESTADOS_CRUCE),
      allowNull: false,
      defaultValue: "sin_cruzar",
    },
    gasto_id: { type: DataTypes.INTEGER, allowNull: true },
    gasto_admin_id: { type: DataTypes.INTEGER, allowNull: true },
    // Contra qué factura del gasto se cruzó: una compra facturada en dos
    // comprobantes tiene dos, y cada una se cruza con el suyo.
    factura_id: { type: DataTypes.INTEGER, allowNull: true },
    // O contra una factura a nombre de la empresa por un gasto de otra
    // empresa, de la que solo cuenta el IVA (models/FacturaOtraEmpresa.js).
    factura_otra_empresa_id: { type: DataTypes.INTEGER, allowNull: true },
    confianza: { type: DataTypes.STRING(20), allowNull: true },
    motivo_cruce: { type: DataTypes.STRING(300), allowNull: true },
    observacion: { type: DataTypes.STRING(300), allowNull: true },
    importacion_id: { type: DataTypes.INTEGER, allowNull: true },
    cruzado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "comprobantes_arca", freezeTableName: true, timestamps: true }
);

// "0003-00000127" a partir del punto de venta y el número.
ComprobanteArca.prototype.numeroCompleto = function () {
  if (!this.numero) return null;
  const pv = String(this.punto_venta || "").replace(/\D/g, "");
  const nro = String(this.numero).replace(/\D/g, "");
  if (!pv) return nro;
  return `${pv.padStart(4, "0")}-${nro.padStart(8, "0")}`;
};

export default ComprobanteArca;
