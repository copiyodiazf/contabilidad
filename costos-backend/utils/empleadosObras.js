// En qué obra está cada empleado y por cuáles pasó (pedido de un socio, 28/10/2026).
//
// La obra de hoy vive en empleados.obra_id, y cada cambio deja su tramo en
// empleados_obras (desde–hasta), así se sabe quiénes tenía una obra en un mes
// aunque después se hayan ido a otra. Es informativo: el costo de la mano de
// obra sigue yendo a donde la asistencia dice que estuvo cada uno, y el gasto
// de sueldos y jornales a la obra en que se carga.
import EmpleadoObra from "../models/EmpleadoObra.js";
import Obra from "../models/Obra.js";

export class ObraEmpleadoError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const diaAnterior = (fecha) => {
  const d = new Date(fecha + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};
const dma = (f) => (f ? f.split("-").reverse().join("/") : "");

// Pasa al empleado a otra obra desde una fecha (obraId null: queda sin obra).
// El tramo en que estaba se cierra el día anterior. Si el cambio es del mismo
// día en que entró a la obra de ahora, es una corrección: ese tramo se borra en
// vez de quedar de un día que no existió.
export async function cambiarDeObra({ empleado, obraId, desde, usuarioId = null, transaction }) {
  const nueva = obraId ? Number(obraId) : null;
  const actual = empleado.obra_id ? Number(empleado.obra_id) : null;
  if (nueva === actual) return { cambio: false };

  if (nueva) {
    const obra = await Obra.findByPk(nueva, { attributes: ["id", "nombre"], transaction });
    if (!obra) throw new ObraEmpleadoError("La obra elegida no existe.", 404);
  }

  const abierto = await EmpleadoObra.findOne({
    where: { empleado_id: empleado.id, hasta: null },
    include: [{ model: Obra, as: "obra", attributes: ["nombre"] }],
    order: [["id", "DESC"]],
    transaction,
  });
  const quien = `${empleado.apellido}, ${empleado.nombre}`;

  if (abierto?.desde && desde < abierto.desde) {
    throw new ObraEmpleadoError(
      `${quien} está en ${abierto.obra?.nombre || "su obra"} desde el ${dma(abierto.desde)}: ` +
        `el cambio tiene que ser desde esa fecha o después.`
    );
  }

  if (abierto && abierto.desde === desde) {
    await abierto.destroy({ transaction });
  } else if (abierto) {
    await abierto.update({ hasta: diaAnterior(desde) }, { transaction });
  } else if (actual) {
    // Tenía obra de antes de que se llevara la historia: se anota sin saber
    // desde cuándo, para que no se pierda dónde estaba.
    await EmpleadoObra.create(
      { empleado_id: empleado.id, obra_id: actual, desde: null, hasta: diaAnterior(desde), creado_por_id: usuarioId },
      { transaction }
    );
  }

  if (nueva) {
    // Si vuelve a la obra del tramo que termina justo el día anterior (se
    // corrigió un cambio), ese tramo se reabre en vez de partirse en dos.
    const pegado = await EmpleadoObra.findOne({
      where: { empleado_id: empleado.id, obra_id: nueva, hasta: diaAnterior(desde) },
      transaction,
    });
    if (pegado) await pegado.update({ hasta: null }, { transaction });
    else {
      await EmpleadoObra.create(
        { empleado_id: empleado.id, obra_id: nueva, desde, hasta: null, creado_por_id: usuarioId },
        { transaction }
      );
    }
  }

  await empleado.update({ obra_id: nueva }, { transaction });
  return { cambio: true };
}

// Los tramos de un empleado, el más reciente primero.
export async function historialDeObras(empleadoId) {
  const tramos = await EmpleadoObra.findAll({
    where: { empleado_id: empleadoId },
    include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
  });
  // El de hoy (sin hasta) arriba, después los cerrados del más nuevo al más viejo.
  const clave = (t) => t.hasta || "9999-12-31";
  return tramos
    .sort((a, b) => clave(b).localeCompare(clave(a)) || b.id - a.id)
    .map((t) => ({
      id: t.id,
      obra_id: t.obra_id,
      obra: t.obra?.nombre || `obra ${t.obra_id}`,
      desde: t.desde,
      hasta: t.hasta,
    }));
}

// Desde cuándo está cada uno en la obra de hoy: empleado_id → fecha (o null).
export async function obraDesdeDe(ids) {
  if (!ids.length) return new Map();
  const abiertos = await EmpleadoObra.findAll({
    where: { empleado_id: ids, hasta: null },
    attributes: ["empleado_id", "desde"],
  });
  return new Map(abiertos.map((t) => [Number(t.empleado_id), t.desde]));
}
