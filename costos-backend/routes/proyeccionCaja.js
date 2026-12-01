// La proyección de caja del mes en curso y del siguiente, y lo que esperan
// cobrar los gerentes (utils/proyeccionCaja.js, models/CobroEsperado.js).
//
//   GET    /api/proyeccion-caja?mes=AAAA-MM          el mes (sin mes, el de hoy) y el siguiente
//   GET    /api/proyeccion-caja/cobros?estado=esperados|todos
//   POST   /api/proyeccion-caja/cobros               { obra_id, concepto, detalle, importe, fecha_esperada, confianza, informado_por, observaciones }
//   PUT    /api/proyeccion-caja/cobros/:id           lo mismo, y { estado: "cobrado", fecha_cobro, importe_cobrado } o { estado: "descartado" }
//   DELETE /api/proyeccion-caja/cobros/:id
//
// Un cobro esperado no es plata que entró: no pasa por períodos cerrados ni por
// ningún informe. Lo que entró de verdad se carga como siempre (certificado,
// anticipo, cobro sin obra asignada); acá solo se marca, para medir cuánto se
// corrió lo que se esperaba.

import express from "express";
import CobroEsperado from "../models/CobroEsperado.js";
import Obra from "../models/Obra.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, esFechaNoFutura, esMonto, enLista } from "../utils/validacion.js";
import { proyeccionDeCaja, esMesValido, CONCEPTOS_COBRO, CONFIANZAS } from "../utils/proyeccionCaja.js";

const router = express.Router();
const adminUOperador = hasRole(["admin", "operator"]);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const dia = (f) => (f ? String(f).slice(0, 10) : null);
const texto = (v, max) => (String(v ?? "").trim().slice(0, max) || null);
const ESTADOS = ["esperado", "cobrado", "descartado"];
const CONCEPTOS = Object.keys(CONCEPTOS_COBRO);
const MSJ_CONCEPTO = "Hay que elegir qué es: certificado, anticipo, devolución del fondo de reparo, redeterminación u otro.";
const MSJ_CONFIANZA = "Hay que elegir qué tan seguro es: seguro, probable o dudoso.";

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    if (req.query.mes && !esMesValido(req.query.mes)) return res.status(400).json({ message: "El mes va como AAAA-MM, por ejemplo 2026-11." });
    res.json(await proyeccionDeCaja({ mes: req.query.mes || undefined }));
  } catch (e) {
    console.error("Error armando la proyección de caja:", e);
    res.status(500).json({ message: "Error al armar la proyección de caja" });
  }
});

// Cada cobro con su obra y, si ya entró, cuánto se corrió de lo esperado.
function comoSale(c) {
  const cobrado = c.estado === "cobrado" && c.fecha_cobro;
  return {
    id: c.id, obra_id: c.obra_id, obra: c.obra?.nombre || null, concepto: c.concepto,
    concepto_nombre: CONCEPTOS_COBRO[c.concepto] || c.concepto, detalle: c.detalle,
    importe: r2(c.importe), fecha_esperada: dia(c.fecha_esperada), confianza: c.confianza,
    informado_por: c.informado_por, estado: c.estado, observaciones: c.observaciones,
    fecha_cobro: dia(c.fecha_cobro), importe_cobrado: c.importe_cobrado == null ? null : r2(c.importe_cobrado),
    dias_de_atraso: cobrado ? Math.round((new Date(dia(c.fecha_cobro)) - new Date(dia(c.fecha_esperada))) / 864e5) : null,
    diferencia: cobrado && c.importe_cobrado != null ? r2(Number(c.importe_cobrado) - Number(c.importe)) : null,
  };
}
const conObra = { include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"], paranoid: false }] };

router.get("/cobros", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const where = req.query.estado === "todos" ? {} : { estado: "esperado" };
    const cobros = (await CobroEsperado.findAll({ where, ...conObra, order: [["fecha_esperada", "ASC"], ["id", "ASC"]] })).map(comoSale);
    // Lo que ya entró dice cuánto se corren los estimados: el promedio de días.
    const medidos = cobros.filter((c) => c.dias_de_atraso != null);
    res.json({
      cobros,
      conceptos: CONCEPTOS.map((id) => ({ id, nombre: CONCEPTOS_COBRO[id] })),
      atraso_promedio: medidos.length ? Math.round(medidos.reduce((s, c) => s + c.dias_de_atraso, 0) / medidos.length) : null,
      medidos: medidos.length,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al traer los cobros esperados" });
  }
});

// Las reglas del alta y de la corrección, sobre cómo queda el cobro.
async function reglas(d) {
  const obra = d.obra_id ? await Obra.findByPk(d.obra_id) : null;
  return [
    [!!obra, "Falta la obra."],
    [enLista(d.concepto, CONCEPTOS), MSJ_CONCEPTO],
    [esMonto(d.importe), "El importe tiene que ser un número mayor a 0."],
    [esFecha(d.fecha_esperada), "Falta la fecha en que se espera cobrar."],
    [enLista(d.confianza, CONFIANZAS), MSJ_CONFIANZA],
    [enLista(d.estado, ESTADOS), "El estado tiene que ser esperado, cobrado o descartado."],
    [d.estado !== "cobrado" || esFecha(d.fecha_cobro), "Falta la fecha en que entró la plata."],
    [d.estado !== "cobrado" || !esFecha(d.fecha_cobro) || esFechaNoFutura(d.fecha_cobro), "La fecha en que entró no puede ser posterior a hoy."],
    [d.estado !== "cobrado" || esMonto(d.importe_cobrado), "El importe que entró tiene que ser un número mayor a 0."],
  ];
}

const datosDe = (b, actual = {}) => {
  const tiene = (k) => b[k] !== undefined;
  const estado = tiene("estado") ? b.estado : (actual.estado || "esperado");
  return {
    obra_id: tiene("obra_id") ? b.obra_id : actual.obra_id,
    concepto: tiene("concepto") ? b.concepto : (actual.concepto || "certificado"),
    detalle: tiene("detalle") ? texto(b.detalle, 200) : actual.detalle ?? null,
    importe: tiene("importe") ? b.importe : actual.importe,
    fecha_esperada: tiene("fecha_esperada") ? b.fecha_esperada : dia(actual.fecha_esperada),
    confianza: tiene("confianza") ? b.confianza : (actual.confianza || "probable"),
    informado_por: tiene("informado_por") ? texto(b.informado_por, 100) : actual.informado_por ?? null,
    observaciones: tiene("observaciones") ? texto(b.observaciones, 2000) : actual.observaciones ?? null,
    estado,
    // Lo que entró solo vale cobrado: si vuelve a esperado o se descarta, se limpia.
    fecha_cobro: estado === "cobrado" ? (tiene("fecha_cobro") ? b.fecha_cobro : dia(actual.fecha_cobro)) : null,
    importe_cobrado: estado === "cobrado"
      ? (tiene("importe_cobrado") ? b.importe_cobrado : actual.importe_cobrado ?? (tiene("importe") ? b.importe : actual.importe))
      : null,
  };
};

router.post("/cobros", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const d = datosDe(req.body || {});
    if (!validar(res, await reglas(d))) return;
    const c = await CobroEsperado.create({ ...d, creado_por_id: req.user?.id ?? null });
    res.status(201).json(comoSale(await CobroEsperado.findByPk(c.id, conObra)));
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al cargar el cobro esperado" });
  }
});

router.put("/cobros/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const c = await CobroEsperado.findByPk(req.params.id);
    if (!c) return res.status(404).json({ message: "El cobro esperado no existe" });
    const d = datosDe(req.body || {}, c.get({ plain: true }));
    if (!validar(res, await reglas(d))) return;
    await c.update(d);
    res.json(comoSale(await CobroEsperado.findByPk(c.id, conObra)));
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al corregir el cobro esperado" });
  }
});

router.delete("/cobros/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const c = await CobroEsperado.findByPk(req.params.id);
    if (!c) return res.status(404).json({ message: "El cobro esperado no existe" });
    await c.destroy();
    res.json({ message: "Cobro esperado borrado" });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al borrar el cobro esperado" });
  }
});

export default router;
