import { sequelize, DataTypes } from "../database.js";

// Lo que un gerente espera cobrar: el certificado de octubre de Icaño, el
// anticipo de una obra nueva. Es la parte de los INGRESOS de la proyección de
// caja (utils/proyeccionCaja.js): los gastos se proyectan con el promedio de
// cada rubro, pero lo que entra no se puede promediar —un certificado de $170 M
// que se corre cinco días cambia el mes entero— y el sistema no sabe qué está
// presentado (los certificados se cargan el día que se cobran). Lo sabe el
// gerente de la obra (decidido con un socio, 05/11/2026).
//
// No es plata que entró: no toca la caja, el resultado ni ningún informe.
// Cuando entra, se marca cobrado con la fecha y el importe reales, y queda
// cuánto se corrió de lo que se esperaba.
const CobroEsperado = sequelize.define(
  "CobroEsperado",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    // certificado, anticipo, fondo_reparo, redeterminacion u otro.
    concepto: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "certificado" },
    // "Certificado N° 9 (octubre)": lo que el gerente dice que es.
    detalle: { type: DataTypes.STRING(200), allowNull: true },
    // Lo que va a entrar al banco.
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    fecha_esperada: { type: DataTypes.DATEONLY, allowNull: false },
    // seguro, probable o dudoso: la proyección muestra el saldo con todo y
    // solo con lo seguro.
    confianza: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "probable" },
    // Quién lo dijo. Los gerentes no siempre tienen usuario: muchas veces se lo
    // dicen a la contadora y lo carga ella.
    informado_por: { type: DataTypes.STRING(100), allowNull: true },
    // esperado, cobrado o descartado (no va a entrar).
    estado: { type: DataTypes.STRING(12), allowNull: false, defaultValue: "esperado" },
    // Cuando entró de verdad: con esto se mide cuánto se corre cada estimado.
    fecha_cobro: { type: DataTypes.DATEONLY, allowNull: true },
    importe_cobrado: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "cobros_esperados", freezeTableName: true, timestamps: true, paranoid: true }
);

export default CobroEsperado;
