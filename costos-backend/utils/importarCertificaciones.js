import { Sequelize, Op } from "sequelize";
import Certificado from "../models/Certificado.js";
import MapeoObra from "../models/MapeoObra.js";
import { sequelize } from "../database.js";

// Trae los certificados desde el sistema de certificaciones.
//
// Vos pediste que certificaciones NOTIFIQUE a este sistema. El problema es que
// costos corre en la máquina de la oficina y no tiene una URL pública a la que
// certificaciones pueda pegarle: un webhook se perdería. Así que por ahora es
// al revés —costos pregunta— y así no hay que tocar certificaciones, que está
// en producción. El día que costos se despliegue, el webhook se agrega encima
// de estas mismas tablas sin rehacer nada.
//
// Conexión de SOLO LECTURA: acá no se escribe nada del otro lado.

const ORIGEN = "certificaciones";

export function estaConfigurado() {
  return Boolean(process.env.CERTIF_DB_HOST && process.env.CERTIF_DB_NAME);
}

let conexion = null;

function conexionOrigen() {
  if (!estaConfigurado()) {
    throw new Error(
      "La conexión al sistema de certificaciones no está configurada. " +
        "Faltan las variables CERTIF_DB_* en el .env."
    );
  }
  if (conexion) return conexion;

  conexion = new Sequelize(
    process.env.CERTIF_DB_NAME,
    process.env.CERTIF_DB_USER,
    process.env.CERTIF_DB_PASSWORD,
    {
      host: process.env.CERTIF_DB_HOST,
      port: Number(process.env.CERTIF_DB_PORT || 3306),
      dialect: "mysql",
      logging: false,
      dialectOptions:
        String(process.env.CERTIF_DB_SSL).toLowerCase() === "true"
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
  const [[n]] = await c.query(
    "SELECT COUNT(*) AS n, MIN(fecha_certificacion) AS desde, MAX(fecha_certificacion) AS hasta " +
      "FROM certificaciones"
  );
  return {
    ok: true,
    host: process.env.CERTIF_DB_HOST,
    base: process.env.CERTIF_DB_NAME,
    certificados: Number(n.n),
    desde: n.desde,
    hasta: n.hasta,
  };
}

// Las obras del sistema de certificaciones, para poder mapearlas.
export async function obrasDelOrigen() {
  const c = conexionOrigen();
  const [filas] = await c.query(
    "SELECT o.id, o.nombre, o.ubicacion, o.reparticion, COUNT(ce.id) AS certificados, " +
      "MAX(ce.fecha_certificacion) AS ultima " +
      "FROM obras o LEFT JOIN certificaciones ce ON ce.obra_id = o.id " +
      "GROUP BY o.id, o.nombre, o.ubicacion, o.reparticion ORDER BY o.nombre"
  );
  return filas.map((f) => ({
    id: f.id,
    nombre: f.nombre,
    ubicacion: f.ubicacion,
    reparticion: f.reparticion,
    certificados: Number(f.certificados),
    ultima: f.ultima,
  }));
}

async function mapaDeObras() {
  const mapeos = await MapeoObra.findAll({ where: { origen: ORIGEN, activo: true } });
  return new Map(mapeos.map((m) => [Number(m.origen_obra_id), m.obra_id]));
}

// El importado se guarda como un Certificado más: es el mismo ingreso que hasta
// ahora se cargaba a mano en la pantalla de Ingresos. Así deja de tipearse dos
// veces y toda la maquinaria que ya existe —comparativa, flujo, cobros— lo toma
// sin cambiar nada.
//
// `monto` sigue siendo el NETO FINAL, que es lo que la obra efectivamente cobra
// y lo que el resto del sistema espera. El importe a facturar es otro número y
// se calcula aparte, a partir de subtotal y deduccion_anticipo.
export async function importarCertificados({ transaction } = {}) {
  const c = conexionOrigen();
  const mapa = await mapaDeObras();

  if (!mapa.size) {
    return {
      importados: 0,
      actualizados: 0,
      omitidos: 0,
      advertencias: [
        "No hay ninguna obra mapeada contra el sistema de certificaciones. " +
          "Configurá el mapeo antes de importar.",
      ],
    };
  }

  const [filas] = await c.query(
    "SELECT ce.id, ce.obra_id, ce.numero_certificado, ce.fecha_certificacion, " +
      "ce.periodo_desde, ce.periodo_hasta, ce.subtotal, ce.deduccion_anticipo, " +
      "ce.total_neto, o.reparticion, o.nombre AS obra_nombre " +
      "FROM certificaciones ce JOIN obras o ON o.id = ce.obra_id " +
      "ORDER BY ce.fecha_certificacion"
  );

  let importados = 0;
  let actualizados = 0;
  let omitidos = 0;
  const obrasSinMapear = new Set();
  const ahora = new Date();

  for (const f of filas) {
    const obraId = mapa.get(Number(f.obra_id));
    if (!obraId) {
      obrasSinMapear.add(`${f.obra_nombre} (id ${f.obra_id})`);
      omitidos++;
      continue;
    }

    const datos = {
      obra_id: obraId,
      numero: String(f.numero_certificado),
      // Lo que la obra cobra: es lo que el resto del sistema ya usaba.
      monto: Number(f.total_neto || 0),
      fecha_presentacion: f.fecha_certificacion,
      subtotal: Number(f.subtotal || 0),
      deduccion_anticipo: Number(f.deduccion_anticipo || 0),
      periodo_desde: f.periodo_desde || null,
      periodo_hasta: f.periodo_hasta || null,
      reparticion: f.reparticion || null,
      origen: ORIGEN,
      origen_id: f.id,
      importado_at: ahora,
    };

    const existente = await Certificado.findOne({
      where: { origen: ORIGEN, origen_id: f.id },
      transaction,
      paranoid: false,
    });

    if (existente) {
      // El estado y la fecha de cobro son de ESTE sistema: los carga la
      // contadora cuando la plata entra. Reimportar no puede pisarlos.
      await existente.update(datos, { transaction });
      actualizados++;
    } else {
      await Certificado.create(datos, { transaction });
      importados++;
    }
  }

  const advertencias = [];
  if (obrasSinMapear.size) {
    advertencias.push(
      `Sin mapear: ${[...obrasSinMapear].join(", ")}. Sus certificados no se importaron.`
    );
  }

  return { importados, actualizados, omitidos, advertencias };
}

export async function importarTodo() {
  return sequelize.transaction(async (transaction) => importarCertificados({ transaction }));
}

export async function estadoDelEspejo() {
  const importados = await Certificado.count({ where: { origen: ORIGEN } });
  const ultimo = await Certificado.findOne({
    where: { origen: ORIGEN },
    order: [["fecha_presentacion", "DESC"]],
    attributes: ["fecha_presentacion", "importado_at"],
  });
  const mapeos = await MapeoObra.count({ where: { origen: ORIGEN, activo: true } });

  return {
    configurado: estaConfigurado(),
    certificados: importados,
    obrasMapeadas: mapeos,
    ultimaFecha: ultimo?.fecha_presentacion ?? null,
    ultimaImportacion: ultimo?.importado_at ?? null,
  };
}

export { Op };
