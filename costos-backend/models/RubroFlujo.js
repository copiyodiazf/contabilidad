import { sequelize, DataTypes } from "../database.js";

// El catálogo de rubros del flujo de caja.
//
// Sale del informe que las contadoras arman todos los meses: seis categorías
// grandes y ~50 rubros adentro. La lista NO va escrita en el código porque es
// de ellas y la van a cambiar: se carga por pantalla.
//
// ── Por qué existe `naturaleza` ──────────────────────────────────────────
//
// El informe mezcla dos cosas que contablemente son distintas:
//
//   GASTO           → costo de verdad. Combustible, viáticos, jornales.
//   MOVIMIENTO      → plata que sale y vuelve, o que no es costo de nada:
//                     préstamos a MDF, reintegro de socio, depósitos, UTE.
//   INVERSION       → un bien de uso. Rodados. No es gasto del mes.
//   INGRESO         → plata que entra y NO es un certificado: el banco que
//                     devuelve comisiones o el impuesto a los débitos que
//                     cobró de más. Mejora el resultado del mes, como en la
//                     planilla de la contadora. No confundir con un préstamo
//                     recibido, que es plata que hay que devolver: eso es
//                     MOVIMIENTO.
//
// En el informe de julio, los movimientos son $306 millones sobre $493: el
// 62% del total. Si entraran como gasto administrativo se prorratearían entre
// todas las obras y destruirían el costo de cada una. Por eso la naturaleza
// es un campo del rubro y no una decisión que se toma en cada carga.

// Las seis categorías del informe, en el orden en que las muestran.
export const CATEGORIAS_FLUJO = [
  "mano_obra",
  "materiales",
  "gastos_generales",
  "administrativos_financieros",
  "equipos",
  "inversiones",
];

export const NOMBRE_CATEGORIA = {
  mano_obra: "Mano de obra directa",
  materiales: "Materiales y suministros de obra",
  gastos_generales: "Gastos generales de obra",
  administrativos_financieros: "Gastos administrativos y financieros",
  equipos: "Equipos y maquinarias",
  inversiones: "Inversiones y adquisiciones",
};

export const NATURALEZAS = ["gasto", "movimiento", "inversion", "ingreso"];

export const NOMBRE_NATURALEZA = {
  gasto: "Gasto",
  movimiento: "Movimiento de fondos",
  inversion: "Inversión",
  ingreso: "Ingreso (recupero)",
};

const RubroFlujo = sequelize.define(
  "RubroFlujo",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },

    nombre: { type: DataTypes.STRING, allowNull: false },
    categoria: { type: DataTypes.ENUM(...CATEGORIAS_FLUJO), allowNull: false },
    naturaleza: {
      type: DataTypes.ENUM(...NATURALEZAS),
      allowNull: false,
      defaultValue: "gasto",
    },

    // Para ordenarlos dentro de su categoría como los muestra el informe.
    orden: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    // Por qué es movimiento y no gasto, cuando no es obvio.
    observacion: { type: DataTypes.STRING, allowNull: true },

    // ── Lo que pide el formulario de carga (ver ConceptoGasto) ──────────
    // El período fiscal: el IVA de agosto se paga en septiembre.
    pide_periodo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // El vehículo o la máquina (de Bienes de uso): repuestos y reparaciones.
    pide_bien: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // gasto: se registra como gasto. socio: retiro/aporte/reintegro, va a
    // Socios. otras_empresas: deudas y préstamos, van a Cuentas con otras empresas.
    destino: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "gasto" },
    // Con destino socio: retiro | aporte | reintegro.
    movimiento_socio: { type: DataTypes.STRING(20), allowNull: true },
    // El subtipo de siempre del gasto de obra (subcontratista, propio...) o la
    // categoría del gasto administrativo (sueldo, servicios...): lo que ya
    // usan los asientos, el prorrateo y los informes.
    subtipo: { type: DataTypes.STRING(30), allowNull: true },
    categoria_admin: { type: DataTypes.STRING(30), allowNull: true },
    // Pago a cuenta de impuestos (ver ConceptoGasto). El del concepto manda.
    a_cuenta_impuesto: { type: DataTypes.STRING(20), allowNull: true },

    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "rubros_flujo",
    freezeTableName: true,
    timestamps: true,
    indexes: [{ unique: true, fields: ["nombre"] }],
  }
);

export default RubroFlujo;
