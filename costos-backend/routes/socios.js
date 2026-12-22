// Socios: sus retiros, aportes, los gastos de la empresa que pagaron de su
// bolsillo y los reintegros que se les hacen.
//
// No son gastos: no suman al costo ni se prorratean. Se llevan en la cuenta
// de cada socio, con su saldo:
//   saldo = préstamos (aportes) + gastos pagados − reintegros − préstamos al socio
//   positivo → la empresa le debe al socio
//   negativo → se le reintegró de más, o él le debe a la empresa lo que ella
//              le prestó (hoy sale de la caja de un socio: utils/cajas.js)
// Los RETIROS no restan del saldo: son a cuenta de futuras utilidades y se
// llevan aparte (lo definió un socio). Antes restaban, y un socio que había
// prestado y retirado aparecía "debiéndole" a la empresa lo que en realidad
// eran adelantos de utilidades.
//
// Acá van solo personas. Una empresa (MDF, Falube, una UTE) va en Deudas y
// créditos con otras empresas: en Falube habían quedado MDF y Falube
// Construcciones cargadas como socios.
//
//   GET  /api/socios                         con totales y saldo
//   POST /api/socios            PUT /:id
//   GET  /api/socios/movimientos?socio_id=&tipo=&desde=&hasta=
//   POST /api/socios/movimientos   PUT /movimientos/:id   DELETE /movimientos/:id

import express from "express";
import { Op } from "sequelize";
import Socio from "../models/Socio.js";
import MovimientoSocio, { TIPOS_MOVIMIENTO_SOCIO, FORMAS_MOVIMIENTO_SOCIO, GASTO_PAGADO, PRESTAMO_AL_SOCIO, EN_ESPECIE } from "../models/MovimientoSocio.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Obra from "../models/Obra.js";
import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, esFechaNoFutura, esMonto, enLista, soloCampos } from "../utils/validacion.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { sequelize } from "../database.js";
import Cheque from "../models/Cheque.js";
import { buscarDuplicado } from "../utils/cheques.js";
import { verificarNumeroDeChequera, ChequeraError } from "../utils/chequeras.js";
import { normalizarCuit } from "../utils/validacion.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import { normNombre } from "./cuentasRelacionadas.js";
import { listarCajas, cajaParaPagar, sacarDeCaja, responderSiCaja } from "../utils/cajas.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);
const soloAdmin = hasRole([ROLES.ADMIN]);
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

export function totalesDeSocio(movimientos) {
  const t = { retiros: 0, aportes: 0, reintegros: 0, gastos_pagados: 0, prestamos_al_socio: 0 };
  for (const m of movimientos) {
    if (m.tipo === "retiro") t.retiros += Number(m.importe);
    if (m.tipo === "aporte") t.aportes += Number(m.importe);
    if (m.tipo === "reintegro") t.reintegros += Number(m.importe);
    if (m.tipo === GASTO_PAGADO) t.gastos_pagados += Number(m.importe);
    if (m.tipo === PRESTAMO_AL_SOCIO) t.prestamos_al_socio += Number(m.importe);
  }
  return {
    retiros: r2(t.retiros), aportes: r2(t.aportes), reintegros: r2(t.reintegros),
    gastos_pagados: r2(t.gastos_pagados), prestamos_al_socio: r2(t.prestamos_al_socio),
    saldo: r2(t.aportes + t.gastos_pagados - t.reintegros - t.prestamos_al_socio),
  };
}

// ¿Es una empresa y no una persona? Por el CUIT (los de personas empiezan
// con 20, 23, 24 o 27; los de sociedades con 30, 33 o 34), por la forma
// societaria en el nombre, o porque ya es una cuenta de otra empresa.
export async function esEmpresa(nombre, cuit) {
  const c = normalizarCuit(cuit || "");
  if (/^3[034]\d{9}$/.test(c)) return "Ese CUIT es de una empresa";
  if (/\b(s\.?\s?r\.?\s?l|s\.?\s?a\.?\s?s?|s\.?\s?a\.?\s?u|ute)\.?$/i.test(String(nombre || "").trim())) return "Ese nombre es de una empresa";
  const cuentas = await CuentaRelacionada.findAll({ attributes: ["nombre"] });
  if (cuentas.some((x) => normNombre(x.nombre) === normNombre(nombre))) return "Esa empresa ya está en Deudas y créditos con otras empresas";
  return null;
}
const MSJ_EMPRESA = (motivo) =>
  `${motivo}: en Socios van solo personas. Lo que se presta o se debe con otra empresa se registra en Dinero → Deudas y créditos con otras empresas.`;

// ── Socios ───────────────────────────────────────────────────────────────
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const socios = await Socio.findAll({ order: [["activo", "DESC"], ["nombre", "ASC"]] });
    const movimientos = await MovimientoSocio.findAll({ attributes: ["socio_id", "tipo", "importe"] });
    // La plata de la empresa que tiene en su caja (utils/cajas.js): no es deuda
    // ni a su favor, pero se muestra con él.
    const cajas = await listarCajas();
    const lista = socios.map((s) => {
      const suyos = movimientos.filter((m) => m.socio_id === s.id);
      const suyas = cajas.filter((c) => c.socio_id === s.id && (c.activa || Math.abs(c.saldo) > 0.005));
      return {
        ...s.toJSON(), ...totalesDeSocio(suyos), movimientos: suyos.length,
        en_caja: Math.round(suyas.reduce((t, c) => t + c.saldo, 0) * 100) / 100, caja_id: suyas[0]?.id || null,
      };
    });
    res.json({ socios: lista, totales: totalesDeSocio(movimientos) });
  } catch (e) {
    console.error("Error obteniendo los socios:", e);
    res.status(500).json({ message: "Error al obtener los socios" });
  }
});

router.post("/", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const nombre = String(req.body.nombre || "").trim();
    if (!validar(res, [[nombre.length > 1, "Falta el nombre del socio."]])) return;
    if (await Socio.findOne({ where: { nombre } })) return res.status(409).json({ message: `Ya existe el socio "${nombre}".` });
    const empresa = await esEmpresa(nombre, req.body.cuit);
    if (empresa) return res.status(400).json({ message: MSJ_EMPRESA(empresa) });
    const socio = await Socio.create({ nombre, cuit: req.body.cuit || null, observaciones: req.body.observaciones || null });
    res.status(201).json(socio);
  } catch (e) {
    console.error("Error creando el socio:", e);
    res.status(500).json({ message: "Error al crear el socio" });
  }
});

router.put("/:id",authMiddleware, adminUOperador, async (req, res) => {
  try {
    const socio = await Socio.findByPk(req.params.id);
    if (!socio) return res.status(404).json({ message: "El socio no existe" });
    const d = soloCampos(req.body, ["nombre", "cuit", "activo", "observaciones"]);
    if (d.nombre !== undefined) d.nombre = String(d.nombre).trim();
    if (!validar(res, [[d.nombre === undefined || d.nombre.length > 1, "Falta el nombre del socio."]])) return;
    if (d.activo !== undefined) d.activo = d.activo === true || d.activo === "true";
    // Corregir el nombre o el CUIT no puede convertirlo en una empresa.
    if (d.nombre !== undefined || d.cuit !== undefined) {
      const empresa = await esEmpresa(d.nombre ?? socio.nombre, d.cuit ?? socio.cuit);
      if (empresa && d.activo !== false) return res.status(400).json({ message: MSJ_EMPRESA(empresa) });
    }
    await socio.update(d);
    res.json(socio);
  } catch (e) {
    console.error("Error actualizando el socio:", e);
    res.status(500).json({ message: "Error al actualizar el socio" });
  }
});

// ── Movimientos ──────────────────────────────────────────────────────────
const incluir = [
  { model: Socio, as: "socio", attributes: ["id", "nombre"] },
  { association: "creadoPor", attributes: ["id", "nombre"], required: false },
  { model: Cheque, as: "cheque", required: false, where: { estado: { [Op.ne]: "rechazado" } }, attributes: ["id", "numero", "estado", "fecha_pago", "fecha_vencimiento", "cuenta_bancaria_id"] },
  // Todos sus cheques (un retiro puede salir en varios).
  { model: Cheque, as: "cheques", required: false, separate: true, where: { estado: { [Op.ne]: "rechazado" } }, order: [["id", "ASC"]],
    attributes: ["id", "movimiento_socio_id", "numero", "banco", "cuenta_bancaria_id", "importe", "estado", "fecha_emision", "fecha_pago", "fecha_vencimiento"] },
  { association: "rendicion", required: false, attributes: ["id", "numero"] },
  { association: "caja", required: false, attributes: ["id", "nombre"], paranoid: false },
];

// Lo que salió de la caja de un socio se corrige desde la caja: ahí se revisa que alcance.
const DESDE_LA_CAJA = "Salió de la caja de un socio: se corrige o se borra desde Dinero → Cajas de socios.";
// El material que se llevó un socio de una compra: lo arma el gasto (la factura
// que va a "Retiro de socio") y se corrige ahí. Ver utils/repartoGasto.js.
const DESDE_EL_GASTO = "Es material que se llevó el socio de una compra: se corrige o se saca desde ese gasto, en la factura que va a su retiro.";

router.get("/movimientos", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const where = {};
    if (req.query.socio_id) where.socio_id = Number(req.query.socio_id);
    if (enLista(req.query.tipo, [...TIPOS_MOVIMIENTO_SOCIO, GASTO_PAGADO, PRESTAMO_AL_SOCIO])) where.tipo = req.query.tipo;
    if (esFecha(req.query.desde) || esFecha(req.query.hasta)) {
      where.fecha = {};
      if (esFecha(req.query.desde)) where.fecha[Op.gte] = req.query.desde;
      if (esFecha(req.query.hasta)) where.fecha[Op.lte] = req.query.hasta;
    }
    const movimientos = await MovimientoSocio.findAll({ where, include: incluir, order: [["fecha", "DESC"], ["id", "DESC"]] });
    // De qué gasto es cada "gasto pagado": descripción, proveedor y destino.
    const gIds = movimientos.map((m) => m.gasto_id).filter(Boolean);
    const aIds = movimientos.map((m) => m.gasto_admin_id).filter(Boolean);
    const gastos = gIds.length ? await Gasto.findAll({ where: { id: { [Op.in]: gIds } }, include: [{ model: Obra, as: "obra", attributes: ["nombre"] }], paranoid: false }) : [];
    const admins = aIds.length ? await GastoAdministrativo.findAll({ where: { id: { [Op.in]: aIds } }, paranoid: false }) : [];
    res.json({
      movimientos: movimientos.map((m) => {
        const j = m.toJSON();
        const g = m.gasto_id ? gastos.find((x) => x.id === m.gasto_id) : m.gasto_admin_id ? admins.find((x) => x.id === m.gasto_admin_id) : null;
        if (g) {
          j.gasto = {
            descripcion: g.descripcion, proveedor: g.proveedor, nro_comprobante: g.nro_comprobante,
            destino: m.gasto_id ? (g.obra?.nombre || "Obra") : "Casa central",
          };
        }
        return j;
      }),
      totales: totalesDeSocio(movimientos),
    });
  } catch (e) {
    console.error("Error obteniendo los movimientos:", e);
    res.status(500).json({ message: "Error al obtener los movimientos" });
  }
});

// Si vino desde Gastos con un rubro de socios, el tipo sale del rubro.
async function tipoDesdeRubro(b) {
  if (!b.rubro_flujo_id) return { tipo: b.tipo };
  const rubro = await RubroFlujo.findByPk(Number(b.rubro_flujo_id));
  if (!rubro || rubro.destino !== "socio") return { error: "Ese rubro no es de socios." };
  let concepto = null;
  if (b.concepto_id) {
    concepto = await ConceptoGasto.findOne({ where: { id: Number(b.concepto_id), rubro_id: rubro.id } });
    if (!concepto) return { error: "El concepto no es de ese rubro." };
  }
  return { tipo: rubro.movimiento_socio, rubro, concepto };
}

const conCheque = (forma) => forma === "cheque" || forma === "echeq";
// Retiro y reintegro: sale plata, el cheque lo emite la empresa.
const emiteCheque = (b) => conCheque(b.forma) && b.tipo !== "aporte";

// Un retiro o un reintegro puede salir en VARIOS cheques (pedido de Falube,
// 16/12/2026): vienen en `cheques`, cada uno con su importe, y entre todos
// suman el movimiento. Sin `cheques`, es uno solo (`cheque`) por el importe del
// movimiento, como siempre (las rendiciones de caja siguen así).
const varios = (b) => Array.isArray(b.cheques) && b.cheques.length > 0;
const centavos = (n) => Math.round(Number(n || 0) * 100);

export function reglas(b, socio) {
  const ch = varios(b) ? (b.cheques[0] || {}) : (b.cheque || {});
  const lista = varios(b) ? b.cheques : [];
  const suma = lista.reduce((t, x) => t + centavos(x?.importe), 0);
  const repetido = lista.map((x) => String(x?.numero || "").trim().replace(/^0+/, "")).find((n, i, a) => n && a.indexOf(n) !== i);
  return [
    [!!socio, "Elegí el socio."],
    [enLista(b.tipo, TIPOS_MOVIMIENTO_SOCIO), "Tipo inválido: retiro, aporte o reintegro."],
    [esFecha(b.fecha), "Fecha inválida."],
    [!esFecha(b.fecha) || esFechaNoFutura(b.fecha), "La fecha no puede ser posterior a hoy."],
    [esMonto(b.importe), "El importe tiene que ser mayor a 0."],
    [enLista(b.forma, FORMAS_MOVIMIENTO_SOCIO), "Forma inválida."],
    [!conCheque(b.forma) || String(ch.numero || "").trim().length > 0, "Falta el número del cheque."],
    [!conCheque(b.forma) || esFecha(ch.fecha_vencimiento), "Falta la fecha de vencimiento del cheque."],
    [!conCheque(b.forma) || !ch.fecha_emision || esFecha(ch.fecha_emision), "La fecha de emisión del cheque es inválida."],
    [!conCheque(b.forma) || !ch.fecha_cobro || (esFecha(ch.fecha_cobro) && esFechaNoFutura(ch.fecha_cobro)),
      "La fecha de cobro del cheque es inválida o futura."],
    // Varios cheques: solo los que emite la empresa (retiro o reintegro).
    [!varios(b) || emiteCheque(b), "Un préstamo del socio se registra con un solo cheque."],
    [!varios(b) || lista.every((x) => String(x?.numero || "").trim()), "A uno de los cheques le falta el número."],
    [!varios(b) || lista.every((x) => esFecha(x?.fecha_vencimiento)), "A uno de los cheques le falta la fecha de vencimiento."],
    [!varios(b) || lista.every((x) => !x?.fecha_emision || esFecha(x.fecha_emision)), "La fecha de emisión de un cheque es inválida."],
    [!varios(b) || lista.every((x) => !x?.fecha_cobro || (esFecha(x.fecha_cobro) && esFechaNoFutura(x.fecha_cobro))), "La fecha de débito de un cheque es inválida o futura."],
    [!varios(b) || lista.every((x) => centavos(x?.importe) > 0), "Cada cheque tiene que tener su importe, mayor a 0."],
    [!varios(b) || !repetido, `El cheque N° ${repetido} está dos veces.`],
    [!varios(b) || suma === centavos(b.importe),
      `Los cheques suman $${(suma / 100).toLocaleString("es-AR", { minimumFractionDigits: 2 })} y el movimiento es de $${Number(b.importe || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 })}: tienen que dar lo mismo.`],
  ];
}

// Los datos del cheque que se guardan en el movimiento (null si no va con cheque).
export function datosCheque(b) {
  // Con varios cheques, el movimiento guarda los datos del primero (los demás viven en Cheques).
  const ch = varios(b) ? b.cheques[0] : (b.cheque || {});
  const si = conCheque(b.forma);
  return {
    cheque_numero: si ? String(ch.numero).trim() : null,
    cheque_banco: si ? (ch.banco || null) : null,
    cheque_fecha_emision: si ? (ch.fecha_emision || null) : null,
    cheque_fecha_vencimiento: si ? ch.fecha_vencimiento : null,
    cheque_fecha_cobro: si ? (ch.fecha_cobro || null) : null,
  };
}

export class ChequeDuplicado extends Error {}
// Un cheque que no se puede cambiar desde acá (ya se debitó, o ya no es de este movimiento).
export class ChequeSocioError extends Error {}

/**
 * Deja el cheque de Cheques como corresponde al movimiento: lo crea si la
 * empresa lo emite, lo actualiza si ya estaba y lo borra si dejó de ir con
 * cheque (o pasó a ser un aporte). Lo cobrado se respeta: eso lo marca Cheques.
 */
export async function sincronizarChequeSocio(mov, b, socio, { permitirDuplicado, transaction }) {
  // Los vigentes: un rechazado (y reemplazado) queda como historia.
  const existentes = await Cheque.findAll({
    where: { movimiento_socio_id: mov.id, estado: { [Op.ne]: "rechazado" } }, order: [["id", "ASC"]], transaction,
  });
  if (!emiteCheque(b)) {
    for (const e of existentes) await e.destroy({ transaction });
    return;
  }
  // Uno solo (como siempre): es el último que tenía, por el importe del movimiento.
  const lista = varios(b)
    ? b.cheques.map((ch) => ({ ...ch, importe: r2(ch.importe) }))
    : [{ ...(b.cheque || {}), id: existentes[existentes.length - 1]?.id, importe: r2(b.importe) }];
  const usados = new Set();
  for (const ch of lista) {
    const existente = ch.id ? existentes.find((e) => e.id === Number(ch.id)) : null;
    if (ch.id && !existente) throw new ChequeSocioError("Uno de los cheques ya no es de este movimiento: actualizá la pantalla.");
    if (existente) usados.add(existente.id);
    if (existente?.estado === "pagado" && r2(existente.importe) !== r2(ch.importe)) {
      throw new ChequeSocioError(`El cheque N° ${existente.numero} ya se debitó: no se le cambia el importe. Si fue un error, primero volvelo a pendiente en Cheques.`);
    }
    if (!permitirDuplicado) {
      const dup = await buscarDuplicado({ numero: ch.numero, banco: ch.banco, excluirId: existente?.id }, transaction);
      if (dup) {
        throw new ChequeDuplicado(
          `Ya hay un cheque N° ${ch.numero}${ch.banco ? ` del banco ${ch.banco}` : ""} cargado en el sistema. ` +
          "Si es otro cheque con el mismo número, confirmá para cargarlo igual."
        );
      }
    }
    // Cheque físico nuevo, o con otro número o cuenta: de una chequera habilitada.
    if (b.forma === "cheque" && (!existente || String(existente.numero).trim() !== String(ch.numero).trim() ||
        Number(existente.cuenta_bancaria_id || 0) !== Number(ch.cuenta_bancaria_id || 0))) {
      await verificarNumeroDeChequera({ numero: ch.numero, banco: ch.banco, cuenta_bancaria_id: ch.cuenta_bancaria_id }, transaction);
    }
    const datos = {
      numero: String(ch.numero).trim(), importe: r2(ch.importe), banco: ch.banco || null,
      cuenta_bancaria_id: ch.cuenta_bancaria_id ? Number(ch.cuenta_bancaria_id) : null,
      beneficiario: socio.nombre,
      // El de una rendición conserva el suyo aunque se corrija desde Socios.
      concepto: b.concepto_cheque || (mov.rendicion_id && existente?.concepto)
        || `${b.tipo === "reintegro" ? "Reintegro" : "Retiro"} de socio — ${socio.nombre}`,
      // El cheque de una rendición de caja dice cuál es, para encontrarlo en Cheques.
      ...(b.observaciones_cheque ? { observaciones: b.observaciones_cheque } : {}),
      fecha_emision: ch.fecha_emision || b.fecha, fecha_vencimiento: ch.fecha_vencimiento,
    };
    if (existente) {
      // Si ya se debitó, la fecha la manda Cheques; si no, la que se cargó acá.
      if (existente.estado === "pendiente" && ch.fecha_cobro) Object.assign(datos, { estado: "pagado", fecha_pago: ch.fecha_cobro });
      await existente.update(datos, { transaction });
    } else {
      const nuevo = await Cheque.create({
        ...datos, movimiento_socio_id: mov.id,
        estado: ch.fecha_cobro ? "pagado" : "pendiente", fecha_pago: ch.fecha_cobro || null,
      }, { transaction });
      usados.add(nuevo.id);
    }
  }
  // Los que ya no están en la lista se van (uno debitado no: es plata que salió).
  for (const e of existentes) {
    if (usados.has(e.id)) continue;
    if (e.estado === "pagado") throw new ChequeSocioError(`El cheque N° ${e.numero} ya se debitó: no se saca del movimiento. Si fue un error, primero volvelo a pendiente en Cheques.`);
    await e.destroy({ transaction });
  }
}

function responderError(res, e, texto) {
  if (responderSiPeriodoCerrado(res, e)) return;
  if (responderSiCaja(res, e)) return;
  if (e instanceof ChequeDuplicado) return res.status(409).json({ message: e.message, codigo: "CHEQUE_DUPLICADO" });
  if (e instanceof ChequeraError) return res.status(400).json({ message: e.message, codigo: e.codigo });
  if (e instanceof ChequeSocioError) return res.status(400).json({ message: e.message });
  console.error(texto, e);
  res.status(500).json({ message: texto });
}

const permitir = (b) => b.permitir_duplicado === true || String(b.permitir_duplicado) === "true";

router.post("/movimientos", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const desde = await tipoDesdeRubro(req.body);
    if (desde.error) return res.status(400).json({ message: desde.error });
    const b = { ...req.body, tipo: desde.tipo, forma: req.body.forma || "transferencia" };
    const socio = b.socio_id ? await Socio.findByPk(Number(b.socio_id)) : null;
    // Un retiro puede salir de la caja de un socio —la suya o la de otro— y no
    // solo del banco. Antes se cargaba únicamente desde Cajas de socios, y las
    // contadoras lo buscan acá y en Gastos (22/12/2026).
    if (Number(b.caja_id) > 0) b.forma = "efectivo";
    if (!validar(res, [...reglas(b, socio), [!(Number(b.caja_id) > 0) || b.tipo === "retiro", "De la caja de un socio sale un retiro. Un reintegro o un préstamo del socio van sin caja."]])) return;
    const id = await sequelize.transaction(async (t) => {
      await verificarPeriodo(b.fecha, t);
      if (Number(b.caja_id) > 0) {
        const caja = await cajaParaPagar(b.caja_id, { transaction: t });
        return (await sacarDeCaja({
          caja, destino: "retiro", socioId: socio.id, fecha: b.fecha, importe: b.importe, concepto: b.descripcion,
          usuarioId: req.user?.id ?? null, transaction: t,
          datosSocio: { referencia: b.referencia || null, rubro_flujo_id: desde.rubro?.id || null, concepto_id: desde.concepto?.id || null },
        })).id;
      }
      const mov = await MovimientoSocio.create({
        socio_id: socio.id, tipo: b.tipo, fecha: b.fecha, importe: r2(b.importe), forma: b.forma,
        descripcion: b.descripcion ? String(b.descripcion).slice(0, 300) : null,
        referencia: b.referencia || null, ...datosCheque(b),
        rubro_flujo_id: desde.rubro?.id || null, concepto_id: desde.concepto?.id || null,
        creado_por_id: req.user?.id ?? null,
      }, { transaction: t });
      await sincronizarChequeSocio(mov, b, socio, { permitirDuplicado: permitir(b), transaction: t });
      return mov.id;
    });
    res.status(201).json(await MovimientoSocio.findByPk(id, { include: incluir }));
  } catch (e) {
    responderError(res, e, "Error al registrar el movimiento");
  }
});

router.put("/movimientos/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const mov = await MovimientoSocio.findByPk(req.params.id);
    if (!mov) return res.status(404).json({ message: "El movimiento no existe" });
    if (mov.tipo === GASTO_PAGADO) {
      return res.status(400).json({ message: "Es un gasto pagado por el socio: se corrige desde el gasto o su pago." });
    }
    if (mov.forma === EN_ESPECIE) return res.status(400).json({ message: DESDE_EL_GASTO });
    if (mov.caja_id) return res.status(400).json({ message: DESDE_LA_CAJA });
    // El cheque de una rendición sigue siendo un reintegro a ese socio.
    if (mov.rendicion_id && ((req.body.socio_id !== undefined && Number(req.body.socio_id) !== mov.socio_id)
      || (req.body.tipo !== undefined && req.body.tipo !== "reintegro"))) {
      return res.status(400).json({ message: "Es el cheque de una rendición de caja: no se puede cambiar el socio ni el tipo." });
    }
    const d = soloCampos(req.body, ["socio_id", "tipo", "fecha", "importe", "forma", "descripcion", "referencia"]);
    const actual = mov.toJSON();
    const b = {
      ...actual, ...d,
      // Si no mandan el cheque, queda el que tenía.
      cheque: req.body.cheque || {
        numero: actual.cheque_numero, banco: actual.cheque_banco, fecha_emision: actual.cheque_fecha_emision,
        fecha_vencimiento: actual.cheque_fecha_vencimiento, fecha_cobro: actual.cheque_fecha_cobro,
      },
      ...(Array.isArray(req.body.cheques) ? { cheques: req.body.cheques } : {}),
    };
    // Uno con varios cheques se corrige mandando la lista: con uno suelto se
    // perderían los demás.
    const tiene = await Cheque.count({ where: { movimiento_socio_id: mov.id, estado: { [Op.ne]: "rechazado" } } });
    const tocaCheques = req.body.cheque !== undefined || Array.isArray(req.body.cheques) || d.importe !== undefined || d.forma !== undefined || d.tipo !== undefined;
    if (tiene > 1 && tocaCheques && !Array.isArray(req.body.cheques) && emiteCheque(b)) {
      return res.status(400).json({ message: "Este movimiento salió en varios cheques: corregilo desde la pantalla, cheque por cheque." });
    }
    const socio = await Socio.findByPk(Number(b.socio_id));
    if (!validar(res, reglas(b, socio))) return;
    // Un cheque ya debitado no cambia de importe, ni deja de ser cheque, ni
    // deja de ser un reintegro desde acá: es plata que salió en su débito.
    const debitado = await Cheque.findOne({ where: { movimiento_socio_id: mov.id, estado: "pagado" } });
    if (debitado) {
      // Con la lista de cheques, el importe lo controla cada cheque (uno debitado
      // no cambia ni se saca; los demás sí): ver sincronizarChequeSocio.
      const cambiaPlata = (!Array.isArray(req.body.cheques) && d.importe !== undefined && r2(d.importe) !== r2(mov.importe)) ||
        (d.forma !== undefined && d.forma !== mov.forma) || (d.tipo !== undefined && d.tipo !== mov.tipo) ||
        (d.socio_id !== undefined && Number(d.socio_id) !== Number(mov.socio_id));
      if (cambiaPlata) {
        return res.status(400).json({ message: "El cheque ya se debitó: no se le cambia el importe, la forma, el tipo ni el socio. Si fue un error, primero volvelo a pendiente en Cheques." });
      }
    }
    await sequelize.transaction(async (t) => {
      await verificarPeriodo([mov.fecha, b.fecha], t);
      if (d.importe !== undefined) d.importe = r2(d.importe);
      // Con varios cheques y sin tocarlos (corregir la descripción), quedan como están.
      const sinTocar = tiene > 1 && !tocaCheques;
      await mov.update({ ...d, ...(sinTocar ? {} : datosCheque(b)) }, { transaction: t });
      if (!sinTocar) await sincronizarChequeSocio(mov, b, socio, { permitirDuplicado: permitir(req.body), transaction: t });
    });
    res.json(await MovimientoSocio.findByPk(mov.id, { include: incluir }));
  } catch (e) {
    responderError(res, e, "Error al actualizar el movimiento");
  }
});

// Se lleva el cheque que había emitido, si lo hubo.
router.delete("/movimientos/:id", authMiddleware, soloAdmin, async (req, res) => {
  try {
    const mov = await MovimientoSocio.findByPk(req.params.id);
    if (!mov) return res.status(404).json({ message: "El movimiento no existe" });
    if (mov.tipo === GASTO_PAGADO) {
      return res.status(400).json({ message: "Es un gasto pagado por el socio: se corrige desde el gasto o su pago." });
    }
    if (mov.forma === EN_ESPECIE) return res.status(400).json({ message: DESDE_EL_GASTO });
    if (mov.caja_id) return res.status(400).json({ message: DESDE_LA_CAJA });
    // Lo mismo que en Rendiciones: el pago de una rendición se saca desde ahí,
    // y un cheque ya debitado es plata que salió (el flujo lo cuenta en su
    // débito, aunque el movimiento sea de otro mes). Antes desde acá se borraba
    // las dos cosas por la puerta de al lado (auditoría del 19/11/2026).
    if (mov.rendicion_id) {
      return res.status(400).json({ message: "Es el pago de una rendición de caja: se saca desde Rendiciones de caja." });
    }
    const debitado = await Cheque.findOne({ where: { movimiento_socio_id: mov.id, estado: "pagado" } });
    if (debitado) {
      return res.status(400).json({ message: "El cheque ya se debitó: esa plata salió. Si fue un error, primero volvelo a pendiente en Cheques." });
    }
    await sequelize.transaction(async (t) => {
      await verificarPeriodo(mov.fecha, t);
      await Cheque.destroy({ where: { movimiento_socio_id: mov.id }, transaction: t });
      await mov.destroy({ transaction: t });
    });
    res.json({ message: "Eliminado" });
  } catch (e) {
    responderError(res, e, "Error al eliminar el movimiento");
  }
});

export default router;
