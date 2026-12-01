// La otra empresa del grupo: Falube para MDF y MDF para Falube.
//
// Comparten proveedores —el mismo corralón les vende a las dos— pero no base
// de datos: cada una tiene la suya a propósito, para que un filtro olvidado no
// mezcle los números de una en el balance de la otra (ver render.yaml). Una
// tabla de proveedores común tampoco sirve: las notas de pedido y las
// cotizaciones de cada empresa apuntan a su propia tabla.
//
// Así que cada empresa tiene su listado y los dos se sincronizan por CUIT: el
// mismo CUIT es el mismo proveedor en las dos. Sin CUIT no se comparte, porque
// "Colegio Ing. y Arq." y "Colegio de Ing. y Arq." serían dos.
//
// Se configura con dos variables en cada backend:
//   EMPRESA_HERMANA_API    la API de la otra (https://costos-falube-backend.onrender.com/api)
//   CLAVE_ENTRE_EMPRESAS   un secreto, EL MISMO en las dos
// Sin ellas cada empresa trabaja con su listado, como siempre.
//
// Nunca se borra nada y el "activo" es de cada empresa: que una deje de
// comprarle a alguien no quiere decir que la otra también.

import crypto from "crypto";
import Proveedor from "../models/Proveedor.js";
import { esCuit, normalizarCuit } from "./validacion.js";

const CADA = 5 * 60 * 1000; // no más de una vez cada cinco minutos
const ESPERA = 4000;        // si la otra no contesta en 4 segundos, se sigue sin ella

let ultima = 0;
let enCurso = null;

export function hermanaConfigurada() {
  return !!(process.env.EMPRESA_HERMANA_API && process.env.CLAVE_ENTRE_EMPRESAS);
}

/** ¿El pedido viene de la otra empresa? Comparación en tiempo constante. */
export function esLaHermana(req) {
  const clave = process.env.CLAVE_ENTRE_EMPRESAS || "";
  const dada = String(req.get("x-clave-empresas") || "");
  if (!clave || dada.length !== clave.length) return false;
  return crypto.timingSafeEqual(Buffer.from(dada), Buffer.from(clave));
}

/** Lo que se le comparte a la otra: solo los que tienen CUIT. */
export async function proveedoresParaCompartir() {
  const todos = await Proveedor.findAll({ order: [["nombre", "ASC"]] });
  return todos
    .filter((p) => esCuit(p.cuit))
    .map((p) => ({
      nombre: p.nombre, cuit: normalizarCuit(p.cuit), telefono: p.telefono || null,
      email: p.email || null, activo: !!p.activo, updatedAt: p.updatedAt,
    }));
}

/**
 * Qué hay que hacer con lo que mandó la otra empresa. Pura, sin base: así se
 * prueba sola.
 *   - un CUIT que acá no está → se crea (si allá está activo);
 *   - un CUIT que está en los dos → se actualiza nombre, teléfono y mail solo si
 *     el de allá es más nuevo Y algo cambió. Lo segundo es lo que evita el
 *     ping-pong: después de copiar, las dos quedan iguales y no hay nada más
 *     que mandar.
 */
export function planDeSincronizacion(locales, remotos) {
  const porCuit = new Map();
  for (const l of locales) {
    const c = normalizarCuit(l.cuit);
    if (c) porCuit.set(c, l);
  }
  const crear = [];
  const actualizar = [];
  for (const r of remotos || []) {
    const cuit = normalizarCuit(r.cuit);
    if (!esCuit(cuit) || !String(r.nombre || "").trim()) continue;
    const l = porCuit.get(cuit);
    if (!l) {
      if (r.activo !== false) {
        crear.push({ nombre: String(r.nombre).trim(), cuit, telefono: r.telefono || null, email: r.email || null });
      }
      continue;
    }
    const cambios = {};
    for (const campo of ["nombre", "telefono", "email"]) {
      const valor = campo === "nombre" ? String(r.nombre).trim() : r[campo] || null;
      if ((l[campo] || null) !== valor) cambios[campo] = valor;
    }
    const masNuevo = new Date(r.updatedAt).getTime() > new Date(l.updatedAt).getTime();
    if (Object.keys(cambios).length && masNuevo) actualizar.push({ id: l.id, cambios });
  }
  return { crear, actualizar };
}

async function traerDeLaHermana() {
  const url = `${String(process.env.EMPRESA_HERMANA_API).replace(/\/+$/, "")}/proveedores/compartidos`;
  const r = await fetch(url, {
    headers: { "x-clave-empresas": process.env.CLAVE_ENTRE_EMPRESAS },
    signal: AbortSignal.timeout(ESPERA),
  });
  if (!r.ok) {
    // Los dos errores que aparecen al configurar Render, dichos de forma que se
    // sepa qué tocar.
    if (r.status === 401) throw new Error("la clave entre empresas no coincide: CLAVE_ENTRE_EMPRESAS tiene que ser la misma en las dos");
    if (r.status === 404) throw new Error("la otra empresa no tiene configurada la sincronización");
    throw new Error(`la otra empresa contestó con un error (${r.status})`);
  }
  const d = await r.json();
  return Array.isArray(d) ? d : [];
}

/**
 * Trae los proveedores de la otra empresa y los suma a los de acá. No falla
 * nunca hacia afuera: si la otra no está, se sigue con el listado propio.
 * Devuelve { nuevos, actualizados } o { error }.
 */
export async function sincronizarProveedores({ forzar = false } = {}) {
  if (!hermanaConfigurada()) return { error: "La sincronización con la otra empresa no está configurada." };
  if (enCurso) return enCurso;
  if (!forzar && Date.now() - ultima < CADA) return { omitida: true };

  enCurso = (async () => {
    try {
      const remotos = await traerDeLaHermana();
      const locales = await Proveedor.findAll();
      const { crear, actualizar } = planDeSincronizacion(locales, remotos);
      for (const p of crear) await Proveedor.create({ ...p, activo: true });
      for (const a of actualizar) await Proveedor.update(a.cambios, { where: { id: a.id } });
      ultima = Date.now();
      return { nuevos: crear.length, actualizados: actualizar.length };
    } catch (e) {
      console.error("Sincronizando proveedores con la otra empresa:", e.message);
      // Que no responda es lo normal si se está reiniciando: Render duerme los
      // servicios. No es un error de nadie, y se reintenta sola más tarde.
      const motivo = e.name === "TimeoutError" || e.name === "AbortError"
        ? "tardó demasiado en contestar"
        : /fetch failed|ECONNREFUSED|ENOTFOUND/i.test(e.message)
          ? "no responde (puede estar reiniciándose; se vuelve a intentar sola en unos minutos)"
          : e.message;
      return { error: `No se pudo traer los proveedores de la otra empresa: ${motivo}.` };
    } finally {
      enCurso = null;
    }
  })();
  return enCurso;
}
