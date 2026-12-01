// La baja de un empleado: el último día que trabajó y por qué (pedido de un socio,
// 28/10/2026). Antes había solo un tilde "Activo", sin fecha ni motivo, y no
// quedaba en ningún lado cuándo se había ido nadie.
//
// Cómo funciona:
//   - la baja deja una fila en empleados_bajas y el empleado queda inactivo. No
//     se borra: sus sueldos y liquidaciones siguen mostrando a quién se le pagó,
//     y su liquidación final se carga con él (el formulario de sueldos lo ofrece
//     entre los dados de baja);
//   - si estaba en una obra, ese tramo se cierra el mismo día de la baja: fue su
//     último día ahí;
//   - si vuelve a trabajar, la baja queda en la historia con la fecha en que
//     volvió. Una baja cargada por error se anula, y vuelve a la obra en que estaba.
// De un empleado importado la baja la trae la asistencia (importarAsistencia.js).
import EmpleadoBaja from "../models/EmpleadoBaja.js";
import EmpleadoObra from "../models/EmpleadoObra.js";
import Obra from "../models/Obra.js";
import { cambiarDeObra } from "./empleadosObras.js";

// Los motivos, con el texto que se lee en pantalla.
export const MOTIVOS_BAJA = [
  { valor: "renuncia", texto: "Renuncia" },
  { valor: "despido", texto: "Despido" },
  { valor: "fin_de_obra", texto: "Fin de obra" },
  { valor: "periodo_prueba", texto: "No siguió después del período de prueba" },
  { valor: "acuerdo", texto: "Acuerdo entre las partes" },
  { valor: "jubilacion", texto: "Jubilación" },
  { valor: "fallecimiento", texto: "Fallecimiento" },
  { valor: "otro", texto: "Otro motivo" },
];
export const textoMotivo = (v) => MOTIVOS_BAJA.find((m) => m.valor === v)?.texto || v;

export class BajaEmpleadoError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const diaSiguiente = (fecha) => {
  const d = new Date(fecha + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
const dma = (f) => (f ? String(f).slice(0, 10).split("-").reverse().join("/") : "");
const quien = (e) => `${e.apellido}, ${e.nombre}`;

const bajaAbierta = (empleadoId, transaction) =>
  EmpleadoBaja.findOne({ where: { empleado_id: empleadoId, reingreso: null }, order: [["id", "DESC"]], transaction });

/**
 * Da de baja al empleado: `fecha` es el último día que trabajó. Las fechas
 * (válida, no futura) las revisa la ruta; acá, contra lo que ya tiene cargado.
 */
export async function darDeBaja({ empleado, fecha, motivo, observaciones = null, usuarioId = null, transaction }) {
  if (!empleado.activo) {
    const abierta = await bajaAbierta(empleado.id, transaction);
    throw new BajaEmpleadoError(`${quien(empleado)} ya está dado de baja${abierta ? ` desde el ${dma(abierta.fecha)}` : ""}.`);
  }
  if (empleado.fecha_ingreso && fecha < empleado.fecha_ingreso) {
    throw new BajaEmpleadoError(`${quien(empleado)} entró el ${dma(empleado.fecha_ingreso)}: la baja no puede ser de antes.`);
  }
  const ultima = await EmpleadoBaja.findOne({
    where: { empleado_id: empleado.id }, order: [["reingreso", "DESC"], ["id", "DESC"]], transaction,
  });
  if (ultima?.reingreso && fecha < ultima.reingreso) {
    throw new BajaEmpleadoError(`${quien(empleado)} volvió a trabajar el ${dma(ultima.reingreso)}: la baja no puede ser de antes.`);
  }

  const obraId = empleado.obra_id ? Number(empleado.obra_id) : null;
  if (obraId) {
    const tramo = await EmpleadoObra.findOne({
      where: { empleado_id: empleado.id, hasta: null },
      include: [{ model: Obra, as: "obra", attributes: ["nombre"] }],
      order: [["id", "DESC"]], transaction,
    });
    if (tramo?.desde && fecha < tramo.desde) {
      throw new BajaEmpleadoError(
        `${quien(empleado)} está en ${tramo.obra?.nombre || "su obra"} desde el ${dma(tramo.desde)}: la baja no puede ser de antes.`
      );
    }
    // El día de la baja fue su último día en la obra: queda sin obra desde el siguiente.
    await cambiarDeObra({ empleado, obraId: null, desde: diaSiguiente(fecha), usuarioId, transaction });
  }

  const baja = await EmpleadoBaja.create({
    empleado_id: empleado.id, fecha, motivo, observaciones: observaciones || null, obra_id: obraId, creado_por_id: usuarioId,
  }, { transaction });
  await empleado.update({ activo: false }, { transaction });
  return baja;
}

/**
 * Vuelve a trabajar desde `fecha` (y, si se elige, en una obra). Un empleado
 * inactivo de antes de que se registraran las bajas vuelve igual, sin historia.
 */
export async function volverADarDeAlta({ empleado, fecha, obraId = null, usuarioId = null, transaction }) {
  if (empleado.activo) throw new BajaEmpleadoError(`${quien(empleado)} no está dado de baja.`);
  const abierta = await bajaAbierta(empleado.id, transaction);
  if (abierta && fecha <= abierta.fecha) {
    throw new BajaEmpleadoError(
      `${quien(empleado)} trabajó hasta el ${dma(abierta.fecha)}: vuelve desde el día siguiente o después. ` +
      `Si la baja fue un error, anulala.`
    );
  }
  if (abierta) await abierta.update({ reingreso: fecha }, { transaction });
  await empleado.update({ activo: true }, { transaction });
  if (obraId) await cambiarDeObra({ empleado, obraId, desde: fecha, usuarioId, transaction });
  return { baja: abierta };
}

/**
 * La baja fue un error: se borra, el empleado vuelve a estar activo y, si
 * estaba en una obra, su tramo se reabre como si nunca se hubiera ido.
 */
export async function anularBaja({ empleado, transaction }) {
  const abierta = await bajaAbierta(empleado.id, transaction);
  if (!abierta || empleado.activo) throw new BajaEmpleadoError(`${quien(empleado)} no tiene una baja para anular.`, 404);
  if (abierta.obra_id && !empleado.obra_id) {
    const tramo = await EmpleadoObra.findOne({
      where: { empleado_id: empleado.id, obra_id: abierta.obra_id, hasta: abierta.fecha },
      order: [["id", "DESC"]], transaction,
    });
    if (tramo) await tramo.update({ hasta: null }, { transaction });
    await empleado.update({ obra_id: abierta.obra_id }, { transaction });
  }
  await abierta.destroy({ transaction });
  await empleado.update({ activo: true }, { transaction });
}

/** La baja abierta de cada uno, para el listado: empleado_id → { fecha, motivo, motivo_texto }. */
export async function bajasAbiertasDe(ids) {
  if (!ids.length) return new Map();
  const bajas = await EmpleadoBaja.findAll({ where: { empleado_id: ids, reingreso: null }, order: [["id", "ASC"]] });
  return new Map(bajas.map((b) => [Number(b.empleado_id), {
    fecha: b.fecha, motivo: b.motivo, motivo_texto: textoMotivo(b.motivo), observaciones: b.observaciones,
  }]));
}

/** Todas las bajas de un empleado, la más reciente primero. */
export async function historialDeBajas(empleadoId) {
  const bajas = await EmpleadoBaja.findAll({
    where: { empleado_id: empleadoId },
    include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
    order: [["fecha", "DESC"], ["id", "DESC"]],
  });
  return bajas.map((b) => ({
    id: b.id, fecha: b.fecha, motivo: b.motivo, motivo_texto: textoMotivo(b.motivo),
    observaciones: b.observaciones, obra: b.obra?.nombre || null, reingreso: b.reingreso,
  }));
}
