// Inversiones y adquisiciones: inversiones financieras y bienes de uso.
//
//   /financieras   plazos fijos, FCI, títulos y moneda extranjera: se cargan,
//                  se valúan cada tanto y se rescatan, en partes o de una vez
//                  (utils/rescatesInversion.js); el rescate final la cancela.
//                  El sistema calcula lo devengado, lo que falta devengar y
//                  los intereses ganados o perdidos.
//   /bienes        rodados, maquinarias, muebles y útiles, computación: alta,
//                  baja y depreciación lineal (año de alta completo).
//
// Ver utils/inversiones.js para los cálculos.

import express from "express";
import { Op } from "sequelize";
import InversionFinanciera, { TIPOS } from "../models/InversionFinanciera.js";
import ValuacionInversion from "../models/ValuacionInversion.js";
import RescateInversion from "../models/RescateInversion.js";
import BienUso, { CLASES } from "../models/BienUso.js";
import { sequelize } from "../database.js";
import Obra from "../models/Obra.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, esFechaNoFutura, esMonto, esTexto, enLista, soloCampos } from "../utils/validacion.js";
import { hoyArgentina } from "../utils/fechas.js";
import {
  estadoInversion, resumenInversiones, estadoBien, CLASES_BIEN, NOMBRE_TIPO_INVERSION, diasEntre, tieneTasa,
} from "../utils/inversiones.js";
import {
  rescatesPorInversion, registrarRescate, borrarRescate, reabrirInversion, borrarRescatesDe, cambiarFinal, RescateError,
} from "../utils/rescatesInversion.js";
import { responderSiPeriodoCerrado, verificarPeriodo } from "../utils/periodos.js";
import { posicionDolares, venderDolares, borrarVentaDolares } from "../utils/dolares.js";
import { cotizacionDelDia } from "../utils/moneda.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);
const soloAdmin = hasRole([ROLES.ADMIN]);
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));
const positivo = (v) => Number.isFinite(Number(v)) && Number(v) > 0;

// ════════════════════════ Dólares (Dinero → Dólares) ════════════════════════
// Cuántos dólares hay, a qué cambio se compraron y cuánto valen hoy. La compra
// es una inversión "moneda_extranjera" (se carga con POST /financieras); la
// venta o el uso, rescates de las compras más viejas (utils/dolares.js).

// El dólar BNA de hoy, para valuarlos: el comprador (lo que pagan si se venden).
// Si no hay internet, la pantalla deja escribir el cambio.
async function dolarDeHoy() {
  try {
    const c = await cotizacionDelDia(hoyArgentina());
    return { fecha: c.fecha, compra: c.compra, venta: c.venta, fuente: c.fuente };
  } catch {
    return null;
  }
}

router.get("/dolares", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const pos = await posicionDolares();
    const dolar = await dolarDeHoy();
    const cambioHoy = dolar ? (dolar.compra || dolar.venta) : null;
    const valorHoy = cambioHoy ? r2(pos.disponibles * cambioHoy) : null;
    res.json({ ...pos, dolar_hoy: dolar, valor_hoy: valorHoy, diferencia_hoy: valorHoy !== null ? r2(valorHoy - pos.costo) : null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al calcular los dólares" });
  }
});

// Body: { fecha, cantidad, tipo_cambio, observaciones }.
router.post("/dolares/ventas", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const referencia = await sequelize.transaction((t) => venderDolares(req.body || {}, { transaction: t, usuarioId: req.user?.id ?? null }));
    res.status(201).json({ referencia, ...(await posicionDolares()) });
  } catch (err) {
    responderError(res, err, "Error al registrar la venta de dólares");
  }
});

router.delete("/dolares/ventas/:ref", authMiddleware, adminUOperador, async (req, res) => {
  try {
    await sequelize.transaction((t) => borrarVentaDolares(req.params.ref, { transaction: t }));
    res.json(await posicionDolares());
  } catch (err) {
    responderError(res, err, "Error al borrar la venta de dólares");
  }
});

// ════════════════════════ Inversiones financieras ════════════════════════

async function conEstado(inversiones) {
  const hoy = hoyArgentina();
  const ids = inversiones.map((i) => i.id);
  const valuaciones = ids.length
    ? await ValuacionInversion.findAll({ where: { inversion_id: { [Op.in]: ids } }, order: [["fecha", "ASC"]] })
    : [];
  const rescates = await rescatesPorInversion(ids);
  return inversiones.map((i) => {
    const suyas = valuaciones.filter((v) => v.inversion_id === i.id);
    const calculo = estadoInversion(i, suyas, hoy, rescates.get(i.id));
    return {
      ...i.toJSON(),
      nombre_tipo: NOMBRE_TIPO_INVERSION[i.tipo],
      valuaciones: suyas,
      // Con lo que de cada uno fue capital y resultado (calculo.rescates).
      rescates: (rescates.get(i.id) || []).map((r) => ({
        ...r.toJSON(), ...(calculo.rescates.find((x) => x.id === r.id) || {}),
      })),
      // Fondos, títulos y dólares se rescatan en partes; el plazo fijo, de una vez.
      admite_parciales: !tieneTasa(i),
      calculo,
    };
  });
}

// Un error de los rescates (validación) o de un mes cerrado, con su mensaje.
function responderError(res, err, texto) {
  if (err instanceof RescateError) return res.status(err.status).json({ message: err.message });
  if (responderSiPeriodoCerrado(res, err)) return;
  console.error(err);
  res.status(500).json({ message: texto });
}

// Lo que cada tipo necesita. Devuelve un mensaje de error o null.
function validarInversion(b) {
  if (!enLista(b.tipo, TIPOS)) return "Tipo de inversión inválido";
  if (!esTexto(b.descripcion)) return "Falta la descripción";
  if (!esFecha(b.fecha_confeccion)) return "Falta la fecha de confección";
  if (!esFechaNoFutura(b.fecha_confeccion)) return "La fecha de confección no puede ser posterior a hoy";
  if (b.fecha_vencimiento && !esFecha(b.fecha_vencimiento)) return "Fecha de vencimiento inválida";
  if (b.fecha_vencimiento && diasEntre(b.fecha_confeccion, b.fecha_vencimiento) <= 0) {
    return "El vencimiento tiene que ser posterior a la confección";
  }
  if (b.moneda && !enLista(b.moneda, ["ARS", "USD"])) return "Moneda inválida";

  if (b.tipo === "plazo_fijo") {
    if (!positivo(b.capital)) return "Falta el capital";
    if (!positivo(b.tna)) return "Falta la tasa nominal anual (TNA)";
    if (!b.fecha_vencimiento) return "El plazo fijo necesita fecha de vencimiento";
  } else if (b.tipo === "moneda_extranjera") {
    if (!positivo(b.cantidad)) return "Falta la cantidad de moneda extranjera comprada";
    if (!positivo(b.precio_compra)) return "Falta el tipo de cambio de la compra";
  } else if (!positivo(b.capital)) {
    return "Falta el monto invertido";
  }
  if (b.tna !== undefined && b.tna !== null && b.tna !== "" && !positivo(b.tna)) return "La TNA tiene que ser mayor a 0";
  return null;
}

// "25000000.00" de la base y 25000000 del pedido son lo mismo; "2026-01-05" y
// una fecha con hora, también. Si no, cualquier edición parecía cambiar la plata.
function mismoValor(a, b) {
  const vacio = (v) => v === null || v === undefined || v === "";
  if (vacio(a) || vacio(b)) return vacio(a) && vacio(b);
  const na = Number(a), nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return Math.round(na * 100) === Math.round(nb * 100);
  return String(a).slice(0, 10) === String(b).slice(0, 10);
}

function datosInversion(b) {
  const esMoneda = b.tipo === "moneda_extranjera";
  return {
    tipo: b.tipo,
    descripcion: String(b.descripcion).trim().slice(0, 300),
    entidad: b.entidad || null,
    // La compra de dólares se valúa en pesos: se invierten pesos.
    moneda: esMoneda ? "ARS" : (b.moneda || "ARS"),
    fecha_confeccion: b.fecha_confeccion,
    fecha_vencimiento: b.fecha_vencimiento || null,
    capital: esMoneda ? r2(Number(b.cantidad) * Number(b.precio_compra)) : r2(b.capital),
    cantidad: num(b.cantidad),
    precio_compra: num(b.precio_compra),
    tna: num(b.tna),
    referencia: b.referencia || null,
    observaciones: b.observaciones || null,
  };
}

// GET /api/inversiones/financieras?estado=vigente|cancelada&tipo=
router.get("/financieras", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const where = {};
    if (enLista(req.query.estado, ["vigente", "cancelada"])) where.estado = req.query.estado;
    if (enLista(req.query.tipo, TIPOS)) where.tipo = req.query.tipo;
    const lista = await conEstado(await InversionFinanciera.findAll({ where, order: [["fecha_confeccion", "DESC"]] }));
    res.json({ inversiones: lista, resumen: resumenInversiones(lista.map((i) => i.calculo)) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener las inversiones" });
  }
});

router.post("/financieras", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const error = validarInversion(req.body);
    if (error) return res.status(400).json({ message: error });
    // La compra sale de la caja en su fecha: un mes cerrado no se toca.
    await verificarPeriodo(req.body.fecha_confeccion, null, "la inversión");
    const inv = await InversionFinanciera.create({ ...datosInversion(req.body), creado_por_id: req.user?.id ?? null });
    res.status(201).json((await conEstado([inv]))[0]);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al registrar la inversión" });
  }
});

router.put("/financieras/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const inv = await InversionFinanciera.findByPk(req.params.id);
    if (!inv) return res.status(404).json({ message: "Inversión no encontrada" });
    const b = { ...inv.toJSON(), ...soloCampos(req.body, [
      "descripcion", "entidad", "moneda", "fecha_confeccion", "fecha_vencimiento",
      "capital", "cantidad", "precio_compra", "tna", "referencia", "observaciones",
    ]) };
    const error = validarInversion(b);
    if (error) return res.status(400).json({ message: error });
    // Con tasa se cobra de una vez: no puede quedar con rescates parciales.
    if (tieneTasa(b) && (await RescateInversion.count({ where: { inversion_id: inv.id, final: false } }))) {
      return res.status(400).json({ message: "Tiene rescates parciales: una inversión con tasa se cobra de una vez. Borrá los rescates primero" });
    }
    // Cambiar la plata o las fechas cambia la compra (su mes) y el resultado
    // (el mes de cada rescate). Antes se le podía cambiar el capital a una ya
    // cobrada y mover el resultado de un mes cerrado (auditoría del 19/11/2026).
    const PLATA = ["moneda", "fecha_confeccion", "fecha_vencimiento", "capital", "cantidad", "precio_compra", "tna"];
    const nuevos = datosInversion(b);
    if (PLATA.some((k) => !mismoValor(nuevos[k], inv[k]))) {
      const rescates = await RescateInversion.findAll({ where: { inversion_id: inv.id }, attributes: ["fecha"] });
      await verificarPeriodo([inv.fecha_confeccion, nuevos.fecha_confeccion, ...rescates.map((r) => r.fecha)], null, "la inversión");
    }
    await inv.update(nuevos);
    res.json((await conEstado([inv]))[0]);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al actualizar la inversión" });
  }
});

// Una valuación: el valor del día. Con valor unitario y cantidad, el total se calcula.
router.post("/financieras/:id/valuaciones", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const inv = await InversionFinanciera.findByPk(req.params.id);
    if (!inv) return res.status(404).json({ message: "Inversión no encontrada" });
    const b = req.body;
    const total = positivo(b.valor_total)
      ? r2(b.valor_total)
      : (positivo(b.valor_unitario) && positivo(inv.cantidad) ? r2(Number(b.valor_unitario) * Number(inv.cantidad)) : null);
    if (!validar(res, [
      [inv.estado === "vigente", "La inversión ya está cancelada"],
      [esFecha(b.fecha), "Fecha inválida"],
      [!esFecha(b.fecha) || esFechaNoFutura(b.fecha), "La fecha no puede ser posterior a hoy"],
      [!esFecha(b.fecha) || String(b.fecha) >= String(inv.fecha_confeccion), "La valuación no puede ser anterior a la inversión"],
      [total !== null, "Falta el valor: el total, o el valor unitario si la inversión tiene cantidad"],
    ])) return;
    const v = await ValuacionInversion.create({
      inversion_id: inv.id, fecha: b.fecha, valor_unitario: num(b.valor_unitario), valor_total: total,
      observaciones: b.observaciones || null,
    });
    res.status(201).json(v);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al registrar la valuación" });
  }
});

router.delete("/financieras/valuaciones/:vid", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const v = await ValuacionInversion.findByPk(req.params.vid);
    if (!v) return res.status(404).json({ message: "Valuación no encontrada" });
    await v.destroy();
    res.json({ message: "Eliminada" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al eliminar la valuación" });
  }
});

// Un rescate: una parte de un fondo, de los títulos o de los dólares, o el
// último, que la cierra (cobrar un plazo fijo es siempre el último).
// Body: { fecha, monto, final, referencia, observaciones }.
router.post("/financieras/:id/rescates", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const resultado = await sequelize.transaction(async (t) => {
      const inv = await InversionFinanciera.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
      if (!inv) throw new RescateError("Inversión no encontrada", 404);
      await registrarRescate(inv, req.body, { transaction: t, usuarioId: req.user?.id ?? null });
      return inv;
    });
    res.status(201).json((await conEstado([resultado]))[0]);
  } catch (err) {
    responderError(res, err, "Error al registrar el rescate");
  }
});

// Marcar un rescate como el último (o que ya no lo es), sin borrarlo. Body: { final }.
router.put("/financieras/rescates/:rid", authMiddleware, adminUOperador, async (req, res) => {
  try {
    if (typeof req.body?.final !== "boolean") return res.status(400).json({ message: "Falta decir si es el último rescate" });
    const inv = await sequelize.transaction(async (t) => {
      const rescate = await RescateInversion.findByPk(req.params.rid, { transaction: t });
      if (!rescate) throw new RescateError("Rescate no encontrado", 404);
      const inv = await InversionFinanciera.findByPk(rescate.inversion_id, { transaction: t, lock: t.LOCK.UPDATE });
      if (!inv) throw new RescateError("Inversión no encontrada", 404);
      await cambiarFinal(inv, rescate, req.body.final, { transaction: t });
      return inv;
    });
    res.json((await conEstado([inv]))[0]);
  } catch (err) {
    responderError(res, err, "Error al cambiar el rescate");
  }
});

router.delete("/financieras/rescates/:rid", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const inv = await sequelize.transaction(async (t) => {
      const rescate = await RescateInversion.findByPk(req.params.rid, { transaction: t });
      if (!rescate) throw new RescateError("Rescate no encontrado", 404);
      const inv = await InversionFinanciera.findByPk(rescate.inversion_id, { transaction: t, lock: t.LOCK.UPDATE });
      if (!inv) throw new RescateError("Inversión no encontrada", 404);
      await borrarRescate(inv, rescate, { transaction: t });
      return inv;
    });
    res.json((await conEstado([inv]))[0]);
  } catch (err) {
    responderError(res, err, "Error al borrar el rescate");
  }
});

// Cobrar un plazo fijo, rescatar un fondo, vender títulos o dólares: todo de
// una vez. Es el rescate final (lo que ya se rescató en partes queda).
router.post("/financieras/:id/cancelar", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const inv = await sequelize.transaction(async (t) => {
      const inv = await InversionFinanciera.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
      if (!inv) throw new RescateError("Inversión no encontrada", 404);
      await registrarRescate(inv, { ...req.body, final: true }, { transaction: t, usuarioId: req.user?.id ?? null });
      return inv;
    });
    res.json((await conEstado([inv]))[0]);
  } catch (err) {
    responderError(res, err, "Error al cancelar la inversión");
  }
});

// Vuelve a vigente: se borra el rescate final; los parciales quedan.
router.post("/financieras/:id/reabrir", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const inv = await sequelize.transaction(async (t) => {
      const inv = await InversionFinanciera.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
      if (!inv) throw new RescateError("Inversión no encontrada", 404);
      await reabrirInversion(inv, { transaction: t });
      return inv;
    });
    res.json((await conEstado([inv]))[0]);
  } catch (err) {
    responderError(res, err, "Error al reabrir la inversión");
  }
});

router.delete("/financieras/:id", authMiddleware, soloAdmin, async (req, res) => {
  try {
    const inv = await InversionFinanciera.findByPk(req.params.id);
    if (!inv) return res.status(404).json({ message: "Inversión no encontrada" });
    await sequelize.transaction(async (t) => {
      // Se lleva la compra y sus rescates: ninguno puede ser de un mes cerrado.
      const rescates = await RescateInversion.findAll({ where: { inversion_id: inv.id }, attributes: ["fecha"], transaction: t });
      await verificarPeriodo([inv.fecha_confeccion, ...rescates.map((r) => r.fecha)], t, "la inversión");
      await ValuacionInversion.destroy({ where: { inversion_id: inv.id }, transaction: t });
      await borrarRescatesDe(inv, { transaction: t });
      await inv.destroy({ transaction: t });
    });
    res.json({ message: "Eliminada" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al eliminar la inversión" });
  }
});

// ═══════════════════════════════ Bienes de uso ═══════════════════════════════

async function bienesConEstado(bienes) {
  const hoy = hoyArgentina();
  const obraIds = [...new Set(bienes.map((b) => b.obra_id).filter(Boolean))];
  const obras = obraIds.length ? await Obra.findAll({ where: { id: { [Op.in]: obraIds } }, paranoid: false }) : [];
  const nombre = new Map(obras.map((o) => [o.id, o.nombre]));
  return bienes.map((b) => ({
    ...b.toJSON(),
    nombre_clase: CLASES_BIEN[b.clase]?.texto || b.clase,
    destino: b.obra_id ? (nombre.get(b.obra_id) || `Obra ${b.obra_id}`) : "Oficina",
    calculo: estadoBien(b, hoy),
  }));
}

function validarBien(b) {
  if (!enLista(b.clase, CLASES)) return "Clase de bien inválida";
  if (!esTexto(b.descripcion)) return "Falta la descripción";
  if (!esFecha(b.fecha_alta)) return "Falta la fecha de alta";
  if (!esFechaNoFutura(b.fecha_alta)) return "La fecha de alta no puede ser posterior a hoy";
  if (!positivo(b.valor_origen)) return "Falta el valor de origen";
  const vida = Number(b.vida_util_anios ?? CLASES_BIEN[b.clase]?.vida);
  if (!Number.isInteger(vida) || vida < 1 || vida > 50) return "La vida útil tiene que ser un número entero de años (1 a 50)";
  const residual = Number(b.valor_residual || 0);
  if (!(residual >= 0) || residual >= Number(b.valor_origen)) return "El valor residual tiene que ser menor al valor de origen";
  return null;
}

// GET /api/inversiones/bienes?clase=&obra_id=&estado=activo|baja
router.get("/bienes", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const where = {};
    if (enLista(req.query.clase, CLASES)) where.clase = req.query.clase;
    if (req.query.obra_id === "oficina") where.obra_id = null;
    else if (req.query.obra_id) where.obra_id = Number(req.query.obra_id);
    if (req.query.estado === "activo") where.fecha_baja = null;
    if (req.query.estado === "baja") where.fecha_baja = { [Op.ne]: null };
    const bienes = await bienesConEstado(await BienUso.findAll({ where, order: [["fecha_alta", "DESC"]] }));

    const resumen = {};
    for (const c of CLASES) resumen[c] = { clase: c, nombre: CLASES_BIEN[c].texto, cantidad: 0, valor_origen: 0, depreciacion_ejercicio: 0, depreciacion_acumulada: 0, valor_residual_contable: 0 };
    for (const b of bienes) {
      if (b.fecha_baja) continue;
      const t = resumen[b.clase];
      t.cantidad++;
      t.valor_origen = r2(t.valor_origen + Number(b.valor_origen));
      t.depreciacion_ejercicio = r2(t.depreciacion_ejercicio + b.calculo.depreciacion_ejercicio);
      t.depreciacion_acumulada = r2(t.depreciacion_acumulada + b.calculo.depreciacion_acumulada);
      t.valor_residual_contable = r2(t.valor_residual_contable + b.calculo.valor_residual_contable);
    }
    res.json({ bienes, resumen: Object.values(resumen), vidas_utiles: CLASES_BIEN });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener los bienes de uso" });
  }
});

router.post("/bienes", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const b = req.body;
    const error = validarBien(b);
    if (error) return res.status(400).json({ message: error });
    if (b.obra_id && !(await Obra.findByPk(b.obra_id))) return res.status(404).json({ message: "La obra no existe" });
    // La depreciación arranca en el alta y es costo de la obra.
    await verificarPeriodo(b.fecha_alta, null, "el bien de uso");
    const bien = await BienUso.create({
      clase: b.clase, descripcion: String(b.descripcion).trim().slice(0, 300),
      identificacion: b.identificacion || null, fecha_alta: b.fecha_alta,
      valor_origen: r2(b.valor_origen),
      vida_util_anios: Number(b.vida_util_anios ?? CLASES_BIEN[b.clase].vida),
      valor_residual: r2(b.valor_residual || 0),
      obra_id: b.obra_id || null, gasto_id: b.gasto_id || null, gasto_admin_id: b.gasto_admin_id || null,
      observaciones: b.observaciones || null, creado_por_id: req.user?.id ?? null,
    });
    res.status(201).json((await bienesConEstado([bien]))[0]);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al dar de alta el bien" });
  }
});

router.put("/bienes/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const bien = await BienUso.findByPk(req.params.id);
    if (!bien) return res.status(404).json({ message: "Bien no encontrado" });
    const d = soloCampos(req.body, [
      "clase", "descripcion", "identificacion", "fecha_alta", "valor_origen", "vida_util_anios",
      "valor_residual", "obra_id", "gasto_id", "gasto_admin_id", "observaciones",
    ]);
    const error = validarBien({ ...bien.toJSON(), ...d });
    if (error) return res.status(400).json({ message: error });
    if (d.obra_id === "" || d.obra_id === undefined) delete d.obra_id;
    if (req.body.obra_id === null || req.body.obra_id === "") d.obra_id = null;
    const DEPRECIACION = ["fecha_alta", "valor_origen", "vida_util_anios", "valor_residual", "obra_id"];
    if (DEPRECIACION.some((k) => k in d && !mismoValor(d[k], bien[k]))) {
      await verificarPeriodo([bien.fecha_alta, d.fecha_alta], null, "el bien de uso");
    }
    await bien.update(d);
    res.json((await bienesConEstado([bien]))[0]);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al actualizar el bien" });
  }
});

router.post("/bienes/:id/baja", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const bien = await BienUso.findByPk(req.params.id);
    if (!bien) return res.status(404).json({ message: "Bien no encontrado" });
    const b = req.body;
    if (!validar(res, [
      [!bien.fecha_baja, "El bien ya está dado de baja"],
      [esFecha(b.fecha_baja), "Falta la fecha de baja"],
      [!esFecha(b.fecha_baja) || esFechaNoFutura(b.fecha_baja), "La fecha de baja no puede ser posterior a hoy"],
      [!esFecha(b.fecha_baja) || String(b.fecha_baja) >= String(bien.fecha_alta), "La baja no puede ser anterior al alta"],
      [esTexto(b.motivo_baja), "Falta el motivo de la baja (venta, rotura, robo...)"],
      [b.valor_venta === undefined || b.valor_venta === null || b.valor_venta === "" || esMonto(b.valor_venta, { permitirCero: true }),
        "El valor de venta tiene que ser un número"],
    ])) return;
    await verificarPeriodo(b.fecha_baja, null, "la baja del bien");
    await bien.update({
      fecha_baja: b.fecha_baja, motivo_baja: String(b.motivo_baja).trim().slice(0, 300),
      valor_venta: num(b.valor_venta),
    });
    res.json((await bienesConEstado([bien]))[0]);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al dar de baja el bien" });
  }
});

router.post("/bienes/:id/reactivar", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const bien = await BienUso.findByPk(req.params.id);
    if (!bien) return res.status(404).json({ message: "Bien no encontrado" });
    await verificarPeriodo(bien.fecha_baja, null, "la baja del bien");
    await bien.update({ fecha_baja: null, motivo_baja: null, valor_venta: null });
    res.json((await bienesConEstado([bien]))[0]);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al reactivar el bien" });
  }
});

router.delete("/bienes/:id", authMiddleware, soloAdmin, async (req, res) => {
  try {
    const bien = await BienUso.findByPk(req.params.id);
    if (!bien) return res.status(404).json({ message: "Bien no encontrado" });
    await verificarPeriodo([bien.fecha_alta, bien.fecha_baja], null, "el bien de uso");
    await bien.destroy();
    res.json({ message: "Eliminado" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al eliminar el bien" });
  }
});

export default router;
