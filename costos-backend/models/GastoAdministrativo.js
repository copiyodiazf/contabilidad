import { sequelize, DataTypes } from "../database.js";

// categoria: 'sueldo' | 'servicios' | 'alquiler' | 'vehiculos' | 'impuestos' | 'otro'
// forma_pago: 'efectivo' | 'transferencia' | 'echeq'

const GastoAdministrativo = sequelize.define(
  "GastoAdministrativo",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    descripcion: { type: DataTypes.TEXT, allowNull: false },
    // materiales y equipos: comprados para la oficina o el depósito.
    // inversiones: un bien de uso de la oficina; NO entra en el prorrateo.
    categoria: {
      type: DataTypes.ENUM("sueldo", "servicios", "alquiler", "vehiculos", "impuestos", "otro", "materiales", "equipos", "inversiones"),
      allowNull: false,
    },
    monto: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    // Rubro y concepto del catálogo; el bien de uso si es un repuesto o arreglo.
    rubro_flujo_id: { type: DataTypes.INTEGER, allowNull: true },
    concepto_id: { type: DataTypes.INTEGER, allowNull: true },
    bien_uso_id: { type: DataTypes.INTEGER, allowNull: true },
    // Copiado del concepto al guardar: retención, percepción o anticipo. No es
    // costo ni se prorratea; en contabilidad va a su saldo a favor.
    a_cuenta_impuesto: { type: DataTypes.STRING(20), allowNull: true },

    // Las contadoras necesitan ver de quien es cada gasto de estructura
    // y con que comprobante se respalda.
    proveedor: { type: DataTypes.STRING, allowNull: true },
    // CUIT del contratista o empleado (sueldos y jornales).
    cuit: { type: DataTypes.STRING(20), allowNull: true },
    // Lo que los pagos pasaron la factura y quedó a favor de la empresa con el
    // proveedor (utils/saldoAFavor.js). Está incluido en el monto: todo lo que
    // salió es costo. El IVA sigue siendo el de la factura.
    saldo_a_favor: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    nro_comprobante: { type: DataTypes.STRING, allowNull: true },

    // IVA: igual que en los gastos de obra. El alquiler de la oficina o el
    // service de la camioneta con factura A también dan crédito fiscal, y sin
    // ellos el IVA del mes queda incompleto. Ver utils/iva.js.
    tipo_comprobante: { type: DataTypes.STRING(20), allowNull: true },
    alicuota_iva: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    neto_gravado: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    iva: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    // Lo que la factura suma SIN IVA: impuestos al combustible, sellado
    // provincial, tasas, percepciones. Se saca del total ANTES de separar
    // el neto, porque esos conceptos no llevan IVA. Ver utils/iva.js.
    no_gravado: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    iva_origen: { type: DataTypes.STRING(10), allowNull: true },

    // 'efectivo' | 'transferencia' | 'echeq' | 'cheque' (el físico).
    // Echeq y cheque llevan cheques: ver pagaConCheques() en utils/cheques.js.
    forma_pago: {
      type: DataTypes.ENUM("efectivo", "transferencia", "echeq", "cheque", "debito_automatico"),
      allowNull: false,
    },
    // Pago mixto: en un gasto con cheques, la parte que se pagó en el momento
    // por otro medio (el 30% por transferencia y el resto en cheque). El gasto
    // vale sus cheques MÁS esta parte; su pago lo registra el sistema.
    monto_contado: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    medio_contado: { type: DataTypes.ENUM("efectivo", "transferencia", "debito_automatico"), allowNull: true },
    periodo: {
      type: DataTypes.STRING,
      allowNull: true,
      comment: "Ej: 2025-01 para enero 2025",
    },
    // Sueldos y jornales: mensual o quincenal, y qué quincena (1 o 2).
    periodo_tipo: { type: DataTypes.STRING(10), allowNull: true },
    quincena: { type: DataTypes.INTEGER, allowNull: true },
    // Reparto CONGELADO al momento de cargar el gasto: [{ obra_id, obra_nombre, pct }].
    // Sin esto, el prorrateo se recalculaba siempre con el monto de obra de HOY,
    // así que una redeterminación de precios (o borrar una obra) reescribía
    // hacia atrás meses ya cerrados. Con la foto, un período cerrado da siempre
    // el mismo número. Los gastos viejos (sin foto) se siguen calculando al vuelo.
    //
    // El getter normaliza el tipo: MySQL (producción) devuelve el JSON ya
    // parseado, pero MariaDB (desarrollo) lo guarda como LONGTEXT y lo devuelve
    // como string. Sin esto, en desarrollo la foto se ignoraba y el prorrateo
    // se recalculaba igual que antes.
    prorrateo_snapshot: {
      type: DataTypes.JSON,
      allowNull: true,
      get() {
        const v = this.getDataValue("prorrateo_snapshot");
        if (typeof v === "string") {
          try { return JSON.parse(v); } catch { return null; }
        }
        return v ?? null;
      },
    },
    // En qué moneda vino el comprobante (utils/moneda.js). Los importes de
    // siempre siguen en PESOS, al cambio de este gasto: en dólares, el monto
    // en pesos es monto_moneda × tipo_cambio.
    moneda: { type: DataTypes.STRING(3), allowNull: false, defaultValue: "ARS" },
    // Una parte a estructura (se prorratea) y el resto directo a obras
    // (utils/repartoGasto.js, filas con gasto_admin_id).
    reparto_multiple: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Pagado y todavía sin repartir entre las obras (Gastos → Seguros,
    // routes/seguros.js): se registra cuando sale y se reparte después. Mientras
    // tanto es estructura, como cualquier gasto de oficina.
    reparto_pendiente: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Repartido por cantidad de personas: las de la oficina, el galpón y los
    // supervisores (las de cada obra están en su fila de gasto_obras). Null: el
    // reparto es por importe, o no se repartió.
    personas_oficina: { type: DataTypes.INTEGER, allowNull: true },
    tipo_cambio: { type: DataTypes.DECIMAL(14, 4), allowNull: true },
    monto_moneda: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
  },
  { tableName: "gastos_administrativos", freezeTableName: true, timestamps: true, paranoid: true }
);

export default GastoAdministrativo;