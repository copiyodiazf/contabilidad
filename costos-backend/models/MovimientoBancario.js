import { sequelize, DataTypes } from "../database.js";

// Una línea del extracto. El importe va CON SIGNO: negativo es plata que salió
// (débito), positivo plata que entró (crédito). Guardar un solo campo con
// signo evita la ambigüedad de tener débito y crédito en columnas separadas,
// que es de donde salen la mitad de los errores al leer un resumen.

const MovimientoBancario = sequelize.define(
  "MovimientoBancario",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    extracto_id: { type: DataTypes.INTEGER, allowNull: false },
    orden: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },

    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    descripcion: { type: DataTypes.TEXT, allowNull: true },
    // Número de cheque, de operación o de comprobante, si el banco lo trae en
    // una columna aparte. Es la pista más fuerte para enganchar un cheque.
    referencia: { type: DataTypes.STRING, allowNull: true },
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    saldo: { type: DataTypes.DECIMAL(15, 2), allowNull: true },

    // pendiente  → todavía no se decidió qué es
    // conciliado → enganchado a un cheque o a un gasto del sistema
    // ignorado   → se miró y se decidió que no corresponde a nada (ej: un
    //              movimiento entre cuentas propias)
    estado: {
      type: DataTypes.ENUM("pendiente", "conciliado", "ignorado"),
      allowNull: false,
      defaultValue: "pendiente",
    },

    cheque_id: { type: DataTypes.INTEGER, allowNull: true },
    gasto_id: { type: DataTypes.INTEGER, allowNull: true },
    gasto_admin_id: { type: DataTypes.INTEGER, allowNull: true },

    // Auditoría de la conciliación: quién la confirmó y cuándo. Una
    // conciliación sin firma no sirve para respaldar un informe.
    conciliado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    conciliado_at: { type: DataTypes.DATE, allowNull: true },
    // Qué había propuesto el sistema cuando se confirmó, y por qué.
    // Getter que normaliza: MariaDB devuelve el JSON como string.
    sugerencia_aplicada: {
      type: DataTypes.JSON,
      allowNull: true,
      get() {
        const v = this.getDataValue("sugerencia_aplicada");
        if (typeof v === "string") {
          try { return JSON.parse(v); } catch { return null; }
        }
        return v ?? null;
      },
    },
    // Lo que dijo la IA de un movimiento que quedó sin propuesta (utils/conciliacionIA.js):
    // qué es, dónde se carga y por qué. Se guarda para no pagar dos veces la misma lectura.
    analisis_ia: {
      type: DataTypes.JSON,
      allowNull: true,
      get() {
        const v = this.getDataValue("analisis_ia");
        if (typeof v === "string") {
          try { return JSON.parse(v); } catch { return null; }
        }
        return v ?? null;
      },
    },
  },
  { tableName: "movimientos_bancarios", freezeTableName: true, timestamps: true, paranoid: true }
);

export default MovimientoBancario;
