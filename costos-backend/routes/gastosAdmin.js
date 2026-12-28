import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
// El prorrateo lo importan pruebas que no levantan el servidor: sin esto, las
// asociaciones no están definidas y cualquier include revienta.
import "../models/Associations.js";
import Cheque from "../models/Cheque.js";
import Obra from "../models/Obra.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { esFecha, esFechaNoFutura, esMonto, enLista, validar, soloCampos } from "../utils/validacion.js";
import { desglosar, discriminaIva, TIPOS_COMPROBANTE, ALICUOTAS_IVA } from "../utils/iva.js";
import { anotarProveedor } from "../utils/listadoProveedores.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { ajustarPagosDeChequesDe } from "../utils/pagosDeCheques.js";
import { completarChequesVinculados } from "../utils/chequesSinGasto.js";
import { claveProveedor, excesoSobre, fijarSaldoAFavor, mensajePagoDeMas, verificarQueAlcanza, verificarQueNoSePagaDosVeces, pagosAparteDe, SaldoAFavorError, responderSiSaldoAFavor } from "../utils/saldoAFavor.js";
import { borrarGastoAdmin } from "../utils/borrarGastoAdmin.js";
import { responderSiDeudaConDevoluciones } from "../utils/deudaConDevoluciones.js";
import {
  saldosDe, calcularSaldo, pagarAlRegistrar, ajustarPagoAlRegistrar, verificarQueNoExcede, responderSiExceso,
  leerContado, sincronizarPagosContado, partesContadoDe, partesContadoPorComprobante, resumirContado,
} from "../utils/pagos.js";
import { verificarDuplicado, responderSiGastoDuplicado } from "../utils/duplicados.js";
import { tramosDeCosto, pagosPosterioresPorGasto } from "../utils/costoMensual.js";
import FacturaGasto from "../models/FacturaGasto.js";
import {
  parsearFacturas, facturasValidas, desglosarFacturas, resumenDeFacturas,
  sincronizarFacturas, MAX_FACTURAS, problemaDePolizas,
} from "../utils/facturasGasto.js";
import {
  parsearCheques, chequesValidos, sincronizarCheques, responderSiDuplicado,
  conceptoDeGastoAdmin, pagaConCheques, responderSiReemplazo, sumarImportes, sumarLoQueCancelan,
} from "../utils/cheques.js";
import { depreciacionOficinaComoGastos } from "../utils/depreciacionBienes.js";
import MovimientoSocio from "../models/MovimientoSocio.js";
import { sincronizarPagoDeSocio, socioQuePagoElGasto, SocioError, RendicionError, rendicionDelGasto } from "../utils/pagosDeSocios.js";
import {
  sincronizarPagoDeOtraEmpresa, cuentaQuePagoElGasto, OtraEmpresaError,
} from "../utils/pagosDeOtraEmpresa.js";
import { MARCA_OTRA_EMPRESA } from "../utils/pagosDeOtraEmpresa.js";
import { sincronizarPagoDesdeCaja, cajaQuePagoElGasto, cajasQuePagaron, CajaError } from "../utils/cajas.js";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import Pago from "../models/Pago.js";
import { pagosEnRangoPorGasto } from "../utils/pagosEnRango.js";
// Lo pagó otra empresa (Falube, una UTE): queda la deuda con ella (utils/pagosDeOtraEmpresa.js).
const OTRA_EMPRESA_CON_CHEQUES = "Si lo pagó otra empresa con un cheque suyo, cargalo como cheque de tercero; si no, la forma de pago es efectivo o transferencia.";
const OTRA_EMPRESA_Y_SOCIO = "Lo pagó un socio o lo pagó otra empresa: las dos cosas a la vez no.";
const OTRA_EMPRESA_Y_CONTADO = "Si lo pagó otra empresa, no lleva partes pagadas por la empresa en el momento.";
// Se pagó con la plata de la empresa que tenía un socio en su caja (utils/cajas.js).
const CAJA_CON_CHEQUES = "Si una parte se pagó desde la caja de un socio y el resto con cheques, dejá «¿Quién lo pagó?» en la empresa y elegí la caja en esa parte, en «Ya está pagado».";
const CAJA_Y_OTRO = "Se pagó desde una caja, lo pagó un socio de su bolsillo o lo pagó otra empresa: una sola de las tres.";
const CAJA_Y_CONTADO = "Si la caja pagó solo una parte, dejá «¿Quién lo pagó?» en la empresa y elegí la caja en esa parte, en «Ya está pagado».";
import RendicionCaja from "../models/RendicionCaja.js";
import { resumirRendiciones } from "../utils/rendiciones.js";
import {
  sincronizarDeudasDeCheques, chequesDeTercerosValidos, DeudaChequeError,
} from "../utils/deudasDeChequesDeTerceros.js";
import { finDeMes } from "../utils/inversiones.js";
import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import BienUso from "../models/BienUso.js";
import {
  clasificarFacturas,
  resolverClasificacion, responderSiClasificacion, categoriaAdminDe, CATEGORIAS_ADMIN_CATALOGO,
  esDePersonal, periodoDeSueldo, esSueldoPropio,
} from "../utils/clasificacionGasto.js";

// Las facturas del gasto, para devolverlas con él (separate: no multiplica filas).
const includeFacturas = { model: FacturaGasto, as: "facturas", required: false, separate: true, order: [["orden", "ASC"], ["id", "ASC"]] };

const includeClasificacion = [
  { model: RubroFlujo, as: "rubroFlujo", required: false, attributes: ["id", "nombre", "naturaleza", "categoria"] },
  { model: ConceptoGasto, as: "concepto", required: false, attributes: ["id", "nombre"] },
  { model: BienUso, as: "bienUso", required: false, attributes: ["id", "descripcion", "identificacion", "clase"], paranoid: false },
];
import upload from "../middlewares/upload.js";
import GastoObra from "../models/GastoObra.js";
import { partesPorRubro, validarRepartoAdmin, sincronizarRepartoAdmin, sincronizarRetirosDelReparto, repartosPorGastoAdmin, porcionesDeAdmin, repartosPorGasto, porcionesDe, responderSiReparto, esAjena } from "../utils/repartoGasto.js";
import Gasto from "../models/Gasto.js";

// En casa central, ¿la factura deja algo en la oficina? Lo que no va a una
// obra queda en la oficina.
const facturaVaALaOficinaAdmin = (f) => {
  const partes = Array.isArray(f?.partes) ? f.partes : [];
  const aObra = (x) => x?.obra_id && x.obra_id !== "oficina";
  return partes.length ? partes.some((p) => !aObra(p)) : !aObra(f);
};
import {
  leerMoneda, esDolar, valorQueCancela, valuarChequesDelGasto, verificarSinChequesCompartidos,
  fijarMontoEnMoneda, responderSiMoneda,
} from "../utils/moneda.js";
import {
  MAX_ARCHIVOS, subirArchivos, descartarSubidas, guardarComprobantes,
  limpiarEnCloudinary, borrarComprobantesDe, parsearIds,
  responderSiErrorComprobante, includeComprobantes,
} from "../utils/comprobantes.js";

const router = express.Router();

// materiales y equipos: comprados para la oficina o el depósito.
// inversiones: bien de uso de la oficina; se registra pero NO se prorratea.
const CATEGORIAS_ADMIN = ["sueldo", "servicios", "alquiler", "vehiculos", "impuestos", "otro", "materiales", "equipos", "inversiones"];
export const CATEGORIAS_SIN_PRORRATEO = ["inversiones"];
const FORMAS_PAGO = ["efectivo", "transferencia", "echeq", "cheque", "debito_automatico"];
const cuitValido = (v) => v === undefined || v === null || v === "" || String(v).replace(/\D/g, "").length === 11;

// Lo único editable por el cliente: el snapshot del prorrateo lo maneja el servidor.
const CAMPOS_EDITABLES = [
  "fecha", "descripcion", "categoria", "monto", "forma_pago", "periodo",
  "proveedor", "cuit", "nro_comprobante", "tipo_comprobante", "alicuota_iva", "no_gravado",
];

// IVA: igual que en los gastos de obra. Ver utils/iva.js.
const tipoValido = (v) => v === undefined || v === null || v === "" || enLista(v, TIPOS_COMPROBANTE);
const alicuotaValida = (v) => v === undefined || v === null || v === "" || ALICUOTAS_IVA.includes(Number(v));
const TIPO_INVALIDO = "Tipo de comprobante inválido (A, B, C, M, ticket o sin_comprobante)";
const ALICUOTA_INVALIDA = "Alícuota de IVA inválida (21, 10,5 o 27)";
const NO_GRAVADO_INVALIDO = "Los conceptos no gravados tienen que ser un número de 0 en adelante, y no pueden superar el monto del comprobante.";
// Lo que la factura suma sin IVA: nunca negativo ni mayor que el total.
const noGravadoValido = (v, total) => v === undefined || v === null || v === "" ||
  (!isNaN(Number(v)) && Number(v) >= 0 && Number(v) <= Math.abs(Number(total) || 0));


// Los campos de IVA de un gasto administrativo, a partir de su monto.
function camposIva(monto, tipo, alicuota, noGravado = 0) {
  const tipoFinal = tipo === "" || tipo === undefined ? null : tipo;
  return {
    tipo_comprobante: tipoFinal,
    ...desglosar(monto, tipoFinal, alicuota, noGravado),
    iva_origen: tipoFinal ? "estimado" : null,
  };
}

const FECHA_FUTURA = "La fecha del gasto no puede ser posterior a hoy. Gastos de meses anteriores sí se pueden cargar.";

// Con cheques y una parte pagada en el momento, entre los dos tienen que dar el
// monto del gasto: si no, sobra plata o queda una parte sin decir cómo se paga.
// Deja en el gasto administrativo lo que dicen sus pagos en el momento. El
// monto de un gasto administrativo lo escribe la contadora (no se deriva de
// los cheques como en la obra): acá solo se guarda con qué se pagó esa parte.
async function refrescarContado(gasto, transaction) {
  const { monto, medio } = resumirContado(await partesContadoDe({ gasto_admin_id: gasto.id }, transaction));
  await gasto.update({ monto_contado: monto || null, medio_contado: monto ? medio : null }, { transaction });
}

// Que los pagos queden CORTOS se puede: esa diferencia es lo que todavía se
// le debe al proveedor y queda como saldo del gasto, para pagarla después
// desde Registrar pago. Pasarse, solo dejando la diferencia a favor con el
// proveedor (utils/saldoAFavor.js). Antes, con cheques y una parte en el
// momento, tenían que dar justo: una factura con nota de crédito pagada con un
// cheque más chico no se podía cargar de ninguna manera.
const CONTADO_INVALIDO =
  "Cada pago hecho en el momento tiene que ser un importe mayor a 0 con su medio " +
  "(efectivo, transferencia o débito automático), y su fecha no puede ser posterior a hoy.";


// ── PRORRATEO date-aware y CONGELADO ───────────────────────────────────────
// Cada gasto admin se reparte entre las obras que estaban ACTIVAS en la fecha
// del gasto, decidido por FECHAS (no por el flag `activa` de hoy):
//   fecha_activacion <= fecha_gasto  Y  (sin desactivar  O  fecha_gasto <= fecha_desactivacion)
//
// El reparto se calcula UNA VEZ al cargar el gasto y se guarda en
// `prorrateo_snapshot`. Así, ni cambiar el monto de una obra (redeterminación)
// ni darla de baja alteran meses ya cerrados: un período cerrado siempre da el
// mismo resultado. Los gastos viejos (sin foto) se calculan al vuelo.

// Obras que participaban en una fecha dada, con el % que le toca a cada una.
export function calcularReparto(obras, fecha) {
  const activas = obras.filter(
    (o) =>
      o.fecha_activacion &&
      String(o.fecha_activacion) <= String(fecha) &&
      (!o.fecha_desactivacion || String(fecha) <= String(o.fecha_desactivacion))
  );
  const totalMonto = activas.reduce((s, o) => s + Number(o.monto_total), 0);
  if (totalMonto <= 0) return [];
  return activas.map((o) => ({
    obra_id: o.id,
    obra_nombre: o.nombre,
    pct: Number(o.monto_total) / totalMonto,
  }));
}

// Reparto efectivo de un gasto: la foto si la tiene, o el cálculo al vuelo.
// `monto` es lo que hay que repartir (el gasto entero, o la parte de él que
// pesa en el período que se está mirando).
//
// QUIÉNES se reparten el gasto lo decide la fecha del gasto —y queda
// congelado en la foto—, aunque se pague después: las obras que absorben un
// gasto son las que estaban en marcha cuando se hizo, no las que estén el día
// que se cobre el cheque.
//
// Un gasto repartido (filasReparto: utils/repartoGasto.js) lleva a cada obra
// lo que se le asignó directo, y solo lo que quedó en estructura se prorratea.
function asignacionesDe(gasto, obras, monto = null, filasReparto = null) {
  const foto = Array.isArray(gasto.prorrateo_snapshot) ? gasto.prorrateo_snapshot : null;
  const reparto = foto && foto.length ? foto : calcularReparto(obras, gasto.fecha);
  const total = monto === null ? Number(gasto.monto) : Number(monto);
  if (!filasReparto || !filasReparto.length) {
    return reparto.map((r) => ({
      obra_id: r.obra_id,
      obra_nombre: r.obra_nombre,
      pct: Number(r.pct),
      monto: total * Number(r.pct),
    }));
  }
  const porObra = new Map();
  const sumar = (obra_id, obra_nombre, importe, directo) => {
    const a = porObra.get(obra_id) || { obra_id, obra_nombre, monto: 0, directo: 0 };
    a.monto += importe;
    if (directo) a.directo += importe;
    porObra.set(obra_id, a);
  };
  const nombre = new Map(obras.map((o) => [o.id, o.nombre]));
  for (const p of porcionesDeAdmin(gasto, filasReparto)) {
    // Lo que se pagó por otra empresa (Seguros) no es costo de ninguna obra: es
    // un crédito. Lo que se llevó un socio tampoco: es un retiro suyo.
    if (esAjena(p)) continue;
    if (p.obra_id) { sumar(p.obra_id, nombre.get(p.obra_id) || `Obra ${p.obra_id}`, total * p.porcion, true); continue; }
    for (const r of reparto) sumar(r.obra_id, r.obra_nombre, total * p.porcion * Number(r.pct), false);
  }
  return [...porObra.values()].map((a) => ({ ...a, pct: total ? a.monto / total : 0 }));
}

export async function prorratearPeriodo({ periodo, fecha_desde, fecha_hasta }) {
  const where = {};
  if (periodo) where.periodo = periodo;
  // Ojo con el filtro: un gasto de marzo pagado con un cheque que vence en
  // junio pesa en JUNIO, así que no se puede descartar por `fecha_desde`. Se
  // traen todos los anteriores al corte y después se mira tramo por tramo.
  if (fecha_hasta) where.fecha = { [Op.lte]: fecha_hasta };
  // Un bien de uso de la oficina no es costo de estructura del mes: no se
  // reparte entre obras.
  where.categoria = { [Op.notIn]: CATEGORIAS_SIN_PRORRATEO };
  // Tampoco los de un rubro que no es gasto (movimiento de fondos o inversión):
  // plata que se mueve no es costo de ninguna obra.
  const noSonGasto = (await RubroFlujo.findAll({ where: { naturaleza: { [Op.ne]: "gasto" } }, attributes: ["id"] })).map((r) => r.id);
  if (noSonGasto.length) {
    where[Op.or] = [{ rubro_flujo_id: null }, { rubro_flujo_id: { [Op.notIn]: noSonGasto } }];
  }
  // Ni las retenciones, percepciones y anticipos: son saldo a favor contra el impuesto.
  where.a_cuenta_impuesto = null;
  const gastos = await GastoAdministrativo.findAll({ where, order: [["fecha", "ASC"]] });
  const idsGasto = gastos.map((g) => g.id);
  // Lo que cada gasto repartido asigna directo a obras.
  const repartos = await repartosPorGastoAdmin(idsGasto);
  const contadoPorGasto = await partesContadoPorComprobante("gasto_admin_id", idsGasto);
  const posteriores = await pagosPosterioresPorGasto(idsGasto, undefined, "gasto_admin_id");
  // Los cheques de todos, en una consulta.
  const chequesPorGasto = new Map();
  if (idsGasto.length) {
    for (const ch of await Cheque.findAll({ where: { gasto_admin_id: { [Op.in]: idsGasto } } })) {
      const lista = chequesPorGasto.get(ch.gasto_admin_id) || [];
      lista.push(ch);
      chequesPorGasto.set(ch.gasto_admin_id, lista);
    }
  }
  // Lo que el criterio de costo necesita de cada gasto. La depreciación ya
  // viene como un gasto sintético, sin cheques ni pagos.
  const paraTramos = (g) => (g.sintetico ? g : {
    id: g.id, fecha: g.fecha, monto: g.monto, forma_pago: g.forma_pago,
    monto_contado: g.monto_contado, medio_contado: g.medio_contado,
    cheques: chequesPorGasto.get(g.id) || [],
  });

  // paranoid:false → una obra dada de baja sigue contando en los meses en los
  // que participó. Borrarla no puede cambiar el pasado.
  const obras = await Obra.findAll({ paranoid: false });

  // La depreciación de los bienes de uso de la oficina sí es costo de
  // estructura: entra como un gasto más por mes.
  let desdeDep = fecha_desde;
  let hastaDep = fecha_hasta;
  if (periodo && /^\d{4}-\d{2}$/.test(String(periodo))) {
    desdeDep = `${periodo}-01`;
    hastaDep = finDeMes(String(periodo));
  }
  const depreciaciones = await depreciacionOficinaComoGastos({ fecha_desde: desdeDep, fecha_hasta: hastaDep });

  // Cada gasto pesa CUANDO SE PAGA, con el mismo criterio que los de obra
  // (utils/costoMensual.js): sin cheques en su fecha, con cheques en el
  // vencimiento de cada uno, lo pagado en el momento en la fecha de cada parte
  // y lo que había quedado debiendo, cuando se saldó. Antes el gasto entero
  // caía en el mes en que se cargaba, y un alquiler pagado con tres cheques le
  // metía a un solo mes plata que en realidad salía en tres.
  const enRango = (f) =>
    (!fecha_desde || String(f) >= String(fecha_desde)) && (!fecha_hasta || String(f) <= String(fecha_hasta));
  const items = [];
  for (const g of [...gastos, ...depreciaciones]) {
    for (const tramo of tramosDeCosto(paraTramos(g), contadoPorGasto, posteriores)) {
      if (!enRango(tramo.fecha)) continue;
      items.push({
        gasto: g,
        fecha: tramo.fecha,
        monto: tramo.importe,
        asignaciones: asignacionesDe(g, obras, tramo.importe, g.sintetico ? null : repartos.get(g.id)),
      });
    }
  }
  // La parte de la OFICINA de los gastos de obra (una factura de la compra que
  // era para la oficina): es estructura como cualquier gasto de casa central,
  // y se reparte entre las obras con el criterio de la fecha del gasto.
  const filasOficina = await GastoObra.findAll({ where: { oficina: true, gasto_id: { [Op.ne]: null } }, attributes: ["gasto_id"] });
  const idsObraOficina = [...new Set(filasOficina.map((f) => f.gasto_id))];
  if (idsObraOficina.length) {
    const deObra = await Gasto.findAll({
      where: { id: { [Op.in]: idsObraOficina }, ...(fecha_hasta ? { fecha: { [Op.lte]: fecha_hasta } } : {}) },
      include: [{ model: Cheque, as: "cheques" }, { model: Obra, as: "obra", attributes: ["nombre"] }],
    });
    const repObra = await repartosPorGasto(deObra.map((g) => g.id));
    const contadoObra = await partesContadoPorComprobante("gasto_id", deObra.map((g) => g.id));
    const posterioresObra = await pagosPosterioresPorGasto(deObra.map((g) => g.id));
    for (const g of deObra) {
      if (g.tipo === "inversiones" || g.a_cuenta_impuesto) continue;
      const porcion = porcionesDe(g, repObra.get(g.id)).filter((p) => p.oficina).reduce((s, p) => s + p.porcion, 0);
      if (!(porcion > 0)) continue;
      const comoOficina = {
        id: `obra-${g.id}`, gasto_id: g.id, fecha: g.fecha, sintetico: true, prorrateo_snapshot: null,
        descripcion: `${g.descripcion || "Gasto"} — parte de la oficina (cargado en ${g.obra?.nombre || "una obra"})`,
        categoria: "oficina_de_obra", proveedor: g.proveedor || null,
      };
      for (const tramo of tramosDeCosto(g, contadoObra, posterioresObra)) {
        if (!enRango(tramo.fecha)) continue;
        const monto = tramo.importe * porcion;
        items.push({ gasto: { ...comoOficina, monto }, fecha: tramo.fecha, monto, asignaciones: asignacionesDe(comoOficina, obras, monto) });
      }
    }
  }
  items.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));

  // Obras vigentes que no participan de ningún reparto por no tener fecha de
  // activación cargada: absorberían $0 para siempre y en silencio.
  const obrasSinActivacion = obras
    .filter((o) => !o.deletedAt && o.activa !== false && !o.fecha_activacion)
    .map((o) => ({ id: o.id, nombre: o.nombre }));

  return { obras, items, obrasSinActivacion };
}

// GET /api/gastos-admin
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { fecha_desde, fecha_hasta, periodo, categoria, proveedor, nro_comprobante } = req.query;
    const where = {};
    // Por su número, el que muestran los listados (28/12/2026).
    if (req.query.id !== undefined) where.id = Number(req.query.id) || 0;
    if (periodo) where.periodo = periodo;
    if (categoria) where.categoria = categoria;
    // Por rubro: también el gasto que tiene una factura de la oficina con ese rubro.
    for (const campo of ["rubro_flujo_id", "concepto_id"]) {
      if (!req.query[campo]) continue;
      const id = Number(req.query[campo]);
      const conFactura = (await FacturaGasto.findAll({ where: { [campo]: id, gasto_admin_id: { [Op.ne]: null } }, attributes: ["gasto_admin_id"] }))
        .map((f) => f.gasto_admin_id);
      where[Op.and] = [...(where[Op.and] || []), { [Op.or]: [{ [campo]: id }, ...(conFactura.length ? [{ id: { [Op.in]: conFactura } }] : [])] }];
    }
    // Mismo criterio que en los gastos de obra: se busca por proveedor y por
    // número de factura, no solo por fecha.
    if (proveedor) where.proveedor = { [Op.like]: `%${String(proveedor).trim()}%` };
    if (nro_comprobante) where.nro_comprobante = { [Op.like]: `%${String(nro_comprobante).trim()}%` };
    // Según caja: los que tuvieron pagos en el rango, como el flujo de caja
    // (utils/pagosEnRango.js); si no, por la fecha del gasto.
    const segunCaja = req.query.segun === "caja" && (fecha_desde || fecha_hasta);
    const pagosEnRango = segunCaja ? await pagosEnRangoPorGasto("gasto_admin_id", { desde: fecha_desde, hasta: fecha_hasta }) : null;
    if (segunCaja) where.id = { [Op.in]: [...pagosEnRango.keys()] };
    else if (fecha_desde || fecha_hasta) {
      where.fecha = {};
      if (fecha_desde) where.fecha[Op.gte] = fecha_desde;
      if (fecha_hasta) where.fecha[Op.lte] = fecha_hasta;
    }
    // Con sus cheques: la pantalla de edición los necesita para poder mostrarlos.
    const gastos = await GastoAdministrativo.findAll({
      where,
      include: [{ model: Cheque, as: "cheques" }, includeFacturas, includeComprobantes, ...includeClasificacion,
        { model: GastoObra, as: "reparto", required: false }],
      order: [["fecha", "DESC"]],
    });
    // Qué socio pagó cada uno (para editar el formulario).
    const movs = gastos.length
      ? await MovimientoSocio.findAll({ where: { gasto_admin_id: { [Op.in]: gastos.map((g) => g.id) }, tipo: "gasto_pagado" }, attributes: ["gasto_admin_id", "socio_id", "rendicion_id"] })
      : [];
    const socioDe = new Map(movs.map((m) => [m.gasto_admin_id, m.socio_id]));
    // Y en qué rendición de caja vino: la edición la muestra (y la traba si ya se pagó).
    const idsRend = [...new Set(movs.map((m) => m.rendicion_id).filter(Boolean))];
    const rendiciones = new Map((idsRend.length ? await RendicionCaja.findAll({ where: { id: { [Op.in]: idsRend } } }) : []).map((r) => [r.id, r]));
    const resumenes = await resumirRendiciones(idsRend);
    const rendicionDe = new Map(movs.filter((m) => m.rendicion_id && rendiciones.has(m.rendicion_id)).map((m) => {
      const r = rendiciones.get(m.rendicion_id);
      const s = resumenes.get(r.id);
      return [m.gasto_admin_id, { id: r.id, numero: r.numero, estado: s.estado, estado_texto: s.estado_texto }];
    }));
    // Cuánto de cada uno está pagado: la lista lo necesita para mostrar el
    // estado y para poder registrar el pago desde ahí, igual que en gastos de obra.
    const porId = await saldosDe("gasto_admin_id", gastos.map((g) => g.id));
    // Las partes pagadas en el momento (pago mixto), para la edición.
    const contado = await partesContadoPorComprobante("gasto_admin_id", gastos.map((g) => g.id));
    // Y lo pagado aparte (Registrar pago, la carga de una planilla): al editar,
    // «Ya está pagado» no lo vuelve a proponer.
    const aparte = await pagosAparteDe("gasto_admin_id", gastos.map((g) => g.id));
    // La empresa que pagó por nosotros (utils/pagosDeOtraEmpresa.js): la deuda
    // atada al pago que dejó el formulario.
    const deudas = await ObligacionRelacionada.findAll({
      where: { gasto_admin_id: { [Op.in]: gastos.map((g) => g.id) }, pago_id: { [Op.ne]: null }, cheque_id: null, sentido: "debemos" },
      attributes: ["gasto_admin_id", "pago_id", "cuenta_id"],
    });
    const marcados = new Set((await Pago.findAll({
      where: { id: { [Op.in]: deudas.map((d) => d.pago_id) }, referencia: MARCA_OTRA_EMPRESA, estado: { [Op.ne]: "anulado" } }, attributes: ["id"],
    })).map((x) => x.id));
    const cuentaDe = new Map(deudas.filter((d) => marcados.has(d.pago_id)).map((d) => [d.gasto_admin_id, d.cuenta_id]));
    const cajaDe = await cajasQuePagaron("gasto_admin_id", gastos.map((g) => g.id));
    // Las facturas con rubro propio: qué parte del gasto es de cada rubro.
    const partes = await partesPorRubro(gastos, true);
    res.json(gastos.map((g) => ({
      ...g.toJSON(),
      ...(partes.has(g.id) ? { partes_rubro: partes.get(g.id) } : {}),
      pagado_por_socio_id: socioDe.get(g.id) || null,
      pagado_por_cuenta_id: cuentaDe.get(g.id) || null,
      pagado_por_caja_id: cajaDe.get(g.id) || null,
      rendicion: rendicionDe.get(g.id) || null,
      pago: calcularSaldo(g.monto, porId.get(g.id) || []),
      pagos_contado: contado.get(g.id) || [],
      pagos_aparte: aparte.get(g.id) || [],
      ...(pagosEnRango ? { pagos_en_rango: pagosEnRango.get(g.id) || [] } : {}),
    })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener gastos administrativos" });
  }
});

// GET /api/gastos-admin/prorrateo  → resumen: cuánto absorbe cada obra
router.get("/prorrateo", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { items, obrasSinActivacion } = await prorratearPeriodo(req.query);
    const totalAdmin = items.reduce((s, it) => s + Number(it.monto), 0);

    // Solo las obras que participaron de al menos un gasto del período.
    const porObra = {};
    let totalProrrateado = 0;
    let noProrrateado = 0;
    const gastosSinRepartir = [];

    for (const it of items) {
      if (it.asignaciones.length === 0) {
        // Ninguna obra calificaba en esa fecha: el gasto no se reparte a nadie.
        noProrrateado += Number(it.monto);
        gastosSinRepartir.push({
          id: it.gasto.id,
          fecha: it.fecha,
          descripcion: it.gasto.descripcion,
          monto: Number(it.monto),
        });
        continue;
      }
      for (const a of it.asignaciones) {
        if (!porObra[a.obra_id]) {
          porObra[a.obra_id] = {
            obra_id: a.obra_id,
            obra_nombre: a.obra_nombre,
            monto_obra: 0,
            monto_absorbido: 0,
          };
        }
        porObra[a.obra_id].monto_absorbido += a.monto;
        totalProrrateado += a.monto;
      }
    }

    // Monto de contrato de cada obra participante (informativo, para la tabla).
    const obrasParticipantes = await Obra.findAll({
      where: { id: { [Op.in]: Object.keys(porObra).map(Number) } },
      paranoid: false,
    });
    for (const o of obrasParticipantes) {
      if (porObra[o.id]) porObra[o.id].monto_obra = Number(o.monto_total);
    }

    const prorrateo = Object.values(porObra)
      .map((p) => ({
        ...p,
        monto_absorbido: Number(p.monto_absorbido.toFixed(2)),
        // Qué parte del total de gastos administrativos del período absorbe.
        porcentaje: totalProrrateado > 0 ? Number(((p.monto_absorbido / totalProrrateado) * 100).toFixed(2)) : 0,
      }))
      .sort((a, b) => b.monto_absorbido - a.monto_absorbido);

    const advertencias = [];
    if (noProrrateado > 0) {
      advertencias.push(
        `$${noProrrateado.toFixed(2)} en ${gastosSinRepartir.length} gasto(s) no se repartieron a ninguna obra: ` +
        `en esa fecha no había obras con fecha de activación vigente.`
      );
    }
    if (obrasSinActivacion.length > 0) {
      advertencias.push(
        `Estas obras están en gestión (sin fecha de activación), así que no absorben gastos administrativos: ` +
        obrasSinActivacion.map((o) => o.nombre).join(", ") + "."
      );
    }

    res.json({
      totalAdmin: Number(totalAdmin.toFixed(2)),
      totalObras: Number(prorrateo.reduce((s, p) => s + p.monto_obra, 0).toFixed(2)),
      totalProrrateado: Number(totalProrrateado.toFixed(2)),
      no_prorrateado: Number(noProrrateado.toFixed(2)),
      gastos_sin_repartir: gastosSinRepartir,
      obras_sin_activacion: obrasSinActivacion,
      advertencias,
      prorrateo,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al calcular prorrateo" });
  }
});

// GET /api/gastos-admin/prorrateo/obra/:obraId  → gastos admin prorrateados de UNA obra
router.get("/prorrateo/obra/:obraId", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const obraId = Number(req.params.obraId);
    const { items } = await prorratearPeriodo(req.query);
    const gastos = [];
    let total = 0;
    for (const it of items) {
      const a = it.asignaciones.find((x) => x.obra_id === obraId);
      if (!a) continue;
      gastos.push({
        // `fecha` es la del tramo: cuándo sale esa plata, que es cuando el
        // gasto pesa en la obra. La del comprobante va aparte.
        id: it.gasto.id, fecha: it.fecha, fecha_gasto: it.gasto.fecha,
        descripcion: it.gasto.descripcion,
        categoria: it.gasto.categoria, monto_admin: Number(it.monto),
        porcentaje: (a.pct * 100).toFixed(2), monto_prorrateado: Number(a.monto.toFixed(2)),
      });
      total += a.monto;
    }
    res.json({ obra_id: obraId, total_prorrateado: Number(total.toFixed(2)), gastos });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al calcular prorrateo de la obra" });
  }
});

// POST /api/gastos-admin/recalcular-prorrateo?periodo=&fecha_desde=&fecha_hasta=
// Vuelve a sacar la foto del reparto. Sirve cuando se corrigen fechas de
// activación de obras cargadas tarde y hay que rehacer el reparto de un período.
router.post("/recalcular-prorrateo", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const { periodo, fecha_desde, fecha_hasta } = req.query;
    const where = {};
    if (periodo) where.periodo = periodo;
    if (fecha_desde || fecha_hasta) {
      where.fecha = {};
      if (fecha_desde) where.fecha[Op.gte] = fecha_desde;
      if (fecha_hasta) where.fecha[Op.lte] = fecha_hasta;
    }

    const obras = await Obra.findAll({ paranoid: false });
    const gastos = await GastoAdministrativo.findAll({ where });

    let actualizados = 0;
    let sinObras = 0;
    await sequelize.transaction(async (t) => {
      for (const g of gastos) {
        const reparto = calcularReparto(obras, g.fecha);
        if (reparto.length === 0) sinObras++;
        await g.update({ prorrateo_snapshot: reparto.length ? reparto : null }, { transaction: t });
        actualizados++;
      }
    });

    res.json({
      message: `Prorrateo recalculado en ${actualizados} gasto(s) administrativo(s).`,
      actualizados,
      sin_obras_para_repartir: sinObras,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al recalcular el prorrateo" });
  }
});

// POST /api/gastos-admin  (con comprobantes: factura de luz, alquiler, impuestos...)
router.post("/", authMiddleware, hasRole(["admin", "operator"]), upload.array("comprobantes", MAX_ARCHIVOS), async (req, res) => {
  let subidas = [];
  try {
    const { fecha, descripcion, monto, forma_pago, cheques,
            proveedor, nro_comprobante, tipo_comprobante, alicuota_iva, no_gravado } = req.body;
    let { categoria, periodo } = req.body;
    const chequesData = parsearCheques(cheques);
      // Los cheques ya emitidos que se vinculan: con los datos del papel.
      await completarChequesVinculados(chequesData);
    const permitirDuplicados = req.body.permitir_duplicado === true || String(req.body.permitir_duplicado) === "true";

    // Los comprobantes con que el proveedor facturó este gasto. Igual que en la
    // obra: si vienen, el gasto vale la suma (facturas + notas de débito −
    // notas de crédito) y el IVA sale de cada uno.
    const enviadas = parsearFacturas(req.body.facturas);
    const facturasData = enviadas && enviadas.length ? enviadas : null;
    const problemaPoliza = problemaDePolizas(facturasData);
    if (problemaPoliza) return res.status(400).json({ message: problemaPoliza });
    if (facturasData && !facturasValidas(facturasData)) {
      return res.status(400).json({
        message: `Cada factura necesita un importe mayor a 0, y el tipo y la alícuota válidos (hasta ${MAX_FACTURAS}).`,
      });
    }
    const filasFactura = facturasData ? desglosarFacturas(facturasData, fecha) : null;
    const resumenFacturas = filasFactura ? resumenDeFacturas(filasFactura) : null;
    // Una parte a estructura y el resto directo a obras (utils/repartoGasto.js).
    const repartoMultiple = String(req.body.reparto_multiple) === "true";
    const problemaReparto = validarRepartoAdmin(facturasData, repartoMultiple);
    if (problemaReparto) return res.status(400).json({ message: problemaReparto });
    // Con facturas, el monto lo dicen ellas; si no, el que escribió la contadora.
    const montoFinal = resumenFacturas ? resumenFacturas.monto_total : monto;

    // Con rubro, la categoría de siempre sale de él (la usan el prorrateo, el
    // flujo de caja y los asientos) y el período lo valida el concepto.
    let clasif = null;
    let periodoSueldo = null;
    try {
      clasif = await resolverClasificacion(req.body, { categorias: CATEGORIAS_ADMIN_CATALOGO });
      // Sueldos y jornales de casa central: el período (mensual o quincenal) es obligatorio.
      if (clasif && esDePersonal({ clasif })) periodoSueldo = periodoDeSueldo(req.body);
    } catch (e) {
      if (responderSiClasificacion(res, e)) return;
      throw e;
    }
    if (clasif) {
      categoria = categoriaAdminDe(clasif);
      periodo = periodoSueldo ? periodoSueldo.periodo : clasif.datos.periodo;
    }
    // El rubro propio de cada factura de la oficina (si no es el del gasto).
    try {
      await clasificarFacturas(facturasData, { vaALaOficina: (f) => !repartoMultiple || facturaVaALaOficinaAdmin(f) });
    } catch (e) {
      if (responderSiClasificacion(res, e)) return;
      throw e;
    }

    if (!validar(res, [
      [esFecha(fecha), "Fecha inválida"],
      [!esFecha(fecha) || esFechaNoFutura(fecha), FECHA_FUTURA],
      [!!descripcion && String(descripcion).trim().length > 0, "Falta la descripción"],
      [enLista(categoria, CATEGORIAS_ADMIN), "Categoría inválida"],
      [!!resumenFacturas || esMonto(monto), "El monto debe ser un número mayor a 0"],
      [enLista(forma_pago, FORMAS_PAGO), "Forma de pago inválida"],
      [!pagaConCheques(forma_pago) || chequesValidos(chequesData), "Cada cheque necesita número, importe (mayor a 0) y vencimiento válido"],
      [chequesDeTercerosValidos(chequesData), "Cada cheque de tercero necesita la empresa a la que se le debe (Cuentas con otras empresas)."],
      [!req.body.pagado_por_socio_id || !pagaConCheques(forma_pago), "Si lo pagó un socio, la forma de pago es efectivo o transferencia."],
      [!req.body.pagado_por_cuenta_id || !pagaConCheques(forma_pago), OTRA_EMPRESA_CON_CHEQUES],
      [!req.body.pagado_por_cuenta_id || !req.body.pagado_por_socio_id, OTRA_EMPRESA_Y_SOCIO],
      [!req.body.pagado_por_caja_id || !pagaConCheques(forma_pago), CAJA_CON_CHEQUES],
      [!req.body.pagado_por_caja_id || (!req.body.pagado_por_socio_id && !req.body.pagado_por_cuenta_id), CAJA_Y_OTRO],
      [tipoValido(tipo_comprobante), TIPO_INVALIDO],
      [cuitValido(req.body.cuit), "El CUIT tiene que tener 11 dígitos"],
      [alicuotaValida(alicuota_iva), ALICUOTA_INVALIDA],
      [noGravadoValido(no_gravado, monto), NO_GRAVADO_INVALIDO],
    ])) return;

    // La moneda (utils/moneda.js): en dólares los importes llegan en pesos
    // al cambio del gasto, y cada cheque cancela a su cambio.
    let moneda;
    try { moneda = leerMoneda(req.body, null); } catch (e) { if (responderSiMoneda(res, e)) return; throw e; }
    if (esDolar(moneda.moneda)) {
      for (const ch of chequesData) ch.importe_cancela = valorQueCancela(ch.importe, ch.tipo_cambio || moneda.tipo_cambio, moneda.tipo_cambio);
    }

    // Pago mixto: lo que se pagó en el momento (puede ser con varios medios).
    const contado = leerContado(req.body);
    if (req.body.pagado_por_cuenta_id && contado.monto > 0) return res.status(400).json({ message: OTRA_EMPRESA_Y_CONTADO });
    if (req.body.pagado_por_caja_id && contado.monto > 0) return res.status(400).json({ message: CAJA_Y_CONTADO });
    if (!validar(res, [[contado.valido, CONTADO_INVALIDO]])) return;
    // Los cheques y lo pagado en el momento pueden quedar cortos (el resto se
    // le debe al proveedor). Pasarse, solo si la contadora confirma que la
    // diferencia queda a favor de la empresa con el proveedor: el gasto vale
    // lo pagado y guarda esa diferencia (utils/saldoAFavor.js).
    const aceptaSaldoAFavor = String(req.body.saldo_a_favor) === "true";
    const pagadoEnLaCarga = Math.round((sumarLoQueCancelan(chequesData) + contado.monto) * 100) / 100;
    const excesoAdmin = excesoSobre(montoFinal, pagadoEnLaCarga);
    if (excesoAdmin && !aceptaSaldoAFavor) {
      return res.status(400).json({ message: mensajePagoDeMas(montoFinal, pagadoEnLaCarga, "el gasto"), codigo: "PAGA_DE_MAS" });
    }

    // Foto del reparto en la fecha del gasto (queda congelada).
    const obras = await Obra.findAll({ paranoid: false });
    const reparto = calcularReparto(obras, fecha);

    // Los comprobantes van a Cloudinary antes de abrir la transacción.
    subidas = await subirArchivos(req.files, req.body.comprobantes_tipos);

    // Todo-o-nada: gasto administrativo + cheques + comprobantes, en una transacción.
    const gasto = await sequelize.transaction(async (t) => {
      // Adentro de la transaccion: que nadie cierre el periodo ni cargue la
      // misma factura entre la verificacion y el insert.
      await verificarPeriodo(fecha, t);
      if (filasFactura) {
        for (const f of filasFactura) {
          if (f.nro_comprobante) {
            await verificarDuplicado(
              { proveedor, nro_comprobante: f.nro_comprobante, clase: f.clase, permitirDuplicados, esAdmin: true },
              t
            );
          }
        }
      } else {
        await verificarDuplicado(
          { proveedor, nro_comprobante, permitirDuplicados, esAdmin: true },
          t
        );
      }

      const g = await GastoAdministrativo.create(
        {
          fecha, descripcion, categoria, forma_pago, periodo: periodo || null,
          monto: montoFinal,
          moneda: moneda.moneda, tipo_cambio: moneda.tipo_cambio,
          reparto_multiple: repartoMultiple,
          // Registrado desde Seguros: se reparte entre las obras después.
          reparto_pendiente: String(req.body.reparto_pendiente) === "true" && !repartoMultiple,
          periodo_tipo: periodoSueldo?.periodo_tipo || null, quincena: periodoSueldo?.quincena || null,
          monto_contado: contado.monto || null, medio_contado: contado.monto ? contado.medio : null,
          ...(clasif ? {
            rubro_flujo_id: clasif.datos.rubro_flujo_id, concepto_id: clasif.datos.concepto_id,
            bien_uso_id: clasif.datos.bien_uso_id, a_cuenta_impuesto: clasif.datos.a_cuenta_impuesto,
          } : {}),
          proveedor: proveedor || null,
          cuit: req.body.cuit ? String(req.body.cuit).trim() : null,
          nro_comprobante: resumenFacturas ? resumenFacturas.nro_comprobante : (nro_comprobante || null),
          prorrateo_snapshot: reparto.length ? reparto : null,
          // Con facturas el IVA es el de ellas (cada una puede ser A, B o C);
          // sin facturas, el que se desglosa del monto.
          ...(resumenFacturas
            ? { tipo_comprobante: resumenFacturas.tipo_comprobante, alicuota_iva: resumenFacturas.alicuota_iva,
                neto_gravado: resumenFacturas.neto_gravado, iva: resumenFacturas.iva,
                no_gravado: resumenFacturas.no_gravado, iva_origen: resumenFacturas.iva_origen }
            : (tipo_comprobante !== undefined ? camposIva(monto, tipo_comprobante, alicuota_iva, no_gravado) : {})),
        },
        { transaction: t }
      );

      if (filasFactura) {
        await sincronizarFacturas({ filas: filasFactura, duenio: { gasto_admin_id: g.id }, transaction: t });
      }
      const filasAdmin = await sincronizarRepartoAdmin({ gastoAdminId: g.id, facturas: facturasData, repartoMultiple, transaction: t });
      // El material que se llevó un socio: un retiro suyo, no estructura.
      await sincronizarRetirosDelReparto({
        gastoAdminId: g.id, filas: filasAdmin, fecha: g.fecha, descripcion: g.descripcion, proveedor: g.proveedor,
        usuarioId: req.user?.id ?? null, transaction: t,
      });

      if (pagaConCheques(forma_pago) && chequesData.length > 0) {
        await sincronizarCheques({
          lista: chequesData,
          duenio: { gasto_admin_id: g.id },
          conceptoPorDefecto: conceptoDeGastoAdmin(g),
          transaction: t,
          permitirDuplicados,
          fisicos: forma_pago === "cheque",
        });
        if (esDolar(moneda.moneda)) await verificarSinChequesCompartidos({ gasto_admin_id: g.id }, t);
        await valuarChequesDelGasto({ gasto_admin_id: g.id }, g, t);
      }

      await guardarComprobantes({
        subidas,
        duenio: { gasto_admin_id: g.id },
        usuarioId: req.user?.id,
        transaction: t,
      });

      await sincronizarDeudasDeCheques({
        duenio: { gasto_admin_id: g.id }, fecha, descripcion, usuarioId: req.user?.id ?? null, transaction: t,
      });
      if (req.body.pagado_por_socio_id) {
        await sincronizarPagoDeSocio({
          duenio: { gasto_admin_id: g.id }, socioId: req.body.pagado_por_socio_id, rendicionId: req.body.rendicion_id, monto,
          fecha, forma: forma_pago, descripcion, usuarioId: req.user?.id ?? null, transaction: t,
        });
      } else if (req.body.pagado_por_cuenta_id) {
        // Lo pagó otra empresa por nosotros: queda pagado y le debemos (también un sueldo).
        await sincronizarPagoDeOtraEmpresa({
          duenio: { gasto_admin_id: g.id }, cuentaId: req.body.pagado_por_cuenta_id, monto,
          fecha, forma: forma_pago, descripcion, usuarioId: req.user?.id ?? null, transaction: t,
        });
      } else if (req.body.pagado_por_caja_id) {
        // Se pagó con la plata que tenía un socio en su caja: es gasto hoy, y la caja baja.
        await sincronizarPagoDesdeCaja({
          duenio: { gasto_admin_id: g.id }, cajaId: req.body.pagado_por_caja_id, monto: g.monto,
          fecha, usuarioId: req.user?.id ?? null, transaction: t,
        });
      } else if (contado.partes.length) {
        // Pago mixto: lo que ya salió en el momento (puede ser más de una
        // transferencia, o transferencia y efectivo). Si el gasto lleva
        // cheques, el resto se paga a su vencimiento.
        await sincronizarPagosContado({
          duenio: { gasto_admin_id: g.id }, partes: contado.partes, fecha,
          usuarioId: req.user?.id ?? null, transaction: t,
        });
        await refrescarContado(g, t);
      } else if (categoria === "sueldo" && !pagaConCheques(forma_pago)) {
        // Sueldos administrativos: se pagan en el mismo acto en que se registran.
        await pagarAlRegistrar({
          duenio: { gasto_admin_id: g.id }, monto: g.monto, fecha, forma: forma_pago,
          usuarioId: req.user?.id ?? null, transaction: t,
        });
      }
      // Entre todos los medios, no más que lo que vale el gasto.
      // Lo que vale: el comprobante más lo pagado de más, si quedó a favor con
      // el proveedor (utils/saldoAFavor.js).
      await fijarSaldoAFavor({ gasto: g, campoMonto: "monto", duenio: { gasto_admin_id: g.id },
        base: Number(montoFinal), acepta: aceptaSaldoAFavor, transaction: t });
      if (Number(g.saldo_a_favor) > 0 && !claveProveedor(g)) {
        throw new SaldoAFavorError("Para que la diferencia quede a favor con el proveedor, hace falta el proveedor (o su CUIT).", 400);
      }
      await verificarQueNoExcede({ gasto_admin_id: g.id }, { monto: g.monto, transaction: t });
      await fijarMontoEnMoneda(g, t);

      return g;
    });
    // Ya guardado: si algo falla de acá en adelante, los archivos son del gasto y no se borran.
    subidas = [];

    const completo = await GastoAdministrativo.findByPk(gasto.id, {
      include: [{ model: Cheque, as: "cheques" }, includeFacturas, includeComprobantes, ...includeClasificacion,
        { model: GastoObra, as: "reparto", required: false }],
    });

    // Con el gasto ya guardado: si trae proveedor y CUIT válido que no estaba
    // en el listado, se suma. Así el listado se arma con el uso.
    await anotarProveedor({ nombre: completo.proveedor, cuit: completo.cuit, esPersonal: completo.categoria === "sueldo" });
    res.status(201).json({
      ...completo.toJSON(),
      pagado_por_socio_id: await socioQuePagoElGasto({ gasto_admin_id: gasto.id }),
      pagado_por_cuenta_id: await cuentaQuePagoElGasto({ gasto_admin_id: gasto.id }),
      pagado_por_caja_id: await cajaQuePagoElGasto({ gasto_admin_id: gasto.id }),
      rendicion: await rendicionDelGasto({ gasto_admin_id: gasto.id }),
      // Aviso útil: se cargó pero no lo absorbe ninguna obra.
      advertencia: reparto.length === 0
        ? "El gasto se guardó, pero en esa fecha no había obras con fecha de activación vigente, así que no se reparte a ninguna obra."
        : undefined,
    });
  } catch (err) {
    await descartarSubidas(subidas);
    if (err instanceof SocioError || err instanceof RendicionError || err instanceof DeudaChequeError || err instanceof OtraEmpresaError || err instanceof CajaError) return res.status(400).json({ message: err.message });
    if (responderSiMoneda(res, err)) return;
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiSaldoAFavor(res, err)) return;
    if (responderSiGastoDuplicado(res, err)) return;
    if (responderSiDuplicado(res, err)) return;
    if (responderSiReemplazo(res, err)) return;
    if (responderSiExceso(res, err)) return;
    if (responderSiErrorComprobante(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al crear gasto administrativo" });
  }
});

// PUT /api/gastos-admin/:id
router.put("/:id", authMiddleware, hasRole(["admin", "operator"]), upload.array("comprobantes", MAX_ARCHIVOS), async (req, res) => {
  let subidas = [];
  try {
    const gasto = await GastoAdministrativo.findByPk(req.params.id);
    if (!gasto) return res.status(404).json({ message: "Gasto no encontrado" });

    const datos = soloCampos(req.body, CAMPOS_EDITABLES);
    const vieneCheques = req.body.cheques !== undefined;
    const chequesData = parsearCheques(req.body.cheques);
      // Los cheques ya emitidos que se vinculan: con los datos del papel.
      await completarChequesVinculados(chequesData);
    const permitirDuplicados = req.body.permitir_duplicado === true || String(req.body.permitir_duplicado) === "true";
    const formaFinal = datos.forma_pago ?? gasto.forma_pago;

    // Las facturas del gasto. Una lista vacía es "sacale las que tenía": ahí el
    // gasto vuelve a valer el monto que se le escriba.
    const vieneFacturas = req.body.facturas !== undefined;
    const enviadas = vieneFacturas ? (parsearFacturas(req.body.facturas) || []) : null;
    const facturasData = enviadas && enviadas.length ? enviadas : null;
    const problemaPoliza = problemaDePolizas(facturasData);
    if (problemaPoliza) return res.status(400).json({ message: problemaPoliza });
    if (facturasData && !facturasValidas(facturasData)) {
      return res.status(400).json({
        message: `Cada factura necesita un importe mayor a 0, y el tipo y la alícuota válidos (hasta ${MAX_FACTURAS}).`,
      });
    }
    const fechaFinal = datos.fecha ?? gasto.fecha;
    const filasFactura = facturasData ? desglosarFacturas(facturasData, fechaFinal) : null;
    const resumenFacturas = filasFactura ? resumenDeFacturas(filasFactura) : null;
    // El reparto: el que venga, o el que tenía (una edición que no habla del
    // tema lo deja como estaba).
    const repartoMultiple = req.body.reparto_multiple === undefined
      ? !!gasto.reparto_multiple : String(req.body.reparto_multiple) === "true";
    if (req.body.reparto_multiple !== undefined || vieneFacturas) {
      const problemaReparto = validarRepartoAdmin(facturasData, repartoMultiple);
      if (problemaReparto) return res.status(400).json({ message: problemaReparto });
    }
    datos.reparto_multiple = repartoMultiple;
    // Un pago que estaba para repartir (Seguros y pólizas) y ahora tiene sus
    // facturas, cada una con su destino: ya está repartido, por factura.
    if (repartoMultiple && facturasData && gasto.reparto_pendiente) datos.reparto_pendiente = false;
    // El reparto por factura reemplaza al de Seguros: ya no es por personas.
    if (repartoMultiple && facturasData && gasto.personas_oficina != null) datos.personas_oficina = null;
    // El rubro propio de cada factura de la oficina.
    try {
      await clasificarFacturas(facturasData, { vaALaOficina: (f) => !repartoMultiple || facturaVaALaOficinaAdmin(f) });
    } catch (e) {
      if (responderSiClasificacion(res, e)) return;
      throw e;
    }
    // Las facturas mandan: el gasto vale lo que suman y sus números quedan juntos.
    if (resumenFacturas) {
      datos.monto = resumenFacturas.monto_total;
      datos.nro_comprobante = resumenFacturas.nro_comprobante;
    }

    if (req.body.rubro_flujo_id !== undefined) {
      try {
        const clasif = await resolverClasificacion(req.body, {
          categorias: CATEGORIAS_ADMIN_CATALOGO,
          anterior: { rubro_flujo_id: gasto.rubro_flujo_id, concepto_id: gasto.concepto_id },
        });
        if (clasif) {
          datos.categoria = categoriaAdminDe(clasif);
          Object.assign(datos, {
            rubro_flujo_id: clasif.datos.rubro_flujo_id, concepto_id: clasif.datos.concepto_id,
            bien_uso_id: clasif.datos.bien_uso_id, periodo: clasif.datos.periodo,
            a_cuenta_impuesto: clasif.datos.a_cuenta_impuesto,
          });
          Object.assign(datos, esDePersonal({ clasif })
            ? periodoDeSueldo(req.body)
            : { periodo_tipo: null, quincena: null });
        } else {
          Object.assign(datos, { rubro_flujo_id: null, concepto_id: null, bien_uso_id: null, a_cuenta_impuesto: null });
        }
      } catch (e) {
        if (responderSiClasificacion(res, e)) return;
        throw e;
      }
    }

    if (!validar(res, [
      [datos.fecha === undefined || esFecha(datos.fecha), "Fecha inválida"],
      [datos.fecha === undefined || !esFecha(datos.fecha) || esFechaNoFutura(datos.fecha), FECHA_FUTURA],
      [datos.descripcion === undefined || String(datos.descripcion).trim().length > 0, "Falta la descripción"],
      [datos.categoria === undefined || enLista(datos.categoria, CATEGORIAS_ADMIN), "Categoría inválida"],
      [datos.monto === undefined || esMonto(datos.monto), "El monto debe ser un número mayor a 0"],
      [datos.forma_pago === undefined || enLista(datos.forma_pago, FORMAS_PAGO), "Forma de pago inválida"],
      [!pagaConCheques(formaFinal) || !vieneCheques || chequesValidos(chequesData), "Cada cheque necesita número, importe (mayor a 0) y vencimiento válido"],
      [!vieneCheques || chequesDeTercerosValidos(chequesData), "Cada cheque de tercero necesita la empresa a la que se le debe (Cuentas con otras empresas)."],
      [!req.body.pagado_por_socio_id || !pagaConCheques(formaFinal), "Si lo pagó un socio, la forma de pago es efectivo o transferencia."],
      [!req.body.pagado_por_cuenta_id || !pagaConCheques(formaFinal), OTRA_EMPRESA_CON_CHEQUES],
      [!req.body.pagado_por_cuenta_id || !req.body.pagado_por_socio_id, OTRA_EMPRESA_Y_SOCIO],
      [!req.body.pagado_por_caja_id || !pagaConCheques(formaFinal), CAJA_CON_CHEQUES],
      [!req.body.pagado_por_caja_id || (!req.body.pagado_por_socio_id && !req.body.pagado_por_cuenta_id), CAJA_Y_OTRO],
      [tipoValido(datos.tipo_comprobante), TIPO_INVALIDO],
      [cuitValido(datos.cuit), "El CUIT tiene que tener 11 dígitos"],
      [alicuotaValida(datos.alicuota_iva), ALICUOTA_INVALIDA],
      [noGravadoValido(datos.no_gravado, datos.monto !== undefined ? datos.monto : gasto.monto), NO_GRAVADO_INVALIDO],
    ])) return;

    // Lo pagado en el momento (pago mixto): lo que venga, o lo que ya tenía.
    // `toca` dice si hay que rehacer esos pagos: una edición que no habla del
    // tema los deja como están.
    // La moneda: la que venga, o la que tenía.
    let moneda = { moneda: gasto.moneda || "ARS", tipo_cambio: gasto.tipo_cambio };
    if (req.body.moneda !== undefined) {
      try { moneda = leerMoneda(req.body, null); } catch (e) { if (responderSiMoneda(res, e)) return; throw e; }
    }
    if (esDolar(moneda.moneda)) {
      for (const ch of chequesData) ch.importe_cancela = valorQueCancela(ch.importe, ch.tipo_cambio || moneda.tipo_cambio, moneda.tipo_cambio);
    }
    datos.moneda = moneda.moneda;
    datos.tipo_cambio = moneda.tipo_cambio;

    const delCuerpo = leerContado(req.body);
    const contado = delCuerpo.vino
      ? { ...delCuerpo, toca: true }
      : { partes: [], monto: Number(gasto.monto_contado || 0), medio: gasto.medio_contado, valido: true, toca: false };
    // Lo pagado en el momento antes de corregir: si la corrección agrega y el
    // gasto ya estaba pagado aparte, sería pagarlo dos veces (verificarQueNoSePagaDosVeces).
    const contadoAntes = resumirContado(await partesContadoDe({ gasto_admin_id: gasto.id })).monto;
    if (req.body.pagado_por_cuenta_id && contado.toca && contado.monto > 0) return res.status(400).json({ message: OTRA_EMPRESA_Y_CONTADO });
    if (req.body.pagado_por_caja_id && contado.toca && contado.monto > 0) return res.status(400).json({ message: CAJA_Y_CONTADO });
    // Lo que vale el comprobante (sin lo que quedó a favor con el proveedor),
    // y con quién estaba ese saldo, por si se cambia el proveedor.
    const baseAnterior = Math.round((Number(gasto.monto) - Number(gasto.saldo_a_favor || 0)) * 100) / 100;
    const proveedorAntes = { cuit: gasto.cuit, proveedor: gasto.proveedor };
    const aceptaSaldoAFavor = req.body.saldo_a_favor !== undefined
      ? String(req.body.saldo_a_favor) === "true"
      : Number(gasto.saldo_a_favor) > 0;
    let baseComprobante;
    {
      baseComprobante = datos.monto !== undefined ? Number(datos.monto) : baseAnterior;
      const chequesFinales = vieneCheques ? chequesData : await Cheque.findAll({ where: { gasto_admin_id: gasto.id } });
      if (!validar(res, [[contado.valido, CONTADO_INVALIDO]])) return;
      // Con facturas, los cheques tampoco pueden pasar lo que ellas dicen,
      // salvo que la diferencia quede a favor con el proveedor.
      const pagado = Math.round((sumarLoQueCancelan(chequesFinales) + contado.monto) * 100) / 100;
      const exceso = excesoSobre(baseComprobante, pagado);
      if (exceso && !aceptaSaldoAFavor) {
        return res.status(400).json({ message: mensajePagoDeMas(baseComprobante, pagado, "el gasto"), codigo: "PAGA_DE_MAS" });
      }
      datos.monto = baseComprobante;
    }
    if (contado.toca) {
      datos.monto_contado = contado.monto || null;
      datos.medio_contado = contado.monto ? contado.medio : null;
    }

    // El IVA se recalcula solo si cambió DE VERDAD el tipo, la alícuota o el
    // monto. La pantalla manda todos los campos siempre: mirar si "vinieron"
    // haría que un gasto confirmado contra ARCA pierda el IVA real de la
    // factura por corregirle la descripción.
    {
      const norm = (v) => (v === "" || v === undefined || v === null ? null : v);
      const normAl = (v) => (v === "" || v === undefined || v === null ? null : Number(v));
      const r2i = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

      const tipoAntes = norm(gasto.tipo_comprobante);
      const tipoNuevo = datos.tipo_comprobante !== undefined ? norm(datos.tipo_comprobante) : tipoAntes;
      const alAntes = normAl(gasto.alicuota_iva);
      const alNueva = datos.alicuota_iva !== undefined ? normAl(datos.alicuota_iva) : alAntes;
      // Sobre el comprobante: lo que quedó a favor con el proveedor no lleva IVA.
      const montoNuevo = baseComprobante;
      const ngAntes = r2i(gasto.no_gravado);
      const ngNuevo = datos.no_gravado !== undefined ? r2i(datos.no_gravado) : ngAntes;

      const cambio =
        tipoNuevo !== tipoAntes ||
        r2i(montoNuevo) !== r2i(baseAnterior) ||
        ngNuevo !== ngAntes ||
        (discriminaIva(tipoNuevo) && alNueva !== alAntes);

      delete datos.tipo_comprobante;
      delete datos.alicuota_iva;
      delete datos.no_gravado;
      if (resumenFacturas) {
        // Con facturas el IVA es el de cada una (pueden ser A y B en el mismo
        // gasto): no se desglosa del monto.
        Object.assign(datos, {
          tipo_comprobante: resumenFacturas.tipo_comprobante, alicuota_iva: resumenFacturas.alicuota_iva,
          neto_gravado: resumenFacturas.neto_gravado, iva: resumenFacturas.iva,
          no_gravado: resumenFacturas.no_gravado, iva_origen: resumenFacturas.iva_origen,
        });
      } else if (cambio) {
        Object.assign(datos, camposIva(montoNuevo, tipoNuevo, alNueva, ngNuevo));
      }
    }

    // Si cambia la fecha cambia qué obras participaban: hay que sacar foto nueva.
    if (datos.fecha !== undefined && String(datos.fecha) !== String(gasto.fecha)) {
      const obras = await Obra.findAll({ paranoid: false });
      const reparto = calcularReparto(obras, datos.fecha);
      datos.prorrateo_snapshot = reparto.length ? reparto : null;
    }

    subidas = await subirArchivos(req.files, req.body.comprobantes_tipos);
    const eliminarIds = parsearIds(req.body.comprobantes_eliminar);
    let aBorrarEnCloudinary = [];

    await sequelize.transaction(async (t) => {
      // Las DOS fechas: la vieja y la nueva. Mover un gasto hacia un mes
      // cerrado lo ensucia igual que editarlo adentro.
      await verificarPeriodo([gasto.fecha, datos.fecha], t);

      if (filasFactura) {
        for (const f of filasFactura) {
          if (f.nro_comprobante) {
            await verificarDuplicado(
              {
                proveedor: datos.proveedor ?? gasto.proveedor,
                nro_comprobante: f.nro_comprobante,
                clase: f.clase,
                excluirId: gasto.id,
                permitirDuplicados,
                esAdmin: true,
              },
              t
            );
          }
        }
      } else if (datos.proveedor !== undefined || datos.nro_comprobante !== undefined) {
        await verificarDuplicado(
          {
            proveedor: datos.proveedor ?? gasto.proveedor,
            nro_comprobante: datos.nro_comprobante ?? gasto.nro_comprobante,
            excluirId: gasto.id,
            permitirDuplicados,
            esAdmin: true,
          },
          t
        );
      }

      await gasto.update(datos, { transaction: t });

      if (vieneFacturas) {
        if (filasFactura) {
          await sincronizarFacturas({ filas: filasFactura, duenio: { gasto_admin_id: gasto.id }, transaction: t });
        } else {
          // Se quitaron todas: el gasto se queda sin comprobantes cargados y
          // vuelve a valer el monto que diga.
          await FacturaGasto.destroy({ where: { gasto_admin_id: gasto.id }, transaction: t });
        }
      }
      if (vieneFacturas || req.body.reparto_multiple !== undefined) {
        const filasAdmin = await sincronizarRepartoAdmin({ gastoAdminId: gasto.id, facturas: facturasData, repartoMultiple, transaction: t });
        await sincronizarRetirosDelReparto({
          gastoAdminId: gasto.id, filas: filasAdmin, fecha: gasto.fecha, descripcion: gasto.descripcion, proveedor: gasto.proveedor,
          usuarioId: req.user?.id ?? null, transaction: t,
        });
      }

      if (pagaConCheques(formaFinal)) {
        if (vieneCheques) {
          await sincronizarCheques({
            lista: chequesData,
            duenio: { gasto_admin_id: gasto.id },
            conceptoPorDefecto: conceptoDeGastoAdmin(gasto),
            transaction: t,
            permitirDuplicados,
            fisicos: formaFinal === "cheque",
          });
        }
      } else {
        // Dejó de pagarse con echeq: los cheques que tenía ya no corresponden.
        await sincronizarCheques({ lista: [], duenio: { gasto_admin_id: gasto.id }, transaction: t });
      }
      if (esDolar(moneda.moneda)) await verificarSinChequesCompartidos({ gasto_admin_id: gasto.id }, t);
      await valuarChequesDelGasto({ gasto_admin_id: gasto.id }, gasto, t);

      aBorrarEnCloudinary = await guardarComprobantes({
        subidas,
        eliminarIds,
        duenio: { gasto_admin_id: gasto.id },
        usuarioId: req.user?.id,
        transaction: t,
      });

      await sincronizarDeudasDeCheques({
        duenio: { gasto_admin_id: gasto.id }, fecha: gasto.fecha, descripcion: gasto.descripcion,
        usuarioId: req.user?.id ?? null, transaction: t,
      });
      if (req.body.pagado_por_socio_id !== undefined) {
        await sincronizarPagoDeSocio({
          duenio: { gasto_admin_id: gasto.id }, socioId: req.body.pagado_por_socio_id, rendicionId: req.body.rendicion_id, monto: gasto.monto,
          fecha: gasto.fecha, forma: gasto.forma_pago, descripcion: gasto.descripcion,
          usuarioId: req.user?.id ?? null, transaction: t,
        });
      }
      if (req.body.pagado_por_cuenta_id !== undefined) {
        await sincronizarPagoDeOtraEmpresa({
          duenio: { gasto_admin_id: gasto.id }, cuentaId: req.body.pagado_por_cuenta_id, monto: gasto.monto,
          fecha: gasto.fecha, forma: gasto.forma_pago, descripcion: gasto.descripcion,
          usuarioId: req.user?.id ?? null, transaction: t,
        });
      }
      if (req.body.pagado_por_caja_id !== undefined) {
        await sincronizarPagoDesdeCaja({
          duenio: { gasto_admin_id: gasto.id }, cajaId: req.body.pagado_por_caja_id, monto: gasto.monto,
          fecha: gasto.fecha, usuarioId: req.user?.id ?? null, transaction: t,
        });
      }

      // Los pagos de las partes en el momento acompañan la corrección.
      if (contado.toca) {
        await sincronizarPagosContado({
          duenio: { gasto_admin_id: gasto.id }, partes: contado.partes, fecha: gasto.fecha,
          usuarioId: req.user?.id ?? null, transaction: t,
        });
        await refrescarContado(gasto, t);
      }
      // Un sueldo que se pagó al registrarlo: su pago acompaña la corrección.
      await ajustarPagoAlRegistrar({
        duenio: { gasto_admin_id: gasto.id },
        // Si lo pagó otra empresa, la empresa no lo paga al registrarlo.
        corresponde: !pagaConCheques(gasto.forma_pago) && (await esSueldoPropio(gasto, { transaction: t }))
          && !(await cuentaQuePagoElGasto({ gasto_admin_id: gasto.id }, t))
          && !(await cajaQuePagoElGasto({ gasto_admin_id: gasto.id }, t)),
        monto: gasto.monto, fecha: gasto.fecha, forma: gasto.forma_pago, transaction: t,
      });
      // Lo que vale: el comprobante más lo pagado de más. Mira todo lo pagado:
      // una póliza pagada y anulada después con una nota de crédito por el
      // total deja a favor lo que se había pagado.
      await verificarQueNoSePagaDosVeces({ duenio: { gasto_admin_id: gasto.id }, base: baseComprobante, contadoAntes, transaction: t });
      await fijarSaldoAFavor({ gasto, campoMonto: "monto", duenio: { gasto_admin_id: gasto.id },
        base: baseComprobante, acepta: aceptaSaldoAFavor, transaction: t });
      if (Number(gasto.saldo_a_favor) > 0 && !claveProveedor(gasto)) {
        throw new SaldoAFavorError("Para que la diferencia quede a favor con el proveedor, hace falta el proveedor (o su CUIT).", 400);
      }
      await verificarQueAlcanza([proveedorAntes, gasto], t);
      // Un cheque ya debitado al que le corrigieron el importe: su pago lo sigue.
      await ajustarPagosDeChequesDe({ gasto_admin_id: gasto.id }, { transaction: t });
      // La regla de oro, con el monto ya definitivo.
      await verificarQueNoExcede({ gasto_admin_id: gasto.id }, { monto: gasto.monto, transaction: t });
      await fijarMontoEnMoneda(gasto, t);
    });
    // Ya guardado: si algo falla de acá en adelante, los archivos son del gasto y no se borran.
    subidas = [];

    await limpiarEnCloudinary(aBorrarEnCloudinary);

    const result = await GastoAdministrativo.findByPk(gasto.id, {
      include: [{ model: Cheque, as: "cheques" }, includeFacturas, includeComprobantes, ...includeClasificacion,
        { model: GastoObra, as: "reparto", required: false }],
    });
    await anotarProveedor({ nombre: result.proveedor, cuit: result.cuit, esPersonal: result.categoria === "sueldo" });
    res.json({
      ...result.toJSON(),
      pagado_por_socio_id: await socioQuePagoElGasto({ gasto_admin_id: gasto.id }),
      pagado_por_cuenta_id: await cuentaQuePagoElGasto({ gasto_admin_id: gasto.id }),
      pagado_por_caja_id: await cajaQuePagoElGasto({ gasto_admin_id: gasto.id }),
      rendicion: await rendicionDelGasto({ gasto_admin_id: gasto.id }),
    });
  } catch (err) {
    await descartarSubidas(subidas);
    if (err instanceof SocioError || err instanceof RendicionError || err instanceof DeudaChequeError || err instanceof OtraEmpresaError || err instanceof CajaError) return res.status(400).json({ message: err.message });
    if (responderSiMoneda(res, err)) return;
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiSaldoAFavor(res, err)) return;
    if (responderSiGastoDuplicado(res, err)) return;
    if (responderSiDuplicado(res, err)) return;
    if (responderSiReemplazo(res, err)) return;
    if (responderSiExceso(res, err)) return;
    if (responderSiErrorComprobante(res, err)) return;
    if (responderSiReparto(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al actualizar gasto administrativo" });
  }
});

// DELETE /api/gastos-admin/:id
router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const gasto = await GastoAdministrativo.findByPk(req.params.id);
    if (!gasto) return res.status(404).json({ message: "Gasto no encontrado" });
    await sequelize.transaction((t) => borrarGastoAdmin(gasto, { transaction: t }));
    res.json({ message: "Gasto administrativo eliminado" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiSaldoAFavor(res, err)) return;
    if (responderSiReparto(res, err)) return;
    if (responderSiDeudaConDevoluciones(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al eliminar gasto administrativo" });
  }
});

export default router;
