import { sequelize, DataTypes } from "../database.js";

// El concepto dentro de un rubro: "Impuestos y comisiones bancarias" →
// "Impuesto a los débitos Ley 25.413". Lo editan las contadoras desde
// Gastos → Rubros y conceptos; la semilla sale de sus hojas.
//
// Un rubro sin conceptos (Materiales, Juicio laboral) se elige solo. Si tiene
// conceptos activos, hay que elegir uno.

const ConceptoGasto = sequelize.define(
  "ConceptoGasto",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    rubro_id: { type: DataTypes.INTEGER, allowNull: false },
    nombre: { type: DataTypes.STRING(150), allowNull: false },
    // Suman a lo que ya pide el rubro.
    pide_periodo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    pide_bien: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Como en el rubro: el subtipo de siempre, si corresponde (rodado, maquinaria...).
    subtipo: { type: DataTypes.STRING(30), allowNull: true },
    // Pago a cuenta de impuestos: retenciones, percepciones, anticipos. No es
    // costo: es saldo a favor contra el impuesto. iva | ganancias |
    // anticipo_ganancias | iibb. null = gasto común.
    a_cuenta_impuesto: { type: DataTypes.STRING(20), allowNull: true },
    orden: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "conceptos_gasto", freezeTableName: true, timestamps: true }
);

export default ConceptoGasto;
