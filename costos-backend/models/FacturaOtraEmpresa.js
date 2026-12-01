import { sequelize, DataTypes } from "../database.js";

// Una factura a nombre de la empresa por un gasto que es de OTRA empresa.
//
// Pasa con el combustible de las obras: entre las empresas, lo factura la que
// necesita el crédito fiscal, aunque el gasto sea y lo pague la otra. Para
// esta empresa esa factura no es un gasto: no es costo, no sale plata de su
// caja, no toca el resultado ni deja nada pendiente con la otra empresa (lo
// definió un socio). Lo único que cuenta es su IVA.
//
// Por eso vive en su propia tabla y NO en gastos: todo lo que lee gastos
// (costo real, prorrateo, flujo de caja, informes, asientos) no la ve. Solo la
// leen el IVA crédito del mes (routes/iva.js) y el cruce contra ARCA
// (routes/misComprobantes.js), donde tiene que estar para que no figure como
// "factura que está en ARCA y no en el sistema".
//
// Sin asiento en el libro por ahora: falta que la contadora defina la cuenta
// de contrapartida.

const FacturaOtraEmpresa = sequelize.define(
  "FacturaOtraEmpresa",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    // La empresa de la que es el gasto (Cuentas con otras empresas).
    cuenta_id: { type: DataTypes.INTEGER, allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    proveedor: { type: DataTypes.STRING, allowNull: true },
    cuit: { type: DataTypes.STRING(20), allowNull: true },
    clase: { type: DataTypes.ENUM("factura", "nota_debito", "nota_credito"), allowNull: false, defaultValue: "factura" },
    // A o M: las únicas que discriminan IVA.
    tipo_comprobante: { type: DataTypes.STRING(20), allowNull: false },
    nro_comprobante: { type: DataTypes.STRING(40), allowNull: true },
    alicuota_iva: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    monto_total: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    // ICL e IDC del combustible: no llevan IVA (utils/iva.js → desglosar).
    no_gravado: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    neto_gravado: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    iva: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    // "estimado" al cargarla; "arca" cuando se cruza contra Mis Comprobantes.
    iva_origen: { type: DataTypes.STRING(20), allowNull: true },
    descripcion: { type: DataTypes.STRING(300), allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "facturas_otra_empresa", freezeTableName: true, timestamps: true, paranoid: true }
);

export default FacturaOtraEmpresa;
