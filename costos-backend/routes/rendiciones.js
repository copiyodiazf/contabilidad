// Rendiciones de caja: el folio de gastos que pagó un socio y el cheque (o la
// transferencia) con que la empresa se lo devuelve. La explicación de por qué
// es así y no un ingreso de "caja chica" está en utils/rendiciones.js.
//
//   GET    /api/rendiciones?socio_id=&estado=     el listado, con sus totales
//   GET    /api/rendiciones/abiertas?socio_id=    las que se pueden elegir en un gasto
//   GET    /api/rendiciones/:id                   el detalle: gastos y pagos
//   POST   /api/rendiciones                       { socio_id, numero, desde, hasta, observaciones? }
//   PUT    /api/rendiciones/:id                   { numero?, desde?, hasta?, observaciones? }
//   DELETE /api/rendiciones/:id                   solo si está vacía
//   POST   /api/rendiciones/:id/pagos             pagarla (o pagar lo que faltaba): cheque, echeq o transferencia
//   DELETE /api/rendiciones/:id/pagos/:movId      sacar un pago cargado por error (un cheque, si no se debitó)
// (/cheques es el nombre de antes de la transferencia: sigue andando.)

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import RendicionCaja from "../models/RendicionCaja.js";
import Socio from "../models/Socio.js";
import MovimientoSocio, { GASTO_PAGADO } from "../models/MovimientoSocio.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Obra from "../models/Obra.js";
import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import Cheque from "../models/Cheque.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, esMonto, enLista, soloCampos } from "../utils/validacion.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { hoyArgentina } from "../utils/fechas.js";
import { resumirRendiciones, resumenDe, proximoNumero, ESTADOS_RENDICION } from "../utils/rendiciones.js";
import { reglas, datosCheque, sincronizarChequeSocio, ChequeDuplicado, ChequeSocioError } from "./socios.js";
import { ChequeraError } from "../utils/chequeras.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const titulo = (r) => `Rendición de caja N° ${r.numero}`;

const numeroRepetido = (n) => `Ya existe la rendición de caja N° ${n}: poné otro número.`;

// El período de la rendición: desde y hasta, en ese orden.
const reglasPeriodo = (desde, hasta) => [
  [esFecha(desde), "Falta el período: la fecha desde."],
  [esFecha(hasta), "Falta el período: la fecha hasta."],
  [!esFecha(desde) || !esFecha(hasta) || String(desde) <= String(hasta), "El período está al revés: la fecha desde es posterior a la hasta."],
];

function responderError(res, e, texto) {
  if (responderSiPeriodoCerrado(res, e)) return;
  if (e instanceof ChequeDuplicado) return res.status(409).json({ message: e.message, codigo: "CHEQUE_DUPLICADO" });
  if (e instanceof ChequeSocioError) return res.status(400).json({ message: e.message });
  if (e instanceof ChequeraError) return res.status(400).json({ message: e.message, codigo: e.codigo });
  console.error(texto, e);
  res.status(500).json({ message: texto });
}

async function listar(where) {
  const rendiciones = await RendicionCaja.findAll({
    where, include: [{ model: Socio, as: "socio", attributes: ["id", "nombre"] }], order: [["numero", "DESC"]],
  });
  const resumenes = await resumirRendiciones(rendiciones.map((r) => r.id));
  return rendiciones.map((r) => ({ ...r.toJSON(), ...resumenes.get(r.id) }));
}

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const where = {};
    if (req.query.socio_id) where.socio_id = Number(req.query.socio_id);
    let lista = await listar(where);
    if (enLista(req.query.estado, Object.keys(ESTADOS_RENDICION))) lista = lista.filter((r) => r.estado === req.query.estado);
    res.json({ rendiciones: lista, proximo_numero: await proximoNumero() });
  } catch (e) {
    responderError(res, e, "Error al obtener las rendiciones de caja");
  }
});

// Para el formulario del gasto: solo las abiertas del socio. Una con cheque
// ya no se ofrece, porque el cheque se hizo por lo que había en el folio.
router.get("/abiertas", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const socioId = Number(req.query.socio_id);
    const lista = socioId ? (await listar({ socio_id: socioId })).filter((r) => r.estado === "abierta") : [];
    res.json({ rendiciones: lista.sort((a, b) => a.numero - b.numero), proximo_numero: await proximoNumero() });
  } catch (e) {
    responderError(res, e, "Error al obtener las rendiciones de caja");
  }
});

router.get("/:id", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const rendicion = await RendicionCaja.findByPk(req.params.id, {
      include: [{ model: Socio, as: "socio", attributes: ["id", "nombre", "cuit"] }],
    });
    if (!rendicion) return res.status(404).json({ message: "La rendición de caja no existe" });

    // Los gastos del folio, con lo que la contadora necesita ver (y el PDF lleva).
    const movs = await MovimientoSocio.findAll({ where: { rendicion_id: rendicion.id, tipo: GASTO_PAGADO } });
    const clasif = [
      { model: RubroFlujo, as: "rubroFlujo", required: false, attributes: ["nombre"] },
      { model: ConceptoGasto, as: "concepto", required: false, attributes: ["nombre"] },
    ];
    const gIds = movs.map((m) => m.gasto_id).filter(Boolean);
    const aIds = movs.map((m) => m.gasto_admin_id).filter(Boolean);
    const gastos = gIds.length ? await Gasto.findAll({ where: { id: { [Op.in]: gIds } }, include: [{ model: Obra, as: "obra", attributes: ["nombre"] }, ...clasif] }) : [];
    const admins = aIds.length ? await GastoAdministrativo.findAll({ where: { id: { [Op.in]: aIds } }, include: clasif }) : [];

    const porGasto = new Map();
    for (const m of movs) {
      const g = m.gasto_id ? gastos.find((x) => x.id === m.gasto_id) : admins.find((x) => x.id === m.gasto_admin_id);
      if (!g) continue;
      const clave = m.gasto_id ? `g${g.id}` : `a${g.id}`;
      const fila = porGasto.get(clave) || {
        gasto_id: m.gasto_id || null, gasto_admin_id: m.gasto_admin_id || null,
        fecha: g.fecha, proveedor: g.proveedor, cuit: g.cuit,
        comprobante: [g.tipo_comprobante, g.nro_comprobante].filter(Boolean).join(" ") || null,
        descripcion: g.descripcion,
        rubro: [g.rubroFlujo?.nombre, g.concepto?.nombre].filter(Boolean).join(" — ") || null,
        destino: m.gasto_id ? (g.obra?.nombre || "Obra") : "Casa central",
        importe: 0,
      };
      fila.importe = r2(fila.importe + Number(m.importe));
      porGasto.set(clave, fila);
    }
    const lista = [...porGasto.values()].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    // Un gasto con fecha fuera del período no se rechaza (la fecha puede ser
    // la de la factura), pero se marca para que se vea.
    const d0 = String(rendicion.desde || "").slice(0, 10), d1 = String(rendicion.hasta || "").slice(0, 10);
    for (const g of lista) {
      const f = String(g.fecha).slice(0, 10);
      g.fuera_de_periodo = !!(d0 && d1 && (f < d0 || f > d1));
    }
    res.json({ ...rendicion.toJSON(), ...(await resumenDe(rendicion.id)), gastos: lista });
  } catch (e) {
    responderError(res, e, "Error al obtener la rendición de caja");
  }
});

router.post("/", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const socio = req.body.socio_id ? await Socio.findByPk(Number(req.body.socio_id)) : null;
    const fecha = hoyArgentina();
    const { desde, hasta } = req.body;
    // El número lo pone la contadora: ya había rendiciones numeradas antes del
    // sistema y hay que seguir esa numeración. La pantalla propone el siguiente.
    const numero = Number(req.body.numero);
    if (!validar(res, [
      [!!socio, "Elegí el socio que rinde."],
      [Number.isInteger(numero) && numero > 0, "Falta el número de la rendición."],
      ...reglasPeriodo(desde, hasta),
    ])) return;
    if (await RendicionCaja.findOne({ where: { numero } })) return res.status(409).json({ message: numeroRepetido(numero) });
    const rendicion = await RendicionCaja.create({
      numero, socio_id: socio.id, fecha, desde, hasta,
      observaciones: req.body.observaciones ? String(req.body.observaciones).slice(0, 300) : null,
      creado_por_id: req.user?.id ?? null,
    });
    res.status(201).json({ ...rendicion.toJSON(), ...(await resumenDe(rendicion.id)) });
  } catch (e) {
    responderError(res, e, "Error al crear la rendición de caja");
  }
});

router.put("/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const rendicion = await RendicionCaja.findByPk(req.params.id);
    if (!rendicion) return res.status(404).json({ message: "La rendición de caja no existe" });
    const d = soloCampos(req.body, ["numero", "desde", "hasta", "observaciones"]);
    if (d.numero !== undefined) {
      d.numero = Number(d.numero);
      if (!validar(res, [[Number.isInteger(d.numero) && d.numero > 0, "El número de la rendición es inválido."]])) return;
      const otra = await RendicionCaja.findOne({ where: { numero: d.numero } });
      if (otra && otra.id !== rendicion.id) return res.status(409).json({ message: numeroRepetido(d.numero) });
    }
    if ((d.desde !== undefined || d.hasta !== undefined)
      && !validar(res, reglasPeriodo(d.desde ?? rendicion.desde, d.hasta ?? rendicion.hasta))) return;
    if (d.observaciones !== undefined) d.observaciones = d.observaciones ? String(d.observaciones).slice(0, 300) : null;
    await rendicion.update(d);
    res.json({ ...rendicion.toJSON(), ...(await resumenDe(rendicion.id)) });
  } catch (e) {
    responderError(res, e, "Error al actualizar la rendición de caja");
  }
});

router.delete("/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const rendicion = await RendicionCaja.findByPk(req.params.id);
    if (!rendicion) return res.status(404).json({ message: "La rendición de caja no existe" });
    const usada = await MovimientoSocio.count({ where: { rendicion_id: rendicion.id } });
    if (usada) {
      return res.status(400).json({
        message: `La ${titulo(rendicion)} tiene gastos o pagos. Para borrarla, primero sacá los gastos (desde cada gasto) y los pagos.`,
      });
    }
    await rendicion.destroy();
    res.json({ message: "Eliminada" });
  } catch (e) {
    responderError(res, e, "Error al eliminar la rendición de caja");
  }
});

// Las formas con que se le devuelve al socio. El cheque sale de la caja cuando
// se debita; la transferencia, en su fecha.
const FORMAS_PAGO_RENDICION = ["cheque", "echeq", "transferencia"];

// Pagarla. También sirve para pagar lo que faltaba si el primer pago no
// alcanzó: la empresa todavía le debe al socio.
router.post(["/:id/pagos", "/:id/cheques"], authMiddleware, adminUOperador, async (req, res) => {
  try {
    const rendicion = await RendicionCaja.findByPk(req.params.id, { include: [{ model: Socio, as: "socio" }] });
    if (!rendicion) return res.status(404).json({ message: "La rendición de caja no existe" });
    const antes = await resumenDe(rendicion.id);
    if (!validar(res, [
      [antes.total_gastos > 0, "La rendición no tiene gastos: primero cargá los gastos del folio, cada uno con \"lo pagó el socio\" y esta rendición."],
      [antes.estado === "abierta" || antes.diferencia > 0,
        `La ${titulo(rendicion)} ya está cubierta por lo que se le pagó: no se le debe nada al socio.`],
    ])) return;

    const forma = req.body.forma || "cheque";
    const conCheque = forma === "cheque" || forma === "echeq";
    // La fecha de la transferencia es la del día que salió la plata; la del
    // cheque, la de emisión.
    const fecha = (conCheque ? req.body.fecha_emision : req.body.fecha) || hoyArgentina();
    const b = {
      socio_id: rendicion.socio_id, tipo: "reintegro", fecha, importe: req.body.importe, forma,
      cheque: {
        numero: req.body.numero, banco: req.body.banco || null, cuenta_bancaria_id: req.body.cuenta_bancaria_id || null,
        fecha_emision: fecha, fecha_vencimiento: req.body.fecha_vencimiento,
        // Si ya se debitó cuando se carga, entra debitado (como en Socios).
        fecha_cobro: req.body.fecha_cobro || null,
      },
      concepto_cheque: `${titulo(rendicion)} — ${rendicion.socio?.nombre || "socio"}`,
      observaciones_cheque: titulo(rendicion),
    };
    if (!validar(res, [
      [enLista(forma, FORMAS_PAGO_RENDICION), "La rendición se paga con cheque, echeq o transferencia."],
      [esMonto(b.importe), `El importe ${conCheque ? "del cheque" : "de la transferencia"} tiene que ser mayor a 0.`],
      ...reglas(b, rendicion.socio),
    ])) return;

    await sequelize.transaction(async (t) => {
      await verificarPeriodo(b.fecha, t);
      const mov = await MovimientoSocio.create({
        socio_id: rendicion.socio_id, tipo: "reintegro", fecha: b.fecha, importe: r2(b.importe), forma,
        descripcion: titulo(rendicion), ...datosCheque(b), rendicion_id: rendicion.id,
        // El número de operación de la transferencia, para encontrarla en el extracto.
        referencia: !conCheque && req.body.referencia ? String(req.body.referencia).trim().slice(0, 100) || null : null,
        creado_por_id: req.user?.id ?? null,
      }, { transaction: t });
      if (conCheque) {
        const permitir = req.body.permitir_duplicado === true || String(req.body.permitir_duplicado) === "true";
        await sincronizarChequeSocio(mov, b, rendicion.socio, { permitirDuplicado: permitir, transaction: t });
      }
    });
    const despues = await resumenDe(rendicion.id);
    res.status(201).json({ ...rendicion.toJSON(), ...despues });
  } catch (e) {
    responderError(res, e, "Error al registrar el pago de la rendición");
  }
});

// Sacar un pago cargado por error. Un cheque debitado no: esa plata ya salió.
// La transferencia sí (si su mes no está cerrado): no hay débito que la marque.
router.delete(["/:id/pagos/:movId", "/:id/cheques/:movId"], authMiddleware, adminUOperador, async (req, res) => {
  try {
    const mov = await MovimientoSocio.findOne({ where: { id: req.params.movId, rendicion_id: req.params.id, tipo: "reintegro" } });
    if (!mov) return res.status(404).json({ message: "Ese pago no es de esta rendición" });
    const cheques = await Cheque.findAll({ where: { movimiento_socio_id: mov.id } });
    if (cheques.some((c) => c.estado === "pagado")) {
      return res.status(400).json({ message: "El cheque ya se debitó: esa plata salió. Si fue un error, primero volvelo a pendiente en Cheques." });
    }
    await sequelize.transaction(async (t) => {
      await verificarPeriodo(mov.fecha, t);
      await Cheque.destroy({ where: { movimiento_socio_id: mov.id }, transaction: t });
      await mov.destroy({ transaction: t });
    });
    res.json(await resumenDe(Number(req.params.id)));
  } catch (e) {
    responderError(res, e, "Error al sacar el pago de la rendición");
  }
});

export default router;
