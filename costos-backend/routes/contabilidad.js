// Plan de cuentas, libro diario, mayor y balance.
//
// El sistema ya sabe todo lo que pasa, pero en el idioma de la obra. Esto lo
// dice en el idioma del contador, y sobre todo lo genera solo: la mayoría de
// los asientos salen de gastos, pagos y certificados que ya están cargados.
//
// ── Lo que este módulo NO hace ───────────────────────────────────────────
//
// No presenta estados contables formales ni reemplaza al contador. Arma el
// libro diario y el mayor, que es el trabajo mecánico; los criterios —qué se
// activa, cómo se amortiza, cómo se valúa— los pone quien firma el balance.

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import CuentaContable, { TIPOS_CUENTA, NOMBRE_TIPO_CUENTA } from "../models/CuentaContable.js";
import AsientoContable from "../models/AsientoContable.js";
import AsientoPartida from "../models/AsientoPartida.js";
import Obra from "../models/Obra.js";
import Usuario from "../models/Usuario.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, enLista } from "../utils/validacion.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { sembrarPlanDeCuentas, naturalezaDe } from "../utils/planDeCuentasSeed.js";
import {
  revisarAsiento, armarReversion, balanceDeSumasYSaldos,
  resultadoDelEjercicio, ejercicioDe, AsientoInvalidoError,
} from "../utils/contabilidad.js";
import { generarPeriodo, FaltaCuentaError } from "../utils/asientosAutomaticos.js";
import MovimientoFondos from "../models/MovimientoFondos.js";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";

const router = express.Router();

/**
 * Plata que se movió de verdad y que el libro todavía no registra.
 *
 * El libro se arma con los gastos, los pagos, los certificados, las
 * inversiones y los movimientos de socios. Quedan afuera dos cosas que sí son
 * plata:
 *
 *   · los MOVIMIENTOS DE FONDOS (aportes a la UTE, préstamos entre empresas,
 *     depósitos). No son gasto de ninguna obra —por eso viven aparte— pero la
 *     plata salió o entró igual. En el informe de un mes de Falube fueron el
 *     62% del total: $306 de $493 millones.
 *   · las DEUDAS con otras empresas cargadas a mano en Cuentas con otras
 *     empresas (las que nacen de un cheque de tercero sí llegan, por el pago).
 *
 * Asentarlos automáticamente es una decisión contable —hay que decidir contra
 * qué cuenta va cada rubro, y hay riesgo de contar dos veces lo mismo si el
 * movimiento ya se registró como deuda—, así que por ahora el balance lo
 * AVISA: que nadie lea este libro creyendo que está toda la plata.
 */
async function loQueNoLlegaAlLibro({ desde, hasta }) {
  const rango = {};
  if (esFecha(desde) && esFecha(hasta)) rango.fecha = { [Op.between]: [desde, hasta] };
  else if (esFecha(hasta)) rango.fecha = { [Op.lte]: hasta };

  const avisos = [];
  const plata = (n) => `$${Math.round(Number(n) || 0).toLocaleString("es-AR")}`;

  const movimientos = await MovimientoFondos.findAll({ where: rango });
  if (movimientos.length) {
    const total = movimientos.reduce((s, m) => s + Number(m.importe || 0), 0);
    avisos.push(
      `Hay ${movimientos.length} movimiento(s) de fondos por ${plata(total)} (aportes a la UTE, ` +
      `préstamos entre empresas) que no están en este libro: se registran en Flujo de caja y ` +
      `todavía no se asientan. El balance no los cuenta.`
    );
  }

  const obligaciones = await ObligacionRelacionada.findAll({ where: rango });
  if (obligaciones.length) {
    const total = obligaciones.reduce((s, o) => s + Number(o.importe || 0), 0);
    avisos.push(
      `Hay ${obligaciones.length} movimiento(s) de Cuentas con otras empresas por ${plata(total)} ` +
      `que no están en este libro.`
    );
  }
  return avisos;
}
const soloAdmin = hasRole([ROLES.ADMIN]);
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

function responderSiContable(res, e) {
  if (e instanceof AsientoInvalidoError) {
    res.status(400).json({ error: e.message, errores: e.errores });
    return true;
  }
  if (e instanceof FaltaCuentaError) {
    res.status(409).json({ error: e.message, clave: e.clave });
    return true;
  }
  return false;
}

// ── PLAN DE CUENTAS ──────────────────────────────────────────────────────

router.get("/cuentas", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const cuentas = await CuentaContable.findAll({ order: [["codigo", "ASC"]] });
    res.json({
      cuentas,
      tipos: TIPOS_CUENTA.map((t) => ({ id: t, nombre: NOMBRE_TIPO_CUENTA[t] })),
      // Sin plan no se puede hacer nada: la pantalla ofrece sembrarlo.
      vacio: cuentas.length === 0,
    });
  } catch (e) {
    console.error("Error obteniendo el plan de cuentas:", e);
    res.status(500).json({ error: "Error al obtener el plan de cuentas" });
  }
});

// Carga el plan base. No pisa nada de lo que ya haya: si el contador renombró
// o desactivó una cuenta, esa decisión gana.
router.post("/cuentas/sembrar", authMiddleware, soloAdmin, async (req, res) => {
  try {
    const r = await sembrarPlanDeCuentas();
    res.json({
      ...r,
      nota: r.creadas === 0
        ? "El plan ya estaba completo: no se tocó nada."
        : `Se agregaron ${r.creadas} cuentas. Las que ya existían quedaron como estaban.`,
    });
  } catch (e) {
    console.error("Error sembrando el plan:", e);
    res.status(500).json({ error: "Error al cargar el plan de cuentas" });
  }
});

router.post("/cuentas", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const { codigo, nombre, tipo, imputable } = req.body;
    if (!validar(res, [
      [/^[\d.]+$/.test(String(codigo || "")), "El código tiene que ser numérico con puntos (ej: 1.1.2.05)."],
      [String(nombre || "").trim().length > 1, "Falta el nombre de la cuenta."],
      [enLista(tipo, TIPOS_CUENTA), "El tipo de cuenta no es válido."],
    ])) return;

    const ya = await CuentaContable.findOne({ where: { codigo } });
    if (ya) return res.status(409).json({ error: `Ya existe la cuenta ${codigo} — ${ya.nombre}.` });

    const i = String(codigo).lastIndexOf(".");
    const creada = await CuentaContable.create({
      codigo: String(codigo),
      nombre: String(nombre).trim(),
      tipo,
      naturaleza: naturalezaDe(tipo),
      imputable: imputable !== false,
      padre_codigo: i < 0 ? null : String(codigo).slice(0, i),
      nivel: String(codigo).split(".").length,
      activa: true,
      del_sistema: false,
    });
    res.status(201).json(creada);
  } catch (e) {
    console.error("Error creando la cuenta:", e);
    res.status(500).json({ error: "Error al crear la cuenta" });
  }
});

router.put("/cuentas/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const c = await CuentaContable.findByPk(req.params.id);
    if (!c) return res.status(404).json({ error: "La cuenta no existe" });

    const { nombre, activa } = req.body;

    // Una cuenta del sistema no se puede desactivar: hay automatismos que la
    // necesitan y quedarían apuntando a la nada en el peor momento, que es el
    // cierre. Renombrarla sí se puede.
    if (activa === false && c.del_sistema) {
      return res.status(409).json({
        error:
          `"${c.codigo} ${c.nombre}" la usan los asientos automáticos. Si se desactiva, ` +
          `la generación de asientos dejaría de funcionar. Se puede renombrar, no desactivar.`,
      });
    }

    // Desactivar una cuenta con movimientos es distinto de borrarla: los
    // asientos viejos siguen, pero no se pueden hacer nuevos.
    if (activa === false) {
      const n = await AsientoPartida.count({ where: { cuenta_id: c.id } });
      if (n > 0) {
        await c.update({ activa: false, ...(nombre ? { nombre: String(nombre).trim() } : {}) });
        return res.json({
          ...c.toJSON(),
          nota: `La cuenta tiene ${n} movimiento(s). Quedan como están; lo que no se puede es ` +
                `imputar nuevos.`,
        });
      }
    }

    await c.update({
      ...(nombre ? { nombre: String(nombre).trim() } : {}),
      ...(activa === undefined ? {} : { activa: !!activa }),
    });
    res.json(c);
  } catch (e) {
    console.error("Error actualizando la cuenta:", e);
    res.status(500).json({ error: "Error al actualizar la cuenta" });
  }
});

// ── LIBRO DIARIO ─────────────────────────────────────────────────────────

router.get("/asientos", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const where = {};
    const { desde, hasta, estado, obra_id, tipo, origen_tipo } = req.query;
    if (esFecha(desde) && esFecha(hasta)) where.fecha = { [Op.between]: [desde, hasta] };
    else if (esFecha(desde)) where.fecha = { [Op.gte]: desde };
    else if (esFecha(hasta)) where.fecha = { [Op.lte]: hasta };
    if (estado) where.estado = estado;
    if (tipo) where.tipo = tipo;
    if (origen_tipo) where.origen_tipo = origen_tipo;
    if (obra_id) where.obra_id = Number(obra_id);

    const asientos = await AsientoContable.findAll({
      where,
      include: [
        { model: AsientoPartida, as: "partidas",
          include: [{ model: CuentaContable, as: "cuenta", attributes: ["id", "codigo", "nombre"] }] },
        { model: Obra, as: "obra", required: false, attributes: ["id", "nombre"] },
      ],
      order: [["fecha", "DESC"], ["numero", "DESC"], ["id", "DESC"]],
      limit: Math.min(Number(req.query.limite) || 300, 1000),
    });

    const conTotales = asientos.map((a) => {
      const j = a.toJSON();
      j.total_debe = r2((j.partidas || []).reduce((s, p) => s + Number(p.debe), 0));
      j.total_haber = r2((j.partidas || []).reduce((s, p) => s + Number(p.haber), 0));
      return j;
    });

    res.json({
      asientos: conTotales,
      borradores: conTotales.filter((a) => a.estado === "borrador").length,
    });
  } catch (e) {
    console.error("Error obteniendo el libro diario:", e);
    res.status(500).json({ error: "Error al obtener el libro diario" });
  }
});

router.post("/asientos", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const { fecha, descripcion, obra_id } = req.body;
    const partidas = Array.isArray(req.body.partidas) ? req.body.partidas : [];

    if (!validar(res, [
      [esFecha(fecha), "La fecha no es válida."],
      [String(descripcion || "").trim().length > 2, "Falta la descripción del asiento."],
    ])) return;

    const ids = [...new Set(partidas.map((p) => Number(p.cuenta_id)))];
    const cuentas = new Map(
      (await CuentaContable.findAll({ where: { id: ids } })).map((c) => [c.id, c])
    );
    const revision = revisarAsiento(partidas, cuentas);
    if (!revision.valido) {
      return res.status(400).json({
        error: "El asiento no se puede guardar.",
        errores: revision.errores,
        total_debe: revision.totalDebe,
        total_haber: revision.totalHaber,
      });
    }

    try {
      await verificarPeriodo([fecha], null, "el asiento");
    } catch (e) {
      if (responderSiPeriodoCerrado(res, e)) return;
      throw e;
    }

    const creado = await sequelize.transaction(async (t) => {
      const a = await AsientoContable.create({
        ejercicio: ejercicioDe(fecha),
        fecha,
        descripcion: String(descripcion).trim().slice(0, 500),
        estado: "borrador",
        tipo: "manual",
        obra_id: obra_id || null,
        creado_por_id: req.user?.id || null,
      }, { transaction: t });

      for (const [i, p] of partidas.entries()) {
        await AsientoPartida.create({
          asiento_id: a.id,
          cuenta_id: Number(p.cuenta_id),
          debe: r2(p.debe || 0),
          haber: r2(p.haber || 0),
          detalle: p.detalle || null,
          obra_id: p.obra_id ?? obra_id ?? null,
          orden: i,
        }, { transaction: t });
      }
      return a;
    });

    res.status(201).json({ ...creado.toJSON(), ...revision });
  } catch (e) {
    if (responderSiContable(res, e)) return;
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error creando el asiento:", e);
    res.status(500).json({ error: "Error al crear el asiento" });
  }
});

// ── POST /asientos/:id/confirmar ─────────────────────────────────────────
// El número correlativo se asigna acá, no al crear: un borrador que se
// descarta no puede dejar un hueco en la numeración.
router.post("/asientos/:id/confirmar", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const a = await AsientoContable.findByPk(req.params.id, {
      include: [{ model: AsientoPartida, as: "partidas" }],
    });
    if (!a) return res.status(404).json({ error: "El asiento no existe" });
    if (a.estado !== "borrador") {
      return res.status(409).json({ error: `El asiento ya está ${a.estado}.` });
    }

    const ids = [...new Set((a.partidas || []).map((p) => p.cuenta_id))];
    const cuentas = new Map(
      (await CuentaContable.findAll({ where: { id: ids } })).map((c) => [c.id, c])
    );
    const revision = revisarAsiento(a.partidas || [], cuentas);
    if (!revision.valido) {
      return res.status(400).json({
        error: "El asiento no se puede confirmar.", errores: revision.errores,
      });
    }

    try {
      await verificarPeriodo([a.fecha], null, "el asiento");
    } catch (e) {
      if (responderSiPeriodoCerrado(res, e)) return;
      throw e;
    }

    await sequelize.transaction(async (t) => {
      const ultimo = await AsientoContable.findOne({
        where: { ejercicio: a.ejercicio, numero: { [Op.ne]: null } },
        order: [["numero", "DESC"]],
        transaction: t,
        lock: t.LOCK?.UPDATE,
      });
      await a.update({
        numero: (ultimo?.numero || 0) + 1,
        estado: "confirmado",
        confirmado_por_id: req.user?.id || null,
        confirmado_at: new Date(),
      }, { transaction: t });
    });

    res.json({ ...a.toJSON(), numero: a.numero, estado: a.estado });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error confirmando el asiento:", e);
    res.status(500).json({ error: "Error al confirmar el asiento" });
  }
});

// Confirmar todos los borradores de un rango, que es lo que se hace al cierre.
router.post("/asientos/confirmar-lote", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const { desde, hasta } = req.body;
    if (!validar(res, [
      [esFecha(desde) && esFecha(hasta), "Hace falta el rango de fechas."],
      [desde <= hasta, "El rango está invertido."],
    ])) return;

    const borradores = await AsientoContable.findAll({
      where: { estado: "borrador", fecha: { [Op.between]: [desde, hasta] } },
      include: [{ model: AsientoPartida, as: "partidas" }],
      order: [["fecha", "ASC"], ["id", "ASC"]],
    });

    let confirmados = 0;
    const problemas = [];

    for (const a of borradores) {
      const ids = [...new Set((a.partidas || []).map((p) => p.cuenta_id))];
      const cuentas = new Map(
        (await CuentaContable.findAll({ where: { id: ids } })).map((c) => [c.id, c])
      );
      const revision = revisarAsiento(a.partidas || [], cuentas);
      if (!revision.valido) {
        // Uno que falla no frena a los demás: se informa cuál y por qué.
        problemas.push(`${a.fecha} — ${a.descripcion}: ${revision.errores.join(" ")}`);
        continue;
      }
      // Como confirmar de a uno: nada en un mes cerrado, y el último número con
      // bloqueo, así dos confirmaciones a la vez no repiten número.
      try {
        await verificarPeriodo([a.fecha], null, "el asiento");
      } catch (e) {
        if (e?.name !== "PeriodoCerradoError" && !/cerrad/i.test(e?.message || "")) throw e;
        problemas.push(`${a.fecha} — ${a.descripcion}: es de un mes cerrado.`);
        continue;
      }
      await sequelize.transaction(async (t) => {
        const ultimo = await AsientoContable.findOne({
          where: { ejercicio: a.ejercicio, numero: { [Op.ne]: null } },
          order: [["numero", "DESC"]], transaction: t,
          lock: t.LOCK?.UPDATE,
        });
        await a.update({
          numero: (ultimo?.numero || 0) + 1,
          estado: "confirmado",
          confirmado_por_id: req.user?.id || null,
          confirmado_at: new Date(),
        }, { transaction: t });
      });
      confirmados++;
    }

    res.json({ confirmados, revisados: borradores.length, problemas });
  } catch (e) {
    console.error("Error confirmando el lote:", e);
    res.status(500).json({ error: "Error al confirmar los asientos" });
  }
});

// ── POST /asientos/:id/reversar ──────────────────────────────────────────
// Un asiento confirmado NO se borra: se reversa con un contraasiento. Un libro
// al que se le pueden sacar renglones no se puede auditar.
router.post("/asientos/:id/reversar", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const a = await AsientoContable.findByPk(req.params.id, {
      include: [{ model: AsientoPartida, as: "partidas" }],
    });
    if (!a) return res.status(404).json({ error: "El asiento no existe" });
    if (a.estado === "reversado") {
      return res.status(409).json({ error: "El asiento ya está reversado." });
    }
    // Un borrador no impacta: se corrige o se borra. Reversarlo dejaba en el
    // libro un contraasiento que no tenía nada que compensar.
    if (a.estado !== "confirmado") {
      return res.status(409).json({ error: "Solo se reversa un asiento confirmado. Un borrador se corrige o se borra." });
    }

    const motivo = String(req.body?.motivo || "").trim();
    if (motivo.length < 4) {
      return res.status(400).json({
        error: "Hace falta decir por qué se reversa. Queda en el libro y es lo que se audita.",
      });
    }

    const fecha = esFecha(req.body?.fecha) ? req.body.fecha : a.fecha;
    try {
      await verificarPeriodo([fecha], null, "la reversión");
    } catch (e) {
      if (responderSiPeriodoCerrado(res, e)) return;
      throw e;
    }

    const contra = await sequelize.transaction(async (t) => {
      const nuevo = await AsientoContable.create({
        ejercicio: ejercicioDe(fecha),
        fecha,
        descripcion: `Reversión de: ${a.descripcion}`.slice(0, 500),
        estado: "borrador",
        tipo: "reversion",
        obra_id: a.obra_id,
        reversa_a_id: a.id,
        motivo_reversion: motivo.slice(0, 500),
        creado_por_id: req.user?.id || null,
      }, { transaction: t });

      for (const p of armarReversion(a.partidas || [])) {
        await AsientoPartida.create({ ...p, asiento_id: nuevo.id }, { transaction: t });
      }

      await a.update({
        estado: "reversado",
        reversado_por_id: nuevo.id,
        motivo_reversion: motivo.slice(0, 500),
      }, { transaction: t });

      return nuevo;
    });

    res.status(201).json({
      reversion: contra,
      nota:
        "El asiento original queda en el libro, marcado como reversado. La reversión está en " +
        "borrador: hay que confirmarla para que impacte.",
    });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error reversando el asiento:", e);
    res.status(500).json({ error: "Error al reversar el asiento" });
  }
});

// Un BORRADOR sí se puede borrar: todavía no es parte del libro.
router.delete("/asientos/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const a = await AsientoContable.findByPk(req.params.id);
    if (!a) return res.status(404).json({ error: "El asiento no existe" });
    if (a.estado !== "borrador") {
      return res.status(409).json({
        error:
          `Un asiento ${a.estado} no se borra: se reversa. Borrar un renglón deja un libro que ` +
          `no se puede auditar.`,
      });
    }
    await sequelize.transaction(async (t) => {
      await AsientoPartida.destroy({ where: { asiento_id: a.id }, transaction: t });
      await a.destroy({ transaction: t });
    });
    res.json({ ok: true });
  } catch (e) {
    console.error("Error eliminando el asiento:", e);
    res.status(500).json({ error: "Error al eliminar el asiento" });
  }
});

// ── GENERACIÓN AUTOMÁTICA ────────────────────────────────────────────────
router.post("/generar", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const { desde, hasta } = req.body;
    if (!validar(res, [
      [esFecha(desde) && esFecha(hasta), "Hace falta el rango de fechas."],
      [desde <= hasta, "El rango está invertido."],
    ])) return;

    const cuantas = await CuentaContable.count();
    if (cuantas === 0) {
      return res.status(409).json({
        error: "Todavía no hay plan de cuentas. Cargalo antes de generar asientos.",
      });
    }

    const r = await generarPeriodo({ desde, hasta, usuarioId: req.user?.id || null });
    res.json({
      ...r,
      nota:
        `Se crearon ${r.total_creados} asiento(s) en BORRADOR. Revisalos y confirmalos: ` +
        `hasta que no estén confirmados no impactan en el balance.` +
        (r.total_existentes ? ` ${r.total_existentes} ya existían y no se duplicaron.` : ""),
    });
  } catch (e) {
    if (responderSiContable(res, e)) return;
    console.error("Error generando los asientos:", e);
    res.status(500).json({ error: "Error al generar los asientos" });
  }
});

// Lo que está en el libro: lo confirmado, y también lo que se confirmó y
// después se reversó (tiene número). Reversar marca el original "reversado" y
// su contraasiento resta; si el original dejaba de contarse, el mayor y el
// balance quedaban con el signo contrario: un gasto de $1 M reversado daba
// −$1 M en vez de 0 (auditoría del 19/11/2026).
const IMPACTAN = { [Op.or]: [{ estado: "confirmado" }, { estado: "reversado", numero: { [Op.ne]: null } }] };

// ── MAYOR ────────────────────────────────────────────────────────────────
router.get("/mayor/:cuentaId", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const cuenta = await CuentaContable.findByPk(req.params.cuentaId);
    if (!cuenta) return res.status(404).json({ error: "La cuenta no existe" });

    const { desde, hasta, obra_id } = req.query;
    const whereAsiento = { ...IMPACTAN };
    if (esFecha(desde) && esFecha(hasta)) whereAsiento.fecha = { [Op.between]: [desde, hasta] };
    else if (esFecha(desde)) whereAsiento.fecha = { [Op.gte]: desde };
    else if (esFecha(hasta)) whereAsiento.fecha = { [Op.lte]: hasta };

    const wherePartida = { cuenta_id: cuenta.id };
    if (obra_id) wherePartida.obra_id = Number(obra_id);

    const partidas = await AsientoPartida.findAll({
      where: wherePartida,
      include: [{
        model: AsientoContable, as: "asiento", where: whereAsiento, required: true,
        attributes: ["id", "numero", "fecha", "descripcion", "tipo", "obra_id"],
      }],
      order: [[{ model: AsientoContable, as: "asiento" }, "fecha", "ASC"], ["id", "ASC"]],
    });

    // El saldo acumulado renglón a renglón: es lo que hace útil a un mayor.
    let acumDebe = 0, acumHaber = 0;
    const movimientos = partidas.map((p) => {
      acumDebe += Number(p.debe);
      acumHaber += Number(p.haber);
      const bruto = acumDebe - acumHaber;
      return {
        ...p.toJSON(),
        saldo_acumulado: r2(cuenta.naturaleza === "acreedora" ? -bruto : bruto),
      };
    });

    res.json({
      cuenta,
      movimientos,
      totales: {
        debe: r2(acumDebe),
        haber: r2(acumHaber),
        saldo: r2(cuenta.naturaleza === "acreedora" ? acumHaber - acumDebe : acumDebe - acumHaber),
      },
      // Solo entran los confirmados: un borrador no es parte del libro.
      nota: "El mayor muestra únicamente los asientos confirmados.",
    });
  } catch (e) {
    console.error("Error armando el mayor:", e);
    res.status(500).json({ error: "Error al armar el mayor" });
  }
});

// ── BALANCE DE SUMAS Y SALDOS ────────────────────────────────────────────
router.get("/balance", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { desde, hasta, obra_id } = req.query;
    const whereAsiento = { ...IMPACTAN };
    if (esFecha(desde) && esFecha(hasta)) whereAsiento.fecha = { [Op.between]: [desde, hasta] };
    else if (esFecha(hasta)) whereAsiento.fecha = { [Op.lte]: hasta };

    const wherePartida = {};
    if (obra_id) wherePartida.obra_id = Number(obra_id);

    const partidas = await AsientoPartida.findAll({
      where: wherePartida,
      attributes: [
        "cuenta_id",
        [sequelize.fn("SUM", sequelize.col("AsientoPartida.debe")), "debe"],
        [sequelize.fn("SUM", sequelize.col("AsientoPartida.haber")), "haber"],
      ],
      include: [{
        model: AsientoContable, as: "asiento", where: whereAsiento,
        attributes: [], required: true,
      }],
      group: ["AsientoPartida.cuenta_id"],
      raw: true,
    });

    const cuentas = await CuentaContable.findAll({ order: [["codigo", "ASC"]] });
    const balance = balanceDeSumasYSaldos(partidas, cuentas);
    const resultado = resultadoDelEjercicio(balance);

    const advertencias = [];
    if (!balance.balanceado) {
      advertencias.push(
        `El libro NO balancea: hay $${Math.abs(balance.diferencia).toLocaleString("es-AR")} de ` +
          `diferencia entre el debe y el haber. Hay algún asiento mal guardado.`
      );
    }
    const borradores = await AsientoContable.count({ where: { estado: "borrador" } });
    if (borradores > 0) {
      advertencias.push(
        `Hay ${borradores} asiento(s) en borrador que no entran en este balance. ` +
          `Confirmalos para que impacten.`
      );
    }
    for (const f of balance.filas.filter((x) => x.invertido)) {
      advertencias.push(
        `"${f.codigo} ${f.nombre}" tiene saldo ${f.tipo_saldo} cuando debería ser ` +
          `${f.naturaleza}. No es imposible, pero casi siempre es un error de carga.`
      );
    }
    // Plata que se movió de verdad y que el libro todavía no registra.
    advertencias.push(...(await loQueNoLlegaAlLibro({ desde, hasta })));

    res.json({
      desde: desde || null, hasta: hasta || null,
      ...balance,
      resultado,
      borradores_pendientes: borradores,
      advertencias,
    });
  } catch (e) {
    console.error("Error armando el balance:", e);
    res.status(500).json({ error: "Error al armar el balance" });
  }
});

export default router;
