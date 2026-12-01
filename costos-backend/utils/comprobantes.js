// Manejo de comprobantes (facturas, remitos, certificados de subcontratista,
// facturas de servicios...) compartido por gastos de obra, gastos
// administrativos y certificados.
//
// Regla de oro, igual que antes: los archivos se suben a Cloudinary ANTES de
// abrir la transacción, y si la base falla se borran los que se acababan de
// subir. Los que el usuario sacó recién se borran de Cloudinary DESPUÉS del
// commit, para no perder un archivo por una transacción que terminó fallando.

import crypto from "crypto";
import Comprobante, { TIPOS_COMPROBANTE } from "../models/Comprobante.js";
import { subirComprobante, borrarComprobante, cloudinaryConfigurado } from "./cloudinary.js";

export const MAX_ARCHIVOS = 5;

// Error de negocio: falta configurar Cloudinary.
export class ComprobanteError extends Error {
  constructor(mensaje, status = 500) {
    super(mensaje);
    this.name = "ComprobanteError";
    this.status = status;
  }
}

// Los ids a eliminar llegan como JSON string (FormData) o como array (JSON).
export function parsearIds(valor) {
  if (!valor) return [];
  const bruto = Array.isArray(valor) ? valor : (() => {
    try { const p = JSON.parse(valor); return Array.isArray(p) ? p : []; } catch { return []; }
  })();
  return bruto.map(Number).filter((n) => Number.isInteger(n) && n > 0);
}

// Los tipos llegan en el mismo orden que los archivos.
function tipoValido(t) {
  return TIPOS_COMPROBANTE.includes(t) ? t : "otro";
}

// Sube a Cloudinary los archivos recibidos. Devuelve los datos para guardar.
// Se llama FUERA de la transacción.
export async function subirArchivos(files, tiposCrudos) {
  if (!files || files.length === 0) return [];
  if (!cloudinaryConfigurado()) {
    throw new ComprobanteError(
      "Almacenamiento de comprobantes no configurado (faltan credenciales de Cloudinary).",
      500
    );
  }

  const tipos = (() => {
    if (!tiposCrudos) return [];
    if (Array.isArray(tiposCrudos)) return tiposCrudos;
    try { const p = JSON.parse(tiposCrudos); return Array.isArray(p) ? p : []; } catch { return []; }
  })();

  const subidas = [];
  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const r = await subirComprobante(f.buffer, f.originalname);
      subidas.push({ ...r, tipo: tipoValido(tipos[i]), sha256: crypto.createHash("sha256").update(f.buffer).digest("hex") });
    }
  } catch (err) {
    // Si falla a mitad de camino, no dejar los anteriores colgados en Cloudinary.
    await descartarSubidas(subidas);
    throw err;
  }
  return subidas;
}

// Borra de Cloudinary archivos ya subidos (rollback).
export async function descartarSubidas(subidas) {
  for (const s of subidas || []) await borrarComprobante(s.public_id, s.resource_type);
}

// Dentro de la transacción: da de alta los nuevos y saca los que el usuario quitó.
// Devuelve los archivos remotos a borrar DESPUÉS del commit.
//
// `duenio` es { gasto_id } | { gasto_admin_id } | { certificado_id }.
export async function guardarComprobantes({ subidas, eliminarIds, duenio, usuarioId, transaction }) {
  const aBorrarEnCloudinary = [];

  if (eliminarIds && eliminarIds.length > 0) {
    // Solo se pueden sacar comprobantes de este mismo movimiento.
    const propios = await Comprobante.findAll({ where: { ...duenio }, transaction });
    for (const c of propios) {
      if (!eliminarIds.includes(c.id)) continue;
      if (c.public_id) aBorrarEnCloudinary.push({ public_id: c.public_id, resource_type: c.resource_type });
      // Quitar un adjunto es definitivo: no tiene sentido una papelera de archivos.
      await c.destroy({ force: true, transaction });
    }
  }

  for (const s of subidas || []) {
    await Comprobante.create(
      {
        ...duenio,
        tipo: s.tipo || "otro",
        nombre: s.nombre,
        url: s.url,
        public_id: s.public_id,
        resource_type: s.resource_type,
        sha256: s.sha256 || null,
        subido_por_id: usuarioId ?? null,
      },
      { transaction }
    );
  }

  return aBorrarEnCloudinary;
}

// Borra en Cloudinary lo que quedó pendiente tras un commit exitoso.
export async function limpiarEnCloudinary(lista) {
  for (const a of lista || []) await borrarComprobante(a.public_id, a.resource_type);
}

// Borrado definitivo de un movimiento: se van también sus comprobantes.
// Devuelve los archivos remotos a borrar después del commit.
export async function borrarComprobantesDe(duenio, transaction) {
  const propios = await Comprobante.findAll({ where: { ...duenio }, paranoid: false, transaction });
  const aBorrar = propios.filter((c) => c.public_id).map((c) => ({ public_id: c.public_id, resource_type: c.resource_type }));
  await Comprobante.destroy({ where: { ...duenio }, force: true, transaction });
  return aBorrar;
}

// Traduce el error de configuración a una respuesta HTTP; true si lo manejó.
export function responderSiErrorComprobante(res, err) {
  if (err instanceof ComprobanteError) {
    res.status(err.status).json({ message: err.message });
    return true;
  }
  return false;
}

// Include listo para usar en los findAll/findByPk de los tres módulos.
export const includeComprobantes = {
  model: Comprobante,
  as: "comprobantes",
  required: false,
  separate: true,
  order: [["createdAt", "ASC"]],
};
