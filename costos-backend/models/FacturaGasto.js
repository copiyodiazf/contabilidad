import { sequelize, DataTypes } from "../database.js";

// Las facturas de un gasto.
//
// Un gasto es UNA compra, pero el proveedor puede haberla facturado en varios
// comprobantes: una nota de pedido de materiales que llega en dos facturas. El
// gasto vale la suma de sus facturas y se paga con cheques por el total, sin
// partirlos entre facturas; pero cada factura queda registrada, porque el IVA,
// el cruce contra ARCA y el control de duplicados son por comprobante.
//
// El gasto guarda el RESUMEN (total, IVA, números juntos) para que el listado,
// la búsqueda, el panel y los asientos sigan leyendo un solo lugar.

const FacturaGasto = sequelize.define(
  "FacturaGasto",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    // Una de las dos, según de qué gasto sea.
    gasto_id: { type: DataTypes.INTEGER, allowNull: true },
    gasto_admin_id: { type: DataTypes.INTEGER, allowNull: true },

    // factura | nota_debito | nota_credito. La nota de débito SUMA al gasto y
    // la de crédito RESTA (importe e IVA). El importe se guarda siempre positivo,
    // como está en el papel: el signo lo pone la clase.
    clase: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "factura" },
    nro_comprobante: { type: DataTypes.STRING, allowNull: true },
    // La fecha de la factura, que puede no ser la del gasto: el IVA del mes se
    // cuenta por esta. Si no se carga, vale la del gasto.
    fecha: { type: DataTypes.DATEONLY, allowNull: true },

    // Cada factura tiene su tipo: una compra puede venir en una A y una B.
    tipo_comprobante: { type: DataTypes.STRING(20), allowNull: true },
    alicuota_iva: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    monto_total: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    neto_gravado: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    iva: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    // Lo que la factura suma SIN IVA: impuestos al combustible, sellado
    // provincial, tasas, percepciones. Se saca del total ANTES de separar
    // el neto, porque esos conceptos no llevan IVA. Ver utils/iva.js.
    no_gravado: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    // "estimado" (calculado al cargar) | "arca" (el de la factura, al cruzar)
    iva_origen: { type: DataTypes.STRING(10), allowNull: true },

    // A dónde va esta factura, cuando el gasto se reparte entre varias obras.
    // Si la factura se reparte entre varias obras, acá queda en null: lo que va
    // a cada una son filas de gasto_obras. Ver models/GastoObra.js.
    obra_id: { type: DataTypes.INTEGER, allowNull: true },
    cuenta_relacionada_id: { type: DataTypes.INTEGER, allowNull: true },
    // La factura es material que se llevó un socio: un retiro suyo, no costo
    // de la empresa (utils/repartoGasto.js, sincronizarRetirosDelReparto).
    socio_id: { type: DataTypes.INTEGER, allowNull: true },
    // La factura va entera a la oficina (estructura: se reparte entre las
    // obras). En un gasto de casa central es lo que no va a ninguna obra.
    oficina: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // El rubro de lo que esta factura deja en la oficina, si no es el del
    // gasto: la factura del corralón para la oficina va a GASTOS DE OFICINA →
    // Mantenimiento y reparaciones aunque el gasto sea de MATERIALES.
    rubro_flujo_id: { type: DataTypes.INTEGER, allowNull: true },
    concepto_id: { type: DataTypes.INTEGER, allowNull: true },

    // La póliza de caución que factura (solo en las facturas de la aseguradora).
    // Llegan en lote, una por póliza, y cada una va a la obra que garantiza
    // (pedido de las contadoras, 03/12/2026). Ver utils/polizas.js.
    poliza_tipo: { type: DataTypes.STRING(30), allowNull: true }, // TIPOS_POLIZA
    poliza_numero: { type: DataTypes.STRING(40), allowNull: true },
    poliza_endoso: { type: DataTypes.STRING(20), allowNull: true },
    // El período que cubre esta factura ("Período 22/11/2026 al 22/02/2027").
    poliza_desde: { type: DataTypes.DATEONLY, allowNull: true },
    poliza_hasta: { type: DataTypes.DATEONLY, allowNull: true },
    poliza_suma_asegurada: { type: DataTypes.DECIMAL(15, 2), allowNull: true },

    orden: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  { tableName: "facturas_gasto", freezeTableName: true, timestamps: true }
);

export default FacturaGasto;
