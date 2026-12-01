import { sequelize, DataTypes } from "../database.js";

// Una deuda o un crédito con otra empresa: "le debemos a Falube $X por la
// factura del corralón que pagó por nosotros", o "MDF nos debe 200 bolsas de
// cemento que le prestamos".
//
// Se registra A MANO, no sola: que otra empresa haya pagado algo no dice
// cuánto se le debe (¿el total con IVA? ¿el neto?) ni si ya se compensó. Lo
// decide la contadora. El sistema recuerda qué pagos de terceros todavía no
// tienen su deuda registrada, pero no la inventa.
//
// ── Qué se debe ──────────────────────────────────────────────────────────
//   dinero      en pesos o en dólares. En dólares se guarda el tipo de cambio
//               del día que se recibió: si después se devuelve en pesos, la
//               diferencia de cambio sale contra ese.
//   materiales  cantidad, descripción y cotización unitaria al recibirlos.
//               `importe` es cantidad × cotización: lo que valía al recibirlo.
//               Si se devuelve cuando el material vale otra cosa, la
//               diferencia de cotización sale contra ese valor.
//
// Se cancela con devoluciones o cobros (cancelaciones_relacionadas), que
// pueden cubrirla de a partes.

export const SENTIDOS_OBLIGACION = ["debemos", "nos_deben"];
export const TIPOS_OBLIGACION = ["dinero", "materiales"];
export const MONEDAS = ["ARS", "USD"];

const ObligacionRelacionada = sequelize.define(
  "ObligacionRelacionada",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    cuenta_id: { type: DataTypes.INTEGER, allowNull: false },
    sentido: { type: DataTypes.ENUM(...SENTIDOS_OBLIGACION), allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },

    tipo: { type: DataTypes.ENUM(...TIPOS_OBLIGACION), allowNull: false, defaultValue: "dinero" },
    // La moneda del importe; en materiales, la de la cotización.
    moneda: { type: DataTypes.ENUM(...MONEDAS), allowNull: false, defaultValue: "ARS" },
    // En dinero: el monto. En materiales: cantidad × cotización al recibir.
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    // Pesos por dólar el día que se recibió (solo en dólares).
    tipo_cambio: { type: DataTypes.DECIMAL(15, 4), allowNull: true },

    // Solo en materiales.
    material_descripcion: { type: DataTypes.STRING(300), allowNull: true },
    material_unidad: { type: DataTypes.STRING(30), allowNull: true },
    cantidad: { type: DataTypes.DECIMAL(15, 3), allowNull: true },
    cotizacion_recepcion: { type: DataTypes.DECIMAL(15, 2), allowNull: true },

    concepto: { type: DataTypes.STRING(500), allowNull: false },

    // Qué la originó, si se sabe: el gasto (su factura) y el pago que hizo la
    // otra empresa. Opcionales: un préstamo en efectivo no tiene factura.
    gasto_id: { type: DataTypes.INTEGER, allowNull: true },
    gasto_admin_id: { type: DataTypes.INTEGER, allowNull: true },
    pago_id: { type: DataTypes.INTEGER, allowNull: true },
    // El cheque de esa empresa que usamos para pagar (se crea sola desde el gasto).
    cheque_id: { type: DataTypes.INTEGER, allowNull: true },

    // Interés mensual del préstamo, en % (solo en dinero). Cada mes cumplido
    // genera el interés sobre el capital que se sigue debiendo; queda "a
    // registrar" hasta que alguien lo registra (utils/interesesPrestamos.js).
    tasa_interes_mensual: { type: DataTypes.DECIMAL(7, 4), allowNull: true },
    // Si esta deuda o crédito ES el interés de un mes de otro préstamo: cuál
    // y qué mes (1 = el primero cumplido). El capital la tiene en null.
    interes_de_id: { type: DataTypes.INTEGER, allowNull: true },
    interes_mes: { type: DataTypes.INTEGER, allowNull: true },

    // Un préstamo que se le dio con la plata de la caja de un socio, no desde
    // el banco (utils/cajas.js): la caja baja y se corrige desde ella.
    caja_id: { type: DataTypes.INTEGER, allowNull: true },

    observaciones: { type: DataTypes.TEXT, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "obligaciones_relacionadas", freezeTableName: true, timestamps: true, paranoid: true }
);

export default ObligacionRelacionada;
