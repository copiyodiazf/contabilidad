import { sequelize, DataTypes } from "../database.js";

// La plata que había en caja y bancos al empezar el año.
//
// El saldo de caja del informe anual se arma con todo lo que entra y sale:
// cobros, gastos pagados, préstamos, devoluciones, socios. Pero necesita un
// punto de partida, y ese no se puede deducir de lo cargado en el sistema: es
// lo que había antes de empezar a cargar. La planilla de la contadora arranca
// 2026 con $8.757.182,28, y sin ese número el saldo de todo el año queda
// corrido en esa cifra.
//
// Uno por año. Si no está cargado, el informe calcula el arrastre a partir de
// los años anteriores cargados (y lo dice).

const SaldoInicialCaja = sequelize.define(
  "SaldoInicialCaja",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    anio: { type: DataTypes.INTEGER, allowNull: false, unique: true },
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    observaciones: { type: DataTypes.STRING(300), allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "saldos_iniciales_caja", freezeTableName: true, timestamps: true }
);

export default SaldoInicialCaja;
