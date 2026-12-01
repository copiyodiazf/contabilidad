// Intereses ganados: todo lo que la empresa gana por tener la plata colocada o
// prestada, junto en una pantalla (pedido de las contadoras, 06/10/2026).
// Antes estaban en tres lugares y ninguno a mano: las inversiones en Gastos →
// Inversiones, los préstamos en Deudas y créditos, y lo que se cargó a mano
// en Otros ingresos.
//
//   GET /api/intereses-ganados?anio=2026
//     inversiones   plazo fijo, FCI, títulos: lo cobrado, lo devengado en el
//                   año y lo que falta (utils/inversiones.js)
//     prestamos     los intereses de lo que le prestamos a otras empresas:
//                   registrados (cobrados o no) y los meses a registrar
//     otros         Otros ingresos cuyo rubro o concepto habla de intereses

import express from "express";
import { Op } from "sequelize";
import InversionFinanciera from "../models/InversionFinanciera.js";
import ValuacionInversion from "../models/ValuacionInversion.js";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import CancelacionImputacion from "../models/CancelacionImputacion.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import MovimientoFondos from "../models/MovimientoFondos.js";
import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import { authMiddleware } from "./auth.js";
import { puedeVerCostos } from "../middlewares/authorization.js";
import { estadoInversion, resultadoPorMes, NOMBRE_TIPO_INVERSION } from "../utils/inversiones.js";
import { rescatesPorInversion } from "../utils/rescatesInversion.js";
import { interesesPendientes } from "../utils/interesesPrestamos.js";
import { saldoDeObligacion } from "../utils/cuentasRelacionadas.js";
import { hoyArgentina } from "../utils/fechas.js";

const router = express.Router();
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const dia = (f) => (f ? String(f).slice(0, 10) : null);

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const hoy = hoyArgentina();
    const anio = /^\d{4}$/.test(String(req.query.anio || "")) ? Number(req.query.anio) : Number(hoy.slice(0, 4));
    const delAnio = (mes) => mes.startsWith(`${anio}-`);

    // ── Inversiones ────────────────────────────────────────────────────
    const invs = await InversionFinanciera.findAll({ order: [["fecha_confeccion", "ASC"]] });
    const vals = invs.length ? await ValuacionInversion.findAll({ where: { inversion_id: { [Op.in]: invs.map((i) => i.id) } } }) : [];
    const rescates = await rescatesPorInversion(invs.map((i) => i.id));
    const inversiones = [];
    for (const inv of invs) {
      const suyos = rescates.get(inv.id);
      const e = estadoInversion(inv, vals.filter((v) => v.inversion_id === inv.id), hoy, suyos);
      const porMes = resultadoPorMes(inv, hoy, suyos);
      const enElAnio = r2(Object.entries(porMes).filter(([m]) => delAnio(m)).reduce((s, [, x]) => s + x, 0));
      // Solo las que tocan el año: colocadas antes de fin de año y vigentes o
      // canceladas desde el principio del año.
      const toca = dia(inv.fecha_confeccion) <= `${anio}-12-31` && (inv.estado !== "cancelada" || dia(inv.fecha_cancelacion) >= `${anio}-01-01`);
      if (!toca) continue;
      inversiones.push({
        id: inv.id, tipo: inv.tipo, nombre_tipo: NOMBRE_TIPO_INVERSION[inv.tipo] || inv.tipo, descripcion: inv.descripcion,
        entidad: inv.entidad, moneda: inv.moneda, capital: r2(inv.capital), tna: inv.tna ? Number(inv.tna) : null,
        fecha_confeccion: dia(inv.fecha_confeccion), fecha_vencimiento: dia(inv.fecha_vencimiento),
        estado: inv.estado, fecha_cancelacion: dia(inv.fecha_cancelacion), monto_cobrado: inv.monto_cobrado ? r2(inv.monto_cobrado) : null,
        interes_pactado: e.interes_pactado,
        // Lo que ganó de verdad en sus rescates (si se rescató en partes, casi
        // siempre en el último). Vigente: lo devengado a hoy, todavía sin cobrar.
        cobrado: e.resultado_realizado,
        cobrado_en_el_anio: r2(e.rescates.filter((x) => x.fecha.startsWith(`${anio}-`)).reduce((s, x) => s + x.resultado, 0)),
        por_cobrar: inv.estado === "cancelada" ? 0 : r2(e.resultado - e.resultado_realizado),
        rescates: e.rescates,
        a_devengar: e.a_devengar || 0,
        en_el_anio: enElAnio,
      });
    }

    // ── Préstamos a otras empresas ─────────────────────────────────────
    const cuentas = new Map((await CuentaRelacionada.findAll({ paranoid: false })).map((c) => [c.id, c.nombre]));
    const deIntereses = await ObligacionRelacionada.findAll({
      where: { interes_de_id: { [Op.ne]: null }, sentido: "nos_deben", fecha: { [Op.between]: [`${anio}-01-01`, `${anio}-12-31`] } },
      order: [["fecha", "ASC"]],
    });
    const imps = deIntereses.length ? await CancelacionImputacion.findAll({ where: { obligacion_id: { [Op.in]: deIntereses.map((o) => o.id) } } }) : [];
    const registrados = deIntereses.map((o) => {
      const s = saldoDeObligacion(o, imps.filter((i) => i.obligacion_id === o.id));
      return {
        id: o.id, fecha: dia(o.fecha), cuenta_id: o.cuenta_id, cuenta: cuentas.get(o.cuenta_id) || null, concepto: o.concepto,
        moneda: o.moneda, importe: s.importe, cobrado: s.cancelado, saldo: s.saldo, estado: s.estado,
      };
    });
    const aRegistrar = (await interesesPendientes()).filter((x) => x.sentido === "nos_deben" && x.fecha.startsWith(`${anio}-`));

    // ── Otros ingresos que son intereses ───────────────────────────────
    const rubrosIngreso = await RubroFlujo.findAll({ where: { naturaleza: "ingreso" } });
    const conceptos = rubrosIngreso.length ? await ConceptoGasto.findAll({ where: { rubro_id: { [Op.in]: rubrosIngreso.map((r) => r.id) } } }) : [];
    const esInteres = (s) => /inter[eé]s/i.test(String(s || ""));
    const movs = rubrosIngreso.length ? await MovimientoFondos.findAll({
      where: { sentido: "entrada", rubro_id: { [Op.in]: rubrosIngreso.map((r) => r.id) }, fecha: { [Op.between]: [`${anio}-01-01`, `${anio}-12-31`] } },
      order: [["fecha", "ASC"]],
    }) : [];
    const otros = movs
      .map((m) => ({ m, rubro: rubrosIngreso.find((r) => r.id === m.rubro_id), concepto: conceptos.find((c) => c.id === m.concepto_id) }))
      .filter(({ m, rubro, concepto }) => esInteres(rubro?.nombre) || esInteres(concepto?.nombre) || esInteres(m.descripcion))
      .map(({ m, rubro, concepto }) => ({
        id: m.id, fecha: dia(m.fecha), rubro: rubro?.nombre || null, concepto: concepto?.nombre || null,
        descripcion: m.descripcion, contraparte: m.contraparte, importe: r2(m.importe),
      }));

    // ── Totales (en pesos) ─────────────────────────────────────────────
    const enPesos = (l) => l.filter((x) => (x.moneda || "ARS") === "ARS");
    const totales = {
      inversiones_en_el_anio: r2(enPesos(inversiones).reduce((s, x) => s + x.en_el_anio, 0)),
      inversiones_cobrado: r2(enPesos(inversiones).reduce((s, x) => s + x.cobrado_en_el_anio, 0)),
      inversiones_por_cobrar: r2(enPesos(inversiones).reduce((s, x) => s + x.por_cobrar, 0)),
      prestamos_registrados: r2(enPesos(registrados).reduce((s, x) => s + x.importe, 0)),
      prestamos_cobrado: r2(enPesos(registrados).reduce((s, x) => s + x.cobrado, 0)),
      prestamos_a_cobrar: r2(enPesos(registrados).reduce((s, x) => s + x.saldo, 0)),
      prestamos_a_registrar: r2(enPesos(aRegistrar).reduce((s, x) => s + x.interes, 0)),
      otros: r2(otros.reduce((s, x) => s + x.importe, 0)),
    };
    totales.ganado_en_el_anio = r2(totales.inversiones_en_el_anio + totales.prestamos_registrados + totales.prestamos_a_registrar + totales.otros);
    res.json({ anio, inversiones, prestamos: { registrados, a_registrar: aRegistrar }, otros, totales });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al armar los intereses ganados" });
  }
});

export default router;
