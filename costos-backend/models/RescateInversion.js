import { sequelize, DataTypes } from "../database.js";

// Cada vez que vuelve plata de una inversión: el rescate de una parte de un
// fondo, la venta de una parte de los títulos o de los dólares, o el cobro del
// plazo fijo. Una inversión puede tener varios; el `final` la cierra.
//
// Antes había un solo cobro por inversión y la contadora no podía cargar dos
// rescates de un fondo en el mismo mes: en MDF el FIMA PLUS (25 M) y el FIMA
// MIX I (20 M) quedaron "cobrados" por los 10 M del primer rescate parcial, y
// octubre mostraba 25 M de pérdida que no existían (12/11/2026).
//
// No se guarda cuánto de cada rescate es capital: sale de ordenarlos por fecha
// (utils/inversiones.js → desgloseRescates). Lo definió un socio: lo primero que
// vuelve es capital, y los intereses (o la pérdida) se ven en el último.

const RescateInversion = sequelize.define(
  "RescateInversion",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    inversion_id: { type: DataTypes.INTEGER, allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    // Lo que entró, en la moneda de la inversión.
    monto: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    // En dólares: cuántos se vendieron o se usaron (Dinero → Dólares, 25/11/2026).
    // Sin esto, lo que queda se estima con el cambio de la compra.
    cantidad: { type: DataTypes.DECIMAL(18, 6), allowNull: true },
    // El último: con él la inversión queda cancelada y se ve su resultado.
    final: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    referencia: { type: DataTypes.STRING, allowNull: true },
    observaciones: { type: DataTypes.STRING(300), allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "rescates_inversion", freezeTableName: true, timestamps: true, paranoid: true }
);

export default RescateInversion;
