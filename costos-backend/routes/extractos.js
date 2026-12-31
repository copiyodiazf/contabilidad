// Conciliación bancaria: subir el resumen del banco, enganchar cada movimiento
// con lo que es en el sistema (un cheque, uno o varios gastos, un movimiento de
// socio, una inversión, un cobro…) y dejar registro de quién lo confirmó. Con
// eso, el resumen se lee como la hoja que armaba la contadora a mano: cada
// movimiento en su rubro, lo que falta aparte, y la diferencia con el banco.
//
// El sistema PROPONE, la persona CONFIRMA. Nada se aplica solo, ni siquiera lo
// que el motor marca como confianza alta: una conciliación mal hecha en
// silencio es peor que una conciliación no hecha.

import express from "express";
import { Op, QueryTypes } from "sequelize";
import { sequelize } from "../database.js";
import ExtractoBancario from "../models/ExtractoBancario.js";
import MovimientoBancario from "../models/MovimientoBancario.js";
import MovimientoBancarioEnganche, { TIPOS_ENGANCHE } from "../models/MovimientoBancarioEnganche.js";
import Cheque from "../models/Cheque.js";
import Gasto from "../models/Gasto.js";
import Obra from "../models/Obra.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import RubroFlujo from "../models/RubroFlujo.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import MovimientoSocio, { EN_ESPECIE } from "../models/MovimientoSocio.js";
import Socio from "../models/Socio.js";
import InversionFinanciera from "../models/InversionFinanciera.js";
import RescateInversion from "../models/RescateInversion.js";
import CobroSinImputar from "../models/CobroSinImputar.js";
import Certificado from "../models/Certificado.js";
import AnticipoObra from "../models/AnticipoObra.js";
import MovimientoFondos from "../models/MovimientoFondos.js";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import CancelacionRelacionada from "../models/CancelacionRelacionada.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";
import Caja from "../models/Caja.js";
import MovimientoCaja from "../models/MovimientoCaja.js";
import Usuario from "../models/Usuario.js";
import Empleado from "../models/Empleado.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import uploadExtracto from "../middlewares/uploadExtracto.js";
import { parsearExtracto, renglonesQueNoCierran, signosAlReves, avisoDeSignos, bancoDeNombre, soloUnMes, nombreDeMes } from "../utils/extractoBancario.js";
import { revisarConIA, iaConfigurada } from "../utils/conciliacionIA.js";
import { empresa } from "../config/empresa.js";
import { proponerLote, describirDestino, normalizar, diasEntre, TOLERANCIA_REPARTO, TOLERANCIA_CENTAVOS, MISMO_IMPORTE, conCuitDeEmpleados, personasConocidas, pistasPara, esDebitoDeCheque, numerosDeCheque, detectarGastoBancario } from "../utils/conciliacion.js";
import { subirComprobante, borrarComprobante, cloudinaryConfigurado } from "../utils/cloudinary.js";
import { validar } from "../utils/validacion.js";
import { verificarPeriodo, responderSiPeriodoCerrado, PeriodoCerradoError } from "../utils/periodos.js";
import { FORMAS_CON_CHEQUES, unirCompartidos, propagarAlGrupo } from "../utils/cheques.js";
import { conPartesDelBanco, gastosPagadosPorBanco } from "../utils/pagosPorBanco.js";
import { registrarPagosDeCheque, anularPagosDeCheque } from "../utils/pagosDeCheques.js";
import { loteBancario, registrarGastoBancario, corregirGastoBancario, LoteBancarioError } from "../utils/gastosBancariosExtracto.js";
import { registrarDiferencia, borrarDiferencias, diferenciasDelMes, DiferenciaError, TOPE_DIFERENCIAS_MES } from "../utils/diferenciaExtracto.js";
import { mensajeParaPantalla } from "../utils/mensajeDeError.js";

const router = express.Router();
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fmt = (n) => Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Cuánto se estira la búsqueda de candidatos alrededor del período del
// extracto. Un cheque puede debitarse unos días después de su vencimiento.
const MARGEN_DIAS = 45;

const correr = (fecha, dias) => {
  const d = new Date(String(fecha).slice(0, 10) + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

// Las personas de las que se sabe el CUIT (utils/conciliacion.js →
// personasConocidas): el legajo, los gastos cargados con CUIT y lo ya conciliado
// en los resúmenes anteriores (un movimiento enganchado a un solo gasto).
// Lo que se mira para las pistas de lo que quedó sin propuesta (pistasPara en
// utils/conciliacion.js): más amplio que los candidatos (60 días, los gastos que
// se pagan con cheque, todos los movimientos de socios), cada uno con lo que le
// queda libre y una nota de lo que hay que saber de él.
async function registrosParaPistas(movimientos, enganchado, transaction) {
  const fechas = movimientos.map((m) => String(m.fecha).slice(0, 10)).sort();
  if (!fechas.length) return [];
  const enRango = { [Op.between]: [correr(fechas[0], -60), correr(fechas[fechas.length - 1], 60)] };
  const [gastos, gastosAdmin, cheques, socios, obligaciones, cobros, fondos] = await Promise.all([
    Gasto.findAll({ where: { fecha: enRango }, include: [{ model: Obra, as: "obra", required: false, attributes: ["nombre"] }], transaction }),
    GastoAdministrativo.findAll({ where: { fecha: enRango }, transaction }),
    Cheque.findAll({ where: { fecha_vencimiento: enRango, estado: { [Op.notIn]: ["anulado", "rechazado"] } }, transaction }),
    MovimientoSocio.findAll({ where: { fecha: enRango, forma: { [Op.ne]: EN_ESPECIE } }, include: [{ model: Socio, as: "socio", attributes: ["nombre", "cuit"] }], transaction }),
    ObligacionRelacionada.findAll({ where: { fecha: enRango, tipo: "dinero" }, include: [{ model: CuentaRelacionada, as: "cuenta", attributes: ["nombre", "cuit"] }], transaction }),
    CobroSinImputar.findAll({ where: { fecha: enRango }, transaction }),
    MovimientoFondos.findAll({ where: { fecha: enRango }, transaction }),
  ]);
  const conCheque = (f) => FORMAS_CON_CHEQUES.includes(f) ? "cargado como pagado con cheque" : null;
  const NOMBRE_TIPO_SOCIO = { retiro: "Retiro de", reintegro: "Reintegro a", aporte: "Préstamo de", gasto_pagado: "Gasto que pagó", prestamo_al_socio: "Préstamo a" };
  const lista = [
    ...gastos.map((g) => ({ tipo: "gasto", id: g.id, fecha: g.fecha, importe: Number(g.monto_total), nombre: g.proveedor, cuit: g.cuit, sentido: "debito",
      etiqueta: `gasto "${g.descripcion}"${g.proveedor ? ` de ${g.proveedor}` : ""}${g.obra?.nombre ? ` (${g.obra.nombre})` : ""}`, nota: conCheque(g.forma_pago) })),
    ...gastosAdmin.map((g) => ({ tipo: "gasto_admin", id: g.id, fecha: g.fecha, importe: Number(g.monto), nombre: g.proveedor, cuit: g.cuit, sentido: "debito",
      etiqueta: `gasto de oficina "${g.descripcion}"${g.proveedor ? ` de ${g.proveedor}` : ""}`, nota: conCheque(g.forma_pago) })),
    ...cheques.map((c) => ({ tipo: "cheque", id: c.id, fecha: c.fecha_vencimiento, importe: Number(c.importe), nombre: c.beneficiario, sentido: "debito",
      etiqueta: `cheque N° ${c.numero}${c.beneficiario ? ` a ${c.beneficiario}` : ""}`, nota: "es un cheque: si el banco lo pagó por transferencia, hay que corregir la forma de pago" })),
    ...socios.map((m) => ({ tipo: "socio", id: m.id, fecha: m.fecha, importe: Number(m.importe), nombre: m.socio?.nombre, cuit: m.socio?.cuit,
      sentido: m.tipo === "aporte" ? "credito" : "debito", etiqueta: `${NOMBRE_TIPO_SOCIO[m.tipo] || m.tipo} ${m.socio?.nombre || "un socio"}`,
      nota: m.tipo === "gasto_pagado" ? "lo pagó el socio de su bolsillo: lo que sale del banco es su reintegro" : m.caja_id ? "salió de la caja del socio, no del banco" : null })),
    ...obligaciones.map((o) => ({ tipo: "obligacion", id: o.id, fecha: o.fecha, importe: Number(o.importe), nombre: o.cuenta?.nombre, cuit: o.cuenta?.cuit,
      sentido: o.sentido === "debemos" ? "credito" : "debito", etiqueta: `${o.sentido === "debemos" ? "préstamo de" : "préstamo a"} ${o.cuenta?.nombre || "otra empresa"} (${o.concepto || "sin concepto"})`, nota: null })),
    ...cobros.map((c) => ({ tipo: "cobro", id: c.id, fecha: c.fecha, importe: Number(c.importe), nombre: c.pagador, sentido: "credito", etiqueta: `cobro sin obra de ${c.pagador || "?"}`, nota: null })),
    ...fondos.map((m) => ({ tipo: "fondos", id: m.id, fecha: m.fecha, importe: Number(m.importe), nombre: m.contraparte, sentido: m.sentido === "entrada" ? "credito" : "debito",
      etiqueta: `${m.sentido === "entrada" ? "entrada" : "salida"} "${m.descripcion}"`, nota: null })),
  ];
  // Lo que ya está enganchado entero no es pista de nada.
  return lista.map((r) => ({ ...r, importe: r2(r.importe - (enganchado.get(`${r.tipo}:${r.id}`) || 0)) })).filter((r) => r.importe > 0.009);
}

async function personasDeLaEmpresa(empleados, transaction) {
  const gastosConCuit = await sequelize.query(
    `SELECT DISTINCT proveedor, cuit FROM gastos WHERE cuit IS NOT NULL AND cuit <> '' AND proveedor IS NOT NULL AND deletedAt IS NULL
     UNION SELECT DISTINCT proveedor, cuit FROM gastos_administrativos WHERE cuit IS NOT NULL AND cuit <> '' AND proveedor IS NOT NULL AND deletedAt IS NULL`,
    { type: QueryTypes.SELECT, transaction }
  );
  const conciliados = await sequelize.query(
    `SELECT m.descripcion, COALESCE(g.proveedor, ga.proveedor) AS proveedor
       FROM movimientos_bancarios m
       JOIN movimientos_bancarios_enganches e ON e.movimiento_id = m.id
       LEFT JOIN gastos g ON e.tipo = 'gasto' AND g.id = e.destino_id
       LEFT JOIN gastos_administrativos ga ON e.tipo = 'gasto_admin' AND ga.id = e.destino_id
      WHERE m.estado = 'conciliado' AND m.deletedAt IS NULL AND e.tipo IN ('gasto', 'gasto_admin') AND e.es_diferencia = 0
        AND (SELECT COUNT(*) FROM movimientos_bancarios_enganches x WHERE x.movimiento_id = m.id AND x.es_diferencia = 0) = 1`,
    { type: QueryTypes.SELECT, transaction }
  );
  // Las transferencias traen el nombre y el CUIT de quien cobra.
  const transferencias = await sequelize.query(
    "SELECT descripcion FROM movimientos_bancarios WHERE descripcion LIKE '%Cl.Rec.:%' AND deletedAt IS NULL",
    { type: QueryTypes.SELECT, transaction }
  );
  return personasConocidas({ empleados, gastosConCuit, conciliados, transferencias: transferencias.map((t) => t.descripcion) });
}

// ── Los destinos posibles ────────────────────────────────────────────────
// Todo lo que mueve plata en el sistema, acotado por fechas para no cargar
// años de historia en memoria.
async function buscarCandidatos(movimientos, { transaction, margen = MARGEN_DIAS } = {}) {
  const fechas = movimientos.map((m) => String(m.fecha).slice(0, 10)).sort();
  if (fechas.length === 0) return {};
  const desde = correr(fechas[0], -margen);
  const hasta = correr(fechas[fechas.length - 1], margen);
  const enRango = { [Op.between]: [desde, hasta] };
  const plano = (lista) => lista.map((x) => (typeof x.toJSON === "function" ? x.toJSON() : x));

  // Los números que trae el banco (el comprobante de un cheque): un cheque se
  // busca también por su número, aunque venza lejos de las fechas del resumen.
  // Se puede debitar meses después de su fecha (el 16566863 vencía el 07/07 y
  // se debitó el 07/09), y fuera de la ventana el débito se lo llevaba otro.
  const numeros = [...new Set(movimientos.flatMap((m) => [String(m.referencia || ""), ...(String(m.descripcion || "").match(/\d{6,}/g) || [])])
    .map((x) => x.replace(/\D/g, "").replace(/^0+/, "")).filter((x) => x.length >= 6 && x.length <= 12))];

  // Un gasto con cheques entra por lo que se pagó por el banco aparte de ellos.
  const [mixtosObra, mixtosOficina] = await Promise.all(["gasto", "gasto_admin"].map((t) => gastosPagadosPorBanco(t, desde, hasta, { transaction })));
  const pagablesPorBanco = (mixtos) => ({ [Op.or]: [
    { fecha: enRango, forma_pago: { [Op.notIn]: FORMAS_CON_CHEQUES } },
    { id: mixtos, forma_pago: { [Op.in]: FORMAS_CON_CHEQUES } },
  ] });

  const [cheques, gastos, gastosAdmin, socios, inversiones, rescates, cobros, certificados, anticipos, fondos, obligaciones, cancelaciones, rubros, conceptos, empleados, cajas] = await Promise.all([
    // Un cheque que paga varias facturas se debita UNA vez por el total: se propone unido.
    Cheque.findAll({ where: { [Op.or]: [{ fecha_vencimiento: enRango }, ...(numeros.length ? [{ numero: { [Op.in]: numeros } }] : [])] }, transaction }).then(unirCompartidos),
    // De los que se pagan con cheques (echeq o físico), los cheques se enganchan por cheque.
    Gasto.findAll({ where: pagablesPorBanco(mixtosObra), include: [{ model: Obra, as: "obra", required: false, attributes: ["id", "nombre"] }], transaction }),
    GastoAdministrativo.findAll({ where: pagablesPorBanco(mixtosOficina), transaction }),
    // Los de socios que mueven plata; los que van con cheque se enganchan por su cheque.
    // Lo que salió de la caja de un socio no pasó por el banco, ni el material
    // que se llevó de una compra (salió con el pago de ese gasto).
    MovimientoSocio.findAll({ where: { fecha: enRango, tipo: { [Op.in]: ["retiro", "reintegro", "aporte"] }, forma: { [Op.notIn]: [...FORMAS_CON_CHEQUES, EN_ESPECIE] }, caja_id: null }, include: [{ model: Socio, as: "socio", attributes: ["id", "nombre", "cuit"] }], transaction }),
    InversionFinanciera.findAll({ where: { fecha_confeccion: enRango }, transaction }),
    // Cada rescate por separado: un fondo se puede rescatar en partes.
    RescateInversion.findAll({ where: { fecha: enRango }, include: [{ model: InversionFinanciera, as: "inversion", required: true }], transaction }),
    CobroSinImputar.findAll({ where: { fecha: enRango }, transaction }),
    // Un certificado que se imputó a un cobro sin obra entra por ese cobro, no aparte.
    Certificado.findAll({ where: { estado: "cobrado", fecha_cobro: enRango, cobro_sin_imputar_id: null }, include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }], transaction }),
    AnticipoObra.findAll({ where: { fecha_cobro: enRango, cobro_sin_imputar_id: null }, include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }], transaction }),
    MovimientoFondos.findAll({ where: { fecha: enRango }, include: [{ model: RubroFlujo, as: "rubro", attributes: ["id", "nombre"] }], transaction }),
    // Las deudas y créditos en dinero SUELTOS: los enganchados a un pago, un cheque o un gasto ya figuran por ahí.
    ObligacionRelacionada.findAll({ where: { fecha: enRango, tipo: "dinero", pago_id: null, cheque_id: null, gasto_id: null, gasto_admin_id: null, interes_de_id: null, caja_id: null }, include: [{ model: CuentaRelacionada, as: "cuenta", attributes: ["id", "nombre", "cuit"] }], transaction }),
    CancelacionRelacionada.findAll({ where: { fecha: enRango, forma: "dinero", medio: { [Op.in]: ["transferencia", "efectivo", "otro"] } }, include: [{ model: CuentaRelacionada, as: "cuenta", attributes: ["id", "nombre", "cuit"] }], transaction }),
    RubroFlujo.findAll({ attributes: ["id", "nombre", "categoria"], transaction }),
    ConceptoGasto.findAll({ attributes: ["id", "nombre"], transaction }),
    // El CUIT de cada empleado: los gastos de sueldos y jornales no lo guardan, y el DEBIN trae solo el CUIT.
    Empleado.findAll({ attributes: ["id", "nombre", "apellido", "cuit"], paranoid: false, transaction }),
    // Lo que se le dio a la caja de un socio, o lo que devolvió: no es gasto, pero pasó por el banco.
    MovimientoCaja.findAll({ where: { fecha: enRango, tipo: { [Op.in]: ["entrega", "devolucion"] } }, include: [{ model: Caja, as: "caja", required: false, attributes: ["id", "nombre"] }], transaction }),
  ]);
  // El concepto y el rubro, por nombre: varios gastos del mismo concepto que suman un débito.
  const nombreRubro = new Map(rubros.map((r) => [r.id, r.nombre]));
  const categoriaRubro = new Map(rubros.map((r) => [r.id, r.categoria]));
  const nombreConcepto = new Map(conceptos.map((c) => [c.id, c.nombre]));
  const conNombres = (g) => ({ ...g, rubro_nombre: nombreRubro.get(g.rubro_flujo_id) || null, rubro_categoria: categoriaRubro.get(g.rubro_flujo_id) || null, concepto_nombre: nombreConcepto.get(g.concepto_id) || null });
  const personas = await personasDeLaEmpresa(plano(empleados), transaction);
  const [deObra, deOficina] = await Promise.all([conPartesDelBanco("gasto", plano(gastos), { transaction }), conPartesDelBanco("gasto_admin", plano(gastosAdmin), { transaction })]);
  return {
    cheques: plano(cheques), gastos: conCuitDeEmpleados(deObra.map(conNombres), personas),
    gastosAdmin: conCuitDeEmpleados(deOficina.map(conNombres), personas),
    socios: plano(socios), inversiones: plano(inversiones), rescates: plano(rescates), cobros: plano(cobros), certificados: plano(certificados),
    anticipos: plano(anticipos), fondos: plano(fondos), obligaciones: conCuitDeEmpleados(plano(obligaciones), personas), cancelaciones: plano(cancelaciones),
    cajas: plano(cajas),
  };
}

// Lo ya enganchado a cada destino (en todos los resumes): un destino no recibe
// más de lo que vale, o el mismo cheque quedaría pagado dos veces.
async function enganchadoPorDestino({ transaction, excluirMovimientoId = null } = {}) {
  const filas = await sequelize.query(
    `SELECT e.tipo, e.destino_id, SUM(ABS(e.importe)) total FROM movimientos_bancarios_enganches e
     JOIN movimientos_bancarios m ON m.id = e.movimiento_id
     WHERE m.estado = 'conciliado' AND m.deletedAt IS NULL ${excluirMovimientoId ? "AND m.id <> :excluir" : ""}
     GROUP BY e.tipo, e.destino_id`,
    { type: QueryTypes.SELECT, transaction, replacements: { excluir: excluirMovimientoId } }
  );
  return new Map(filas.map((f) => [`${f.tipo}:${f.destino_id}`, Number(f.total)]));
}

// ── Cada destino, leído de la base ───────────────────────────────────────
const NOMBRE_SOCIO = { reintegro: "reintegros", retiro: "retiros", aporte: "préstamos (entraron)" };
const LECTORES = {
  cheque: (ids, t) => Cheque.findAll({ where: { id: ids }, include: [
    { model: Gasto, as: "gasto", required: false, include: [{ model: Obra, as: "obra", required: false, attributes: ["id", "nombre"] }, { model: RubroFlujo, as: "rubroFlujo", required: false, attributes: ["id", "nombre"] }] },
    { model: GastoAdministrativo, as: "gastoAdmin", required: false, include: [{ model: RubroFlujo, as: "rubroFlujo", required: false, attributes: ["id", "nombre"] }] },
  ], transaction: t }),
  gasto: (ids, t) => Gasto.findAll({ where: { id: ids }, include: [{ model: Obra, as: "obra", required: false, attributes: ["id", "nombre"] }, { model: RubroFlujo, as: "rubroFlujo", required: false, attributes: ["id", "nombre", "categoria"] }], transaction: t }),
  gasto_admin: (ids, t) => GastoAdministrativo.findAll({ where: { id: ids }, include: [{ model: RubroFlujo, as: "rubroFlujo", required: false, attributes: ["id", "nombre", "categoria"] }], transaction: t }),
  socio: (ids, t) => MovimientoSocio.findAll({ where: { id: ids }, include: [{ model: Socio, as: "socio", attributes: ["id", "nombre", "cuit"] }], transaction: t }),
  inversion: (ids, t) => InversionFinanciera.findAll({ where: { id: ids }, transaction: t }),
  rescate: (ids, t) => RescateInversion.findAll({ where: { id: ids }, include: [{ model: InversionFinanciera, as: "inversion", required: false, paranoid: false }], transaction: t }),
  cobro: (ids, t) => CobroSinImputar.findAll({ where: { id: ids }, transaction: t }),
  certificado: (ids, t) => Certificado.findAll({ where: { id: ids }, include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }], transaction: t }),
  anticipo: (ids, t) => AnticipoObra.findAll({ where: { id: ids }, include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }], transaction: t }),
  fondos: (ids, t) => MovimientoFondos.findAll({ where: { id: ids }, include: [{ model: RubroFlujo, as: "rubro", attributes: ["id", "nombre"] }], transaction: t }),
  obligacion: (ids, t) => ObligacionRelacionada.findAll({ where: { id: ids }, include: [{ model: CuentaRelacionada, as: "cuenta", attributes: ["id", "nombre", "cuit"] }], transaction: t }),
  cancelacion: (ids, t) => CancelacionRelacionada.findAll({ where: { id: ids }, include: [{ model: CuentaRelacionada, as: "cuenta", attributes: ["id", "nombre", "cuit"] }], transaction: t }),
  caja: (ids, t) => MovimientoCaja.findAll({ where: { id: ids }, include: [{ model: Caja, as: "caja", required: false, attributes: ["id", "nombre"] }], transaction: t }),
};
// En qué sección de la hoja va cada destino, como la arma la contadora.
function seccionDe(tipo, c) {
  switch (tipo) {
    // El cheque que se le dio a un socio para su caja no es un gasto: la plata pasó a la caja.
    case "cheque": return c.gasto || c.gastoAdmin ? "Cheques debitados" : c.caja_id ? "Plata entregada a cajas de socios" : "Cheques sin gasto asignado";
    case "gasto": return c.rubroFlujo?.nombre || "Gastos de obra sin rubro";
    case "gasto_admin": return c.rubroFlujo?.nombre || "Gastos de casa central sin rubro";
    case "socio": return `Socios: ${NOMBRE_SOCIO[c.tipo] || c.tipo}`;
    case "inversion": return "Inversiones";
    case "rescate": return "Rescates de inversiones";
    case "cobro": return "Cobros sin obra asignada";
    case "certificado": return "Certificados cobrados";
    case "anticipo": return "Anticipos cobrados";
    case "fondos": return c.rubro?.nombre || "Movimientos de fondos";
    case "obligacion": case "cancelacion": return `Deudas y créditos: ${c.cuenta?.nombre || "otra empresa"}`;
    case "caja": return c.tipo === "devolucion" ? "Devoluciones de cajas de socios" : "Plata entregada a cajas de socios";
    default: return "Otros";
  }
}
function obraDe(tipo, c) {
  if (tipo === "gasto") return c.obra?.nombre || null;
  if (tipo === "gasto_admin") return "Casa central";
  if (tipo === "cheque") return c.gasto?.obra?.nombre || (c.gastoAdmin ? "Casa central" : null);
  if (tipo === "certificado" || tipo === "anticipo") return c.obra?.nombre || null;
  return null;
}

/** Map("tipo:id" → { registro, etiqueta, detalle, seccion, obra, importe, fecha, sentido, vale }) */
async function leerDestinos(pares, { transaction } = {}) {
  const porTipo = new Map();
  for (const { tipo, destino_id } of pares) {
    if (!LECTORES[tipo] || !destino_id) continue;
    if (!porTipo.has(tipo)) porTipo.set(tipo, new Set());
    porTipo.get(tipo).add(Number(destino_id));
  }
  const salida = new Map();
  for (const [tipo, ids] of porTipo) {
    const registros = await LECTORES[tipo]([...ids], transaction);
    let planos = registros.map((r) => r.toJSON());
    if (tipo === "gasto" || tipo === "gasto_admin") planos = await conPartesDelBanco(tipo, planos, { transaction });
    for (const [i, c] of planos.entries()) {
      const r = registros[i];
      salida.set(`${tipo}:${c.id}`, { registro: r, ...describirDestino(tipo, c), seccion: seccionDe(tipo, c), obra: obraDe(tipo, c) });
    }
  }
  return salida;
}

const incluirMovimiento = [
  { model: Cheque, as: "cheque", required: false },
  { model: Gasto, as: "gasto", required: false, include: [{ model: Obra, as: "obra", required: false }] },
  { model: GastoAdministrativo, as: "gastoAdmin", required: false },
  { model: Usuario, as: "conciliadoPor", required: false, attributes: ["id", "nombre"] },
  { model: MovimientoBancarioEnganche, as: "enganches", required: false },
];

// ── El saldo del resumen y su continuidad con el anterior ────────────────
// Una planilla de Excel o un CSV no trae el saldo al cierre aparte: es el del
// último renglón. Sin esto, agosto de Falube salía con «—» en la lista y
// septiembre no podía decir que empalmaba con él (29/12/2026).
async function saldoAlCierre(extractos) {
  const cierre = new Map(extractos.map((e) => [e.id, e.saldo_final === null || e.saldo_final === undefined ? null : Number(e.saldo_final)]));
  const faltan = extractos.filter((e) => cierre.get(e.id) === null).map((e) => e.id);
  await Promise.all(faltan.map(async (id) => {
    const ultimo = await MovimientoBancario.findOne({ where: { extracto_id: id }, attributes: ["saldo"], order: [["orden", "DESC"], ["id", "DESC"]] });
    if (ultimo && ultimo.saldo !== null) cierre.set(id, Number(ultimo.saldo));
  }));
  return cierre;
}

async function controlDelSaldo(extracto, movimientos) {
  const deb = movimientos.filter((m) => Number(m.importe) < 0), cred = movimientos.filter((m) => Number(m.importe) > 0);
  const debitos = r2(-deb.reduce((s, m) => s + Number(m.importe), 0)), creditos = r2(cred.reduce((s, m) => s + Number(m.importe), 0));
  const primero = movimientos[0];
  const inicial = extracto.saldo_inicial !== null && extracto.saldo_inicial !== undefined ? Number(extracto.saldo_inicial)
    : primero && primero.saldo !== null && primero.saldo !== undefined ? r2(Number(primero.saldo) - Number(primero.importe)) : null;
  const ultimo = movimientos[movimientos.length - 1];
  const finalBanco = extracto.saldo_final !== null && extracto.saldo_final !== undefined ? Number(extracto.saldo_final)
    : ultimo && ultimo.saldo !== null && ultimo.saldo !== undefined ? Number(ultimo.saldo) : null;
  const calculado = inicial !== null ? r2(inicial + creditos - debitos) : null;
  const noCierran = renglonesQueNoCierran(movimientos.map((m) => ({ fecha: m.fecha, importe: Number(m.importe), saldo: m.saldo === null ? null : Number(m.saldo) })), inicial);

  // El anterior del mismo banco (y la misma cuenta, si se sabe).
  let continuidad = null;
  if (extracto.periodo_desde) {
    const where = { id: { [Op.ne]: extracto.id }, periodo_hasta: { [Op.lt]: extracto.periodo_desde } };
    if (extracto.banco) where.banco = extracto.banco;
    // La misma cuenta escrita de dos maneras: el resumen del BSE la lee del CBU
    // ("3003002639947032100011") y el listado a pedido trae el número solo
    // ("3002639947"). Si un número contiene al otro, es la misma.
    const digitos = (c) => String(c || "").replace(/\D/g, "");
    const mismaCuenta = (c) => !extracto.cuenta || !c || digitos(c).includes(digitos(extracto.cuenta)) || digitos(extracto.cuenta).includes(digitos(c));
    const anterior = (await ExtractoBancario.findAll({ where, order: [["periodo_hasta", "DESC"]], limit: 12 })).find((e) => mismaCuenta(e.cuenta)) || null;
    if (anterior) {
      const finAnterior = (await saldoAlCierre([anterior])).get(anterior.id);
      const mes = (f) => Number(String(f).slice(0, 4)) * 12 + Number(String(f).slice(5, 7));
      const dias = Math.round((new Date(extracto.periodo_desde) - new Date(anterior.periodo_hasta)) / 86400000);
      continuidad = {
        anterior_id: anterior.id, anterior_hasta: anterior.periodo_hasta, saldo_final_anterior: finAnterior,
        coincide: finAnterior !== null && inicial !== null ? Math.abs(finAnterior - inicial) < 0.01 : null,
        diferencia: finAnterior !== null && inicial !== null ? r2(inicial - finAnterior) : null,
        // Más de un mes entre uno y otro, o un mes salteado: del 30/06 al 03/08 van
        // 34 días y falta todo julio.
        falta_un_resumen: dias > 35 || mes(extracto.periodo_desde) - mes(anterior.periodo_hasta) > 1,
      };
    }
  }
  return {
    saldo_inicial: inicial, creditos, debitos, saldo_final: finalBanco, saldo_calculado: calculado,
    cierra: calculado !== null && finalBanco !== null ? Math.abs(calculado - finalBanco) < 0.01 : null,
    // Los que están con el signo al revés y todavía se pueden corregir (sin conciliar).
    signos_al_reves: signosAlReves(movimientos, inicial).filter((i) => movimientos[i].estado !== "conciliado").length,
    renglones_que_no_cierran: noCierran.length, primero_que_no_cierra: noCierran[0] || null, continuidad,
  };
}

// Los resúmenes de los otros bancos del mismo período (el Excel de la contadora
// trae el BSE y el Galicia juntos y se arma uno de cada uno): la pantalla los
// muestra como solapas, para que se vea siempre de qué banco es lo que se está
// conciliando. un socio estuvo cuando se subió el de octubre y no se sabía.
async function hermanosDe(extracto) {
  if (!extracto.periodo_desde || !extracto.periodo_hasta) return [];
  const otros = await ExtractoBancario.findAll({
    where: { periodo_desde: { [Op.lte]: extracto.periodo_hasta }, periodo_hasta: { [Op.gte]: extracto.periodo_desde } },
    attributes: ["id", "banco", "cuenta", "periodo_desde", "periodo_hasta", "archivo_nombre"], order: [["banco", "ASC"], ["id", "ASC"]],
  });
  if (otros.length < 2) return [];
  const filas = await sequelize.query(
    `SELECT extracto_id, estado, COUNT(*) n FROM movimientos_bancarios WHERE deletedAt IS NULL AND extracto_id IN (:ids) GROUP BY extracto_id, estado`,
    { type: QueryTypes.SELECT, replacements: { ids: otros.map((e) => e.id) } }
  );
  return otros.map((e) => {
    const de = filas.filter((f) => f.extracto_id === e.id);
    return { id: e.id, banco: e.banco, cuenta: e.cuenta, periodo_desde: e.periodo_desde, periodo_hasta: e.periodo_hasta, archivo_nombre: e.archivo_nombre,
      // Dos del mismo banco en las mismas fechas: el mismo mes subido dos veces.
      repetido: otros.some((o) => o.id !== e.id && bancoDeNombre(o.banco) && bancoDeNombre(o.banco) === bancoDeNombre(e.banco)),
      total: de.reduce((s, f) => s + Number(f.n), 0), pendientes: Number(de.find((f) => f.estado === "pendiente")?.n || 0) };
  });
}

// ── Lo conciliado con algo que después se borró ──────────────────────────
// El renglón seguía «conciliado» y solo al desplegarlo decía «(ya no existe)».
// En MDF pasó con el cheque de $ 20.000.000 del 31/07: se borró su gasto, se
// cargó de nuevo con el mismo cheque, y el banco quedó enganchado al borrado. La
// contadora creía que el de agosto (otro cheque) era ese (pedido de un socio,
// 21/12/2026). Ahora se avisa arriba, con qué se borró y cuándo, y si hay un
// reemplazo claro se ofrece pasarle el enganche.
const MODELO_DE_DESTINO = {
  cheque: Cheque, gasto: Gasto, gasto_admin: GastoAdministrativo, socio: MovimientoSocio, inversion: InversionFinanciera,
  rescate: RescateInversion, cobro: CobroSinImputar, certificado: Certificado, anticipo: AnticipoObra, fondos: MovimientoFondos,
  obligacion: ObligacionRelacionada, cancelacion: CancelacionRelacionada, caja: MovimientoCaja,
};
const dia = (f) => (f ? String(f instanceof Date ? f.toISOString() : f).slice(0, 10) : null);
const fechaAr = (f) => (f ? dia(f).split("-").reverse().join("/") : "");
const sinCeros = (n) => String(n || "").trim().replace(/^0+/, "");

// El que reemplaza a un destino borrado, si hay uno solo y es claro:
//   - un cheque: el mismo número y el mismo importe, ya debitado cerca de la
//     fecha del banco y sin otro renglón enganchado;
//   - un gasto: el mismo importe, del mismo tipo, a una semana de distancia y con
//     lugar para lo enganchado.
// Pasarle el enganche no toca el cheque ni el pago: por eso tiene que estar ya
// debitado (si no, se suelta y se concilia como siempre).
async function reemplazoDe(tipo, viejo, importeEnganchado, fechaBanco, enganchado, { transaction } = {}) {
  if (!viejo) return null;
  const libre = (x, vale) => r2(vale - (enganchado.get(`${tipo}:${x.id}`) || 0));
  let candidatos = [];
  if (tipo === "cheque") {
    const imp = Number(viejo.importe);
    candidatos = (await Cheque.findAll({ where: { importe: { [Op.between]: [imp - 0.01, imp + 0.01] }, estado: "pagado", id: { [Op.ne]: viejo.id } }, transaction }))
      .filter((c) => sinCeros(c.numero) === sinCeros(viejo.numero) && c.fecha_pago && Math.abs(diasEntre(c.fecha_pago, fechaBanco) ?? 99) <= 5
        && libre(c, Number(c.importe)) >= importeEnganchado - MISMO_IMPORTE);
  } else if (tipo === "gasto" || tipo === "gasto_admin") {
    const campo = tipo === "gasto" ? "monto_total" : "monto";
    const imp = Number(viejo[campo]);
    const f = new Date(`${dia(viejo.fecha)}T00:00:00Z`);
    const correr = (d) => new Date(f.getTime() + d * 86400000).toISOString().slice(0, 10);
    candidatos = (await MODELO_DE_DESTINO[tipo].findAll({ where: { [campo]: { [Op.between]: [imp - 0.01, imp + 0.01] }, fecha: { [Op.between]: [correr(-7), correr(7)] }, id: { [Op.ne]: viejo.id } }, transaction }))
      .filter((g) => describirDestino(tipo, g.toJSON()).vale && libre(g, Number(g[campo])) >= importeEnganchado - MISMO_IMPORTE);
  }
  if (candidatos.length !== 1) return null;
  const c = candidatos[0];
  const desc = describirDestino(tipo, c.toJSON());
  return { tipo, destino_id: c.id, etiqueta: desc.etiqueta, detalle: desc.detalle || null };
}

async function marcarBorrados(filas, enganchado) {
  const faltan = filas.filter((m) => m.estado === "conciliado").flatMap((m) => m.destinos.filter((d) => d.borrado).map((d) => ({ m, d })));
  for (const m of filas) m.con_destino_borrado = false;
  if (!faltan.length) return;
  const porTipo = new Map();
  for (const x of faltan) { if (!porTipo.has(x.d.tipo)) porTipo.set(x.d.tipo, []); porTipo.get(x.d.tipo).push(x); }
  for (const [tipo, lista] of porTipo) {
    const Modelo = MODELO_DE_DESTINO[tipo];
    const viejos = Modelo ? await Modelo.findAll({ where: { id: [...new Set(lista.map((x) => x.d.destino_id))] }, paranoid: false }) : [];
    for (const { m, d } of lista) {
      const v = viejos.find((x) => x.id === d.destino_id);
      if (v) d.etiqueta = describirDestino(tipo, v.toJSON()).etiqueta;
      d.borrado_el = v?.deletedAt ? dia(v.deletedAt) : null;
      d.reemplazo = await reemplazoDe(tipo, v, d.importe, m.fecha, enganchado);
      m.con_destino_borrado = true;
    }
  }
}

// Un cheque que el banco debitó y que no está en Cheques: se dice en el
// renglón, y si hay otro del mismo importe ya debitado, cuál es. Así se vio que
// el de $ 20.000.000 del 14/08 de MDF (N° 32440110) no era el del 31/07 (N° 32440107).
async function avisarChequesSinCargar(filas) {
  // También si el motor propone otro cheque del mismo importe: ahí es cuando más sirve.
  const deCheque = filas.filter((m) => m.estado === "pendiente" && !m.gasto_bancario && esDebitoDeCheque(m));
  if (!deCheque.length) return;
  const numeros = [...new Set(deCheque.flatMap((m) => numerosDeCheque(m)))];
  const cheques = numeros.length ? await sequelize.query(
    "SELECT id, numero, deletedAt FROM cheques WHERE TRIM(LEADING '0' FROM numero) IN (:numeros)",
    { type: QueryTypes.SELECT, replacements: { numeros } }
  ) : [];
  for (const m of deCheque) {
    const nums = numerosDeCheque(m);
    if (!nums.length) continue;
    const mios = cheques.filter((c) => nums.includes(sinCeros(c.numero)));
    if (mios.some((c) => !c.deletedAt)) continue;
    const borrado = mios.find((c) => c.deletedAt);
    const numero = borrado ? sinCeros(borrado.numero) : nums[0];
    let texto = borrado
      ? `El cheque N° ${numero} estaba cargado y se borró el ${fechaAr(borrado.deletedAt)}`
      : `El cheque N° ${numero} no está cargado en el sistema`;
    const imp = Math.abs(Number(m.importe));
    const [otro] = await sequelize.query(
      `SELECT numero, fecha_pago FROM cheques WHERE deletedAt IS NULL AND estado = 'pagado' AND ABS(importe - :imp) < 0.01
         AND fecha_pago BETWEEN DATE_SUB(:f, INTERVAL 120 DAY) AND DATE_ADD(:f, INTERVAL 120 DAY)
       ORDER BY ABS(DATEDIFF(fecha_pago, :f)) LIMIT 1`,
      { type: QueryTypes.SELECT, replacements: { imp, f: dia(m.fecha) } }
    );
    if (otro && sinCeros(otro.numero) !== numero) {
      texto += `. El de $ ${fmt(imp)} que se debitó el ${fechaAr(otro.fecha_pago)} es otro cheque: el N° ${otro.numero}`;
    }
    m.aviso_cheque = `${texto}.`;
  }
}

// Lo que el lote del banco propone cargar y ya está cargado en otro rubro: las
// comisiones por compra de títulos del Galicia de agosto de MDF estaban en
// «Comisión por compra de títulos valores» (#196 y #197), el lote no las veía
// (mira solo su rubro y su concepto) y proponía cargarlas otra vez. Así nació
// el #91, de $ 436.710,60, que hubo que borrar (un socio, 21/12/2026). Si cada
// renglón (o los del mismo día juntos) tiene un gasto de oficina por el mismo
// importe a una semana, se dice cuál y ese concepto no se carga solo: se
// engancha a mano con «Buscar».
async function avisarYaCargados(aRegistrar, filas, enganchado) {
  if (!aRegistrar?.length) return;
  const porId = new Map(filas.map((m) => [m.id, m]));
  for (const g of aRegistrar) {
    const movs = g.movimiento_ids.map((id) => porId.get(id)).filter(Boolean);
    if (!movs.length) continue;
    const d0 = dia(movs[0].fecha), d1 = dia(movs[movs.length - 1].fecha);
    const correr = (f, n) => new Date(new Date(`${f}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
    const gastos = await GastoAdministrativo.findAll({
      where: { fecha: { [Op.between]: [correr(d0, -7), correr(d1, 7)] } },
      include: [{ model: RubroFlujo, as: "rubroFlujo", required: false, attributes: ["id", "nombre"] }],
    });
    const libre = (x) => r2(Number(x.monto) - (enganchado.get(`gasto_admin:${x.id}`) || 0));
    const usados = new Set();
    const encontrados = [];
    const buscar = (importe, fecha) => gastos.find((x) => !usados.has(x.id) && Math.abs(libre(x) - importe) < 0.01
      && Math.abs(diasEntre(x.fecha, fecha) ?? 99) <= 7);
    // Primero cada renglón; después los del mismo día juntos (dos de $ 15 cargados como uno de $ 30).
    const sueltos = [];
    for (const m of movs) {
      const x = buscar(Math.abs(Number(m.importe)), m.fecha);
      if (x) { usados.add(x.id); encontrados.push({ movimiento_ids: [m.id], gasto: x }); } else sueltos.push(m);
    }
    const porDia = new Map();
    for (const m of sueltos) porDia.set(dia(m.fecha), [...(porDia.get(dia(m.fecha)) || []), m]);
    for (const [f, ms] of porDia) {
      if (ms.length < 2) continue;
      const x = buscar(r2(ms.reduce((s, m) => s + Math.abs(Number(m.importe)), 0)), f);
      if (x) { usados.add(x.id); encontrados.push({ movimiento_ids: ms.map((m) => m.id), gasto: x }); }
    }
    if (!encontrados.length) continue;
    g.ya_cargados = encontrados.map(({ movimiento_ids, gasto }) => ({
      movimiento_ids, gasto_admin_id: gasto.id,
      etiqueta: `N° ${gasto.id} «${gasto.descripcion || ""}» del ${fechaAr(gasto.fecha)}, $ ${fmt(gasto.monto)}${gasto.rubroFlujo ? ` (${gasto.rubroFlujo.nombre})` : ""}`,
    }));
  }
}

// Arma la respuesta de un extracto con sus movimientos y las propuestas frescas.
// Las propuestas se recalculan en cada lectura: si mientras tanto se cargó el
// cheque que faltaba, aparece solo sin tener que volver a subir el archivo.
async function armarDetalle(extractoId) {
  const extracto = await ExtractoBancario.findByPk(extractoId, {
    include: [{ model: Usuario, as: "subidoPor", required: false, attributes: ["id", "nombre"] }],
  });
  if (!extracto) return null;

  const movimientos = await MovimientoBancario.findAll({
    where: { extracto_id: extractoId }, include: incluirMovimiento, order: [["orden", "ASC"], ["id", "ASC"]],
  });
  const planos = movimientos.map((m) => m.toJSON());
  const hayPendientes = planos.some((m) => m.estado === "pendiente");
  const enganchado = await enganchadoPorDestino();
  const candidatos = hayPendientes ? await buscarCandidatos(planos) : {};
  // La empresa, por el CUIT del titular que trae el archivo y por el de ARCA del servidor.
  const propuestas = proponerLote(planos, candidatos, { importes: enganchado }, { cuitEmpresa: [extracto.cuit_titular, process.env.ARCA_CUIT].filter(Boolean) });
  const destinos = await leerDestinos(planos.flatMap((m) => m.enganches || []));

  const filas = planos.map((m, i) => ({
    ...m,
    destinos: (m.enganches || []).map((e) => {
      const d = destinos.get(`${e.tipo}:${e.destino_id}`);
      return { tipo: e.tipo, destino_id: e.destino_id, importe: Number(e.importe), etiqueta: d?.etiqueta || `${e.tipo} #${e.destino_id} (ya no existe)`, detalle: d?.detalle || null, donde: d?.donde || null, seccion: d?.seccion || null, obra: d?.obra || null,
        es_diferencia: !!e.es_diferencia, borrado: !d };
    }),
    // Un impuesto o una comisión del banco (va en el lote por concepto).
    del_banco: Number(m.importe) < 0 && !!detectarGastoBancario(m.descripcion || ""),
    propuesta: propuestas[i]?.sugerencia || null,
    alternativas: propuestas[i]?.alternativas || [],
    gasto_bancario: propuestas[i]?.gasto_bancario || null,
    es_ingreso: propuestas[i]?.es_ingreso || Number(m.importe) > 0,
    contraparte: propuestas[i]?.contraparte || null,
    // Un rechazo que se anula con su débito, o plata entre cuentas propias.
    nota: propuestas[i]?.nota || null,
    // Una nota que alguien tiene que mirar (plata al mismo CUIT de una empresa que usa el CUIL del dueño).
    nota_revisar: !!propuestas[i]?.nota_revisar,
  }));

  // Lo conciliado con algo que después se borró, y el cheque debitado que no está cargado.
  await marcarBorrados(filas, enganchado);
  await avisarChequesSinCargar(filas);

  const cuenta = (f) => filas.filter(f).length;
  const suma = (f) => r2(filas.filter(f).reduce((s, m) => s + Math.abs(Number(m.importe)), 0));
  // Lo que el motor ya propuso para otro movimiento no entra al lote del banco.
  const reservados = new Set(filas.filter((m) => m.estado === "pendiente" && m.propuesta)
    .flatMap((m) => (m.propuesta.tipo === "varios" ? m.propuesta.partes : [m.propuesta]).map((p) => `${p.tipo}:${p.destino_id}`)));
  // La segunda pasada: pistas para lo que quedó sin propuesta. Lo que ya está
  // propuesto para otro movimiento se dice (el gasto de $145.000 de Martínez que
  // en octubre de Falube entraba en la suma de la transferencia de $380.000).
  const sinPropuesta = filas.filter((m) => m.estado === "pendiente" && !m.propuesta && !m.gasto_bancario && (!m.nota || m.nota_revisar));
  if (sinPropuesta.length) {
    const registros = (await registrosParaPistas(sinPropuesta, enganchado)).map((r) => reservados.has(`${r.tipo}:${r.id}`)
      ? { ...r, nota: [r.nota, "ya está propuesto para otro movimiento de este resumen"].filter(Boolean).join("; ") } : r);
    for (const m of sinPropuesta) m.pistas = pistasPara(m, registros);
  }
  const bancarios = await loteBancario(filas, { banco: extracto.banco, enganchado, reservados,
    periodo: { desde: extracto.periodo_desde ? String(extracto.periodo_desde).slice(0, 10) : null, hasta: extracto.periodo_hasta ? String(extracto.periodo_hasta).slice(0, 10) : null } });
  await avisarYaCargados(bancarios.a_registrar, filas, enganchado);
  // Los renglones que van en el lote del banco no cuentan como "con propuesta alta":
  // se aceptan con su botón.
  // Cuánto se lleva registrado en diferencias con el extracto en el mes del resumen.
  const mesDelResumen = String(planos[0]?.fecha || "").slice(0, 7);
  const enDiferencias = mesDelResumen ? await diferenciasDelMes(mesDelResumen) : 0;
  return {
    extracto,
    movimientos: filas,
    bancarios,
    diferencias: { mes: mesDelResumen || null, registrado: enDiferencias, tope: TOPE_DIFERENCIAS_MES },
    hermanos: await hermanosDe(extracto),
    saldo: await controlDelSaldo(extracto, planos),
    resumen: {
      total: filas.length,
      conciliados: cuenta((m) => m.estado === "conciliado"),
      // Conciliados con algo que ya no existe: la pantalla los muestra arriba, para revisar.
      con_destino_borrado: cuenta((m) => m.estado === "conciliado" && m.con_destino_borrado),
      pendientes: cuenta((m) => m.estado === "pendiente"),
      ignorados: cuenta((m) => m.estado === "ignorado"),
      con_propuesta_alta: cuenta((m) => m.estado === "pendiente" && m.propuesta?.confianza === "alta"),
      debitos: filas.filter((m) => Number(m.importe) < 0).reduce((s, m) => s + Number(m.importe), 0),
      creditos: filas.filter((m) => Number(m.importe) > 0).reduce((s, m) => s + Number(m.importe), 0),
      // Cuánto del banco ya está enganchado con lo cargado, y cuánto falta.
      debitos_conciliados: suma((m) => Number(m.importe) < 0 && m.estado === "conciliado"),
      debitos_pendientes: suma((m) => Number(m.importe) < 0 && m.estado === "pendiente"),
      creditos_conciliados: suma((m) => Number(m.importe) > 0 && m.estado === "conciliado"),
      creditos_pendientes: suma((m) => Number(m.importe) > 0 && m.estado === "pendiente"),
      ignorados_importe: suma((m) => m.estado === "ignorado"),
    },
  };
}

// ── POST /api/extractos — subir un resumen y leerlo ──────────────────────
router.post("/", authMiddleware, hasRole(["admin", "operator"]), uploadExtracto.single("archivo"), async (req, res) => {
  let subida = null;
  try {
    if (!req.file) return res.status(400).json({ message: "Falta el archivo del resumen bancario" });

    const lectura = await parsearExtracto(req.file.buffer, req.file.mimetype, req.file.originalname);
    if (!lectura.ok) {
      // Queda anotado en el log del servidor: sin esto, un resumen que no se pudo
      // leer no dejaba rastro (la contadora, BSE de septiembre, 16/12/2026).
      console.log(`⚠️  No se pudo leer el resumen «${req.file.originalname}» (${req.file.mimetype}, ${req.file.size} bytes): ${lectura.razon}`);
      return res.status(422).json({ message: `No se pudo leer el resumen: ${lectura.razon}` });
    }

    // El archivo original es el respaldo de la conciliación: si mañana alguien
    // discute un movimiento, hay que poder volver al PDF que mandó el banco.
    if (cloudinaryConfigurado()) {
      try {
        subida = await subirComprobante(req.file.buffer, req.file.originalname);
      } catch (err) {
        console.error("⚠️  No se pudo guardar el archivo del extracto:", err.message);
      }
    }

    // Un Excel con una pestaña por banco (el que arma la contadora de MDF con el
    // BSE y el Galicia) da un resumen por banco: cada cuenta tiene su saldo y se
    // concilia sola. El banco que se escribe en la pantalla vale solo si hay uno.
    // Un resumen es un mes: lo de otros meses no se carga (soloUnMes). `mes` (AAAA-MM) lo elige; si no, el de más movimientos.
    const mesPedido = /^\d{4}-\d{2}$/.test(String(req.body.mes || "")) ? req.body.mes : null;
    const lecturas = (lectura.varias || [lectura]).map((l) => soloUnMes(l, mesPedido));
    const vacia = lecturas.find((l) => !l.movimientos.length);
    if (vacia) {
      console.log(`⚠️  El resumen «${req.file.originalname}» no trae movimientos del mes (${lectura.origen}, ${(lectura.movimientos || []).length} leídos).`);
      if (subida?.public_id) await borrarComprobante(subida.public_id, subida.resource_type);
      return res.status(422).json({ message: `El archivo no trae movimientos de ${nombreDeMes(vacia.fuera_del_mes?.mes || mesPedido)}.` });
    }
    const varias = lecturas.length > 1;
    const creados = await sequelize.transaction(async (t) => {
      const lista = [];
      for (const l of lecturas) {
        const ext = await ExtractoBancario.create(
          {
            // Si no se escribió, el que trae el archivo (el PDF del BSE, las leyendas del Galicia) o su nombre.
            banco: (!varias && req.body.banco) || l.banco || bancoDeNombre(req.file.originalname) || null,
            cuenta: (!varias && req.body.cuenta) || l.cuenta || null,
            cuit_titular: l.cuit_titular || null,
            periodo_desde: l.periodo_desde || l.movimientos[0]?.fecha || null,
            periodo_hasta: l.periodo_hasta || l.movimientos[l.movimientos.length - 1]?.fecha || null,
            saldo_inicial: l.saldo_inicial ?? null,
            saldo_final: l.saldo_final ?? null,
            archivo_nombre: varias ? `${req.file.originalname} · ${l.hoja}` : req.file.originalname,
            archivo_url: subida?.url || null,
            archivo_public_id: subida?.public_id || null,
            archivo_resource_type: subida?.resource_type || null,
            origen_parseo: ["claude", "pdf"].includes(l.origen) ? l.origen : "planilla",
            observaciones: l.observaciones || null,
            subido_por_id: req.user?.id ?? null,
          },
          { transaction: t }
        );
        await MovimientoBancario.bulkCreate(
          l.movimientos.map((m, i) => ({ ...m, extracto_id: ext.id, orden: i })),
          { transaction: t }
        );
        lista.push(ext);
      }
      return lista;
    });

    const detalle = await armarDetalle(creados[0].id);
    // Otro resumen del mismo banco para las mismas fechas: casi seguro el mismo
    // mes subido dos veces (el Excel de la contadora y después el del banco).
    // No se borra solo: se avisa, y la pantalla lo marca hasta que se borre uno.
    const nuevos = new Set(creados.map((e) => e.id));
    detalle.superpuestos = [];
    for (const e of creados) {
      if (!e.periodo_desde || !e.periodo_hasta || !bancoDeNombre(e.banco)) continue;
      const otros = await ExtractoBancario.findAll({
        where: { periodo_desde: { [Op.lte]: e.periodo_hasta }, periodo_hasta: { [Op.gte]: e.periodo_desde } },
        attributes: ["id", "banco", "archivo_nombre", "periodo_desde", "periodo_hasta", "createdAt"],
      });
      for (const o of otros) {
        if (nuevos.has(o.id) || bancoDeNombre(o.banco) !== bancoDeNombre(e.banco)) continue;
        detalle.superpuestos.push({ id: o.id, banco: o.banco, archivo_nombre: o.archivo_nombre, periodo_desde: o.periodo_desde, periodo_hasta: o.periodo_hasta, nuevo_id: e.id });
      }
    }
    detalle.fuera_del_mes = lecturas.filter((l) => l.fuera_del_mes).map((l) => ({ banco: l.banco || null, hoja: l.hoja || null, ...l.fuera_del_mes }));
    if (varias) {
      detalle.otros = creados.slice(1).map((e, i) => ({
        id: e.id, banco: e.banco, hoja: lecturas[i + 1].hoja, movimientos: lecturas[i + 1].movimientos.length,
      }));
      detalle.hoja = lecturas[0].hoja;
    }
    res.status(201).json(detalle);
  } catch (err) {
    // Si la base falló, no dejar el archivo colgado en Cloudinary.
    if (subida?.public_id) await borrarComprobante(subida.public_id, subida.resource_type);
    console.error(err);
    res.status(500).json({ message: mensajeParaPantalla(err, "Error al procesar el resumen bancario") });
  }
});

// ── GET /api/extractos — listado ─────────────────────────────────────────
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const extractos = await ExtractoBancario.findAll({
      include: [{ model: Usuario, as: "subidoPor", required: false, attributes: ["id", "nombre"] }],
      order: [["periodo_hasta", "DESC"], ["id", "DESC"]],
    });

    // Cuántos movimientos quedan sin resolver en cada uno, para que el listado
    // muestre de un vistazo qué falta terminar.
    const conteos = await MovimientoBancario.findAll({
      attributes: [
        "extracto_id",
        "estado",
        [sequelize.fn("COUNT", sequelize.col("id")), "cantidad"],
      ],
      group: ["extracto_id", "estado"],
      raw: true,
    });

    const porExtracto = {};
    for (const c of conteos) {
      const id = c.extracto_id;
      porExtracto[id] = porExtracto[id] || { total: 0, pendientes: 0, conciliados: 0, ignorados: 0 };
      const n = Number(c.cantidad);
      porExtracto[id].total += n;
      if (c.estado === "pendiente") porExtracto[id].pendientes += n;
      if (c.estado === "conciliado") porExtracto[id].conciliados += n;
      if (c.estado === "ignorado") porExtracto[id].ignorados += n;
    }

    const cierre = await saldoAlCierre(extractos);
    res.json(
      extractos.map((e) => ({
        ...e.toJSON(), saldo_final: cierre.get(e.id),
        conteo: porExtracto[e.id] || { total: 0, pendientes: 0, conciliados: 0, ignorados: 0 },
      }))
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener los extractos" });
  }
});

// ── GET /api/extractos/:id — detalle con propuestas ──────────────────────
router.get("/:id", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const detalle = await armarDetalle(req.params.id);
    if (!detalle) return res.status(404).json({ message: "Extracto no encontrado" });
    res.json(detalle);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener el extracto" });
  }
});

// ── GET /api/extractos/:id/hoja — el resumen clasificado ─────────────────
// Lo que la contadora armaba a mano a partir del extracto (pedido de un socio,
// 14/10/2026): cada movimiento en la sección de lo que es en el sistema (el
// rubro de su gasto, cheques, socios, inversiones, cobros…), lo que todavía no
// se enganchó en "Movimientos pendientes", y arriba el saldo del banco. Los
// renglones del banco que van a un mismo destino (los 281 del impuesto a los
// débitos contra un gasto del mes) se muestran juntos, en uno.
router.get("/:id/hoja", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const extracto = await ExtractoBancario.findByPk(req.params.id);
    if (!extracto) return res.status(404).json({ message: "Extracto no encontrado" });
    const movimientos = (await MovimientoBancario.findAll({
      where: { extracto_id: extracto.id }, include: [{ model: MovimientoBancarioEnganche, as: "enganches", required: false }],
      order: [["orden", "ASC"], ["id", "ASC"]],
    })).map((m) => m.toJSON());
    const destinos = await leerDestinos(movimientos.flatMap((m) => m.enganches || []));

    const secciones = new Map();
    const seccion = (nombre, sentido) => {
      const k = `${sentido}|${nombre}`;
      if (!secciones.has(k)) secciones.set(k, { nombre, sentido, total: 0, renglones: [], porDestino: new Map() });
      return secciones.get(k);
    };
    const agregar = (s, clave, datos) => {
      const r = clave ? s.porDestino.get(clave) : null;
      if (r) {
        r.importe = r2(r.importe + datos.importe);
        r.movimientos += 1;
        if (datos.fecha < r.fecha) r.fecha = datos.fecha;
        if (datos.fecha > r.hasta) r.hasta = datos.fecha;
        r.descripcion = `${r.movimientos} movimientos del banco`;
      } else {
        const nuevo = { ...datos, hasta: datos.fecha, movimientos: 1 };
        s.renglones.push(nuevo);
        if (clave) s.porDestino.set(clave, nuevo);
      }
      s.total = r2(s.total + datos.importe);
    };
    for (const m of movimientos) {
      const sentido = Number(m.importe) < 0 ? "debito" : "credito";
      const base = { fecha: String(m.fecha).slice(0, 10), descripcion: m.descripcion, referencia: m.referencia };
      if (m.estado === "pendiente") { agregar(seccion("Movimientos pendientes", sentido), null, { ...base, detalle: null, obra: null, importe: r2(Math.abs(m.importe)) }); continue; }
      if (m.estado === "ignorado") { agregar(seccion("No corresponden a nada del sistema (ignorados)", sentido), null, { ...base, detalle: null, obra: null, importe: r2(Math.abs(m.importe)) }); continue; }
      const partes = m.enganches || [];
      if (!partes.length) { agregar(seccion("Conciliados sin detalle", sentido), null, { ...base, detalle: null, obra: null, importe: r2(Math.abs(m.importe)) }); continue; }
      // Lo que el banco movió de más o de menos que lo enganchado (el redondeo de varios gastos) va con la primera parte.
      const diferencia = r2(Math.abs(m.importe) - partes.reduce((s, e) => s + Number(e.importe), 0));
      partes.forEach((e, i) => {
        const d = destinos.get(`${e.tipo}:${e.destino_id}`);
        agregar(seccion(d?.seccion || "Otros", sentido), `${e.tipo}:${e.destino_id}`, {
          ...base, detalle: d ? [d.etiqueta, d.detalle].filter(Boolean).join(" · ") : `${e.tipo} #${e.destino_id}`,
          obra: d?.obra || null, importe: r2(Number(e.importe) + (i === 0 ? diferencia : 0)),
        });
      });
    }
    // Primero lo que entró, después lo que salió de más a menos, y al final lo pendiente y lo ignorado.
    const especial = (s) => (s.nombre === "Movimientos pendientes" ? 1 : s.nombre.startsWith("No corresponden") ? 2 : 0);
    const lista = [...secciones.values()].map(({ porDestino, ...s }) => s)
      .sort((a, b) => especial(a) - especial(b) || (a.sentido === b.sentido ? b.total - a.total : a.sentido === "credito" ? -1 : 1));
    res.json({ extracto, saldo: await controlDelSaldo(extracto, movimientos), secciones: lista });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al armar la hoja del extracto" });
  }
});

// ── GET /api/extractos/:id/buscar — enganchar a mano ─────────────────────
// ?movimiento_id=  &q= (texto, CUIT o importe)  &tipo= (un tipo de destino)  &dias= (30..365)
// Cuando el sistema no propone nada (o propone otra cosa), la contadora busca
// ella el registro: todo lo del mismo sentido (si salió plata, lo que sale) con
// lo que todavía le queda libre para enganchar. Elige uno o varios, y la
// confirmación pasa por las mismas reglas que una propuesta.
const LISTA_DE = { cheque: "cheques", gasto: "gastos", gasto_admin: "gastosAdmin", socio: "socios", inversion: "inversiones", rescate: "rescates",
  cobro: "cobros", certificado: "certificados", anticipo: "anticipos", fondos: "fondos", obligacion: "obligaciones", cancelacion: "cancelaciones",
  caja: "cajas" };
router.get("/:id/buscar", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const mov = await MovimientoBancario.findOne({ where: { id: Number(req.query.movimiento_id) || 0, extracto_id: req.params.id } });
    if (!mov) return res.status(404).json({ message: "Ese movimiento no es de este resumen" });
    const dias = Math.min(365, Math.max(7, Number(req.query.dias) || 60));
    const sentido = Number(mov.importe) < 0 ? "debito" : "credito";
    const total = r2(Math.abs(Number(mov.importe)));
    const candidatos = await buscarCandidatos([mov], { margen: dias });
    const enganchado = await enganchadoPorDestino();
    // El texto: cada palabra tiene que estar; un número se busca también en el importe.
    const palabras = normalizar(req.query.q || "").split(" ").filter(Boolean);
    const comoNumero = String(req.query.q || "").replace(/[$\s.]/g, "").replace(",", ".");
    const esImporte = /^\d+(\.\d{1,2})?$/.test(comoNumero) && Number(comoNumero) > 0;
    const resultados = [];
    for (const [tipo, lista] of Object.entries(LISTA_DE)) {
      if (req.query.tipo && req.query.tipo !== tipo) continue;
      for (const c of candidatos[lista] || []) {
        const d = describirDestino(tipo, c);
        if (!d.vale || d.sentido !== sentido) continue;
        const libre = r2(d.importe - (enganchado.get(`${tipo}:${c.id}`) || 0));
        if (libre <= 0.009) continue;
        const texto = normalizar([d.etiqueta, d.detalle, d.donde, c.proveedor, c.cuit, c.beneficiario, c.numero, c.nro_comprobante, c.socio?.nombre, c.cuenta?.nombre, c.pagador, c.referencia].filter(Boolean).join(" "));
        const porTexto = palabras.length && palabras.every((w) => texto.includes(w));
        const porImporte = esImporte && (Math.abs(libre - Number(comoNumero)) < 0.01 || String(libre).includes(comoNumero)
          || (c.partes_banco || []).some((p) => Math.abs(p.importe - Number(comoNumero)) < 0.01));
        if (palabras.length && !porTexto && !porImporte) continue;
        resultados.push({
          tipo, destino_id: c.id, etiqueta: d.etiqueta, detalle: d.detalle, donde: d.donde, fecha: d.fecha, importe: d.importe, libre,
          dias: diasEntre(mov.fecha, d.fecha), exacto: Math.abs(libre - total) < MISMO_IMPORTE,
        });
      }
    }
    // Primero lo del mismo importe, después lo más cercano en fecha.
    resultados.sort((a, b) => Number(b.exacto) - Number(a.exacto) || (a.dias ?? 999) - (b.dias ?? 999) || Math.abs(a.libre - total) - Math.abs(b.libre - total));
    res.json({ movimiento: mov, total: resultados.length, resultados: resultados.slice(0, 100) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al buscar" });
  }
});

// Aplica un enganche dentro de una transacción. Devuelve el error de negocio
// como string, o null si salió bien.
//   tipo: un tipo de destino (cheque, gasto, socio…), "varios" (con `partes`),
//         "ignorar" o "desconciliar".
//   `enganchado`: lo ya enganchado a cada destino, si el que llama lo trae (una
//   tanda de cien enganches no lo vuelve a calcular cien veces); se actualiza acá.
//   `conDiferencia`: lo que el banco movió de más o de menos se registra aparte
//   (utils/diferenciaExtracto.js), así que lo del sistema se engancha por lo suyo.
async function engancharUno({ movimiento, tipo, destino_id, partes, usuarioId, sugerencia, transaction, enganchado: yaCalculado = null, conDiferencia = false, banco = null }) {
  if (tipo === "ignorar") {
    if (movimiento.estado === "conciliado") return "Ese movimiento está conciliado: soltalo primero";
    await MovimientoBancarioEnganche.destroy({ where: { movimiento_id: movimiento.id }, transaction });
    await movimiento.update(
      { estado: "ignorado", cheque_id: null, gasto_id: null, gasto_admin_id: null,
        conciliado_por_id: usuarioId ?? null, conciliado_at: new Date(), sugerencia_aplicada: null },
      { transaction }
    );
    return null;
  }

  if (tipo === "desconciliar") {
    // Soltar un movimiento devuelve el cheque a pendiente: si el débito no era
    // ese, la fecha de pago que le habíamos puesto tampoco corresponde.
    const enganches = await MovimientoBancarioEnganche.findAll({ where: { movimiento_id: movimiento.id }, transaction });
    const chequeIds = [...new Set([...enganches.filter((e) => e.tipo === "cheque").map((e) => e.destino_id), movimiento.cheque_id].filter(Boolean))];
    for (const id of chequeIds) {
      const ch = await Cheque.findByPk(id, { transaction });
      if (ch && ch.estado === "pagado") {
        await ch.update({ estado: "pendiente", fecha_pago: null }, { transaction });
        // Si el cheque paga varias facturas, las otras partes también.
        await propagarAlGrupo(ch, { estado: "pendiente", fecha_pago: null }, transaction);
        // Y el pago del gasto que había registrado el débito se anula.
        await anularPagosDeCheque(ch, { transaction });
      }
    }
    await MovimientoBancarioEnganche.destroy({ where: { movimiento_id: movimiento.id }, transaction });
    await borrarDiferencias(enganches, { usuarioId, transaction });
    await movimiento.update(
      { estado: "pendiente", cheque_id: null, gasto_id: null, gasto_admin_id: null,
        conciliado_por_id: null, conciliado_at: null, sugerencia_aplicada: null },
      { transaction }
    );
    return null;
  }

  if (movimiento.estado === "conciliado") return "Ese movimiento ya está conciliado: soltalo primero";
  const total = r2(Math.abs(Number(movimiento.importe)));
  const esDebito = Number(movimiento.importe) < 0;
  let lista;
  if (tipo === "varios") {
    if (!Array.isArray(partes) || partes.length < 2) return "Faltan los gastos que forman el pago";
    lista = partes.map((p) => ({ tipo: p.tipo, destino_id: Number(p.destino_id), importe: r2(p.importe) }));
    const suma = r2(lista.reduce((s, p) => s + p.importe, 0));
    if (!conDiferencia && Math.abs(suma - total) > TOLERANCIA_REPARTO) return `Los gastos suman $${fmt(suma)} y el banco dice $${fmt(total)}`;
  } else {
    if (!TIPOS_ENGANCHE.includes(tipo)) return `Tipo de destino inválido: ${tipo}`;
    if (!destino_id) return "Falta indicar contra qué se concilia";
    lista = [{ tipo, destino_id: Number(destino_id), importe: total }];
  }

  const destinos = await leerDestinos(lista, { transaction });
  // Un cheque que paga varios gastos (grupo_id) se debita una vez por el papel
  // entero, y así lo propone el motor (unirCompartidos). Acá se leía solo la
  // parte del id propuesto: "vale $200.000 y se le querían enganchar
  // $2.000.000", y como el lote es todo o nada, ese cheque trababa la tanda
  // entera (auditoría del 19/11/2026).
  for (const p of lista.filter((x) => x.tipo === "cheque")) {
    const d = destinos.get(`cheque:${p.destino_id}`);
    if (!d?.registro?.grupo_id) continue;
    const partes = await Cheque.findAll({ where: { grupo_id: d.registro.grupo_id }, transaction });
    const [unido] = unirCompartidos(partes);
    if (unido) d.importe = r2(unido.importe);
  }
  const enganchado = yaCalculado || await enganchadoPorDestino({ transaction, excluirMovimientoId: movimiento.id });
  // Con la diferencia aparte, lo del sistema va por lo que le queda libre: el
  // cheque de $ 100.000 entero, aunque el banco haya debitado $ 100.012,40.
  if (conDiferencia && tipo !== "varios") {
    const d = destinos.get(`${lista[0].tipo}:${lista[0].destino_id}`);
    if (d) {
      const libre = r2(d.importe - (enganchado.get(`${lista[0].tipo}:${lista[0].destino_id}`) || 0));
      if (!(libre > 0)) return `"${d.etiqueta}" ya está enganchado entero con otro movimiento`;
      lista[0].importe = libre;
    }
  }
  for (const p of lista) {
    if (!LECTORES[p.tipo]) return `Tipo de destino inválido: ${p.tipo}`;
    if (!(p.importe > 0)) return "Cada parte necesita un importe mayor a cero";
    const d = destinos.get(`${p.tipo}:${p.destino_id}`);
    if (!d) return p.tipo === "cheque" ? "El cheque no existe" : p.tipo === "gasto" ? "El gasto no existe" : p.tipo === "gasto_admin" ? "El gasto administrativo no existe" : "Ese destino no existe";
    if (d.sentido && d.sentido !== (esDebito ? "debito" : "credito")) {
      return `"${d.etiqueta}" es plata que ${d.sentido === "debito" ? "salió" : "entró"}, y este movimiento ${esDebito ? "sacó" : "trajo"} plata`;
    }
    if (p.tipo === "cheque") {
      const ch = d.registro;
      if (String(ch.estado).toLowerCase() === "anulado") return `El cheque N° ${ch.numero} está anulado`;
      if (String(ch.estado).toLowerCase() === "rechazado") return `El cheque N° ${ch.numero} fue rechazado`;
    }
    // Un mismo destino no puede recibir más plata de la que vale: eso sería pagarlo dos veces.
    const ya = enganchado.get(`${p.tipo}:${p.destino_id}`) || 0;
    if (ya > 0 && ya + p.importe > d.importe + MISMO_IMPORTE) {
      const otro = await MovimientoBancario.findOne({
        include: [{ model: MovimientoBancarioEnganche, as: "enganches", required: true, where: { tipo: p.tipo, destino_id: p.destino_id } }],
        where: { estado: "conciliado", id: { [Op.ne]: movimiento.id } }, transaction,
      });
      return `Ese destino ya está conciliado con otro movimiento${otro ? ` (del ${otro.fecha})` : ""}: tiene $${fmt(ya)} enganchados de $${fmt(d.importe)}`;
    }
    // Unos centavos de diferencia se aceptan, como en las propuestas (TOLERANCIA_CENTAVOS).
    if (ya + p.importe > d.importe + (tipo === "varios" ? TOLERANCIA_REPARTO : TOLERANCIA_CENTAVOS)) {
      return `"${d.etiqueta}" vale $${fmt(d.importe)} y se le querían enganchar $${fmt(ya + p.importe)}`;
    }
    // Un cheque se debita entero: un débito más chico lo marcaba pagado por
    // completo (con todo su grupo) y registraba el pago entero.
    if (p.tipo === "cheque" && tipo !== "varios" && Math.abs(p.importe - d.importe) > TOLERANCIA_CENTAVOS) {
      return `El cheque es de $${fmt(d.importe)} y el banco debitó $${fmt(p.importe)}: un cheque se debita entero`;
    }
  }

  // Conciliar le pone fecha de pago al cheque, así que toca el mes del
  // movimiento: si ese mes ya se informó, no se puede.
  for (const p of lista.filter((x) => x.tipo === "cheque")) {
    try {
      await verificarPeriodo(movimiento.fecha, transaction, "conciliar carga la fecha de pago del cheque");
    } catch (err) {
      return err.message;
    }
    const ch = destinos.get(`cheque:${p.destino_id}`).registro;
    // Acá está el valor real de conciliar: el extracto dice CUÁNDO se debitó,
    // y esa es la fecha de pago que al sistema le faltaba.
    await ch.update({ estado: "pagado", fecha_pago: movimiento.fecha }, { transaction });
    // Un cheque que paga varias facturas se debita una vez: todas sus partes quedan pagadas.
    await propagarAlGrupo(ch, { estado: "pagado", fecha_pago: movimiento.fecha }, transaction);
    // Debitado el cheque, queda pagado el gasto (o los gastos) que paga.
    await registrarPagosDeCheque(ch, { fecha: movimiento.fecha, transaction, usuarioId });
  }

  // La diferencia, si la hay: su gasto o su ingreso, enganchado al mismo renglón.
  let extra = null;
  const cargado = r2(lista.reduce((s, p) => s + p.importe, 0));
  const diferencia = r2(total - cargado);
  if (conDiferencia && diferencia !== 0) {
    try {
      const conQue = lista.length === 1 ? destinos.get(`${lista[0].tipo}:${lista[0].destino_id}`)?.etiqueta : `${lista.length} registros`;
      extra = await registrarDiferencia({ movimiento, diferencia, cargado, conQue, banco, usuarioId, transaction });
    } catch (err) {
      if (err instanceof DiferenciaError || err instanceof PeriodoCerradoError) return err.message;
      throw err;
    }
  }

  await MovimientoBancarioEnganche.destroy({ where: { movimiento_id: movimiento.id }, transaction });
  await MovimientoBancarioEnganche.bulkCreate([...lista, ...(extra ? [extra] : [])].map((p) => ({ movimiento_id: movimiento.id, ...p })), { transaction });
  if (yaCalculado) for (const p of lista) yaCalculado.set(`${p.tipo}:${p.destino_id}`, r2((yaCalculado.get(`${p.tipo}:${p.destino_id}`) || 0) + p.importe));
  // Las columnas de siempre, cuando el enganche es uno solo de esos tipos.
  const uno = lista.length === 1 ? lista[0] : null;
  await movimiento.update({
    estado: "conciliado",
    cheque_id: uno?.tipo === "cheque" ? uno.destino_id : null,
    gasto_id: uno?.tipo === "gasto" ? uno.destino_id : null,
    gasto_admin_id: uno?.tipo === "gasto_admin" ? uno.destino_id : null,
    conciliado_por_id: usuarioId ?? null,
    conciliado_at: new Date(),
    sugerencia_aplicada: sugerencia || null,
  }, { transaction });
  return null;
}

// ── POST /api/extractos/:id/registrar-bancarios — el lote del banco ──────
// body: { movimiento_ids: [...] }  los renglones que la pantalla mostró en el
// lote (a registrar, ya registrados y a corregir). Se recalcula el lote acá y se
// aplica entero o nada: si cambió algo desde que se mostró, no se adivina, se
// pide volver a mirar.
router.post("/:id/registrar-bancarios", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const ids = new Set((Array.isArray(req.body.movimiento_ids) ? req.body.movimiento_ids : []).map(Number));
    if (!validar(res, [[ids.size > 0, "No se recibió ningún movimiento del banco para registrar"]])) return;
    const detalle = await armarDetalle(req.params.id);
    if (!detalle) return res.status(404).json({ message: "Extracto no encontrado" });
    const { a_registrar, ya_registrados, a_corregir } = detalle.bancarios;
    const grupos = [...a_registrar.map((g) => ({ ...g, accion: "registrar" })), ...ya_registrados.map((g) => ({ ...g, accion: "conciliar" })), ...a_corregir.map((g) => ({ ...g, accion: "corregir" }))];
    // Se acepta un grupo si vino alguno de sus renglones; lo que vino y no está en ninguno, frena todo.
    const elegidos = grupos.filter((g) => g.movimiento_ids.some((id) => ids.has(id)));
    const vigentes = new Set(elegidos.flatMap((g) => g.movimiento_ids));
    if ([...ids].some((id) => !vigentes.has(id))) {
      return res.status(409).json({ message: "La propuesta cambió desde que la abriste (alguien concilió o cargó algo). Volvé a abrir el resumen y revisala." });
    }
    const banco = detalle.extracto.banco || null;
    const movs = new Map((await MovimientoBancario.findAll({ where: { extracto_id: req.params.id, id: { [Op.in]: [...vigentes] } } })).map((m) => [m.id, m]));

    let registrados = 0, corregidos = 0, conciliados = 0, enganchados = 0;
    await sequelize.transaction(async (t) => {
      // Los renglones se vuelven a leer acá adentro y bloqueados: dos pestañas
      // (o la pantalla dividida) registrando a la vez leían los dos "pendiente"
      // y cargaban dos veces el gasto del impuesto (auditoría del 19/11/2026).
      // La segunda espera, ve el estado nuevo y frena.
      for (const m of await MovimientoBancario.findAll({ where: { id: { [Op.in]: [...vigentes] } }, transaction: t, lock: t.LOCK.UPDATE })) {
        movs.set(m.id, m);
      }
      // Todos los renglones del grupo de una vez (son cientos: los débitos del
      // impuesto de un mes), con un solo control de lo que vale cada gasto.
      const engancharGrupo = async (g, destinoDe, motivo) => {
        // Repartido (`porReparto`): un renglón puede ir a más de un gasto, cada
        // parte con su importe. Si no, cada renglón entero a su gasto.
        const lista = g.partes?.length
          ? g.partes.map((x) => ({ movimiento_id: Number(x.movimiento_id), tipo: "gasto_admin", destino_id: Number(x.destino_id), importe: r2(x.importe) }))
          : g.movimiento_ids.map((id) => ({ movimiento_id: id, tipo: "gasto_admin", destino_id: destinoDe(id), importe: r2(Math.abs(Number(movs.get(id)?.importe))) }));
        if (lista.some((x) => movs.get(x.movimiento_id)?.estado !== "pendiente")) throw new Error(`${g.etiqueta}: algún renglón ya no está pendiente; volvé a abrir el resumen`);
        // Cada renglón, entero: sus partes suman lo que dice el banco.
        const porMov = new Map();
        for (const x of lista) porMov.set(x.movimiento_id, r2((porMov.get(x.movimiento_id) || 0) + x.importe));
        for (const id of g.movimiento_ids) {
          if (Math.abs((porMov.get(id) || 0) - r2(Math.abs(Number(movs.get(id)?.importe)))) >= 0.01) throw new Error(`${g.etiqueta}: el reparto no da lo que dice el banco; volvé a abrir el resumen`);
        }
        const enganchado = await enganchadoPorDestino({ transaction: t });
        const porGasto = new Map();
        for (const x of lista) porGasto.set(x.destino_id, r2((porGasto.get(x.destino_id) || 0) + x.importe));
        for (const [id, suma] of porGasto) {
          const gasto = await GastoAdministrativo.findByPk(id, { transaction: t });
          if (!gasto) throw new Error(`${g.etiqueta}: el gasto ya no existe`);
          const ya = enganchado.get(`gasto_admin:${id}`) || 0;
          if (ya + suma > Number(gasto.monto) + MISMO_IMPORTE) throw new Error(`${g.etiqueta}: el gasto "${gasto.descripcion}" vale $${fmt(gasto.monto)} y se le querían enganchar $${fmt(ya + suma)}`);
        }
        await MovimientoBancarioEnganche.bulkCreate(lista, { transaction: t });
        const destinosDe = new Map();
        for (const x of lista) destinosDe.set(x.movimiento_id, [...(destinosDe.get(x.movimiento_id) || []), x.destino_id]);
        const idsPorGasto = new Map(), partidos = [];
        for (const [id, destinos] of destinosDe) {
          if (destinos.length > 1) partidos.push(id);
          else idsPorGasto.set(destinos[0], [...(idsPorGasto.get(destinos[0]) || []), id]);
        }
        for (const [destino, ids] of idsPorGasto) {
          await MovimientoBancario.update({
            estado: "conciliado", gasto_admin_id: destino, cheque_id: null, gasto_id: null,
            conciliado_por_id: req.user?.id ?? null, conciliado_at: new Date(),
            sugerencia_aplicada: { tipo: "gasto_admin", destino_id: destino, motivo },
          }, { where: { id: ids }, transaction: t });
        }
        // El renglón partido entre gastos: como un enganche "varios", sin una sola columna.
        if (partidos.length) {
          await MovimientoBancario.update({
            estado: "conciliado", gasto_admin_id: null, cheque_id: null, gasto_id: null,
            conciliado_por_id: req.user?.id ?? null, conciliado_at: new Date(),
            sugerencia_aplicada: { tipo: "varios", motivo },
          }, { where: { id: partidos }, transaction: t });
        }
        enganchados += destinosDe.size;
      };
      for (const g of elegidos) {
        if (g.accion === "registrar") {
          await verificarPeriodo(g.fecha, t, "el gasto del banco cae en ese mes");
          const gasto = await registrarGastoBancario({ item: g, banco, usuarioId: req.user?.id, transaction: t });
          await engancharGrupo(g, () => gasto.id, `Gasto del banco registrado desde el extracto (${g.etiqueta}: ${g.cantidad} renglón(es), total del mes)`);
          registrados++;
        } else if (g.accion === "corregir") {
          await verificarPeriodo([g.fecha_gasto, g.fecha], t, "se corrige el gasto del banco de ese mes");
          const { antes } = await corregirGastoBancario({ item: g, banco, usuarioId: req.user?.id, transaction: t });
          await engancharGrupo(g, () => g.destino_id, `Gasto del banco corregido con el extracto: de $${fmt(antes)} a $${fmt(g.importe)} (${g.etiqueta})`);
          corregidos++;
        } else {
          const par = new Map((g.pares || []).map((p) => [p.movimiento_id, p.destino_id]));
          await engancharGrupo(g, (id) => par.get(id) || g.destino_id, `Gasto del banco ya cargado: el total del mes coincide (${g.etiqueta})`);
          conciliados++;
        }
      }
    });
    res.json({ registrados, corregidos, conciliados, enganchados, ...(await armarDetalle(req.params.id)) });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    // Lo que se corrige desde el gasto es un aviso, no una falla: antes salía
    // como error 500 y la contadora lo reintentaba tres veces (MDF, 16/12/2026).
    if (err instanceof LoteBancarioError) return res.status(409).json({ message: err.message });
    console.error(err);
    res.status(500).json({ message: mensajeParaPantalla(err, "Error al registrar los gastos del banco") });
  }
});

// ── POST /api/extractos/:id/revisar-con-ia — la IA mira lo que quedó ──────
// Para lo que no tiene propuesta (ni pistas que alcancen), la IA dice qué es y
// dónde se carga (utils/conciliacionIA.js). No engancha nada. Lo ya revisado no
// se vuelve a mandar (se paga), salvo que se pida con { todos: true }.
router.post("/:id/revisar-con-ia", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    if (!iaConfigurada()) return res.status(503).json({ message: "La IA no está configurada en este servidor: falta la clave de Anthropic." });
    const detalle = await armarDetalle(req.params.id);
    if (!detalle) return res.status(404).json({ message: "Extracto no encontrado" });
    const todos = req.body?.todos === true;
    const aMirar = detalle.movimientos.filter((m) => m.estado === "pendiente" && !m.propuesta && !m.gasto_bancario
      && (!m.nota || m.nota_revisar) && (todos || !m.analisis_ia));
    if (!aMirar.length) return res.json({ analizados: 0, costo_usd: 0, ...detalle });
    const rubros = (await RubroFlujo.findAll({ where: { activo: true }, attributes: ["nombre"], order: [["nombre", "ASC"]] })).map((r) => r.nombre);
    // Los socios y las otras empresas, para que sepa reconocerlos por el nombre.
    const socios = (await Socio.findAll({ attributes: ["nombre"] })).map((s) => s.nombre);
    const empresas = (await CuentaRelacionada.findAll({ attributes: ["nombre"] })).map((c) => c.nombre);
    const r = await revisarConIA({ movimientos: aMirar, empresa: empresa.razonSocial || empresa.nombre, rubros, socios, empresas });
    const cuando = new Date().toISOString();
    for (const m of aMirar) {
      const it = r.items.get(m.id);
      if (it) await MovimientoBancario.update({ analisis_ia: { ...it, modelo: r.modelo, fecha: cuando } }, { where: { id: m.id } });
    }
    console.log(`🤖 Conciliación ${req.params.id}: la IA revisó ${r.items.size} movimiento(s) · US$ ${r.costo_usd} · ${r.tokens.entrada}+${r.tokens.salida} tokens`);
    res.json({ analizados: r.items.size, costo_usd: r.costo_usd, tokens: r.tokens, ...(await armarDetalle(req.params.id)) });
  } catch (err) {
    console.error(err);
    res.status(502).json({ message: mensajeParaPantalla(err, "No se pudo revisar con la IA") });
  }
});

// ── POST /api/extractos/:id/conciliar — confirmar en lote ────────────────
// body: { enganches: [{ movimiento_id, tipo, destino_id, partes, sugerencia }] }
// tipo: un tipo de destino | "varios" (con partes: [{ tipo, destino_id, importe }])
//       | "ignorar" | "desconciliar"
// registrar_diferencia: true → lo que el banco movió de más o de menos que lo
//       cargado se registra como «Diferencia con el extracto».
router.post("/:id/conciliar", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const enganches = Array.isArray(req.body.enganches) ? req.body.enganches : [];
    if (!validar(res, [[enganches.length > 0, "No se recibió ningún movimiento para conciliar"]])) return;

    const movimientos = await MovimientoBancario.findAll({
      where: { extracto_id: req.params.id, id: { [Op.in]: enganches.map((e) => Number(e.movimiento_id)) } },
    });
    const porId = new Map(movimientos.map((m) => [m.id, m]));
    const banco = (await ExtractoBancario.findByPk(req.params.id, { attributes: ["id", "banco"] }))?.banco || null;

    const errores = [];
    let aplicados = 0;

    // Todo-o-nada: si un enganche del lote falla, no queda medio conciliado.
    await sequelize.transaction(async (t) => {
      // Releídos y bloqueados adentro: con la lectura de afuera, dos
      // confirmaciones a la vez veían el mismo movimiento pendiente y lo
      // enganchaban dos veces (con un cheque, dos pagos).
      for (const m of await MovimientoBancario.findAll({ where: { id: { [Op.in]: [...porId.keys()] } }, transaction: t, lock: t.LOCK.UPDATE })) {
        porId.set(m.id, m);
      }
      // Lo ya enganchado, una vez para toda la tanda (soltar o ignorar no lo usan).
      const soloAltas = enganches.every((e) => !["ignorar", "desconciliar"].includes(e.tipo));
      const enganchado = soloAltas ? await enganchadoPorDestino({ transaction: t }) : null;
      for (const e of enganches) {
        const mov = porId.get(Number(e.movimiento_id));
        if (!mov) { errores.push(`Movimiento ${e.movimiento_id}: no pertenece a este extracto`); continue; }

        const error = await engancharUno({
          movimiento: mov,
          tipo: e.tipo,
          destino_id: e.destino_id ? Number(e.destino_id) : null,
          partes: e.partes,
          usuarioId: req.user?.id,
          sugerencia: e.sugerencia,
          transaction: t,
          enganchado,
          conDiferencia: e.registrar_diferencia === true,
          banco,
        });
        if (error) errores.push(`Movimiento del ${mov.fecha} por $${mov.importe}: ${error}`);
        else aplicados++;
      }
      if (errores.length > 0) {
        const err = new Error("HAY_ERRORES");
        err.errores = errores;
        throw err;
      }
    });

    const detalle = await armarDetalle(req.params.id);
    res.json({ aplicados, ...detalle });
  } catch (err) {
    if (err.message === "HAY_ERRORES") {
      return res.status(409).json({
        message: "No se aplicó ningún cambio porque hubo problemas con estos movimientos:",
        errores: err.errores,
      });
    }
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al conciliar" });
  }
});

// ── POST /api/extractos/:id/reenganchar ──────────────────────────────────
// Un renglón conciliado con algo que después se borró pasa al que lo reemplaza:
// el mismo cheque cargado de nuevo, o el mismo gasto. Solo cambia a qué apunta
// el enganche: no toca el cheque ni el pago, así que no cambia ningún número del
// mes y se puede aunque el mes esté cerrado (el julio de MDF lo estaba).
// body: { movimiento_id, tipo, destino_id (el borrado), nuevo_id }
router.post("/:id/reenganchar", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const b = req.body || {};
    const mov = await MovimientoBancario.findOne({
      where: { id: Number(b.movimiento_id) || 0, extracto_id: req.params.id },
      include: [{ model: MovimientoBancarioEnganche, as: "enganches", required: false }],
    });
    if (!mov) return res.status(404).json({ message: "Ese movimiento no es de este resumen" });
    const e = (mov.enganches || []).find((x) => x.tipo === b.tipo && x.destino_id === Number(b.destino_id));
    if (mov.estado !== "conciliado" || !e) return res.status(400).json({ message: "Ese movimiento no está enganchado a eso" });
    if ((await leerDestinos([{ tipo: e.tipo, destino_id: e.destino_id }])).size) {
      return res.status(400).json({ message: "Lo que tiene enganchado sigue existiendo: no hace falta pasarlo a otro" });
    }
    const Modelo = MODELO_DE_DESTINO[e.tipo];
    const viejo = Modelo ? await Modelo.findByPk(e.destino_id, { paranoid: false }) : null;
    const reemplazo = await reemplazoDe(e.tipo, viejo, Number(e.importe), mov.fecha, await enganchadoPorDestino());
    if (!reemplazo || reemplazo.destino_id !== Number(b.nuevo_id)) {
      return res.status(409).json({ message: "No hay un reemplazo claro para lo que se borró: soltá el movimiento y enganchalo a mano" });
    }
    await sequelize.transaction(async (t) => {
      await e.update({ destino_id: reemplazo.destino_id }, { transaction: t });
      const campo = { cheque: "cheque_id", gasto: "gasto_id", gasto_admin: "gasto_admin_id" }[e.tipo];
      if (campo && mov[campo] === Number(b.destino_id)) await mov.update({ [campo]: reemplazo.destino_id }, { transaction: t });
    });
    res.json(await armarDetalle(req.params.id));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al pasar el enganche" });
  }
});

// ── POST /api/extractos/:id/corregir-signos ──────────────────────────────
// Para un resumen que se cargó antes de que la lectura lo hiciera sola: da vuelta
// los importes que el saldo del banco demuestra que están al revés (signosAlReves).
// Así no hay que soltar lo ya conciliado y subirlo de nuevo. Lo conciliado no se
// toca, y no cambia ningún gasto, cheque ni pago: solo cómo se leyó el archivo.
router.post("/:id/corregir-signos", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const extracto = await ExtractoBancario.findByPk(req.params.id);
    if (!extracto) return res.status(404).json({ message: "Extracto no encontrado" });
    const corregidos = await sequelize.transaction(async (t) => {
      const movs = await MovimientoBancario.findAll({ where: { extracto_id: extracto.id }, order: [["orden", "ASC"], ["id", "ASC"]], transaction: t, lock: t.LOCK.UPDATE });
      const lista = signosAlReves(movs, extracto.saldo_inicial).map((i) => movs[i]).filter((m) => m.estado !== "conciliado");
      for (const m of lista) await m.update({ importe: -Number(m.importe), analisis_ia: null }, { transaction: t });
      if (lista.length) await extracto.update({ observaciones: [extracto.observaciones, avisoDeSignos(lista.length)].filter(Boolean).join(" ") }, { transaction: t });
      return lista.length;
    });
    if (!corregidos) return res.status(409).json({ message: "No hay renglones sin conciliar con el signo al revés" });
    res.json({ ...(await armarDetalle(extracto.id)), corregidos });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al corregir los signos" });
  }
});

// ── DELETE /api/extractos/:id ────────────────────────────────────────────
router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const extracto = await ExtractoBancario.findByPk(req.params.id);
    if (!extracto) return res.status(404).json({ message: "Extracto no encontrado" });

    // Borrar un extracto ya conciliado dejaría cheques marcados como pagados
    // sin nada que lo respalde. Primero hay que soltar esos movimientos.
    const conciliados = await MovimientoBancario.count({
      where: { extracto_id: extracto.id, estado: "conciliado" },
    });
    if (conciliados > 0) {
      return res.status(409).json({
        message:
          `Este extracto tiene ${conciliados} movimiento(s) ya conciliados. ` +
          `Soltalos primero (botón "Soltar") y después borralo, así los cheques ` +
          `no quedan marcados como pagados sin respaldo.`,
      });
    }

    await sequelize.transaction(async (t) => {
      const ids = (await MovimientoBancario.findAll({ where: { extracto_id: extracto.id }, attributes: ["id"], paranoid: false, transaction: t })).map((m) => m.id);
      if (ids.length) await MovimientoBancarioEnganche.destroy({ where: { movimiento_id: ids }, transaction: t });
      await MovimientoBancario.destroy({ where: { extracto_id: extracto.id }, force: true, transaction: t });
      await extracto.destroy({ force: true, transaction: t });
    });
    // Un Excel con varios bancos es un solo archivo para varios resúmenes: se
    // borra cuando ya no lo usa ninguno.
    if (extracto.archivo_public_id
        && !(await ExtractoBancario.count({ where: { archivo_public_id: extracto.archivo_public_id } }))) {
      await borrarComprobante(extracto.archivo_public_id, extracto.archivo_resource_type);
    }
    res.json({ message: "Extracto eliminado" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al eliminar el extracto" });
  }
});

export default router;
