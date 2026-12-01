import { sequelize, DataTypes } from "../database.js";

// Plata que se mueve sin ser gasto.
//
// Préstamos a MDF, reintegro de socio, depósitos, aportes a la UTE, pagos a
// cuenta. En el informe de julio de Falube esto fue $306 millones sobre $493:
// el 62% del total.
//
// Por qué NO va en gastos_administrativos: porque ahí se prorratearía entre
// todas las obras. $202 millones de aportes a la UTE repartidos entre tres
// obras arruinarían el costo y el margen de las tres. No es un gasto de
// ninguna obra; no es un gasto en absoluto.
//
// Por qué NO va en gastos de obra: no pertenece a una obra.
//
// El `sentido` importa: un préstamo que se otorga es plata que sale, y su
// devolución es plata que entra. El mismo rubro con los dos signos.

const MovimientoFondos = sequelize.define(
  "MovimientoFondos",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },

    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    rubro_id: { type: DataTypes.INTEGER, allowNull: false },
    // El concepto dentro del rubro, como en un gasto (se usa en los ingresos:
    // rubro "Recuperos bancarios", concepto "Devolución de comisiones").
    concepto_id: { type: DataTypes.INTEGER, allowNull: true },
    descripcion: { type: DataTypes.TEXT, allowNull: false },

    // Siempre positivo: el signo lo da `sentido`. Guardar el importe con signo
    // y además el sentido sería guardar el mismo dato dos veces y dejar que se
    // contradigan.
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    sentido: {
      type: DataTypes.ENUM("salida", "entrada"),
      allowNull: false,
      defaultValue: "salida",
    },

    // Con quién. "MDF SRL", "S. Siglo", el nombre del socio o del empleado.
    contraparte: { type: DataTypes.STRING, allowNull: true },

    forma_pago: {
      type: DataTypes.ENUM("efectivo", "transferencia", "cheque", "otro"),
      allowNull: false,
      defaultValue: "transferencia",
    },
    banco: { type: DataTypes.STRING, allowNull: true },
    referencia: { type: DataTypes.STRING, allowNull: true },

    // Opcional: si el movimiento corresponde a una obra puntual se puede dejar
    // anotado, pero NO entra en su costo. Es al solo efecto de rastrearlo.
    obra_id: { type: DataTypes.INTEGER, allowNull: true },

    observaciones: { type: DataTypes.TEXT, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
    eliminado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "movimientos_fondos",
    freezeTableName: true,
    timestamps: true,
    paranoid: true,
  }
);

// Lo que suma al flujo del mes: negativo si salió, positivo si entró.
MovimientoFondos.prototype.importeConSigno = function () {
  const n = Number(this.importe) || 0;
  return this.sentido === "entrada" ? n : -n;
};

export default MovimientoFondos;
