// Cajas en poder de una persona: la plata de la empresa que tiene un socio para
// ir pagando gastos. Cómo cuenta cada cosa está en utils/cajas.js.
//
//   GET    /api/cajas                          las cajas, con su saldo
//   GET    /api/cajas/:id                      lo que pasó por la caja, con el saldo que va quedando
//   POST   /api/cajas                          { socio_id?, nombre?, observaciones? }
//   PUT    /api/cajas/:id                      { nombre?, activa?, observaciones? }
//   DELETE /api/cajas/:id                      solo si nunca se usó
//   POST   /api/cajas/:id/movimientos          { tipo: entrega|devolucion, fecha, importe, medio, referencia?, observaciones? }
//   DELETE /api/cajas/movimientos/:movId
//   POST   /api/cajas/:id/cheques              { cheque_id }  un cheque emitido sin gasto pasa a ser de la caja
//   DELETE /api/cajas/:id/cheques/:chequeId    vuelve a ser un cheque sin gasto
//   POST   /api/cajas/:id/salidas              { destino: retiro|prestamo_socio|prestamo_empresa, socio_id?, cuenta_id?,
//                                                fecha, importe, concepto? }  un retiro o un préstamo con la plata de la caja
//   DELETE /api/cajas/:id/salidas/:clase/:salidaId

import express from "express";
import { sequelize } from "../database.js";
import Caja from "../models/Caja.js";
import MovimientoCaja, { TIPOS_MOVIMIENTO_CAJA, MEDIOS_MOVIMIENTO_CAJA } from "../models/MovimientoCaja.js";
import Socio from "../models/Socio.js";
import Pago from "../models/Pago.js";
import Cheque from "../models/Cheque.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, esFechaNoFutura, esMonto, enLista } from "../utils/validacion.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import {
  listarCajas, movimientosDeCaja, saldoDeCaja, verificarSaldoDeCaja, asignarCheque, quitarCheque, responderSiCaja, CajaError,
  SALIDAS_CAJA, sacarDeCaja, borrarSalidaDeCaja,
} from "../utils/cajas.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

function responderError(res, e, texto) {
  if (responderSiPeriodoCerrado(res, e)) return;
  if (responderSiCaja(res, e)) return;
  console.error(texto, e);
  res.status(500).json({ message: texto });
}

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    res.json({ cajas: await listarCajas() });
  } catch (e) { responderError(res, e, "Error al traer las cajas"); }
});

router.get("/:id", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const caja = await Caja.findByPk(Number(req.params.id), { include: [{ model: Socio, as: "socio", attributes: ["id", "nombre"] }] });
    if (!caja) return res.status(404).json({ message: "La caja no existe." });
    res.json({ caja, ...(await movimientosDeCaja(caja.id)) });
  } catch (e) { responderError(res, e, "Error al traer la caja"); }
});

router.post("/", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const b = req.body || {};
    const socio = b.socio_id ? await Socio.findByPk(Number(b.socio_id)) : null;
    if (b.socio_id && !socio) return res.status(404).json({ message: "El socio no existe." });
    const nombre = String(b.nombre || "").trim() || (socio ? `Caja de ${socio.nombre}` : "");
    if (!validar(res, [
      [!!nombre, "Decí de quién es la caja: elegí el socio o escribí el nombre."],
      [nombre.length <= 120, "El nombre es demasiado largo."],
    ])) return;
    if (socio && await Caja.findOne({ where: { socio_id: socio.id, activa: true } })) {
      return res.status(409).json({ message: `${socio.nombre} ya tiene una caja abierta: se sigue usando esa.` });
    }
    const caja = await Caja.create({
      nombre, socio_id: socio?.id || null, observaciones: b.observaciones || null, creado_por_id: req.user?.id ?? null,
    });
    res.status(201).json(caja);
  } catch (e) { responderError(res, e, "Error al crear la caja"); }
});

router.put("/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const caja = await Caja.findByPk(Number(req.params.id));
    if (!caja) return res.status(404).json({ message: "La caja no existe." });
    const b = req.body || {};
    const datos = {};
    if (b.nombre !== undefined) datos.nombre = String(b.nombre || "").trim();
    if (b.observaciones !== undefined) datos.observaciones = b.observaciones || null;
    if (b.activa !== undefined) datos.activa = b.activa === true || String(b.activa) === "true";
    if (!validar(res, [[datos.nombre === undefined || (datos.nombre && datos.nombre.length <= 120), "La caja necesita un nombre."]])) return;
    // Cerrarla con plata adentro dejaría esa plata sin dueño en el saldo.
    if (datos.activa === false && caja.activa) {
      const saldo = await saldoDeCaja(caja.id);
      if (Math.abs(saldo) > 0.01) {
        return res.status(400).json({ message: `La ${caja.nombre} tiene $${saldo.toLocaleString("es-AR", { minimumFractionDigits: 2 })}: para cerrarla, primero cargá lo que devolvió o lo que gastó.` });
      }
    }
    await caja.update(datos);
    res.json(caja);
  } catch (e) { responderError(res, e, "Error al guardar la caja"); }
});

router.delete("/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const caja = await Caja.findByPk(Number(req.params.id));
    if (!caja) return res.status(404).json({ message: "La caja no existe." });
    const usada = (await MovimientoCaja.count({ where: { caja_id: caja.id } }))
      + (await Pago.count({ where: { caja_id: caja.id } })) + (await Cheque.count({ where: { caja_id: caja.id } }));
    if (usada) return res.status(400).json({ message: "La caja ya tiene movimientos: no se borra. Si ya no se usa, cerrala." });
    await caja.destroy();
    res.json({ ok: true });
  } catch (e) { responderError(res, e, "Error al borrar la caja"); }
});

router.post("/:id/movimientos", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const caja = await Caja.findByPk(Number(req.params.id));
    if (!caja) return res.status(404).json({ message: "La caja no existe." });
    const b = req.body || {};
    if (!validar(res, [
      [enLista(b.tipo, TIPOS_MOVIMIENTO_CAJA), "¿Se le entregó plata o devolvió?"],
      [esFecha(b.fecha), "Fecha inválida."],
      [!esFecha(b.fecha) || esFechaNoFutura(b.fecha), "La fecha no puede ser posterior a hoy."],
      [esMonto(b.importe), "El importe tiene que ser mayor a 0."],
      [enLista(b.medio || "transferencia", MEDIOS_MOVIMIENTO_CAJA), "Por transferencia o en efectivo (un cheque se elige en \"Darle un cheque\")."],
      [b.tipo !== "entrega" || caja.activa, `La ${caja.nombre} está cerrada: no se le entrega plata nueva.`],
    ])) return;
    const mov = await sequelize.transaction(async (t) => {
      await verificarPeriodo(b.fecha, t);
      const m = await MovimientoCaja.create({
        caja_id: caja.id, tipo: b.tipo, fecha: b.fecha, importe: r2(b.importe), medio: b.medio || "transferencia",
        referencia: b.referencia ? String(b.referencia).slice(0, 100) : null, observaciones: b.observaciones || null,
        creado_por_id: req.user?.id ?? null,
      }, { transaction: t });
      // No puede devolver más de lo que tiene.
      if (b.tipo === "devolucion") await verificarSaldoDeCaja(caja.id, { transaction: t });
      return m;
    });
    res.status(201).json(mov);
  } catch (e) { responderError(res, e, "Error al registrar el movimiento de la caja"); }
});

router.delete("/movimientos/:movId", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const m = await MovimientoCaja.findByPk(Number(req.params.movId));
    if (!m) return res.status(404).json({ message: "El movimiento no existe." });
    await sequelize.transaction(async (t) => {
      await verificarPeriodo(m.fecha, t);
      await m.destroy({ transaction: t });
      // Sacar una entrega no puede dejar la caja pagando con plata que no tenía.
      if (m.tipo === "entrega") await verificarSaldoDeCaja(m.caja_id, { transaction: t });
    });
    res.json({ ok: true });
  } catch (e) { responderError(res, e, "Error al borrar el movimiento de la caja"); }
});

router.post("/:id/cheques", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const chequeId = Number(req.body?.cheque_id);
    if (!chequeId) return res.status(400).json({ message: "Elegí el cheque." });
    const ch = await sequelize.transaction(async (t) => {
      const c = await Cheque.findByPk(chequeId, { transaction: t });
      // Si ya se debitó, cambia el mes en que esa plata figuraba como salida.
      if (c?.fecha_pago) await verificarPeriodo(c.fecha_pago, t);
      return asignarCheque({ cajaId: Number(req.params.id), chequeId, transaction: t });
    });
    res.status(201).json(ch);
  } catch (e) { responderError(res, e, "Error al darle el cheque a la caja"); }
});

router.delete("/:id/cheques/:chequeId", authMiddleware, adminUOperador, async (req, res) => {
  try {
    await sequelize.transaction(async (t) => {
      const c = await Cheque.findByPk(Number(req.params.chequeId), { transaction: t });
      if (c?.fecha_pago) await verificarPeriodo(c.fecha_pago, t);
      await quitarCheque({ cajaId: Number(req.params.id), chequeId: Number(req.params.chequeId), transaction: t });
    });
    res.json({ ok: true });
  } catch (e) { responderError(res, e, "Error al sacar el cheque de la caja"); }
});

// Un retiro de un socio o un préstamo a un socio o a otra empresa, con la plata
// de la caja. No es gasto: queda en Socios o en Deudas y créditos, y la caja baja.
router.post("/:id/salidas", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const caja = await Caja.findByPk(Number(req.params.id));
    if (!caja) return res.status(404).json({ message: "La caja no existe." });
    const b = req.body || {};
    if (!validar(res, [
      [enLista(b.destino, SALIDAS_CAJA), "¿Qué fue: un retiro de un socio, un préstamo a un socio o un préstamo a otra empresa?"],
      [esFecha(b.fecha), "Fecha inválida."],
      [!esFecha(b.fecha) || esFechaNoFutura(b.fecha), "La fecha no puede ser posterior a hoy."],
      [esMonto(b.importe), "El importe tiene que ser mayor a 0."],
      [caja.activa, `La ${caja.nombre} está cerrada: no sale plata de ella.`],
    ])) return;
    const creado = await sequelize.transaction(async (t) => {
      await verificarPeriodo(b.fecha, t);
      return sacarDeCaja({
        caja, destino: b.destino, socioId: b.socio_id, cuentaId: b.cuenta_id, fecha: b.fecha, importe: b.importe,
        concepto: b.concepto, usuarioId: req.user?.id ?? null, transaction: t,
      });
    });
    res.status(201).json(creado);
  } catch (e) { responderError(res, e, "Error al registrar lo que salió de la caja"); }
});

// Solo el administrador, como borrar un retiro en Socios o una deuda en
// Deudas y créditos: desde acá un operador borraba lo mismo por la puerta de al lado.
router.delete("/:id/salidas/:clase/:salidaId", authMiddleware, hasRole([ROLES.ADMIN]), async (req, res) => {
  try {
    if (!enLista(req.params.clase, ["retiro", "prestamo_socio", "prestamo_empresa"])) return res.status(404).json({ message: "No existe." });
    await sequelize.transaction(async (t) => {
      const fecha = await borrarSalidaDeCaja({ cajaId: req.params.id, clase: req.params.clase, id: req.params.salidaId, transaction: t });
      await verificarPeriodo(fecha, t);
    });
    res.json({ ok: true });
  } catch (e) { responderError(res, e, "Error al borrar lo que salió de la caja"); }
});

export { CajaError };
export default router;
