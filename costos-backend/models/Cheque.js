import { sequelize, DataTypes } from "../database.js";

// estado: 'pendiente' | 'pagado' | 'anulado' | 'rechazado'
//
// Rechazado (sin fondos, firma, etc.): el pago que había hecho se revierte y
// la deuda sigue. Si se lo reemplaza por otro cheque, el rechazado deja de
// contar (como un anulado); si no, sigue siendo lo que se le debe al proveedor.

const Cheque = sequelize.define(
  "Cheque",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    gasto_id: { type: DataTypes.INTEGER, allowNull: true },
    gasto_admin_id: { type: DataTypes.INTEGER, allowNull: true },
    numero: { type: DataTypes.STRING, allowNull: false },
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },

    // Cuándo se libró. Distinta del vencimiento.
    fecha_emision: { type: DataTypes.DATEONLY, allowNull: true },
    fecha_vencimiento: { type: DataTypes.DATEONLY, allowNull: false },
    // Cuándo se debitó de verdad. Sin esto no hay contra qué conciliar el extracto.
    fecha_pago: { type: DataTypes.DATEONLY, allowNull: true },

    // A nombre de quién salió: no siempre es el proveedor del gasto.
    beneficiario: { type: DataTypes.STRING, allowNull: true },
    // Por qué se pagó. Se completa solo desde el gasto al que pertenece.
    concepto: { type: DataTypes.STRING, allowNull: true },

    // Un cheque anulado sigue visible en el listado pero NO suma a los totales.
    estado: {
      type: DataTypes.ENUM("pendiente", "pagado", "anulado", "rechazado"),
      allowNull: false,
      defaultValue: "pendiente",
    },
    banco: { type: DataTypes.STRING, allowNull: true },
    // La cuenta desde la que se emitió (BSE MDF, Galicia...).
    cuenta_bancaria_id: { type: DataTypes.INTEGER, allowNull: true },

    // ── Propio o de tercero ─────────────────────────────────────────────
    // propio: lo libra la empresa desde su cuenta.
    // tercero: lo libró otro (Falube, un cliente) y se usó para pagar. No sale
    //          de nuestra cuenta: la empresa que lo aportó queda como acreedora
    //          (Cuentas con otras empresas).
    origen: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "propio" },
    librador: { type: DataTypes.STRING(150), allowNull: true },
    librador_cuit: { type: DataTypes.STRING(20), allowNull: true },
    // La empresa a la que le debemos el cheque, y la deuda registrada.
    cuenta_relacionada_id: { type: DataTypes.INTEGER, allowNull: true },
    obligacion_id: { type: DataTypes.INTEGER, allowNull: true },

    // ── Rechazo ─────────────────────────────────────────────────────────
    fecha_rechazo: { type: DataTypes.DATEONLY, allowNull: true },
    motivo_rechazo: { type: DataTypes.STRING(200), allowNull: true },
    // El cheque que lo reemplaza, y al revés.
    reemplazado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    reemplaza_a_id: { type: DataTypes.INTEGER, allowNull: true },
    // La comisión del banco y la multa del BCRA que generó el rechazo
    // (gastos administrativos), para poder deshacerlo.
    rechazo_gasto_comision_id: { type: DataTypes.INTEGER, allowNull: true },
    rechazo_gasto_multa_id: { type: DataTypes.INTEGER, allowNull: true },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
    // "cheque" (físico) o "echeq". Se guarda en los emitidos sin gasto
    // (utils/chequesSinGasto.js); el de los demás sale de lo que pagan.
    tipo: { type: DataTypes.STRING(10), allowNull: true },

    // Un mismo cheque que paga varias facturas: cada gasto tiene su parte (su
    // fila, con su importe) y todas comparten este grupo. null = una sola
    // factura. Ver "Un cheque que paga varias facturas" en utils/cheques.js.
    grupo_id: { type: DataTypes.INTEGER, allowNull: true },
    // Un cheque que paga varios gastos que llegan de a uno: lo que dice el
    // papel (lo que debita el banco), igual en todas las partes. Lo que no
    // está asignado a ningún gasto queda en una parte sin gasto que se
    // recalcula sola (utils/chequesSinGasto.js → recalcularSobrante).
    importe_papel: { type: DataTypes.DECIMAL(15, 2), allowNull: true },

    // Un cheque emitido para devolverle plata a otra empresa (Cuentas con
    // otras empresas). No paga ningún gasto: paga una deuda entre empresas.
    cancelacion_id: { type: DataTypes.INTEGER, allowNull: true },

    // Un cheque emitido para un retiro o reintegro de socio (Socios).
    movimiento_socio_id: { type: DataTypes.INTEGER, allowNull: true },

    // Un cheque que se le dio a una persona para su caja (utils/cajas.js): no
    // paga ningún gasto, la plata pasa del banco a la caja cuando se debita.
    caja_id: { type: DataTypes.INTEGER, allowNull: true },

    // Un cheque en pesos que paga una factura en dólares: a qué cambio se
    // entregó, y cuánto de la factura cancela en pesos al cambio del gasto
    // (utils/moneda.js). La diferencia con el importe es diferencia de cambio.
    tipo_cambio: { type: DataTypes.DECIMAL(14, 4), allowNull: true },
    importe_cancela: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
  },
  { tableName: "cheques", freezeTableName: true, timestamps: true, paranoid: true }
);

export default Cheque;