import { sequelize, DataTypes } from "../database.js";

// tipo: 'mano_obra' | 'materiales' | 'equipos' | 'gastos_generales'
// subtipo mano_obra: 'propio' | 'subcontratista'
// subtipo equipos: 'compra' | 'alquiler' | 'mantenimiento'
// subtipo gastos_generales: 'sellado' | 'seguros' | 'caucion' | 'combustible' |
//                           'libreria' | 'otros'
//
// "Gastos generales de obra" son administrativos por naturaleza pero de UNA
// obra sola: el sellado y el escribano de su licitación, el seguro de su
// personal, la póliza de caución de cada certificado, el combustible y la
// librería de su pañol. No se prorratean: van enteros a esa obra.
// forma_pago: 'efectivo' | 'transferencia' | 'echeq' | 'cheque' (el físico)
// Echeq y cheque llevan cheques: ver pagaConCheques() en utils/cheques.js.

const Gasto = sequelize.define(
  "Gasto",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    // "inversiones": un bien de uso (máquina, rodado, computadora). Queda
    // registrado en la obra pero NO suma a su costo del mes.
    tipo: {
      // administrativos: gasto administrativo de ESTA obra (no se prorratea).
      type: DataTypes.ENUM("mano_obra", "materiales", "equipos", "gastos_generales", "inversiones", "administrativos"),
      allowNull: false,
    },
    subtipo: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    // Rubro y concepto del catálogo (Gastos → Rubros y conceptos).
    rubro_flujo_id: { type: DataTypes.INTEGER, allowNull: true },
    concepto_id: { type: DataTypes.INTEGER, allowNull: true },
    // Período fiscal o de servicio (AAAA-MM), cuando el concepto lo pide.
    periodo: { type: DataTypes.STRING(7), allowNull: true },
    // Sueldos y jornales: mensual o quincenal, y qué quincena (1 = 1 al 15, 2 = 16 a fin de mes).
    periodo_tipo: { type: DataTypes.STRING(10), allowNull: true },
    quincena: { type: DataTypes.INTEGER, allowNull: true },
    // El vehículo o la máquina de Bienes de uso (repuestos, reparaciones).
    bien_uso_id: { type: DataTypes.INTEGER, allowNull: true },
    // Pago a cuenta de impuestos (copiado del concepto). No suma al costo.
    a_cuenta_impuesto: { type: DataTypes.STRING(20), allowNull: true },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    descripcion: { type: DataTypes.TEXT, allowNull: false },
    forma_pago: {
      type: DataTypes.ENUM("efectivo", "transferencia", "echeq", "cheque", "debito_automatico"),
      allowNull: false,
    },
    // Pago mixto: en un gasto con cheques, la parte que se pagó en el momento
    // por otro medio (el 30% por transferencia y el resto en cheque). El gasto
    // vale sus cheques MÁS esta parte; su pago lo registra el sistema.
    monto_contado: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    medio_contado: { type: DataTypes.ENUM("efectivo", "transferencia", "debito_automatico"), allowNull: true },
    monto_total: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      defaultValue: 0,
    },
    // En sueldos y jornales: el contratista o empleado.
    proveedor: { type: DataTypes.STRING, allowNull: true },
    // CUIT del contratista o empleado (sueldos y jornales).
    cuit: { type: DataTypes.STRING(20), allowNull: true },
    // Lo que los pagos pasaron la factura y quedó a favor de la empresa con el
    // proveedor (utils/saldoAFavor.js). Está incluido en el monto: todo lo que
    // salió es costo. El IVA sigue siendo el de la factura.
    saldo_a_favor: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    // Numero de la factura o comprobante del proveedor. Es la llave para
    // cruzar un cheque contra la factura que paga, y el dato que despues
    // necesita el libro IVA.
    nro_comprobante: { type: DataTypes.STRING, allowNull: true },

    // ── IVA ───────────────────────────────────────────────────────────────
    // El monto se carga con IVA INCLUIDO. El tipo de comprobante dice si da
    // crédito fiscal (A/M) o no (B/C/ticket), y con eso se separa el neto del
    // IVA. Ver utils/iva.js.
    //
    // null = sin especificar: su IVA no se cuenta, y el informe del mes lo
    // avisa. No se adivina, porque tomarlo como A inventaría crédito fiscal.
    tipo_comprobante: { type: DataTypes.STRING(20), allowNull: true },
    alicuota_iva: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    neto_gravado: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    iva: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    // Lo que la factura suma SIN IVA: impuestos al combustible, sellado
    // provincial, tasas, percepciones. Se saca del total ANTES de separar
    // el neto, porque esos conceptos no llevan IVA. Ver utils/iva.js.
    no_gravado: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    // "estimado" = calculado con la alícuota elegida al cargar.
    // "arca" = reemplazado por el IVA real de la factura al cruzar contra ARCA.
    iva_origen: { type: DataTypes.STRING(10), allowNull: true },

    comprobante_nombre: { type: DataTypes.STRING, allowNull: true },
    comprobante_url: { type: DataTypes.STRING, allowNull: true },
    // Cloudinary: necesarios para poder borrar el archivo remoto.
    comprobante_public_id: { type: DataTypes.STRING, allowNull: true },
    comprobante_resource_type: { type: DataTypes.STRING, allowNull: true },
    // Auditoría: qué usuario lo creó / editó por última vez / mandó a la papelera.
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    editado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    eliminado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    // En qué moneda vino el comprobante (utils/moneda.js). Los importes de
    // siempre siguen en PESOS, al cambio de este gasto: en dólares, el monto
    // en pesos es monto_moneda × tipo_cambio.
    moneda: { type: DataTypes.STRING(3), allowNull: false, defaultValue: "ARS" },
    // El tilde "este gasto va a más de una obra" (utils/repartoGasto.js). La
    // columna existía pero el modelo no la tenía: el tilde no se guardaba, y
    // editar un gasto repartido lo mostraba destildado y borraba el reparto.
    reparto_multiple: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    tipo_cambio: { type: DataTypes.DECIMAL(14, 4), allowNull: true },
    monto_moneda: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
  },
  { tableName: "gastos", freezeTableName: true, timestamps: true, paranoid: true }
);

export default Gasto;