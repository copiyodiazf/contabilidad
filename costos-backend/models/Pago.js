import { sequelize, DataTypes } from "../database.js";

// Un pago: plata que sale. Es una cosa DISTINTA del comprobante que la origina.
//
// Hasta ahora el gasto era las dos cosas a la vez: la factura y el pago. Con un
// solo registro no se puede representar nada de esto, que es lo que pasa todos
// los días en la obra:
//   · una factura que se paga en tres veces, en tres meses distintos
//   · un cheque que paga dos facturas (lo pidió un socio explícitamente)
//   · una factura recibida y todavía impaga → lo que le debemos al proveedor
//   · un pago que hizo un tercero por cuenta nuestra
//
// Y sin separarlos tampoco hay libro diario (que necesita el devengado), ni
// libro IVA (que necesita el comprobante suelto del pago), ni cuenta corriente.
//
// El pago no sabe qué factura cancela: eso vive en pago_imputaciones, porque la
// relación es de muchos a muchos.

// "saldo_a_favor": se paga con lo que el proveedor ya tiene a favor de la
// empresa (utils/saldoAFavor.js). No mueve la caja.
export const MEDIOS_PAGO = ["efectivo", "transferencia", "cheque", "tarjeta", "otro", "debito_automatico", "saldo_a_favor"];

const Pago = sequelize.define(
  "Pago",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },

    // Cuándo sale (o salió) la plata. NO es la fecha de la factura.
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    medio: { type: DataTypes.ENUM(...MEDIOS_PAGO), allowNull: false },
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },

    // previsto   → todavía no salió de la cuenta (un cheque entregado que no
    //              venció). Cubre la deuda con el proveedor pero no es caja.
    // confirmado → la plata salió de verdad.
    // anulado    → no salió ni va a salir; no cuenta para nada.
    //
    // La diferencia importa: "cuánto le debo al proveedor" cuenta los previstos,
    // "cuánta plata salió este mes" cuenta solo los confirmados. Son dos
    // preguntas distintas y el sistema tiene que poder contestar las dos.
    estado: {
      type: DataTypes.ENUM("previsto", "confirmado", "anulado"),
      allowNull: false,
      defaultValue: "confirmado",
    },

    // Si se pagó con cheque, cuál. El cheque sigue siendo el dueño de su
    // número, vencimiento y estado: acá solo se lo referencia.
    cheque_id: { type: DataTypes.INTEGER, allowNull: true },

    banco: { type: DataTypes.STRING, allowNull: true },
    referencia: { type: DataTypes.STRING, allowNull: true, comment: "N° de transferencia u operación" },

    // "Lo pagó otro por nosotros": queda registrado que la plata no salió de la
    // empresa, y de quién salió. Otro de los puntos que marcó un socio.
    pagado_por_tercero: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    tercero: { type: DataTypes.STRING, allowNull: true },
    // Lo pagó un SOCIO de su bolsillo: la empresa le queda debiendo (Socios).
    socio_id: { type: DataTypes.INTEGER, allowNull: true },
    // En qué moneda salió la plata. `importe` sigue siendo lo que salió en
    // pesos; en dólares, importe_moneda son los dólares y tipo_cambio el del día.
    moneda: { type: DataTypes.STRING(3), allowNull: false, defaultValue: "ARS" },
    importe_moneda: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    tipo_cambio: { type: DataTypes.DECIMAL(14, 4), allowNull: true },
    // Y lo trajo en el folio de una rendición de caja (utils/rendiciones.js).
    rendicion_id: { type: DataTypes.INTEGER, allowNull: true },
    // Se pagó con la plata de la empresa que tenía una persona en su caja
    // (utils/cajas.js). Sí es plata que salió, en la fecha del pago: la caja baja.
    caja_id: { type: DataTypes.INTEGER, allowNull: true },

    observaciones: { type: DataTypes.TEXT, allowNull: true },
    // Se fue a la papelera con su gasto y vuelve si el gasto se restaura
    // (utils/pagosDeGastoBorrado.js).
    borrado_con_el_gasto: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },

    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    // Los pagos que armó la migración a partir de lo que ya existía quedan
    // marcados: si algún número no cierra, hay que saber cuáles se dedujeron.
    origen: {
      // "cheque": lo registró el sistema al marcarse el cheque como pagado.
      // "registro": el de un sueldo o jornal, que se paga en el mismo acto en
      // que se registra (utils/pagos.js → pagarAlRegistrar).
      // "contado": la parte pagada en el momento de un gasto con cheques.
      type: DataTypes.ENUM("manual", "migracion", "conciliacion", "cheque", "registro", "contado"),
      allowNull: false,
      defaultValue: "manual",
    },
  },
  { tableName: "pagos", freezeTableName: true, timestamps: true, paranoid: true }
);

export default Pago;
