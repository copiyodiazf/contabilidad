import { sequelize, DataTypes } from "../database.js";

// La quincena de mano de obra de una obra.
//
// Nace en borrador y se puede recalcular todas las veces que haga falta: es
// normal que falten horarios de salida o que aparezca una asistencia cargada
// tarde. Al cerrarla se congela en `snapshot` (jornales y parámetros usados,
// más el detalle) y recién ahí genera el Gasto de tipo mano_obra.
//
// El congelado es el mismo criterio que ya usamos con el prorrateo
// administrativo: cambiar un jornal hoy no puede reescribir una quincena que ya
// se pagó.

const Liquidacion = sequelize.define(
  "Liquidacion",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },

    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    periodo: { type: DataTypes.STRING(7), allowNull: false }, // AAAA-MM
    quincena: { type: DataTypes.INTEGER, allowNull: false }, // 1 = 1 al 15, 2 = 16 a fin de mes
    fecha_desde: { type: DataTypes.DATEONLY, allowNull: false },
    fecha_hasta: { type: DataTypes.DATEONLY, allowNull: false },

    estado: {
      type: DataTypes.ENUM("borrador", "cerrada", "anulada"),
      allowNull: false,
      defaultValue: "borrador",
    },

    // Sueldos que paga MDF (propios en blanco + período de prueba).
    total_bruto: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    // Todas las cargas las paga MDF, también las de la gente del subcontratista.
    total_cargas: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    // Informativo: sueldos que paga el subcontratista. NO suman al costo de la
    // obra por acá, ya vienen adentro de su certificado.
    total_bruto_subcontratado: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    // El costo de la obra = total_bruto + total_cargas.
    total: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    // La nómina: cuánta gente genera recibo esta quincena.
    cantidad_recibos: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },

    // El Gasto que generó al cerrarse. Es lo que hace que la comparativa, el
    // costo real de la obra y el prorrateo la tomen sin cambiar nada de eso.
    gasto_id: { type: DataTypes.INTEGER, allowNull: true },

    snapshot: {
      type: DataTypes.JSON,
      allowNull: true,
      // En MariaDB el JSON vuelve como string; en MySQL ya viene objeto. Mismo
      // getter que usamos en prorrateo_snapshot.
      get() {
        const v = this.getDataValue("snapshot");
        if (typeof v !== "string") return v;
        try {
          return JSON.parse(v);
        } catch {
          return null;
        }
      },
    },

    // Días sin hora de salida, empleados sin jornal cargado, asistencias que
    // llegaron después de cerrar. Que se vean, no que se escondan.
    advertencias: {
      type: DataTypes.JSON,
      allowNull: true,
      get() {
        const v = this.getDataValue("advertencias");
        if (typeof v !== "string") return v;
        try {
          return JSON.parse(v);
        } catch {
          return null;
        }
      },
    },

    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    cerrado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    cerrada_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: "liquidaciones",
    freezeTableName: true,
    timestamps: true,
    paranoid: true,
  }
);

// Las fechas de una quincena. La segunda termina el último día del mes, sea 28,
// 29, 30 o 31: hacerlo con Date(año, mes, 0) evita el clásico bug de febrero.
Liquidacion.rangoQuincena = function (periodo, quincena) {
  const [anio, mes] = String(periodo).split("-").map(Number);
  if (!Number.isFinite(anio) || !Number.isFinite(mes) || mes < 1 || mes > 12) {
    throw new Error("Período inválido: se espera AAAA-MM");
  }
  if (quincena !== 1 && quincena !== 2) {
    throw new Error("Quincena inválida: 1 o 2");
  }
  const dosDigitos = (n) => String(n).padStart(2, "0");
  const ultimoDia = new Date(anio, mes, 0).getDate();

  return quincena === 1
    ? { desde: `${anio}-${dosDigitos(mes)}-01`, hasta: `${anio}-${dosDigitos(mes)}-15` }
    : {
        desde: `${anio}-${dosDigitos(mes)}-16`,
        hasta: `${anio}-${dosDigitos(mes)}-${dosDigitos(ultimoDia)}`,
      };
};

export default Liquidacion;
