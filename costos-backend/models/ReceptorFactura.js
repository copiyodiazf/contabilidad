import { sequelize, DataTypes } from "../database.js";

// A quién se le factura cada tipo de obra pública.
//
// El CUIT y la razón social NO van escritos en el código. Un CUIT mal cargado
// es una factura para anular, y el dato correcto —el de la constancia de
// inscripción de ARCA— lo tiene la contadora, no el programador. Se carga una
// vez por pantalla y queda.

export const REPARTICIONES = ["municipalidad_sgo", "direccion_arquitectura"];

// Cómo se llama cada repartición en la pantalla.
export const NOMBRE_REPARTICION = {
  municipalidad_sgo: "Municipalidad de Santiago del Estero",
  direccion_arquitectura: "Dirección General de Arquitectura",
};

const ReceptorFactura = sequelize.define(
  "ReceptorFactura",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },

    reparticion: { type: DataTypes.ENUM(...REPARTICIONES), allowNull: false },
    cuit: { type: DataTypes.STRING(13), allowNull: false },
    // Tal cual figura en ARCA, no como se lo llama en la calle.
    razon_social: { type: DataTypes.STRING, allowNull: false },
    domicilio: { type: DataTypes.STRING, allowNull: true },
    condicion_iva: { type: DataTypes.STRING(60), allowNull: true },
    // Factura B: el IVA va incluido en el precio, no discriminado.
    tipo_comprobante: { type: DataTypes.STRING(5), allowNull: false, defaultValue: "B" },

    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    observacion: { type: DataTypes.STRING, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "receptores_factura", freezeTableName: true, timestamps: true }
);

// 11 dígitos, con o sin guiones. No valida el dígito verificador a propósito:
// esto atrapa el dedazo, la validación de verdad la hace ARCA al emitir.
export function cuitValido(cuit) {
  return /^\d{11}$/.test(String(cuit || "").replace(/[-\s]/g, ""));
}

export function normalizarCuit(cuit) {
  return String(cuit || "").replace(/[-\s]/g, "");
}

export default ReceptorFactura;
