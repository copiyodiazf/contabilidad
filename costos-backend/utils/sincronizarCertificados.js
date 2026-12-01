// Traer los certificados de una obra desde la API de certificaciones.
//
// Reemplaza, para lo nuevo, la lectura por MySQL directo de
// utils/importarCertificaciones.js. Esa se deja donde está: anda, y romperla
// para unificar no le arregla nada a nadie hoy.
//
// ── Qué NO pisa ──────────────────────────────────────────────────────────
//
// El estado ('presentado'/'cobrado') y la fecha de cobro son de ESTE sistema:
// los carga la contadora cuando la plata entra. Sincronizar no puede pisarlos
// o cada aviso borraría el trabajo del día.
//
// ── Certificados anulados ────────────────────────────────────────────────
//
// Un certificado que se anula allá deja acá una factura pendiente de algo que
// ya no existe. Se lo marca en las observaciones y se avisa: la factura NO se
// anula sola, porque si ya se emitió con CAE, anularla es un trámite en ARCA
// con nota de crédito, no un update. Lo que corresponde es que el sistema
// avise fuerte y que una persona decida.

import Certificado from "../models/Certificado.js";
import Factura from "../models/Factura.js";
import MapeoObra from "../models/MapeoObra.js";
import NovedadCertificado from "../models/NovedadCertificado.js";
import Obra from "../models/Obra.js";
import { certificadosDeObra } from "./apiCertificaciones.js";
import { Op } from "sequelize";

const ORIGEN = "certificaciones";

// Deja la novedad que después la pantalla muestra: "llegó el certificado 2 de
// Jardín 12, ¿lo facturás?".
//
// Si ya hay una sin ver del mismo certificado y el mismo evento, se actualiza
// en vez de acumular: un aviso repetido no tiene que llenar la pantalla de
// carteles iguales.
async function dejarNovedad({ obra, certificadoId, numero, evento, mensaje, atencion = false }) {
  const yaHay = certificadoId
    ? await NovedadCertificado.findOne({
        where: { certificado_id: certificadoId, evento, visto_at: null },
      })
    : null;

  const datos = {
    obra_id: obra.id,
    obra_nombre: obra.nombre,
    certificado_id: certificadoId || null,
    certificado_numero: numero ? String(numero) : null,
    evento,
    mensaje: String(mensaje).slice(0, 500),
    requiere_atencion: atencion,
  };

  if (yaHay) return yaHay.update(datos);
  return NovedadCertificado.create(datos);
}
const MARCA_ANULADO = "[ANULADO EN CERTIFICACIONES]";

/**
 * Sincroniza los certificados de UNA obra del sistema de certificaciones.
 *
 * @param {number} origenObraId  el id de la obra ALLÁ
 * @returns {Object} qué hizo, y qué necesita que mire una persona
 */
export async function sincronizarObra(origenObraId) {
  const mapeo = await MapeoObra.findOne({
    where: { origen: ORIGEN, origen_obra_id: Number(origenObraId), activo: true },
  });

  if (!mapeo) {
    // No es un error: es una obra de allá que todavía no se mapeó acá. Se
    // informa y no se inventa una obra nueva.
    return {
      ok: false,
      motivo: "sin_mapeo",
      mensaje:
        `La obra ${origenObraId} del sistema de certificaciones no está mapeada contra ninguna ` +
        `obra de acá. Sus certificados no se importaron.`,
      importados: 0, actualizados: 0, anulados: 0, avisos: [],
    };
  }

  const obra = await Obra.findByPk(mapeo.obra_id);
  if (!obra) {
    return {
      ok: false, motivo: "obra_inexistente",
      mensaje: `El mapeo apunta a una obra (${mapeo.obra_id}) que ya no existe.`,
      importados: 0, actualizados: 0, anulados: 0, avisos: [],
    };
  }

  const datos = await certificadosDeObra(origenObraId);
  const reparticion = datos?.obra?.reparticion || null;

  let importados = 0, actualizados = 0, anulados = 0;
  const avisos = [];
  const ahora = new Date();

  for (const c of datos?.certificados || []) {
    const existente = await Certificado.findOne({
      where: { origen: ORIGEN, origen_id: c.id },
      paranoid: false,
    });

    if (c.anulada) {
      if (!existente) continue; // nunca llegó acá: no hay nada que deshacer
      anulados++;
      await marcarAnulado(existente, avisos, obra);
      continue;
    }

    const campos = {
      obra_id: obra.id,
      numero: String(c.numero),
      monto: Number(c.total_neto || 0),
      subtotal: Number(c.subtotal || 0),
      deduccion_anticipo: Number(c.deduccion_anticipo || 0),
      fecha_presentacion: c.fecha_certificacion,
      periodo_desde: c.periodo_desde || null,
      periodo_hasta: c.periodo_hasta || null,
      reparticion,
      origen: ORIGEN,
      origen_id: c.id,
      importado_at: ahora,
    };

    if (existente) {
      // Si cambió el importe de un certificado que YA tiene factura emitida,
      // la factura quedó mal y hay que decirlo: el sistema no puede arreglarlo
      // solo porque una factura con CAE se corrige con nota de crédito.
      const cambioImporte =
        Math.abs(Number(existente.subtotal || 0) - campos.subtotal) > 0.01 ||
        Math.abs(Number(existente.deduccion_anticipo || 0) - campos.deduccion_anticipo) > 0.01;

      if (cambioImporte) {
        const emitida = await Factura.findOne({
          where: { certificado_id: existente.id, estado: "emitida" },
        });
        if (emitida) {
          const m =
            `El certificado N° ${campos.numero} de "${obra.nombre}" cambió de importe, pero ya ` +
            `tiene la factura ${emitida.numeroCompleto() || emitida.id} emitida. Hay que revisarla: ` +
            `probablemente haga falta una nota de crédito.`;
          avisos.push(m);
          await dejarNovedad({
            obra, certificadoId: existente.id, numero: campos.numero,
            evento: "atencion", mensaje: m, atencion: true,
          });
        }
      }

      await existente.update(campos);
      if (existente.deletedAt) await existente.restore();
      actualizados++;
    } else {
      const creado = await Certificado.create(campos);
      importados++;
      await dejarNovedad({
        obra, certificadoId: creado.id, numero: campos.numero, evento: "nuevo",
        mensaje:
          `Llegó el certificado N° ${campos.numero} de "${obra.nombre}". ` +
          `Está listo para facturar.`,
      });
    }
  }

  return {
    ok: true,
    obra: { id: obra.id, nombre: obra.nombre },
    importados, actualizados, anulados, avisos,
  };
}

async function marcarAnulado(certificado, avisos, obra) {
  const nombreObra = obra.nombre;
  const yaMarcado = String(certificado.observaciones || "").includes(MARCA_ANULADO);

  const facturas = await Factura.findAll({
    where: { certificado_id: certificado.id, estado: { [Op.ne]: "anulada" } },
  });

  if (!yaMarcado) {
    await certificado.update({
      observaciones:
        `${MARCA_ANULADO} ${new Date().toISOString().slice(0, 10)}. ` +
        String(certificado.observaciones || ""),
    });
  }

  for (const f of facturas) {
    if (f.estado === "emitida") {
      const m =
        `El certificado N° ${certificado.numero} de "${nombreObra}" se anuló en certificaciones, ` +
        `pero su factura ${f.numeroCompleto() || f.id} YA ESTÁ EMITIDA. No se anula sola: ` +
        `hay que hacer la nota de crédito en ARCA.`;
      avisos.push(m);
      await dejarNovedad({
        obra, certificadoId: certificado.id, numero: certificado.numero,
        evento: "atencion", mensaje: m, atencion: true,
      });
    } else {
      // Un borrador sin CAE no es una factura: se puede anular sin trámite.
      await f.update({
        estado: "anulada",
        motivo_anulacion: "El certificado se anuló en el sistema de certificaciones.",
      });
      const m =
        `El certificado N° ${certificado.numero} de "${nombreObra}" se anuló en certificaciones. ` +
        `Su factura todavía era un borrador sin CAE, así que se anuló también.`;
      avisos.push(m);
      await dejarNovedad({
        obra, certificadoId: certificado.id, numero: certificado.numero,
        evento: "anulado", mensaje: m,
      });
    }
  }

  if (!facturas.length && !yaMarcado) {
    const m =
      `El certificado N° ${certificado.numero} de "${nombreObra}" se anuló en certificaciones. ` +
      `No tenía factura, así que no hay nada más que hacer.`;
    avisos.push(m);
    await dejarNovedad({
      obra, certificadoId: certificado.id, numero: certificado.numero,
      evento: "anulado", mensaje: m,
    });
  }
}
