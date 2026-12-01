// Registro de cambios (Control y cierre → Registro de cambios): quién cargó,
// corrigió o borró cada cosa, cuándo, desde dónde y qué decía antes.
//
// Solo se lee. No hay ruta para corregir ni para borrar renglones: lo que se
// anotó, queda (utils/registroCambios.js).
//
// Lo ven los mismos que ven la plata (administradores, contadoras y quien solo
// mira): la idea es que cualquiera pueda ver qué se tocó, también lo propio.

import express from "express";
import { QueryTypes } from "sequelize";
import { sequelize } from "../database.js";
import { authMiddleware } from "./auth.js";
import { puedeVerCostos } from "../middlewares/authorization.js";
import { nombreDeTabla } from "../utils/registroCambios.js";

const router = express.Router();

const POR_PAGINA = 30;
// Una operación grande (una carga de planilla, un cambio masivo) muestra los
// primeros y dice cuántos más tiene.
const MAX_POR_OPERACION = 300;

export const ORIGENES = {
  pantalla: "Desde la pantalla",
  programa: "Desde un programa (sin la pantalla)",
  automatico: "Automático, al abrir una pantalla",
  otra_empresa: "La empresa hermana (sincronización)",
  directo: "Programa conectado directo a la base",
  sistema: "Tarea programada del sistema",
  sin_usuario: "Sin usuario",
};

const ACCIONES = ["alta", "cambio", "papelera", "restaurado", "borrado", "unificada"];

const esFecha = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
// Las fechas se eligen en hora argentina y se guardan en UTC.
// Van como texto en UTC, que es como se guarda createdAt: un Date como reemplazo
// lo escribe con la hora de la máquina, y en una con hora argentina "hasta hoy"
// dejaba afuera lo hecho después de las 21 (en Render, que está en UTC, no se veía).
const enUtc = (d) => d.toISOString().slice(0, 19).replace("T", " ");
const inicioDelDia = (f) => enUtc(new Date(`${f}T00:00:00-03:00`));
const finDelDia = (f) => enUtc(new Date(new Date(`${f}T00:00:00-03:00`).getTime() + 86400000));

function leerCambios(texto) {
  if (texto == null) return null;
  if (typeof texto === "object") return texto;
  try { return JSON.parse(texto); } catch { return null; }
}

const esDiferencia = (v) => Array.isArray(v) && v.length === 2;

// Guardar un gasto lo toca varias veces en el mismo pedido: primero quién lo
// editó, después el monto que se recalcula con sus cheques. Separado se leía
// "cambió editado por" en un renglón y el monto en otro. Se junta en uno por
// registro: lo de antes es lo primero, lo de después lo último, y lo que
// cambió y volvió a quedar igual no se muestra.
export function juntarPorRegistro(lista) {
  const salida = [];
  const porClave = new Map();
  for (const f of lista) {
    const clave = f.registro_id != null ? `${f.tabla}#${f.registro_id}` : null;
    const previo = clave ? porClave.get(clave) : null;
    if (previo && f.accion === "cambio") {
      for (const [k, v] of Object.entries(f.cambios || {})) {
        if (!esDiferencia(v)) continue;
        if (previo.accion === "cambio") previo.cambios[k] = esDiferencia(previo.cambios[k]) ? [previo.cambios[k][0], v[1]] : v;
        // Sobre un alta, una papelera o una restauración: queda el dato final.
        else if (previo.cambios) previo.cambios[k] = v[1];
      }
      if (f.descripcion) previo.descripcion = f.descripcion;
      continue;
    }
    // Una papelera o una restauración después de un cambio: manda la acción.
    const item = { ...f, cambios: f.cambios && typeof f.cambios === "object" ? { ...f.cambios } : f.cambios };
    if (previo && previo.accion === "cambio") {
      Object.assign(previo, item);
      continue;
    }
    salida.push(item);
    if (clave) porClave.set(clave, item);
  }
  return salida.filter((x) => {
    if (x.accion !== "cambio" || !x.cambios) return true;
    for (const [k, v] of Object.entries(x.cambios)) {
      if (esDiferencia(v) && JSON.stringify(v[0] ?? null) === JSON.stringify(v[1] ?? null)) delete x.cambios[k];
    }
    return Object.keys(x.cambios).length > 0;
  });
}

// GET /api/registro-cambios
//   ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&usuario_id=&tabla=&registro_id=&accion=&origen=&q=&pagina=
// Devuelve operaciones: todo lo que cambió un mismo pedido junto, lo más nuevo primero.
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { desde, hasta, usuario_id, tabla, registro_id, accion, origen, q } = req.query;
    const pagina = Math.max(1, Number(req.query.pagina) || 1);

    if (desde && !esFecha(desde)) return res.status(400).json({ message: "La fecha desde no es válida." });
    if (hasta && !esFecha(hasta)) return res.status(400).json({ message: "La fecha hasta no es válida." });

    const cond = [];
    const rep = {};
    if (desde) { cond.push("createdAt >= :desde"); rep.desde = inicioDelDia(desde); }
    if (hasta) { cond.push("createdAt < :hasta"); rep.hasta = finDelDia(hasta); }
    if (usuario_id === "ninguno") cond.push("usuario_id IS NULL");
    else if (usuario_id) { cond.push("usuario_id = :usuario_id"); rep.usuario_id = Number(usuario_id); }
    if (tabla) { cond.push("tabla = :tabla"); rep.tabla = String(tabla); }
    if (registro_id) { cond.push("registro_id = :registro_id"); rep.registro_id = String(registro_id); }
    if (accion && ACCIONES.includes(accion)) { cond.push("accion = :accion"); rep.accion = accion; }
    if (origen && ORIGENES[origen]) { cond.push("origen = :origen"); rep.origen = origen; }
    if (q && String(q).trim()) {
      cond.push("(descripcion LIKE :q OR usuario_nombre LIKE :q OR ruta LIKE :q OR motivo LIKE :q OR cambios LIKE :q)");
      rep.q = `%${String(q).trim()}%`;
    }
    const where = cond.length ? `WHERE ${cond.join(" AND ")}` : "";

    // Primero qué operaciones entran en la página (lo que no vino de un pedido
    // es una operación por renglón), y después todos sus renglones: así una
    // operación se ve entera aunque el filtro haya encontrado solo una parte.
    const grupos = await sequelize.query(
      `SELECT COALESCE(pedido, CONCAT('r', id)) AS grupo, MAX(id) AS ultimo
         FROM registro_cambios ${where}
        GROUP BY grupo
        ORDER BY ultimo DESC
        LIMIT :lim OFFSET :off`,
      { replacements: { ...rep, lim: POR_PAGINA + 1, off: (pagina - 1) * POR_PAGINA }, type: QueryTypes.SELECT }
    );
    const hayMas = grupos.length > POR_PAGINA;
    const enPagina = grupos.slice(0, POR_PAGINA);
    if (!enPagina.length) return res.json({ operaciones: [], hay_mas: false, pagina });

    const pedidos = enPagina.map((g) => g.grupo).filter((g) => !g.startsWith("r"));
    const sueltos = enPagina.map((g) => g.grupo).filter((g) => g.startsWith("r")).map((g) => Number(g.slice(1)));
    const filas = await sequelize.query(
      `SELECT r.*, u.nombre AS usuario_actual
         FROM registro_cambios r
         LEFT JOIN usuarios u ON u.id = r.usuario_id
        WHERE ${[pedidos.length ? "r.pedido IN (:pedidos)" : null, sueltos.length ? "r.id IN (:sueltos)" : null].filter(Boolean).join(" OR ")}
        ORDER BY r.id`,
      { replacements: { pedidos, sueltos }, type: QueryTypes.SELECT }
    );

    const porGrupo = new Map();
    for (const f of filas) {
      const g = f.pedido || `r${f.id}`;
      if (!porGrupo.has(g)) porGrupo.set(g, []);
      porGrupo.get(g).push(f);
    }

    const operaciones = enPagina.map(({ grupo }) => {
      const crudos = porGrupo.get(grupo) || [];
      const primera = crudos[0] || {};
      const lista = juntarPorRegistro(crudos.map((f) => ({
        id: f.id,
        tabla: f.tabla,
        que: nombreDeTabla(f.tabla),
        registro_id: f.registro_id,
        accion: f.accion,
        descripcion: f.descripcion,
        cambios: leerCambios(f.cambios),
      })));
      return {
        id: grupo,
        fecha: primera.createdAt,
        hasta: crudos[crudos.length - 1]?.createdAt,
        usuario: primera.usuario_id
          ? { id: primera.usuario_id, nombre: primera.usuario_actual || primera.usuario_nombre }
          : null,
        origen: primera.origen,
        origen_texto: ORIGENES[primera.origen] || primera.origen,
        // El porqué que escribió quien lo hizo (utils/motivo.js): uno por pedido.
        motivo: crudos.find((f) => f.motivo)?.motivo || null,
        ruta: primera.ruta,
        ip: primera.ip,
        total: lista.length,
        cambios: lista.slice(0, MAX_POR_OPERACION),
      };
    });

    return res.json({ operaciones, hay_mas: hayMas, pagina });
  } catch (err) {
    console.error("Error en GET /registro-cambios:", err);
    return res.status(500).json({ message: "No se pudo leer el registro de cambios." });
  }
});

// GET /api/registro-cambios/opciones → quiénes y qué aparecen, para los filtros.
router.get("/opciones", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const usuarios = await sequelize.query(
      `SELECT r.usuario_id AS id, COALESCE(MAX(u.nombre), MAX(r.usuario_nombre)) AS nombre
         FROM registro_cambios r LEFT JOIN usuarios u ON u.id = r.usuario_id
        WHERE r.usuario_id IS NOT NULL
        GROUP BY r.usuario_id
        ORDER BY nombre`,
      { type: QueryTypes.SELECT }
    );
    const tablas = await sequelize.query(
      `SELECT DISTINCT tabla FROM registro_cambios`,
      { type: QueryTypes.SELECT }
    );
    // Los registros guardan "cargado por" y "corregido por" con el número del
    // usuario: la pantalla los muestra con el nombre.
    const todos = await sequelize.query(`SELECT id, nombre FROM usuarios`, { type: QueryTypes.SELECT });
    return res.json({
      nombres: Object.fromEntries(todos.map((u) => [u.id, u.nombre])),
      usuarios,
      tablas: tablas.map((t) => ({ tabla: t.tabla, nombre: nombreDeTabla(t.tabla) })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
      origenes: Object.entries(ORIGENES).map(([id, nombre]) => ({ id, nombre })),
      acciones: ACCIONES,
    });
  } catch (err) {
    console.error("Error en GET /registro-cambios/opciones:", err);
    return res.status(500).json({ message: "No se pudieron leer los filtros del registro." });
  }
});

export default router;
