/**
 * waParser.js — Lee presupuestos de proveedores enviados por WhatsApp
 * Soporta: imagen (jpg/png), PDF, Excel (xlsx/xls), texto libre
 * Usa Claude API para extraer precios por ítem
 */

import Anthropic from "@anthropic-ai/sdk";
import axios from "axios";
import * as XLSX from "xlsx";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

/**
 * Descarga un archivo desde una URL y retorna el buffer + tipo real
 */
async function descargarMedia(url) {
  try {
    const res = await axios.get(url, {
      responseType: "arraybuffer",
      timeout: 30000,
      headers: { "User-Agent": "MDF-CostosSystem/1.0" },
    });
    return {
      buffer: Buffer.from(res.data),
      contentType: res.headers["content-type"] || "",
    };
  } catch (err) {
    console.error("⛔ Error descargando media:", err.message);
    return null;
  }
}

/**
 * Construye el prompt para Claude con la lista de ítems a cotizar
 */
function buildPrompt(items) {
  const listaItems = items
    .map((i) => `  - ID:${i.id} | ${i.descripcion} | ${i.cantidad} ${i.unidad}`)
    .join("\n");

  return `Sos un asistente que extrae precios de presupuestos de materiales de construcción.

Los ítems que necesitamos cotizar son:
${listaItems}

Analizá el presupuesto adjunto y extraé el precio unitario de cada ítem.
Respondé ÚNICAMENTE con un JSON válido, sin texto adicional, con este formato exacto:
{
  "precios": [
    {
      "nota_pedido_item_id": <número ID del ítem>,
      "precio_unitario": <número decimal, sin símbolo de moneda>,
      "confianza": "alta" | "media" | "baja",
      "nota": "<descripción breve de cómo lo encontraste, opcional>"
    }
  ],
  "moneda": "ARS" | "USD" | "desconocido",
  "proveedor_nombre": "<nombre del proveedor si aparece en el documento>",
  "observaciones": "<cualquier condición relevante: validez, descuentos, etc.>"
}

Reglas:
- Solo incluí ítems donde encontraste precio claramente
- Si el precio está en USD, indicalo en "moneda"
- "confianza": alta=precio exacto encontrado, media=precio estimado/aproximado, baja=precio inferido
- Si no encontrás precios relevantes, retorná { "precios": [], "moneda": "desconocido", "proveedor_nombre": null, "observaciones": "No se encontraron precios" }`;
}

/**
 * Parsea un Excel y lo convierte a texto estructurado para Claude
 */
function parsearExcel(buffer) {
  try {
    const workbook = XLSX.read(buffer, { type: "buffer" });
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const data = XLSX.utils.sheet_to_json(sheet, { header: 1 });

    // Convertir a texto tabular
    const texto = data
      .filter((row) => row.some((cell) => cell !== null && cell !== ""))
      .map((row) => row.join(" | "))
      .join("\n");

    return texto || "Planilla vacía";
  } catch (err) {
    console.error("⛔ Error parseando Excel:", err.message);
    return null;
  }
}

/**
 * Función principal — parsea el presupuesto del proveedor
 * @param {string|null} mediaUrl - URL del archivo adjunto (puede ser null si es solo texto)
 * @param {string} mediaType - MIME type del archivo ("image/jpeg", "application/pdf", etc.)
 * @param {string|null} textoMensaje - Texto del mensaje de WhatsApp
 * @param {Array} items - Ítems de la nota de pedido [{id, descripcion, cantidad, unidad}]
 * @returns {Object} { ok, precios, moneda, proveedor_nombre, observaciones, razon? }
 */
export async function parsearPresupuesto(mediaUrl, mediaType, textoMensaje, items) {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn("⚠️  ANTHROPIC_API_KEY no configurada — parseo automático deshabilitado");
    return { ok: false, razon: "ANTHROPIC_API_KEY no configurada" };
  }

  if (!items || items.length === 0) {
    return { ok: false, razon: "No hay ítems para cotizar" };
  }

  try {
    const prompt = buildPrompt(items);
    const messageContent = [];

    if (mediaUrl && mediaType) {
      const normalizedType = mediaType.split(";")[0].trim().toLowerCase();

      if (normalizedType.startsWith("image/")) {
        // Imagen (jpg, png, webp, gif)
        const media = await descargarMedia(mediaUrl);
        if (!media) return { ok: false, razon: "No se pudo descargar la imagen" };

        const validTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];
        const imgType = validTypes.includes(normalizedType) ? normalizedType : "image/jpeg";
        messageContent.push({
          type: "image",
          source: { type: "base64", media_type: imgType, data: media.buffer.toString("base64") },
        });

      } else if (normalizedType === "application/pdf") {
        // PDF — Claude lo lee directamente
        const media = await descargarMedia(mediaUrl);
        if (!media) return { ok: false, razon: "No se pudo descargar el PDF" };

        messageContent.push({
          type: "document",
          source: { type: "base64", media_type: "application/pdf", data: media.buffer.toString("base64") },
        });

      } else if (
        normalizedType.includes("spreadsheet") ||
        normalizedType.includes("excel") ||
        normalizedType.includes("xlsx") ||
        normalizedType.includes("xls")
      ) {
        // Excel — parsear con xlsx, enviar como texto
        const media = await descargarMedia(mediaUrl);
        if (!media) return { ok: false, razon: "No se pudo descargar el Excel" };

        const textoExcel = parsearExcel(media.buffer);
        if (!textoExcel) return { ok: false, razon: "No se pudo parsear el Excel" };

        messageContent.push({
          type: "text",
          text: `Contenido de la planilla Excel del proveedor:\n\n${textoExcel}`,
        });
      }
    }

    // Si hay texto en el mensaje, agregarlo también
    if (textoMensaje && textoMensaje.trim().length > 10) {
      messageContent.push({
        type: "text",
        text: `Texto del mensaje del proveedor:\n${textoMensaje}`,
      });
    }

    // Si no hay nada para procesar
    if (messageContent.length === 0) {
      return { ok: false, razon: "El mensaje no tiene contenido procesable (ni archivo ni texto con precios)" };
    }

    messageContent.push({ type: "text", text: prompt });

    // Llamar a Claude
    const response = await client.messages.create({
      model: "claude-opus-4-6",
      max_tokens: 2000,
      messages: [{ role: "user", content: messageContent }],
    });

    const respuestaTexto = response.content[0]?.text || "";

    // Extraer JSON de la respuesta
    const jsonMatch = respuestaTexto.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      console.warn("⚠️  Claude no devolvió JSON válido:", respuestaTexto.substring(0, 200));
      return { ok: false, razon: "Claude no pudo extraer precios del documento" };
    }

    const parsed = JSON.parse(jsonMatch[0]);

    if (!parsed.precios || parsed.precios.length === 0) {
      return { ok: false, razon: parsed.observaciones || "No se encontraron precios en el documento" };
    }

    console.log(`✅ waParser: extraídos ${parsed.precios.length} precios del presupuesto`);
    return {
      ok: true,
      precios: parsed.precios,
      moneda: parsed.moneda || "ARS",
      proveedor_nombre: parsed.proveedor_nombre || null,
      observaciones: parsed.observaciones || null,
    };

  } catch (err) {
    console.error("⛔ Error en parsearPresupuesto:", err.message);
    return { ok: false, razon: err.message };
  }
}

/**
 * Parsea MÚLTIPLES archivos juntos en UNA sola llamada a Claude.
 * Útil cuando el proveedor manda varias imágenes/PDFs (ej: 3 fotos donde
 * el total está en la última). Claude ve todos los archivos a la vez y
 * los interpreta como un único presupuesto.
 *
 * @param {Array<{url:string, type:string}>} mediaList - Lista de archivos
 * @param {string|null} textoMensaje - Texto acumulado de los mensajes
 * @param {Array} items - Ítems de la nota de pedido
 * @returns {Object} mismo formato que parsearPresupuesto
 */
export async function parsearPresupuestoMultiple(mediaList, textoMensaje, items) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return { ok: false, razon: "ANTHROPIC_API_KEY no configurada" };
  }
  if (!items || items.length === 0) {
    return { ok: false, razon: "No hay ítems para cotizar" };
  }

  try {
    const messageContent = [];

    // Encabezado para que Claude entienda que son partes de un mismo presupuesto
    if (mediaList.length > 1) {
      messageContent.push({
        type: "text",
        text: `El proveedor envió ${mediaList.length} archivos que forman UN ÚNICO presupuesto. ` +
              `Analizalos TODOS en conjunto: los ítems y precios pueden estar repartidos entre ellos, ` +
              `y el TOTAL puede aparecer solo en uno (normalmente el último). Tratá todo como una sola cotización.`,
      });
    }

    // Descargar y agregar cada archivo
    let idx = 0;
    for (const media of mediaList) {
      idx++;
      const normalizedType = (media.type || "").split(";")[0].trim().toLowerCase();
      const descargado = await descargarMedia(media.url);
      if (!descargado) continue;

      messageContent.push({ type: "text", text: `--- Archivo ${idx} de ${mediaList.length} ---` });

      if (normalizedType.startsWith("image/")) {
        const validTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];
        const imgType = validTypes.includes(normalizedType) ? normalizedType : "image/jpeg";
        messageContent.push({
          type: "image",
          source: { type: "base64", media_type: imgType, data: descargado.buffer.toString("base64") },
        });
      } else if (normalizedType === "application/pdf") {
        messageContent.push({
          type: "document",
          source: { type: "base64", media_type: "application/pdf", data: descargado.buffer.toString("base64") },
        });
      } else if (normalizedType.includes("spreadsheet") || normalizedType.includes("excel") || normalizedType.includes("xls")) {
        const textoExcel = parsearExcel(descargado.buffer);
        if (textoExcel) {
          messageContent.push({ type: "text", text: `Contenido de la planilla Excel:\n\n${textoExcel}` });
        }
      }
    }

    if (textoMensaje && textoMensaje.trim().length > 0) {
      messageContent.push({ type: "text", text: `Texto que escribió el proveedor:\n${textoMensaje}` });
    }

    if (messageContent.filter((c) => c.type === "image" || c.type === "document").length === 0 &&
        !messageContent.some((c) => c.type === "text" && c.text.includes("planilla Excel"))) {
      return { ok: false, razon: "No se pudo descargar ningún archivo procesable" };
    }

    messageContent.push({ type: "text", text: buildPrompt(items) });

    const response = await client.messages.create({
      model: "claude-opus-4-6",
      max_tokens: 2500,
      messages: [{ role: "user", content: messageContent }],
    });

    const respuestaTexto = response.content[0]?.text || "";
    const jsonMatch = respuestaTexto.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return { ok: false, razon: "Claude no pudo extraer precios de los archivos" };
    }

    const parsed = JSON.parse(jsonMatch[0]);
    if (!parsed.precios || parsed.precios.length === 0) {
      return { ok: false, razon: parsed.observaciones || "No se encontraron precios" };
    }

    console.log(`✅ waParser múltiple: ${parsed.precios.length} precios extraídos de ${mediaList.length} archivos`);
    return {
      ok: true,
      precios: parsed.precios,
      moneda: parsed.moneda || "ARS",
      proveedor_nombre: parsed.proveedor_nombre || null,
      observaciones: parsed.observaciones || null,
    };
  } catch (err) {
    console.error("⛔ Error en parsearPresupuestoMultiple:", err.message);
    return { ok: false, razon: err.message };
  }
}
