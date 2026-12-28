// De quién es el costo de un gasto.
//
// Va de la mano de utils/costoMensual.js, que dice CUÁNDO y por CUÁNTO un
// gasto es costo. Los dos juntos responden la pregunta completa:
//
//     costo de la obra O en el mes M
//        = Σ tramos que caen en M  ×  la porción de O en ese gasto
//
// Así el cheque nunca se parte. Un gasto de $1.000.000 repartido 70/30 entre
// dos obras, pagado con dos cheques de $500.000 a 30 y 60 días, hace que cada
// obra cargue con su parte de CADA vencimiento: $350.000 en un mes y $350.000
// en el otro la primera, $150.000 y $150.000 la segunda. Nadie firmó un cheque
// de $350.000, y no hace falta que exista.
//
// Un gasto sin reparto cargado vale entero por su `obra_id`: es el caso normal
// y no cambia en nada. Ver models/GastoObra.js.

import { Op } from "sequelize";
import GastoObra from "../models/GastoObra.js";
import FacturaGasto from "../models/FacturaGasto.js";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import CancelacionImputacion from "../models/CancelacionImputacion.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import Socio from "../models/Socio.js";
import MovimientoSocio, { EN_ESPECIE } from "../models/MovimientoSocio.js";
import { borrarDeudasSinDevoluciones } from "./deudaConDevoluciones.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

/**
 * ¿Esta porción NO es costo nuestro? Lo comprado para otra empresa (un crédito
 * con ella) o lo que se llevó un socio (un retiro suyo). Sale plata, pero no es
 * costo de ninguna obra ni de la oficina: en el flujo y en el informe anual va
 * a movimientos.
 */
export const esAjena = (p) => !!(p?.cuenta_relacionada_id || p?.socio_id);

export class RepartoError extends Error {
  constructor(message) { super(message); this.status = 400; }
}

export function responderSiReparto(res, err) {
  if (err instanceof RepartoError) {
    res.status(400).json({ message: err.message });
    return true;
  }
  return false;
}

/**
 * Las porciones de un gasto: quién se lleva cuánto, en proporción.
 *
 * `filas` son sus GastoObra (puede venir vacío). Devuelve una lista de
 * { obra_id, cuenta_relacionada_id, importe, porcion }, donde `porcion` es
 * sobre 1 y siempre suma 1: es lo que hay que multiplicar por cada tramo.
 */
export function porcionesDe(gasto, filas = []) {
  const monto = Number(gasto.monto_total ?? gasto.monto ?? 0);
  const entero = [{ obra_id: gasto.obra_id ?? null, cuenta_relacionada_id: null, socio_id: null, importe: r2(monto), porcion: 1 }];
  if (!filas || filas.length === 0) return entero;

  // La proporción sale del reparto, no del monto del gasto: si alguien editó
  // el monto sin tocar el reparto, las partes siguen sumando el total igual.
  const total = filas.reduce((s, f) => s + Number(f.importe), 0);
  if (total <= 0) return entero;

  return filas.map((f) => ({
    obra_id: f.obra_id ?? null,
    cuenta_relacionada_id: f.cuenta_relacionada_id ?? null,
    // Lo que se llevó un socio: un retiro suyo, no costo.
    socio_id: f.socio_id ?? null,
    // La parte que va a la oficina: no es de ninguna obra, es estructura.
    oficina: !!f.oficina,
    factura_gasto_id: f.factura_gasto_id ?? null,
    importe: r2(f.importe),
    porcion: Number(f.importe) / total,
  }));
}

/**
 * Las porciones de un gasto (de obra o de casa central) con el RUBRO de cada
 * una: lo que va a la oficina puede tener el de su factura (GASTOS DE OFICINA →
 * Mantenimiento) en vez del del gasto (MATERIALES). `rubro_flujo_id` null es
 * "el del gasto". Lo usan el flujo de caja y el informe anual.
 *
 * `facturas` son las del gasto (FacturaGasto): solo importan las que tienen rubro.
 */
export function porcionesConRubro(gasto, filas = [], facturas = [], esAdmin = false) {
  const rubroDe = new Map((facturas || []).filter((f) => f.rubro_flujo_id).map((f) => [f.id, f]));
  if (!esAdmin) {
    return porcionesDe(gasto, filas).map((p) => {
      const f = p.oficina ? rubroDe.get(p.factura_gasto_id) : null;
      return { ...p, rubro_flujo_id: f?.rubro_flujo_id || null, concepto_id: f?.concepto_id || null };
    });
  }
  // Casa central: lo que va a obras tiene fila; lo de la oficina es lo que
  // queda de cada factura, y cada factura puede tener su rubro.
  const monto = Number(gasto.monto ?? gasto.monto_total ?? 0);
  const base = porcionesDeAdmin(gasto, filas).map((p) => ({ ...p, rubro_flujo_id: null, concepto_id: null }));
  if (!rubroDe.size || !(monto > 0)) return base;
  const directas = base.filter((p) => p.obra_id || esAjena(p));
  const oficinaTotal = base.filter((p) => !p.obra_id && !esAjena(p)).reduce((s, p) => s + p.porcion, 0);
  // El reparto sin factura (Seguros) es del pago entero: a cada factura le toca
  // su proporción, para que lo que dejan en la oficina no cuente dos veces.
  const sinFactura = (filas || []).filter((x) => x.factura_gasto_id == null).reduce((a, x) => a + Number(x.importe), 0);
  const conRubro = [];
  for (const f of rubroDe.values()) {
    const s = f.clase === "nota_credito" ? -1 : 1;
    const enObras = (filas || []).filter((x) => x.factura_gasto_id === f.id).reduce((a, x) => a + Number(x.importe), 0)
      + sinFactura * (s * Number(f.monto_total)) / monto;
    const queda = s * Number(f.monto_total) - enObras;
    if (Math.abs(queda) < 0.005) continue;
    conRubro.push({ obra_id: null, cuenta_relacionada_id: null, socio_id: null, oficina: true, porcion: queda / monto, rubro_flujo_id: f.rubro_flujo_id, concepto_id: f.concepto_id || null });
  }
  const resto = oficinaTotal - conRubro.reduce((a, p) => a + p.porcion, 0);
  const salida = [...directas, ...conRubro];
  if (Math.abs(resto) > 1e-9) salida.push({ obra_id: null, cuenta_relacionada_id: null, socio_id: null, oficina: true, porcion: resto, rubro_flujo_id: null, concepto_id: null });
  return salida;
}

/**
 * Las porciones de un PAGO: las que van al mismo lugar (obra, empresa, oficina
 * y rubro) se juntan, y lo que quede negativo se descuenta de las demás.
 *
 * Una nota de crédito es una porción negativa del reparto por factura. Si el
 * flujo de caja la dejaba como renglón aparte, la mostraba como plata que entró
 * (en "Préstamos y aportes", con el rubro del gasto) y las facturas por el
 * total, aunque del banco salió la diferencia: en septiembre de Falube el
 * cheque de $351.820,34 del Ferretero salía como $356.913,23 de materiales y
 * $5.092,89 de ingreso, y el de Abatedaga igual por $1.928,77. Para el costo
 * no hace falta: ahí las porciones se suman y la nota ya resta.
 */
export function netearPorciones(porciones = []) {
  const clave = (p) => [p.obra_id ?? "", p.cuenta_relacionada_id ?? "", p.socio_id ?? "", p.oficina ? 1 : 0, p.rubro_flujo_id ?? "", p.concepto_id ?? ""].join("|");
  const grupos = new Map();
  for (const p of porciones) {
    const g = grupos.get(clave(p));
    if (g) g.porcion += p.porcion;
    else grupos.set(clave(p), { ...p });
  }
  const lista = [...grupos.values()].filter((p) => Math.abs(p.porcion) > 1e-12);
  // Una nota que no tiene facturas de su mismo destino con qué compensarse se
  // reparte entre las otras, en proporción: el pago sigue sumando lo mismo.
  const negativo = lista.filter((p) => p.porcion < 0).reduce((s, p) => s + p.porcion, 0);
  if (negativo >= 0) return lista;
  const positivas = lista.filter((p) => p.porcion > 0);
  const total = positivas.reduce((s, p) => s + p.porcion, 0);
  if (!(total > 0)) return lista;
  return positivas.map((p) => ({ ...p, porcion: p.porcion + negativo * (p.porcion / total) }));
}

/** Map gasto_id (o gasto_admin_id) → facturas con rubro propio. */
export async function facturasConRubro({ gastoIds = [], adminIds = [] } = {}, transaction) {
  const porGasto = new Map(), porAdmin = new Map();
  const or = [];
  if (gastoIds.length) or.push({ gasto_id: { [Op.in]: gastoIds } });
  if (adminIds.length) or.push({ gasto_admin_id: { [Op.in]: adminIds } });
  if (!or.length) return { porGasto, porAdmin };
  const filas = await FacturaGasto.findAll({ where: { [Op.or]: or, rubro_flujo_id: { [Op.ne]: null } }, transaction });
  for (const f of filas) {
    const [mapa, id] = f.gasto_id ? [porGasto, f.gasto_id] : [porAdmin, f.gasto_admin_id];
    if (!mapa.has(id)) mapa.set(id, []);
    mapa.get(id).push(f);
  }
  return { porGasto, porAdmin };
}

/** Los números de las facturas de una porción con rubro propio, para nombrarlas. */
export function facturasDePorcion(porcion, facturas = []) {
  if (!porcion.rubro_flujo_id) return [];
  return (facturas || [])
    .filter((f) => Number(f.rubro_flujo_id) === Number(porcion.rubro_flujo_id) && (Number(f.concepto_id) || null) === (Number(porcion.concepto_id) || null))
    .map((f) => f.nro_comprobante).filter(Boolean);
}

/**
 * Qué parte de cada gasto es de cada rubro, en los que tienen facturas con rubro
 * propio: Map id → [{ rubro_flujo_id, concepto_id, porcion, facturas }]. Un
 * gasto sin esas facturas no está: es entero de su rubro.
 *
 * Lo usan las listas de gastos para filtrar por rubro con la misma cuenta que
 * el flujo de caja. El flujo mostraba $526.198,30 de "Pólizas de obras
 * terminadas" en noviembre, facturas de dos lotes de Alba cargados en GASTOS DE
 * CERTIFICADO, y filtrando por ese rubro no salía nada (Falube, 28/12/2026).
 * Lo que va a una obra, a otra empresa o a un socio sigue en el rubro del gasto.
 */
export async function partesPorRubro(gastos = [], esAdmin = false) {
  const mapa = new Map();
  const ids = gastos.map((g) => g.id);
  if (!ids.length) return mapa;
  const { porGasto, porAdmin } = await facturasConRubro(esAdmin ? { adminIds: ids } : { gastoIds: ids });
  const facturasDe = esAdmin ? porAdmin : porGasto;
  if (!facturasDe.size) return mapa;
  const repartos = esAdmin ? await repartosPorGastoAdmin([...facturasDe.keys()]) : await repartosPorGasto([...facturasDe.keys()]);
  for (const g of gastos) {
    const facturas = facturasDe.get(g.id);
    if (!facturas) continue;
    const partes = new Map();
    for (const p of netearPorciones(porcionesConRubro(g, repartos.get(g.id), facturas, esAdmin))) {
      const propio = !!p.rubro_flujo_id;
      const rubro = propio ? p.rubro_flujo_id : (g.rubro_flujo_id || null);
      const concepto = propio ? (p.concepto_id || null) : (g.concepto_id || null);
      const k = `${rubro}|${concepto}`;
      const x = partes.get(k) || { rubro_flujo_id: rubro, concepto_id: concepto, porcion: 0, facturas: [] };
      x.porcion += p.porcion;
      x.facturas.push(...facturasDePorcion(p, facturas));
      partes.set(k, x);
    }
    mapa.set(g.id, [...partes.values()]);
  }
  return mapa;
}

/** Map gasto_id → filas de reparto, para no consultar una vez por gasto. */
export async function repartosPorGasto(gastoIds, transaction) {
  const mapa = new Map();
  if (!gastoIds || gastoIds.length === 0) return mapa;
  const filas = await GastoObra.findAll({
    where: { gasto_id: { [Op.in]: gastoIds } },
    order: [["id", "ASC"]],
    transaction,
  });
  for (const f of filas) {
    if (!mapa.has(f.gasto_id)) mapa.set(f.gasto_id, []);
    mapa.get(f.gasto_id).push(f);
  }
  return mapa;
}

/**
 * Cuánto de este gasto es de la obra, sobre 1.
 *
 * 1 cuando el gasto es de esa obra y no está repartido; 0 cuando no la toca.
 * Es lo único que necesitan las pantallas que miran una obra sola.
 */
export function porcionDeObra(gasto, filas, obraId) {
  return porcionesDe(gasto, filas)
    .filter((p) => Number(p.obra_id) === Number(obraId))
    .reduce((s, p) => s + p.porcion, 0);
}

/**
 * Los gastos que tocan una obra: los suyos de siempre, más los repartidos que
 * le asignan una parte.
 *
 * Devuelve el `where` para Gasto.findAll. Se arma con los ids del reparto
 * porque un gasto repartido guarda en `obra_id` su obra principal, que puede
 * ser otra.
 */
export async function dondeTocaLaObra(obraId, transaction) {
  // Las filas de gastos de oficina (gasto_admin_id) no son de acá.
  const filas = await GastoObra.findAll({
    where: { obra_id: obraId, gasto_id: { [Op.ne]: null } }, attributes: ["gasto_id"], transaction,
  });
  const ids = [...new Set(filas.map((f) => f.gasto_id))];
  if (ids.length === 0) return { obra_id: obraId };
  return { [Op.or]: [{ obra_id: obraId }, { id: { [Op.in]: ids } }] };
}

/**
 * Las filas de reparto de un gasto a partir de sus facturas.
 *
 * Una factura que va entera a una obra deja una fila. Una que se reparte deja
 * una por destino: la contadora escribe cuánto va a cada obra dentro de esa
 * misma factura, y eso es todo lo que hace falta.
 */
export function repartoDesdeFacturas(facturas) {
  const partes = new Map();
  for (const f of facturas || []) {
    // La nota de crédito le resta a la obra a la que va. Antes se guardaba en
    // positivo y le SUMABA: en Falube, una NC de $11.933,74 de Estación
    // Ferretero cargaba de más a Parque de la Chacarera.
    const s = f.clase === "nota_credito" ? -1 : 1;
    const suyas = f.partes || [];
    if (suyas.length === 0) {
      if (!f.obra_id && !f.cuenta_relacionada_id && !f.socio_id && !f.oficina) continue;
      acumular(partes, {
        obra_id: f.obra_id || null,
        cuenta_relacionada_id: f.cuenta_relacionada_id || null,
        socio_id: f.socio_id || null,
        oficina: !f.obra_id && !esAjena(f) && !!f.oficina,
        factura_gasto_id: f.id || null,
        importe: s * Number(f.monto_total),
      });
      continue;
    }
    for (const p of suyas) {
      acumular(partes, {
        obra_id: p.obra_id || null,
        cuenta_relacionada_id: p.cuenta_relacionada_id || null,
        socio_id: p.socio_id || null,
        oficina: !p.obra_id && !esAjena(p) && !!p.oficina,
        factura_gasto_id: f.id || null,
        importe: s * Number(p.importe),
      });
    }
  }
  return [...partes.values()];
}

// Dos renglones de la misma factura para la misma obra son uno solo.
function acumular(mapa, parte) {
  const clave = `${parte.obra_id || (parte.oficina ? "of" : parte.socio_id ? "s" + parte.socio_id : "c" + parte.cuenta_relacionada_id)}-${parte.factura_gasto_id || 0}`;
  const previo = mapa.get(clave);
  if (previo) {
    previo.importe = r2(previo.importe + parte.importe);
    return;
  }
  mapa.set(clave, { ...parte, importe: r2(parte.importe) });
}

// ── Lo que se carga en la pantalla ───────────────────────────────────────
// El gasto se carga como siempre. Un tilde arriba dice "este gasto va a más de
// una obra", y recién ahí cada factura elige su destino. Un segundo tilde, en
// una factura puntual, dice "esta factura se reparte": ahí se escribe cuánto
// va a cada obra, y nada más. Nunca el detalle renglón por renglón: eso se
// probó y las contadoras no lo quieren, porque la factura ya está en el papel
// y lo único que el sistema necesita saber es el monto por obra.

const vacio = (v) => v === "" || v === null || v === undefined;

// El destino de una factura o de una parte: una obra, otra empresa, un socio
// que se llevó el material (un retiro suyo), o la oficina ("oficina": true, o
// obra_id "oficina" desde la pantalla).
const esOficina = (x) => x?.oficina === true || x?.oficina === "true" || x?.obra_id === "oficina";
const destinoDe = (x) =>
  esOficina(x) ? { oficina: true }
    : !vacio(x.obra_id) ? { obra_id: Number(x.obra_id) }
      : !vacio(x.cuenta_relacionada_id) ? { cuenta_relacionada_id: Number(x.cuenta_relacionada_id) }
        : !vacio(x.socio_id) ? { socio_id: Number(x.socio_id) }
          : null;
// Cuántos destinos dice a la vez (tiene que ser uno solo).
const cuantosDestinos = (x) => [!vacio(x.obra_id) && !esOficina(x), !vacio(x.cuenta_relacionada_id), !vacio(x.socio_id)].filter(Boolean).length;
const claveDestino = (d) => (d.oficina ? "oficina" : d.obra_id ? `o${d.obra_id}` : d.socio_id ? `s${d.socio_id}` : `c${d.cuenta_relacionada_id}`);

/** ¿La factura deja algo en la oficina? (entera, o alguna de sus partes) */
export function facturaVaALaOficina(f) {
  const partes = Array.isArray(f?.partes) ? f.partes : [];
  return partes.length ? partes.some(esOficina) : esOficina(f);
}

/**
 * Revisa el reparto que viene de la pantalla. Devuelve el primer problema en
 * castellano, o null si está todo bien.
 *
 * Los mensajes los lee una contadora: dicen qué factura y cuánto falta.
 */
export function validarReparto(facturas, repartoMultiple) {
  if (!repartoMultiple) return null;
  const lista = facturas || [];
  if (lista.length === 0) {
    return "Para repartir el gasto entre varias obras hay que cargar sus facturas: cada una dice a qué obra va.";
  }
  const pesos = (n) => `$${Number(n || 0).toLocaleString("es-AR")}`;

  for (const [i, f] of lista.entries()) {
    const rotulo = f.nro_comprobante ? `la factura N° ${f.nro_comprobante}` : `la factura ${i + 1}`;
    const partes = Array.isArray(f.partes) ? f.partes : [];

    // La factura que va entera a una obra: alcanza con decir a cuál.
    if (partes.length === 0) {
      if (cuantosDestinos(f) > 1) {
        return `${rotulo} va a un solo lugar: una obra, otra empresa o un socio. Si se parte, tildá que se reparte.`;
      }
      if (!destinoDe(f)) return `Decí a qué obra (o a la oficina) va ${rotulo}.`;
      continue;
    }

    // La que se reparte: cuánto va a cada obra, y que dé el total del papel.
    if (partes.length < 2) {
      return `${rotulo} está marcada como repartida pero tiene un solo destino. Agregá el otro, o destildala.`;
    }
    const vistos = new Set();
    for (const [j, p] of partes.entries()) {
      if (cuantosDestinos(p) > 1) {
        return `En ${rotulo}, el renglón ${j + 1} va a un solo lugar: una obra, otra empresa o un socio.`;
      }
      const d = destinoDe(p);
      if (!d) return `En ${rotulo}, decí a qué obra (o a la oficina) va el renglón ${j + 1}.`;
      if (!(Number(p.importe) > 0)) return `En ${rotulo}, el renglón ${j + 1} necesita un importe mayor a 0.`;
      const clave = claveDestino(d);
      if (vistos.has(clave)) return `En ${rotulo} hay dos renglones para el mismo destino: sumalos en uno solo.`;
      vistos.add(clave);
    }
    const suma = r2(partes.reduce((s, p) => s + Number(p.importe), 0));
    const total = r2(f.monto_total);
    if (Math.abs(suma - total) > 0.01) {
      const falta = r2(total - suma);
      return `En ${rotulo} el reparto suma ${pesos(suma)} y la factura dice ${pesos(total)}: ` +
        (falta > 0 ? `faltan ${pesos(falta)}.` : `sobran ${pesos(-falta)}.`);
    }
  }
  return null;
}

/**
 * Deja guardado el reparto del gasto: el destino de cada factura que va entera
 * a una obra, y las filas de `gasto_obras` (una por factura y destino).
 *
 * Se llama DESPUÉS de sincronizar las facturas, que son las que le dan el id a
 * cada renglón. Las facturas guardadas se aparean con las de la pantalla por
 * `orden`, que es la posición en que se cargaron.
 */
export async function sincronizarReparto({ gastoId, facturas, repartoMultiple, transaction }) {
  const guardadas = await FacturaGasto.findAll({
    where: { gasto_id: gastoId }, order: [["orden", "ASC"], ["id", "ASC"]], transaction,
  });

  // Se rehace entero: es barato y evita que quede un renglón viejo de una
  // factura que se sacó de la pantalla.
  await GastoObra.destroy({ where: { gasto_id: gastoId }, transaction });

  if (!repartoMultiple) {
    for (const f of guardadas) {
      if (f.obra_id || f.cuenta_relacionada_id || f.socio_id || f.oficina) {
        await f.update({ obra_id: null, cuenta_relacionada_id: null, socio_id: null, oficina: false }, { transaction });
      }
    }
    return [];
  }

  const paraReparto = [];
  for (const [i, f] of guardadas.entries()) {
    const enviada = (facturas || [])[i] || {};
    const partes = Array.isArray(enviada.partes) ? enviada.partes : [];
    const destino = destinoDe(enviada) || {};
    // La factura repartida no tiene destino propio: lo tienen sus partes.
    await f.update({
      obra_id: partes.length ? null : (destino.obra_id ?? null),
      cuenta_relacionada_id: partes.length ? null : (destino.cuenta_relacionada_id ?? null),
      socio_id: partes.length ? null : (destino.socio_id ?? null),
      oficina: partes.length ? false : !!destino.oficina,
    }, { transaction });

    paraReparto.push({
      id: f.id,
      clase: f.clase,
      monto_total: Number(f.monto_total),
      obra_id: f.obra_id,
      cuenta_relacionada_id: f.cuenta_relacionada_id,
      socio_id: f.socio_id,
      oficina: f.oficina,
      partes: partes.map((p) => ({ ...destinoDe(p), importe: r2(p.importe) })),
    });
  }

  const filas = repartoDesdeFacturas(paraReparto);
  for (const fila of filas) {
    await GastoObra.create({ gasto_id: gastoId, ...fila }, { transaction });
  }
  return filas;
}

/**
 * El crédito con la otra empresa por lo que se compró para ella.
 *
 * No es costo nuestro: es plata que sale de nuestra caja y nos tienen que
 * devolver. Se lleva igual que la deuda de un cheque de tercero (ver
 * utils/deudasDeChequesDeTerceros.js): se crea sola, se actualiza con el gasto
 * y se va con él, salvo que ya tenga cobros imputados.
 */
export async function sincronizarCreditosDelReparto({ gastoId = null, gastoAdminId = null, filas, fecha, descripcion, usuarioId, transaction, prefijo = "Comprado por cuenta de" }) {
  // El dueño: un gasto de obra o, desde Seguros, uno de oficina.
  const duenio = gastoAdminId ? { gasto_admin_id: gastoAdminId } : { gasto_id: gastoId };
  // Una obligación por empresa, aunque se le haya comprado en varias facturas.
  const porCuenta = new Map();
  for (const f of filas || []) {
    if (!f.cuenta_relacionada_id) continue;
    porCuenta.set(f.cuenta_relacionada_id, r2((porCuenta.get(f.cuenta_relacionada_id) || 0) + f.importe));
  }

  // Solo los créditos del reparto: las deudas de los cheques de terceros y la
  // del pago que hizo otra empresa por nosotros (utils/pagosDeOtraEmpresa.js)
  // las lleva su propio sincronizador. Sin el filtro, guardar el reparto
  // borraba la deuda con la empresa que había pagado el gasto.
  const existentes = await ObligacionRelacionada.findAll({
    where: { ...duenio, cheque_id: { [Op.is]: null }, pago_id: { [Op.is]: null }, sentido: "nos_deben" }, transaction,
  });
  const vivas = new Set();

  for (const [cuentaId, importe] of porCuenta.entries()) {
    const cuenta = await CuentaRelacionada.findByPk(cuentaId, { transaction });
    if (!cuenta) throw new RepartoError("La empresa elegida para una parte del gasto no existe.");
    const datos = {
      cuenta_id: cuentaId, sentido: "nos_deben", fecha, tipo: "dinero", moneda: "ARS", importe,
      concepto: `${prefijo} ${cuenta.nombre}: ${descripcion || "gasto"}`.slice(0, 500),
      ...duenio,
    };
    const previa = existentes.find((o) => Number(o.cuenta_id) === Number(cuentaId));
    if (previa) {
      await previa.update(datos, { transaction });
      vivas.add(previa.id);
    } else {
      const nueva = await ObligacionRelacionada.create({ ...datos, creado_por_id: usuarioId || null }, { transaction });
      vivas.add(nueva.id);
    }
  }

  for (const o of existentes) {
    if (vivas.has(o.id)) continue;
    const imputada = await CancelacionImputacion.count({ where: { obligacion_id: o.id }, transaction });
    if (imputada) {
      const cuenta = await CuentaRelacionada.findByPk(o.cuenta_id, { transaction });
      throw new RepartoError(
        `El crédito con ${cuenta?.nombre || "esa empresa"} ya tiene cobros imputados en Deudas y créditos con ` +
        `otras empresas: sacalos antes de cambiar el reparto del gasto.`
      );
    }
    await o.destroy({ transaction });
  }
}

/**
 * El retiro del socio por el material que se llevó de esta compra.
 *
 * Pasó en Falube el 14/12/2026: varias facturas de materiales pagadas con un
 * solo cheque, y una de ellas era material para un socio. Esa parte no es costo
 * de la empresa: es un retiro suyo (a cuenta de futuras utilidades, como todo
 * retiro). Antes no había cómo: el retiro se carga en Socios y arma su propio
 * cheque, y el cheque de la compra no se podía partir entre los gastos y él.
 *
 * Es un movimiento de Socios `retiro`, forma `en_especie`, atado al gasto: uno
 * por socio, con lo que suman sus facturas (o partes). No mueve la caja: la
 * plata salió con el pago del gasto, y el flujo la muestra en esa porción del
 * pago como "Retiro de socio". Se crea, se corrige y se borra con el gasto.
 */
export async function sincronizarRetirosDelReparto({ gastoId = null, gastoAdminId = null, filas, fecha, descripcion, proveedor, usuarioId, transaction }) {
  const duenio = gastoAdminId ? { gasto_admin_id: gastoAdminId } : { gasto_id: gastoId };
  // Una nota de crédito del socio le resta a sus facturas.
  const porSocio = new Map();
  for (const f of filas || []) {
    if (!f.socio_id) continue;
    porSocio.set(Number(f.socio_id), r2((porSocio.get(Number(f.socio_id)) || 0) + Number(f.importe)));
  }
  const existentes = await MovimientoSocio.findAll({ where: { ...duenio, tipo: "retiro", forma: EN_ESPECIE }, transaction });
  const vivos = new Set();
  for (const [socioId, importe] of porSocio.entries()) {
    if (!(importe > 0)) {
      throw new RepartoError("Lo que va a un socio tiene que sumar más de cero: una nota de crédito no puede ser todo su retiro.");
    }
    const socio = await Socio.findByPk(socioId, { transaction });
    if (!socio) throw new RepartoError("El socio elegido para una parte del gasto no existe.");
    const texto = `Material de la compra${proveedor ? ` a ${proveedor}` : ""}: ${descripcion || "gasto"}`;
    const datos = { socio_id: socioId, tipo: "retiro", forma: EN_ESPECIE, fecha, importe, descripcion: texto.slice(0, 300), ...duenio };
    const previo = existentes.find((m) => Number(m.socio_id) === socioId);
    if (previo) {
      await previo.update(datos, { transaction });
      vivos.add(previo.id);
    } else {
      const nuevo = await MovimientoSocio.create({ ...datos, creado_por_id: usuarioId || null }, { transaction });
      vivos.add(nuevo.id);
    }
  }
  // Se borra del todo: sale del reparto del gasto, que se rehace en cada
  // corrección. Si fuera a la papelera, mandar el gasto a la papelera poco
  // después y restaurarlo lo traía de vuelta junto con el de ahora.
  for (const m of existentes) if (!vivos.has(m.id)) await m.destroy({ force: true, transaction });
}

// Gasto de obra a la papelera / restaurado: lo que la otra empresa quedó debiendo
// por su parte lo acompaña. Antes el gasto se borraba y la empresa seguía debiendo
// una compra que ya no estaba (04/12/2026). Con cobros imputados, no se borra.
const CREDITO_DEL_REPARTO = { cheque_id: null, pago_id: null, sentido: "nos_deben" };
export async function quitarCreditosDelReparto(duenio, { transaction }) {
  await borrarDeudasSinDevoluciones({ ...duenio, ...CREDITO_DEL_REPARTO }, { transaction });
}
export async function restaurarCreditosDelReparto(duenio, { transaction }) {
  await ObligacionRelacionada.restore({ where: { ...duenio, ...CREDITO_DEL_REPARTO }, transaction });
}

// ── Gastos de casa central ───────────────────────────────────────────────
// Un gasto de oficina es de estructura: se prorratea entre las obras activas
// (routes/gastosAdmin.js, prorrateo_snapshot). Con el tilde "se reparte",
// cada factura puede ir entera a estructura, entera a una obra, o partirse:
// una parte a estructura y el resto directo a una o más obras, con su importe.
// Sin otra empresa: eso es de los gastos de obra.
//
// Solo se guardan filas por lo que va directo a una obra. Lo que no está en
// ninguna fila es estructura: así un gasto sin reparto sigue siendo, entero,
// el gasto de estructura de siempre.

const destinoAdmin = (x) => (!vacio(x?.obra_id) && x.obra_id !== "oficina" && !esOficina(x) ? Number(x.obra_id) : null);
// Lo que se llevó un socio (14/12/2026): tampoco es estructura, es un retiro suyo.
const socioAdmin = (x) => (!vacio(x?.socio_id) ? Number(x.socio_id) : null);
const claveAdmin = (x) => (destinoAdmin(x) ? `o${destinoAdmin(x)}` : socioAdmin(x) ? `s${socioAdmin(x)}` : "estructura");

/** Revisa el reparto de un gasto de oficina. Devuelve el problema, o null. */
export function validarRepartoAdmin(facturas, repartoMultiple) {
  if (!repartoMultiple) return null;
  const lista = facturas || [];
  if (lista.length === 0) {
    return "Para asignar parte del gasto a obras hay que cargar sus facturas: cada una dice qué parte va a qué obra.";
  }
  const pesos = (n) => `$${Number(n || 0).toLocaleString("es-AR")}`;
  for (const [i, f] of lista.entries()) {
    const rotulo = f.nro_comprobante ? `la factura N° ${f.nro_comprobante}` : `la factura ${i + 1}`;
    const partes = Array.isArray(f.partes) ? f.partes : [];
    if (partes.length === 0) {
      // Entera a estructura, a una obra o a un socio: a uno solo.
      if (destinoAdmin(f) && socioAdmin(f)) return `${rotulo} va a una obra o a un socio, no a los dos.`;
      continue;
    }
    if (partes.length < 2) {
      return `${rotulo} está marcada como repartida pero tiene un solo destino. Agregá el otro, o destildala.`;
    }
    const vistos = new Set();
    for (const [j, p] of partes.entries()) {
      if (!(Number(p.importe) > 0)) return `En ${rotulo}, el renglón ${j + 1} necesita un importe mayor a 0.`;
      if (destinoAdmin(p) && socioAdmin(p)) return `En ${rotulo}, el renglón ${j + 1} va a una obra o a un socio, no a los dos.`;
      const clave = claveAdmin(p);
      if (vistos.has(clave)) {
        const que = clave === "estructura" ? "casa central" : clave.startsWith("s") ? "el mismo socio" : "la misma obra";
        return `En ${rotulo} hay dos renglones para ${que}: sumalos en uno solo.`;
      }
      vistos.add(clave);
    }
    const suma = r2(partes.reduce((s, p) => s + Number(p.importe), 0));
    const total = r2(f.monto_total);
    if (Math.abs(suma - total) > 0.01) {
      const falta = r2(total - suma);
      return `En ${rotulo} el reparto suma ${pesos(suma)} y la factura dice ${pesos(total)}: ` +
        (falta > 0 ? `faltan ${pesos(falta)}.` : `sobran ${pesos(-falta)}.`);
    }
  }
  return null;
}

/**
 * Deja guardado el reparto de un gasto de oficina: la obra de cada factura que
 * va entera a una, y una fila por factura y obra con lo que va directo. Se
 * llama después de sincronizar las facturas (se aparean por su orden).
 */
export async function sincronizarRepartoAdmin({ gastoAdminId, facturas, repartoMultiple, transaction }) {
  const guardadas = await FacturaGasto.findAll({
    where: { gasto_admin_id: gastoAdminId }, order: [["orden", "ASC"], ["id", "ASC"]], transaction,
  });
  // Las filas sin factura son el reparto de un pago sin comprobante (Gastos →
  // Seguros, guardarRepartoDirecto): el formulario del gasto no las muestra, así
  // que corregir el gasto no las toca. Solo un reparto por factura las reemplaza.
  await GastoObra.destroy({ where: { gasto_admin_id: gastoAdminId, factura_gasto_id: { [Op.ne]: null } }, transaction });

  const filas = [];
  for (const [i, f] of guardadas.entries()) {
    const enviada = (facturas || [])[i] || {};
    const partes = repartoMultiple && Array.isArray(enviada.partes) ? enviada.partes : [];
    const obraEntera = repartoMultiple && !partes.length ? destinoAdmin(enviada) : null;
    // Entera a un socio: el material que se llevó él (un retiro, no estructura).
    const socioEntero = repartoMultiple && !partes.length && !obraEntera ? socioAdmin(enviada) : null;
    // En casa central lo que no va a una obra (ni a un socio) queda en la oficina.
    const enOficina = !obraEntera && !socioEntero && !partes.length;
    if (Number(f.obra_id || 0) !== Number(obraEntera || 0) || Number(f.socio_id || 0) !== Number(socioEntero || 0)
        || f.cuenta_relacionada_id || !!f.oficina !== enOficina) {
      await f.update({ obra_id: obraEntera, socio_id: socioEntero, cuenta_relacionada_id: null, oficina: enOficina }, { transaction });
    }
    // La nota de crédito le resta a la obra (ver repartoDesdeFacturas).
    const s = f.clase === "nota_credito" ? -1 : 1;
    if (obraEntera) filas.push({ obra_id: obraEntera, factura_gasto_id: f.id, importe: r2(s * f.monto_total) });
    if (socioEntero) filas.push({ obra_id: null, socio_id: socioEntero, factura_gasto_id: f.id, importe: r2(s * f.monto_total) });
    for (const p of partes) {
      const obra = destinoAdmin(p);
      const socio = obra ? null : socioAdmin(p);
      if (obra) filas.push({ obra_id: obra, factura_gasto_id: f.id, importe: r2(s * p.importe) });
      else if (socio) filas.push({ obra_id: null, socio_id: socio, factura_gasto_id: f.id, importe: r2(s * p.importe) });
    }
  }
  if (filas.length) {
    const directas = await GastoObra.count({ where: { gasto_admin_id: gastoAdminId, factura_gasto_id: null }, transaction });
    if (directas) {
      await GastoObra.destroy({ where: { gasto_admin_id: gastoAdminId, factura_gasto_id: null }, transaction });
      // Lo que ese reparto le había dejado a otra empresa se va con él.
      await sincronizarCreditosDelReparto({ gastoAdminId, filas: [], transaction });
    }
  }
  for (const fila of filas) await GastoObra.create({ gasto_admin_id: gastoAdminId, ...fila }, { transaction });
  return filas;
}

// ── El reparto de un pago sin factura (Gastos → Seguros) ─────────────────
// El seguro del personal se le paga todo junto a la aseguradora y no trae
// factura (pedido de la contadora de Falube, 01/12/2026): el reparto por
// factura no le sirve. Acá el pago entero se reparte: cuánto va a cada obra; lo
// que no va a ninguna queda en la oficina (estructura), como en todo gasto de
// casa central. Las filas no tienen factura (`factura_gasto_id` null).

// Una parte puede ir también a OTRA EMPRESA (`cuenta_relacionada_id`): en
// Falube, el seguro de un empleado de MDF va en el mismo pago a Sura (pedido de
// las contadoras, 01/12/2026). No es costo de Falube: queda como lo que MDF le
// debe (Deudas y créditos), igual que lo comprado por cuenta de otra empresa en
// un gasto de obra.

/** Revisa el reparto de un pago entre obras (y otras empresas). Devuelve el problema, o null. */
export function validarRepartoDirecto(partes, monto) {
  const lista = Array.isArray(partes) ? partes : [];
  const pesos = (n) => `$${Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const vistas = new Set();
  for (const [i, p] of lista.entries()) {
    const obra = Number(p?.obra_id) || 0, cuenta = Number(p?.cuenta_relacionada_id) || 0;
    if (!(obra > 0) && !(cuenta > 0)) return `El renglón ${i + 1} no dice a qué obra o empresa va.`;
    if (obra > 0 && cuenta > 0) return `El renglón ${i + 1} va a una obra o a otra empresa, no a las dos.`;
    if (!(Number(p.importe) > 0)) return `El renglón ${i + 1} necesita un importe mayor a 0.`;
    const clave = obra ? `o${obra}` : `c${cuenta}`;
    if (vistas.has(clave)) return `Hay dos renglones para la misma ${obra ? "obra" : "empresa"}: sumalos en uno solo.`;
    vistas.add(clave);
  }
  const suma = r2(lista.reduce((s, p) => s + Number(p.importe), 0));
  if (suma > r2(monto) + 0.01) return `El reparto suma ${pesos(suma)} y el pago es de ${pesos(monto)}: sobran ${pesos(suma - r2(monto))}.`;
  return null;
}

/**
 * Deja guardado el reparto de un pago entre obras y otras empresas (reemplaza el
 * que tenía) y el crédito con cada empresa: lo que pagamos por ella.
 */
export async function guardarRepartoDirecto({ gastoAdminId, partes, fecha, descripcion, usuarioId, transaction }) {
  await GastoObra.destroy({ where: { gasto_admin_id: gastoAdminId }, transaction });
  const filas = (partes || []).map((p) => {
    const cuenta = Number(p.cuenta_relacionada_id) || null;
    const personas = Number.isInteger(Number(p.personas)) && Number(p.personas) > 0 ? Number(p.personas) : null;
    return { gasto_admin_id: gastoAdminId, obra_id: cuenta ? null : Number(p.obra_id), cuenta_relacionada_id: cuenta, importe: r2(p.importe), personas, factura_gasto_id: null };
  });
  for (const f of filas) await GastoObra.create(f, { transaction });
  await sincronizarCreditosDelReparto({ gastoAdminId, filas, fecha, descripcion, usuarioId, transaction, prefijo: "Pagado por cuenta de" });
  return filas;
}

/**
 * Un pago repartido por CANTIDAD DE PERSONAS (el seguro del personal: cada
 * persona vale lo mismo). `personas`: [{ clave, n }] de las obras y otras
 * empresas; `personasOficina`: las de la oficina. Devuelve { clave → importe },
 * con "oficina" si tiene personas, y entre todos suman el pago al centavo: se
 * reparte en centavos enteros y los que sobran van, de a uno, a los que más
 * perdieron al redondear. Antes el centavo quedaba suelto y la contadora de
 * Falube cargó un gasto de $0,01 para que cerrara con el banco. Null si no hay
 * ninguna persona. LA MISMA CUENTA está en el front (utils/repartoPersonas.js,
 * para mostrarla antes de guardar): si se cambia una, cambiar la otra.
 */
export function repartirPorPersonas(monto, personas = [], personasOficina = 0) {
  const items = (personas || []).filter((p) => Number(p.n) > 0).map((p) => ({ clave: p.clave, n: Number(p.n) }));
  if (Number(personasOficina) > 0) items.push({ clave: "oficina", n: Number(personasOficina) });
  const total = items.reduce((s, x) => s + x.n, 0);
  if (!(total > 0)) return null;
  const centavos = Math.round(Number(monto) * 100);
  let asignados = 0;
  for (const x of items) {
    const exacto = (centavos * x.n) / total;
    x.c = Math.floor(exacto);
    x.resto = exacto - x.c;
    asignados += x.c;
  }
  const orden = [...items].sort((a, b) => b.resto - a.resto || b.n - a.n);
  for (let i = 0, faltan = centavos - asignados; faltan > 0; i++, faltan--) orden[i % orden.length].c++;
  return Object.fromEntries(items.map((x) => [x.clave, x.c / 100]));
}

/** Map gasto_admin_id → filas de reparto. */
export async function repartosPorGastoAdmin(ids, transaction) {
  const mapa = new Map();
  if (!ids || ids.length === 0) return mapa;
  const filas = await GastoObra.findAll({ where: { gasto_admin_id: { [Op.in]: ids } }, order: [["id", "ASC"]], transaction });
  for (const f of filas) {
    if (!mapa.has(f.gasto_admin_id)) mapa.set(f.gasto_admin_id, []);
    mapa.get(f.gasto_admin_id).push(f);
  }
  return mapa;
}

/**
 * Las porciones de un gasto de oficina: lo que va directo a cada obra, y lo
 * que queda en estructura (obra_id null), sobre 1. Sin filas, todo es
 * estructura, como siempre.
 */
export function porcionesDeAdmin(gasto, filas = []) {
  const monto = Number(gasto.monto ?? gasto.monto_total ?? 0);
  if (!filas || !filas.length || !(monto > 0)) return [{ obra_id: null, cuenta_relacionada_id: null, socio_id: null, porcion: 1 }];
  // Por destino: una obra, otra empresa (la parte que pagamos por ella) o un
  // socio (el material que se llevó).
  const porDestino = new Map();
  for (const f of filas) {
    const clave = f.cuenta_relacionada_id ? `c${f.cuenta_relacionada_id}` : f.socio_id ? `s${f.socio_id}` : `o${Number(f.obra_id)}`;
    const d = porDestino.get(clave) || {
      obra_id: esAjena(f) ? null : Number(f.obra_id), cuenta_relacionada_id: f.cuenta_relacionada_id || null, socio_id: f.socio_id || null, importe: 0,
    };
    d.importe += Number(f.importe);
    porDestino.set(clave, d);
  }
  // Si el reparto suma más que el gasto (se le bajó el monto después de
  // repartirlo), las obras se llevan el gasto entero en la misma proporción:
  // nunca más de lo que se pagó.
  const sumaFilas = [...porDestino.values()].reduce((s, v) => s + v.importe, 0);
  const base = Math.max(monto, sumaFilas);
  const directas = [...porDestino.values()].map((d) => ({
    obra_id: d.obra_id, cuenta_relacionada_id: d.cuenta_relacionada_id, socio_id: d.socio_id, porcion: Math.min(1, d.importe / base),
  }));
  const asignado = directas.reduce((s, d) => s + d.porcion, 0);
  const estructura = Math.max(0, 1 - asignado);
  return estructura > 1e-9 ? [...directas, { obra_id: null, cuenta_relacionada_id: null, socio_id: null, porcion: estructura }] : directas;
}
