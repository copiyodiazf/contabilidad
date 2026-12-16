import Obra from "./Obra.js";
// Quien carga los modelos carga también el registro de cambios: así queda
// anotado lo que cambia un programa conectado directo a la base, no solo el
// servidor (utils/registroCambios.js).
import "../utils/registroCambios.js";
import Gasto from "./Gasto.js";
import Cheque from "./Cheque.js";
import GastoAdministrativo from "./GastoAdministrativo.js";
import Certificado from "./Certificado.js";
import Usuario from "./Usuario.js";
import Rubro from "./Rubro.js";
import Proveedor from "./Proveedor.js";
import ProveedorRubro from "./ProveedorRubro.js";
import NotaPedido from "./NotaPedido.js";
import NotaPedidoItem from "./NotaPedidoItem.js";
import Cotizacion from "./Cotizacion.js";
import CotizacionItem from "./CotizacionItem.js";
import Comprobante from "./Comprobante.js";
import ExtractoBancario from "./ExtractoBancario.js";
import MovimientoBancario from "./MovimientoBancario.js";
import MovimientoBancarioEnganche from "./MovimientoBancarioEnganche.js";
import PeriodoCierre from "./PeriodoCierre.js";
import Pago from "./Pago.js";
import PagoImputacion from "./PagoImputacion.js";
import RubroFlujo from "./RubroFlujo.js";
import MovimientoFondos from "./MovimientoFondos.js";
import AnticipoObra from "./AnticipoObra.js";
import CobroSinImputar from "./CobroSinImputar.js";
import CobroEsperado from "./CobroEsperado.js";
import Empleado from "./Empleado.js";
import EmpleadoObra from "./EmpleadoObra.js";
import EmpleadoBaja from "./EmpleadoBaja.js";
import Asistencia from "./Asistencia.js";
import MapeoObra from "./MapeoObra.js";
import Jornal from "./Jornal.js";
import ParametroManoObra from "./ParametroManoObra.js";
import Liquidacion from "./Liquidacion.js";
import LiquidacionItem from "./LiquidacionItem.js";
import Factura from "./Factura.js";
import ReceptorFactura from "./ReceptorFactura.js";
import FondoReparoMovimiento from "./FondoReparoMovimiento.js";
import PolizaGarantia from "./PolizaGarantia.js";
import PresupuestoObra from "./PresupuestoObra.js";
import PresupuestoItem from "./PresupuestoItem.js";
import CuentaContable from "./CuentaContable.js";
import AsientoContable from "./AsientoContable.js";
import AsientoPartida from "./AsientoPartida.js";
import ComprobanteArca from "./ComprobanteArca.js";
import ImportacionArca from "./ImportacionArca.js";
import FacturaGasto from "./FacturaGasto.js";
import GastoObra from "./GastoObra.js";
import InversionFinanciera from "./InversionFinanciera.js";
import RescateInversion from "./RescateInversion.js";
import ValuacionInversion from "./ValuacionInversion.js";
import BienUso from "./BienUso.js";
import ConceptoGasto from "./ConceptoGasto.js";
import Socio from "./Socio.js";
import MovimientoSocio from "./MovimientoSocio.js";
import RendicionCaja from "./RendicionCaja.js";
import Caja from "./Caja.js";
import MovimientoCaja from "./MovimientoCaja.js";
import CuentaBancaria from "./CuentaBancaria.js";
import { cuentaDelBanco } from "../utils/bancoDeCheque.js";
import CuentaRelacionada from "./CuentaRelacionada.js";
import ObligacionRelacionada from "./ObligacionRelacionada.js";
import CancelacionRelacionada from "./CancelacionRelacionada.js";
import CancelacionImputacion from "./CancelacionImputacion.js";

// Obra tiene muchos Gastos
Obra.hasMany(Gasto, { foreignKey: "obra_id", as: "gastos" });
Gasto.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });

// Auditoría de Gasto → Usuario (creó / editó / mandó a la papelera)
Gasto.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });
Gasto.belongsTo(Usuario, { foreignKey: "editado_por_id", as: "editadoPor" });
Gasto.belongsTo(Usuario, { foreignKey: "eliminado_por_id", as: "eliminadoPor" });

// Obra tiene muchos Certificados (ingresos)
Obra.hasMany(Certificado, { foreignKey: "obra_id", as: "certificados" });
Certificado.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });
// El cobro del anticipo, con su obra (para el detalle del flujo de caja).
AnticipoObra.belongsTo(Obra, { foreignKey: "obra_id", as: "obra", constraints: false });
// Un cobro sin obra asignada se imputa a certificados y anticipos.
CobroSinImputar.hasMany(Certificado, { foreignKey: "cobro_sin_imputar_id", as: "certificados", constraints: false });
CobroSinImputar.hasMany(AnticipoObra, { foreignKey: "cobro_sin_imputar_id", as: "anticipos", constraints: false });
// Lo que el gerente espera cobrar de cada obra (la proyección de caja).
CobroEsperado.belongsTo(Obra, { foreignKey: "obra_id", as: "obra", constraints: false });

// Gasto tiene muchos Cheques
Gasto.hasMany(Cheque, { foreignKey: "gasto_id", as: "cheques" });
Cheque.belongsTo(Gasto, { foreignKey: "gasto_id", as: "gasto" });

// GastoAdministrativo tiene muchos Cheques
GastoAdministrativo.hasMany(Cheque, { foreignKey: "gasto_admin_id", as: "cheques" });
Cheque.belongsTo(GastoAdministrativo, { foreignKey: "gasto_admin_id", as: "gastoAdmin" });

// ── Comprobantes (facturas, remitos, certificados de subcontratista...) ────
// La misma tabla sirve a los tres módulos que mueven plata.
Gasto.hasMany(Comprobante, { foreignKey: "gasto_id", as: "comprobantes" });
Comprobante.belongsTo(Gasto, { foreignKey: "gasto_id", as: "gasto" });

GastoAdministrativo.hasMany(Comprobante, { foreignKey: "gasto_admin_id", as: "comprobantes" });
Comprobante.belongsTo(GastoAdministrativo, { foreignKey: "gasto_admin_id", as: "gastoAdmin" });

Certificado.hasMany(Comprobante, { foreignKey: "certificado_id", as: "comprobantes" });
Comprobante.belongsTo(Certificado, { foreignKey: "certificado_id", as: "certificado" });

Comprobante.belongsTo(Usuario, { foreignKey: "subido_por_id", as: "subidoPor" });

// ── Conciliación bancaria ──────────────────────────────────────────────────
// Un extracto tiene sus movimientos; cada movimiento puede quedar enganchado a
// un cheque o a un gasto. Las tres puntas son opcionales: un movimiento puede
// quedar sin enganchar (pendiente) o marcado como que no corresponde a nada.
ExtractoBancario.hasMany(MovimientoBancario, { foreignKey: "extracto_id", as: "movimientos", onDelete: "CASCADE" });
MovimientoBancario.belongsTo(ExtractoBancario, { foreignKey: "extracto_id", as: "extracto" });

MovimientoBancario.belongsTo(Cheque, { foreignKey: "cheque_id", as: "cheque" });
MovimientoBancario.belongsTo(Gasto, { foreignKey: "gasto_id", as: "gasto" });
MovimientoBancario.belongsTo(GastoAdministrativo, { foreignKey: "gasto_admin_id", as: "gastoAdmin" });
MovimientoBancario.belongsTo(Usuario, { foreignKey: "conciliado_por_id", as: "conciliadoPor" });
MovimientoBancario.hasMany(MovimientoBancarioEnganche, { foreignKey: "movimiento_id", as: "enganches", onDelete: "CASCADE" });
MovimientoBancarioEnganche.belongsTo(MovimientoBancario, { foreignKey: "movimiento_id", as: "movimiento" });

ExtractoBancario.belongsTo(Usuario, { foreignKey: "subido_por_id", as: "subidoPor" });

// Desde el cheque se puede llegar al movimiento que lo pagó.
Cheque.hasOne(MovimientoBancario, { foreignKey: "cheque_id", as: "movimiento" });

// ── Pagos ─────────────────────────────────────────────────────
// El pago no sabe qué factura cancela: eso vive en la tabla del medio, porque
// un pago puede cubrir varias facturas y una factura necesitar varios pagos.
Pago.hasMany(PagoImputacion, { foreignKey: "pago_id", as: "imputaciones" });
PagoImputacion.belongsTo(Pago, { foreignKey: "pago_id", as: "pago" });

Gasto.hasMany(PagoImputacion, { foreignKey: "gasto_id", as: "imputaciones" });
PagoImputacion.belongsTo(Gasto, { foreignKey: "gasto_id", as: "gasto" });

GastoAdministrativo.hasMany(PagoImputacion, { foreignKey: "gasto_admin_id", as: "imputaciones" });
PagoImputacion.belongsTo(GastoAdministrativo, { foreignKey: "gasto_admin_id", as: "gastoAdmin" });

// Un cheque es UN pago: por eso la referencia, y no una copia de sus datos.
Pago.belongsTo(Cheque, { foreignKey: "cheque_id", as: "cheque" });
Cheque.hasOne(Pago, { foreignKey: "cheque_id", as: "pago" });

Pago.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });

// ── Flujo de caja ────────────────────────────────────────────
// El rubro dice en qué renglón del informe cae cada cosa, y si es gasto de
// verdad o solo plata que se movió.
RubroFlujo.hasMany(MovimientoFondos, { foreignKey: "rubro_id", as: "movimientos" });
MovimientoFondos.belongsTo(RubroFlujo, { foreignKey: "rubro_id", as: "rubro" });
MovimientoFondos.belongsTo(ConceptoGasto, { foreignKey: "concepto_id", as: "concepto", constraints: false });

MovimientoFondos.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });
MovimientoFondos.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });

// Los gastos también pueden apuntar a un rubro, para que el detalle del
// informe coincida con el que arman las contadoras.
Gasto.belongsTo(RubroFlujo, { foreignKey: "rubro_flujo_id", as: "rubroFlujo" });
GastoAdministrativo.belongsTo(RubroFlujo, { foreignKey: "rubro_flujo_id", as: "rubroFlujo" });

// ── Cierre de períodos ─────────────────────────────────────────────
// Quién cerró el mes y quién lo reabrió: sin eso, "esto lo cambió alguien
// después de que lo presenté" no se puede contestar.
PeriodoCierre.belongsTo(Usuario, { foreignKey: "cerrado_por_id", as: "cerradoPor" });
PeriodoCierre.belongsTo(Usuario, { foreignKey: "reabierto_por_id", as: "reabiertoPor" });

// ── Módulo Nota de Pedido ──────────────────────────────────────────────────

// NotaPedido — Obra (N:1)
Obra.hasMany(NotaPedido, { foreignKey: "obra_id", as: "notasPedido" });
NotaPedido.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });

// NotaPedido — Usuario creador (N:1)
Usuario.hasMany(NotaPedido, { foreignKey: "creado_por_id", as: "notasPedidoCreadas" });
NotaPedido.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });

// NotaPedido — NotaPedidoItem (1:N)
NotaPedido.hasMany(NotaPedidoItem, { foreignKey: "nota_pedido_id", as: "items" });
NotaPedidoItem.belongsTo(NotaPedido, { foreignKey: "nota_pedido_id", as: "notaPedido" });

// NotaPedidoItem — Rubro (N:1)
Rubro.hasMany(NotaPedidoItem, { foreignKey: "rubro_id", as: "items" });
NotaPedidoItem.belongsTo(Rubro, { foreignKey: "rubro_id", as: "rubro" });

// Proveedor — ProveedorRubro — Rubro (M:N via join explícito)
Proveedor.hasMany(ProveedorRubro, { foreignKey: "proveedor_id", as: "proveedorRubros" });
ProveedorRubro.belongsTo(Proveedor, { foreignKey: "proveedor_id", as: "proveedor" });
Rubro.hasMany(ProveedorRubro, { foreignKey: "rubro_id", as: "proveedorRubros" });
ProveedorRubro.belongsTo(Rubro, { foreignKey: "rubro_id", as: "rubro" });

// NotaPedido — Cotizacion (1:N)
NotaPedido.hasMany(Cotizacion, { foreignKey: "nota_pedido_id", as: "cotizaciones" });
Cotizacion.belongsTo(NotaPedido, { foreignKey: "nota_pedido_id", as: "notaPedido" });

// Proveedor — Cotizacion (1:N)
Proveedor.hasMany(Cotizacion, { foreignKey: "proveedor_id", as: "cotizaciones" });
Cotizacion.belongsTo(Proveedor, { foreignKey: "proveedor_id", as: "proveedor" });

// Cotizacion — CotizacionItem (1:N)
Cotizacion.hasMany(CotizacionItem, { foreignKey: "cotizacion_id", as: "items" });
CotizacionItem.belongsTo(Cotizacion, { foreignKey: "cotizacion_id", as: "cotizacion" });

// CotizacionItem — NotaPedidoItem (N:1)
NotaPedidoItem.hasMany(CotizacionItem, { foreignKey: "nota_pedido_item_id", as: "cotizacionItems" });
CotizacionItem.belongsTo(NotaPedidoItem, { foreignKey: "nota_pedido_item_id", as: "notaPedidoItem" });

// ─────────────────────────── Mano de obra ───────────────────────────
// El circuito: la asistencia de cada día se agrupa por obra y quincena, se
// valoriza con el jornal de la categoría vigente en esa fecha, y al cerrarse
// genera un Gasto. De ahí en adelante lo toma la maquinaria que ya existía.

// Obra — Empleado: la obra donde está hoy, informativa (el costo va a donde
// estuvo según la asistencia). Por dónde pasó antes, en empleados_obras.
Obra.hasMany(Empleado, { foreignKey: "obra_id", as: "empleados" });
Empleado.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });
Empleado.hasMany(EmpleadoObra, { foreignKey: "empleado_id", as: "historialObras", constraints: false });
EmpleadoObra.belongsTo(Obra, { foreignKey: "obra_id", as: "obra", constraints: false });
// Cuándo dejó de trabajar y por qué, y si volvió (utils/empleadosBajas.js).
Empleado.hasMany(EmpleadoBaja, { foreignKey: "empleado_id", as: "bajas", constraints: false });
EmpleadoBaja.belongsTo(Obra, { foreignKey: "obra_id", as: "obra", constraints: false });

// Empleado — Asistencia
Empleado.hasMany(Asistencia, { foreignKey: "empleado_id", as: "asistencias" });
Asistencia.belongsTo(Empleado, { foreignKey: "empleado_id", as: "empleado" });

// Obra — Asistencia: la obra donde el empleado efectivamente estuvo. Es la que
// manda para imputar el costo, por encima de la obra de base del empleado.
Obra.hasMany(Asistencia, { foreignKey: "obra_id", as: "asistencias" });
Asistencia.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });

// Obra — MapeoObra
Obra.hasMany(MapeoObra, { foreignKey: "obra_id", as: "mapeos" });
MapeoObra.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });

// Obra — Liquidacion
Obra.hasMany(Liquidacion, { foreignKey: "obra_id", as: "liquidaciones" });
Liquidacion.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });

// Liquidacion — LiquidacionItem
Liquidacion.hasMany(LiquidacionItem, { foreignKey: "liquidacion_id", as: "items" });
LiquidacionItem.belongsTo(Liquidacion, { foreignKey: "liquidacion_id", as: "liquidacion" });

// LiquidacionItem — Empleado
Empleado.hasMany(LiquidacionItem, { foreignKey: "empleado_id", as: "liquidacionItems" });
LiquidacionItem.belongsTo(Empleado, { foreignKey: "empleado_id", as: "empleado" });

// Liquidacion — Gasto: el gasto de mano de obra que genera al cerrarse.
Liquidacion.belongsTo(Gasto, { foreignKey: "gasto_id", as: "gasto" });

// Auditoría de la liquidación: quién la armó y quién la cerró.
Liquidacion.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });
Liquidacion.belongsTo(Usuario, { foreignKey: "cerrado_por_id", as: "cerradoPor" });

// Quién cargó cada jornal y cada juego de parámetros.
Jornal.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });
ParametroManoObra.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });

// ─────────────────────────── Facturación ───────────────────────────
// Un certificado puede tener varias facturas a lo largo del tiempo: si una se
// anula, se emite otra. Por eso hasMany y no hasOne.
Certificado.hasMany(Factura, { foreignKey: "certificado_id", as: "facturas" });
Factura.belongsTo(Certificado, { foreignKey: "certificado_id", as: "certificado" });

Factura.belongsTo(Usuario, { foreignKey: "emitida_por_id", as: "emitidaPor" });
ReceptorFactura.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });

// ──────────────── Fondo de reparo y garantías ────────────────
// El saldo (retenido − devuelto) es un crédito de la empresa contra el
// comitente hasta la recepción definitiva de la obra.
Obra.hasMany(FondoReparoMovimiento, { foreignKey: "obra_id", as: "fondoReparoMovimientos" });
FondoReparoMovimiento.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });
FondoReparoMovimiento.belongsTo(Certificado, { foreignKey: "certificado_id", as: "certificado" });
FondoReparoMovimiento.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });

Obra.hasMany(PolizaGarantia, { foreignKey: "obra_id", as: "polizas" });
PolizaGarantia.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });
PolizaGarantia.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });

// ──────────────── Presupuesto de obra ────────────────
// Versionado: cada cambio (redeterminación, adicional) es una versión nueva
// y las viejas quedan, porque son contra las que se venía midiendo.
Obra.hasMany(PresupuestoObra, { foreignKey: "obra_id", as: "presupuestos" });
PresupuestoObra.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });
PresupuestoObra.hasMany(PresupuestoItem, { foreignKey: "presupuesto_id", as: "items" });
PresupuestoItem.belongsTo(PresupuestoObra, { foreignKey: "presupuesto_id", as: "presupuesto" });
PresupuestoItem.belongsTo(RubroFlujo, { foreignKey: "rubro_flujo_id", as: "rubro" });
PresupuestoObra.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });

// ──────────────── Contabilidad: partida doble ────────────────
// Un asiento tiene partidas; una partida apunta a una cuenta. Nada más:
// mantener el grafo chico es lo que hace que el libro sea auditable.
AsientoContable.hasMany(AsientoPartida, { foreignKey: "asiento_id", as: "partidas" });
AsientoPartida.belongsTo(AsientoContable, { foreignKey: "asiento_id", as: "asiento" });
AsientoPartida.belongsTo(CuentaContable, { foreignKey: "cuenta_id", as: "cuenta" });
CuentaContable.hasMany(AsientoPartida, { foreignKey: "cuenta_id", as: "partidas" });

AsientoContable.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });
AsientoPartida.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });
AsientoContable.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });
AsientoContable.belongsTo(Usuario, { foreignKey: "confirmado_por_id", as: "confirmadoPor" });
// El asiento que este reversa, y el que lo reverso a el.
AsientoContable.belongsTo(AsientoContable, { foreignKey: "reversa_a_id", as: "reversaA" });
AsientoContable.belongsTo(AsientoContable, { foreignKey: "reversado_por_id", as: "reversadoPor" });

// ──────────── Mis Comprobantes de ARCA ────────────
// El comprobante apunta al gasto y no al reves: el gasto puede existir sin
// comprobante fiscal (un remito, alguien que no factura), y el comprobante
// puede existir sin gasto, que es justamente el hallazgo que se busca.
ComprobanteArca.belongsTo(Gasto, { foreignKey: "gasto_id", as: "gasto" });
ComprobanteArca.belongsTo(GastoAdministrativo, { foreignKey: "gasto_admin_id", as: "gastoAdmin" });
ComprobanteArca.belongsTo(ImportacionArca, { foreignKey: "importacion_id", as: "importacion" });
ImportacionArca.hasMany(ComprobanteArca, { foreignKey: "importacion_id", as: "comprobantes" });
ComprobanteArca.belongsTo(Usuario, { foreignKey: "cruzado_por_id", as: "cruzadoPor" });
ImportacionArca.belongsTo(Usuario, { foreignKey: "subido_por_id", as: "subidoPor" });

// ──────────── Las facturas de un gasto ────────────
// Una compra puede venir facturada en varios comprobantes. El gasto vale la
// suma; cada factura guarda su número, tipo e IVA.
Gasto.hasMany(FacturaGasto, { foreignKey: "gasto_id", as: "facturas" });
FacturaGasto.belongsTo(Gasto, { foreignKey: "gasto_id", as: "gasto" });
GastoAdministrativo.hasMany(FacturaGasto, { foreignKey: "gasto_admin_id", as: "facturas" });
FacturaGasto.belongsTo(GastoAdministrativo, { foreignKey: "gasto_admin_id", as: "gastoAdmin" });
Gasto.hasMany(GastoObra, { foreignKey: "gasto_id", as: "reparto" });
GastoObra.belongsTo(Gasto, { foreignKey: "gasto_id", as: "gasto" });
GastoAdministrativo.hasMany(GastoObra, { foreignKey: "gasto_admin_id", as: "reparto", constraints: false });
GastoObra.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });

// ──────────── Cuentas con otras empresas ────────────
// Falube, MDF, cada UTE, cada socio. Una deuda o crédito se cancela con una o
// varias devoluciones/cobros, y una devolución puede cubrir varias deudas.
CuentaRelacionada.hasMany(ObligacionRelacionada, { foreignKey: "cuenta_id", as: "obligaciones" });
ObligacionRelacionada.belongsTo(CuentaRelacionada, { foreignKey: "cuenta_id", as: "cuenta" });
CuentaRelacionada.hasMany(CancelacionRelacionada, { foreignKey: "cuenta_id", as: "cancelaciones" });
CancelacionRelacionada.belongsTo(CuentaRelacionada, { foreignKey: "cuenta_id", as: "cuenta" });

CancelacionRelacionada.hasMany(CancelacionImputacion, { foreignKey: "cancelacion_id", as: "imputaciones" });
CancelacionImputacion.belongsTo(CancelacionRelacionada, { foreignKey: "cancelacion_id", as: "cancelacion" });
ObligacionRelacionada.hasMany(CancelacionImputacion, { foreignKey: "obligacion_id", as: "imputaciones" });
CancelacionImputacion.belongsTo(ObligacionRelacionada, { foreignKey: "obligacion_id", as: "obligacion" });

// Qué la originó: la factura (gasto) y el pago que hizo la otra empresa.
ObligacionRelacionada.belongsTo(Gasto, { foreignKey: "gasto_id", as: "gasto" });
ObligacionRelacionada.belongsTo(GastoAdministrativo, { foreignKey: "gasto_admin_id", as: "gastoAdmin" });
ObligacionRelacionada.belongsTo(Pago, { foreignKey: "pago_id", as: "pago" });
ObligacionRelacionada.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });

// El cheque que se emitió para devolver: vive en Cheques y apunta a su devolución.
// Sin restricción en la base (constraints: false): el vínculo va en los dos
// sentidos, y dos claves foráneas cruzadas entre las mismas tablas impiden
// crearlas o modificarlas. Lo mantiene la ruta, que crea y borra los dos juntos.
CancelacionRelacionada.belongsTo(Cheque, { foreignKey: "cheque_id", as: "cheque", constraints: false });
Cheque.belongsTo(CancelacionRelacionada, { foreignKey: "cancelacion_id", as: "cancelacion", constraints: false });
CancelacionRelacionada.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });

// ──────────── Inversiones y bienes de uso ────────────
InversionFinanciera.hasMany(ValuacionInversion, { foreignKey: "inversion_id", as: "valuaciones" });
InversionFinanciera.hasMany(RescateInversion, { foreignKey: "inversion_id", as: "rescates" });
RescateInversion.belongsTo(InversionFinanciera, { foreignKey: "inversion_id", as: "inversion" });
ValuacionInversion.belongsTo(InversionFinanciera, { foreignKey: "inversion_id", as: "inversion" });
InversionFinanciera.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });
BienUso.belongsTo(Obra, { foreignKey: "obra_id", as: "obra" });
Obra.hasMany(BienUso, { foreignKey: "obra_id", as: "bienesUso" });
BienUso.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });

// ──────────── Rubros, conceptos y socios ────────────
// Sin restricciones en la base: el catálogo lo editan las contadoras y un
// concepto que se desactiva no puede romper los gastos que ya lo usan.
RubroFlujo.hasMany(ConceptoGasto, { foreignKey: "rubro_id", as: "conceptos", constraints: false });
ConceptoGasto.belongsTo(RubroFlujo, { foreignKey: "rubro_id", as: "rubro", constraints: false });
Gasto.belongsTo(ConceptoGasto, { foreignKey: "concepto_id", as: "concepto", constraints: false });
GastoAdministrativo.belongsTo(ConceptoGasto, { foreignKey: "concepto_id", as: "concepto", constraints: false });
Gasto.belongsTo(BienUso, { foreignKey: "bien_uso_id", as: "bienUso", constraints: false });
GastoAdministrativo.belongsTo(BienUso, { foreignKey: "bien_uso_id", as: "bienUso", constraints: false });
Socio.hasMany(MovimientoSocio, { foreignKey: "socio_id", as: "movimientos" });
MovimientoSocio.belongsTo(Socio, { foreignKey: "socio_id", as: "socio" });
MovimientoSocio.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });
MovimientoSocio.hasOne(Cheque, { foreignKey: "movimiento_socio_id", as: "cheque", constraints: false });
// Un retiro o un reintegro puede salir en varios cheques (Falube, 16/12/2026).
MovimientoSocio.hasMany(Cheque, { foreignKey: "movimiento_socio_id", as: "cheques", constraints: false });
Cheque.belongsTo(MovimientoSocio, { foreignKey: "movimiento_socio_id", as: "movimientoSocio", constraints: false });
Cheque.belongsTo(CuentaBancaria, { foreignKey: "cuenta_bancaria_id", as: "cuentaBancaria", constraints: false });
Cheque.belongsTo(CuentaRelacionada, { foreignKey: "cuenta_relacionada_id", as: "cuentaRelacionada", constraints: false });
Pago.belongsTo(Socio, { foreignKey: "socio_id", as: "socio", constraints: false });
RendicionCaja.belongsTo(Socio, { foreignKey: "socio_id", as: "socio", constraints: false });
RendicionCaja.hasMany(MovimientoSocio, { foreignKey: "rendicion_id", as: "movimientos", constraints: false });
MovimientoSocio.belongsTo(RendicionCaja, { foreignKey: "rendicion_id", as: "rendicion", constraints: false });
// La caja de una persona: lo que se le entrega, lo que paga desde ella y los
// cheques que se le dieron (utils/cajas.js).
Caja.belongsTo(Socio, { foreignKey: "socio_id", as: "socio", constraints: false });
Caja.hasMany(MovimientoCaja, { foreignKey: "caja_id", as: "movimientos", constraints: false });
MovimientoCaja.belongsTo(Caja, { foreignKey: "caja_id", as: "caja", constraints: false });
Pago.belongsTo(Caja, { foreignKey: "caja_id", as: "caja", constraints: false });
Cheque.belongsTo(Caja, { foreignKey: "caja_id", as: "caja", constraints: false });
// Un retiro o un préstamo pagado con la plata de la caja.
MovimientoSocio.belongsTo(Caja, { foreignKey: "caja_id", as: "caja", constraints: false });
ObligacionRelacionada.belongsTo(Caja, { foreignKey: "caja_id", as: "caja", constraints: false });
Cheque.belongsTo(Cheque, { foreignKey: "reemplazado_por_id", as: "reemplazadoPor", constraints: false });
Cheque.belongsTo(Cheque, { foreignKey: "reemplaza_a_id", as: "reemplazaA", constraints: false });

// Un cheque propio cargado con el banco escrito pero sin la cuenta emisora
// ("BSE" en vez de "BSE Falube") toma la cuenta de ese banco, si la empresa
// tiene una sola. Va en el modelo porque los cheques nacen por muchas puertas
// (el gasto, el alta suelta, los reemplazos, los socios, las devoluciones) y
// en Falube quedaron 54 así: el mismo banco salía dos veces (16/10/2026).
// No revisa la chequera: eso sigue siendo de quien elige la cuenta a mano.
Cheque.addHook("beforeSave", async (cheque, opciones) => {
  if (cheque.cuenta_bancaria_id || (cheque.origen && cheque.origen !== "propio") || !String(cheque.banco || "").trim()) return;
  const id = await cuentaDelBanco(cheque.banco, opciones?.transaction);
  if (id) cheque.cuenta_bancaria_id = id;
});

console.log("✅ Asociaciones definidas correctamente");