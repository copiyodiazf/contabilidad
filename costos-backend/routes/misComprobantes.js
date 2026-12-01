// Cruce contra "Mis Comprobantes" de ARCA.
//
// Se sube el CSV/Excel que se baja del portal y el sistema dice qué facturas
// existen en ARCA y no están cargadas. Es el hallazgo que justifica el módulo:
// esa plata hoy no está en el costo de ninguna obra, y su IVA crédito fiscal
// se pierde si no se computa a tiempo.
//
// No hay API pública para bajar Mis Comprobantes: es un servicio del portal y
// se exporta a mano. Está bien así — es una vez por mes, y es el mismo camino
// que ya funciona con el extracto bancario.

import express from "express";
import multer from "multer";
import { conContexto } from "../utils/contextoPedido.js";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import ComprobanteArca, { ESTADOS_CRUCE, NOMBRE_ESTADO_CRUCE } from "../models/ComprobanteArca.js";
import ImportacionArca from "../models/ImportacionArca.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import FacturaGasto from "../models/FacturaGasto.js";
import FacturaOtraEmpresa from "../models/FacturaOtraEmpresa.js";
import Proveedor from "../models/Proveedor.js";
import { resumenDeGuardadas } from "../utils/facturasGasto.js";
import Obra from "../models/Obra.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, enLista } from "../utils/validacion.js";
import { leerMisComprobantes } from "../utils/misComprobantes.js";
import { cruzarLote, resumenDeHallazgos } from "../utils/cruceComprobantes.js";
import { cuitValido, normalizarCuit } from "../models/ReceptorFactura.js";
import { letraDeTipoArca, discriminaIva, ALICUOTAS_IVA } from "../utils/iva.js";
import { verificarPeriodo, PeriodoCerradoError } from "../utils/periodos.js";

const router = express.Router();
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);

const subida = multer({ defParamCharset: "utf8",
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});
// conContexto: que lo que se guarde después de leer el archivo sepa quién lo pidió (registro de cambios).
conContexto(subida);

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

/**
 * El IVA de un comprobante de ARCA, listo para escribirlo en el gasto.
 *
 * Al cargar, el IVA del gasto se ESTIMA con la alícuota que se eligió. Al
 * cruzarlo contra ARCA, se reemplaza por el de la factura: es el dato fiscal
 * real, y resuelve solo las facturas al 10,5% que se cargaron como 21.
 *
 * Devuelve null si no se puede leer la letra del comprobante: en ese caso no
 * se toca el IVA del gasto, porque escribir un dato dudoso encima de uno
 * estimado no mejora nada.
 */
function ivaDesdeArca(comp) {
  const letra = letraDeTipoArca(comp.tipo_comprobante);
  if (!letra) return null;

  if (!discriminaIva(letra)) {
    return {
      tipo_comprobante: letra, alicuota_iva: null,
      neto_gravado: r2(comp.neto_gravado ?? comp.importe_total), iva: 0, iva_origen: "arca",
    };
  }

  if (comp.iva === null || comp.iva === undefined) return null;
  const iva = r2(comp.iva);
  const neto = comp.neto_gravado === null || comp.neto_gravado === undefined ? null : r2(comp.neto_gravado);

  // La alícuota se deduce del cociente. Una factura con dos alícuotas no
  // coincide con ninguna: queda null, y el IVA —que es lo que importa— igual
  // es el correcto.
  let alicuota = null;
  if (neto && neto > 0) {
    const pct = (iva / neto) * 100;
    alicuota = ALICUOTAS_IVA.find((a) => Math.abs(a - pct) < 0.3) ?? null;
  }

  return { tipo_comprobante: letra, alicuota_iva: alicuota, neto_gravado: neto, iva, iva_origen: "arca" };
}

// Los gastos candidatos de un período, de las dos tablas, con el CUIT del
// proveedor cuando se pueda resolver por nombre.
async function gastosCandidatos({ desde, hasta }) {
  const margen = (f, dias) => {
    const [y, m, d] = String(f).slice(0, 10).split("-").map(Number);
    const t = Date.UTC(y, m - 1, d) + dias * 86400000;
    return new Date(t).toISOString().slice(0, 10);
  };
  // Se abre el rango 30 días para los dos lados: una factura de fin de mes se
  // carga en el mes siguiente todo el tiempo, y sin el margen quedaría como
  // "no está en el sistema" cuando sí está.
  const rango = { [Op.between]: [margen(desde, -30), margen(hasta, 30)] };

  const proveedores = await Proveedor.findAll();
  const cuitPorNombre = new Map(
    proveedores.filter((p) => p.cuit).map((p) => [String(p.nombre).trim().toUpperCase(), p.cuit])
  );
  const cuitDe = (nombre) =>
    cuitPorNombre.get(String(nombre || "").trim().toUpperCase()) || null;

  const gastos = await Gasto.findAll({
    where: { fecha: rango },
    include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"], required: false }],
  });
  const admin = await GastoAdministrativo.findAll({ where: { fecha: rango } });

  // Un gasto puede tener varias facturas, y cada una se cruza contra SU
  // comprobante de ARCA: los candidatos son las facturas. El gasto que no
  // tiene ninguna cargada entra entero, que es como estaba antes.
  const facturas = await FacturaGasto.findAll({
    where: {
      [Op.or]: [
        { gasto_id: { [Op.in]: gastos.map((g) => g.id) } },
        { gasto_admin_id: { [Op.in]: admin.map((g) => g.id) } },
      ],
    },
    order: [["orden", "ASC"], ["id", "ASC"]],
  });
  const porGasto = new Map();
  const porAdmin = new Map();
  for (const f of facturas) {
    const m = f.gasto_id ? porGasto : porAdmin;
    const k = f.gasto_id || f.gasto_admin_id;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(f);
  }

  const deUnGasto = (g, tipo_registro, suyas) => {
    const base = {
      id: g.id, tipo_registro,
      proveedor: g.proveedor, proveedor_cuit: cuitDe(g.proveedor),
      descripcion: g.descripcion,
      obra: tipo_registro === "gasto" ? (g.obra?.nombre || null) : null,
      tipo: tipo_registro === "gasto" ? g.tipo : "administrativo",
    };
    if (!suyas?.length) {
      return [{
        ...base, factura_id: null, fecha: g.fecha,
        monto_total: Number(g.monto_total ?? g.monto), nro_comprobante: g.nro_comprobante,
      }];
    }
    return suyas.map((f) => ({
      ...base, factura_id: f.id, clase: f.clase || "factura", fecha: f.fecha || g.fecha,
      monto_total: Number(f.monto_total), nro_comprobante: f.nro_comprobante,
      // Con varias facturas conviene saber de qué compra es cada una.
      descripcion: suyas.length > 1 ? `${g.descripcion} (factura ${f.orden + 1} de ${suyas.length})` : g.descripcion,
    }));
  };

  // Las facturas a nombre de la empresa por un gasto de otra: están en ARCA
  // como recibidas y tienen que cruzarse, o figurarían como "no cargadas".
  const deOtraEmpresa = (await FacturaOtraEmpresa.findAll({ where: { fecha: rango } })).map((f) => ({
    id: f.id, tipo_registro: "otra_empresa",
    proveedor: f.proveedor, proveedor_cuit: f.cuit || cuitDe(f.proveedor),
    descripcion: f.descripcion || "Por cuenta de otra empresa (solo el IVA)",
    obra: null, tipo: "otra_empresa",
    factura_id: null, clase: f.clase || "factura", fecha: f.fecha,
    monto_total: Number(f.monto_total), nro_comprobante: f.nro_comprobante,
  }));

  return [
    ...gastos.flatMap((g) => deUnGasto(g, "gasto", porGasto.get(g.id))),
    ...admin.flatMap((g) => deUnGasto(g, "gasto_admin", porAdmin.get(g.id))),
    ...deOtraEmpresa,
  ];
}

// ── POST /api/mis-comprobantes/importar ──────────────────────────────────
router.post("/importar", authMiddleware, adminUOperador, subida.single("archivo"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Falta el archivo." });
    const lado = enLista(req.body?.lado, ["emitido", "recibido"]) ? req.body.lado : "recibido";

    const r = leerMisComprobantes(req.file.buffer, { lado });
    if (!r.ok) {
      return res.status(400).json({
        error: r.razon,
        encabezados_vistos: r.encabezados_vistos || [],
      });
    }
    if (!r.comprobantes.length) {
      return res.status(400).json({
        error: "El archivo se leyó pero no tiene ninguna fila con fecha e importe.",
      });
    }

    const fechas = r.comprobantes.map((c) => c.fecha).sort();

    const resultado = await sequelize.transaction(async (t) => {
      const imp = await ImportacionArca.create({
        lado,
        periodo_desde: fechas[0],
        periodo_hasta: fechas[fechas.length - 1],
        archivo_nombre: req.file.originalname,
        filas_leidas: r.comprobantes.length,
        columnas_detectadas: JSON.stringify({
          encontradas: r.columnas, faltantes: r.faltantes, encabezados: r.encabezados,
        }),
        subido_por_id: req.user?.id || null,
      }, { transaction: t });

      let importados = 0, duplicados = 0;
      for (const c of r.comprobantes) {
        // Subir el mismo mes dos veces no puede duplicar los comprobantes.
        // Un comprobante es único por emisor, tipo, punto de venta y número.
        const yaHay = c.numero
          ? await ComprobanteArca.findOne({
              where: {
                cuit_contraparte: c.cuit_contraparte,
                tipo_comprobante: c.tipo_comprobante,
                punto_venta: c.punto_venta,
                numero: c.numero,
                lado,
              },
              transaction: t,
            })
          : null;
        if (yaHay) { duplicados++; continue; }

        await ComprobanteArca.create({ ...c, importacion_id: imp.id }, { transaction: t });
        importados++;
      }

      await imp.update({ importados, duplicados, descartados: r.descartadas.length }, { transaction: t });
      return { imp, importados, duplicados };
    });

    res.status(201).json({
      importacion: resultado.imp,
      importados: resultado.importados,
      duplicados: resultado.duplicados,
      descartadas: r.descartadas.length,
      columnas_encontradas: Object.keys(r.columnas),
      columnas_faltantes: r.faltantes,
      // Si no vino el CUIT, el cruce va a ser por nombre y conviene saberlo
      // ANTES de mirar los resultados, no después.
      aviso: r.faltantes.includes("cuit")
        ? "El archivo no trae el CUIT del emisor: el cruce va a ser por nombre e importe, que es " +
          "menos confiable. Si el export de ARCA tiene esa columna, conviene incluirla."
        : null,
    });
  } catch (e) {
    console.error("Error importando Mis Comprobantes:", e);
    res.status(500).json({ error: "Error al importar el archivo" });
  }
});

// ── POST /api/mis-comprobantes/cruzar ────────────────────────────────────
// Propone, NO guarda: quien revisa confirma después. Un cruce mal hecho que se
// guarda solo es peor que no cruzar, porque el que revisa lo da por bueno.
router.post("/cruzar", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const { desde, hasta } = req.body;
    if (!validar(res, [
      [esFecha(desde) && esFecha(hasta), "Hace falta el rango de fechas."],
      [desde <= hasta, "El rango está invertido."],
    ])) return;

    const comprobantes = await ComprobanteArca.findAll({
      where: {
        lado: "recibido",
        fecha: { [Op.between]: [desde, hasta] },
        estado: { [Op.in]: ["sin_cruzar", "sin_gasto"] },
      },
      order: [["fecha", "ASC"]],
    });

    if (!comprobantes.length) {
      return res.json({
        cruces: [], sin_gasto: [],
        resumen: { total: 0 },
        nota: "No hay comprobantes sin cruzar en ese período.",
      });
    }

    const gastos = await gastosCandidatos({ desde, hasta });

    // Los gastos que ya quedaron atados a otro comprobante no se ofrecen.
    const yaAtados = await ComprobanteArca.findAll({
      where: { estado: "cruzado" },
      attributes: ["gasto_id", "gasto_admin_id", "factura_otra_empresa_id"],
    });
    const ocupados = new Set([
      ...yaAtados.filter((c) => c.gasto_id).map((c) => `gasto:${c.gasto_id}`),
      ...yaAtados.filter((c) => c.gasto_admin_id).map((c) => `gasto_admin:${c.gasto_admin_id}`),
      ...yaAtados.filter((c) => c.factura_otra_empresa_id).map((c) => `otra_empresa:${c.factura_otra_empresa_id}`),
    ]);
    const libres = gastos.filter((g) => !ocupados.has(`${g.tipo_registro}:${g.id}`));

    const cruce = cruzarLote(comprobantes, libres);

    // Los gastos que quedaron sin ningún comprobante de ARCA detrás.
    const usados = new Set(cruce.cruces.map((c) => c.propuesta.clave));
    const sinFactura = libres.filter(
      (g) => !usados.has(`${g.tipo_registro}:${g.id}`) && g.fecha >= desde && g.fecha <= hasta
    );

    res.json({
      cruces: cruce.cruces.map((c) => ({
        comprobante_id: c.comprobante.id,
        comprobante: {
          fecha: c.comprobante.fecha,
          tipo: c.comprobante.tipo_comprobante,
          numero: c.comprobante.numeroCompleto?.() || c.comprobante.numero,
          razon_social: c.comprobante.razon_social,
          cuit: c.comprobante.cuit_contraparte,
          importe_total: Number(c.comprobante.importe_total),
          iva: c.comprobante.iva === null ? null : Number(c.comprobante.iva),
        },
        gasto: c.propuesta.gasto,
        confianza: c.propuesta.confianza,
        puntos: c.propuesta.puntos,
        motivo: c.propuesta.motivo,
        diferencia_importe: c.propuesta.diferencia_importe,
        alternativas: (c.alternativas || []).map((a) => ({
          gasto: a.gasto, confianza: a.confianza, motivo: a.motivo,
        })),
      })),
      sin_gasto: cruce.sin_gasto.map((f) => ({
        comprobante_id: f.comprobante.id,
        fecha: f.comprobante.fecha,
        tipo: f.comprobante.tipo_comprobante,
        numero: f.comprobante.numeroCompleto?.() || f.comprobante.numero,
        razon_social: f.comprobante.razon_social,
        cuit: f.comprobante.cuit_contraparte,
        importe_total: Number(f.comprobante.importe_total),
        iva: f.comprobante.iva === null ? null : Number(f.comprobante.iva),
        motivo: f.motivo,
        empate: (f.empate || []).map((e) => ({ gasto: e.gasto, motivo: e.motivo })),
      })),
      gastos_sin_factura: sinFactura,
      resumen: cruce.resumen,
      hallazgos: resumenDeHallazgos(cruce, sinFactura),
      nota:
        "Esto es una propuesta: nada se guardó todavía. Confirmá los cruces que estén bien " +
        "y revisá a mano los de confianza baja.",
    });
  } catch (e) {
    console.error("Error cruzando:", e);
    res.status(500).json({ error: "Error al cruzar los comprobantes" });
  }
});

// ── POST /api/mis-comprobantes/confirmar ─────────────────────────────────
router.post("/confirmar", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const cruces = Array.isArray(req.body?.cruces) ? req.body.cruces : [];
    if (!cruces.length) return res.status(400).json({ error: "No se mandó ningún cruce." });

    let guardados = 0;
    let ivaActualizados = 0;
    const problemas = [];

    for (const c of cruces) {
      const comp = await ComprobanteArca.findByPk(c.comprobante_id);
      if (!comp) { problemas.push(`El comprobante ${c.comprobante_id} no existe.`); continue; }

      // Una factura por cuenta de otra empresa: se ata y toma el IVA de ARCA.
      if (c.tipo_registro === "otra_empresa") {
        const f = await FacturaOtraEmpresa.findByPk(Number(c.gasto_id));
        if (!f) { problemas.push(`La factura ${c.gasto_id} no existe.`); continue; }
        const otroOE = await ComprobanteArca.findOne({
          where: { estado: "cruzado", id: { [Op.ne]: comp.id }, factura_otra_empresa_id: f.id },
        });
        if (otroOE) { problemas.push(`La factura ${f.nro_comprobante || f.id} ya está cruzada con otro comprobante.`); continue; }
        await comp.update({
          estado: "cruzado", gasto_id: null, gasto_admin_id: null, factura_id: null, factura_otra_empresa_id: f.id,
          confianza: c.confianza || null, motivo_cruce: (c.motivo || "").slice(0, 300) || null,
          cruzado_por_id: req.user?.id || null,
        });
        guardados++;
        const ivaArca = ivaDesdeArca(comp);
        if (ivaArca && discriminaIva(ivaArca.tipo_comprobante)) {
          try {
            await verificarPeriodo(f.fecha);
            await f.update(ivaArca);
            ivaActualizados++;
          } catch (e) {
            if (!(e instanceof PeriodoCerradoError)) throw e;
            problemas.push(`La factura ${f.nro_comprobante || f.id} quedó cruzada, pero su mes está cerrado: su IVA no se reemplazó.`);
          }
        }
        continue;
      }

      const esAdmin = c.tipo_registro === "gasto_admin";
      const gastoId = Number(c.gasto_id);
      const existe = esAdmin
        ? await GastoAdministrativo.findByPk(gastoId)
        : await Gasto.findByPk(gastoId);
      if (!existe) { problemas.push(`El gasto ${gastoId} no existe.`); continue; }

      // Una factura no puede quedar atada a dos comprobantes: sería contar la
      // misma factura dos veces. Si el gasto tiene varias, cada una se cruza
      // con el suyo; si no tiene ninguna cargada, el gasto entero es la unidad.
      const facturaId = c.factura_id ? Number(c.factura_id) : null;
      const factura = facturaId ? await FacturaGasto.findByPk(facturaId) : null;
      if (facturaId && !factura) { problemas.push(`La factura ${facturaId} no existe.`); continue; }

      const otro = await ComprobanteArca.findOne({
        where: {
          estado: "cruzado",
          id: { [Op.ne]: comp.id },
          ...(facturaId
            ? { factura_id: facturaId }
            : esAdmin ? { gasto_admin_id: gastoId, factura_id: null } : { gasto_id: gastoId, factura_id: null }),
        },
      });
      if (otro) {
        problemas.push(
          `El gasto ${gastoId} ya está cruzado con el comprobante ${otro.numeroCompleto() || otro.id}.`
        );
        continue;
      }

      await comp.update({
        estado: "cruzado",
        gasto_id: esAdmin ? null : gastoId,
        gasto_admin_id: esAdmin ? gastoId : null,
        factura_id: facturaId,
        confianza: c.confianza || null,
        motivo_cruce: (c.motivo || "").slice(0, 300) || null,
        cruzado_por_id: req.user?.id || null,
      });
      guardados++;

      // El IVA estimado del gasto se reemplaza por el de la factura. Pero no
      // en un mes cerrado: cambiaría el IVA de un período ya informado. El
      // cruce queda hecho igual, y se avisa que ese IVA no se tocó.
      const ivaArca = ivaDesdeArca(comp);
      if (ivaArca) {
        try {
          await verificarPeriodo(existe.fecha);
          if (factura) {
            // El IVA es de la factura cruzada; el gasto queda con la suma.
            await factura.update(ivaArca);
            const suyas = await FacturaGasto.findAll({
              where: esAdmin ? { gasto_admin_id: gastoId } : { gasto_id: gastoId },
              order: [["orden", "ASC"], ["id", "ASC"]],
            });
            const resumen = resumenDeGuardadas(suyas);
            await existe.update({
              tipo_comprobante: resumen.tipo_comprobante, alicuota_iva: resumen.alicuota_iva,
              neto_gravado: resumen.neto_gravado, iva: resumen.iva, iva_origen: resumen.iva_origen,
            });
          } else {
            await existe.update(ivaArca);
          }
          ivaActualizados++;
        } catch (e) {
          if (!(e instanceof PeriodoCerradoError)) throw e;
          problemas.push(
            `El gasto ${gastoId} quedó cruzado, pero su mes está cerrado: ` +
            "su IVA no se reemplazó por el de ARCA."
          );
        }
      }
    }

    res.json({ guardados, iva_actualizados: ivaActualizados, problemas });
  } catch (e) {
    console.error("Error confirmando los cruces:", e);
    res.status(500).json({ error: "Error al confirmar los cruces" });
  }
});

// Marcar los que están en ARCA y no en el sistema, o ignorarlos a propósito.
router.post("/comprobantes/:id/estado", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const c = await ComprobanteArca.findByPk(req.params.id);
    if (!c) return res.status(404).json({ error: "El comprobante no existe" });

    const estado = req.body?.estado;
    if (!enLista(estado, ESTADOS_CRUCE)) {
      return res.status(400).json({ error: "El estado no es válido." });
    }
    // Ignorar algo que ARCA informó tiene que quedar explicado: en un cruce
    // de fin de año, "por qué no cargamos esta factura" es la pregunta.
    if (estado === "ignorado" && String(req.body?.observacion || "").trim().length < 4) {
      return res.status(400).json({
        error: "Para ignorar un comprobante hay que decir por qué. Queda registrado.",
      });
    }

    await c.update({
      estado,
      observacion: req.body?.observacion?.slice(0, 300) || c.observacion,
      ...(estado !== "cruzado" ? { gasto_id: null, gasto_admin_id: null, factura_otra_empresa_id: null } : {}),
      cruzado_por_id: req.user?.id || null,
    });
    res.json(c);
  } catch (e) {
    console.error("Error cambiando el estado:", e);
    res.status(500).json({ error: "Error al cambiar el estado" });
  }
});

// ── GET /api/mis-comprobantes ────────────────────────────────────────────
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const where = {};
    const { desde, hasta, estado, lado } = req.query;
    if (esFecha(desde) && esFecha(hasta)) where.fecha = { [Op.between]: [desde, hasta] };
    if (estado) where.estado = estado;
    where.lado = enLista(lado, ["emitido", "recibido"]) ? lado : "recibido";

    const comprobantes = await ComprobanteArca.findAll({
      where, order: [["fecha", "DESC"], ["id", "DESC"]],
      limit: Math.min(Number(req.query.limite) || 500, 2000),
    });

    const porEstado = {};
    for (const e of ESTADOS_CRUCE) porEstado[e] = 0;
    let montoSinGasto = 0, ivaSinGasto = 0;
    for (const c of comprobantes) {
      porEstado[c.estado] = (porEstado[c.estado] || 0) + 1;
      if (c.estado === "sin_gasto") {
        montoSinGasto += Number(c.importe_total);
        ivaSinGasto += Number(c.iva || 0);
      }
    }

    res.json({
      comprobantes: comprobantes.map((c) => ({
        ...c.toJSON(), numero_completo: c.numeroCompleto(),
      })),
      por_estado: porEstado,
      nombres_estado: NOMBRE_ESTADO_CRUCE,
      monto_sin_gasto: r2(montoSinGasto),
      iva_sin_computar: r2(ivaSinGasto),
    });
  } catch (e) {
    console.error("Error obteniendo los comprobantes:", e);
    res.status(500).json({ error: "Error al obtener los comprobantes" });
  }
});

router.get("/importaciones", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const importaciones = await ImportacionArca.findAll({
      order: [["createdAt", "DESC"]], limit: 30,
    });
    res.json({ importaciones });
  } catch (e) {
    console.error("Error obteniendo las importaciones:", e);
    res.status(500).json({ error: "Error al obtener las importaciones" });
  }
});

// ── CUIT de proveedores ──────────────────────────────────────────────────
// Es lo que hace que el cruce sea exacto en vez de adivinado.
router.get("/proveedores", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const proveedores = await Proveedor.findAll({ order: [["nombre", "ASC"]] });
    res.json({
      proveedores,
      sin_cuit: proveedores.filter((p) => !p.cuit).length,
      nota:
        "Sin el CUIT, el cruce contra ARCA se hace por nombre e importe, que es menos confiable. " +
        "Cargarlo es de a poco y mejora cada cruce que viene.",
    });
  } catch (e) {
    console.error("Error obteniendo los proveedores:", e);
    res.status(500).json({ error: "Error al obtener los proveedores" });
  }
});

router.put("/proveedores/:id/cuit", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const p = await Proveedor.findByPk(req.params.id);
    if (!p) return res.status(404).json({ error: "El proveedor no existe" });

    const cuit = normalizarCuit(req.body?.cuit);
    if (cuit && !cuitValido(cuit)) {
      return res.status(400).json({ error: "El CUIT tiene que tener 11 dígitos." });
    }

    // Dos proveedores con el mismo CUIT son el mismo proveedor cargado dos
    // veces: el cruce no sabría a cuál imputar.
    if (cuit) {
      const otro = await Proveedor.findOne({ where: { cuit, id: { [Op.ne]: p.id } } });
      if (otro) {
        return res.status(409).json({
          error: `Ese CUIT ya está cargado en "${otro.nombre}". ¿Son el mismo proveedor?`,
        });
      }
    }

    await p.update({ cuit: cuit || null });
    res.json(p);
  } catch (e) {
    console.error("Error guardando el CUIT:", e);
    res.status(500).json({ error: "Error al guardar el CUIT" });
  }
});

export default router;
