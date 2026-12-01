// Rubros y conceptos de gasto: la lista que usan los formularios de carga.
//
// La editan las contadoras (admin y operador). Un rubro o concepto no se
// borra: se desactiva, porque hay gastos que ya lo usan.
//
//   GET  /api/catalogo-gastos?categoria=&activos=1
//   POST /api/catalogo-gastos/rubros          PUT /rubros/:id
//   POST /api/catalogo-gastos/conceptos       PUT /conceptos/:id

import express from "express";
import RubroFlujo, { CATEGORIAS_FLUJO, NOMBRE_CATEGORIA, NATURALEZAS, NOMBRE_NATURALEZA } from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, enLista, soloCampos } from "../utils/validacion.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);

// ingreso: plata que entra y no se devuelve (Ingresos → Otros ingresos). Suma
// al resultado; nunca se ofrece al cargar un gasto.
export const DESTINOS = ["gasto", "socio", "otras_empresas", "ingreso"];
export const MOVIMIENTOS_SOCIO = ["retiro", "aporte", "reintegro"];
const SUBTIPOS_OBRA = ["propio", "subcontratista", "compra", "alquiler", "mantenimiento", "combustible",
  "sellado", "seguros", "caucion", "libreria", "otros", "maquinaria", "rodado", "herramientas", "computacion", "mobiliario"];
const CATEGORIAS_ADMIN = ["sueldo", "servicios", "alquiler", "vehiculos", "impuestos", "otro", "materiales", "equipos", "inversiones"];

const IMPUESTOS = ["iva", "ganancias", "anticipo_ganancias", "iibb"];
const bool = (v) => v === true || v === "true" || v === 1 || v === "1";
const vacio = (v) => v === undefined || v === null || v === "";

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const where = {};
    if (enLista(req.query.categoria, CATEGORIAS_FLUJO)) where.categoria = req.query.categoria;
    const soloActivos = req.query.activos === "1";
    if (soloActivos) where.activo = true;
    const rubros = await RubroFlujo.findAll({
      where,
      include: [{ model: ConceptoGasto, as: "conceptos", required: false }],
      order: [["categoria", "ASC"], ["orden", "ASC"], ["nombre", "ASC"]],
    });
    res.json({
      rubros: rubros.map((r) => {
        const j = r.toJSON();
        j.conceptos = (j.conceptos || [])
          .filter((c) => !soloActivos || c.activo)
          .sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre));
        return j;
      }),
      categorias: CATEGORIAS_FLUJO.map((c) => ({ id: c, nombre: NOMBRE_CATEGORIA[c] })),
      naturalezas: NATURALEZAS.map((n) => ({ id: n, nombre: NOMBRE_NATURALEZA[n] })),
    });
  } catch (e) {
    console.error("Error obteniendo el catálogo:", e);
    res.status(500).json({ message: "Error al obtener los rubros y conceptos" });
  }
});

function validarRubro(res, d, parcial) {
  return validar(res, [
    [parcial && d.nombre === undefined || String(d.nombre || "").trim().length > 1, "Falta el nombre del rubro."],
    [parcial && d.categoria === undefined || enLista(d.categoria, CATEGORIAS_FLUJO), "Categoría inválida."],
    [d.naturaleza === undefined || enLista(d.naturaleza, NATURALEZAS), "Naturaleza inválida."],
    [d.destino === undefined || enLista(d.destino, DESTINOS), "Destino inválido."],
    [vacio(d.movimiento_socio) || enLista(d.movimiento_socio, MOVIMIENTOS_SOCIO), "Movimiento de socio inválido."],
    [d.destino !== "socio" || enLista(d.movimiento_socio, MOVIMIENTOS_SOCIO), "Un rubro de socios necesita decir si es retiro, aporte o reintegro."],
    [vacio(d.subtipo) || enLista(d.subtipo, SUBTIPOS_OBRA), "Subtipo inválido."],
    [vacio(d.categoria_admin) || enLista(d.categoria_admin, CATEGORIAS_ADMIN), "Categoría administrativa inválida."],
    [vacio(d.a_cuenta_impuesto) || enLista(d.a_cuenta_impuesto, IMPUESTOS), "Impuesto inválido."],
  ]);
}

function limpiarRubro(d) {
  const r = { ...d };
  if (r.nombre !== undefined) r.nombre = String(r.nombre).trim().toUpperCase();
  for (const k of ["pide_periodo", "pide_bien", "activo"]) if (r[k] !== undefined) r[k] = bool(r[k]);
  for (const k of ["movimiento_socio", "subtipo", "categoria_admin", "observacion", "a_cuenta_impuesto"]) if (r[k] !== undefined && vacio(r[k])) r[k] = null;
  // Lo que no es gasto no suma al costo: el destino arrastra la naturaleza.
  if (r.destino === "socio" || r.destino === "otras_empresas") r.naturaleza = "movimiento";
  // Un ingreso es ingreso de las dos formas: por destino y por naturaleza. La
  // categoría no le dice nada a un ingreso, pero el catálogo la pide.
  if (r.destino === "ingreso" || r.naturaleza === "ingreso") {
    r.destino = "ingreso";
    r.naturaleza = "ingreso";
    r.categoria = "administrativos_financieros";
    r.movimiento_socio = null;
  }
  if (r.destino === "gasto") r.movimiento_socio = null;
  return r;
}

const CAMPOS_RUBRO = ["nombre", "categoria", "naturaleza", "observacion", "orden", "activo",
  "pide_periodo", "pide_bien", "destino", "movimiento_socio", "subtipo", "categoria_admin", "a_cuenta_impuesto"];

router.post("/rubros", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const d = limpiarRubro(soloCampos(req.body, CAMPOS_RUBRO));
    if (!validarRubro(res, d, false)) return;
    if (await RubroFlujo.findOne({ where: { nombre: d.nombre } })) {
      return res.status(409).json({ message: `Ya existe el rubro "${d.nombre}".` });
    }
    const max = (await RubroFlujo.max("orden", { where: { categoria: d.categoria } })) || 0;
    const rubro = await RubroFlujo.create({
      naturaleza: "gasto", destino: "gasto", ...d, orden: Number(d.orden) || max + 1, creado_por_id: req.user?.id ?? null,
    });
    res.status(201).json(rubro);
  } catch (e) {
    console.error("Error creando el rubro:", e);
    res.status(500).json({ message: "Error al crear el rubro" });
  }
});

router.put("/rubros/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const rubro = await RubroFlujo.findByPk(req.params.id);
    if (!rubro) return res.status(404).json({ message: "El rubro no existe" });
    const d = limpiarRubro(soloCampos(req.body, CAMPOS_RUBRO));
    if (!validarRubro(res, { ...rubro.toJSON(), ...d }, true)) return;
    if (d.nombre && d.nombre !== rubro.nombre && await RubroFlujo.findOne({ where: { nombre: d.nombre } })) {
      return res.status(409).json({ message: `Ya existe el rubro "${d.nombre}".` });
    }
    await rubro.update(d);
    res.json(rubro);
  } catch (e) {
    console.error("Error actualizando el rubro:", e);
    res.status(500).json({ message: "Error al actualizar el rubro" });
  }
});

const CAMPOS_CONCEPTO = ["rubro_id", "nombre", "pide_periodo", "pide_bien", "subtipo", "orden", "activo", "a_cuenta_impuesto"];

function limpiarConcepto(d) {
  const c = { ...d };
  if (c.nombre !== undefined) c.nombre = String(c.nombre).trim();
  for (const k of ["pide_periodo", "pide_bien", "activo"]) if (c[k] !== undefined) c[k] = bool(c[k]);
  if (c.subtipo !== undefined && vacio(c.subtipo)) c.subtipo = null;
  if (c.a_cuenta_impuesto !== undefined && vacio(c.a_cuenta_impuesto)) c.a_cuenta_impuesto = null;
  return c;
}

router.post("/conceptos", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const d = limpiarConcepto(soloCampos(req.body, CAMPOS_CONCEPTO));
    const rubro = d.rubro_id ? await RubroFlujo.findByPk(d.rubro_id) : null;
    if (!validar(res, [
      [!!rubro, "El rubro no existe."],
      [String(d.nombre || "").length > 1, "Falta el nombre del concepto."],
      [vacio(d.subtipo) || enLista(d.subtipo, SUBTIPOS_OBRA), "Subtipo inválido."],
      [vacio(d.a_cuenta_impuesto) || enLista(d.a_cuenta_impuesto, IMPUESTOS), "Impuesto inválido."],
    ])) return;
    const repetido = (await ConceptoGasto.findAll({ where: { rubro_id: rubro.id } }))
      .some((c) => c.nombre.toLowerCase() === d.nombre.toLowerCase());
    if (repetido) return res.status(409).json({ message: `"${d.nombre}" ya está en ${rubro.nombre}.` });
    const max = (await ConceptoGasto.max("orden", { where: { rubro_id: rubro.id } })) ?? -1;
    const concepto = await ConceptoGasto.create({ ...d, orden: d.orden !== undefined ? Number(d.orden) : max + 1 });
    res.status(201).json(concepto);
  } catch (e) {
    console.error("Error creando el concepto:", e);
    res.status(500).json({ message: "Error al crear el concepto" });
  }
});

router.put("/conceptos/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const concepto = await ConceptoGasto.findByPk(req.params.id);
    if (!concepto) return res.status(404).json({ message: "El concepto no existe" });
    const d = limpiarConcepto(soloCampos(req.body, CAMPOS_CONCEPTO.filter((k) => k !== "rubro_id")));
    if (!validar(res, [
      [d.nombre === undefined || d.nombre.length > 1, "Falta el nombre del concepto."],
      [vacio(d.subtipo) || enLista(d.subtipo, SUBTIPOS_OBRA), "Subtipo inválido."],
      [vacio(d.a_cuenta_impuesto) || enLista(d.a_cuenta_impuesto, IMPUESTOS), "Impuesto inválido."],
    ])) return;
    await concepto.update(d);
    res.json(concepto);
  } catch (e) {
    console.error("Error actualizando el concepto:", e);
    res.status(500).json({ message: "Error al actualizar el concepto" });
  }
});

export default router;
