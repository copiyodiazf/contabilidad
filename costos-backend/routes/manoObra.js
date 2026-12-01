// Mano de obra: configuración y espejo de la asistencia.
//
// Acá vive lo que hay que dejar listo ANTES de poder liquidar una quincena:
//   · el mapeo de obras (la obra de acá contra la obra del sistema de asistencia)
//   · los jornales por categoría, con vigencia
//   · las cargas sociales y la regla de horas extra, también con vigencia
//   · la importación del espejo
//
// Jornales y parámetros son datos cargables por pantalla, no constantes: la
// UOCRA los actualiza varias veces al año y quien los tiene que cambiar es la
// contadora, no el que escribe el código.

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import Empleado, {
  CATEGORIAS, RELACIONES, SITUACIONES, TIPOS_EMPLEADO, TODAS_LAS_CATEGORIAS,
  CATEGORIAS_OBRA, CATEGORIAS_ADMINISTRATIVO, categoriasDeTipo,
} from "../models/Empleado.js";
import { cuitValido, normalizarCuit } from "../models/ReceptorFactura.js";
import { leerNomina, proponerCarga, categoriaDeSector, cuitConVerificador } from "../utils/nominaEmpleados.js";
import { cambiarDeObra, historialDeObras, obraDesdeDe, ObraEmpleadoError } from "../utils/empleadosObras.js";
import {
  MOTIVOS_BAJA, darDeBaja, volverADarDeAlta, anularBaja, bajasAbiertasDe, historialDeBajas, BajaEmpleadoError,
} from "../utils/empleadosBajas.js";
import multer from "multer";
import { conContexto } from "../utils/contextoPedido.js";

const subida = multer({ defParamCharset: "utf8", storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
// conContexto: que lo que se guarde después de leer el archivo sepa quién lo pidió (registro de cambios).
conContexto(subida);
import Asistencia from "../models/Asistencia.js";
import MapeoObra from "../models/MapeoObra.js";
import Jornal from "../models/Jornal.js";
import ParametroManoObra from "../models/ParametroManoObra.js";
import Obra from "../models/Obra.js";
import Usuario from "../models/Usuario.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import {
  estaConfigurado,
  probarConexion,
  obrasDelOrigen,
  importarEmpleados,
  importarAsistencias,
  importarTodo,
  estadoDelEspejo,
} from "../utils/importarAsistencia.js";
import { validar, esFecha, esFechaNoFutura, esMonto, enLista, soloCampos } from "../utils/validacion.js";
import { hoyArgentina } from "../utils/fechas.js";
import { empresa } from "../config/empresa.js";
import { mensajeParaPantalla } from "../utils/mensajeDeError.js";

const router = express.Router();

// Los jornales y las cargas sociales son plata: los toca admin. El resto del
// módulo lo lee cualquiera que ya pueda ver costos.
const soloAdmin = hasRole([ROLES.ADMIN]);
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);

// toISOString() pasa por UTC: en Argentina, despues de las 21:00 devuelve
// MAÑANA. hoyArgentina() usa la zona horaria de verdad.
const hoy = () => hoyArgentina();
const aNumero = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

// ───────────────────────────────── Estado ─────────────────────────────────

// Un solo llamado que contesta "¿puedo liquidar?" y, si no, qué falta.
router.get("/estado", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const espejo = await estadoDelEspejo();

    const jornalesVigentes = await Jornal.findAll({
      where: { [Op.or]: [{ vigencia_hasta: null }, { vigencia_hasta: { [Op.gte]: hoy() } }] },
      order: [["categoria", "ASC"]],
    });
    const conJornal = new Set(jornalesVigentes.map((j) => j.categoria));
    const categoriasSinJornal = CATEGORIAS.filter((c) => !conJornal.has(c));

    const parametros = await ParametroManoObra.vigenteEn(hoy());

    // Lo que falta para poder liquidar, en el orden en que hay que resolverlo.
    const faltantes = [];
    if (!espejo.configurado) {
      faltantes.push("Falta configurar la conexión al sistema de asistencia (variables ASISTENCIA_DB_*).");
    }
    if (!espejo.obrasMapeadas) {
      faltantes.push("Ninguna obra está mapeada contra el sistema de asistencia.");
    }
    if (!espejo.asistencias) {
      faltantes.push("Todavía no se importó ninguna asistencia.");
    }
    if (!parametros) {
      faltantes.push("Faltan las cargas sociales y la regla de horas extra.");
    }
    if (categoriasSinJornal.length) {
      faltantes.push(`Faltan jornales vigentes para: ${categoriasSinJornal.join(", ")}.`);
    }

    return res.json({
      ...espejo,
      jornalesVigentes,
      categoriasSinJornal,
      parametros,
      puedeLiquidar: faltantes.length === 0,
      faltantes,
    });
  } catch (e) {
    console.error("Error obteniendo el estado de mano de obra:", e);
    return res.status(500).json({ error: "Error al obtener el estado" });
  }
});

// ───────────────────────────── Mapeo de obras ─────────────────────────────

// Las obras del sistema de asistencia, con cuál obra de acá está mapeada cada
// una. Es la pantalla donde se arma el mapeo.
router.get("/mapeo", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    if (!estaConfigurado()) {
      return res.json({ configurado: false, origen: [], mapeos: [], obras: [] });
    }
    const [origen, mapeos, obras] = await Promise.all([
      obrasDelOrigen(),
      MapeoObra.findAll({
        include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
        order: [["origen_obra_id", "ASC"]],
      }),
      Obra.findAll({ attributes: ["id", "nombre", "activa"], order: [["nombre", "ASC"]] }),
    ]);

    const porOrigen = new Map(mapeos.map((m) => [Number(m.origen_obra_id), m]));
    return res.json({
      configurado: true,
      obras,
      origen: origen.map((o) => ({ ...o, mapeo: porOrigen.get(Number(o.id)) ?? null })),
      mapeos,
    });
  } catch (e) {
    console.error("Error obteniendo el mapeo de obras:", e);
    return res.status(500).json({ error: mensajeParaPantalla(e, "Error al obtener el mapeo") });
  }
});

router.post("/mapeo", authMiddleware, adminUOperador, async (req, res) => {
  const { obra_id, origen_obra_id, origen_obra_nombre } = req.body || {};
  if (!validar(res, [
    [Number.isInteger(Number(obra_id)) && Number(obra_id) > 0, "Elegí la obra de este sistema."],
    [Number.isInteger(Number(origen_obra_id)) && Number(origen_obra_id) > 0, "Falta la obra del sistema de asistencia."],
  ])) return;

  try {
    const obra = await Obra.findByPk(obra_id);
    if (!obra) return res.status(404).json({ message: "La obra no existe." });

    // Una obra del origen apunta a una sola obra de acá: si ya estaba mapeada,
    // se reapunta en vez de crear un segundo mapeo que duplicaría el costo.
    const [mapeo, creado] = await MapeoObra.findOrCreate({
      where: { origen: "asistencia", origen_obra_id: Number(origen_obra_id) },
      defaults: {
        obra_id: Number(obra_id),
        origen_obra_nombre: origen_obra_nombre || null,
        activo: true,
      },
    });
    if (!creado) {
      await mapeo.update({
        obra_id: Number(obra_id),
        origen_obra_nombre: origen_obra_nombre || mapeo.origen_obra_nombre,
        activo: true,
      });
    }
    return res.status(creado ? 201 : 200).json(mapeo);
  } catch (e) {
    console.error("Error guardando el mapeo:", e);
    return res.status(500).json({ error: "Error al guardar el mapeo" });
  }
});

router.delete("/mapeo/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const mapeo = await MapeoObra.findByPk(req.params.id);
    if (!mapeo) return res.status(404).json({ message: "El mapeo no existe." });

    // Las asistencias ya importadas se quedan donde están: borrar el mapeo no
    // puede borrar meses de datos. Solo deja de traer las nuevas.
    const importadas = await Asistencia.count({ where: { obra_id: mapeo.obra_id } });
    await mapeo.destroy();
    return res.json({
      ok: true,
      mensaje: importadas
        ? `Mapeo eliminado. Las ${importadas} asistencias ya importadas siguen en la obra; ` +
          `si querés sacarlas hay que hacerlo desde la obra.`
        : "Mapeo eliminado.",
    });
  } catch (e) {
    console.error("Error eliminando el mapeo:", e);
    return res.status(500).json({ error: "Error al eliminar el mapeo" });
  }
});

// ─────────────────────────────── Importación ───────────────────────────────

router.get("/conexion", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    if (!estaConfigurado()) {
      return res.json({
        ok: false,
        configurado: false,
        mensaje: "Falta configurar las variables ASISTENCIA_DB_* en el servidor.",
      });
    }
    return res.json({ configurado: true, ...(await probarConexion()) });
  } catch (e) {
    // Un error de conexión no es un 500 del sistema: es información útil para
    // la pantalla.
    return res.json({ ok: false, configurado: true, error: e.message });
  }
});

router.post("/importar", authMiddleware, adminUOperador, async (req, res) => {
  const { desde, hasta } = req.body || {};
  if (!validar(res, [
    [!desde || esFecha(desde), "La fecha 'desde' no es válida."],
    [!hasta || esFecha(hasta), "La fecha 'hasta' no es válida."],
    [!desde || !hasta || desde <= hasta, "La fecha 'desde' no puede ser posterior a 'hasta'."],
  ])) return;

  try {
    if (!estaConfigurado()) {
      return res.status(400).json({ message: "La conexión al sistema de asistencia no está configurada." });
    }
    const resultado = await importarTodo({ desde: desde || null, hasta: hasta || null });
    return res.json({ ok: true, ...resultado });
  } catch (e) {
    console.error("Error importando desde asistencia:", e);
    return res.status(500).json({ error: mensajeParaPantalla(e, "Error al importar") });
  }
});

// ───────────────────────────────── Jornales ─────────────────────────────────

router.get("/jornales", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const jornales = await Jornal.findAll({
      include: [{ model: Usuario, as: "creadoPor", attributes: ["id", "nombre"] }],
      order: [
        ["categoria", "ASC"],
        ["vigencia_desde", "DESC"],
      ],
    });
    return res.json(jornales);
  } catch (e) {
    console.error("Error obteniendo jornales:", e);
    return res.status(500).json({ error: "Error al obtener los jornales" });
  }
});

// Cargar un jornal nuevo no pisa el anterior: le pone fecha de cierre. Así queda
// la serie histórica y una quincena vieja se puede recalcular con el valor que
// regía entonces.
router.post("/jornales", authMiddleware, soloAdmin, async (req, res) => {
  const { categoria, monto, vigencia_desde, observacion } = req.body || {};
  if (!validar(res, [
    [enLista(categoria, CATEGORIAS), `Categoría inválida. Debe ser una de: ${CATEGORIAS.join(", ")}.`],
    [esMonto(monto), "El monto del jornal tiene que ser un número mayor a cero."],
    [esFecha(vigencia_desde), "La fecha de vigencia no es válida."],
  ])) return;

  const t = await sequelize.transaction();
  try {
    const desde = String(vigencia_desde).slice(0, 10);

    const yaHay = await Jornal.findOne({
      where: { categoria, vigencia_desde: desde },
      transaction: t,
    });
    if (yaHay) {
      await t.rollback();
      return res.status(409).json({
        message: `Ya hay un jornal de ${categoria} con vigencia desde el ${desde}. Editalo o elegí otra fecha.`,
      });
    }

    // Cerrar el anterior el día previo al nuevo.
    const anterior = await Jornal.findOne({
      where: { categoria, vigencia_desde: { [Op.lt]: desde }, vigencia_hasta: null },
      order: [["vigencia_desde", "DESC"]],
      transaction: t,
    });
    if (anterior) {
      const d = new Date(desde + "T00:00:00Z");
      d.setUTCDate(d.getUTCDate() - 1);
      await anterior.update({ vigencia_hasta: d.toISOString().slice(0, 10) }, { transaction: t });
    }

    const jornal = await Jornal.create(
      {
        categoria,
        monto: Number(monto),
        vigencia_desde: desde,
        vigencia_hasta: null,
        observacion: observacion || null,
        creado_por_id: req.user?.id ?? null,
      },
      { transaction: t }
    );

    await t.commit();
    return res.status(201).json(jornal);
  } catch (e) {
    await t.rollback();
    console.error("Error creando el jornal:", e);
    return res.status(500).json({ error: "Error al crear el jornal" });
  }
});

router.put("/jornales/:id", authMiddleware, soloAdmin, async (req, res) => {
  try {
    const jornal = await Jornal.findByPk(req.params.id);
    if (!jornal) return res.status(404).json({ message: "El jornal no existe." });

    const campos = soloCampos(req.body || {}, ["monto", "observacion"]);
    if (!validar(res, [
      [campos.monto === undefined || esMonto(campos.monto), "El monto tiene que ser un número mayor a cero."],
    ])) return;

    await jornal.update(campos);
    return res.json(jornal);
  } catch (e) {
    console.error("Error editando el jornal:", e);
    return res.status(500).json({ error: "Error al editar el jornal" });
  }
});

router.delete("/jornales/:id", authMiddleware, soloAdmin, async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const jornal = await Jornal.findByPk(req.params.id, { transaction: t });
    if (!jornal) {
      await t.rollback();
      return res.status(404).json({ message: "El jornal no existe." });
    }

    // Al borrar el vigente, el anterior vuelve a quedar abierto: si no, la
    // categoría se queda sin jornal y la liquidación falla sin explicar por qué.
    if (!jornal.vigencia_hasta) {
      const anterior = await Jornal.findOne({
        where: {
          categoria: jornal.categoria,
          vigencia_desde: { [Op.lt]: jornal.vigencia_desde },
        },
        order: [["vigencia_desde", "DESC"]],
        transaction: t,
      });
      if (anterior) await anterior.update({ vigencia_hasta: null }, { transaction: t });
    }

    await jornal.destroy({ transaction: t });
    await t.commit();
    return res.json({ ok: true });
  } catch (e) {
    await t.rollback();
    console.error("Error eliminando el jornal:", e);
    return res.status(500).json({ error: "Error al eliminar el jornal" });
  }
});

// ──────────────────────────────── Parámetros ────────────────────────────────

router.get("/parametros", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const parametros = await ParametroManoObra.findAll({
      include: [{ model: Usuario, as: "creadoPor", attributes: ["id", "nombre"] }],
      order: [["vigencia_desde", "DESC"]],
    });
    return res.json(parametros);
  } catch (e) {
    console.error("Error obteniendo parámetros:", e);
    return res.status(500).json({ error: "Error al obtener los parámetros" });
  }
});

router.post("/parametros", authMiddleware, soloAdmin, async (req, res) => {
  const {
    cargas_sociales_pct,
    jornada_horas,
    factor_extra_50,
    factor_extra_100,
    dia_sin_salida_paga_jornada,
    vigencia_desde,
  } = req.body || {};

  const cargas = aNumero(cargas_sociales_pct);
  const jornada = aNumero(jornada_horas);
  const f50 = aNumero(factor_extra_50);
  const f100 = aNumero(factor_extra_100);

  if (!validar(res, [
    [esFecha(vigencia_desde), "La fecha de vigencia no es válida."],
    [
      Number.isFinite(cargas) && cargas >= 0 && cargas <= 300,
      "Las cargas sociales tienen que ser un porcentaje entre 0 y 300.",
    ],
    [Number.isFinite(jornada) && jornada > 0 && jornada <= 24, "La jornada tiene que estar entre 1 y 24 horas."],
    [Number.isFinite(f50) && f50 >= 1, "El factor de hora extra al 50% no puede ser menor a 1."],
    [Number.isFinite(f100) && f100 >= 1, "El factor de hora extra al 100% no puede ser menor a 1."],
    [f100 >= f50, "La hora extra al 100% no puede valer menos que la del 50%."],
  ])) return;

  const t = await sequelize.transaction();
  try {
    const desde = String(vigencia_desde).slice(0, 10);

    const yaHay = await ParametroManoObra.findOne({ where: { vigencia_desde: desde }, transaction: t });
    if (yaHay) {
      await t.rollback();
      return res.status(409).json({
        message: `Ya hay parámetros con vigencia desde el ${desde}. Editalos o elegí otra fecha.`,
      });
    }

    const anterior = await ParametroManoObra.findOne({
      where: { vigencia_desde: { [Op.lt]: desde }, vigencia_hasta: null },
      order: [["vigencia_desde", "DESC"]],
      transaction: t,
    });
    if (anterior) {
      const d = new Date(desde + "T00:00:00Z");
      d.setUTCDate(d.getUTCDate() - 1);
      await anterior.update({ vigencia_hasta: d.toISOString().slice(0, 10) }, { transaction: t });
    }

    const creado = await ParametroManoObra.create(
      {
        cargas_sociales_pct: cargas,
        jornada_horas: jornada,
        factor_extra_50: f50,
        factor_extra_100: f100,
        dia_sin_salida_paga_jornada: dia_sin_salida_paga_jornada !== false,
        vigencia_desde: desde,
        vigencia_hasta: null,
        creado_por_id: req.user?.id ?? null,
      },
      { transaction: t }
    );

    await t.commit();
    return res.status(201).json(creado);
  } catch (e) {
    await t.rollback();
    console.error("Error creando los parámetros:", e);
    return res.status(500).json({ error: "Error al crear los parámetros" });
  }
});

// ───────────────────────────────── Empleados ─────────────────────────────────

router.get("/empleados", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { obra_id, categoria, activo, q, tipo, situacion } = req.query;
    const where = {};
    if (obra_id === "sin") where.obra_id = null;
    else if (obra_id) where.obra_id = Number(obra_id);
    if (categoria && enLista(categoria, TODAS_LAS_CATEGORIAS)) where.categoria = categoria;
    if (tipo && enLista(tipo, TIPOS_EMPLEADO)) where.tipo = tipo;
    if (situacion && enLista(situacion, SITUACIONES)) where.situacion = situacion;
    if (activo === "true" || activo === "false") where.activo = activo === "true";
    if (q) {
      where[Op.or] = [
        { nombre: { [Op.like]: `%${q}%` } },
        { apellido: { [Op.like]: `%${q}%` } },
        { dni: { [Op.like]: `%${q}%` } },
        { cuit: { [Op.like]: `%${String(q).replace(/[-\s]/g, "")}%` } },
      ];
    }

    const empleados = await Empleado.findAll({
      where,
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
      order: [
        ["activo", "DESC"],
        ["apellido", "ASC"],
        ["nombre", "ASC"],
      ],
    });
    const desde = await obraDesdeDe(empleados.filter((e) => e.obra_id).map((e) => e.id));
    const bajas = await bajasAbiertasDe(empleados.filter((e) => !e.activo).map((e) => e.id));
    return res.json(empleados.map((e) => ({
      ...e.toJSON(), obra_desde: desde.get(e.id) ?? null, baja: bajas.get(e.id) ?? null,
    })));
  } catch (e) {
    console.error("Error obteniendo empleados:", e);
    return res.status(500).json({ error: "Error al obtener los empleados" });
  }
});

// Las categorías de cada tipo, para los formularios.
router.get("/empleados/categorias", authMiddleware, puedeVerCostos, (req, res) => {
  res.json({ obra: CATEGORIAS_OBRA, administrativo: CATEGORIAS_ADMINISTRATIVO });
});

// Los motivos de baja, con el texto que se lee en pantalla.
router.get("/empleados/motivos-baja", authMiddleware, puedeVerCostos, (req, res) => {
  res.json(MOTIVOS_BAJA);
});

// Valida y normaliza los datos del legajo. Devuelve { datos } o { error }.
// `actual` es el empleado que se edita (null en un alta).
function datosDeLegajo(body, actual) {
  const campos = actual?.origen === "asistencia"
    // Nombre, DNI, categoría y estado los pisa la próxima importación: de un
    // empleado importado se editan solo los datos que la asistencia no tiene.
    ? ["cuit", "sueldo_mensual"]
    // La obra no va acá: cambiarla deja su tramo en la historia (obraPedida).
    // Tampoco si está activo: la baja tiene su fecha y su motivo (/empleados/baja).
    : ["nombre", "apellido", "dni", "cuit", "tipo", "categoria", "sueldo_mensual", "fecha_ingreso"];
  const d = soloCampos(body || {}, campos);

  for (const k of ["nombre", "apellido", "dni"]) {
    if (d[k] !== undefined) d[k] = String(d[k] ?? "").trim() || null;
  }
  if (d.cuit !== undefined) d.cuit = d.cuit ? normalizarCuit(d.cuit) : null;
  if (d.sueldo_mensual !== undefined) d.sueldo_mensual = aNumero(d.sueldo_mensual);
  if (d.fecha_ingreso === "") d.fecha_ingreso = null;

  const tipo = d.tipo ?? actual?.tipo ?? "administrativo";
  const categoria = d.categoria ?? actual?.categoria;
  const nombre = d.nombre !== undefined ? d.nombre : actual?.nombre;
  const apellido = d.apellido !== undefined ? d.apellido : actual?.apellido;

  const reglas = [
    [nombre, "Falta el nombre."],
    [apellido, "Falta el apellido."],
    [enLista(tipo, TIPOS_EMPLEADO), "El tipo tiene que ser de obra o administrativo."],
    [enLista(categoria, categoriasDeTipo(tipo)),
     tipo === "administrativo"
       ? "Elegí una categoría de UECARA para el personal administrativo."
       : "Elegí una categoría de UOCRA para el personal de obra."],
    [!d.cuit || cuitValido(d.cuit), "El CUIT tiene que tener 11 dígitos."],
    [d.sueldo_mensual === undefined || d.sueldo_mensual === null ||
     (Number.isFinite(d.sueldo_mensual) && d.sueldo_mensual >= 0), "El sueldo tiene que ser un número."],
    [!d.fecha_ingreso || esFecha(d.fecha_ingreso), "La fecha de ingreso no es válida."],
  ];
  const falla = reglas.find(([ok]) => !ok);
  if (falla) return { error: falla[1] };
  if (d.tipo === undefined && !actual) d.tipo = tipo;
  return { datos: d };
}

// La obra pedida en el cuerpo (obra_id: un número, o vacío para sacarlo de la
// obra) y desde cuándo (obra_desde; sin fecha, hoy). Devuelve { pedida: false }
// si no se mandó la obra, y { error } si la fecha no sirve. No se pasa a nadie a
// una obra desde una fecha que todavía no llegó: la obra de hoy sería otra.
function obraPedida(body) {
  if (!body || body.obra_id === undefined) return { pedida: false };
  const obraId = aNumero(body.obra_id);
  const desde = body.obra_desde ? String(body.obra_desde).slice(0, 10) : hoy();
  if (obraId !== null && !(Number.isInteger(obraId) && obraId > 0)) return { error: "La obra elegida no es válida." };
  if (!esFecha(desde)) return { error: "La fecha en que pasa a la obra no es válida." };
  if (desde > hoy()) return { error: "La fecha en que pasa a la obra no puede ser posterior a hoy." };
  return { pedida: true, obraId, desde };
}

// De un empleado importado la obra la trae la asistencia: cambiarla acá duraría
// hasta la próxima importación.
const OBRA_DE_LA_ASISTENCIA =
  "viene del sistema de asistencia: la obra se cambia allá y llega con la próxima importación.";

// A nadie dado de baja se lo pone en una obra: primero vuelve a trabajar.
const DADO_DE_BAJA = "está dado de baja: para ponerlo en una obra, volvé a darle el alta.";

// Los rechazos de la obra y de la baja: se leen tal cual en pantalla.
const responderSiObra = (res, e) => {
  if (!(e instanceof ObraEmpleadoError || e instanceof BajaEmpleadoError)) return false;
  res.status(e.status).json({ message: e.message });
  return true;
};

// Alta a mano: el personal administrativo no pasa por la asistencia. Queda en
// blanco y propio, que es lo que es un empleado cargado en el legajo.
router.post("/empleados", authMiddleware, adminUOperador, async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { datos, error } = datosDeLegajo(req.body, null);
    const obra = obraPedida(req.body);
    if (error || obra.error) {
      await t.rollback();
      return res.status(400).json({ message: error || obra.error });
    }

    if (datos.cuit) {
      const repetido = await Empleado.findOne({ where: { cuit: datos.cuit }, transaction: t });
      if (repetido) {
        await t.rollback();
        return res.status(409).json({
          message: `Ya hay un empleado con ese CUIT: ${repetido.apellido}, ${repetido.nombre}.`,
        });
      }
    }

    const emp = await Empleado.create({
      ...datos,
      origen: "manual",
      origen_id: null,
      activo: datos.activo ?? true,
      relacion: "propio",
      situacion: req.body?.situacion && enLista(req.body.situacion, SITUACIONES) ? req.body.situacion : "en_blanco",
    }, { transaction: t });
    if (obra.pedida && obra.obraId) {
      await cambiarDeObra({ empleado: emp, obraId: obra.obraId, desde: obra.desde, usuarioId: req.user?.id, transaction: t });
    }
    await t.commit();
    return res.status(201).json(emp);
  } catch (e) {
    await t.rollback();
    if (responderSiObra(res, e)) return;
    console.error("Error creando el empleado:", e);
    return res.status(500).json({ error: "Error al crear el empleado" });
  }
});

// Pasar a uno o a varios a otra obra desde una fecha (o sacarlos de la obra con
// obra_id vacío). Se mueve una cuadrilla entera de una vez: de a uno serían
// veinte formularios para el mismo cambio.
router.post("/empleados/cambiar-obra", authMiddleware, adminUOperador, async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(Number).filter(Boolean))] : [];
  const obra = obraPedida({ obra_id: req.body?.obra_id ?? null, obra_desde: req.body?.desde });
  if (!validar(res, [
    [ids.length > 0, "Elegí al menos un empleado."],
    [!obra.error, obra.error],
  ])) return;

  const t = await sequelize.transaction();
  try {
    const empleados = await Empleado.findAll({ where: { id: { [Op.in]: ids } }, transaction: t });
    if (empleados.length !== ids.length) {
      await t.rollback();
      return res.status(404).json({ message: "Alguno de los empleados elegidos ya no existe. Volvé a cargar la lista." });
    }
    const importado = empleados.find((e) => e.origen === "asistencia");
    if (importado) {
      await t.rollback();
      return res.status(400).json({ message: `${importado.apellido}, ${importado.nombre} ${OBRA_DE_LA_ASISTENCIA}` });
    }
    const deBaja = obra.obraId ? empleados.find((e) => !e.activo) : null;
    if (deBaja) {
      await t.rollback();
      return res.status(400).json({ message: `${deBaja.apellido}, ${deBaja.nombre} ${DADO_DE_BAJA}` });
    }
    let cambiados = 0;
    for (const emp of empleados) {
      const r = await cambiarDeObra({ empleado: emp, obraId: obra.obraId, desde: obra.desde, usuarioId: req.user?.id, transaction: t });
      if (r.cambio) cambiados++;
    }
    await t.commit();
    return res.json({ cambiados, sin_cambio: empleados.length - cambiados });
  } catch (e) {
    await t.rollback();
    if (responderSiObra(res, e)) return;
    console.error("Error cambiando de obra:", e);
    return res.status(500).json({ error: "Error al cambiar de obra" });
  }
});

// La baja de uno o de varios juntos (la cuadrilla de una obra que termina): el
// último día que trabajaron y por qué. Cómo cuenta cada cosa, en utils/empleadosBajas.js.
router.post("/empleados/baja", authMiddleware, adminUOperador, async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(Number).filter(Boolean))] : [];
  const fecha = req.body?.fecha ? String(req.body.fecha).slice(0, 10) : "";
  const motivo = req.body?.motivo;
  const observaciones = String(req.body?.observaciones ?? "").trim().slice(0, 1000) || null;
  if (!validar(res, [
    [ids.length > 0, "Elegí al menos un empleado."],
    [esFecha(fecha), "Poné el último día que trabajó."],
    [!esFecha(fecha) || esFechaNoFutura(fecha), "La baja va con su último día de trabajo: no puede ser una fecha que todavía no llegó."],
    [enLista(motivo, MOTIVOS_BAJA.map((m) => m.valor)), "Elegí el motivo de la baja."],
  ])) return;

  const t = await sequelize.transaction();
  try {
    const empleados = await Empleado.findAll({ where: { id: { [Op.in]: ids } }, transaction: t });
    if (empleados.length !== ids.length) {
      await t.rollback();
      return res.status(404).json({ message: "Alguno de los empleados elegidos ya no existe. Volvé a cargar la lista." });
    }
    const importado = empleados.find((e) => e.origen === "asistencia");
    if (importado) {
      await t.rollback();
      return res.status(400).json({ message: `${importado.apellido}, ${importado.nombre} viene del sistema de asistencia: se da de baja allá.` });
    }
    for (const emp of empleados) {
      await darDeBaja({ empleado: emp, fecha, motivo, observaciones, usuarioId: req.user?.id, transaction: t });
    }
    await t.commit();
    return res.json({ dados_de_baja: empleados.length });
  } catch (e) {
    await t.rollback();
    if (responderSiObra(res, e)) return;
    console.error("Error dando de baja:", e);
    return res.status(500).json({ error: "Error al dar de baja" });
  }
});

// Vuelve a trabajar desde una fecha, y si se elige, en una obra.
router.post("/empleados/:id/alta", authMiddleware, adminUOperador, async (req, res) => {
  const fecha = req.body?.fecha ? String(req.body.fecha).slice(0, 10) : "";
  const obra = obraPedida({ obra_id: req.body?.obra_id ?? null, obra_desde: fecha || undefined });
  if (!validar(res, [
    [esFecha(fecha), "Poné desde qué día vuelve a trabajar."],
    [!esFecha(fecha) || esFechaNoFutura(fecha), "La fecha en que vuelve no puede ser posterior a hoy."],
    [!obra.error, obra.error],
  ])) return;
  try {
    const emp = await Empleado.findByPk(req.params.id);
    if (!emp) return res.status(404).json({ message: "El empleado no existe." });
    if (emp.origen === "asistencia") {
      return res.status(400).json({ message: "Este empleado viene del sistema de asistencia: el alta se da allá." });
    }
    await sequelize.transaction((t) =>
      volverADarDeAlta({ empleado: emp, fecha, obraId: obra.obraId, usuarioId: req.user?.id, transaction: t }));
    return res.json(emp);
  } catch (e) {
    if (responderSiObra(res, e)) return;
    console.error("Error dando el alta:", e);
    return res.status(500).json({ error: "Error al volver a dar el alta" });
  }
});

// La baja fue un error: se borra y vuelve a la obra en que estaba.
router.delete("/empleados/:id/baja", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const emp = await Empleado.findByPk(req.params.id);
    if (!emp) return res.status(404).json({ message: "El empleado no existe." });
    if (emp.origen === "asistencia") {
      return res.status(400).json({ message: "Este empleado viene del sistema de asistencia: la baja se corrige allá." });
    }
    await sequelize.transaction((t) => anularBaja({ empleado: emp, transaction: t }));
    return res.json(emp);
  } catch (e) {
    if (responderSiObra(res, e)) return;
    console.error("Error anulando la baja:", e);
    return res.status(500).json({ error: "Error al anular la baja" });
  }
});

// Las bajas de un empleado, con el motivo y si volvió.
router.get("/empleados/:id/bajas", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const emp = await Empleado.findByPk(req.params.id, { attributes: ["id"] });
    if (!emp) return res.status(404).json({ message: "El empleado no existe." });
    return res.json(await historialDeBajas(emp.id));
  } catch (e) {
    console.error("Error obteniendo las bajas del empleado:", e);
    return res.status(500).json({ error: "Error al obtener las bajas del empleado" });
  }
});

// Por qué obras pasó un empleado, con las fechas.
router.get("/empleados/:id/obras", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const emp = await Empleado.findByPk(req.params.id, { attributes: ["id"] });
    if (!emp) return res.status(404).json({ message: "El empleado no existe." });
    return res.json(await historialDeObras(emp.id));
  } catch (e) {
    console.error("Error obteniendo las obras del empleado:", e);
    return res.status(500).json({ error: "Error al obtener las obras del empleado" });
  }
});

// ── Nómina en Excel ─────────────────────────────────────────────────────
// Dos pasos: leer (propone, no escribe) y confirmar (carga lo revisado).
router.post("/empleados/nomina/leer", authMiddleware, adminUOperador, subida.single("archivo"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: "Subí la planilla de la nómina." });
    let filas;
    try {
      filas = leerNomina(req.file.buffer);
    } catch {
      return res.status(400).json({ message: "No se pudo leer el archivo. Tiene que ser una planilla de Excel." });
    }
    if (!filas.length) {
      return res.status(400).json({ message: "No encontré el encabezado: la planilla tiene que tener columnas de nombre y CUIT." });
    }
    const existentes = await Empleado.findAll({ attributes: ["id", "nombre", "apellido", "cuit"] });
    return res.json({ filas: proponerCarga(filas, existentes) });
  } catch (e) {
    console.error("Error leyendo la nómina:", e);
    return res.status(500).json({ error: "Error al leer la nómina" });
  }
});

router.post("/empleados/nomina/confirmar", authMiddleware, adminUOperador, async (req, res) => {
  const lista = Array.isArray(req.body?.empleados) ? req.body.empleados : [];
  if (!lista.length) return res.status(400).json({ message: "No hay empleados para cargar." });

  const t = await sequelize.transaction();
  try {
    const creados = [];
    const omitidos = [];
    for (const [i, item] of lista.entries()) {
      const quien = `${item.apellido || ""}, ${item.nombre || ""}`;
      const { datos, error } = datosDeLegajo(
        { ...item, activo: true, tipo: item.tipo || categoriaDeSector(item.categoria).tipo },
        null
      );
      if (error) {
        await t.rollback();
        return res.status(400).json({ message: `Fila ${i + 1} (${quien}): ${error}` });
      }
      if (datos.cuit && !cuitConVerificador(datos.cuit)) {
        await t.rollback();
        return res.status(400).json({ message: `Fila ${i + 1} (${quien}): el CUIT no es válido.` });
      }
      const ya = datos.cuit ? await Empleado.findOne({ where: { cuit: datos.cuit }, transaction: t }) : null;
      if (ya) {
        omitidos.push({ cuit: datos.cuit, motivo: `ya estaba cargado (${ya.apellido}, ${ya.nombre})` });
        continue;
      }
      const emp = await Empleado.create({
        ...datos,
        // El DNI está adentro del CUIT: con él se engancha después la asistencia.
        dni: datos.dni || (datos.cuit ? datos.cuit.slice(2, 10) : null),
        origen: "manual",
        origen_id: null,
        relacion: "propio",
        situacion: "en_blanco",
      }, { transaction: t });
      creados.push(emp);
    }
    await t.commit();
    return res.status(201).json({ creados: creados.length, omitidos, empleados: creados });
  } catch (e) {
    await t.rollback();
    console.error("Error cargando la nómina:", e);
    return res.status(500).json({ error: "Error al cargar la nómina" });
  }
});

// Borrar un empleado cargado a mano (por ejemplo, cargado dos veces). Si dejó de
// trabajar no se borra: se le registra la baja (/empleados/baja). Los importados
// no se borran: se dan de baja en el sistema de asistencia.
router.delete("/empleados/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const emp = await Empleado.findByPk(req.params.id);
    if (!emp) return res.status(404).json({ message: "El empleado no existe." });
    if (emp.origen !== "manual") {
      return res.status(400).json({
        message: "Este empleado viene del sistema de asistencia: se da de baja allá.",
      });
    }
    await emp.destroy();
    return res.json({ ok: true });
  } catch (e) {
    console.error("Error eliminando el empleado:", e);
    return res.status(500).json({ error: "Error al eliminar el empleado" });
  }
});

// La asistencia importada de una obra en un rango. Es lo que después valoriza
// la liquidación, y sirve para revisarla antes de liquidar.
router.get("/asistencias", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { obra_id, desde, hasta, empleado_id } = req.query;
    if (!validar(res, [
      [obra_id, "Elegí una obra."],
      [!desde || esFecha(desde), "La fecha 'desde' no es válida."],
      [!hasta || esFecha(hasta), "La fecha 'hasta' no es válida."],
    ])) return;

    const where = { obra_id: Number(obra_id) };
    if (empleado_id) where.empleado_id = Number(empleado_id);
    if (desde && hasta) where.fecha = { [Op.between]: [desde, hasta] };
    else if (desde) where.fecha = { [Op.gte]: desde };
    else if (hasta) where.fecha = { [Op.lte]: hasta };

    const asistencias = await Asistencia.findAll({
      where,
      include: [
        { model: Empleado, as: "empleado", attributes: ["id", "nombre", "apellido", "categoria"] },
      ],
      order: [
        ["fecha", "ASC"],
        ["empleado_id", "ASC"],
      ],
    });

    // El resumen que importa antes de liquidar: cuántos días hay para pagar y
    // cuántos no se pueden calcular por falta de hora de salida.
    let presentes = 0;
    let ausentes = 0;
    let sinSalida = 0;
    for (const a of asistencias) {
      if (!a.presente) ausentes++;
      else {
        presentes++;
        if (a.horasTrabajadas() === null) sinSalida++;
      }
    }

    return res.json({
      asistencias,
      resumen: { total: asistencias.length, presentes, ausentes, sinSalida },
    });
  } catch (e) {
    console.error("Error obteniendo asistencias:", e);
    return res.status(500).json({ error: "Error al obtener las asistencias" });
  }
});


// Marcar de quién depende una persona y cómo está registrada.
//
// Es el dato que destraba toda la liquidación, y no viene del sistema de
// asistencia: hay que decirlo acá. El sistema NO lo adivina, porque
// equivocarse es emitir mal un recibo de sueldo o dejar de pagar cargas.
router.put("/empleados/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const emp = await Empleado.findByPk(req.params.id);
    if (!emp) return res.status(404).json({ error: "El empleado no existe" });

    const legajo = datosDeLegajo(req.body, emp);
    if (legajo.error) return res.status(400).json({ message: legajo.error });
    const obra = obraPedida(req.body);
    if (obra.error) return res.status(400).json({ message: obra.error });
    const cambiaObra = obra.pedida && (obra.obraId ?? null) !== (emp.obra_id ? Number(emp.obra_id) : null);
    if (cambiaObra && emp.origen === "asistencia") {
      return res.status(400).json({ message: `Este empleado ${OBRA_DE_LA_ASISTENCIA}` });
    }
    if (cambiaObra && obra.obraId && !emp.activo) {
      return res.status(400).json({ message: `${emp.apellido}, ${emp.nombre} ${DADO_DE_BAJA}` });
    }
    if (legajo.datos.cuit) {
      const repetido = await Empleado.findOne({
        where: { cuit: legajo.datos.cuit, id: { [Op.ne]: emp.id } },
      });
      if (repetido) {
        return res.status(409).json({
          message: `Ya hay un empleado con ese CUIT: ${repetido.apellido}, ${repetido.nombre}.`,
        });
      }
    }

    const d = soloCampos(req.body, [
      "relacion", "subcontratista", "situacion", "fecha_blanco", "horas_pactadas_quincena",
    ]);

    if (!validar(res, [
      [d.relacion === undefined || enLista(d.relacion, RELACIONES), "Relación inválida."],
      [d.situacion === undefined || enLista(d.situacion, SITUACIONES), "Situación inválida."],
      [!d.fecha_blanco || esFecha(d.fecha_blanco), "La fecha de blanqueo no es válida."],
    ])) return;

    const relacionFinal = d.relacion ?? emp.relacion;
    const situacionFinal = d.situacion ?? emp.situacion;
    const horasFinal = d.horas_pactadas_quincena !== undefined
      ? aNumero(d.horas_pactadas_quincena)
      : emp.horas_pactadas_quincena;

    if (!validar(res, [
      // Sin saber de qué subcontratista es, no se puede saber contra qué
      // certificado va su sueldo.
      [relacionFinal !== "subcontratista" || String(d.subcontratista ?? emp.subcontratista ?? "").trim().length > 0,
       "Si depende de un subcontratista, decí de cuál."],
      // Las cargas que paga MDF salen de las horas pactadas: sin ese número no
      // hay sobre qué calcularlas.
      [!(relacionFinal === "subcontratista" && situacionFinal === "en_blanco") || Number(horasFinal) > 0,
       `Si es del subcontratista y está en blanco en ${empresa.corto}, cargale las horas pactadas por quincena: de ahí salen las cargas sociales.`],
    ])) return;

    // Limpieza: datos que dejan de tener sentido con la relación elegida.
    if (relacionFinal === "propio") {
      d.subcontratista = null;
      d.horas_pactadas_quincena = null;
    }
    if (d.fecha_blanco === "") d.fecha_blanco = null;
    if (d.horas_pactadas_quincena !== undefined) d.horas_pactadas_quincena = aNumero(d.horas_pactadas_quincena);

    await sequelize.transaction(async (t) => {
      await emp.update({ ...legajo.datos, ...d }, { transaction: t });
      if (cambiaObra) {
        await cambiarDeObra({ empleado: emp, obraId: obra.obraId, desde: obra.desde, usuarioId: req.user?.id, transaction: t });
      }
    });
    return res.json(emp);
  } catch (e) {
    if (responderSiObra(res, e)) return;
    console.error("Error marcando el empleado:", e);
    return res.status(500).json({ error: "Error al guardar el empleado" });
  }
});

// Marcar varios de una. La mayoría son propios en blanco: hacerlo de a uno
// sería cincuenta clicks para llegar al mismo lado.
router.post("/empleados/marcar-lote", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number).filter(Boolean) : [];
    const { relacion, situacion } = req.body;

    if (!validar(res, [
      [ids.length > 0, "Elegí al menos una persona."],
      [enLista(relacion, RELACIONES), "Relación inválida."],
      [enLista(situacion, SITUACIONES), "Situación inválida."],
      // El lote sirve para el caso masivo (propios en blanco). La gente del
      // subcontratista necesita subcontratista y horas pactadas, que son
      // distintos por persona: esos van de a uno.
      [relacion === "propio", "El marcado en lote es solo para empleados propios. Los del subcontratista se cargan de a uno, porque cada uno tiene su subcontratista y sus horas pactadas."],
    ])) return;

    const [n] = await Empleado.update(
      { relacion, situacion, subcontratista: null, horas_pactadas_quincena: null },
      { where: { id: { [Op.in]: ids } } }
    );
    return res.json({ actualizados: n });
  } catch (e) {
    console.error("Error marcando en lote:", e);
    return res.status(500).json({ error: "Error al marcar los empleados" });
  }
});

// Quiénes faltan clasificar. Es lo primero que hay que resolver para liquidar.
router.get("/empleados/sin-clasificar", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const pendientes = await Empleado.findAll({
      where: { activo: true, [Op.or]: [{ relacion: null }, { situacion: null }] },
      order: [["apellido", "ASC"], ["nombre", "ASC"]],
    });
    return res.json({ cantidad: pendientes.length, empleados: pendientes });
  } catch (e) {
    console.error("Error buscando empleados sin clasificar:", e);
    return res.status(500).json({ error: "Error al consultar los empleados" });
  }
});

export default router;
