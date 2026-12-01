// WSAA: el login de ARCA (ex AFIP).
//
// Antes de poder emitir una factura hay que pedir un TICKET DE ACCESO. El
// trámite es raro pero es siempre el mismo:
//
//   1. armar un XML chiquito (el "login ticket request") con una ventana de
//      validez y un identificador único
//   2. firmarlo con el certificado digital de la empresa, en formato CMS/PKCS#7
//   3. mandarlo al WSAA por SOAP
//   4. ARCA devuelve un TOKEN y un SIGN que valen 12 horas
//
// Ese par token+sign es lo que después acompaña cada llamada al servicio de
// facturación. Se cachea: pedir uno nuevo cuando el anterior sigue vivo hace
// que ARCA rechace el pedido por "ticket duplicado".
//
// ── Lo que hace falta y no está en el código ─────────────────────────────
//
// El certificado digital NO se genera acá: es un trámite en ARCA. Hay que
// generar una clave privada y un CSR, subirlo a "Administración de
// Certificados Digitales", asociar el servicio WSFE al CUIT de la empresa y
// habilitar el punto de venta para web service.
//
// Sin eso, este módulo no puede funcionar y lo dice con todas las letras en
// vez de fallar con un error de SOAP que no se entiende.
//
// ── Homologación vs producción ───────────────────────────────────────────
//
// Son dos mundos separados: certificados distintos, URLs distintas, y las
// facturas de homologación no existen para nadie. El ambiente se elige por
// ARCA_AMBIENTE y por defecto es HOMOLOGACIÓN: si alguien despliega esto sin
// configurar nada, lo peor que puede pasar es que emita facturas de mentira.
// El default contrario —producción— emitiría facturas reales por accidente.

import forge from "node-forge";
import { XMLParser } from "fast-xml-parser";
import fs from "fs";

const URLS = {
  homologacion: "https://wsaahomo.afip.gov.ar/ws/services/LoginCms",
  produccion: "https://wsaa.afip.gov.ar/ws/services/LoginCms",
};

const SERVICIO = "wsfe"; // facturación electrónica
const TIMEOUT_MS = 30000;

// El ticket dura 12 horas. Se renueva antes para no quedar justo al límite en
// medio de una emisión.
const MARGEN_MS = 10 * 60 * 1000;

export class ArcaError extends Error {
  constructor(mensaje, { status = 502, detalle = null } = {}) {
    super(mensaje);
    this.name = "ArcaError";
    this.status = status;
    this.detalle = detalle;
  }
}

export function ambiente() {
  return process.env.ARCA_AMBIENTE === "produccion" ? "produccion" : "homologacion";
}

export function esProduccion() {
  return ambiente() === "produccion";
}

/**
 * Qué falta para poder emitir. Se usa para que la pantalla diga exactamente
 * qué trámite queda pendiente en vez de mostrar un botón que va a fallar.
 */
export function estadoConfiguracion() {
  const faltantes = [];

  const cuit = String(process.env.ARCA_CUIT || "").replace(/\D/g, "");
  if (!/^\d{11}$/.test(cuit)) {
    faltantes.push("Falta ARCA_CUIT: el CUIT de la empresa que emite, 11 dígitos.");
  }
  if (!Number(process.env.ARCA_PUNTO_VENTA) > 0) {
    faltantes.push(
      "Falta ARCA_PUNTO_VENTA: el punto de venta habilitado para web service. " +
        "Es distinto del que se usa en el portal — hay que darlo de alta en ARCA como 'Web Services'."
    );
  }

  const cert = process.env.ARCA_CERT_PATH;
  const key = process.env.ARCA_KEY_PATH;
  if (!cert || !existe(cert)) {
    faltantes.push(
      "Falta el certificado digital (ARCA_CERT_PATH). Se saca en ARCA: generar un CSR, " +
        "subirlo a 'Administración de Certificados Digitales' y asociar el servicio WSFE al CUIT."
    );
  }
  if (!key || !existe(key)) {
    faltantes.push("Falta la clave privada del certificado (ARCA_KEY_PATH).");
  }

  return {
    ambiente: ambiente(),
    es_produccion: esProduccion(),
    cuit: /^\d{11}$/.test(cuit) ? cuit : null,
    punto_venta: Number(process.env.ARCA_PUNTO_VENTA) || null,
    configurado: faltantes.length === 0,
    faltantes,
    // Se dice explícitamente: una factura de homologación no vale para nadie.
    advertencia: esProduccion()
      ? null
      : "Ambiente de HOMOLOGACIÓN: las facturas que se emitan son de prueba y no tienen " +
        "validez fiscal. Para emitir de verdad hay que poner ARCA_AMBIENTE=produccion " +
        "y usar el certificado de producción, que es otro.",
  };
}

function existe(ruta) {
  try { return fs.existsSync(ruta); } catch { return false; }
}

// ── El ticket, cacheado ──────────────────────────────────────────────────
// Cachear no es una optimización: si se pide un ticket nuevo mientras el
// anterior sigue vigente, ARCA lo rechaza por duplicado.
let cache = null; // { token, sign, expira, ambiente, cuit }

export function limpiarCache() {
  cache = null;
}

export async function obtenerTicket() {
  const estado = estadoConfiguracion();
  if (!estado.configurado) {
    throw new ArcaError(
      "La conexión con ARCA no está configurada. " + estado.faltantes.join(" "),
      { status: 503, detalle: estado.faltantes }
    );
  }

  const ahora = Date.now();
  if (
    cache &&
    cache.expira - MARGEN_MS > ahora &&
    cache.ambiente === ambiente() &&
    cache.cuit === estado.cuit
  ) {
    return cache;
  }

  const cms = firmarTraRequest();
  const respuesta = await llamarWsaa(cms);
  const ticket = parsearTicket(respuesta);

  cache = { ...ticket, ambiente: ambiente(), cuit: estado.cuit };
  return cache;
}

// El XML que se firma. La ventana de validez es corta a propósito: un ticket
// request con validez larga que se filtre sirve más tiempo para pedir tickets.
function armarTra() {
  const ahora = new Date();
  const desde = new Date(ahora.getTime() - 10 * 60 * 1000); // 10 min de tolerancia de reloj
  const hasta = new Date(ahora.getTime() + 10 * 60 * 1000);

  // El uniqueId tiene que ser distinto en cada pedido. Segundos del epoch
  // alcanza y es lo que usa todo el mundo.
  const unico = Math.floor(ahora.getTime() / 1000);

  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    "<loginTicketRequest version=\"1.0\">" +
    "<header>" +
    `<uniqueId>${unico}</uniqueId>` +
    `<generationTime>${iso(desde)}</generationTime>` +
    `<expirationTime>${iso(hasta)}</expirationTime>` +
    "</header>" +
    `<service>${SERVICIO}</service>` +
    "</loginTicketRequest>"
  );
}

// ARCA quiere la fecha con offset, no en Z.
function iso(d) {
  const p = (n) => String(n).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const signo = off >= 0 ? "+" : "-";
  const oh = p(Math.floor(Math.abs(off) / 60));
  const om = p(Math.abs(off) % 60);
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` +
    `T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${signo}${oh}:${om}`
  );
}

// Firma el TRA en CMS/PKCS#7 y lo devuelve en base64, que es lo que espera el
// WSAA. Se exporta para poder probar la firma sin llamar a ARCA.
export function firmarTraRequest(tra = armarTra()) {
  let certPem, keyPem;
  try {
    certPem = fs.readFileSync(process.env.ARCA_CERT_PATH, "utf8");
    keyPem = fs.readFileSync(process.env.ARCA_KEY_PATH, "utf8");
  } catch (e) {
    throw new ArcaError(
      `No se pudo leer el certificado o la clave privada: ${e.message}`,
      { status: 503 }
    );
  }

  let certificado, clave;
  try {
    certificado = forge.pki.certificateFromPem(certPem);
    clave = forge.pki.privateKeyFromPem(keyPem);
  } catch (e) {
    throw new ArcaError(
      "El certificado o la clave privada no tienen un formato válido (se espera PEM). " +
        `Detalle: ${e.message}`,
      { status: 503 }
    );
  }

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(tra, "utf8");
  p7.addCertificate(certificado);
  p7.addSigner({
    key: clave,
    certificate: certificado,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() },
    ],
  });
  p7.sign();

  const der = forge.asn1.toDer(p7.toAsn1()).getBytes();
  return forge.util.encode64(der);
}

async function llamarWsaa(cms) {
  const sobre =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" ' +
    'xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov">' +
    "<soapenv:Header/><soapenv:Body>" +
    `<wsaa:loginCms><wsaa:in0>${cms}</wsaa:in0></wsaa:loginCms>` +
    "</soapenv:Body></soapenv:Envelope>";

  let r;
  try {
    r = await fetch(URLS[ambiente()], {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: "" },
      body: sobre,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new ArcaError(
      e.name === "TimeoutError"
        ? "ARCA no respondió a tiempo al pedido de acceso."
        : `No se pudo conectar con ARCA: ${e.message}`
    );
  }

  const texto = await r.text();

  if (!r.ok) {
    // El error de ARCA viene adentro de un SOAP Fault y el mensaje útil está
    // en faultstring. Devolver "500 Internal Server Error" no ayuda a nadie.
    const falla = extraerFault(texto);
    throw new ArcaError(
      falla
        ? `ARCA rechazó el pedido de acceso: ${falla}`
        : `ARCA respondió ${r.status} al pedido de acceso.`,
      { detalle: texto.slice(0, 800) }
    );
  }

  return texto;
}

function extraerFault(xml) {
  const m = String(xml).match(/<faultstring>([\s\S]*?)<\/faultstring>/i);
  if (!m) return null;
  let s = m[1].trim();
  // El WSAA suele contestar cosas como "El CEE ya posee un TA valido para el
  // acceso al WSN solicitado": vale la pena traducirlo.
  if (/ya posee un TA valido/i.test(s)) {
    s += " — hay un ticket todavía vigente. Esperá unos minutos y volvé a intentar.";
  }
  return s;
}

function parsearTicket(xml) {
  const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true });

  let sobre;
  try {
    sobre = parser.parse(xml);
  } catch {
    throw new ArcaError("La respuesta de ARCA no es un XML válido.");
  }

  const cms = sobre?.Envelope?.Body?.loginCmsResponse?.loginCmsReturn;
  if (!cms) {
    throw new ArcaError("ARCA contestó pero sin el ticket de acceso.", {
      detalle: String(xml).slice(0, 800),
    });
  }

  // El ticket viene como XML escapado adentro del XML. Sí, dos veces.
  const ticket = parser.parse(cms);
  const cred = ticket?.loginTicketResponse?.credentials;
  const cab = ticket?.loginTicketResponse?.header;

  if (!cred?.token || !cred?.sign) {
    throw new ArcaError("El ticket de acceso de ARCA vino incompleto.");
  }

  return {
    token: String(cred.token),
    sign: String(cred.sign),
    expira: cab?.expirationTime ? new Date(cab.expirationTime).getTime() : Date.now() + 11 * 3600 * 1000,
    expira_texto: cab?.expirationTime || null,
  };
}

// Se exportan para las pruebas: se puede verificar que el XML se arma bien sin
// tener el certificado ni llamar a ARCA.
export const _interno = { armarTra, iso, parsearTicket, extraerFault, URLS };
