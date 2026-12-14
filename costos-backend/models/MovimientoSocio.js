import { sequelize, DataTypes } from "../database.js";

// Un movimiento con un socio:
//   retiro        la empresa le da plata al socio             (sale)
//   aporte        el socio pone plata en la empresa           (entra)
//   gasto_pagado  el socio pagó un gasto de la empresa de su bolsillo: la
//                 empresa le debe. Lo crea el pago del gasto, no se carga a mano.
//   reintegro     la empresa le devuelve al socio              (sale)
//   prestamo_al_socio  la empresa le presta al socio: él se la debe (sale).
//                 Hoy sale de la caja de un socio (utils/cajas.js), no se carga a mano.
//
// Saldo del socio = aportes + gastos pagados − reintegros − préstamos al socio.
// Positivo: la empresa le debe al socio. Negativo: el socio le debe a la empresa.
// Los retiros van aparte: son a cuenta de futuras utilidades (routes/socios.js).

// Los que se cargan a mano desde Socios.
export const TIPOS_MOVIMIENTO_SOCIO = ["retiro", "aporte", "reintegro"];
export const GASTO_PAGADO = "gasto_pagado";
export const PRESTAMO_AL_SOCIO = "prestamo_al_socio";
export const FORMAS_MOVIMIENTO_SOCIO = ["efectivo", "transferencia", "cheque", "echeq"];
// Un retiro EN ESPECIE: material de una compra de la empresa que se llevó el
// socio (una factura del gasto, o una parte, con destino "retiro de socio").
// La plata salió con el pago del gasto, así que este movimiento no mueve la
// caja: el flujo lo muestra en la porción de ese pago, la conciliación no lo
// propone y el libro no le hace asiento propio. Lo crea y lo borra el gasto
// (sincronizarRetirosDelReparto): no se carga ni se corrige desde Socios.
export const EN_ESPECIE = "en_especie";

const MovimientoSocio = sequelize.define(
  "MovimientoSocio",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    socio_id: { type: DataTypes.INTEGER, allowNull: false },
    tipo: { type: DataTypes.STRING(20), allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    importe: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    forma: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "transferencia" },
    descripcion: { type: DataTypes.STRING(300), allowNull: true },
    referencia: { type: DataTypes.STRING(100), allowNull: true },

    // Con cheque o echeq. Si lo emite la empresa (retiro, reintegro) además
    // vive en Cheques (ver cheques.movimiento_socio_id) y su cobro se marca
    // allá. Si lo recibe (aporte), queda solo acá.
    cheque_numero: { type: DataTypes.STRING(50), allowNull: true },
    cheque_banco: { type: DataTypes.STRING(100), allowNull: true },
    cheque_fecha_emision: { type: DataTypes.DATEONLY, allowNull: true },
    cheque_fecha_vencimiento: { type: DataTypes.DATEONLY, allowNull: true },
    cheque_fecha_cobro: { type: DataTypes.DATEONLY, allowNull: true },
    // Gasto pagado por el socio: qué gasto y con qué pago.
    gasto_id: { type: DataTypes.INTEGER, allowNull: true },
    gasto_admin_id: { type: DataTypes.INTEGER, allowNull: true },
    pago_id: { type: DataTypes.INTEGER, allowNull: true },
    // La rendición de caja a la que pertenece: un gasto del folio (gasto_pagado)
    // o el cheque con que se le devuelve (reintegro).
    rendicion_id: { type: DataTypes.INTEGER, allowNull: true },
    // De qué rubro/concepto del catálogo se cargó (si fue desde Gastos).
    rubro_flujo_id: { type: DataTypes.INTEGER, allowNull: true },
    concepto_id: { type: DataTypes.INTEGER, allowNull: true },
    // La caja de un socio de la que salió la plata (un retiro o un préstamo
    // pagado con lo que tenía la caja, no desde el banco). Ver utils/cajas.js.
    caja_id: { type: DataTypes.INTEGER, allowNull: true },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "movimientos_socio", freezeTableName: true, timestamps: true, paranoid: true }
);

export default MovimientoSocio;
