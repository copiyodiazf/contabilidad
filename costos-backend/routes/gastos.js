import express from "express";
import RubroFlujoParaOficina from "../models/RubroFlujo.js";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import Gasto from "../models/Gasto.js";
import Cheque from "../models/Cheque.js";
import Obra from "../models/Obra.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import {
  leerMoneda, esDolar, valorQueCancela, valuarChequesDelGasto, verificarSinChequesCompartidos,
  fijarMontoEnMoneda, responderSiMoneda,
} from "../utils/moneda.js";
import upload from "../middlewares/upload.js";
import {
  MAX_ARCHIVOS, subirArchivos, descartarSubidas, guardarComprobantes,
  limpiarEnCloudinary, borrarComprobantesDe, parsearIds,
  responderSiErrorComprobante, includeComprobantes,
} from "../utils/comprobantes.js";
import { hoyArgentina } from "../utils/fechas.js";
import { esFecha, esFechaNoFutura, esMonto, enLista, validar, soloCampos } from "../utils/validacion.js";
import { desglosar, discriminaIva, TIPOS_COMPROBANTE, ALICUOTAS_IVA } from "../utils/iva.js";
import {
  parsearFacturas, facturasValidas, desglosarFacturas, resumenDeFacturas,
  sincronizarFacturas, MAX_FACTURAS, resumenDeGuardadas,
} from "../utils/facturasGasto.js";
import FacturaGasto from "../models/FacturaGasto.js";
import GastoObra from "../models/GastoObra.js";
import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import BienUso from "../models/BienUso.js";
import { clasificarFacturas,
  resolverClasificacion, responderSiClasificacion, CATEGORIA_DE_TIPO, esDePersonal, periodoDeSueldo,
  esSueldoPropio,
} from "../utils/clasificacionGasto.js";
import {
  sincronizarPagoDeSocio, socioQuePagoElGasto, SocioError, quitarMovimientosDeGasto, restaurarMovimientosDeGasto,
  RendicionError, rendicionDelGasto,
} from "../utils/pagosDeSocios.js";
import {
  sincronizarPagoDeOtraEmpresa, cuentaQuePagoElGasto, OtraEmpresaError, quitarDeudasDePagos, restaurarDeudasDePagos,
} from "../utils/pagosDeOtraEmpresa.js";
import { sincronizarPagoDesdeCaja, cajaQuePagoElGasto, CajaError, verificarCajasDelGasto } from "../utils/cajas.js";
import {
  sincronizarDeudasDeCheques, chequesDeTercerosValidos, DeudaChequeError, quitarDeudasDeCheques, restaurarDeudasDeCheques,
} from "../utils/deudasDeChequesDeTerceros.js";

// Las facturas viajan con el gasto: la pantalla las edita como una lista.
const includeFacturas = { model: FacturaGasto, as: "facturas", required: false, separate: true, order: [["orden", "ASC"], ["id", "ASC"]] };
// El rubro, el concepto y el bien, con su nombre, para los listados.
const includeClasificacion = [
  { model: RubroFlujo, as: "rubroFlujo", required: false, attributes: ["id", "nombre", "naturaleza", "categoria", "categoria_admin"] },
  { model: ConceptoGasto, as: "concepto", required: false, attributes: ["id", "nombre"] },
  { model: BienUso, as: "bienUso", required: false, attributes: ["id", "descripcion", "identificacion", "clase"], paranoid: false },
];
import { anotarProveedor } from "../utils/listadoProveedores.js";
import { completarChequesVinculados, gruposDe, recalcularSobrantes } from "../utils/chequesSinGasto.js";
import { claveProveedor, fijarSaldoAFavor, mensajePagoDeMas, verificarQueAlcanza, verificarQueNoSePagaDosVeces, pagosAparte, SaldoAFavorError, responderSiSaldoAFavor } from "../utils/saldoAFavor.js";
import { quitarPagosDeGasto, restaurarPagosDeGasto, responderSiPagoDeGasto, borradoConElGasto } from "../utils/pagosDeGastoBorrado.js";
import { pagosEnRangoPorGasto } from "../utils/pagosEnRango.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { ajustarPagosDeChequesDe, registrarPagosDeChequesDebitados } from "../utils/pagosDeCheques.js";
import { verificarDuplicado, responderSiGastoDuplicado } from "../utils/duplicados.js";
import { partesPorRubro, facturaVaALaOficina, validarReparto, sincronizarReparto, sincronizarCreditosDelReparto, sincronizarRetirosDelReparto, quitarCreditosDelReparto, restaurarCreditosDelReparto, responderSiReparto, dondeTocaLaObra } from "../utils/repartoGasto.js";
import { responderSiDeudaConDevoluciones } from "../utils/deudaConDevoluciones.js";
import {
  saldosDe, calcularSaldo, pagarAlRegistrar, ajustarPagoAlRegistrar, verificarQueNoExcede, responderSiExceso,
  leerContado, sincronizarPagosContado, partesContadoDe, resumirContado,
} from "../utils/pagos.js";
import {
  parsearCheques, chequesValidos, sincronizarCheques, responderSiDuplicado,
  sumarImportes, sumarLoQueCancelan, soloVigentes, conceptoDeGasto, pagaConCheques, FORMAS_CON_CHEQUES,
  responderSiReemplazo, recalcularMontoDeGasto,
} from "../utils/cheques.js";

// Los jornales y sueldos del personal propio no van a la oficina desde una
// obra: se pagan al registrarlos y tienen su propio circuito (casa central →
// sueldos). El subcontratista sí: es una relación comercial, como un proveedor.
async function oficinaNoVa({ tipo, subtipo, rubroId }, facturas, repartoMultiple) {
  if (!repartoMultiple || !(facturas || []).some(facturaVaALaOficina)) return null;
  if (tipo !== "mano_obra") return null;
  let sub = subtipo;
  if (!sub && rubroId) sub = (await RubroFlujoParaOficina.findByPk(Number(rubroId)))?.subtipo || null;
  if (sub === "subcontratista") return null;
  return "Los jornales del personal propio no se mandan a la oficina desde una obra: el sueldo de alguien de la oficina se carga en casa central (Sueldos administrativos).";
}

const router = express.Router();

const FECHA_FUTURA = "La fecha del gasto no puede ser posterior a hoy. Gastos de meses anteriores sí se pueden cargar.";

// "inversiones" es un bien de uso: se registra pero no suma al costo de la obra.
// "administrativos": un gasto administrativo de UNA obra (gasto de certificado):
// va entero a esa obra, no al prorrateo.
const TIPOS_GASTO = ["mano_obra", "materiales", "equipos", "gastos_generales", "inversiones", "administrativos"];
// Los tipos que NO se entienden sin subtipo: "equipos" sin decir si es
// compra o alquiler, o un gasto general sin decir si es sellado o
// combustible, no sirven para analizar nada después.
const TIPOS_CON_SUBTIPO = ["mano_obra", "equipos", "gastos_generales", "administrativos"];
const FORMAS_PAGO = ["efectivo", "transferencia", "debito_automatico", ...FORMAS_CON_CHEQUES];
// CUIT: 11 dígitos (con o sin guiones). Vacío vale.
const cuitValido = (v) => v === undefined || v === null || v === "" || String(v).replace(/\D/g, "").length === 11;
const CUIT_INVALIDO = "El CUIT tiene que tener 11 dígitos";
const CONTADO_INVALIDO =
  "Cada pago hecho en el momento tiene que ser un importe mayor a 0 con su medio " +
  "(efectivo, transferencia o débito automático), y su fecha no puede ser posterior a hoy.";
// Sin cheques, lo pagado en el momento cancela el gasto: puede ser una parte o
// todo, pero nunca más que el gasto.
function contadoPasaElGasto(total, contado) {
  if (!(contado.monto > 0)) return null;
  const pesos = (n) => `$${Number(n).toLocaleString("es-AR")}`;
  // En centavos enteros (con decimales, un centavo parecía pasarse).
  if (Math.round(contado.monto * 100) <= Math.round(r2Iva(total) * 100) + 1) return null;
  return mensajePagoDeMas(r2Iva(total), contado.monto, "el gasto");
}
// Los medios de pago no pueden pasar lo que dice el comprobante.
//
// Que queden CORTOS sí se puede: esa diferencia es lo que todavía se le debe al
// proveedor y queda como saldo del gasto, para pagarla después desde Registrar
// pago. Antes se exigía que dieran justo, y una factura con nota de crédito que
// se pagaba con un cheque más chico no se podía guardar de ninguna manera.
function pasanLosMedios(totalFacturas, cheques, contado) {
  const pesos = (n) => `$${Number(n).toLocaleString("es-AR")}`;
  // En un gasto en dólares, lo que cada cheque cancela a su cambio.
  const enCheques = r2Iva(sumarLoQueCancelan(cheques));
  const total = r2Iva(enCheques + contado.monto);
  // Un centavo de redondeo se tolera; se compara en centavos enteros, porque
  // con decimales 900.000 − 899.999,99 da 0,0100000…09 y parecía pasarse.
  if (Math.round(total * 100) - Math.round(Number(totalFacturas) * 100) <= 1) return null;
  const partes = contado.monto > 0
    ? `los cheques ${pesos(enCheques)} y lo pagado en el momento ${pesos(contado.monto)} suman ${pesos(total)}`
    : `los cheques suman ${pesos(enCheques)}`;
  return `Las facturas suman ${pesos(totalFacturas)} y ${partes}: se pasan ${pesos(r2Iva(total - totalFacturas))}. ` +
    `Si es así, marcá que la diferencia queda a favor de la empresa con el proveedor y se guarda; ese saldo ` +
    `se usa en otra factura suya o el proveedor lo devuelve.`;
}

// Lo único que el cliente puede modificar de un gasto. Todo lo demás
// (obra_id, comprobante_*, auditoría, deletedAt) lo maneja el servidor:
// sin esta lista, un PUT con `deletedAt` borraba el gasto sin dejar rastro.
const CAMPOS_EDITABLES = ["tipo", "subtipo", "fecha", "descripcion", "forma_pago", "monto_total", "proveedor", "cuit", "nro_comprobante", "tipo_comprobante", "alicuota_iva", "no_gravado"];

// IVA: el tipo de comprobante es opcional (los gastos viejos no lo tienen y
// hay que poder seguir cargando), pero si viene, tiene que ser uno válido.
const tipoValido = (v) => v === undefined || v === null || v === "" || enLista(v, TIPOS_COMPROBANTE);
const alicuotaValida = (v) => v === undefined || v === null || v === "" || ALICUOTAS_IVA.includes(Number(v));
const CHEQUE_TERCERO_SIN_EMPRESA = "Cada cheque de tercero necesita la empresa a la que se le debe (Cuentas con otras empresas).";
const SOCIO_CON_CHEQUES = "Si lo pagó un socio, la forma de pago es efectivo o transferencia (los cheques son de la empresa).";
// Lo pagó otra empresa (Falube, una UTE): queda la deuda con ella (utils/pagosDeOtraEmpresa.js).
const OTRA_EMPRESA_CON_CHEQUES = "Si lo pagó otra empresa con un cheque suyo, cargalo como cheque de tercero; si no, la forma de pago es efectivo o transferencia.";
const OTRA_EMPRESA_Y_SOCIO = "Lo pagó un socio o lo pagó otra empresa: las dos cosas a la vez no.";
const OTRA_EMPRESA_Y_CONTADO = "Si lo pagó otra empresa, no lleva partes pagadas por la empresa en el momento.";
// Se pagó con la plata de la empresa que tenía un socio en su caja (utils/cajas.js).
const CAJA_CON_CHEQUES = "Si una parte se pagó desde la caja de un socio y el resto con cheques, dejá «¿Quién lo pagó?» en la empresa y elegí la caja en esa parte, en «Ya está pagado».";
const CAJA_Y_OTRO = "Se pagó desde una caja, lo pagó un socio de su bolsillo o lo pagó otra empresa: una sola de las tres.";
const CAJA_Y_CONTADO = "Si la caja pagó solo una parte, dejá «¿Quién lo pagó?» en la empresa y elegí la caja en esa parte, en «Ya está pagado».";
const TIPO_INVALIDO ="Tipo de comprobante inválido (A, B, C, M, ticket o sin_comprobante)";
const ALICUOTA_INVALIDA = "Alícuota de IVA inválida (21, 10,5 o 27)";
const NO_GRAVADO_INVALIDO = "Los conceptos no gravados tienen que ser un número de 0 en adelante, y no pueden superar el monto del comprobante.";
// Lo que la factura suma sin IVA: nunca negativo ni mayor que el total.
const noGravadoValido = (v, total) => v === undefined || v === null || v === "" ||
  (!isNaN(Number(v)) && Number(v) >= 0 && Number(v) <= Math.abs(Number(total) || 0));

// Para comparar el IVA de antes y de después sin que "" contra null, o
// "21.00" contra 21, parezcan un cambio.
const normTipo = (v) => (v === "" || v === undefined || v === null ? null : v);
const normAlicuota = (v) => (v === "" || v === undefined || v === null ? null : Number(v));
const r2Iva = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

/**
 * Separa neto e IVA del total FINAL del gasto.
 *
 * Tiene que correr después de que el monto quedó definitivo: en un echeq el
 * total es la suma de los cheques, que se calcula recién adentro de la
 * transacción. Desglosar antes daría el IVA de un número que después cambia.
 */
async function aplicarIva(gasto, tipo, alicuota, transaction, noGravado = 0) {
  const tipoFinal = tipo === "" ? null : tipo;
  // Sobre lo que dice el comprobante: lo que se pagó de más y quedó a favor
  // con el proveedor no lleva IVA.
  const d = desglosar(r2Iva(Number(gasto.monto_total) - Number(gasto.saldo_a_favor || 0)), tipoFinal, alicuota, noGravado);
  await gasto.update(
    { tipo_comprobante: tipoFinal, ...d, iva_origen: tipoFinal ? "estimado" : null },
    { transaction }
  );
}

const like = (v) => ({ [Op.like]: `%${String(v).trim()}%` });

// Le agrega a cada gasto cuánto está pagado y cuánto se debe.
// Una sola consulta para todo el listado, no una por fila.
async function conSaldos(gastos) {
  if (!gastos || gastos.length === 0) return gastos;
  const porId = await saldosDe("gasto_id", gastos.map((g) => g.id));
  // Lo de la oficina con rubro propio: qué parte del gasto es de cada rubro.
  const partes = await partesPorRubro(gastos);
  return gastos.map((g) => ({
    ...(g.toJSON ? g.toJSON() : g),
    ...(partes.has(g.id) ? { partes_rubro: partes.get(g.id) } : {}),
    pago: calcularSaldo(g.monto_total, porId.get(g.id) || []),
  }));
}

// GET /api/gastos?obra_id=&tipo=&fecha_desde=&fecha_hasta=&fecha=
//                &proveedor=&nro_comprobante=&forma_pago=&id=
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { obra_id, tipo, fecha_desde, fecha_hasta, fecha,
            proveedor, nro_comprobante, forma_pago } = req.query;
    const baseWhere = {};
    // Los de la obra, y también los repartidos que le asignan una parte: si no,
    // la contadora no encontraría en la obra B un gasto cargado desde la A.
    if (obra_id) Object.assign(baseWhere, await dondeTocaLaObra(Number(obra_id)));
    if (tipo) baseWhere.tipo = tipo;
    // Las contadoras revisan por proveedor y por número de factura, no solo
    // por fecha: "traeme todo lo del corralón de este mes".
    if (proveedor) baseWhere.proveedor = like(proveedor);
    if (nro_comprobante) baseWhere.nro_comprobante = like(nro_comprobante);
    if (forma_pago) baseWhere.forma_pago = forma_pago;
    // Por su número, el que muestran los listados (28/12/2026).
    if (req.query.id !== undefined) baseWhere.id = Number(req.query.id) || 0;
    if (req.query.rubro_flujo_id) baseWhere.rubro_flujo_id = Number(req.query.rubro_flujo_id);
    if (req.query.concepto_id) baseWhere.concepto_id = Number(req.query.concepto_id);
    if (req.query.bien_uso_id) baseWhere.bien_uso_id = Number(req.query.bien_uso_id);

    // Sin filtro de fecha: devuelve todos
    if (!fecha && !fecha_desde && !fecha_hasta) {
      const gastos = await Gasto.findAll({
        where: baseWhere,
        include: [{ model: Cheque, as: "cheques" }, includeFacturas, includeComprobantes, ...includeClasificacion],
        order: [["fecha", "DESC"], ["createdAt", "DESC"]],
      });
      return res.json(await conSaldos(gastos));
    }

    // Según caja: cada gasto con los pagos que tuvo en el rango, como el flujo
    // de caja (utils/pagosEnRango.js). Es lo que pide Gastos por categoría.
    if (req.query.segun === "caja") {
      const porGasto = await pagosEnRangoPorGasto("gasto_id", { desde: fecha || fecha_desde, hasta: fecha || fecha_hasta });
      const gastos = porGasto.size ? await Gasto.findAll({
        where: { ...baseWhere, id: { [Op.in]: [...porGasto.keys()] } },
        include: [{ model: Cheque, as: "cheques" }, includeFacturas, includeComprobantes, ...includeClasificacion],
        order: [["fecha", "DESC"]],
      }) : [];
      return res.json((await conSaldos(gastos)).map((g) => ({ ...g, pagos_en_rango: porGasto.get(g.id) || [] })));
    }

    // Rango de fechas
    const fechaRange = fecha ? fecha : {};
    if (!fecha) {
      if (fecha_desde) fechaRange[Op.gte] = fecha_desde;
      if (fecha_hasta) fechaRange[Op.lte] = fecha_hasta;
    }

    // Gastos SIN cheques (efectivo, transferencia): filtrar por gasto.fecha.
    // Si piden justo una forma con cheques, esta mitad no tiene nada que aportar.
    const noEcheq = pagaConCheques(forma_pago) ? [] : await Gasto.findAll({
      where: { ...baseWhere, forma_pago: forma_pago || { [Op.notIn]: FORMAS_CON_CHEQUES }, fecha: fechaRange },
      include: [{ model: Cheque, as: "cheques" }, includeFacturas, includeComprobantes, ...includeClasificacion],
      order: [["fecha", "DESC"]],
    });

    // Gastos con cheques (echeq o físico): filtrar por fecha_vencimiento de sus cheques
    const chequesEnRango = await Cheque.findAll({
      where: { fecha_vencimiento: fechaRange, ...soloVigentes },
      attributes: ["gasto_id"],
    });
    const gastoIdsEcheq = [...new Set(chequesEnRango.map((c) => c.gasto_id))];

    let echeq = [];
    // Y al revés: si piden efectivo o transferencia, los de cheques no van.
    // (Si piden "cheque" o "echeq", baseWhere ya filtra por esa forma.)
    const pidenOtraForma = forma_pago && !pagaConCheques(forma_pago);
    if (gastoIdsEcheq.length > 0 && !pidenOtraForma) {
      echeq = await Gasto.findAll({
        where: { ...baseWhere, id: { [Op.in]: gastoIdsEcheq } },
        include: [{ model: Cheque, as: "cheques" }, includeFacturas, includeComprobantes, ...includeClasificacion],
        order: [["fecha", "DESC"]],
      });
    }

    const gastos = [...noEcheq, ...echeq].sort(
      (a, b) => new Date(b.fecha) - new Date(a.fecha)
    );
    res.json(await conSaldos(gastos));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener gastos" });
  }
});

// GET /api/gastos/hoy?obra_id=
router.get("/hoy", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { obra_id } = req.query;
    const hoy = hoyArgentina();
    const where = { fecha: hoy };
    if (obra_id) where.obra_id = obra_id;

    const gastos = await Gasto.findAll({
      where,
      include: [{ model: Cheque, as: "cheques" }, includeFacturas, includeComprobantes, ...includeClasificacion],
      order: [["createdAt", "DESC"]],
    });
    res.json(gastos);
  } catch (err) {
    res.status(500).json({ message: "Error al obtener gastos del día" });
  }
});

// GET /api/gastos/papelera — gastos en la papelera (borrados lógicamente). Solo admin.
router.get("/papelera", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const gastos = await Gasto.findAll({
      where: { deletedAt: { [Op.not]: null } },
      paranoid: false,
      include: [
        { model: Obra, as: "obra" },
        { association: "creadoPor", attributes: ["id", "nombre"] },
        { association: "eliminadoPor", attributes: ["id", "nombre"] },
      ],
      order: [["deletedAt", "DESC"]],
    });
    res.json(gastos);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener la papelera" });
  }
});

// GET /api/gastos/:id
router.get("/:id", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    // Con sus facturas: la pantalla de edición las muestra y, al guardar, manda
    // la lista entera. Sin ellas, editar un gasto le borraba las facturas.
    const gasto = await Gasto.findByPk(req.params.id, {
      // Con el reparto entre obras: la pantalla de edicion lo rearma a partir
      // de estas filas, que dicen cuanto de cada factura va a cada obra.
      include: [
        { model: Cheque, as: "cheques" }, { model: Obra, as: "obra" },
        { model: GastoObra, as: "reparto", required: false },
        includeFacturas, includeComprobantes, ...includeClasificacion,
      ],
    });
    if (!gasto) return res.status(404).json({ message: "Gasto no encontrado" });
    res.json({
      ...gasto.toJSON(),
      pagado_por_socio_id: await socioQuePagoElGasto({ gasto_id: gasto.id }),
      pagado_por_cuenta_id: await cuentaQuePagoElGasto({ gasto_id: gasto.id }),
      pagado_por_caja_id: await cajaQuePagoElGasto({ gasto_id: gasto.id }),
      rendicion: await rendicionDelGasto({ gasto_id: gasto.id }),
      // Las partes que se pagaron en el momento, para que la pantalla de
      // edición las muestre tal cual se cargaron (pueden ser varias).
      pagos_contado: await partesContadoDe({ gasto_id: gasto.id }),
      // Y lo pagado aparte (Registrar pago, la carga de una planilla): «Ya está
      // pagado» no lo vuelve a proponer.
      pagos_aparte: await pagosAparte({ gasto_id: gasto.id }),
    });
  } catch (err) {
    res.status(500).json({ message: "Error al obtener gasto" });
  }
});

// POST /api/gastos  (con comprobantes opcionales: factura, remito, certificado...)
router.post(
  "/",
  authMiddleware,
  hasRole(["admin", "operator"]),
  upload.array("comprobantes", MAX_ARCHIVOS),
  async (req, res) => {
    let subidas = []; // archivos ya en Cloudinary (para borrarlos si falla la DB)
    try {
      const { obra_id, tipo, subtipo, fecha, descripcion, forma_pago, monto_total, proveedor, nro_comprobante, cheques,
              tipo_comprobante, alicuota_iva, no_gravado } = req.body;

      // Cheques (vienen como JSON string en FormData). Solo si el gasto se paga
      // con cheques: si no, se guardaban sin validar (un importe negativo
      // aflojaba la regla de oro) en un gasto que no los lleva.
      const chequesData = pagaConCheques(forma_pago) ? parsearCheques(cheques) : [];
      // Los cheques ya emitidos que se vinculan: con los datos del papel.
      await completarChequesVinculados(chequesData);
      const permitirDuplicados = String(req.body.permitir_duplicado) === "true";

      // Las facturas de la compra. Si vienen, el gasto vale la suma de ellas y
      // el IVA sale de cada una (ver utils/facturasGasto.js).
      // Una lista vacía es "este gasto no tiene facturas cargadas".
      const enviadas = parsearFacturas(req.body.facturas);
      const facturasData = enviadas && enviadas.length ? enviadas : null;
      if (facturasData && !facturasValidas(facturasData)) {
        return res.status(400).json({
          message: `Cada factura necesita un importe mayor a 0, y el tipo y la alícuota válidos (hasta ${MAX_FACTURAS}).`,
        });
      }
      const filasFactura = facturasData ? desglosarFacturas(facturasData, fecha) : null;
      const resumenFacturas = filasFactura ? resumenDeFacturas(filasFactura) : null;

      // "Este gasto va a mas de una obra": cada factura dice a donde va, y la
      // que se abre lo dice renglon por renglon (utils/repartoGasto.js).
      const repartoMultiple = String(req.body.reparto_multiple) === "true";
      const problemaReparto = validarReparto(facturasData, repartoMultiple);
      if (problemaReparto) return res.status(400).json({ message: problemaReparto });
      const problemaOficina = oficinaNoVa({ tipo: req.body.tipo, subtipo: req.body.subtipo, rubroId: req.body.rubro_flujo_id }, facturasData, repartoMultiple);
      if (await problemaOficina) return res.status(400).json({ message: await problemaOficina });
      try {
        await clasificarFacturas(facturasData, { vaALaOficina: (f) => repartoMultiple && facturaVaALaOficina(f) });
      } catch (e) {
        if (responderSiClasificacion(res, e)) return;
        throw e;
      }

      // Pago mixto: la parte que se pagó en el momento por otro medio. Solo
      // tiene sentido en un gasto con cheques (el resto va en cheque).
      const contado = leerContado(req.body);

      // La moneda (utils/moneda.js). En dólares los importes llegan ya en
      // pesos al cambio del gasto, y cada cheque cancela al cambio al que se
      // entregó: eso es lo que se controla contra las facturas.
      let moneda;
      try { moneda = leerMoneda(req.body, null); } catch (e) { if (responderSiMoneda(res, e)) return; throw e; }
      if (esDolar(moneda.moneda)) {
        for (const ch of chequesData) ch.importe_cancela = valorQueCancela(ch.importe, ch.tipo_cambio || moneda.tipo_cambio, moneda.tipo_cambio);
      }

      // Los cheques más lo pagado en el momento no pueden pasar lo que suman
      // las facturas. Si quedan cortos, el gasto vale igual lo que dicen los
      // comprobantes y la diferencia queda impaga con el proveedor.
      // Pasarlas se puede solo si la contadora confirma que la diferencia queda
      // a favor de la empresa con el proveedor (utils/saldoAFavor.js).
      const aceptaSaldoAFavor = String(req.body.saldo_a_favor) === "true";
      const proveedorAntes = null; // un gasto nuevo no tenía saldo con nadie
      if (resumenFacturas && pagaConCheques(forma_pago)) {
        const pasa = pasanLosMedios(resumenFacturas.monto_total, chequesData, contado);
        if (pasa && !aceptaSaldoAFavor) return res.status(400).json({ message: pasa, codigo: "PAGA_DE_MAS" });
      }
      // Sin cheques el gasto vale lo que dice: lo pagado en el momento lo
      // cancela, entero o en parte; pasarlo, solo dejando el saldo a favor.
      if (!pagaConCheques(forma_pago)) {
        const pasa = contadoPasaElGasto(resumenFacturas ? resumenFacturas.monto_total : monto_total, contado);
        if (pasa && !aceptaSaldoAFavor) return res.status(400).json({ message: pasa, codigo: "PAGA_DE_MAS" });
      }

      // Rubro, concepto, período y bien de uso (Gastos → Rubros y conceptos).
      // El subtipo de siempre sale del rubro: lo siguen usando asientos e informes.
      let clasif = null;
      let periodoSueldo = null;
      try {
        clasif = await resolverClasificacion(req.body, { categorias: [CATEGORIA_DE_TIPO[tipo]] });
        // Sueldos y jornales: el período (mensual o quincenal) es obligatorio.
        if (clasif && esDePersonal({ tipo, clasif })) periodoSueldo = periodoDeSueldo(req.body);
      } catch (e) {
        if (responderSiClasificacion(res, e)) return;
        throw e;
      }

      // Validación de backend (antes de subir nada ni tocar la base).
      // Una obra borrada no recibe gastos: el gasto quedaba invisible, sumando
      // en una obra que no aparece en ningún lado.
      if (obra_id && !(await Obra.findByPk(Number(obra_id)))) {
        return res.status(400).json({ message: "Esa obra no existe o fue borrada." });
      }
      if (!validar(res, [
        [!!obra_id, "Falta la obra"],
        [enLista(tipo, TIPOS_GASTO), "Tipo de gasto inválido"],
        [!TIPOS_CON_SUBTIPO.includes(tipo) || !!subtipo || !!clasif, "Falta el rubro"],
        [esFecha(fecha), "Fecha inválida"],
        [!esFecha(fecha) || esFechaNoFutura(fecha), FECHA_FUTURA],
        [enLista(forma_pago, FORMAS_PAGO), "Forma de pago inválida"],
        [!!descripcion && String(descripcion).trim().length > 0, "Falta la descripción"],
        [!!resumenFacturas || pagaConCheques(forma_pago) || esMonto(monto_total, { permitirCero: true }), "El monto debe ser un número válido (mayor o igual a 0)"],
        [!pagaConCheques(forma_pago) || chequesValidos(chequesData), "Cada cheque necesita número, importe (mayor a 0) y vencimiento válido"],
        [chequesDeTercerosValidos(chequesData), CHEQUE_TERCERO_SIN_EMPRESA],
        [!req.body.pagado_por_socio_id || !pagaConCheques(forma_pago), SOCIO_CON_CHEQUES],
        [!req.body.pagado_por_cuenta_id || !pagaConCheques(forma_pago), OTRA_EMPRESA_CON_CHEQUES],
        [!req.body.pagado_por_cuenta_id || !req.body.pagado_por_socio_id, OTRA_EMPRESA_Y_SOCIO],
        [!req.body.pagado_por_cuenta_id || !(contado.monto > 0), OTRA_EMPRESA_Y_CONTADO],
        [!req.body.pagado_por_caja_id || !pagaConCheques(forma_pago), CAJA_CON_CHEQUES],
        [!req.body.pagado_por_caja_id || (!req.body.pagado_por_socio_id && !req.body.pagado_por_cuenta_id), CAJA_Y_OTRO],
        [!req.body.pagado_por_caja_id || !(contado.monto > 0), CAJA_Y_CONTADO],
        [tipoValido(tipo_comprobante), TIPO_INVALIDO],
        [alicuotaValida(alicuota_iva), ALICUOTA_INVALIDA],
      [noGravadoValido(no_gravado, monto_total), NO_GRAVADO_INVALIDO],
        [cuitValido(req.body.cuit), CUIT_INVALIDO],
        [contado.valido, CONTADO_INVALIDO],
      ])) return;

      // Subir los comprobantes a Cloudinary ANTES de la transacción.
      subidas = await subirArchivos(req.files, req.body.comprobantes_tipos);

      // Todo-o-nada: gasto + cheques + monto + comprobantes, en una transacción.
      const result = await sequelize.transaction(async (t) => {
        // Adentro de la transacción a propósito: si se verificara afuera,
        // alguien podría cerrar el período o cargar la misma factura entre la
        // verificación y el insert.
        await verificarPeriodo(fecha, t);
        // El duplicado se controla por comprobante: si la compra vino en dos
        // facturas, cada una tiene que ser nueva.
        if (filasFactura) {
          for (const f of filasFactura) {
            if (f.nro_comprobante) {
              await verificarDuplicado({ proveedor, nro_comprobante: f.nro_comprobante, clase: f.clase, permitirDuplicados }, t);
            }
          }
        } else {
          await verificarDuplicado({ proveedor, nro_comprobante, permitirDuplicados }, t);
        }

        const gasto = await Gasto.create(
          {
            obra_id, tipo, subtipo: clasif?.subtipo || subtipo || null, fecha, descripcion, forma_pago,
            cuit: req.body.cuit ? String(req.body.cuit).trim() : null,
            monto_contado: contado.monto || null, medio_contado: contado.monto ? contado.medio : null,
            ...(clasif ? clasif.datos : {}),
            ...(periodoSueldo || {}),
            monto_total: resumenFacturas ? resumenFacturas.monto_total : (monto_total || 0), proveedor,
            nro_comprobante: resumenFacturas ? resumenFacturas.nro_comprobante : (nro_comprobante || null),
            moneda: moneda.moneda, tipo_cambio: moneda.tipo_cambio,
            creado_por_id: req.user?.id ?? null,
          },
          { transaction: t }
        );

        // Las facturas de la compra, y el resumen que queda en el gasto.
        if (filasFactura) {
          const resumen = await sincronizarFacturas({ filas: filasFactura, duenio: { gasto_id: gasto.id }, transaction: t });
          await gasto.update(resumen, { transaction: t });
        }

        // El reparto entre obras, y el credito con la empresa que se lleva una
        // parte: lo que se compro para otro no es costo nuestro.
        if (repartoMultiple) await gasto.update({ reparto_multiple: true }, { transaction: t });
        const filasReparto = await sincronizarReparto({
          gastoId: gasto.id, facturas: facturasData, repartoMultiple, transaction: t,
        });
        await sincronizarCreditosDelReparto({
          gastoId: gasto.id, filas: filasReparto, fecha, descripcion,
          usuarioId: req.user?.id ?? null, transaction: t,
        });
        // Y el material que se llevo un socio: un retiro suyo, no costo.
        await sincronizarRetirosDelReparto({
          gastoId: gasto.id, filas: filasReparto, fecha, descripcion, proveedor,
          usuarioId: req.user?.id ?? null, transaction: t,
        });

        await guardarComprobantes({
          subidas,
          duenio: { gasto_id: gasto.id },
          usuarioId: req.user?.id,
          transaction: t,
        });

        if (chequesData.length > 0) {
          await sincronizarCheques({
            lista: chequesData,
            duenio: { gasto_id: gasto.id },
            conceptoPorDefecto: conceptoDeGasto(gasto),
            transaction: t,
            permitirDuplicados,
            fisicos: forma_pago === "cheque",
          });
          // En dólares, cada cheque cancela a su cambio (antes de recalcular el monto).
          if (esDolar(moneda.moneda)) await verificarSinChequesCompartidos({ gasto_id: gasto.id }, t);
          await valuarChequesDelGasto({ gasto_id: gasto.id }, gasto, t);
        }
        // Pago mixto: las partes que ya salieron (pueden ser dos
        // transferencias, o una transferencia y algo en efectivo). El resto va
        // en cheque y se paga a su vencimiento.
        if (contado.partes.length) {
          await sincronizarPagosContado({
            duenio: { gasto_id: gasto.id }, partes: contado.partes, fecha,
            usuarioId: req.user?.id ?? null, transaction: t,
          });
        }
        // El gasto vale sus cheques más lo que se pagó en el momento.
        if (pagaConCheques(forma_pago)) {
          await recalcularMontoDeGasto(gasto.id, t, { aceptaSaldoAFavor });
          await gasto.reload({ transaction: t });
          // Un cheque ya emitido y debitado que se usó acá: su pago, con el monto ya definitivo.
          await registrarPagosDeChequesDebitados({ gasto_id: gasto.id }, { transaction: t, usuarioId: req.user?.id ?? null });
        }

        // Con el monto ya definitivo (en un echeq, recién ahora).
        // Con facturas cargadas el IVA sale de ellas: no se recalcula acá.
        if (!filasFactura && tipo_comprobante !== undefined) {
          await aplicarIva(gasto, tipo_comprobante, alicuota_iva, t, no_gravado);
        }

        // Cheques de terceros: la deuda con la empresa que los aportó.
        if (chequesData.length > 0) {
          await sincronizarDeudasDeCheques({
            duenio: { gasto_id: gasto.id }, fecha, descripcion, usuarioId: req.user?.id ?? null, transaction: t,
          });
        }
        // Lo pagó un socio: el gasto queda pagado y la empresa le debe.
        if (req.body.pagado_por_socio_id) {
          await sincronizarPagoDeSocio({
            duenio: { gasto_id: gasto.id }, socioId: req.body.pagado_por_socio_id, rendicionId: req.body.rendicion_id, monto: gasto.monto_total,
            fecha, forma: forma_pago, descripcion, usuarioId: req.user?.id ?? null, transaction: t,
          });
        } else if (req.body.pagado_por_cuenta_id) {
          // Lo pagó otra empresa por nosotros: queda pagado y le debemos (también un sueldo).
          await sincronizarPagoDeOtraEmpresa({
            duenio: { gasto_id: gasto.id }, cuentaId: req.body.pagado_por_cuenta_id, monto: gasto.monto_total,
            fecha, forma: forma_pago, descripcion, usuarioId: req.user?.id ?? null, transaction: t,
          });
        } else if (req.body.pagado_por_caja_id) {
          // Se pagó con la plata que tenía un socio en su caja: es gasto hoy, y la caja baja.
          await sincronizarPagoDesdeCaja({
            duenio: { gasto_id: gasto.id }, cajaId: req.body.pagado_por_caja_id, monto: gasto.monto_total,
            fecha, usuarioId: req.user?.id ?? null, transaction: t,
          });
        } else if (contado.monto === 0 && esDePersonal({ tipo, clasif }) && gasto.subtipo !== "subcontratista" && !pagaConCheques(forma_pago)) {
          // Sueldos y jornales de personal PROPIO: se pagan en el mismo acto
          // en que se registran. El subcontratista es otra relación comercial
          // (como un proveedor): se le paga después, no al cargar el gasto.
          await pagarAlRegistrar({
            duenio: { gasto_id: gasto.id }, monto: gasto.monto_total, fecha, forma: forma_pago,
            usuarioId: req.user?.id ?? null, transaction: t,
          });
        }
        // Lo que vale: el comprobante más lo pagado de más, si quedó a favor
        // con el proveedor. Con cheques y sin facturas vale sus cheques.
        if (resumenFacturas || !pagaConCheques(forma_pago)) {
          await fijarSaldoAFavor({ gasto, campoMonto: "monto_total", duenio: { gasto_id: gasto.id },
            base: resumenFacturas ? resumenFacturas.monto_total : Number(monto_total || 0),
            acepta: aceptaSaldoAFavor, transaction: t });
        }
        // El saldo a favor necesita con quién, y no puede quedar en menos de lo
        // que ya se usó (con el proveedor de antes y con el de ahora).
        if (Number(gasto.saldo_a_favor) > 0 && !claveProveedor(gasto)) {
          throw new SaldoAFavorError("Para que la diferencia quede a favor con el proveedor, hace falta el proveedor (o su CUIT).", 400);
        }
        await verificarQueAlcanza([proveedorAntes, gasto].filter(Boolean), t);
        // Un cheque ya debitado al que le corrigieron el importe: su pago lo sigue.
        await ajustarPagosDeChequesDe({ gasto_id: gasto.id }, { transaction: t });
        // La regla de oro, con el monto ya definitivo.
        await verificarQueNoExcede({ gasto_id: gasto.id }, { monto: gasto.monto_total, transaction: t });
        await fijarMontoEnMoneda(gasto, t);

        return Gasto.findByPk(gasto.id, {
          include: [{ model: Cheque, as: "cheques" }, includeFacturas, includeComprobantes, ...includeClasificacion],
          transaction: t,
        });
      });
      // Ya guardado: si algo falla de acá en adelante, los archivos son del gasto y no se borran.
      subidas = [];

      // Con el gasto ya guardado: si trae proveedor y CUIT válido que no estaba
      // en el listado, se suma. Así el listado se arma con el uso.
      await anotarProveedor({ nombre: result.proveedor, cuit: result.cuit, esPersonal: result.tipo === "mano_obra" && result.subtipo === "propio" });
      res.status(201).json({ ...result.toJSON(), pagado_por_socio_id: await socioQuePagoElGasto({ gasto_id: result.id }), pagado_por_cuenta_id: await cuentaQuePagoElGasto({ gasto_id: result.id }), pagado_por_caja_id: await cajaQuePagoElGasto({ gasto_id: result.id }), rendicion: await rendicionDelGasto({ gasto_id: result.id }) });
    } catch (err) {
      // Falló la DB: borrar de Cloudinary lo que se acababa de subir.
      await descartarSubidas(subidas);
      if (err instanceof SocioError || err instanceof RendicionError || err instanceof DeudaChequeError || err instanceof OtraEmpresaError || err instanceof CajaError) return res.status(400).json({ message: err.message });
      if (responderSiMoneda(res, err)) return;
      if (responderSiPeriodoCerrado(res, err)) return;
      if (responderSiSaldoAFavor(res, err)) return;
      if (responderSiGastoDuplicado(res, err)) return;
      if (responderSiReparto(res, err)) return;
      if (responderSiDuplicado(res, err)) return;
      if (responderSiReemplazo(res, err)) return;
      // Que los medios pasen el comprobante: es un error que se lee, no un 500.
      if (responderSiExceso(res, err)) return;
      if (responderSiErrorComprobante(res, err)) return;
      console.error(err);
      res.status(500).json({ message: "Error al crear gasto" });
    }
  }
);

// PUT /api/gastos/:id  (suma comprobantes nuevos y saca los que se quitaron)
router.put(
  "/:id",
  authMiddleware,
  hasRole(["admin", "operator"]),
  upload.array("comprobantes", MAX_ARCHIVOS),
  async (req, res) => {
    let subidas = [];
    try {
      const gasto = await Gasto.findByPk(req.params.id);
      if (!gasto) {
        return res.status(404).json({ message: "Gasto no encontrado" });
      }

      // Solo los campos que el cliente tiene permitido tocar.
      const datos = soloCampos(req.body, CAMPOS_EDITABLES);

      // Cheques: antes se descartaban en silencio, así que editar un echeq
      // cambiaba el monto del gasto y dejaba los cheques viejos intactos.
      const vieneCheques = req.body.cheques !== undefined;
      const chequesData = parsearCheques(req.body.cheques);
      // Los cheques ya emitidos que se vinculan: con los datos del papel.
      await completarChequesVinculados(chequesData);
      const permitirDuplicados = String(req.body.permitir_duplicado) === "true";
      const formaFinal = datos.forma_pago ?? gasto.forma_pago;

      // Las facturas de la compra: si vienen, mandan ellas (el gasto vale la
      // suma y el IVA sale de cada una).
      // Una lista vacía es "sacale todas las facturas".
      const vieneFacturas = req.body.facturas !== undefined;
      const facturasData = vieneFacturas ? (parsearFacturas(req.body.facturas) || []) : null;
      if (vieneFacturas && facturasData.length && !facturasValidas(facturasData)) {
        return res.status(400).json({
          message: `Cada factura necesita un importe mayor a 0, y el tipo y la alícuota válidos (hasta ${MAX_FACTURAS}).`,
        });
      }
      const fechaFinal = datos.fecha ?? gasto.fecha;
      const repartoMultiple = req.body.reparto_multiple === undefined
        ? undefined
        : String(req.body.reparto_multiple) === "true";
      const problemaReparto = validarReparto(facturasData, repartoMultiple === true);
      if (problemaReparto) return res.status(400).json({ message: problemaReparto });
      const repartoFinal = repartoMultiple === undefined ? !!gasto.reparto_multiple : repartoMultiple;
      const problemaOficina = await oficinaNoVa({
        tipo: datos.tipo ?? gasto.tipo, subtipo: req.body.subtipo ?? gasto.subtipo,
        rubroId: req.body.rubro_flujo_id !== undefined ? req.body.rubro_flujo_id : gasto.rubro_flujo_id,
      }, facturasData, repartoFinal);
      if (problemaOficina) return res.status(400).json({ message: problemaOficina });
      try {
        await clasificarFacturas(facturasData, { vaALaOficina: (f) => repartoFinal && facturaVaALaOficina(f) });
      } catch (e) {
        if (responderSiClasificacion(res, e)) return;
        throw e;
      }
      const filasFactura = facturasData ? desglosarFacturas(facturasData, fechaFinal) : null;
      // Sin facturas no hay suma de facturas: la pantalla manda la lista vacía
      // siempre, y un gasto sin facturas pagado con cheque no se podía editar
      // («las facturas suman $0 y los cheques se pasan»): en Falube no dejaba
      // cambiarle el rubro al de Parrot del cheque 16511488 (10/12/2026).
      const resumenFacturas = filasFactura?.length ? resumenDeFacturas(filasFactura) : null;

      // Lo que vale el comprobante, sin lo que quedó a favor con el proveedor,
      // y con quién estaba ese saldo (por si se cambia el proveedor).
      const baseAnterior = r2Iva(Number(gasto.monto_total) - Number(gasto.saldo_a_favor || 0));
      const proveedorAntes = { cuit: gasto.cuit, proveedor: gasto.proveedor };
      const aceptaSaldoAFavor = req.body.saldo_a_favor !== undefined
        ? String(req.body.saldo_a_favor) === "true"
        : Number(gasto.saldo_a_favor) > 0;

      // Lo pagado en el momento (pago mixto): lo que venga, o lo que ya tenía.
      // `toca` dice si hay que rehacer esos pagos: una edición que no habla del
      // tema (la pantalla de cheques, por ejemplo) los deja como están.
      const delCuerpo = leerContado(req.body);
      const contado = delCuerpo.vino
        ? { ...delCuerpo, toca: true }
        : { partes: [], monto: Number(gasto.monto_contado || 0), medio: gasto.medio_contado, valido: true, toca: false };
      // Lo pagado en el momento antes de corregir: si la corrección agrega y el
      // gasto ya estaba pagado aparte, sería pagarlo dos veces (verificarQueNoSePagaDosVeces).
      const contadoAntes = resumirContado(await partesContadoDe({ gasto_id: gasto.id })).monto;

      // La moneda: la que venga, o la que tenía.
      let moneda = { moneda: gasto.moneda || "ARS", tipo_cambio: gasto.tipo_cambio };
      if (req.body.moneda !== undefined) {
        try { moneda = leerMoneda(req.body, null); } catch (e) { if (responderSiMoneda(res, e)) return; throw e; }
      }
      if (esDolar(moneda.moneda)) {
        for (const ch of chequesData) ch.importe_cancela = valorQueCancela(ch.importe, ch.tipo_cambio || moneda.tipo_cambio, moneda.tipo_cambio);
      }

      // Los cheques más lo pagado en el momento no pueden pasar las facturas
      // (quedar cortos sí: el resto se le sigue debiendo al proveedor).
      if (resumenFacturas && pagaConCheques(formaFinal) && vieneCheques) {
        const pasa = pasanLosMedios(resumenFacturas.monto_total, chequesData, contado);
        if (pasa && !aceptaSaldoAFavor) return res.status(400).json({ message: pasa, codigo: "PAGA_DE_MAS" });
      }
      // Sin cheques: el comprobante, más lo que haya quedado a favor.
      let baseSinCheques = null;
      if (!pagaConCheques(formaFinal)) {
        baseSinCheques = resumenFacturas
          ? resumenFacturas.monto_total
          : (datos.monto_total !== undefined ? Number(datos.monto_total) : baseAnterior);
        const pasa = contadoPasaElGasto(baseSinCheques, contado);
        if (pasa && !aceptaSaldoAFavor) return res.status(400).json({ message: pasa, codigo: "PAGA_DE_MAS" });
      }

      // Rubro y concepto: si vienen, se validan contra el tipo final del gasto.
      if (req.body.rubro_flujo_id !== undefined) {
        try {
          const clasif = await resolverClasificacion(req.body, {
            categorias: [CATEGORIA_DE_TIPO[datos.tipo ?? gasto.tipo]],
            anterior: { rubro_flujo_id: gasto.rubro_flujo_id, concepto_id: gasto.concepto_id },
          });
          if (clasif) {
            Object.assign(datos, clasif.datos);
            if (clasif.subtipo) datos.subtipo = clasif.subtipo;
            Object.assign(datos, esDePersonal({ tipo: datos.tipo ?? gasto.tipo, clasif })
              ? periodoDeSueldo(req.body)
              : { periodo_tipo: null, quincena: null });
          } else {
            Object.assign(datos, { rubro_flujo_id: null, concepto_id: null, periodo: null, bien_uso_id: null, a_cuenta_impuesto: null });
          }
        } catch (e) {
          if (responderSiClasificacion(res, e)) return;
          throw e;
        }
      }

      // Validación de los campos presentes (update parcial).
      if (!validar(res, [
        [datos.tipo === undefined || enLista(datos.tipo, TIPOS_GASTO), "Tipo de gasto inválido"],
        [datos.forma_pago === undefined || enLista(datos.forma_pago, FORMAS_PAGO), "Forma de pago inválida"],
        [datos.fecha === undefined || esFecha(datos.fecha), "Fecha inválida"],
        [datos.fecha === undefined || !esFecha(datos.fecha) || esFechaNoFutura(datos.fecha), FECHA_FUTURA],
        [datos.descripcion === undefined || String(datos.descripcion).trim().length > 0, "Falta la descripción"],
        [datos.monto_total === undefined || esMonto(datos.monto_total, { permitirCero: true }), "El monto debe ser un número válido"],
        [!pagaConCheques(formaFinal) || !vieneCheques || chequesValidos(chequesData), "Cada cheque necesita número, importe (mayor a 0) y vencimiento válido"],
        [!vieneCheques || chequesDeTercerosValidos(chequesData), CHEQUE_TERCERO_SIN_EMPRESA],
        [!req.body.pagado_por_socio_id || !pagaConCheques(formaFinal), SOCIO_CON_CHEQUES],
        [!req.body.pagado_por_cuenta_id || !pagaConCheques(formaFinal), OTRA_EMPRESA_CON_CHEQUES],
        [!req.body.pagado_por_cuenta_id || !req.body.pagado_por_socio_id, OTRA_EMPRESA_Y_SOCIO],
        [!req.body.pagado_por_cuenta_id || !(contado.monto > 0), OTRA_EMPRESA_Y_CONTADO],
        [!req.body.pagado_por_caja_id || !pagaConCheques(formaFinal), CAJA_CON_CHEQUES],
        [!req.body.pagado_por_caja_id || (!req.body.pagado_por_socio_id && !req.body.pagado_por_cuenta_id), CAJA_Y_OTRO],
        [!req.body.pagado_por_caja_id || !(contado.monto > 0), CAJA_Y_CONTADO],
        [tipoValido(datos.tipo_comprobante), TIPO_INVALIDO],
        [cuitValido(datos.cuit), CUIT_INVALIDO],
        [alicuotaValida(datos.alicuota_iva), ALICUOTA_INVALIDA],
      [noGravadoValido(datos.no_gravado, datos.monto_total !== undefined ? datos.monto_total : gasto.monto_total), NO_GRAVADO_INVALIDO],
        [contado.valido, CONTADO_INVALIDO],
      ])) return;

      // El IVA se recalcula solo si cambió DE VERDAD algo que lo mueve: el
      // tipo, la alícuota o el total. La pantalla de edición manda todos los
      // campos siempre, así que mirar si "vinieron" recalcularía en cada
      // edición — y un gasto ya confirmado contra ARCA perdería el IVA real de
      // la factura por corregirle una coma a la descripción.
      const ivaAntes = {
        tipo: normTipo(gasto.tipo_comprobante),
        alicuota: normAlicuota(gasto.alicuota_iva),
        total: r2Iva(gasto.monto_total),
        noGravado: r2Iva(gasto.no_gravado),
      };
      const tipoParaIva = datos.tipo_comprobante !== undefined ? normTipo(datos.tipo_comprobante) : ivaAntes.tipo;
      const alicuotaParaIva = datos.alicuota_iva !== undefined ? normAlicuota(datos.alicuota_iva) : ivaAntes.alicuota;
      const noGravadoParaIva = datos.no_gravado !== undefined ? r2Iva(datos.no_gravado) : ivaAntes.noGravado;
      // Estos tres los escribe aplicarIva, ya normalizados: que no los pise el
      // update genérico con lo que vino del cliente.
      delete datos.tipo_comprobante;
      delete datos.alicuota_iva;
      delete datos.no_gravado;

      // Auditoría: quién editó (nunca del body del cliente).
      datos.editado_por_id = req.user?.id ?? null;
      datos.moneda = moneda.moneda;
      datos.tipo_cambio = moneda.tipo_cambio;

      // Los archivos nuevos van a Cloudinary antes de tocar la base.
      subidas = await subirArchivos(req.files, req.body.comprobantes_tipos);
      const eliminarIds = parsearIds(req.body.comprobantes_eliminar);
      let aBorrarEnCloudinary = [];

      const result = await sequelize.transaction(async (t) => {
        // Se miran las DOS fechas: la que tenía y la que va a tener. Mover un
        // gasto hacia un mes cerrado lo ensucia igual que editarlo adentro, y
        // sacarlo de uno cerrado le cambia el total a un mes ya informado.
        await verificarPeriodo([gasto.fecha, datos.fecha], t);

        // Si le cambian proveedor o número de factura, no puede chocar con otro.
        // Con facturas cargadas se controla comprobante por comprobante.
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
            },
            t
          );
        }

        await gasto.update(datos, { transaction: t });

        // Las facturas mandan: el gasto queda con la suma y el IVA de ellas.
        // La lista vacía, que la pantalla manda siempre, no es una suma de $ 0:
        // el gasto quedaba en cero hasta casi el final de la corrección, y con
        // eso no se podía editar uno pagado desde la caja de un socio (UOCRA,
        // Obra 515 de MDF), por un socio o por otra empresa, y a un sueldo
        // propio se le borraba el pago sin avisar (28/12/2026).
        let sacaronFacturas = false;
        if (vieneFacturas) {
          const tenia = await FacturaGasto.count({ where: { gasto_id: gasto.id }, transaction: t });
          const resumen = await sincronizarFacturas({ filas: filasFactura, duenio: { gasto_id: gasto.id }, transaction: t });
          if (filasFactura.length) {
            await gasto.update(resumen, { transaction: t });
          } else if (tenia) {
            // Se quitaron todas: se van el número y el IVA que salían de ellas,
            // y el gasto vuelve a valer lo que digan el monto o sus cheques.
            sacaronFacturas = true;
            const { monto_total: _suma, ...sinFacturas } = resumen;
            await gasto.update(sinFacturas, { transaction: t });
          }
        }

        // El reparto se rehace con las facturas que quedaron. Si la pantalla no
        // lo menciona (una edicion de otra cosa), se deja como estaba.
        if (repartoMultiple !== undefined) {
          await gasto.update({ reparto_multiple: repartoMultiple }, { transaction: t });
          const filasReparto = await sincronizarReparto({
            gastoId: gasto.id, facturas: facturasData, repartoMultiple, transaction: t,
          });
          await sincronizarCreditosDelReparto({
            gastoId: gasto.id, filas: filasReparto, fecha: fechaFinal,
            descripcion: datos.descripcion ?? gasto.descripcion,
            usuarioId: req.user?.id ?? null, transaction: t,
          });
          await sincronizarRetirosDelReparto({
            gastoId: gasto.id, filas: filasReparto, fecha: fechaFinal,
            descripcion: datos.descripcion ?? gasto.descripcion, proveedor: datos.proveedor ?? gasto.proveedor,
            usuarioId: req.user?.id ?? null, transaction: t,
          });
        }

        aBorrarEnCloudinary = await guardarComprobantes({
          subidas,
          eliminarIds,
          duenio: { gasto_id: gasto.id },
          usuarioId: req.user?.id,
          transaction: t,
        });

        if (pagaConCheques(formaFinal)) {
          // Guardar los cheques que llegaron (altas, bajas y modificaciones);
          // el monto del gasto se recalcula unas líneas más abajo.
          if (vieneCheques) {
            await sincronizarCheques({
              lista: chequesData,
              duenio: { gasto_id: gasto.id },
              conceptoPorDefecto: conceptoDeGasto(gasto),
              transaction: t,
              permitirDuplicados,
              fisicos: formaFinal === "cheque",
            });
          }
        } else {
          // Dejó de pagarse con echeq: los cheques que tenía ya no corresponden.
          await sincronizarCheques({ lista: [], duenio: { gasto_id: gasto.id }, transaction: t });
        }
        // Cada cheque cancela a su cambio (en pesos, lo que dice): también si
        // cambió el tipo de cambio o la moneda del gasto.
        if (esDolar(moneda.moneda)) await verificarSinChequesCompartidos({ gasto_id: gasto.id }, t);
        await valuarChequesDelGasto({ gasto_id: gasto.id }, gasto, t);

        // El pago de cada parte en el momento acompaña la corrección (cambia,
        // se agrega otra o se va, si la parte desapareció o el gasto dejó de
        // pagarse con cheques).
        if (contado.toca) {
          await sincronizarPagosContado({
            duenio: { gasto_id: gasto.id }, partes: contado.partes, fecha: gasto.fecha,
            usuarioId: req.user?.id ?? null, transaction: t,
          });
        }
        // Y el gasto vuelve a valer sus cheques más lo pagado en el momento.
        if (pagaConCheques(formaFinal)) {
          await recalcularMontoDeGasto(gasto.id, t, { aceptaSaldoAFavor });
          await gasto.reload({ transaction: t });
          // Un cheque ya emitido y debitado que se sumó al gasto: su pago, con el monto ya recalculado.
          await registrarPagosDeChequesDebitados({ gasto_id: gasto.id }, { transaction: t, usuarioId: req.user?.id ?? null });
        } else if (contado.toca) {
          // Sin cheques el monto no se deriva: solo se guarda con qué se pagó.
          const { monto, medio } = resumirContado(await partesContadoDe({ gasto_id: gasto.id }, t));
          await gasto.update({ monto_contado: monto || null, medio_contado: monto ? medio : null }, { transaction: t });
        }

        await sincronizarDeudasDeCheques({
          duenio: { gasto_id: gasto.id }, fecha: gasto.fecha, descripcion: gasto.descripcion,
          usuarioId: req.user?.id ?? null, transaction: t,
        });
        if (req.body.pagado_por_socio_id !== undefined) {
          await sincronizarPagoDeSocio({
            duenio: { gasto_id: gasto.id }, socioId: req.body.pagado_por_socio_id, rendicionId: req.body.rendicion_id, monto: gasto.monto_total,
            fecha: gasto.fecha, forma: gasto.forma_pago, descripcion: gasto.descripcion,
            usuarioId: req.user?.id ?? null, transaction: t,
          });
        }
        if (req.body.pagado_por_cuenta_id !== undefined) {
          await sincronizarPagoDeOtraEmpresa({
            duenio: { gasto_id: gasto.id }, cuentaId: req.body.pagado_por_cuenta_id, monto: gasto.monto_total,
            fecha: gasto.fecha, forma: gasto.forma_pago, descripcion: gasto.descripcion,
            usuarioId: req.user?.id ?? null, transaction: t,
          });
        }
        if (req.body.pagado_por_caja_id !== undefined) {
          await sincronizarPagoDesdeCaja({
            duenio: { gasto_id: gasto.id }, cajaId: req.body.pagado_por_caja_id, monto: gasto.monto_total,
            fecha: gasto.fecha, usuarioId: req.user?.id ?? null, transaction: t,
          });
        }

        // Un sueldo que se pagó al registrarlo: su pago acompaña la corrección.
        await ajustarPagoAlRegistrar({
          duenio: { gasto_id: gasto.id },
          // Si lo pagó otra empresa, la empresa no lo paga al registrarlo.
          corresponde: !pagaConCheques(gasto.forma_pago) && (await esSueldoPropio(gasto, { transaction: t }))
            && !(await cuentaQuePagoElGasto({ gasto_id: gasto.id }, t))
            && !(await cajaQuePagoElGasto({ gasto_id: gasto.id }, t)),
          monto: gasto.monto_total, fecha: gasto.fecha, forma: gasto.forma_pago, transaction: t,
        });
        // Lo que vale: el comprobante (las facturas guardadas, o el monto) más
        // lo pagado de más, si quedó a favor con el proveedor. Mira todo lo
        // pagado: una póliza pagada y anulada después con una nota de crédito
        // por el total deja a favor lo que se había pagado.
        {
          const guardadas = await FacturaGasto.findAll({ where: { gasto_id: gasto.id }, transaction: t });
          if (guardadas.length || !pagaConCheques(gasto.forma_pago)) {
            const base = guardadas.length ? resumenDeGuardadas(guardadas).monto_total : (baseSinCheques ?? baseAnterior);
            await verificarQueNoSePagaDosVeces({ duenio: { gasto_id: gasto.id }, base, contadoAntes, transaction: t });
            await fijarSaldoAFavor({ gasto, campoMonto: "monto_total", duenio: { gasto_id: gasto.id },
              base, acepta: aceptaSaldoAFavor, transaction: t });
          }
        }
        // Recién acá el total es el definitivo (lo recalcularon los
        // cheques, o se le sumó lo que quedó a favor), así que recién acá se puede comparar.
        // Con facturas cargadas el IVA sale de ellas, no de los campos del gasto.
        const cambioIva =
          !filasFactura?.length && !sacaronFacturas && (
            tipoParaIva !== ivaAntes.tipo ||
            r2Iva(gasto.monto_total) !== ivaAntes.total ||
            noGravadoParaIva !== ivaAntes.noGravado ||
            (discriminaIva(tipoParaIva) && alicuotaParaIva !== ivaAntes.alicuota));
        if (cambioIva) await aplicarIva(gasto, tipoParaIva, alicuotaParaIva, t, noGravadoParaIva);
        // El saldo a favor necesita con quién, y no puede quedar en menos de lo
        // que ya se usó (con el proveedor de antes y con el de ahora).
        if (Number(gasto.saldo_a_favor) > 0 && !claveProveedor(gasto)) {
          throw new SaldoAFavorError("Para que la diferencia quede a favor con el proveedor, hace falta el proveedor (o su CUIT).", 400);
        }
        await verificarQueAlcanza([proveedorAntes, gasto].filter(Boolean), t);
        // Un cheque ya debitado al que le corrigieron el importe: su pago lo sigue.
        await ajustarPagosDeChequesDe({ gasto_id: gasto.id }, { transaction: t });
        // La regla de oro, con el monto ya definitivo.
        await verificarQueNoExcede({ gasto_id: gasto.id }, { monto: gasto.monto_total, transaction: t });
        await fijarMontoEnMoneda(gasto, t);

        return Gasto.findByPk(gasto.id, {
          include: [{ model: Cheque, as: "cheques" }, includeFacturas, includeComprobantes, ...includeClasificacion],
          transaction: t,
        });
      });
      // Ya guardado: si algo falla de acá en adelante, los archivos son del gasto y no se borran.
      subidas = [];

      // Recién ahora (commit OK) se borran de Cloudinary los que se quitaron.
      await limpiarEnCloudinary(aBorrarEnCloudinary);

      await anotarProveedor({ nombre: result.proveedor, cuit: result.cuit, esPersonal: result.tipo === "mano_obra" && result.subtipo === "propio" });
      res.json({ ...result.toJSON(), pagado_por_socio_id: await socioQuePagoElGasto({ gasto_id: result.id }), pagado_por_cuenta_id: await cuentaQuePagoElGasto({ gasto_id: result.id }), pagado_por_caja_id: await cajaQuePagoElGasto({ gasto_id: result.id }), rendicion: await rendicionDelGasto({ gasto_id: result.id }) });
    } catch (err) {
      // La actualización falló: descartar lo nuevo y conservar lo que ya estaba.
      await descartarSubidas(subidas);
      if (err instanceof SocioError || err instanceof RendicionError || err instanceof DeudaChequeError || err instanceof OtraEmpresaError || err instanceof CajaError) return res.status(400).json({ message: err.message });
      if (responderSiMoneda(res, err)) return;
      if (responderSiPeriodoCerrado(res, err)) return;
      if (responderSiSaldoAFavor(res, err)) return;
      if (responderSiGastoDuplicado(res, err)) return;
      if (responderSiReparto(res, err)) return;
      if (responderSiDuplicado(res, err)) return;
      if (responderSiReemplazo(res, err)) return;
      if (responderSiExceso(res, err)) return;
      if (responderSiErrorComprobante(res, err)) return;
      console.error(err);
      res.status(500).json({ message: "Error al actualizar gasto" });
    }
  }
);

// DELETE /api/gastos/:id  → por defecto va a la PAPELERA (soft-delete, recuperable).
//   ?permanent=true  → borrado DEFINITIVO (también borra el comprobante de Cloudinary).
router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const permanente = req.query.permanent === "true";
    // paranoid:false para poder borrar definitivamente algo que ya estaba en la papelera.
    const gasto = await Gasto.findByPk(req.params.id, { paranoid: false });
    if (!gasto) return res.status(404).json({ message: "Gasto no encontrado" });

    let aBorrarEnCloudinary = [];

    // Todo-o-nada: cheques + gasto juntos. force:true = definitivo; sin force = papelera.
    await sequelize.transaction(async (t) => {
      // Sacar un gasto de un mes cerrado le cambia el total a un mes informado.
      await verificarPeriodo(gasto.fecha, t, "no se puede borrar un gasto de un mes cerrado");
      // Auditoría: registrar quién lo mandó a la papelera (solo en soft-delete).
      if (!permanente) await gasto.update({ eliminado_por_id: req.user?.id ?? null }, { transaction: t });
      // Lo que el gasto tenía de un cheque que paga varios gastos vuelve a
      // quedar sin asignar en ese cheque: el banco lo debita igual.
      const grupos = await gruposDe({ gasto_id: gasto.id }, { transaction: t, paranoid: false });
      await Cheque.destroy({ where: { gasto_id: gasto.id }, force: permanente, transaction: t });
      await recalcularSobrantes(grupos, { transaction: t });
      // Lo que el gasto generó con un socio o con otra empresa se va con él.
      await quitarMovimientosDeGasto({ gasto_id: gasto.id }, { transaction: t });
      await quitarDeudasDeCheques({ gasto_id: gasto.id }, { transaction: t });
      await quitarDeudasDePagos({ gasto_id: gasto.id }, { transaction: t });
      await quitarCreditosDelReparto({ gasto_id: gasto.id }, { transaction: t });
      // Y sus pagos: si quedaban vivos, el flujo los salteaba sin avisar.
      await quitarPagosDeGasto({ gasto_id: gasto.id }, { transaction: t, permanente });
      // En la papelera los comprobantes se conservan intactos, para poder
      // restaurar el gasto completo. Solo el borrado definitivo se los lleva.
      if (permanente) aBorrarEnCloudinary = await borrarComprobantesDe({ gasto_id: gasto.id }, t);
      await gasto.destroy({ force: permanente, transaction: t });
      // Si dejó un saldo a favor que ya se usó, primero hay que deshacer el uso.
      if (Number(gasto.saldo_a_favor) > 0) await verificarQueAlcanza([gasto], t);
    });

    await limpiarEnCloudinary(aBorrarEnCloudinary);

    res.json({ message: permanente ? "Gasto eliminado definitivamente" : "Gasto enviado a la papelera" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiSaldoAFavor(res, err)) return;
    if (responderSiDeudaConDevoluciones(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al eliminar gasto" });
  }
});

// PUT /api/gastos/:id/restaurar — saca un gasto de la papelera. Solo admin.
router.put("/:id/restaurar", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const gasto = await Gasto.findByPk(req.params.id, { paranoid: false });
    if (!gasto) return res.status(404).json({ message: "Gasto no encontrado" });
    if (!gasto.deletedAt) return res.status(400).json({ message: "El gasto no está en la papelera" });

    await sequelize.transaction(async (t) => {
      // Volver a poner un gasto en un mes cerrado le cambia el total informado,
      // igual que sacarlo.
      await verificarPeriodo(gasto.fecha, t, "no se puede restaurar un gasto de un mes cerrado");
      // Solo lo que se fue con el gasto: no lo que se borró antes al editarlo.
      const conElGasto = { gasto_id: gasto.id, deletedAt: borradoConElGasto(gasto) };
      await gasto.restore({ transaction: t });
      await gasto.update({ eliminado_por_id: null }, { transaction: t });
      await Cheque.restore({ where: conElGasto, transaction: t });
      await recalcularSobrantes(await gruposDe({ gasto_id: gasto.id }, { transaction: t }), { transaction: t });
      await restaurarMovimientosDeGasto(conElGasto, { transaction: t });
      await restaurarDeudasDeCheques(conElGasto, { transaction: t });
      await restaurarDeudasDePagos(conElGasto, { transaction: t });
      await restaurarCreditosDelReparto(conElGasto, { transaction: t });
      // Vuelven los pagos que se fueron con él, y el saldo a favor que usaban.
      const { usosSaldoAFavor } = await restaurarPagosDeGasto({ gasto_id: gasto.id }, { transaction: t });
      if (usosSaldoAFavor) await verificarQueAlcanza([gasto], t);
      await verificarCajasDelGasto({ gasto_id: gasto.id }, { transaction: t });
    });

    const result = await Gasto.findByPk(gasto.id, { include: [{ model: Cheque, as: "cheques" }, includeFacturas, includeComprobantes] });
    res.json({ message: "Gasto restaurado", gasto: result });
  } catch (err) {
    if (err instanceof CajaError) return res.status(400).json({ message: err.message });
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiSaldoAFavor(res, err)) return;
    if (responderSiPagoDeGasto(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al restaurar el gasto" });
  }
});

export default router;