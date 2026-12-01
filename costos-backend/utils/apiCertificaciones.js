// Cliente de la API del sistema de certificaciones.
//
// Hasta ahora costos leía la base de certificaciones por MySQL directo
// (utils/importarCertificaciones.js). Eso funciona pero ata los dos sistemas al
// esquema: una columna que se renombra allá rompe acá sin aviso, y encima
// obliga a tener las credenciales de esa base en este .env.
//
// La API promete la respuesta, no la tabla. Se usa para lo nuevo —el avance de
// obra— y la conexión directa se deja donde ya estaba (la importación de
// certificados), para no romper algo que anda.
//
// ── Qué trae, y qué NO ───────────────────────────────────────────────────
// Trae lo planificado, lo certificado y el avance TOPADO a lo planificado.
//
// El excedente —lo ejecutado por encima del pliego— NO cruza, y está bien que
// no cruce: es un reclamo que se negocia con el comitente y no es un activo
// hasta que lo reconozcan. Vive del otro lado hasta que se convierte en un ítem
// del pliego con precio; recién ahí llega, y llega como lo que es.

const TIMEOUT_MS = 15000;

export function estaConfigurada() {
  return Boolean(process.env.CERTIF_API_URL && process.env.CERTIF_API_TOKEN);
}

function baseUrl() {
  return String(process.env.CERTIF_API_URL || "").replace(/\/+$/, "");
}

// Error de negocio: la API no está o no contesta. Las rutas lo traducen a un
// mensaje que se pueda leer en pantalla, no a un stack trace.
export class ApiCertificacionesError extends Error {
  constructor(mensaje, status = 502) {
    super(mensaje);
    this.name = "ApiCertificacionesError";
    this.status = status;
  }
}

async function pedir(ruta) {
  if (!estaConfigurada()) {
    throw new ApiCertificacionesError(
      "La conexión con el sistema de certificaciones no está configurada. " +
        "Faltan CERTIF_API_URL y CERTIF_API_TOKEN en el .env del servidor.",
      503
    );
  }

  // Sin timeout, una certificaciones caída deja la pantalla colgada para
  // siempre en vez de decir que no se pudo.
  const corte = AbortSignal.timeout(TIMEOUT_MS);
  let r;
  try {
    r = await fetch(baseUrl() + ruta, {
      headers: { "X-API-Token": process.env.CERTIF_API_TOKEN },
      signal: corte,
    });
  } catch (e) {
    throw new ApiCertificacionesError(
      e.name === "TimeoutError"
        ? "El sistema de certificaciones no respondió a tiempo."
        : `No se pudo conectar con el sistema de certificaciones: ${e.message}`
    );
  }

  if (r.status === 401) {
    throw new ApiCertificacionesError(
      "El sistema de certificaciones rechazó el token. Revisá que CERTIF_API_TOKEN " +
        "coincida con el API_TOKEN configurado allá.",
      401
    );
  }
  if (r.status === 503) {
    throw new ApiCertificacionesError(
      "El sistema de certificaciones tiene la API entre sistemas deshabilitada " +
        "(le falta configurar API_TOKEN).",
      503
    );
  }
  if (!r.ok) {
    throw new ApiCertificacionesError(
      `El sistema de certificaciones respondió ${r.status}.`
    );
  }

  try {
    return await r.json();
  } catch {
    throw new ApiCertificacionesError("La respuesta del sistema de certificaciones no es válida.");
  }
}

/** Las obras del otro sistema, para poder mapearlas contra las de acá. */
export async function obrasDelOrigen() {
  const d = await pedir("/api/publica/obras");
  return d.obras || [];
}

/**
 * El estado de una obra: ítem por ítem, lo contratado, lo ejecutado (topado) y
 * lo certificado. Es la materia prima del informe de obra en curso.
 */
export async function avanceDeObra(obraOrigenId) {
  return pedir(`/api/publica/obras/${obraOrigenId}/avance`);
}

/**
 * Los certificados de una obra del otro sistema.
 *
 * Vienen los tres importes por separado —subtotal, devolución del anticipo y
 * total neto— porque son tres cosas distintas. El importe a facturar no es
 * ninguno de los tres: se calcula acá (utils/facturacion.js), que es donde
 * vive la regla de cada repartición.
 *
 * Las anuladas vienen marcadas, no filtradas: si un certificado se anula allá
 * después de que se importó, este lado tiene que enterarse o queda una factura
 * pendiente de algo que ya no existe.
 */
export async function certificadosDeObra(obraOrigenId) {
  return pedir(`/api/publica/obras/${obraOrigenId}/certificados`);
}

/** Prueba la conexión sin traer datos pesados. */
export async function probarConexion() {
  if (!estaConfigurada()) {
    return { ok: false, mensaje: "Faltan CERTIF_API_URL y CERTIF_API_TOKEN en el .env." };
  }
  try {
    const obras = await obrasDelOrigen();
    return { ok: true, obras: obras.length, url: baseUrl() };
  } catch (e) {
    return { ok: false, mensaje: e.message };
  }
}

export function responderSiApiCertificaciones(res, err) {
  if (err instanceof ApiCertificacionesError) {
    res.status(err.status).json({ error: err.message });
    return true;
  }
  return false;
}
