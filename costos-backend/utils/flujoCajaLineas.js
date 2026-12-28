// Los renglones de CAJA de un período: qué plata salió (o volvió) entre dos
// fechas, ya clasificada por categoría y rubro del informe de las contadoras.
//
// Vivía adentro de routes/flujoCaja.js, que lo usa para el informe de un mes.
// Se sacó afuera cuando apareció el informe anual de la empresa, que necesita
// exactamente lo mismo doce veces: si quedaban dos copias, cualquier arreglo
// en una iba a dejar los dos informes diciendo números distintos.
//
// Es CAJA, no devengado: se arma sobre PAGOS CONFIRMADOS. Un cheque entregado
// que todavía no venció no es plata que salió.

import { Op } from "sequelize";
import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import MovimientoFondos from "../models/MovimientoFondos.js";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Obra from "../models/Obra.js";
import CancelacionRelacionada from "../models/CancelacionRelacionada.js";
import CancelacionImputacion from "../models/CancelacionImputacion.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import MovimientoSocio, { EN_ESPECIE } from "../models/MovimientoSocio.js";
import InversionFinanciera from "../models/InversionFinanciera.js";
import RescateInversion from "../models/RescateInversion.js";
import { desgloseRescates } from "./inversiones.js";
import { rescatesPorInversion } from "./rescatesInversion.js";
import Socio from "../models/Socio.js";
import Cheque from "../models/Cheque.js";
import UsoSaldoAFavor from "../models/UsoSaldoAFavor.js";
import { IMPUESTOS_A_CUENTA } from "./clasificacionGasto.js";
import { sembrarRubrosFlujo } from "./rubrosFlujoSeed.js";
import { porcionesConRubro, facturasDePorcion, facturasConRubro, repartosPorGasto, porcionesDe, repartosPorGastoAdmin, porcionesDeAdmin, netearPorciones } from "./repartoGasto.js";
import { aperturaDeReintegros, repartirEnGastos } from "./rendiciones.js";
import Obra2 from "../models/Obra.js";
import CuentaRelacionada2 from "../models/CuentaRelacionada.js";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Desde cuándo lo que pagó otra empresa por nosotros va al flujo, en el rubro
// del gasto (sección 1 bis). un socio, 25/11/2026: "que solo impacte en marzo y no
// para atrás". Enero y febrero ya se compararon con las planillas de las dos
// contadoras y quedan como estaban: afuera, con la advertencia. En febrero eran
// los jornales de electricidad de la Bianchi en MDF (1.957.500, que la planilla
// pasó a la UTE) y los viáticos que MDF le pagó a Falube (980.000).
export const PAGADO_POR_OTRA_EMPRESA_DESDE = "2026-03-01";

// Los tres tipos de gasto de obra caen en su categoría del informe. Los gastos
// generales de obra que agregamos son, justamente, una categoría del informe.
export function categoriaDeTipo(tipo) {
  return {
    mano_obra: "mano_obra",
    materiales: "materiales",
    equipos: "equipos",
    gastos_generales: "gastos_generales",
    administrativos: "administrativos_financieros",
    inversiones: "inversiones",
  }[tipo] || "administrativos_financieros";
}

/**
 * Los renglones de caja entre dos fechas (AAAA-MM-DD, las dos incluidas).
 *
 * Devuelve además lo que hace que la foto esté incompleta, para que el informe
 * que la use pueda avisarlo en vez de mostrar un total como si fuera completo.
 */
// El aviso de lo que salió sin imputar a un gasto vivo: con el número de cada
// pago, que es lo que la contadora busca en Registrar pago → Pagos cargados.
export function avisoPagosSueltos(sinImputar, pagosSueltos = []) {
  if (!(sinImputar > 0)) return null;
  const pesos = (n) => `$${Number(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const MAX = 8;
  const lista = pagosSueltos.slice(0, MAX).map((p) => `#${p.id} del ${String(p.fecha).split("-").reverse().join("/")} (${pesos(p.importe)})`).join(", ");
  const mas = pagosSueltos.length > MAX ? ` y ${pagosSueltos.length - MAX} más` : "";
  return `Salieron ${pesos(sinImputar)} en pagos que no están imputados a ningún comprobante vivo (sin imputar, o de un gasto que se borró): ` +
    `no se sabe de qué rubro son y quedaron afuera del informe.${lista ? ` Pagos: ${lista}${mas}.` : ""}`;
}

// La deuda con la otra empresa de cada pago que hizo ella por nosotros
// (Map pago_id → obligación "debemos", con su cuenta). Va atada al pago
// (Registrar pago → "lo pagó otra empresa") o, si se pagó con un cheque de esa
// empresa, al cheque (utils/deudasDeChequesDeTerceros.js): el débito registra un
// pago `pagado_por_tercero` con ese `cheque_id`. Antes se buscaba solo por el
// pago, y los cheques de Falube con que MDF pagó materiales en julio quedaban
// fuera del flujo, aunque la deuda estaba (contadora de MDF, 27/11/2026).
export async function deudasDePagosDeTerceros(pagos) {
  const mapa = new Map();
  if (!pagos.length) return mapa;
  const chequeIds = [...new Set(pagos.map((p) => p.cheque_id).filter(Boolean))];
  const deudas = await ObligacionRelacionada.findAll({
    where: {
      sentido: "debemos",
      [Op.or]: [
        { pago_id: { [Op.in]: pagos.map((p) => p.id) } },
        ...(chequeIds.length ? [{ cheque_id: { [Op.in]: chequeIds } }] : []),
      ],
    },
    include: [{ model: CuentaRelacionada, as: "cuenta", paranoid: false }],
  });
  for (const o of deudas) if (o.pago_id) mapa.set(o.pago_id, o);
  const porCheque = new Map(deudas.filter((o) => o.cheque_id).map((o) => [o.cheque_id, o]));
  for (const p of pagos) {
    if (!mapa.has(p.id) && p.cheque_id && porCheque.has(p.cheque_id)) mapa.set(p.id, porCheque.get(p.cheque_id));
  }
  return mapa;
}

export async function lineasDeCaja({ desde, hasta }) {
  await sembrarRubrosFlujo();
  const rubros = await RubroFlujo.findAll();
  const porId = new Map(rubros.map((r) => [r.id, r]));

  // ── 1. Lo que salió por pagos confirmados ────────────────────────────
  // Solo confirmados: un cheque entregado que todavía no venció no es caja.
  const conGastos = {
    model: PagoImputacion, as: "imputaciones", required: false,
    include: [
      { model: Gasto, as: "gasto", required: false, include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }] },
      { model: GastoAdministrativo, as: "gastoAdmin", required: false },
    ],
  };
  // Lo que pagó otra empresa por nosotros no salió de nuestra caja, pero el
  // gasto es nuestro: va a su rubro (materiales, combustible...) y, del otro
  // lado, entra la plata de esa empresa, que queda como deuda. El saldo no
  // cambia, y el mes muestra lo que costó, como la planilla de la contadora
  // de MDF ("pagos de Falube en obras de MDF" + el gasto). La contadora no
  // podía cerrar marzo: el echeq 16511546 de Falube a Ikigai, material de la
  // Bianchi, no aparecía en materiales (24/11/2026). Antes quedaba afuera,
  // con una advertencia. Se reconoce por su deuda en Deudas y créditos, atada
  // al pago; lo que pagó un socio sigue afuera (tiene su propio circuito).
  // Solo desde PAGADO_POR_OTRA_EMPRESA_DESDE: lo anterior queda como estaba.
  const todosDeTerceros = await Pago.findAll({
    where: { fecha: { [Op.between]: [desde, hasta] }, estado: "confirmado", pagado_por_tercero: true },
    include: [conGastos],
  });
  const deudaDePago = await deudasDePagosDeTerceros(todosDeTerceros);
  const vaAlFlujo = (p) => deudaDePago.has(p.id) && String(p.fecha).slice(0, 10) >= PAGADO_POR_OTRA_EMPRESA_DESDE;
  const pagosDeOtraEmpresa = todosDeTerceros.filter(vaAlFlujo);
  const pagosDeTerceros = todosDeTerceros.filter((p) => !vaAlFlujo(p));
  // Tampoco lo pagado con el saldo a favor que el proveedor tenía de la
  // empresa (utils/saldoAFavor.js): esa plata ya salió con la factura que se
  // pagó de más.
  const pagos = await Pago.findAll({
    where: {
      fecha: { [Op.between]: [desde, hasta] }, estado: "confirmado", pagado_por_tercero: false,
      medio: { [Op.ne]: "saldo_a_favor" },
    },
    include: [conGastos],
  });

  // Un gasto puede ir a más de una obra (utils/repartoGasto.js): el pago se
  // abre en las mismas porciones. Sin reparto hay una sola, entera, y el
  // informe queda exactamente igual que siempre.
  const conGasto = [...pagos, ...pagosDeOtraEmpresa];
  const idsGasto = [...new Set(conGasto.flatMap((p) => (p.imputaciones || []).map((i) => i.gasto_id).filter(Boolean)))];
  const idsAdmin = [...new Set(conGasto.flatMap((p) => (p.imputaciones || []).map((i) => i.gasto_admin_id).filter(Boolean)))];
  const repartos = await repartosPorGasto(idsGasto);
  // Los gastos de oficina que asignan parte directo a obras.
  const repartosAdmin = await repartosPorGastoAdmin(idsAdmin);
  const nombreObra = new Map((await Obra2.findAll({ attributes: ["id", "nombre"], paranoid: false })).map((o) => [o.id, o.nombre]));
  // Las facturas con rubro propio (lo que dejan en la oficina).
  const facturasRubro = await facturasConRubro({ gastoIds: idsGasto, adminIds: idsAdmin });
  const nombreConcepto = new Map((await ConceptoGasto.findAll({ attributes: ["id", "nombre"] })).map((c) => [c.id, c.nombre]));
  const nombreCuenta = new Map((await CuentaRelacionada2.findAll({ attributes: ["id", "nombre"], paranoid: false })).map((c) => [c.id, c.nombre]));
  const nombreSocio = new Map((await Socio.findAll({ attributes: ["id", "nombre"] })).map((s) => [s.id, s.nombre]));

  // Cada renglón del informe: categoría + rubro + importe.
  const lineas = [];
  let sinImputar = 0;

  // Los renglones de un gasto por lo que se pagó de él en una fecha. Lo usan
  // los pagos y los cheques de las rendiciones de caja, que se abren en los
  // gastos del folio que pagan.
  function renglonesDeGasto({ g, esAdmin, importe, fecha }) {
    // El rubro explícito manda; si no lo tiene, se agrupa por lo que ya
    // sabemos del gasto. Así el informe sirve desde el primer día y mejora
    // a medida que se clasifican.
    const rubro = g.rubro_flujo_id ? porId.get(g.rubro_flujo_id) : null;
    // Los gastos de la oficina en materiales, equipos o inversiones caen en
    // su renglón; el resto, en administrativos y financieros.
    const categoria = rubro?.categoria || (esAdmin
      ? ({ materiales: "materiales", equipos: "equipos", inversiones: "inversiones" }[g.categoria] || "administrativos_financieros")
      : categoriaDeTipo(g.tipo));
    // Los pagos a cuenta van en su propio renglón, no mezclados con el impuesto.
    const nombreRubro = g.a_cuenta_impuesto
      ? `A cuenta de impuestos — ${IMPUESTOS_A_CUENTA[g.a_cuenta_impuesto]?.texto || g.a_cuenta_impuesto}`
      : rubro?.nombre
        || (esAdmin ? `(${g.categoria || "sin clasificar"})` : `(${g.subtipo || g.tipo || "sin clasificar"})`);

    // El pago se reparte igual que el gasto. Lo que se compró para otra
    // empresa sale de caja pero NO es gasto nuestro: es un crédito, y va
    // como movimiento para que no infle el costo del mes.
    // Lo que una factura deja en la oficina puede tener su propio rubro (la
    // del corralón para la oficina, en GASTOS DE OFICINA y no en MATERIALES):
    // va a su renglón y no infla los materiales de obra.
    // Juntas por destino: una nota de crédito resta de las facturas de su
    // obra y no sale como plata que entró (netearPorciones).
    const porciones = netearPorciones(porcionesConRubro(
      g, esAdmin ? repartosAdmin.get(g.id) : repartos.get(g.id),
      (esAdmin ? facturasRubro.porAdmin : facturasRubro.porGasto).get(g.id), esAdmin
    ));
    for (const porcion of porciones) {
      const parte = r2(importe * porcion.porcion);
      if (parte === 0) continue;
      const esDeOtraEmpresa = !!porcion.cuenta_relacionada_id;
      // El material que se llevó un socio de esta compra: sale con el pago,
      // pero es un retiro suyo y va con sus retiros (14/12/2026).
      const esDeSocio = !esDeOtraEmpresa && !!porcion.socio_id;
      const ajena = esDeOtraEmpresa || esDeSocio;
      const r = porcion.rubro_flujo_id && porId.get(porcion.rubro_flujo_id) ? porId.get(porcion.rubro_flujo_id) : rubro;
      lineas.push({
        fecha: String(fecha).slice(0, 10),
        categoria: esDeSocio ? "administrativos_financieros" : (r === rubro ? categoria : r.categoria),
        rubro: esDeOtraEmpresa
          ? `Comprado por cuenta de ${nombreCuenta.get(porcion.cuenta_relacionada_id) || "otra empresa"}`
          : esDeSocio ? `Retiro de socio — ${nombreSocio.get(Number(porcion.socio_id)) || "socio"}`
            : (r === rubro ? nombreRubro : r.nombre),
        rubro_id: ajena ? null : (r?.id || null),
        // Retención, percepción o anticipo: sale plata, pero es a cuenta de impuestos.
        naturaleza: ajena ? "movimiento" : (g.a_cuenta_impuesto ? "a_cuenta" : (r?.naturaleza || "gasto")),
        clasificado: ajena ? true : !!r,
        importe: parte,
        obra: porcion.obra_id ? (nombreObra.get(Number(porcion.obra_id)) || (esAdmin ? null : g.obra?.nombre) || null) : null,
        // El informe anual agrupa por obra y por proveedor; el del mes los ignora.
        obra_id: porcion.obra_id || null,
        proveedor: g.proveedor || null,
        // Para el detalle de pagos del informe impreso.
        detalle: g.descripcion || null,
        // Con qué gasto buscarlo, y de qué facturas suyas es este renglón cuando
        // tienen rubro propio: "Pólizas de obras terminadas" salía con la
        // descripción del lote y la contadora no encontraba el gasto (28/12/2026).
        gasto: { origen: esAdmin ? "admin" : "obra", id: g.id },
        concepto: ajena ? null : nombreConcepto.get(porcion.rubro_flujo_id ? porcion.concepto_id : g.concepto_id) || null,
        facturas: facturasDePorcion(porcion, (esAdmin ? facturasRubro.porAdmin : facturasRubro.porGasto).get(g.id)),
      });
    }
  }

  // Lo que de un pago no está imputado a un gasto vivo es plata que salió y no
  // se sabe contra qué: no entra al informe, pero se avisa con el número de
  // pago. Antes solo se avisaba el pago sin ninguna imputación, y el de un gasto
  // borrado se salteaba callado: así se escondió el DEBIN de $1.410.000 a
  // Corvalán en septiembre de MDF (utils/pagosDeGastoBorrado.js).
  const pagosSueltos = [];
  for (const p of pagos) {
    const imps = p.imputaciones || [];
    let imputado = 0;
    for (const i of imps) {
      const g = i.gasto || i.gastoAdmin;
      if (!g) continue;
      // importe + diferencia de cambio = lo que salió por esta factura.
      imputado += Number(i.importe) + Number(i.diferencia_cambio || 0);
      renglonesDeGasto({ g, esAdmin: !i.gasto, importe: i.importe, fecha: p.fecha });
      // Una factura en dólares pagada con otro cambio que el suyo: el gasto va
      // a su rubro al cambio de la factura, y lo que salió de más o de menos es
      // diferencia de cambio, un resultado financiero (utils/moneda.js).
      const dif = r2(i.diferencia_cambio);
      if (dif) {
        lineas.push({
          fecha: String(p.fecha).slice(0, 10),
          categoria: "administrativos_financieros",
          rubro: dif > 0 ? "Diferencia de cambio (pagada de más)" : "Diferencia de cambio (a favor)",
          rubro_id: null,
          naturaleza: dif > 0 ? "gasto" : "ingreso",
          clasificado: true,
          importe: dif,
          obra: null, obra_id: null, proveedor: g.proveedor || null,
        });
      }
    }
    const suelto = r2(Number(p.importe) - imputado);
    if (suelto > 0.01) {
      sinImputar += suelto;
      pagosSueltos.push({ id: p.id, fecha: String(p.fecha).slice(0, 10), importe: suelto, medio: p.medio });
    }
  }
  // ── 1 bis. Lo que pagó otra empresa por nosotros ──────────────────────
  // El gasto, a su rubro; la plata de la empresa, como entrada. Se compensan.
  for (const p of pagosDeOtraEmpresa) {
    const deuda = deudaDePago.get(p.id);
    let total = 0;
    const desdeAca = lineas.length;
    for (const i of p.imputaciones || []) {
      const g = i.gasto || i.gastoAdmin;
      if (!g) continue;
      total += Number(i.importe);
      renglonesDeGasto({ g, esAdmin: !i.gasto, importe: i.importe, fecha: p.fecha });
    }
    // Marcados: la proyección de caja no los toma como plata que sale de acá.
    for (const l of lineas.slice(desdeAca)) l.pagado_por_otra_empresa = true;
    total = r2(total);
    if (!total) continue;
    lineas.push({
      pagado_por_otra_empresa: true,
      fecha: String(p.fecha).slice(0, 10),
      categoria: "administrativos_financieros",
      rubro: `Pagó por nosotros ${deuda.cuenta?.nombre || p.tercero || "otra empresa"}`,
      rubro_id: null,
      naturaleza: "movimiento",
      clasificado: true,
      // Lo que entra resta.
      importe: -total,
      obra: null, obra_id: null, proveedor: null,
      detalle: deuda.concepto || null,
    });
  }

  // Los dólares que salieron en el período (los pagos hechos en dólares).
  const dolaresSalidos = r2(pagos.filter((p) => p.moneda === "USD").reduce((s, p) => s + Number(p.importe_moneda || 0), 0));

  // ── 2. Los movimientos de fondos ─────────────────────────────────────
  const movimientos = await MovimientoFondos.findAll({
    where: { fecha: { [Op.between]: [desde, hasta] } },
    include: [{ model: RubroFlujo, as: "rubro" }],
  });
  for (const m of movimientos) {
    lineas.push({
      fecha: String(m.fecha).slice(0, 10),
      categoria: m.rubro?.categoria || "administrativos_financieros",
      rubro: m.rubro?.nombre || "(sin rubro)",
      rubro_id: m.rubro_id,
      naturaleza: m.rubro?.naturaleza || "movimiento",
      clasificado: true,
      // Una entrada resta del flujo de salidas: es plata que volvió.
      importe: r2(m.sentido === "entrada" ? -Number(m.importe) : Number(m.importe)),
      obra: null, obra_id: null, proveedor: null,
      // Qué fue cada uno: el flujo del mes lo muestra al desplegar el renglón.
      detalle: [m.descripcion, m.contraparte].filter(Boolean).join(" · ") || null,
    });
  }

  // ── 2 quater. Cheques emitidos antes de la factura, ya debitados ──────
  // Todavía sin gasto (utils/chequesSinGasto.js): la plata salió igual. Se
  // muestran sin clasificar hasta que se vinculen; al vincularlos, su pago
  // pasa a salir por el gasto (sección 1) y desaparecen de acá.
  // El cheque que se le dio a una caja no sale: la plata pasó a la caja y sigue
  // siendo de la empresa. Sale después, con cada gasto que se paga desde ella
  // (sección 1), y lo que queda figura en el saldo (utils/cajas.js).
  const sueltos = await Cheque.findAll({
    where: {
      estado: "pagado", origen: "propio", fecha_pago: { [Op.between]: [desde, hasta] },
      gasto_id: null, gasto_admin_id: null, cancelacion_id: null, movimiento_socio_id: null, caja_id: null,
    },
  });
  // Uno que pagó un préstamo o algo por cuenta de otra empresa (la deuda o el
  // crédito quedó atado al cheque) no es un gasto sin asignar: es esa plata, y
  // va como el resto de esos movimientos (la deuda atada no se cuenta aparte).
  const deudaDe = new Map((sueltos.length ? await ObligacionRelacionada.findAll({
    where: { cheque_id: { [Op.in]: sueltos.map((c) => c.id) } },
    include: [{ model: CuentaRelacionada, as: "cuenta", paranoid: false }],
  }) : []).map((o) => [o.cheque_id, o]));
  for (const ch of sueltos) {
    const o = deudaDe.get(ch.id);
    if (o) {
      const nombre = o.cuenta?.nombre || "otra empresa";
      lineas.push({
        fecha: String(ch.fecha_pago).slice(0, 10),
        categoria: "administrativos_financieros",
        rubro: o.sentido === "debemos" ? `Devolución a ${nombre}` : `Préstamo o pago por cuenta de ${nombre}`,
        rubro_id: null,
        naturaleza: "movimiento",
        clasificado: true,
        importe: r2(ch.importe),
        obra: null, obra_id: null, proveedor: ch.beneficiario || null,
        detalle: [o.concepto, `cheque N° ${ch.numero}`].filter(Boolean).join(" · "),
      });
      continue;
    }
    // Con su número: sin él, la contadora veía "07/10 · Lo Bruno" y no sabía
    // qué cheque buscar en Cheques para atarlo a su gasto (30/11/2026).
    lineas.push({
      fecha: String(ch.fecha_pago).slice(0, 10),
      categoria: "administrativos_financieros",
      rubro: "Cheques sin gasto asignado",
      rubro_id: null,
      naturaleza: "gasto",
      clasificado: false,
      importe: r2(ch.importe),
      obra: null, obra_id: null, proveedor: ch.beneficiario || null,
      cheque_id: ch.id,
      detalle: [`${ch.tipo === "echeq" ? "echeq" : "cheque"} N° ${ch.numero}${ch.banco ? ` (${ch.banco})` : ""}`, ch.concepto].filter(Boolean).join(" · "),
    });
  }

  // ── 2 ter. Lo que un proveedor devolvió del saldo a favor ─────────────
  // Se le pagó de más y devolvió la plata (utils/saldoAFavor.js). Lo pagado de
  // más ya fue costo, así que lo que vuelve es un recupero: suma al resultado.
  for (const u of await UsoSaldoAFavor.findAll({ where: { tipo: "devuelto", fecha: { [Op.between]: [desde, hasta] } } })) {
    lineas.push({
      fecha: String(u.fecha).slice(0, 10),
      categoria: "administrativos_financieros",
      rubro: `Devolución de saldo a favor — ${u.proveedor || "proveedor"}`,
      rubro_id: null,
      naturaleza: "ingreso",
      clasificado: true,
      importe: -r2(u.importe),
      obra: null, obra_id: null, proveedor: u.proveedor || null,
    });
  }

  // ── 2 bis. Devoluciones y cobros con otras empresas ───────────────────
  // Es plata que sale (o entra) de verdad, pero no es gasto: se devuelve lo
  // que otra empresa pagó por nosotros, o nos devuelven lo nuestro.
  const todasLasCancelaciones = await CancelacionRelacionada.findAll({
    where: { fecha: { [Op.between]: [desde, hasta] } },
    include: [
      { model: CuentaRelacionada, as: "cuenta", paranoid: false },
      // Para saber qué parte cancela intereses (utils/interesesPrestamos.js).
      { model: CancelacionImputacion, as: "imputaciones", required: false,
        include: [{ model: ObligacionRelacionada, as: "obligacion", paranoid: false, attributes: ["id", "interes_de_id"] }] },
    ],
  });
  // Es caja en PESOS: lo devuelto en materiales no es plata, y lo devuelto en
  // dólares no se puede sumar a pesos sin elegir un tipo de cambio. Una
  // compensación (deudas contra créditos, `compensa_con_id`) tampoco movió plata.
  const cancelaciones = todasLasCancelaciones.filter((c) =>
    (c.forma || "dinero") === "dinero" && (c.moneda || "ARS") === "ARS" && !c.compensa_con_id);
  // El aviso es por lo devuelto en materiales o en dólares; lo compensado se ve en la cuenta.
  const fueraDeCaja = todasLasCancelaciones.filter((c) => !c.compensa_con_id).length - cancelaciones.length;
  for (const c of cancelaciones) {
    const nombre = c.cuenta?.nombre || "otra empresa";
    const paga = c.sentido === "pagamos";
    // Lo que cancela intereses de un préstamo SÍ es resultado: interés pagado
    // (gasto financiero) o cobrado (ingreso). El resto devuelve capital.
    const intereses = r2(Math.min(Number(c.importe), (c.imputaciones || [])
      .filter((i) => i.obligacion?.interes_de_id)
      .reduce((s, i) => s + Number(i.importe || 0), 0)));
    const capital = r2(Number(c.importe) - intereses);
    if (capital !== 0) {
      lineas.push({
        fecha: String(c.fecha).slice(0, 10),
        categoria: "administrativos_financieros",
        rubro: paga ? `Devolución a ${nombre}` : `Cobro de ${nombre}`,
        rubro_id: null,
        naturaleza: "movimiento",
        clasificado: true,
        importe: r2(paga ? capital : -capital),
        obra: null, obra_id: null, proveedor: null,
        detalle: c.observaciones || null,
      });
    }
    if (intereses !== 0) {
      lineas.push({
        fecha: String(c.fecha).slice(0, 10),
        categoria: "administrativos_financieros",
        rubro: paga ? `Intereses pagados a ${nombre}` : `Intereses cobrados de ${nombre}`,
        rubro_id: null,
        naturaleza: paga ? "gasto" : "ingreso",
        clasificado: true,
        importe: r2(paga ? intereses : -intereses),
        obra: null, obra_id: null, proveedor: null,
        detalle: c.observaciones || null,
      });
    }
  }

  // ── 2 ter. Retiros, aportes y reintegros de socios ───────────────────
  // Plata que sale (retiro, reintegro) o entra (aporte); no es gasto.
  // Con cheque, la plata se mueve cuando se debita (el que emitimos, según
  // Cheques) o cuando se cobra (el que recibimos): no el día del movimiento.
  const enMes = (f) => !!f && String(f) >= desde && String(f) <= hasta;
  const movSocios = (await MovimientoSocio.findAll({
    where: {
      // Un gasto pagado por el socio no movió la caja de la empresa.
      tipo: { [Op.ne]: "gasto_pagado" },
      // El retiro en especie (material de una compra) ya salió con el pago de
      // ese gasto: ahí está, en su porción (renglonesDeGasto).
      forma: { [Op.ne]: EN_ESPECIE },
      [Op.or]: [
        { fecha: { [Op.between]: [desde, hasta] } },
        { cheque_fecha_cobro: { [Op.between]: [desde, hasta] } },
      ],
    },
    include: [
      { model: Socio, as: "socio", attributes: ["nombre"] },
      { model: Cheque, as: "cheques", required: false, attributes: ["id"] },
    ],
  })).filter((m) => {
    if (m.forma !== "cheque" && m.forma !== "echeq") return enMes(m.fecha);
    // Los cheques que emitió la empresa salen abajo, cada uno en su débito.
    if (m.cheques?.length) return false;
    // El cheque que recibió (préstamo del socio): cuando se cobró.
    return enMes(m.cheque_fecha_cobro);
  });
  // Los cheques de socios debitados en el período, cada uno en su fecha y por
  // su importe: un retiro puede salir en varios cheques que se debitan en meses
  // distintos (Falube, 16/12/2026). El de una rendición de caja es uno solo y
  // se abre en los gastos del folio (más abajo), con el movimiento entero.
  const chequesSocios = await Cheque.findAll({
    where: { movimiento_socio_id: { [Op.ne]: null }, estado: "pagado", fecha_pago: { [Op.between]: [desde, hasta] } },
    include: [{ model: MovimientoSocio, as: "movimientoSocio", include: [{ model: Socio, as: "socio", attributes: ["nombre"] }] }],
  });
  const deRendicionYa = new Set();
  for (const ch of chequesSocios) {
    const mov = ch.movimientoSocio;
    if (!mov || mov.tipo === "gasto_pagado" || mov.forma === EN_ESPECIE) continue;
    if (mov.rendicion_id) {
      if (deRendicionYa.has(mov.id)) continue;
      deRendicionYa.add(mov.id);
      // Con su cheque, para que la fecha de caja sea la del débito.
      mov.cheque = ch;
      movSocios.push(mov);
      continue;
    }
    movSocios.push({
      id: mov.id, tipo: mov.tipo, forma: mov.forma, fecha: mov.fecha, socio: mov.socio, descripcion: mov.descripcion,
      rendicion_id: null, importe: Number(ch.importe), cheque: ch,
    });
  }

  // El pago de una rendición de caja (cheque o transferencia) cubre los gastos del folio: se abre en
  // sus rubros, como si la empresa los hubiera pagado ese día. Lo que pasa del
  // folio es un adelanto al socio (movimiento). Ver utils/rendiciones.js.
  const apertura = await aperturaDeReintegros(movSocios.filter((m) => m.tipo === "reintegro" && m.rendicion_id));
  const deRendicion = [];
  for (const a of apertura.values()) deRendicion.push(...a.gastos);
  const gRend = [...new Set(deRendicion.map((x) => x.gasto_id).filter(Boolean))];
  const aRend = [...new Set(deRendicion.map((x) => x.gasto_admin_id).filter(Boolean))];
  const gastosRend = new Map((gRend.length ? await Gasto.findAll({
    where: { id: { [Op.in]: gRend } }, include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }], paranoid: false,
  }) : []).map((g) => [g.id, g]));
  const adminsRend = new Map((aRend.length ? await GastoAdministrativo.findAll({ where: { id: { [Op.in]: aRend } }, paranoid: false }) : []).map((g) => [g.id, g]));
  for (const [k, v] of await repartosPorGasto(gRend.filter((id) => !repartos.has(id)))) repartos.set(k, v);
  for (const [k, v] of await repartosPorGastoAdmin(aRend.filter((id) => !repartosAdmin.has(id)))) repartosAdmin.set(k, v);
  {
    const extra = await facturasConRubro({ gastoIds: gRend.filter((id) => !facturasRubro.porGasto.has(id)), adminIds: aRend.filter((id) => !facturasRubro.porAdmin.has(id)) });
    for (const [k, v] of extra.porGasto) facturasRubro.porGasto.set(k, v);
    for (const [k, v] of extra.porAdmin) facturasRubro.porAdmin.set(k, v);
  }
  // El préstamo AL socio (sale de la caja de un socio) no es el préstamo DEL socio (aporte).
  const TEXTO_SOCIO = { retiro: "Retiro de socio", aporte: "Préstamo de socio", reintegro: "Reintegro de socio", prestamo_al_socio: "Préstamo al socio" };
  // Con cheque, la fecha de caja es la del débito (o la del cobro), no la del
  // movimiento: el informe anual reparte por mes con esta fecha.
  const fechaDeCaja = (m) => {
    if (m.forma !== "cheque" && m.forma !== "echeq") return String(m.fecha).slice(0, 10);
    return String(m.cheque?.fecha_pago || m.cheque_fecha_cobro || m.fecha).slice(0, 10);
  };
  for (const m of movSocios) {
    const a = apertura.get(m.id);
    if (a) {
      for (const x of repartirEnGastos(a.a_gastos, a.gastos)) {
        const g = x.gasto_id ? gastosRend.get(x.gasto_id) : adminsRend.get(x.gasto_admin_id);
        if (g) renglonesDeGasto({ g, esAdmin: !x.gasto_id, importe: x.parte, fecha: fechaDeCaja(m) });
      }
      if (a.adelanto > 0) {
        lineas.push({
          fecha: fechaDeCaja(m),
          categoria: "administrativos_financieros",
          rubro: `Rendición de caja N° ${a.rendicion.numero} — adelanto a ${m.socio?.nombre || "socio"}`,
          rubro_id: null,
          naturaleza: "movimiento",
          clasificado: true,
          importe: a.adelanto,
          obra: null, obra_id: null, proveedor: null,
        });
      }
      continue;
    }
    lineas.push({
      fecha: fechaDeCaja(m),
      categoria: "administrativos_financieros",
      rubro: `${TEXTO_SOCIO[m.tipo] || "Socio"} — ${m.socio?.nombre || "socio"}`,
      rubro_id: null,
      naturaleza: "movimiento",
      clasificado: true,
      importe: r2(m.tipo === "aporte" ? -Number(m.importe) : Number(m.importe)),
      obra: null, obra_id: null, proveedor: null,
      detalle: m.descripcion || null,
    });
  }

  // ── 2 quater. Préstamos y plata puesta por cuenta de otras empresas ────
  // Un préstamo que recibe MDF es plata que entra; lo que MDF pone por otra
  // empresa (le paga una obra, le presta) es plata que sale. Ninguna de las
  // dos es resultado, pero las dos son caja, y sin ellas el flujo del mes no
  // cierra contra el extracto ni contra la planilla de la contadora: en enero
  // entraron $35 millones de Falube y salieron $25 millones para sus obras.
  //
  // Solo cuenta la deuda o el crédito SUELTO. Si está enganchado a un pago, a
  // un cheque o a un gasto, esa plata ya figura en ese pago —o no pasó por la
  // caja de MDF, porque la otra empresa le pagó directo al proveedor—, y
  // contarla acá la duplicaría.
  const obligaciones = await ObligacionRelacionada.findAll({
    where: {
      fecha: { [Op.between]: [desde, hasta] }, tipo: "dinero", moneda: "ARS",
      pago_id: null, cheque_id: null, gasto_id: null, gasto_admin_id: null,
      // Registrar el interés de un mes no mueve plata: se mueve al pagarlo.
      interes_de_id: null,
    },
    include: [{ model: CuentaRelacionada, as: "cuenta", paranoid: false }],
  });
  for (const o of obligaciones) {
    const nombre = o.cuenta?.nombre || "otra empresa";
    const entra = o.sentido === "debemos";
    lineas.push({
      fecha: String(o.fecha).slice(0, 10),
      categoria: "administrativos_financieros",
      rubro: entra ? `Préstamo recibido de ${nombre}` : `Préstamo o pago por cuenta de ${nombre}`,
      rubro_id: null,
      naturaleza: "movimiento",
      clasificado: true,
      // La convención del informe: lo que sale suma, lo que entra resta.
      importe: r2(entra ? -Number(o.importe) : Number(o.importe)),
      obra: null, obra_id: null, proveedor: null,
      detalle: o.concepto || null,
    });
  }

  // ── 2 quinquies. Las inversiones financieras ─────────────────────
  // Comprar un plazo fijo, un fondo o un bono es plata que sale del banco, y
  // rescatarlo es plata que vuelve. NO es gasto: la empresa no perdió esa
  // plata, la cambió de lugar. Por eso va como inversión, fuera del resultado,
  // igual que un préstamo o un retiro de socio.
  //
  // Se registran en su propia pantalla y no generan pago ni movimiento de
  // fondos, así que sin esto no aparecían en ningún lado del informe: en
  // agosto de 2026 eran $136 millones invisibles, más que todo el gasto del
  // mes. Los intereses son otra cosa y los calcula utils/inversiones.js.
  const NOMBRE_TIPO = {
    titulos: "Títulos", moneda_extranjera: "Moneda extranjera",
    plazo_fijo: "Plazo fijo", fci: "Fondo común de inversión",
  };
  const colocadas = await InversionFinanciera.findAll({
    where: { fecha_confeccion: { [Op.between]: [desde, hasta] } },
  });
  for (const i of colocadas) {
    lineas.push({
      fecha: String(i.fecha_confeccion).slice(0, 10),
      categoria: "inversiones",
      rubro: `${NOMBRE_TIPO[i.tipo] || "Inversión"} — ${i.descripcion}`,
      rubro_id: null,
      naturaleza: "inversion",
      clasificado: true,
      importe: r2(Number(i.capital)),
      obra: null, obra_id: null, proveedor: null,
      detalle: i.entidad || null,
    });
  }
  // Los rescates del mes (parciales o el último): la plata vuelve.
  const rescatesDelMes = await RescateInversion.findAll({
    where: { fecha: { [Op.between]: [desde, hasta] } }, order: [["fecha", "ASC"], ["id", "ASC"]],
  });
  const idsRescatadas = [...new Set(rescatesDelMes.map((r) => r.inversion_id))];
  const rescatadas = new Map((idsRescatadas.length ? await InversionFinanciera.findAll({ where: { id: idsRescatadas } }) : []).map((i) => [i.id, i]));
  // Cuánto de cada uno es capital depende de los anteriores: se desglosan todos.
  const todosLosRescates = await rescatesPorInversion(idsRescatadas);
  for (const resc of rescatesDelMes) {
    const i = rescatadas.get(resc.inversion_id);
    if (!i) continue; // la inversión se borró
    const cobrado = Number(resc.monto || 0);
    if (!cobrado) continue;
    // Lo que vuelve se abre en dos: el capital es la misma plata que había
    // salido (inversión, fuera del resultado) y lo que cobró de más son los
    // intereses ganados, que SÍ son resultado (o una pérdida, si cobró de
    // menos). Antes entraba todo junto como inversión y los intereses no
    // figuraban en ningún lado. En dólares se deja como estaba: no se suman
    // dólares a pesos. Rescatada en partes, lo primero que vuelve es capital y
    // el resultado sale en el último rescate (utils/inversiones.js).
    const enPesos = (i.moneda || "ARS") === "ARS";
    const parte = desgloseRescates(i, todosLosRescates.get(i.id)).rescates.find((x) => x.id === resc.id)
      || { capital: cobrado, resultado: 0 };
    const capital = enPesos ? parte.capital : cobrado;
    const resultado = enPesos ? parte.resultado : 0;
    const base = {
      fecha: String(resc.fecha).slice(0, 10), rubro_id: null, clasificado: true, obra: null, obra_id: null, proveedor: i.entidad || null,
      detalle: [
        i.entidad,
        `colocado el ${String(i.fecha_confeccion).slice(0, 10).split("-").reverse().join("/")} por $${Number(i.capital || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 })}`,
        resc.final ? null : "rescate parcial",
      ].filter(Boolean).join(" · "),
    };
    // Lo que entra resta, como en todo el informe.
    if (capital) {
      lineas.push({
        ...base,
        categoria: "inversiones",
        rubro: `Rescate de ${NOMBRE_TIPO[i.tipo] || "inversión"} — ${i.descripcion}`,
        naturaleza: "inversion",
        importe: r2(-capital),
      });
    }
    if (resultado > 0) {
      lineas.push({
        ...base, categoria: "administrativos_financieros",
        rubro: `Intereses ganados — ${NOMBRE_TIPO[i.tipo] || "Inversión"} ${i.descripcion}`,
        naturaleza: "ingreso", importe: r2(-resultado),
      });
    } else if (resultado < 0) {
      // Cobró menos que el capital: el capital vuelve entero como inversión y
      // la diferencia es una pérdida (sale como gasto financiero).
      lineas.push({
        ...base, categoria: "administrativos_financieros",
        rubro: `Pérdida de ${NOMBRE_TIPO[i.tipo] || "inversión"} — ${i.descripcion}`,
        naturaleza: "gasto", importe: r2(-resultado),
      });
    }
  }

  return { lineas, sinImputar: r2(sinImputar), pagosSueltos, fueraDeCaja, pagosDeTerceros, dolaresSalidos };
}

// Un mes después de la presentación: el cobro estimado de un certificado que
// todavía no se cobró. A mano, no con Date de una, que se corre un día.
// Lo usan el informe anual y el del mes, que tienen que decir lo mismo.
export function unMesDespues(f) {
  const d = new Date(String(f).slice(0, 10) + "T00:00:00");
  const dia = d.getDate();
  d.setMonth(d.getMonth() + 1);
  if (d.getDate() !== dia) d.setDate(0); // 31/01 + 1 mes es 28/02, no 03/03
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
