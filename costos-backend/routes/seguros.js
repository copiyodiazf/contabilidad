// Seguros y pólizas de caución: pagar y después repartir entre las obras
// (pedido de la contadora de Falube, 01/12/2026).
//
// El seguro del personal se le paga todo junto a la misma aseguradora (Sura):
// una transferencia por todos los obreros de todas las obras, más los de la
// oficina, el galpón y los supervisores. Ella partía esa transferencia en un
// gasto por obra, cada uno con su propio pago, y el banco mostraba uno y el
// sistema cuatro (hubo que cargar un gasto de $0,01 por redondeo). Con las
// pólizas de caución pasa lo mismo: la aseguradora (Alba) cobra juntas las de
// varias obras, y en Falube esos pagos quedaban enteros en la oficina
// ("Gastos de certificado"), aunque la caución es costo de la obra que garantiza.
// Las contadoras pidieron el mismo tratamiento para las dos (01/12/2026).
//
// El pago es UN gasto de oficina, con su rubro y su pago tal como salió del
// banco. Se carga con el formulario de siempre (cheques, transferencia,
// comprobantes), marcado `reparto_pendiente`. Cuando se sabe cuánto es de cada
// obra se reparte acá: cada obra se lleva su parte directo y lo que no va a
// ninguna queda en la oficina, que se prorratea como siempre
// (utils/repartoGasto.js, guardarRepartoDirecto). La caja y el banco no
// cambian: solo dice de quién es el costo.
//
//   GET  /api/seguros?tipo=seguros|caucion  → rubros, pagos y obras de ese tipo
// Una parte puede ir a OTRA EMPRESA (`cuenta_relacionada_id`): en Falube el
// seguro de un empleado de MDF va en el mismo pago a Sura. No es costo de
// Falube: queda como lo que MDF le debe, en Deudas y créditos.
//
//   POST /api/seguros/:id/repartir          { partes: [{ obra_id | cuenta_relacionada_id, importe }] }  (el primer reparto)
//   PUT  /api/seguros/:id/reparto           { partes }                          (corregirlo: pide motivo)
//     o por cantidad de personas: { por_personas: true, partes: [{ obra_id, personas }], personas_oficina }
//
// LA NÓMINA DEL MES (pedido de Aylen, Falube, 14/12/2026): en un mes hay varios
// pagos porque se van sumando obreros. Se ven juntos y se reparten juntos, cada
// uno con cuántas personas cubre en cada obra (guardadas en gasto_obras.personas).
//   POST|PUT /api/seguros/nomina            { pagos: [{ id, partes, personas_oficina }] }
//
// FACTURA POR FACTURA (pedido de las contadoras, 03/12/2026). Las facturas de
// caución llegan en lote, una por póliza, y cada una es de una obra y de uno de
// cuatro tipos (utils/polizas.js). Se cargan como las facturas del pago, cada
// una a su obra (el reparto por factura de siempre, utils/repartoGasto.js), con
// los datos de su póliza. Con eso la solapa de caución muestra:
//   - las facturas del período, con su póliza, endoso, vigencia y obra;
//   - las pólizas: la última factura de cada una dice hasta cuándo está cubierta;
//   GET  /api/seguros/polizas               → las pólizas conocidas (para completar el próximo lote)
//
//   DELETE /api/seguros/:id                 → borra un pago de caución para cargarlo
//     de nuevo como lote (Falube, 04/12/2026). Pide motivo. Sus cheques no se
//     borran: quedan sin gasto y el lote nuevo los toma (utils/borrarGastoAdmin.js).

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import GastoObra from "../models/GastoObra.js";
import RubroFlujo from "../models/RubroFlujo.js";
import Obra from "../models/Obra.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import FacturaGasto from "../models/FacturaGasto.js";
import Gasto from "../models/Gasto.js";
import Cheque from "../models/Cheque.js";
import { borrarGastoAdmin, chequeReutilizable } from "../utils/borrarGastoAdmin.js";
import { responderSiSaldoAFavor } from "../utils/saldoAFavor.js";
import { responderSiDeudaConDevoluciones } from "../utils/deudaConDevoluciones.js";
import { NOMBRE_TIPO_POLIZA } from "../utils/polizas.js";
import { hoyArgentina } from "../utils/fechas.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { validarRepartoDirecto, guardarRepartoDirecto, responderSiReparto, repartirPorPersonas } from "../utils/repartoGasto.js";

const router = express.Router();
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

// Un rubro de póliza de caución: "POLIZA DE CAUCION", "POLIZAS DE OBRAS EN
// CURSO / TERMINADAS" (Falube), "POLIZA DE SEGURO DE CAUCION" (MDF).
export function esRubroDeCaucion(r) {
  const n = String(r?.nombre || "");
  return r?.subtipo === "caucion" || /CAUCI|P[OÓ]LIZA/i.test(n);
}
// Un rubro de seguro: el seguro del personal, de vida, de los obreros.
export function esRubroDeSeguro(r) {
  const n = String(r?.nombre || "");
  if (esRubroDeCaucion(r) || /SEGURIDAD/i.test(n)) return false;
  return r?.subtipo === "seguros" || /\bSEGURO/i.test(n);
}
// La aseguradora de caución, aunque el pago esté en otro rubro: en Falube los
// pagos grandes a Alba Caución están en "GASTOS DE CERTIFICADO".
const esAseguradoraDeCaucion = (proveedor) => /CAUCI/i.test(String(proveedor || ""));
const TIPOS = ["seguros", "caucion"];

async function rubrosPorTipo() {
  const todos = await RubroFlujo.findAll({ order: [["nombre", "ASC"]] });
  // Los lotes de pólizas (un gasto con facturas que dicen su póliza) son caución
  // aunque estén en otro rubro: la contadora de Falube los lleva en GASTOS DE
  // CERTIFICADO (24/12/2026).
  const conPoliza = await FacturaGasto.findAll({
    where: { poliza_tipo: { [Op.ne]: null }, gasto_admin_id: { [Op.ne]: null } }, attributes: ["gasto_admin_id"], group: ["gasto_admin_id"], raw: true,
  });
  return { todos, seguros: todos.filter(esRubroDeSeguro), caucion: todos.filter(esRubroDeCaucion), lotes: new Set(conPoliza.map((f) => Number(f.gasto_admin_id))) };
}

// Los rubros para elegir en la solapa. En caución van también los que ya tienen
// lotes, y se cuentan los lotes de siempre: así el próximo lote propone el rubro
// en que se vienen cargando, aunque el período que se mira esté vacío.
async function rubrosParaElegir(tipo, rubros, pagos) {
  const enPeriodo = (id) => pagos.filter((p) => p.rubro_flujo_id === id).length;
  if (tipo !== "caucion" || !rubros.lotes.size) return rubros[tipo].map((r) => ({ id: r.id, nombre: r.nombre, usos: enPeriodo(r.id) }));
  const lotes = await GastoAdministrativo.findAll({ where: { id: { [Op.in]: [...rubros.lotes] } }, attributes: ["rubro_flujo_id"], raw: true });
  const deLotes = (id) => lotes.filter((g) => Number(g.rubro_flujo_id) === id).length;
  const propios = new Set(rubros.caucion.map((r) => r.id));
  return rubros.todos.filter((r) => propios.has(r.id) || deLotes(r.id) > 0)
    .map((r) => ({ id: r.id, nombre: r.nombre, usos: lotes.length ? deLotes(r.id) : enPeriodo(r.id) }));
}

// De qué tipo es un pago: un lote de pólizas es caución; si no, por su rubro; si el rubro no lo dice, una aseguradora
// de caución es caución, y un pago marcado para repartir es un seguro. null: ninguno.
function tipoDe(g, rubros) {
  const id = g.rubro_flujo_id;
  if (rubros.lotes.has(g.id)) return "caucion";
  if (rubros.caucion.some((r) => r.id === id)) return "caucion";
  if (rubros.seguros.some((r) => r.id === id)) return "seguros";
  if (esAseguradoraDeCaucion(g.proveedor)) return "caucion";
  return g.reparto_pendiente ? "seguros" : null;
}

// Cómo quedó repartido un pago: lo de cada obra, lo de otra empresa (pagado
// por cuenta de ella: queda como crédito), lo de la oficina y si el reparto es
// por factura (ese se cambia desde el gasto, no desde acá).
function estadoDelReparto(g, filas, obras, cuentas) {
  const monto = r2(g.monto);
  const partes = (filas || []).map((f) => ({
    ...(f.cuenta_relacionada_id
      ? { cuenta_relacionada_id: f.cuenta_relacionada_id, empresa: cuentas.get(Number(f.cuenta_relacionada_id)) || "Otra empresa" }
      : { obra_id: f.obra_id, obra: obras.get(Number(f.obra_id)) || `Obra ${f.obra_id}` }),
    importe: r2(f.importe),
    personas: f.personas ?? null,
  }));
  const asignado = r2(partes.reduce((s, p) => s + p.importe, 0));
  return {
    partes,
    // Repartido por cantidad de personas (la nómina del mes, 14/12/2026): las de
    // la oficina; las de cada obra van en su parte.
    personas_oficina: g.personas_oficina ?? null,
    por_personas: g.personas_oficina != null || partes.some((p) => p.personas != null),
    a_obras: r2(partes.filter((p) => p.obra_id).reduce((s, p) => s + p.importe, 0)),
    a_otras_empresas: r2(partes.filter((p) => p.cuenta_relacionada_id).reduce((s, p) => s + p.importe, 0)),
    en_oficina: r2(Math.max(0, monto - asignado)),
    por_factura: (filas || []).some((f) => f.factura_gasto_id != null),
    se_pasa: asignado > monto + 0.01,
  };
}
const nombresDeCuentas = async () => new Map((await CuentaRelacionada.findAll({ attributes: ["id", "nombre"] })).map((c) => [c.id, c.nombre]));

// ── Factura por factura (03/12/2026) ─────────────────────────────────────
// Las facturas que traen póliza de caución, de un pago de la oficina o de un
// gasto de obra, con a dónde fue cada una: entera a una obra, partida entre
// obras, o a la oficina (una oferta de una licitación que todavía no es obra).
async function facturasConPoliza(nombreObra) {
  const filas = await FacturaGasto.findAll({
    where: { poliza_tipo: { [Op.ne]: null } },
    include: [
      { model: GastoAdministrativo, as: "gastoAdmin", required: false, attributes: ["id", "fecha", "proveedor", "descripcion"] },
      { model: Gasto, as: "gasto", required: false, attributes: ["id", "fecha", "proveedor", "descripcion", "obra_id"] },
    ],
    order: [["fecha", "DESC"], ["id", "DESC"]],
  });
  // Las de un gasto borrado no cuentan (el include no lo trae: está en la papelera).
  const vivas = filas.filter((f) => f.gastoAdmin || f.gasto);
  const ids = vivas.map((f) => f.id);
  const reparto = ids.length ? await GastoObra.findAll({ where: { factura_gasto_id: { [Op.in]: ids } } }) : [];
  const partesDe = new Map();
  for (const r of reparto) {
    if (!r.obra_id) continue;
    const l = partesDe.get(r.factura_gasto_id) || [];
    l.push({ obra_id: r.obra_id, obra: nombreObra.get(Number(r.obra_id)) || `Obra ${r.obra_id}`, importe: r2(Math.abs(Number(r.importe))) });
    partesDe.set(r.factura_gasto_id, l);
  }
  return vivas.map((f) => {
    const signo = f.clase === "nota_credito" ? -1 : 1;
    const total = r2(Number(f.monto_total));
    let obras = partesDe.get(f.id) || [];
    // Un gasto de obra sin reparto: la factura es de la obra del gasto.
    if (!obras.length && f.gasto?.obra_id && !f.oficina) {
      obras = [{ obra_id: f.gasto.obra_id, obra: nombreObra.get(Number(f.gasto.obra_id)) || `Obra ${f.gasto.obra_id}`, importe: total }];
    }
    const aObras = r2(obras.reduce((s, o) => s + o.importe, 0));
    const duenio = f.gastoAdmin || f.gasto;
    return {
      id: f.id,
      gasto_admin_id: f.gasto_admin_id, gasto_id: f.gasto_id,
      fecha: f.fecha || duenio.fecha,
      clase: f.clase, nro_comprobante: f.nro_comprobante,
      proveedor: duenio.proveedor || null,
      monto_total: r2(signo * total),
      neto_gravado: f.neto_gravado == null ? null : r2(signo * Number(f.neto_gravado)),
      iva: r2(signo * Number(f.iva || 0)),
      no_gravado: r2(signo * Number(f.no_gravado || 0)),
      tipo: f.poliza_tipo, tipo_nombre: NOMBRE_TIPO_POLIZA[f.poliza_tipo] || f.poliza_tipo,
      numero: f.poliza_numero, endoso: f.poliza_endoso,
      desde: f.poliza_desde, hasta: f.poliza_hasta,
      suma_asegurada: f.poliza_suma_asegurada == null ? null : r2(f.poliza_suma_asegurada),
      obras,
      en_oficina: r2(Math.max(0, total - aObras)),
    };
  });
}

const sumarDias = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const numeroDeEndoso = (e) => (/^\d+$/.test(String(e || "")) ? Number(e) : -1);

// Cada póliza con lo que dice su última factura: de qué obra es, el último
// endoso y hasta cuándo está cubierta. Una póliza no vence sola: se refactura
// cada período hasta que se devuelve el original, así que "cubierta hasta" ya
// pasada quiere decir que falta cargar (o que llegue) la factura siguiente.
function polizasDe(facturas, hoy = hoyArgentina()) {
  const grupos = new Map();
  for (const f of facturas) {
    const clave = f.numero || `sin-numero-${f.id}`;
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(f);
  }
  const porVencer = sumarDias(hoy, 30);
  return [...grupos.values()].map((fs) => {
    // La última: la de vigencia más larga; a igual vigencia, el endoso más alto.
    const orden = [...fs].sort((a, b) => String(b.hasta || "").localeCompare(String(a.hasta || ""))
      || numeroDeEndoso(b.endoso) - numeroDeEndoso(a.endoso) || String(b.fecha).localeCompare(String(a.fecha)) || b.id - a.id);
    const u = orden[0];
    const hasta = u.hasta || null;
    const estado = !hasta ? "sin_vigencia" : hasta < hoy ? "vencida" : hasta <= porVencer ? "por_vencer" : "al_dia";
    const obra = u.obras[0] || null;
    return {
      numero: u.numero, tipo: u.tipo, tipo_nombre: u.tipo_nombre, aseguradora: u.proveedor,
      obra_id: obra?.obra_id || null, obra: obra?.obra || null, en_oficina: !obra,
      ultimo_endoso: u.endoso, desde: u.desde, hasta, suma_asegurada: u.suma_asegurada,
      ultima_factura: { id: u.id, fecha: u.fecha, nro_comprobante: u.nro_comprobante, gasto_admin_id: u.gasto_admin_id, gasto_id: u.gasto_id },
      facturas: fs.length,
      facturado: r2(fs.reduce((s, f) => s + f.monto_total, 0)),
      estado,
    };
  }).sort((a, b) => ({ vencida: 0, por_vencer: 1, al_dia: 2, sin_vigencia: 3 }[a.estado] - { vencida: 0, por_vencer: 1, al_dia: 2, sin_vigencia: 3 }[b.estado])
    || String(a.hasta || "").localeCompare(String(b.hasta || "")) || String(a.obra || "").localeCompare(String(b.obra || "")));
}

// Las pólizas conocidas, para el próximo lote: al escribir el número en una
// factura nueva, la pantalla completa el tipo, la obra, la suma asegurada, el
// endoso siguiente y la vigencia que sigue.
router.get("/polizas", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const nombreObra = new Map((await Obra.findAll({ attributes: ["id", "nombre"] })).map((o) => [o.id, o.nombre]));
    res.json({ polizas: polizasDe(await facturasConPoliza(nombreObra)) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al traer las pólizas" });
  }
});

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const tipo = TIPOS.includes(req.query.tipo) ? req.query.tipo : "seguros";
    const rubros = await rubrosPorTipo();
    const ids = [...rubros.seguros, ...rubros.caucion].map((r) => r.id);
    const where = {
      [Op.or]: [
        { reparto_pendiente: true },
        { proveedor: { [Op.like]: "%cauci%" } },
        ...(rubros.lotes.size ? [{ id: { [Op.in]: [...rubros.lotes] } }] : []),
        ...(ids.length ? [{ rubro_flujo_id: { [Op.in]: ids } }] : []),
      ],
    };
    if (req.query.desde && req.query.hasta) where.fecha = { [Op.between]: [req.query.desde, req.query.hasta] };
    const gastos = await GastoAdministrativo.findAll({
      where, order: [["fecha", "DESC"], ["id", "DESC"]],
      include: [
        { model: GastoObra, as: "reparto", required: false },
        { model: Cheque, as: "cheques", required: false, separate: true, attributes: ["id", "gasto_admin_id", "numero", "banco", "importe", "estado", "origen"] },
      ],
    });
    const obras = await Obra.findAll({ attributes: ["id", "nombre", "activa"], order: [["nombre", "ASC"]] });
    const nombreObra = new Map(obras.map((o) => [o.id, o.nombre]));
    const cuentas = await CuentaRelacionada.findAll({ attributes: ["id", "nombre", "tipo", "activo"], order: [["nombre", "ASC"]] });
    const nombreCuenta = new Map(cuentas.map((c) => [c.id, c.nombre]));
    const nombreRubro = new Map((await RubroFlujo.findAll({ attributes: ["id", "nombre"] })).map((r) => [r.id, r.nombre]));
    const todos = gastos.map((g) => ({
      id: g.id, tipo: tipoDe(g, rubros), fecha: g.fecha, proveedor: g.proveedor, descripcion: g.descripcion, monto: r2(g.monto),
      rubro_flujo_id: g.rubro_flujo_id, rubro: nombreRubro.get(g.rubro_flujo_id) || null,
      periodo: g.periodo || null, forma_pago: g.forma_pago, reparto_pendiente: !!g.reparto_pendiente,
      // El mes que cubre, para la nómina: el período del pago si lo dice (el de
      // fin de octubre puede ser el de noviembre), si no el de su fecha.
      mes: mesDelPago(g),
      // Con qué se pagó: al borrarlo, los cheques reutilizables quedan sueltos.
      cheques: (g.cheques || []).map((c) => ({ numero: c.numero, banco: c.banco, importe: r2(c.importe), queda_suelto: chequeReutilizable(c) })),
      ...estadoDelReparto(g, g.reparto, nombreObra, nombreCuenta),
    })).filter((p) => p.tipo);
    const pagos = todos.filter((p) => p.tipo === tipo);
    // Caución: las facturas con póliza del período y las pólizas (de siempre).
    let caucion = {};
    if (tipo === "caucion") {
      const todas = await facturasConPoliza(nombreObra);
      const enRango = (f) => !(req.query.desde && req.query.hasta) || (String(f.fecha) >= req.query.desde && String(f.fecha) <= req.query.hasta);
      const porGasto = new Map();
      for (const f of todas) if (f.gasto_admin_id) porGasto.set(f.gasto_admin_id, (porGasto.get(f.gasto_admin_id) || 0) + 1);
      for (const p of pagos) p.facturas_poliza = porGasto.get(p.id) || 0;
      caucion = { facturas: todas.filter(enRango), polizas: polizasDe(todas) };
    }
    res.json({
      ...caucion,
      tipo,
      rubros: await rubrosParaElegir(tipo, rubros, pagos),
      pagos,
      pendientes: pagos.filter((p) => p.reparto_pendiente).length,
      // Para las solapas: cuántos faltan repartir de cada tipo.
      pendientes_por_tipo: Object.fromEntries(TIPOS.map((t) => [t, todos.filter((p) => p.tipo === t && p.reparto_pendiente).length])),
      obras: obras.map((o) => ({ id: o.id, nombre: o.nombre, activa: o.activa !== false })),
      // Las otras empresas (Deudas y créditos): lo que se paga por ellas queda como crédito.
      empresas: cuentas.filter((c) => c.activo !== false).map((c) => ({ id: c.id, nombre: c.nombre })),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al traer los seguros" });
  }
});

// ── Repartir un pago ──────────────────────────────────────────────────────
// Por importe (lo que va a cada obra) o por CANTIDAD DE PERSONAS: el seguro del
// personal vale lo mismo por persona, así que se dice cuántas hay en cada obra y
// en la oficina, y la cuenta la hace el servidor (repartirPorPersonas), con los
// centavos sin que sobre ni falte. Las personas quedan guardadas: la nómina del
// mes las muestra y se corrigen desde ahí.

const pesos = (n) => `$${Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fechaAR = (f) => String(f || "").slice(0, 10).split("-").reverse().join("/");
const mesDelPago = (g) => (/^\d{4}-\d{2}$/.test(String(g.periodo || "")) ? g.periodo : String(g.fecha || "").slice(0, 7));

// Lo que mandó la pantalla, listo para guardar: las partes con su importe y las
// personas de la oficina (null si es por importe), o el problema.
function partesDelPedido(cuerpo, monto) {
  const crudas = Array.isArray(cuerpo?.partes) ? cuerpo.partes : [];
  // Tal como vino: validarRepartoDirecto rechaza el renglón que dice obra y empresa a la vez.
  const destino = (p) => ({ obra_id: p?.obra_id, cuenta_relacionada_id: p?.cuenta_relacionada_id });
  if (!cuerpo?.por_personas) {
    // Un renglón vacío o en cero es "a esta obra no va nada".
    const partes = crudas.filter((p) => !(p?.importe === "" || p?.importe == null || Number(p.importe) === 0))
      .map((p) => ({ ...destino(p), importe: p.importe }));
    return { partes, personasOficina: null, problema: validarRepartoDirecto(partes, monto) };
  }
  const cantidad = (v) => (v === "" || v == null ? 0 : Number(v));
  const mal = (v) => !Number.isInteger(cantidad(v)) || cantidad(v) < 0 || cantidad(v) > 100000;
  if (crudas.some((p) => mal(p?.personas)) || mal(cuerpo.personas_oficina)) {
    return { problema: "La cantidad de personas va en números enteros, sin decimales." };
  }
  const conPersonas = crudas.filter((p) => cantidad(p?.personas) > 0);
  const personasOficina = cantidad(cuerpo.personas_oficina);
  const importes = repartirPorPersonas(monto, conPersonas.map((p, i) => ({ clave: String(i), n: cantidad(p.personas) })), personasOficina);
  if (!importes) return { problema: "Poné cuántas personas cubre en cada obra (o en la oficina)." };
  const partes = conPersonas.map((p, i) => ({ ...destino(p), personas: cantidad(p.personas), importe: importes[String(i)] }));
  return { partes, personasOficina, problema: validarRepartoDirecto(partes, monto) };
}

// Las obras y las empresas elegidas existen.
async function problemaDeDestinos(partes) {
  const ids = partes.filter((p) => !Number(p.cuenta_relacionada_id)).map((p) => Number(p.obra_id));
  const obras = new Set(ids.length ? (await Obra.findAll({ where: { id: { [Op.in]: ids } }, attributes: ["id"] })).map((o) => o.id) : []);
  if (ids.some((id) => !obras.has(id))) return "Una de las obras elegidas no existe.";
  const idsCuenta = partes.map((p) => Number(p.cuenta_relacionada_id)).filter(Boolean);
  const cuentasOk = new Set(idsCuenta.length ? (await CuentaRelacionada.findAll({ where: { id: { [Op.in]: idsCuenta } }, attributes: ["id"] })).map((c) => c.id) : []);
  if (idsCuenta.some((id) => !cuentasOk.has(id))) return "Una de las empresas elegidas no existe en Deudas y créditos.";
  return null;
}

// Por qué este pago no se reparte desde acá, o null.
function problemaDelPago(g, rubros, primero) {
  if (!tipoDe(g, rubros)) return { status: 400, message: "Ese gasto no es un seguro ni una póliza de caución: se reparte desde Gastos de la oficina." };
  if ((g.reparto || []).some((f) => f.factura_gasto_id != null)) {
    return { status: 409, message: "Este gasto está repartido factura por factura: el reparto se cambia desde el gasto (Gastos de la oficina)." };
  }
  if (primero && !g.reparto_pendiente) return { status: 409, message: "Este pago ya está repartido: para cambiarlo, corregí el reparto." };
  return null;
}

async function guardarReparto(g, { partes, personasOficina }, usuarioId, t) {
  // Cambia el costo de las obras en el mes del gasto: ese mes tiene que estar abierto.
  await verificarPeriodo(g.fecha, t, "el pago es de ese mes");
  await guardarRepartoDirecto({
    gastoAdminId: g.id, partes, fecha: g.fecha, descripcion: [g.proveedor, g.descripcion].filter(Boolean).join(" · "),
    usuarioId, transaction: t,
  });
  await g.update({ reparto_pendiente: false, reparto_multiple: false, personas_oficina: personasOficina }, { transaction: t });
}

async function estadosDe(gastos) {
  const filas = await GastoObra.findAll({ where: { gasto_admin_id: { [Op.in]: gastos.map((g) => g.id) } }, order: [["id", "ASC"]] });
  const nombres = new Map((await Obra.findAll({ attributes: ["id", "nombre"] })).map((o) => [o.id, o.nombre]));
  const cuentas = await nombresDeCuentas();
  return gastos.map((g) => ({
    id: g.id, reparto_pendiente: false,
    ...estadoDelReparto(g, filas.filter((f) => f.gasto_admin_id === g.id), nombres, cuentas),
  }));
}

async function repartir(req, res, { primero }) {
  try {
    const g = await GastoAdministrativo.findByPk(req.params.id, { include: [{ model: GastoObra, as: "reparto", required: false }] });
    if (!g) return res.status(404).json({ message: "El pago no existe." });
    const noVa = problemaDelPago(g, await rubrosPorTipo(), primero);
    if (noVa) return res.status(noVa.status).json({ message: noVa.message });
    const pedido = partesDelPedido(req.body, g.monto);
    if (pedido.problema) return res.status(400).json({ message: pedido.problema });
    const destinoMalo = await problemaDeDestinos(pedido.partes);
    if (destinoMalo) return res.status(400).json({ message: destinoMalo });

    await sequelize.transaction((t) => guardarReparto(g, pedido, req.user?.id, t));
    res.json((await estadosDe([g]))[0]);
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    if (responderSiReparto(res, e)) return;
    console.error(e);
    res.status(500).json({ message: "Error al repartir el pago" });
  }
}

router.post("/:id/repartir", authMiddleware, hasRole(["admin", "operator"]), (req, res) => repartir(req, res, { primero: true }));
router.put("/:id/reparto", authMiddleware, hasRole(["admin", "operator"]), (req, res) => repartir(req, res, { primero: false }));

// ── La nómina del mes (pedido de Aylen, Falube, 14/12/2026) ──────────────
// En un mes hay varios pagos a la aseguradora: el del mes y uno más cada vez
// que se suman obreros. La pantalla los muestra juntos, uno al lado del otro, y
// en cada uno se pone cuántas personas cubre en cada obra (y en la oficina).
// Se guardan todos juntos, cada uno con su propio reparto por personas.
//   POST /api/seguros/nomina   { pagos: [{ id, partes: [{ obra_id | cuenta_relacionada_id, personas }], personas_oficina }] }
//        (pagos sin repartir todavía)
//   PUT  /api/seguros/nomina   lo mismo, si alguno ya estaba repartido: es una corrección y pide motivo.
async function guardarNomina(req, res, { primero }) {
  try {
    const lista = Array.isArray(req.body?.pagos) ? req.body.pagos : [];
    if (!lista.length) return res.status(400).json({ message: "No hay ningún pago con personas para repartir." });
    const ids = lista.map((p) => Number(p?.id));
    if (ids.some((id) => !(id > 0)) || new Set(ids).size !== ids.length) {
      return res.status(400).json({ message: "La lista de pagos vino mal: cada pago tiene que ir una sola vez." });
    }
    const rubros = await rubrosPorTipo();
    const gastos = await GastoAdministrativo.findAll({ where: { id: { [Op.in]: ids } }, include: [{ model: GastoObra, as: "reparto", required: false }] });
    const porId = new Map(gastos.map((g) => [g.id, g]));
    const preparados = [];
    for (const item of lista) {
      const g = porId.get(Number(item.id));
      if (!g) return res.status(404).json({ message: "Uno de los pagos ya no existe: actualizá la pantalla." });
      const cual = `El pago del ${fechaAR(g.fecha)} (${pesos(g.monto)})`;
      if (tipoDe(g, rubros) !== "seguros") return res.status(400).json({ message: `${cual} no es un seguro del personal: se reparte por importe.` });
      const noVa = problemaDelPago(g, rubros, false);
      if (noVa) return res.status(noVa.status).json({ message: `${cual}: ${noVa.message}` });
      if (primero && !g.reparto_pendiente) {
        return res.status(409).json({ message: `${cual} ya estaba repartido: cambiarlo es una corrección y pide el motivo.` });
      }
      const pedido = partesDelPedido({ ...item, por_personas: true }, g.monto);
      if (pedido.problema) return res.status(400).json({ message: `${cual}: ${pedido.problema}` });
      const destinoMalo = await problemaDeDestinos(pedido.partes);
      if (destinoMalo) return res.status(400).json({ message: `${cual}: ${destinoMalo}` });
      preparados.push({ g, pedido });
    }
    await sequelize.transaction(async (t) => {
      for (const { g, pedido } of preparados) await guardarReparto(g, pedido, req.user?.id, t);
    });
    const n = preparados.length;
    res.json({
      message: `Nómina guardada: ${n === 1 ? "el pago quedó repartido" : `los ${n} pagos quedaron repartidos`} entre las obras.`,
      pagos: await estadosDe(preparados.map((x) => x.g)),
    });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    if (responderSiReparto(res, e)) return;
    console.error(e);
    res.status(500).json({ message: "Error al guardar la nómina" });
  }
}
router.post("/nomina", authMiddleware, hasRole(["admin", "operator"]), (req, res) => guardarNomina(req, res, { primero: true }));
router.put("/nomina", authMiddleware, hasRole(["admin", "operator"]), (req, res) => guardarNomina(req, res, { primero: false }));

// Borrar un pago de seguros o de caución, para volver a cargarlo bien. Los del
// personal se podían borrar solo desde Gastos de la oficina y la contadora no lo
// encontraba: había cargado una póliza como seguro del personal (MDF, 22/12/2026).
router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const g = await GastoAdministrativo.findByPk(req.params.id);
    if (!g) return res.status(404).json({ message: "El pago no existe." });
    if (!tipoDe(g, await rubrosPorTipo())) {
      return res.status(400).json({ message: "Ese gasto no es de seguros ni de pólizas: se borra desde Gastos de la oficina." });
    }
    const sueltos = await sequelize.transaction((t) => borrarGastoAdmin(g, { transaction: t, soltarCheques: true }));
    const n = sueltos.map((c) => c.numero).join(", ");
    res.json({
      message: !sueltos.length ? "Pago borrado."
        : `Pago borrado. ${sueltos.length === 1 ? `El cheque N° ${n} quedó` : `Los cheques N° ${n} quedaron`} sin gasto, para usar en el lote nuevo.`,
      cheques_sueltos: sueltos,
    });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    if (responderSiSaldoAFavor(res, e)) return;
    if (responderSiReparto(res, e)) return;
    if (responderSiDeudaConDevoluciones(res, e)) return;
    console.error(e);
    res.status(500).json({ message: "Error al borrar el pago" });
  }
});

export default router;
