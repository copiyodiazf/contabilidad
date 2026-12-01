import { Sequelize, Op } from "sequelize";
import Empleado from "../models/Empleado.js";
import Asistencia from "../models/Asistencia.js";
import MapeoObra from "../models/MapeoObra.js";
import { sequelize } from "../database.js";
import { cambiarDeObra } from "./empleadosObras.js";
import { hoyArgentina } from "./fechas.js";

// Trae empleados y asistencias desde el sistema de asistencia hacia el espejo
// local.
//
// Por qué una conexión propia y no la API del otro sistema: la importación
// tiene que poder correr aunque el backend de asistencia esté caído, y lo único
// que necesita es leer tres tablas. Es una conexión de SOLO LECTURA: acá no se
// escribe nada del otro lado.
//
// La fuente se configura por variables de entorno porque la misma base de
// código sirve a más de una empresa apuntando a bases distintas.

const ORIGEN = "asistencia";

// Sin ASISTENCIA_DB_HOST el módulo queda apagado y las rutas lo informan, en
// vez de fallar con un error de conexión que no le dice nada a nadie.
export function estaConfigurado() {
  return Boolean(process.env.ASISTENCIA_DB_HOST && process.env.ASISTENCIA_DB_NAME);
}

let conexion = null;

function conexionOrigen() {
  if (!estaConfigurado()) {
    throw new Error(
      "La conexión al sistema de asistencia no está configurada. " +
        "Faltan las variables ASISTENCIA_DB_* en el .env."
    );
  }
  if (conexion) return conexion;

  conexion = new Sequelize(
    process.env.ASISTENCIA_DB_NAME,
    process.env.ASISTENCIA_DB_USER,
    process.env.ASISTENCIA_DB_PASSWORD,
    {
      host: process.env.ASISTENCIA_DB_HOST,
      port: Number(process.env.ASISTENCIA_DB_PORT || 3306),
      dialect: "mysql",
      logging: false,
      dialectOptions:
        String(process.env.ASISTENCIA_DB_SSL).toLowerCase() === "true"
          ? { ssl: { require: true, rejectUnauthorized: false } }
          : {},
      pool: { max: 2, min: 0, idle: 10000 },
    }
  );
  return conexion;
}

export async function probarConexion() {
  const c = conexionOrigen();
  await c.authenticate();
  const [[e]] = await c.query("SELECT COUNT(*) AS n FROM empleados");
  const [[a]] = await c.query(
    "SELECT COUNT(*) AS n, MIN(fecha) AS desde, MAX(fecha) AS hasta FROM asistencias"
  );
  return {
    ok: true,
    host: process.env.ASISTENCIA_DB_HOST,
    base: process.env.ASISTENCIA_DB_NAME,
    empleados: Number(e.n),
    asistencias: Number(a.n),
    desde: a.desde,
    hasta: a.hasta,
  };
}

// Las obras del sistema de asistencia, para poder mapearlas desde la pantalla.
export async function obrasDelOrigen() {
  const c = conexionOrigen();
  const [filas] = await c.query(
    "SELECT o.id, o.nombre, o.ubicacion, COUNT(a.id) AS asistencias, MAX(a.fecha) AS ultima " +
      "FROM obras o LEFT JOIN asistencias a ON a.obra_id = o.id " +
      "GROUP BY o.id, o.nombre, o.ubicacion ORDER BY o.nombre"
  );
  return filas.map((f) => ({
    id: f.id,
    nombre: f.nombre,
    ubicacion: f.ubicacion,
    asistencias: Number(f.asistencias),
    ultima: f.ultima,
  }));
}

// Diccionario obra del origen → obra de acá. Sin mapeo no se importa: es
// preferible no traer nada a imputar el costo en la obra equivocada.
async function mapaDeObras() {
  const mapeos = await MapeoObra.findAll({ where: { origen: ORIGEN, activo: true } });
  const mapa = new Map();
  for (const m of mapeos) mapa.set(Number(m.origen_obra_id), m.obra_id);
  return mapa;
}

// ── Empleados ──────────────────────────────────────────────────────────────
// Se sincroniza por origen_id: los que ya están se actualizan, los nuevos se
// crean. A los que desaparecieron del origen NO se los borra, se los marca
// inactivos: las liquidaciones viejas tienen que seguir mostrando a quién se le
// pagó.
export async function importarEmpleados({ transaction } = {}) {
  const c = conexionOrigen();
  const mapa = await mapaDeObras();

  const [filas] = await c.query(
    "SELECT id, obra_id, nombre, apellido, dni, categoria, fecha_ingreso, activo FROM empleados"
  );

  const existentes = await Empleado.findAll({ where: { origen: ORIGEN }, transaction });
  const porOrigen = new Map(existentes.map((e) => [Number(e.origen_id), e]));

  // Los cargados a mano (por ejemplo, desde la nómina) mientras la asistencia
  // no los traía. Se reconocen por DNI —que también está adentro del CUIT— y
  // pasan a ser el mismo empleado, con su CUIT y su sueldo: nada de duplicados.
  const manuales = await Empleado.findAll({ where: { origen: "manual" }, transaction });
  const soloDigitos = (v) => String(v || "").replace(/\D/g, "");
  const manualPorDni = new Map();
  for (const m of manuales) {
    const dni = soloDigitos(m.dni) || soloDigitos(m.cuit).slice(2, 10);
    if (dni) manualPorDni.set(dni.replace(/^0+/, ""), m);
  }

  let creados = 0;
  let actualizados = 0;
  let enganchados = 0;
  const vistos = new Set();

  for (const f of filas) {
    vistos.add(Number(f.id));
    const datos = {
      origen: ORIGEN,
      origen_id: f.id,
      nombre: f.nombre,
      apellido: f.apellido,
      dni: f.dni || null,
      categoria: f.categoria,
      tipo: "obra",
      fecha_ingreso: f.fecha_ingreso || null,
      activo: Boolean(f.activo),
    };
    // La obra de un importado la manda la asistencia. Pasa por la historia
    // (empleados_obras): un cambio allá queda acá como un tramo nuevo desde hoy.
    // Una obra sin mapear no lo saca de la que tenía: no se sabe cuál es.
    const obraId = mapa.get(Number(f.obra_id)) ?? null;
    const obraSinMapear = Boolean(f.obra_id) && !obraId;

    const actual = porOrigen.get(Number(f.id));
    const manual = !actual && f.dni ? manualPorDni.get(soloDigitos(f.dni).replace(/^0+/, "")) : null;
    let emp;
    if (actual) {
      emp = await actual.update(datos, { transaction });
      actualizados++;
    } else if (manual) {
      emp = await manual.update(datos, { transaction });
      manualPorDni.delete(soloDigitos(f.dni).replace(/^0+/, ""));
      enganchados++;
    } else {
      emp = await Empleado.create(datos, { transaction });
      creados++;
    }
    if (!obraSinMapear) await cambiarDeObra({ empleado: emp, obraId, desde: hoyArgentina(), transaction });
  }

  // Bajas: figuran acá pero ya no en el origen.
  let dadosDeBaja = 0;
  for (const [origenId, emp] of porOrigen) {
    if (!vistos.has(origenId) && emp.activo) {
      await emp.update({ activo: false }, { transaction });
      dadosDeBaja++;
    }
  }

  return { creados, actualizados, enganchados, dadosDeBaja, total: filas.length };
}

// ── Asistencias ────────────────────────────────────────────────────────────
// Se trae por rango de fechas. Las obras sin mapear se saltean y se informan:
// mejor que falte una obra a que su costo caiga en otra.
export async function importarAsistencias({ desde, hasta, transaction } = {}) {
  const c = conexionOrigen();
  const mapa = await mapaDeObras();

  if (!mapa.size) {
    return {
      importadas: 0,
      actualizadas: 0,
      omitidas: 0,
      obrasSinMapear: [],
      advertencias: ["No hay ninguna obra mapeada. Configurá el mapeo antes de importar."],
    };
  }

  const condiciones = [];
  const params = [];
  if (desde) {
    condiciones.push("a.fecha >= ?");
    params.push(desde);
  }
  if (hasta) {
    condiciones.push("a.fecha <= ?");
    params.push(hasta);
  }
  const where = condiciones.length ? `WHERE ${condiciones.join(" AND ")}` : "";

  const [filas] = await c.query(
    `SELECT a.id, a.obra_id, a.empleado_id, a.fecha, a.presente,
            a.horario_ingreso, a.horario_salida, a.observacion
     FROM asistencias a ${where} ORDER BY a.fecha`,
    { replacements: params }
  );

  // El empleado del origen contra el empleado de acá.
  const empleados = await Empleado.findAll({ where: { origen: ORIGEN }, transaction });
  const mapaEmpleados = new Map(empleados.map((e) => [Number(e.origen_id), e.id]));

  let importadas = 0;
  let actualizadas = 0;
  let omitidas = 0;
  const obrasSinMapear = new Set();
  const empleadosSinEspejo = new Set();
  const ahora = new Date();

  for (const f of filas) {
    const obraId = mapa.get(Number(f.obra_id));
    if (!obraId) {
      obrasSinMapear.add(Number(f.obra_id));
      omitidas++;
      continue;
    }
    const empleadoId = mapaEmpleados.get(Number(f.empleado_id));
    if (!empleadoId) {
      // Asistencia de un empleado que todavía no se importó. Se salta y se
      // avisa: correr primero la importación de empleados lo resuelve.
      empleadosSinEspejo.add(Number(f.empleado_id));
      omitidas++;
      continue;
    }

    const datos = {
      empleado_id: empleadoId,
      obra_id: obraId,
      fecha: f.fecha,
      presente: Boolean(f.presente),
      horario_ingreso: f.horario_ingreso || null,
      horario_salida: f.horario_salida || null,
      observacion: f.observacion || null,
      origen: ORIGEN,
      origen_id: f.id,
      importado_at: ahora,
    };

    // La clave real es obra + empleado + fecha, igual que en el origen.
    const existente = await Asistencia.findOne({
      where: { obra_id: obraId, empleado_id: empleadoId, fecha: f.fecha },
      transaction,
    });

    if (existente) {
      await existente.update(datos, { transaction });
      actualizadas++;
    } else {
      await Asistencia.create(datos, { transaction });
      importadas++;
    }
  }

  const advertencias = [];
  if (obrasSinMapear.size) {
    advertencias.push(
      `Hay ${obrasSinMapear.size} obra(s) del sistema de asistencia sin mapear ` +
        `(id ${[...obrasSinMapear].join(", ")}). Sus asistencias no se importaron.`
    );
  }
  if (empleadosSinEspejo.size) {
    advertencias.push(
      `Hay ${empleadosSinEspejo.size} empleado(s) sin importar. ` +
        `Corré primero la importación de empleados.`
    );
  }

  return {
    importadas,
    actualizadas,
    omitidas,
    obrasSinMapear: [...obrasSinMapear],
    advertencias,
  };
}

// Empleados primero, asistencias después: el orden importa porque la asistencia
// necesita el espejo del empleado para poder engancharse.
export async function importarTodo({ desde, hasta } = {}) {
  return sequelize.transaction(async (transaction) => {
    const empleados = await importarEmpleados({ transaction });
    const asistencias = await importarAsistencias({ desde, hasta, transaction });
    return { empleados, asistencias };
  });
}

// Qué tan al día está el espejo.
export async function estadoDelEspejo() {
  const [empleados, asistencias] = await Promise.all([
    Empleado.count(),
    Asistencia.count(),
  ]);
  const ultima = await Asistencia.findOne({
    order: [["fecha", "DESC"]],
    attributes: ["fecha", "importado_at"],
  });
  const mapeos = await MapeoObra.count({ where: { origen: ORIGEN, activo: true } });

  return {
    configurado: estaConfigurado(),
    empleados,
    asistencias,
    obrasMapeadas: mapeos,
    ultimaFecha: ultima?.fecha ?? null,
    ultimaImportacion: ultima?.importado_at ?? null,
  };
}

export { Op };
