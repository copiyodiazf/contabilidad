// El IVA crédito fiscal de cada mes.
//
// Junta los gastos de obra y los administrativos de un mes y dice cuánto IVA
// se puede computar, abierto por alícuota, con el detalle de cada comprobante.
//
// ── Lo que avisa, además del número ──────────────────────────────────────
//
// Un total de IVA crédito no sirve si no se sabe qué le falta. Por eso el
// informe separa:
//
//   · los gastos del mes SIN tipo de comprobante: su IVA no se está contando,
//     y hasta que alguien diga qué son, el total del mes está incompleto
//   · el IVA ESTIMADO del CONFIRMADO contra ARCA: el primero se calculó con la
//     alícuota elegida al cargar; el segundo es el que dice la factura
//   · las facturas A sin número: sin él no se pueden cruzar contra ARCA, y el
//     crédito no queda respaldado
//
// Se agrupa por la FECHA del gasto, que es la fecha de la factura.

import express from "express";
import { Op } from "sequelize";
import { authMiddleware } from "./auth.js";
import { puedeVerCostos } from "../middlewares/authorization.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import FacturaGasto from "../models/FacturaGasto.js";
import FacturaOtraEmpresa from "../models/FacturaOtraEmpresa.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import Obra from "../models/Obra.js";
import { discriminaIva } from "../utils/iva.js";

const router = express.Router();

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const ES_MES = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || ""));

function mesActualArgentina() {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit",
  }).format(new Date());
  return f.slice(0, 7);
}

function limitesDelMes(mes) {
  const [a, m] = mes.split("-").map(Number);
  const ultimo = new Date(a, m, 0).getDate();
  return { desde: `${mes}-01`, hasta: `${mes}-${String(ultimo).padStart(2, "0")}` };
}

/**
 * Los comprobantes del rango, de las dos tablas, en una sola forma.
 *
 * Un gasto puede tener VARIAS facturas (una compra facturada en dos), y el IVA
 * es de cada comprobante: por eso el informe se arma sobre las facturas y por
 * la fecha de cada una, no por la del gasto. Los gastos sin factura cargada
 * entran igual —por su fecha— porque son justamente los que hay que completar.
 */
async function gastosDelRango(desde, hasta) {
  const enRango = { fecha: { [Op.between]: [desde, hasta] } };

  const facturas = await FacturaGasto.findAll({
    where: enRango,
    include: [
      { model: Gasto, as: "gasto", required: false, include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }] },
      { model: GastoAdministrativo, as: "gastoAdmin", required: false },
    ],
    order: [["fecha", "ASC"], ["id", "ASC"]],
  });

  const [deObra, admin] = await Promise.all([
    Gasto.findAll({
      where: enRango,
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
      order: [["fecha", "ASC"], ["id", "ASC"]],
    }),
    GastoAdministrativo.findAll({ where: enRango, order: [["fecha", "ASC"], ["id", "ASC"]] }),
  ]);

  // Los gastos que ya aportan sus facturas no se cuentan otra vez.
  const conFactura = await FacturaGasto.findAll({ attributes: ["gasto_id", "gasto_admin_id"] });
  const gastosConFactura = new Set(conFactura.filter((f) => f.gasto_id).map((f) => f.gasto_id));
  const adminConFactura = new Set(conFactura.filter((f) => f.gasto_admin_id).map((f) => f.gasto_admin_id));

  const num = (v) => (v === null || v === undefined ? null : r2(v));

  const deFactura = facturas
    .filter((f) => f.gasto || f.gastoAdmin)   // el padre puede estar en la papelera
    .map((f) => {
      const g = f.gasto || f.gastoAdmin;
      // La nota de crédito le resta al crédito fiscal del mes: va en negativo.
      const s = f.clase === "nota_credito" ? -1 : 1;
      return {
        origen: f.gasto_id ? "obra" : "admin",
        id: g.id,
        factura_id: f.id,
        clase: f.clase || "factura",
        fecha: f.fecha || g.fecha,
        descripcion: g.descripcion,
        proveedor: g.proveedor || null,
        nro_comprobante: f.nro_comprobante || null,
        obra: f.gasto ? (f.gasto.obra?.nombre || null) : null,
        total: r2(s * f.monto_total),
        tipo_comprobante: f.tipo_comprobante || null,
        alicuota_iva: f.alicuota_iva === null || f.alicuota_iva === undefined ? null : Number(f.alicuota_iva),
        neto_gravado: f.neto_gravado === null || f.neto_gravado === undefined ? null : r2(s * f.neto_gravado),
        iva: r2(s * f.iva),
        iva_origen: f.iva_origen || null,
      };
    });

  // El gasto que no tiene facturas cargadas vale por sí mismo, con el tipo y
  // el IVA que tenga en sus propios campos: es como se cargaba antes y como se
  // sigue cargando un gasto de una sola factura.
  const sinFactura = (g, origen) => ({
    origen,
    id: g.id,
    factura_id: null,
    clase: "factura",
    fecha: g.fecha,
    descripcion: g.descripcion,
    proveedor: g.proveedor || null,
    nro_comprobante: g.nro_comprobante || null,
    obra: origen === "obra" ? (g.obra?.nombre || null) : null,
    total: r2(origen === "obra" ? g.monto_total : g.monto),
    tipo_comprobante: g.tipo_comprobante || null,
    alicuota_iva: num(g.alicuota_iva),
    neto_gravado: num(g.neto_gravado),
    iva: r2(g.iva),
    iva_origen: g.iva_origen || null,
  });

  // Las facturas a nombre de la empresa por un gasto de otra empresa: no son
  // gastos, pero su IVA es crédito fiscal de esta (models/FacturaOtraEmpresa.js).
  const deOtraEmpresa = await FacturaOtraEmpresa.findAll({ where: enRango, order: [["fecha", "ASC"], ["id", "ASC"]] });
  const empresas = new Map((await CuentaRelacionada.findAll({ paranoid: false })).map((c) => [c.id, c.nombre]));
  const porCuentaDeOtra = deOtraEmpresa.map((f) => {
    const s = f.clase === "nota_credito" ? -1 : 1;
    return {
      origen: "otra_empresa",
      id: f.id,
      factura_id: null,
      clase: f.clase || "factura",
      fecha: f.fecha,
      descripcion: f.descripcion || "Por cuenta de otra empresa",
      proveedor: f.proveedor || null,
      nro_comprobante: f.nro_comprobante || null,
      obra: null,
      empresa: empresas.get(f.cuenta_id) || null,
      total: r2(s * f.monto_total),
      tipo_comprobante: f.tipo_comprobante || null,
      alicuota_iva: num(f.alicuota_iva),
      neto_gravado: f.neto_gravado === null ? null : r2(s * f.neto_gravado),
      iva: r2(s * f.iva),
      iva_origen: f.iva_origen || null,
    };
  });

  return [
    ...deFactura,
    ...deObra.filter((g) => !gastosConFactura.has(g.id)).map((g) => sinFactura(g, "obra")),
    ...admin.filter((g) => !adminConFactura.has(g.id)).map((g) => sinFactura(g, "admin")),
    ...porCuentaDeOtra,
  ];
}

// ── GET /api/iva/credito?mes=AAAA-MM ─────────────────────────────────────
router.get("/credito", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const mes = ES_MES(req.query.mes) ? req.query.mes : mesActualArgentina();
    const { desde, hasta } = limitesDelMes(mes);
    const filas = await gastosDelRango(desde, hasta);

    // Las notas de crédito entran con IVA negativo: restan.
    const conCredito = filas.filter((f) => discriminaIva(f.tipo_comprobante) && f.iva !== 0);

    const porAlicuota = new Map();
    for (const f of conCredito) {
      const k = f.alicuota_iva ?? "sin_dato";
      const a = porAlicuota.get(k) || { alicuota: f.alicuota_iva, comprobantes: 0, neto: 0, iva: 0 };
      a.comprobantes++;
      a.neto += f.neto_gravado || 0;
      a.iva += f.iva;
      porAlicuota.set(k, a);
    }

    // Retenciones y percepciones de IVA del mes: saldo a favor que se suma al
    // crédito al liquidar. Salen de los gastos cargados con ese concepto.
    const aCuentaIva = [
      ...(await Gasto.findAll({ where: { fecha: { [Op.between]: [desde, hasta] }, a_cuenta_impuesto: "iva" } })),
      ...(await GastoAdministrativo.findAll({ where: { fecha: { [Op.between]: [desde, hasta] }, a_cuenta_impuesto: "iva" } })),
    ];
    const percepcionesIva = r2(aCuentaIva.reduce((s, g) => s + Number(g.monto_total ?? g.monto ?? 0), 0));

    const sinTipo = filas.filter((f) => !f.tipo_comprobante);
    const sinNumero = conCredito.filter((f) => !String(f.nro_comprobante || "").trim());

    const suma = (lista, campo) => r2(lista.reduce((s, f) => s + (f[campo] || 0), 0));

    res.json({
      mes, desde, hasta,
      totales: {
        // Las facturas por cuenta de otra empresa no son gastos: solo su IVA.
        gastos_del_mes: filas.filter((f) => f.origen !== "otra_empresa").length,
        por_cuenta_de_otra_empresa: {
          comprobantes: conCredito.filter((f) => f.origen === "otra_empresa").length,
          iva: suma(conCredito.filter((f) => f.origen === "otra_empresa"), "iva"),
        },
        comprobantes_con_credito: conCredito.length,
        neto_gravado: suma(conCredito, "neto_gravado"),
        iva_credito: suma(conCredito, "iva"),
        iva_confirmado_arca: suma(conCredito.filter((f) => f.iva_origen === "arca"), "iva"),
        iva_estimado: suma(conCredito.filter((f) => f.iva_origen !== "arca"), "iva"),
        retenciones_percepciones_iva: percepcionesIva,
        saldo_a_favor_total: r2(suma(conCredito, "iva") + percepcionesIva),
      },
      por_alicuota: [...porAlicuota.values()]
        .map((a) => ({ ...a, neto: r2(a.neto), iva: r2(a.iva) }))
        .sort((x, y) => (y.alicuota ?? 0) - (x.alicuota ?? 0)),
      pendientes: {
        sin_tipo: { cantidad: sinTipo.length, monto: suma(sinTipo, "total") },
        credito_sin_numero: { cantidad: sinNumero.length, iva: suma(sinNumero, "iva") },
      },
      detalle: filas,
      nota:
        "El IVA estimado se calculó con la alícuota elegida al cargar el gasto. " +
        "Al cruzarlo contra Mis Comprobantes de ARCA se reemplaza por el de la factura.",
    });
  } catch (e) {
    console.error("Error armando el IVA crédito:", e);
    res.status(500).json({ error: "Error al armar el IVA crédito del mes" });
  }
});

// ── GET /api/iva/credito/resumen?meses=12 ────────────────────────────────
// Mes por mes, para ir viendo cómo viene. Se agrega en memoria y no con un
// GROUP BY: así respeta la papelera (los gastos borrados no cuentan) sin
// repetir esa regla a mano en SQL.
router.get("/credito/resumen", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const meses = Math.min(Math.max(Number(req.query.meses) || 12, 1), 36);
    const actual = mesActualArgentina();
    const [a, m] = actual.split("-").map(Number);
    const inicio = new Date(a, m - meses, 1);
    const desde = `${inicio.getFullYear()}-${String(inicio.getMonth() + 1).padStart(2, "0")}-01`;
    const { hasta } = limitesDelMes(actual);

    const filas = await gastosDelRango(desde, hasta);

    const porMes = new Map();
    for (let i = 0; i < meses; i++) {
      const d = new Date(a, m - meses + i, 1);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      porMes.set(k, { mes: k, iva_credito: 0, comprobantes_con_credito: 0, sin_tipo: 0 });
    }
    for (const f of filas) {
      const k = String(f.fecha).slice(0, 7);
      const p = porMes.get(k);
      if (!p) continue;
      if (!f.tipo_comprobante) p.sin_tipo++;
      if (discriminaIva(f.tipo_comprobante) && f.iva !== 0) {
        p.iva_credito += f.iva;
        p.comprobantes_con_credito++;
      }
    }

    res.json({
      meses: [...porMes.values()].map((p) => ({ ...p, iva_credito: r2(p.iva_credito) })),
    });
  } catch (e) {
    console.error("Error armando el resumen de IVA:", e);
    res.status(500).json({ error: "Error al armar el resumen" });
  }
});

export default router;
