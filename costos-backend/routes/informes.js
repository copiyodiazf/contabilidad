// Los informes de LA EMPRESA: el año completo, no una obra ni un mes.
//
// El resto del sistema mira por obra (costo real, comparativa, presupuesto) y
// mes a mes (flujo de caja). Este informe es el que la contadora armaba a mano
// en una planilla: los doce meses en una tabla, con sus gráficos.
//
// ── Las dos miradas, nunca sumadas ───────────────────────────────────────
// La planilla las mezclaba y por eso no cerraba con nada. Acá se elige una y
// el informe dice cuál está mostrando:
//
//   caja       cuándo se movió la plata. Ingresos: lo cobrado. Egresos: pagos
//              confirmados (un cheque cae cuando se debita). Es lo mismo que
//              muestra Flujo de caja, doce veces.
//   devengado  a qué mes corresponde. Ingresos: lo certificado. Egresos: el
//              criterio de costo de siempre (cheques al vencimiento, lo pagado
//              en el momento en su fecha, el resto en la fecha del gasto).
//
// ── Lo que la planilla hacía mal y acá no se repite ──────────────────────
// La plata que Falube presta o paga por nosotros figuraba como "ingreso por
// obras" e inflaba el resultado. No es ingreso: es plata de otra empresa que
// hay que devolver. Acá entra como MOVIMIENTO, se informa aparte y no toca el
// resultado. Lo mismo los retiros y aportes de socios.

import express from "express";
import { Op } from "sequelize";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Cheque from "../models/Cheque.js";
import Obra from "../models/Obra.js";
import Certificado from "../models/Certificado.js";
import RubroFlujo, { CATEGORIAS_FLUJO, NOMBRE_CATEGORIA } from "../models/RubroFlujo.js";
import { authMiddleware } from "./auth.js";
import { puedeVerCostos, hasRole } from "../middlewares/authorization.js";
import { partesContadoPorComprobante } from "../utils/pagos.js";
import { tramosDeCosto, pagosPosterioresPorGasto } from "../utils/costoMensual.js";
import { dondeTocaLaObra, repartosPorGasto, repartosPorGastoAdmin, porcionesConRubro, facturasConRubro, esAjena } from "../utils/repartoGasto.js";
import { depreciacionGlobalPorMes } from "../utils/depreciacionBienes.js";
import { lineasDeCaja, categoriaDeTipo, unMesDespues, avisoPagosSueltos } from "../utils/flujoCajaLineas.js";
import { finDeMes } from "../utils/inversiones.js";
import SaldoInicialCaja from "../models/SaldoInicialCaja.js";
import { saldoInicialDelAnio } from "../utils/saldoCaja.js";
import { resumenDeCajas } from "../utils/cajas.js";
import { cobrosConSaldo } from "../utils/cobrosSinImputar.js";
import MovimientoFondos from "../models/MovimientoFondos.js";
import UsoSaldoAFavor from "../models/UsoSaldoAFavor.js";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import InversionFinanciera from "../models/InversionFinanciera.js";
import { resultadoPorMes } from "../utils/inversiones.js";
import { rescatesPorInversion } from "../utils/rescatesInversion.js";
import { hoyArgentina } from "../utils/fechas.js";
import { cobrosDeAnticipo, resumenAnticipo } from "../utils/anticiposObra.js";
import { validar } from "../utils/validacion.js";

const router = express.Router();
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const CRITERIOS = ["caja", "devengado"];
// Como se rotulan en el informe los ingresos que no son de una obra ni un
// certificado (recuperos, intereses, lo que se cargue en Otros ingresos).
const RECUPEROS = "Otros ingresos";

// El nombre con el que se agrupa un gasto en el informe. El rubro del catálogo
// manda; sin rubro se agrupa por lo que ya sabemos, entre paréntesis, para que
// se note que falta clasificarlo.
function rubroDe(g, porId, esAdmin) {
  const rubro = g.rubro_flujo_id ? porId.get(g.rubro_flujo_id) : null;
  if (rubro) return { nombre: rubro.nombre, categoria: rubro.categoria, clasificado: true };
  const categoria = esAdmin
    ? ({ materiales: "materiales", equipos: "equipos" }[g.categoria] || "administrativos_financieros")
    : categoriaDeTipo(g.tipo);
  const nombre = esAdmin ? `(${g.categoria || "sin clasificar"})` : `(${g.subtipo || g.tipo || "sin clasificar"})`;
  return { nombre, categoria, clasificado: false };
}

// Acumulador por clave con total: rubros, proveedores, obras.
function acumular(mapa, clave, monto) {
  if (!clave) return;
  mapa.set(clave, r2((mapa.get(clave) || 0) + monto));
}
function ranking(mapa, tope = 12) {
  const todos = [...mapa.entries()].map(([nombre, total]) => ({ nombre, total })).sort((a, b) => b.total - a.total);
  if (todos.length <= tope) return { items: todos, otros: 0 };
  const items = todos.slice(0, tope);
  const otros = r2(todos.slice(tope).reduce((s, x) => s + x.total, 0));
  return { items, otros };
}

// ── EL INFORME ANUAL ─────────────────────────────────────────────────────
// GET /api/informes/anual?anio=2026&criterio=caja|devengado&obra_id=3
router.get("/anual", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const anio = Number(req.query.anio);
    if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) {
      return res.status(400).json({ error: "El año va como AAAA (por ejemplo, 2026)." });
    }
    const criterio = req.query.criterio || "caja";
    if (!CRITERIOS.includes(criterio)) {
      return res.status(400).json({ error: 'El criterio es "caja" (cuándo se movió la plata) o "devengado" (a qué mes corresponde).' });
    }
    const obraId = req.query.obra_id ? Number(req.query.obra_id) : null;
    const obra = obraId ? await Obra.findByPk(obraId) : null;
    if (obraId && !obra) return res.status(404).json({ error: "La obra no existe" });

    // Un mes solo: la tabla y los gráficos siguen mostrando los doce meses
    // (el contexto es la mitad de la gracia), pero los totales, las tortas y
    // los repartos son de ese mes. Es lo que hace falta para controlar un mes
    // contra el informe de la contadora.
    const mesFiltro = req.query.mes ? Number(req.query.mes) : null;
    if (mesFiltro !== null && (!Number.isInteger(mesFiltro) || mesFiltro < 1 || mesFiltro > 12)) {
      return res.status(400).json({ error: "El mes va de 1 a 12, o vacío para todo el año." });
    }

    const desde = `${anio}-01-01`;
    const hasta = `${anio}-12-31`;
    const mesDe = (f) => Number(String(f).slice(5, 7));
    const enElAnio = (f) => !!f && String(f) >= desde && String(f) <= hasta;
    // Si no hay filtro, cuenta todo; si lo hay, solo lo de ese mes.
    const cuenta = (f) => !mesFiltro || mesDe(f) === mesFiltro;

    // Doce cajones, siempre los doce: un mes sin movimiento es un mes en cero,
    // no un mes que falta. La planilla se cortaba en agosto y no se notaba.
    const meses = Array.from({ length: 12 }, (_, i) => ({
      periodo: `${anio}-${String(i + 1).padStart(2, "0")}`,
      mes: i + 1, ingresos: 0, egresos: 0, movimientos: 0,
      // Préstamos, devoluciones, socios, inversiones: plata que entra o sale
      // sin ser resultado. Por separado, para compararlo con la planilla.
      entradas_mov: 0, salidas_mov: 0,
    }));

    const rubros = await RubroFlujo.findAll();
    const porId = new Map(rubros.map((r) => [r.id, r]));
    const porRubro = new Map();
    const porProveedor = new Map();
    const porObra = new Map();
    const porCategoria = new Map();
    const ingresosPorObra = new Map();
    const advertencias = [];

    // Lo que sale de la caja pero no es costo: se informa aparte y no entra en
    // el resultado. Es justo lo que la planilla sumaba como si fuera gasto.
    let fueraDelResultado = { movimientos: 0, inversiones: 0, a_cuenta: 0 };

    // ── EGRESOS ────────────────────────────────────────────────────────
    if (criterio === "caja") {
      const { lineas, sinImputar, pagosSueltos, fueraDeCaja, pagosDeTerceros } = await lineasDeCaja({ desde, hasta });
      for (const l of lineas) {
        if (obraId && l.obra_id !== obraId) continue;
        const m = meses[mesDe(l.fecha) - 1];
        if (!m) continue;
        if (l.naturaleza === "gasto") {
          m.egresos = r2(m.egresos + l.importe);
          if (cuenta(l.fecha)) {
            acumular(porRubro, l.rubro, l.importe);
            acumular(porProveedor, l.proveedor, l.importe);
            acumular(porObra, l.obra || "Oficina (sin obra)", l.importe);
            acumular(porCategoria, l.categoria, l.importe);
          }
        } else if (l.naturaleza === "ingreso") {
          // Plata que entra y no hay que devolver: el banco que reintegra
          // comisiones. Mejora el resultado, igual que un certificado. Las
          // lineas vienen con signo de salida, asi que una entrada es negativa.
          const entro = r2(-l.importe);
          m.ingresos = r2(m.ingresos + entro);
          if (cuenta(l.fecha)) acumular(ingresosPorObra, RECUPEROS, entro);
        } else {
          m.movimientos = r2(m.movimientos + l.importe);
          if (l.importe < 0) m.entradas_mov = r2(m.entradas_mov - l.importe);
          else m.salidas_mov = r2(m.salidas_mov + l.importe);
          const clave = l.naturaleza === "inversion" ? "inversiones" : l.naturaleza === "a_cuenta" ? "a_cuenta" : "movimientos";
          if (cuenta(l.fecha)) fueraDelResultado[clave] = r2(fueraDelResultado[clave] + l.importe);
        }
      }

      if (sinImputar > 0) advertencias.push(avisoPagosSueltos(sinImputar, pagosSueltos));
      if (fueraDeCaja > 0) {
        advertencias.push(
          `${fueraDeCaja} devolución(es) con otras empresas fueron en materiales o en dólares: no entran en este informe, ` +
          `que es de caja en pesos.`
        );
      }
      if (pagosDeTerceros.length > 0) {
        const monto = pagosDeTerceros.reduce((s, p) => s + Number(p.importe), 0);
        advertencias.push(
          // Desde marzo de 2026, lo que pagó otra empresa con su deuda registrada sí está (utils/flujoCajaLineas.js).
          `${pagosDeTerceros.length} pago(s) por $${monto.toLocaleString("es-AR")} los hizo otra empresa por nosotros: ` +
          `no salieron de esta caja. Lo que le debemos está en Deudas y créditos con otras empresas.`
        );
      }
      const gastosSinPagar = await Gasto.count({
        where: { fecha: { [Op.between]: [desde, hasta] }, ...(obraId ? { obra_id: obraId } : {}) },
      });
      if (gastosSinPagar > 0 && meses.every((m) => m.egresos === 0)) {
        advertencias.push(
          `Hay gastos cargados en ${anio} y ningún pago confirmado: este informe es de CAJA y solo muestra lo que se pagó. ` +
          `Para ver lo que corresponde al año esté pagado o no, cambiá el criterio a devengado.`
        );
      }
    } else {
      // Devengado: los comprobantes, con el criterio de costo de siempre.
      const gastos = await Gasto.findAll({
        where: obraId ? await dondeTocaLaObra(obraId) : {},
        include: [{ model: Cheque, as: "cheques" }, { model: Obra, as: "obra", attributes: ["id", "nombre"] }],
      });
      const repartos = await repartosPorGasto(gastos.map((g) => g.id));
      // Lo que cada factura deja en la oficina, con su rubro.
      const { porGasto: facturasRubroObra } = await facturasConRubro({ gastoIds: gastos.map((g) => g.id) });
      // Los nombres, para rotular el reparto. `obras` se arma más abajo, con
      // los ingresos: acá todavía no existe.
      const nombreObra = new Map(
        (await Obra.findAll({ attributes: ["id", "nombre"] })).map((o) => [o.id, o.nombre])
      );
      const contadoGastos = await partesContadoPorComprobante("gasto_id", gastos.map((g) => g.id));
      // Lo que un gasto con cheques haya quedado debiendo y se saldó después.
      const posteriores = await pagosPosterioresPorGasto(gastos.map((g) => g.id));
      for (const g of gastos) {
        // La inversión se deprecia y la retención es saldo a favor: no son costo.
        const esInversion = g.tipo === "inversiones";
        // Un gasto repartido se abre en sus porciones; el que no lo está trae
        // una sola, entera, y se comporta igual que siempre.
        const porciones = porcionesConRubro(g, repartos.get(g.id), facturasRubroObra.get(g.id))
          .filter((p) => !obraId || Number(p.obra_id) === Number(obraId));
        for (const t of tramosDeCosto(g, contadoGastos, posteriores)) {
          if (!enElAnio(t.fecha)) continue;
          const m = meses[mesDe(t.fecha) - 1];
          for (const p of porciones) {
            const parte = r2(t.importe * p.porcion);
            if (parte === 0) continue;
            // Lo comprado para otra empresa NO es costo nuestro: sale plata y
            // queda un crédito. Lo que se llevó un socio, tampoco: es un retiro.
            // Van al mismo lado que las inversiones.
            if (esInversion || g.a_cuenta_impuesto || esAjena(p)) {
              m.movimientos = r2(m.movimientos + parte);
              const clave = esInversion ? "inversiones" : g.a_cuenta_impuesto ? "a_cuenta" : "movimientos";
              if (cuenta(t.fecha)) fueraDelResultado[clave] = r2(fueraDelResultado[clave] + parte);
              continue;
            }
            // Lo que una factura deja en la oficina va con su rubro y es de
            // la oficina, no de la obra donde se cargó.
            const info = p.rubro_flujo_id ? rubroDe({ rubro_flujo_id: p.rubro_flujo_id, tipo: g.tipo, subtipo: g.subtipo, categoria: g.categoria }, porId, false) : rubroDe(g, porId, false);
            m.egresos = r2(m.egresos + parte);
            if (cuenta(t.fecha)) {
              acumular(porRubro, info.nombre, parte);
              acumular(porCategoria, info.categoria, parte);
              acumular(porProveedor, g.proveedor, parte);
              acumular(porObra, p.oficina ? "Oficina (sin obra)" : (nombreObra.get(Number(p.obra_id)) || g.obra?.nombre || "Sin obra"), parte);
            }
          }
        }
      }

      // Los gastos de la oficina son de la empresa entera: no se prorratean
      // acá. Prorratearlos tendría sentido mirando una obra sola, y filtrando
      // por obra el informe deja de ser el de la empresa.
      if (!obraId) {
        const admin = await GastoAdministrativo.findAll({ include: [{ model: Cheque, as: "cheques" }] });
        const contadoAdmin = await partesContadoPorComprobante("gasto_admin_id", admin.map((g) => g.id));
        // Lo que un gasto de oficina con cheques haya quedado debiendo y se pagó después.
        const posterioresAdmin = await pagosPosterioresPorGasto(admin.map((g) => g.id), undefined, "gasto_admin_id");
        // Las facturas de la oficina con rubro propio abren el gasto en su
        // rubro; el resto va con el del gasto, entero, como siempre.
        const { porAdmin: facturasRubroAdmin } = await facturasConRubro({ adminIds: admin.map((g) => g.id) });
        const repartosAdmin = await repartosPorGastoAdmin(admin.map((g) => g.id));
        for (const g of admin) {
          const esInversion = g.categoria === "inversiones";
          // Lo pagado por cuenta de otra empresa (Seguros: el empleado de MDF en
          // el pago de Falube a Sura) no es costo nuestro: es un crédito, y va a
          // movimientos como en los gastos de obra.
          const filas = repartosAdmin.get(g.id) || [];
          // Lo que se llevó un socio (su retiro en especie), igual.
          const abrir = facturasRubroAdmin.has(g.id) || filas.some((f) => esAjena(f));
          const todas = abrir ? porcionesConRubro(g, filas, facturasRubroAdmin.get(g.id), true) : null;
          const deOtraEmpresa = todas ? todas.filter((p) => esAjena(p)).reduce((s, p) => s + p.porcion, 0) : 0;
          const partes = todas
            ? todas.filter((p) => !esAjena(p)).map((p) => ({
                porcion: p.porcion,
                info: p.rubro_flujo_id ? rubroDe({ rubro_flujo_id: p.rubro_flujo_id, tipo: g.tipo, subtipo: g.subtipo, categoria: g.categoria }, porId, true) : rubroDe(g, porId, true),
              }))
            : [{ porcion: 1, info: rubroDe(g, porId, true) }];
          for (const t of tramosDeCosto(g, contadoAdmin, posterioresAdmin)) {
            if (!enElAnio(t.fecha)) continue;
            const m = meses[mesDe(t.fecha) - 1];
            if (esInversion || g.a_cuenta_impuesto) {
              m.movimientos = r2(m.movimientos + t.importe);
              const clave = esInversion ? "inversiones" : "a_cuenta";
              if (cuenta(t.fecha)) fueraDelResultado[clave] = r2(fueraDelResultado[clave] + t.importe);
              continue;
            }
            const otra = r2(t.importe * deOtraEmpresa);
            if (otra) {
              m.movimientos = r2(m.movimientos + otra);
              if (cuenta(t.fecha)) fueraDelResultado.movimientos = r2(fueraDelResultado.movimientos + otra);
            }
            const propio = r2(t.importe - otra);
            m.egresos = r2(m.egresos + propio);
            if (cuenta(t.fecha)) {
              for (const p of partes) {
                const parte = r2(t.importe * p.porcion);
                acumular(porRubro, p.info.nombre, parte);
                acumular(porCategoria, p.info.categoria, parte);
              }
              acumular(porProveedor, g.proveedor, propio);
              acumular(porObra, "Oficina (sin obra)", propio);
            }
          }
        }
      }

      // La depreciación de los bienes de uso: la compra no fue costo, el
      // desgaste sí. Sin esto, una máquina de este año no aparecería nunca.
      const dep = await depreciacionGlobalPorMes({ fecha_desde: desde, fecha_hasta: hasta, obraId });
      for (const [clave, monto] of Object.entries(dep.porMes)) {
        const fecha = finDeMes(clave);
        if (!enElAnio(fecha)) continue;
        meses[mesDe(fecha) - 1].egresos = r2(meses[mesDe(fecha) - 1].egresos + monto);
        if (cuenta(fecha)) {
          acumular(porRubro, "Depreciación de bienes de uso", monto);
          acumular(porCategoria, "equipos", monto);
        }
      }
    }

    // ── INGRESOS ───────────────────────────────────────────────────────
    // Lo que entra por obra: el anticipo cuando se cobra, y cada certificado.
    // Los préstamos de otras empresas NO están acá a propósito.
    const obras = obraId ? [obra] : await Obra.findAll();
    const certificados = await Certificado.findAll({
      where: obraId ? { obra_id: obraId } : {},
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
    });
    let anticipos = 0, certCobrados = 0, certPendientes = 0;

    // El anticipo entra por lo que se cargó como cobrado, en la fecha de cada
    // cobro. Antes se calculaba (40% / 20% del contrato) y se daba por cobrado
    // en una fecha que muchas veces había puesto una migración: así aparecieron
    // $638 millones en el Jardín N° 12 que nadie había cargado. Cuenta lo
    // cargado, tal cual: no se compara contra ningún porcentaje del contrato.
    const cobrosAnticipo = await cobrosDeAnticipo(obras.map((o) => o.id));
    for (const o of obras) {
      const a = resumenAnticipo(cobrosAnticipo.get(o.id) || []);
      for (const c of a.cobros) {
        if (!enElAnio(c.fecha_cobro)) continue;
        meses[mesDe(c.fecha_cobro) - 1].ingresos = r2(meses[mesDe(c.fecha_cobro) - 1].ingresos + c.monto);
        // Con un mes elegido, el detalle es de ese mes: si no, restado del
        // ingreso del mes podía dar negativo.
        if (cuenta(c.fecha_cobro)) {
          anticipos = r2(anticipos + c.monto);
          acumular(ingresosPorObra, o.nombre, c.monto);
        }
      }
    }

    for (const c of certificados) {
      // El monto cargado ya es el neto final: acá no se recalcula nada.
      const neto = Number(c.monto);
      // Caja: entra el día que se cobra, y si no se cobró no entró. Devengado:
      // corresponde al mes en que se presentó, cobrado o no.
      const fecha = criterio === "caja"
        ? (c.estado === "cobrado" ? c.fecha_cobro || unMesDespues(c.fecha_presentacion) : null)
        : c.fecha_presentacion;
      if (c.estado === "cobrado") certCobrados = r2(certCobrados + neto); else certPendientes = r2(certPendientes + neto);
      if (!fecha || !enElAnio(fecha)) continue;
      meses[mesDe(fecha) - 1].ingresos = r2(meses[mesDe(fecha) - 1].ingresos + neto);
      if (cuenta(fecha)) acumular(ingresosPorObra, c.obra?.nombre || "Sin obra", neto);
    }

    // Lo cobrado sin obra asignada (utils/cobrosSinImputar.js). En caja entró
    // el día del cobro, como en el flujo. En devengado no cuenta hasta que se
    // imputa: si el certificado ya estaba cargado como presentado, contaría dos
    // veces; si no, aparece en el mes que se presentó cuando se lo cargue.
    let cobrosSinObra = 0;
    if (!obraId) {
      for (const c of (await cobrosConSaldo({ desde, hasta })).filter((x) => x.saldo > 0.005)) {
        if (criterio === "caja") {
          meses[mesDe(c.fecha) - 1].ingresos = r2(meses[mesDe(c.fecha) - 1].ingresos + c.saldo);
          if (cuenta(c.fecha)) acumular(ingresosPorObra, "Sin obra asignada", c.saldo);
        }
        if (cuenta(c.fecha)) cobrosSinObra = r2(cobrosSinObra + c.saldo);
      }
      if (cobrosSinObra > 0) {
        advertencias.push(criterio === "caja"
          ? `Hay $${cobrosSinObra.toLocaleString("es-AR")} cobrados sin obra asignada: entraron a la caja pero no se sabe de qué obra son. Se imputan en Ingresos → Cobros sin obra asignada.`
          : `Hay $${cobrosSinObra.toLocaleString("es-AR")} cobrados sin obra asignada que no están en el devengado: cuentan cuando se imputan a su certificado (Ingresos → Cobros sin obra asignada).`);
      }
    }

    // Los recuperos que no son de una obra (el banco que devuelve comisiones)
    // entran en su fecha, en los dos criterios: no hay comprobante que
    // devengar. En caja ya vinieron con las lineas del flujo.
    if (criterio !== "caja" && !obraId) {
      const recuperos = await MovimientoFondos.findAll({
        where: { fecha: { [Op.between]: [desde, hasta] }, sentido: "entrada" },
        include: [{ model: RubroFlujo, as: "rubro" }],
      });
      for (const mv of recuperos) {
        if (mv.rubro?.naturaleza !== "ingreso") continue;
        const entro = r2(Number(mv.importe));
        meses[mesDe(mv.fecha) - 1].ingresos = r2(meses[mesDe(mv.fecha) - 1].ingresos + entro);
        if (cuenta(mv.fecha)) acumular(ingresosPorObra, RECUPEROS, entro);
      }
      // Lo que un proveedor devolvió del saldo a favor (utils/saldoAFavor.js).
      for (const u of await UsoSaldoAFavor.findAll({ where: { tipo: "devuelto", fecha: { [Op.between]: [desde, hasta] } } })) {
        const entro = r2(Number(u.importe));
        meses[mesDe(u.fecha) - 1].ingresos = r2(meses[mesDe(u.fecha) - 1].ingresos + entro);
        if (cuenta(u.fecha)) acumular(ingresosPorObra, RECUPEROS, entro);
      }
      // Los intereses de las inversiones (plazo fijo, FCI…), en el mes en que
      // se devengan (utils/inversiones.js → resultadoPorMes). En pesos.
      const invsEnPesos = await InversionFinanciera.findAll({ where: { moneda: "ARS" } });
      const rescatesInv = await rescatesPorInversion(invsEnPesos.map((i) => i.id));
      for (const inv of invsEnPesos) {
        for (const [mes, importe] of Object.entries(resultadoPorMes(inv, hoyArgentina(), rescatesInv.get(inv.id)))) {
          const fecha = `${mes}-01`;
          if (!enElAnio(fecha) || !importe) continue;
          const m = meses[mesDe(fecha) - 1];
          if (importe > 0) {
            m.ingresos = r2(m.ingresos + importe);
            if (cuenta(fecha)) acumular(ingresosPorObra, "Intereses ganados", importe);
          } else {
            m.egresos = r2(m.egresos - importe);
            if (cuenta(fecha)) {
              acumular(porRubro, "Pérdida de inversiones", -importe);
              acumular(porCategoria, "administrativos_financieros", -importe);
              acumular(porObra, "Oficina (sin obra)", -importe);
            }
          }
        }
      }
      // Los intereses de los préstamos con otras empresas, en el mes en que se
      // cumplieron (utils/interesesPrestamos.js): el que nos deben es
      // ingreso; el que debemos, gasto financiero. En caja entran al cobrarlos
      // o pagarlos, con las líneas del flujo.
      const intereses = await ObligacionRelacionada.findAll({
        where: { interes_de_id: { [Op.ne]: null }, moneda: "ARS", fecha: { [Op.between]: [desde, hasta] } },
      });
      for (const o of intereses) {
        const imp = r2(Number(o.importe));
        const m = meses[mesDe(o.fecha) - 1];
        if (o.sentido === "nos_deben") {
          m.ingresos = r2(m.ingresos + imp);
          if (cuenta(o.fecha)) acumular(ingresosPorObra, RECUPEROS, imp);
        } else {
          m.egresos = r2(m.egresos + imp);
          if (cuenta(o.fecha)) {
            acumular(porRubro, "Intereses de préstamos", imp);
            acumular(porCategoria, "administrativos_financieros", imp);
            acumular(porObra, "Oficina (sin obra)", imp);
          }
        }
      }
    }

    if (criterio === "caja" && certPendientes > 0) {
      advertencias.push(
        `$${certPendientes.toLocaleString("es-AR")} en certificados presentados y todavía no cobrados no figuran acá: ` +
        `este informe es de caja. En criterio devengado se ven en el mes en que se presentaron.`
      );
    }

    // ── LA SERIE: resultado del mes, acumulado y saldo de caja ──────────
    // El saldo de caja es la plata: arranca del saldo inicial del año y suma
    // TODO lo que entró y salió, sea resultado o no (cobros, gastos, préstamos,
    // devoluciones, socios). El resultado, en cambio, solo cobros menos gastos.
    //
    // El saldo inicial, si está cargado, es el dato real (lo que había en caja
    // y bancos al 1 de enero). Si no, se calcula con lo cargado de los años
    // anteriores, y el informe avisa que es un cálculo.
    let arrastre = 0;
    let origenSaldoInicial = null;
    if (criterio === "caja") {
      // La misma cuenta que el flujo de caja del mes (utils/saldoCaja.js): los
      // dos tienen que decir con cuánto arrancó cada mes.
      const inicial = await saldoInicialDelAnio(anio, { obraId });
      arrastre = inicial.importe;
      origenSaldoInicial = inicial.origen;
      if (inicial.origen === "calculado") {
        if (!obraId) {
          advertencias.push(
            `No hay saldo de caja cargado al 1 de enero de ${anio}: se calculó con lo cargado en años anteriores ` +
            `(${arrastre.toLocaleString("es-AR")}). Si no coincide con los bancos, cargalo arriba y el saldo de todo el año se corrige.`
          );
        }
      }
    }

    let accI = 0, accE = 0, saldo = arrastre;
    const serie = meses.map((m) => {
      accI = r2(accI + m.ingresos);
      accE = r2(accE + m.egresos);
      const resultado = r2(m.ingresos - m.egresos);
      const saldo_inicial = saldo;
      saldo = r2(saldo + resultado - (criterio === "caja" ? m.movimientos : 0));
      return {
        ...m,
        resultado,
        ingresos_acum: accI,
        egresos_acum: accE,
        resultado_acum: r2(accI - accE),
        saldo_inicial,
        saldo_final: saldo,
      };
    });

    // Con un mes elegido, los totales de arriba son los de ese mes: si
    // mostraran el ano, el numero grande no se podria comparar con nada.
    const delMes = mesFiltro ? serie[mesFiltro - 1] : null;
    const totales = delMes
      ? {
          ingresos: delMes.ingresos,
          egresos: delMes.egresos,
          resultado: delMes.resultado,
          margen_pct: delMes.ingresos > 0 ? r2((delMes.resultado / delMes.ingresos) * 100) : 0,
          saldo_inicial: delMes.saldo_inicial,
          saldo_inicial_origen: origenSaldoInicial,
          saldo_final: delMes.saldo_final,
          entradas_mov: delMes.entradas_mov,
          salidas_mov: delMes.salidas_mov,
        }
      : {
          ingresos: accI,
          egresos: accE,
          resultado: r2(accI - accE),
          margen_pct: accI > 0 ? r2(((accI - accE) / accI) * 100) : 0,
          saldo_inicial: arrastre,
          saldo_inicial_origen: origenSaldoInicial,
          saldo_final: saldo,
          entradas_mov: r2(serie.reduce((s, m) => s + m.entradas_mov, 0)),
          salidas_mov: r2(serie.reduce((s, m) => s + m.salidas_mov, 0)),
        };

    // De ese saldo, lo que tiene cada socio en su caja al cierre (utils/cajas.js):
    // plata de la empresa que no salió todavía. Solo en caja y de la empresa entera.
    if (criterio === "caja" && !obraId) {
      const p2 = (n) => String(n).padStart(2, "0");
      const desdeC = mesFiltro ? `${anio}-${p2(mesFiltro)}-01` : `${anio}-01-01`;
      const hastaC = mesFiltro ? new Date(Date.UTC(anio, mesFiltro, 0)).toISOString().slice(0, 10) : `${anio}-12-31`;
      totales.en_cajas = (await resumenDeCajas({ desde: desdeC, hasta: hastaC }))
        .filter((c) => Math.abs(c.al_cierre) > 0.005).map((c) => ({ id: c.id, nombre: c.nombre, al_cierre: c.al_cierre }));
    }

    const rankRubros = ranking(porRubro);
    const rankProveedores = ranking(porProveedor, 10);

    res.json({
      anio, criterio, mes: mesFiltro,
      criterio_texto: criterio === "caja"
        ? "Criterio caja: cuándo se movió la plata. Los cheques cuentan cuando se debitan y los certificados cuando se cobran."
        : "Criterio devengado: a qué mes corresponde. Los cheques cuentan en su vencimiento y los certificados cuando se presentan.",
      obra: obra ? { id: obra.id, nombre: obra.nombre } : null,
      meses: serie,
      totales,
      ingresos_detalle: {
        anticipos,
        certificados_cobrados: certCobrados,
        certificados_pendientes: certPendientes,
        cobros_sin_obra: cobrosSinObra,
      },
      // Sale plata (o entra) pero no es resultado: préstamos y devoluciones con
      // otras empresas, retiros y aportes de socios, inversiones y retenciones.
      fuera_del_resultado: fueraDelResultado,
      egresos_por_rubro: rankRubros.items,
      egresos_otros_rubros: rankRubros.otros,
      egresos_por_categoria: CATEGORIAS_FLUJO
        .map((c) => ({ categoria: c, nombre: NOMBRE_CATEGORIA[c], total: porCategoria.get(c) || 0 }))
        .filter((c) => c.total !== 0),
      egresos_por_obra: ranking(porObra).items,
      proveedores: rankProveedores.items,
      proveedores_otros: rankProveedores.otros,
      ingresos_por_obra: ranking(ingresosPorObra).items,
      advertencias,
    });
  } catch (e) {
    console.error("Error armando el informe anual:", e);
    res.status(500).json({ error: "Error al armar el informe anual" });
  }
});

// ── El saldo de caja al 1 de enero ──────────────────────────────────────
// GET /api/informes/saldo-inicial?anio=2026
router.get("/saldo-inicial", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const anio = Number(req.query.anio);
    if (!Number.isInteger(anio)) return res.status(400).json({ error: "El año va como AAAA." });
    const s = await SaldoInicialCaja.findOne({ where: { anio } });
    res.json(s ? { anio, importe: Number(s.importe), observaciones: s.observaciones } : { anio, importe: null });
  } catch (e) {
    console.error("Error leyendo el saldo inicial:", e);
    res.status(500).json({ error: "Error al leer el saldo inicial" });
  }
});

// PUT /api/informes/saldo-inicial  { anio, importe, observaciones }
// Solo administración: cambiarlo mueve el saldo de caja de todo el año.
router.put("/saldo-inicial", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const anio = Number(req.body.anio);
    const importe = Number(req.body.importe);
    if (!validar(res, [
      [Number.isInteger(anio) && anio >= 2000 && anio <= 2100, "El año va como AAAA."],
      [req.body.importe !== "" && req.body.importe !== null && Number.isFinite(importe), "El saldo tiene que ser un número (puede ser negativo, si la cuenta estaba en descubierto)."],
    ])) return;
    const datos = { anio, importe: r2(importe), observaciones: req.body.observaciones || null, creado_por_id: req.user?.id ?? null };
    const previo = await SaldoInicialCaja.findOne({ where: { anio } });
    if (previo) await previo.update(datos); else await SaldoInicialCaja.create(datos);
    res.json({ anio, importe: datos.importe });
  } catch (e) {
    console.error("Error guardando el saldo inicial:", e);
    res.status(500).json({ error: "Error al guardar el saldo inicial" });
  }
});

// Los años que tienen algo cargado, para el selector del informe. Sale de las
// fechas de verdad: un año vacío no se ofrece.
router.get("/anios", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const anios = new Set();
    const sumar = (f) => { if (f) anios.add(Number(String(f).slice(0, 4))); };
    (await Gasto.findAll({ attributes: ["fecha"], raw: true })).forEach((g) => sumar(g.fecha));
    (await GastoAdministrativo.findAll({ attributes: ["fecha"], raw: true })).forEach((g) => sumar(g.fecha));
    (await Certificado.findAll({ attributes: ["fecha_presentacion"], raw: true })).forEach((c) => sumar(c.fecha_presentacion));
    const hoy = new Date().getFullYear();
    anios.add(hoy);
    res.json({ anios: [...anios].filter((a) => a >= 2000 && a <= 2100).sort((a, b) => b - a) });
  } catch (e) {
    console.error("Error obteniendo los años:", e);
    res.status(500).json({ error: "Error al obtener los años" });
  }
});

export default router;
