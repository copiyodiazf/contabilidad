// WSFEv1: emitir la factura electrónica en ARCA y traer el CAE.
//
// ── Lo que hay que entender antes de tocar esto ──────────────────────────
//
// El NÚMERO de la factura NO lo elige este sistema: lo dicta ARCA. Cada punto
// de venta y tipo de comprobante lleva su propia numeración correlativa, y hay
// que pedirle a ARCA cuál fue el último autorizado y emitir el siguiente.
//
// Si el sistema eligiera el número por su cuenta:
//   · saltearse uno deja un hueco que después hay que justificar
//   · repetir uno hace que ARCA rechace el comprobante
//   · y si alguien emitió una factura desde el portal web mientras tanto, la
//     numeración de acá quedó vieja sin que nadie se entere
//
// Por eso el número se consulta SIEMPRE, justo antes de emitir. Nunca se
// guarda "el último que usé".
//
// ── La factura B de obra pública ─────────────────────────────────────────
//
// Municipalidad y Arquitectura son organismos: no discriminan IVA. La factura
// es B, con el IVA incluido en el precio. Concepto 2 = servicios, que es lo
// que corresponde a un certificado de obra, y por eso hay que informar el
// período del servicio.
//
// ── Lo que este módulo NO hace ───────────────────────────────────────────
//
// No inventa importes ni conceptos: los recibe ya calculados de
// utils/facturacion.js, que es donde vive la regla de cada repartición.
//
// Y no reintenta solo. Si ARCA contesta algo raro, el peor final posible es
// emitir dos veces la misma factura: eso se arregla con una nota de crédito y
// una explicación al contador. Ante la duda, se corta y se avisa.

import { XMLParser } from "fast-xml-parser";
import { obtenerTicket, ambiente, ArcaError, estadoConfiguracion } from "./arcaWsaa.js";

const URLS = {
  homologacion: "https://wswhomo.afip.gov.ar/wsfev1/service.asmx",
  produccion: "https://servicios1.afip.gov.ar/wsfev1/service.asmx",
};

const TIMEOUT_MS = 45000;
const NS = "http://ar.gov.afip.dif.FEV1/";

// Los tipos de comprobante según ARCA. Solo los que este sistema usa.
export const TIPOS_COMPROBANTE = {
  A: 1,   // Factura A
  B: 6,   // Factura B  ← la de obra pública
  C: 11,  // Factura C
};

// Tipos de documento del receptor.
const DOC_CUIT = 80;

// Concepto 2 = servicios. Un certificado de obra es un servicio prestado en un
// período, no un producto entregado: por eso además hay que informar desde,
// hasta y el vencimiento del pago.
const CONCEPTO_SERVICIOS = 2;

const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true });

function url() {
  return URLS[ambiente()];
}

// ARCA quiere las fechas como YYYYMMDD, sin guiones.
function aFechaArca(f) {
  return String(f).slice(0, 10).replace(/-/g, "");
}

async function llamar(accion, cuerpoXml) {
  const sobre =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
    'xmlns:xsd="http://www.w3.org/2001/XMLSchema" ' +
    'xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">' +
    "<soap:Body>" + cuerpoXml + "</soap:Body></soap:Envelope>";

  let r;
  try {
    r = await fetch(url(), {
      method: "POST",
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        SOAPAction: NS + accion,
      },
      body: sobre,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new ArcaError(
      e.name === "TimeoutError"
        ? `ARCA no respondió a tiempo (${accion}). IMPORTANTE: no se sabe si el ` +
          `comprobante se emitió o no. Antes de reintentar, consultá el último ` +
          `autorizado — reintentar a ciegas puede emitir la factura dos veces.`
        : `No se pudo conectar con ARCA: ${e.message}`
    );
  }

  const texto = await r.text();
  if (!r.ok) {
    const falla = texto.match(/<faultstring>([\s\S]*?)<\/faultstring>/i);
    throw new ArcaError(
      falla ? `ARCA: ${falla[1].trim()}` : `ARCA respondió ${r.status} a ${accion}.`,
      { detalle: texto.slice(0, 800) }
    );
  }
  return parser.parse(texto)?.Envelope?.Body || {};
}

// Autenticación que va en cada llamada.
function authXml(ticket, cuit) {
  return (
    "<ar:Auth>" +
    `<ar:Token>${ticket.token}</ar:Token>` +
    `<ar:Sign>${ticket.sign}</ar:Sign>` +
    `<ar:Cuit>${cuit}</ar:Cuit>` +
    "</ar:Auth>"
  );
}

const RAIZ = `xmlns:ar="${NS}"`;

/** ¿Anda ARCA? No emite nada: sirve para probar la configuración. */
export async function probarConexion() {
  const estado = estadoConfiguracion();
  if (!estado.configurado) {
    return { ok: false, ...estado, mensaje: estado.faltantes.join(" ") };
  }
  try {
    const ticket = await obtenerTicket();
    const body = await llamar(
      "FEDummy",
      `<ar:FEDummy ${RAIZ} />`
    );
    const d = body?.FEDummyResponse?.FEDummyResult || {};
    // Se pide además el último autorizado: es la prueba de que el punto de
    // venta está bien habilitado, que es lo que más falla.
    let ultimo = null;
    try {
      ultimo = await ultimoAutorizado({ tipo: "B" });
    } catch (e) {
      return {
        ok: false, ...estado,
        mensaje:
          `El acceso a ARCA anda, pero el punto de venta ${estado.punto_venta} falló: ${e.message}. ` +
          `Suele ser que el punto de venta no está dado de alta como "Web Services".`,
      };
    }
    return {
      ok: true, ...estado,
      servidor: { app: d.AppServer, base: d.DbServer, auth: d.AuthServer },
      ticket_expira: ticket.expira_texto,
      ultimo_autorizado: ultimo,
    };
  } catch (e) {
    return { ok: false, ...estado, mensaje: e.message };
  }
}

/** El último número autorizado para un punto de venta y tipo de comprobante. */
export async function ultimoAutorizado({ tipo = "B", puntoVenta = null } = {}) {
  const estado = estadoConfiguracion();
  const ticket = await obtenerTicket();
  const pv = Number(puntoVenta || estado.punto_venta);
  const cbte = TIPOS_COMPROBANTE[tipo];
  if (!cbte) throw new ArcaError(`Tipo de comprobante desconocido: ${tipo}`, { status: 400 });

  const body = await llamar(
    "FECompUltimoAutorizado",
    `<ar:FECompUltimoAutorizado ${RAIZ}>` +
      authXml(ticket, estado.cuit) +
      `<ar:PtoVta>${pv}</ar:PtoVta><ar:CbteTipo>${cbte}</ar:CbteTipo>` +
      "</ar:FECompUltimoAutorizado>"
  );

  const r = body?.FECompUltimoAutorizadoResponse?.FECompUltimoAutorizadoResult || {};
  const errores = erroresDe(r);
  if (errores.length) {
    throw new ArcaError(`ARCA: ${errores.join(" · ")}`, { detalle: errores });
  }

  return {
    punto_venta: pv,
    tipo,
    ultimo: Number(r.CbteNro || 0),
    proximo: Number(r.CbteNro || 0) + 1,
  };
}

/**
 * Emite la factura y devuelve el CAE.
 *
 * @param {Object} f
 * @param {string} f.tipo            "A" | "B" | "C"
 * @param {string} f.cuitReceptor    11 dígitos
 * @param {number} f.importe         total del comprobante
 * @param {string} f.fecha           YYYY-MM-DD
 * @param {string} [f.periodoDesde]  del servicio (concepto 2)
 * @param {string} [f.periodoHasta]
 */
export async function emitir(f) {
  const estado = estadoConfiguracion();
  if (!estado.configurado) {
    throw new ArcaError(
      "No se puede emitir: " + estado.faltantes.join(" "),
      { status: 503, detalle: estado.faltantes }
    );
  }

  const ticket = await obtenerTicket();
  const pv = Number(f.puntoVenta || estado.punto_venta);
  const cbte = TIPOS_COMPROBANTE[f.tipo || "B"];
  if (!cbte) throw new ArcaError(`Tipo de comprobante desconocido: ${f.tipo}`, { status: 400 });

  const importe = Math.round((Number(f.importe) + Number.EPSILON) * 100) / 100;
  if (!(importe > 0)) {
    throw new ArcaError("El importe de la factura tiene que ser mayor a cero.", { status: 400 });
  }
  if (!/^\d{11}$/.test(String(f.cuitReceptor || ""))) {
    throw new ArcaError("El CUIT del receptor tiene que tener 11 dígitos.", { status: 400 });
  }

  // El número se consulta AHORA, no se guarda. Si alguien emitió desde el
  // portal web mientras tanto, un número guardado ya estaría mal.
  const { proximo } = await ultimoAutorizado({ tipo: f.tipo || "B", puntoVenta: pv });

  const fecha = aFechaArca(f.fecha);

  // Concepto 2 (servicios) obliga a informar el período y el vencimiento del
  // pago. Un certificado de obra es un servicio prestado en un período.
  const desde = aFechaArca(f.periodoDesde || f.fecha);
  const hasta = aFechaArca(f.periodoHasta || f.fecha);

  // Factura B a un organismo: el IVA va incluido en el precio, no discriminado.
  // ImpNeto = ImpTotal, ImpIVA = 0, sin array de alícuotas.
  const detalle =
    "<ar:FECAEDetRequest>" +
    `<ar:Concepto>${CONCEPTO_SERVICIOS}</ar:Concepto>` +
    `<ar:DocTipo>${DOC_CUIT}</ar:DocTipo>` +
    `<ar:DocNro>${f.cuitReceptor}</ar:DocNro>` +
    `<ar:CbteDesde>${proximo}</ar:CbteDesde>` +
    `<ar:CbteHasta>${proximo}</ar:CbteHasta>` +
    `<ar:CbteFch>${fecha}</ar:CbteFch>` +
    `<ar:ImpTotal>${importe.toFixed(2)}</ar:ImpTotal>` +
    "<ar:ImpTotConc>0.00</ar:ImpTotConc>" +
    `<ar:ImpNeto>${importe.toFixed(2)}</ar:ImpNeto>` +
    "<ar:ImpOpEx>0.00</ar:ImpOpEx>" +
    "<ar:ImpIVA>0.00</ar:ImpIVA>" +
    "<ar:ImpTrib>0.00</ar:ImpTrib>" +
    `<ar:FchServDesde>${desde}</ar:FchServDesde>` +
    `<ar:FchServHasta>${hasta}</ar:FchServHasta>` +
    `<ar:FchVtoPago>${aFechaArca(f.vencimientoPago || f.fecha)}</ar:FchVtoPago>` +
    "<ar:MonId>PES</ar:MonId>" +
    "<ar:MonCotiz>1</ar:MonCotiz>" +
    "</ar:FECAEDetRequest>";

  const body = await llamar(
    "FECAESolicitar",
    `<ar:FECAESolicitar ${RAIZ}>` +
      authXml(ticket, estado.cuit) +
      "<ar:FeCAEReq><ar:FeCabReq>" +
      "<ar:CantReg>1</ar:CantReg>" +
      `<ar:PtoVta>${pv}</ar:PtoVta>` +
      `<ar:CbteTipo>${cbte}</ar:CbteTipo>` +
      "</ar:FeCabReq>" +
      `<ar:FeDetReq>${detalle}</ar:FeDetReq>` +
      "</ar:FeCAEReq></ar:FECAESolicitar>"
  );

  return interpretarRespuesta(body, { puntoVenta: pv, numero: proximo, tipo: f.tipo || "B", importe });
}

// Separada de emitir() para poder probarla con respuestas reales guardadas,
// sin llamar a ARCA.
export function interpretarRespuesta(body, contexto) {
  const r = body?.FECAESolicitarResponse?.FECAESolicitarResult || {};

  // Errores de la llamada entera (auth, estructura).
  const errores = erroresDe(r);
  if (errores.length) {
    throw new ArcaError(`ARCA rechazó la factura: ${errores.join(" · ")}`, { detalle: errores });
  }

  const det = r?.FeDetResp?.FECAEDetResponse || {};
  const resultado = r?.FeCabResp?.Resultado || det.Resultado;

  // Las observaciones NO son errores: ARCA puede aprobar con observaciones y
  // el CAE vale igual. Se guardan y se muestran, pero no cortan.
  const observaciones = [];
  const obs = det?.Observaciones?.Obs;
  for (const o of [].concat(obs || [])) {
    if (o?.Msg) observaciones.push(`${o.Code}: ${o.Msg}`);
  }

  if (resultado === "R") {
    throw new ArcaError(
      "ARCA rechazó la factura." + (observaciones.length ? " " + observaciones.join(" · ") : ""),
      { detalle: observaciones }
    );
  }
  if (!det.CAE) {
    throw new ArcaError(
      "ARCA contestó sin CAE. La factura NO está emitida. " +
        "Antes de reintentar, consultá el último autorizado.",
      { detalle: observaciones }
    );
  }

  return {
    cae: String(det.CAE),
    cae_vencimiento: formatearFecha(det.CAEFchVto),
    numero: contexto.numero,
    punto_venta: contexto.puntoVenta,
    tipo: contexto.tipo,
    importe: contexto.importe,
    numero_completo:
      `${String(contexto.puntoVenta).padStart(4, "0")}-${String(contexto.numero).padStart(8, "0")}`,
    resultado, // "A" aprobado, "P" parcial
    observaciones,
    ambiente: ambiente(),
    // Que quede escrito en la respuesta y no solo en la pantalla: una factura
    // de homologación no vale para nadie.
    valida_fiscalmente: ambiente() === "produccion",
  };
}

function erroresDe(r) {
  const salida = [];
  const errs = r?.Errors?.Err;
  for (const e of [].concat(errs || [])) {
    if (e?.Msg) salida.push(`${e.Code}: ${e.Msg}`);
  }
  return salida;
}

// ARCA devuelve YYYYMMDD; el resto del sistema usa YYYY-MM-DD.
function formatearFecha(f) {
  const s = String(f || "");
  if (!/^\d{8}$/.test(s)) return null;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

export const _interno = { aFechaArca, formatearFecha, erroresDe, URLS };
