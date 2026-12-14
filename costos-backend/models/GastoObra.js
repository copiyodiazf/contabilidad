import { sequelize, DataTypes } from "../database.js";

// A qué obra va cada parte de un gasto, cuando no va entero a una sola.
//
// Un gasto es un comprobante: la compra que se le hizo a un proveedor. Casi
// siempre esa compra es de una obra y listo —para eso está `gastos.obra_id`—,
// pero a veces una misma remesa de facturas se reparte entre dos obras, y a
// veces parte de lo que se compró es para otra empresa o una UTE.
//
// ── Es OPCIONAL, y eso es a propósito ────────────────────────────────────
// Un gasto sin filas de reparto vale entero por su `obra_id`, como siempre.
// Así, si algo se olvidara de escribir el reparto, el gasto contaría de más en
// una obra en vez de desaparecer de todas: un gasto que se evapora del costo
// real no lo nota nadie hasta que cierra el mes.
//
// ── Es una PROPORCIÓN, no plata con fecha ────────────────────────────────
// Acá solo dice quién se lleva cuánto. CUÁNDO es costo lo sigue diciendo
// utils/costoMensual.js: un gasto con dos cheques pesa en dos meses, y cada
// obra carga con su parte de cada vencimiento. Por eso el cheque no se parte
// nunca: lo que se reparte es el costo, no el papel.

const GastoObra = sequelize.define(
  "GastoObra",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    // Del gasto de obra, o del de casa central (una de las dos).
    gasto_id: { type: DataTypes.INTEGER, allowNull: true },
    // En un gasto de oficina solo hay filas por lo que va directo a una obra:
    // lo que no está en ninguna fila es estructura y se prorratea.
    gasto_admin_id: { type: DataTypes.INTEGER, allowNull: true },

    // Una de las dos. La cuenta relacionada es "esto no es nuestro": lo que se
    // compró para otra empresa o UTE, que no es costo de ninguna obra nuestra
    // y deja un crédito contra esa cuenta.
    obra_id: { type: DataTypes.INTEGER, allowNull: true },
    cuenta_relacionada_id: { type: DataTypes.INTEGER, allowNull: true },
    // La parte que se llevó un socio (material para él): tampoco es costo de
    // ninguna obra ni de la oficina. Es un retiro de ese socio, que queda en
    // Socios como un movimiento "en especie" atado al gasto (14/12/2026).
    socio_id: { type: DataTypes.INTEGER, allowNull: true },
    // La parte de un gasto de OBRA que va a la oficina: no es costo directo
    // de ninguna obra, es estructura y se prorratea (prorratearPeriodo). En un
    // gasto de casa central no hace falta: lo que no tiene fila ya es estructura.
    oficina: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },

    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    // Un pago de seguro repartido por cantidad de personas: cuántas de esta obra
    // cubre (Gastos → Seguros, la nómina del mes; 14/12/2026). Null: por importe.
    personas: { type: DataTypes.INTEGER, allowNull: true },

    // De qué factura del gasto sale esta parte. Una factura que va entera a
    // una obra deja una fila; una que se reparte deja una por obra.
    factura_gasto_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "gasto_obras", freezeTableName: true, timestamps: true }
);

export default GastoObra;
