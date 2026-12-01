// El motivo de cada corrección o borrado (pedido de las contadoras, 23/11/2026).
//
// Para corregir, anular, restaurar o borrar un registro hay que decir por qué.
// La pantalla lo pide antes de mandar el pedido (costos-frontend/src/utils/motivo.js)
// y llega en el encabezado X-Motivo. El servidor rechaza el pedido que no lo trae,
// venga de la pantalla o de un programa, y el registro de cambios lo guarda junto a
// quién, cuándo y qué cambió (utils/registroCambios.js).
//
// Las cargas nuevas no lo piden, y tampoco los pasos normales del trabajo:
// - marcar que se debitó un cheque;
// - conciliar el banco;
// - imputar un cobro;
// - confirmar asientos;
// - cerrar un mes.
// Pedirlo cada vez trababa la carga diaria y no dice nada que no diga el registro.
// Deshacer esos mismos pasos sí lo pide: reabrir un mes, desimputar, anular.
//
// LAS MISMAS REGLAS están en el frontend (utils/motivo.js): si se cambia una, hay
// que cambiar la otra.

import { mismaClave } from "./claves.js";

export const MINIMO = 5;
const MAXIMO = 500;

// Correcciones y borrados que no lo piden.
const EXENTOS = [
  /^\/auth\//,
  /^\/usuarios\/mi-password$/,            // la contraseña propia
  /^\/notas-pedido\/\d+\/(enviar|aprobar)$/, // el circuito de compras
  /^\/cotizaciones\/\d+\/adjudicar$/,
  /^\/cheques\/aviso-semanal$/,           // a quién le llega el correo de los lunes
  /^\/proyeccion-caja\//,                 // lo que esperan cobrar los gerentes: no es un registro contable
  /^\/whatsapp\//,
];

// Altas (POST) que en realidad deshacen o corrigen algo que ya estaba.
const POST_QUE_CORRIGEN = [
  /\/anular$/,
  /\/deshacer-rechazo$/,
  /\/desimputar$/,
  /\/reabrir$/,
  /\/reactivar$/,
  /\/unificar$/,
  /^\/inversiones\/bienes\/\d+\/baja$/,
  /^\/mano-obra\/empleados\/baja$/,
  /^\/mano-obra\/empleados\/cambiar-obra$/,
];

// Marcar que el banco debitó un cheque es el trabajo de todos los días.
function esDebitoDeCheque(ruta, cuerpo) {
  if (!/^\/cheques\/\d+$/.test(ruta) || !cuerpo || typeof cuerpo !== "object") return false;
  const claves = Object.keys(cuerpo);
  return cuerpo.estado === "pagado" && claves.every((k) => k === "estado" || k === "fecha_pago");
}

/** ¿Este pedido tiene que traer el motivo? `ruta` sin el "/api" ni lo que va después del "?". */
export function necesitaMotivo(metodo, ruta, cuerpo) {
  const m = String(metodo || "").toUpperCase();
  if (EXENTOS.some((re) => re.test(ruta))) return false;
  if (m === "DELETE") return true;
  if (m === "PUT" || m === "PATCH") return !esDebitoDeCheque(ruta, cuerpo);
  if (m === "POST") return POST_QUE_CORRIGEN.some((re) => re.test(ruta));
  return false;
}

/** El motivo que trae el pedido, o null. Va codificado (la cabecera no admite acentos). */
export function motivoDe(req) {
  const crudo = req.get?.("x-motivo") ?? req.headers?.["x-motivo"];
  if (!crudo) return null;
  let texto = String(crudo);
  try { texto = decodeURIComponent(texto); } catch { /* vino sin codificar */ }
  texto = texto.replace(/\s+/g, " ").trim();
  return texto ? texto.slice(0, MAXIMO) : null;
}

// Va después de express.json(): para el débito de un cheque mira el cuerpo. Un
// pedido con archivo (multer) todavía no tiene cuerpo acá, y se trata como una
// corrección: los de gastos con comprobante lo son.
export function exigirMotivo(req, res, next) {
  const ruta = String(req.originalUrl || req.url || "").split("?")[0].replace(/^\/api/, "");
  if (!necesitaMotivo(req.method, ruta, req.body)) return next();
  // La empresa hermana sincroniza proveedores con su clave: no es una persona.
  if (mismaClave(req.get("x-clave-empresas"), process.env.CLAVE_ENTRE_EMPRESAS)) return next();
  // Las pruebas lo verifican a propósito (x-exigir-motivo); las demás suites
  // corrigen y borran sin motivo, como antes.
  if (process.env.NODE_ENV === "test" && !req.get("x-exigir-motivo")) return next();
  const motivo = motivoDe(req);
  if (!motivo || motivo.length < MINIMO) {
    return res.status(400).json({
      message: motivo
        ? `El motivo es muy corto: contá en pocas palabras por qué se corrige o se borra (al menos ${MINIMO} letras).`
        : "Para corregir, anular o borrar hay que escribir el motivo.",
      falta_motivo: true,
    });
  }
  req.motivo = motivo;
  next();
}
