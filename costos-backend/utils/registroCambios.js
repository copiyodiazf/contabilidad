// El registro de cambios: cada alta, corrección o borrado queda anotado en
// `registro_cambios` con quién lo hizo, cuándo, desde dónde y qué decía antes y
// qué dice después (models/RegistroCambio.js).
//
// Lo pidieron los socios el 19/11/2026. Se habían corregido montos, cheques y
// gastos de producción con programas que entraban con el usuario de un
// administrador, y no había forma de saber qué se había tocado: el sistema solo
// guardaba quién cargó cada gasto. Desde ahora todo lo que cambia queda a la
// vista, venga de la pantalla, de un programa o de la empresa hermana.
//
// Se engancha a Sequelize con hooks universales: no hace falta tocar cada ruta,
// y una ruta nueva queda anotada sin que nadie se acuerde. Lo que no pasa por
// los modelos (un UPDATE escrito a mano) no se ve: esos lugares llaman a
// `anotarCambio` (hoy, solo la unificación de obras).
//
// Escribir el registro nunca hace fallar la operación: si no se puede anotar, se
// avisa en el archivo de errores y la carga sigue. Va en la misma transacción,
// así un cambio que se deshace no deja un renglón que diga que pasó.

import path from "node:path";
import { randomUUID } from "node:crypto";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import RegistroCambio from "../models/RegistroCambio.js";
import { contexto } from "./contextoPedido.js";
import * as bitacora from "./registro.js";
import { mismaClave } from "./claves.js";
import { motivoDe } from "./motivo.js";

// Lo que no se anota: lo que el sistema arma solo y rehace seguido (asientos en
// borrador, la asistencia importada, la cotización del dólar guardada para no
// volver a pedirla), lo que trae un archivo renglón por renglón (los
// movimientos de un resumen bancario, los comprobantes de ARCA: se anota el
// resumen o la importación) y la lectura de la IA. Anotarlo tapaba lo que sí
// cambió una persona.
const SIN_REGISTRO = new Set([
  "registro_cambios",
  "asientos_contables",
  "asiento_partidas",
  "asistencias",
  "cotizaciones_dolar",
  "lecturas_comprobante",
  "movimientos_bancarios",
  "comprobantes_arca",
]);

// Cómo se llama cada tabla en la pantalla.
export const NOMBRES_TABLAS = {
  gastos: "Gasto de obra",
  gastos_administrativos: "Gasto de oficina",
  facturas_gasto: "Factura de un gasto",
  gasto_obras: "Reparto de un gasto",
  cheques: "Cheque",
  chequeras: "Chequera",
  pagos: "Pago",
  pago_imputaciones: "Imputación de un pago",
  usos_saldo_a_favor: "Uso de un saldo a favor",
  comprobantes: "Comprobante adjunto",
  certificados: "Certificado",
  anticipos_obra: "Anticipo de obra",
  cobros_sin_imputar: "Cobro sin obra asignada",
  cobros_esperados: "Cobro esperado",
  documentos_descontados: "Documento descontado",
  movimientos_fondos: "Otros ingresos y movimientos de fondos",
  movimientos_socio: "Movimiento de un socio",
  socios: "Socio",
  rendiciones_caja: "Rendición de caja",
  cajas: "Caja de un socio",
  movimientos_caja: "Movimiento de la caja de un socio",
  cuentas_relacionadas: "Otra empresa (Deudas y créditos)",
  obligaciones_relacionadas: "Deuda o crédito con otra empresa",
  cancelaciones_relacionadas: "Devolución con otra empresa",
  cancelacion_imputaciones: "Imputación de una devolución",
  inversiones_financieras: "Inversión",
  rescates_inversion: "Rescate de una inversión",
  valuaciones_inversion: "Valuación de una inversión",
  bienes_uso: "Bien de uso",
  saldos_iniciales_caja: "Saldo inicial de caja",
  extractos_bancarios: "Resumen bancario",
  movimientos_bancarios_enganches: "Conciliación de un movimiento del banco",
  facturas_otra_empresa: "Factura por cuenta de otra empresa",
  importaciones_arca: "Importación de ARCA",
  periodos_cierre: "Cierre de período",
  obras: "Obra",
  presupuestos_obra: "Presupuesto de obra",
  presupuesto_items: "Renglón de presupuesto",
  fondo_reparo_movimientos: "Fondo de reparo",
  polizas_garantia: "Póliza",
  novedades_certificado: "Novedad de certificado",
  facturas: "Factura emitida",
  receptores_factura: "Receptor de facturas",
  empleados: "Empleado",
  empleados_obras: "Obra de un empleado",
  empleados_bajas: "Baja de un empleado",
  jornales: "Jornal",
  liquidaciones: "Liquidación",
  liquidacion_items: "Renglón de liquidación",
  parametros_mano_obra: "Parámetro de mano de obra",
  mapeo_obras: "Obra de la asistencia",
  proveedores: "Proveedor",
  bancos: "Banco",
  cuentas_bancarias: "Cuenta bancaria",
  rubros_flujo: "Rubro",
  conceptos_gasto: "Concepto de gasto",
  cuentas_contables: "Cuenta contable",
  configuracion: "Configuración",
  usuarios: "Usuario",
  notas_pedido: "Nota de pedido",
  notas_pedido_items: "Renglón de nota de pedido",
  cotizaciones: "Cotización",
  cotizacion_items: "Renglón de cotización",
  rubros: "Rubro de materiales",
  proveedores_rubros: "Rubro de un proveedor",
  items_glosario: "Glosario",
};

export const nombreDeTabla = (t) => NOMBRES_TABLAS[t] || String(t || "").replace(/_/g, " ");

// Un valor más largo que esto se guarda resumido: el detalle de un resumen
// bancario o la foto del prorrateo son miles de caracteres que nadie lee acá.
const LARGO = 1000;
// Nunca se guarda una contraseña, ni siquiera cifrada.
const OCULTOS = /password|token|secret/i;
// Las fechas de alta y de cambio ya son la fecha del renglón; la de borrado se
// lee como la acción (papelera / restaurado).
const SIN_INTERES = new Set(["createdAt", "updatedAt", "deletedAt"]);
// Un cambio de más registros que esto a la vez se anota como uno solo.
const TOPE = 2000;

const PROGRAMA = path.basename(process.argv[1] || "");
const ES_SERVIDOR = PROGRAMA === "server.js";
// Todo lo que cambia un programa conectado directo a la base se lee como una
// sola operación.
const PEDIDO_DEL_PROGRAMA = ES_SERVIDOR ? null : randomUUID();

// Quién hizo el cambio y desde dónde.
export function quien() {
  const s = contexto.getStore();
  const req = s?.req;
  if (!req) {
    return {
      usuario_id: null, usuario_nombre: null,
      origen: ES_SERVIDOR ? "sistema" : "directo",
      ruta: ES_SERVIDOR ? null : `programa ${PROGRAMA}`.slice(0, 255),
      pedido: s?.pedido || PEDIDO_DEL_PROGRAMA,
      ip: null, agente: null,
    };
  }
  const u = req.user || null;
  const agente = String(req.headers?.["user-agent"] || "");
  let origen;
  // Un GET no tendría que cambiar nada: si cambia, lo hizo el sistema al abrir
  // una pantalla, no la persona que la estaba mirando.
  if (req.method === "GET") origen = "automatico";
  // "La empresa hermana" solo con su clave verdadera: antes alcanzaba con
  // mandar el header, aunque la clave fuera cualquier cosa.
  else if (!u) origen = mismaClave(req.headers?.["x-clave-empresas"], process.env.CLAVE_ENTRE_EMPRESAS) ? "otra_empresa" : "sin_usuario";
  // El navegador manda Origin (la pantalla está en otro dominio) y se presenta
  // como Mozilla; un programa que usa la API, no.
  else origen = req.headers?.origin || /Mozilla\//.test(agente) ? "pantalla" : "programa";
  return {
    usuario_id: u?.id ?? null,
    usuario_nombre: (u?.nombre || u?.email || "").slice(0, 120) || null,
    origen,
    ruta: `${req.method} ${String(req.originalUrl || req.url || "").split("?")[0]}`.slice(0, 255),
    pedido: s.pedido || null,
    motivo: req.motivo || motivoDe(req),
    ip: (req.ip || "").slice(0, 64) || null,
    agente: agente.slice(0, 255) || null,
  };
}

// ── Los valores ─────────────────────────────────────────────────────────────

// El mismo dato llega distinto según de dónde se lo lea (un importe es 10 en la
// instancia y "10.00" en la base; un sí/no es true o 1): se lleva todo a una
// forma, así un cambio que no cambió nada no se anota.
function normal(attr, v) {
  if (v === undefined || v === null) return v;
  const tipo = attr?.type?.key;
  if (tipo === "BOOLEAN") return v === true || v === 1 || v === "1";
  if (["DECIMAL", "FLOAT", "DOUBLE", "REAL", "INTEGER", "BIGINT", "SMALLINT", "TINYINT", "MEDIUMINT"].includes(tipo)) {
    const n = Number(v);
    return Number.isFinite(n) ? n : String(v);
  }
  if (tipo === "DATEONLY") return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (Buffer.isBuffer(v)) return `(archivo, ${v.length} bytes)`;
  if (typeof v === "string" && (tipo === "JSON" || tipo === "JSONB")) {
    try { return JSON.parse(v); } catch { return v; }
  }
  return v;
}

const vacio = (v) => v === undefined || v === null || v === "";
const igual = (a, b) => (vacio(a) && vacio(b)) || JSON.stringify(a) === JSON.stringify(b);

function resumir(v) {
  if (typeof v === "string") return v.length > LARGO ? `${v.slice(0, 200)}… (${v.length} caracteres)` : v;
  if (v && typeof v === "object") {
    const s = JSON.stringify(v);
    return s.length > LARGO ? `(datos, ${s.length} caracteres)` : v;
  }
  return v;
}

const atributos = (M) =>
  Object.entries(M.rawAttributes || {}).filter(([k, a]) => !SIN_INTERES.has(k) && a?.type?.key !== "VIRTUAL");

function normalizados(M, fila) {
  const out = {};
  for (const [k, attr] of atributos(M)) {
    const v = normal(attr, fila?.[k]);
    if (!vacio(v)) out[k] = v;
  }
  return out;
}

const paraGuardar = (datos) =>
  Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, OCULTOS.test(k) ? "(oculto)" : resumir(v)]));

function diferencias(M, antes, despues) {
  const out = {};
  for (const [k, attr] of atributos(M)) {
    const a = normal(attr, antes?.[k]);
    const d = normal(attr, despues?.[k]);
    if (igual(a, d)) continue;
    out[k] = OCULTOS.test(k) ? ["(oculto)", "(oculto)"] : [resumir(a ?? null), resumir(d ?? null)];
  }
  return out;
}

const campoBorrado = (M) => (M.options?.paranoid ? M._timestampAttributes?.deletedAt || "deletedAt" : null);

// Si el cambio fue mandarlo a la papelera o sacarlo, se lee así y no como un
// cambio de la fecha de borrado.
function papeleraEntre(M, antes, despues) {
  const k = campoBorrado(M);
  if (!k) return null;
  const a = !vacio(antes?.[k]), d = !vacio(despues?.[k]);
  if (!a && d) return "papelera";
  if (a && !d) return "restaurado";
  return null;
}

// ── La descripción: lo que se lee sin abrir el detalle ─────────────────────

const NOMBRE = ["proveedor", "beneficiario", "nombre", "razon_social", "descripcion", "concepto",
  "contraparte", "librador", "tercero", "material_descripcion", "clave", "email", "archivo_nombre"];
const NUMERO = ["nro_comprobante", "numero", "cheque_numero", "referencia"];
const MONTO = ["monto_total", "monto", "importe", "importe_papel"];
const FECHA = ["fecha", "fecha_vencimiento", "fecha_presentacion", "desde"];
const VINCULOS = [["gasto_id", "gasto"], ["gasto_admin_id", "gasto de oficina"], ["pago_id", "pago"], ["cheque_id", "cheque"], ["obra_id", "obra"]];

const fechaAr = (f) => { const [a, m, d] = String(f).slice(0, 10).split("-"); return `${d}/${m}/${a}`; };
const pesos = (n) => `$ ${n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function describir(datos) {
  const partes = [];
  const nombre = NOMBRE.map((k) => datos[k]).find((v) => typeof v === "string" && v.trim());
  if (nombre) partes.push(nombre.trim().slice(0, 80));
  const numero = NUMERO.map((k) => datos[k]).find((v) => !vacio(v) && String(v).trim());
  if (numero != null) partes.push(`N° ${String(numero).trim().slice(0, 30)}`);
  const monto = MONTO.map((k) => datos[k]).find((v) => typeof v === "number");
  if (monto != null) partes.push(pesos(monto));
  const fecha = FECHA.map((k) => datos[k]).find((v) => /^\d{4}-\d{2}-\d{2}/.test(String(v || "")));
  if (fecha) partes.push(fechaAr(fecha));
  for (const [k, texto] of VINCULOS) if (datos[k]) partes.push(`${texto} #${datos[k]}`);
  return partes.join(" · ").slice(0, 255) || null;
}

// ── Anotar ─────────────────────────────────────────────────────────────────

const excluido = (M) => !M?.tableName || SIN_REGISTRO.has(M.tableName);
const idDe = (M, fila) => {
  const v = fila?.[M.primaryKeyAttribute];
  return v === undefined || v === null ? null : String(v);
};

async function anotar(filas, options) {
  if (!filas.length) return;
  try {
    const q = quien();
    await RegistroCambio.bulkCreate(
      filas.map((f) => ({ ...q, ...f, cambios: f.cambios ? JSON.stringify(f.cambios) : null })),
      { transaction: options?.transaction || null, hooks: false, logging: false }
    );
  } catch (err) {
    bitacora.error("No se pudo anotar un cambio en el registro de cambios", err);
  }
}

// Para lo que no pasa por los modelos (un UPDATE escrito a mano).
export async function anotarCambio({ tabla, registro_id = null, accion, descripcion = null, cambios = null }, { transaction = null } = {}) {
  await anotar([{ tabla, registro_id: registro_id == null ? null : String(registro_id), accion, descripcion: descripcion?.slice(0, 255) ?? null, cambios }], { transaction });
}

function filaDeAlta(M, valores, accion = "alta") {
  const datos = normalizados(M, valores);
  return { tabla: M.tableName, registro_id: idDe(M, valores), accion, descripcion: describir(datos), cambios: paraGuardar(datos) };
}

function filaDeCambio(M, antes, despues) {
  const papelera = papeleraEntre(M, antes, despues);
  const cambios = diferencias(M, antes, despues);
  if (!papelera && !Object.keys(cambios).length) return null;
  return {
    tabla: M.tableName, registro_id: idDe(M, despues) ?? idDe(M, antes),
    accion: papelera || "cambio",
    descripcion: describir(normalizados(M, despues)),
    cambios: Object.keys(cambios).length ? cambios : null,
  };
}

const sinHooks = { logging: false };

let instalado = false;

export function instalarRegistroCambios() {
  if (instalado) return;
  instalado = true;

  sequelize.addHook("afterCreate", "registroCambios", async function (inst, options) {
    const M = inst.constructor;
    if (excluido(M)) return;
    await anotar([filaDeAlta(M, inst.dataValues)], options);
  });

  sequelize.addHook("afterUpdate", "registroCambios", async function (inst, options) {
    const M = inst.constructor;
    if (excluido(M)) return;
    const fila = filaDeCambio(M, inst._previousDataValues, inst.dataValues);
    if (fila) await anotar([fila], options);
  });

  sequelize.addHook("afterDestroy", "registroCambios", async function (inst, options) {
    const M = inst.constructor;
    if (excluido(M)) return;
    const accion = M.options?.paranoid && !options?.force ? "papelera" : "borrado";
    await anotar([filaDeAlta(M, inst.dataValues, accion)], options);
  });

  sequelize.addHook("afterRestore", "registroCambios", async function (inst, options) {
    const M = inst.constructor;
    if (excluido(M)) return;
    await anotar([filaDeAlta(M, inst.dataValues, "restaurado")], options);
  });

  // Sin lo de antes: un upsert no lo dice. Se anota cómo quedó.
  sequelize.addHook("afterUpsert", "registroCambios", async function (resultado, options) {
    const [inst, creado] = Array.isArray(resultado) ? resultado : [resultado, null];
    const M = inst?.constructor;
    if (!inst || excluido(M)) return;
    await anotar([filaDeAlta(M, inst.dataValues, creado === false ? "cambio" : "alta")], options);
  });

  // Con individualHooks, cada uno ya pasó por afterCreate/afterUpdate/afterDestroy.
  sequelize.addHook("afterBulkCreate", "registroCambios", async function (instancias, options) {
    if (options?.individualHooks || !instancias?.length) return;
    const M = instancias[0].constructor;
    if (excluido(M)) return;
    await anotar(instancias.map((i) => filaDeAlta(M, i.dataValues)), options);
  });

  // Un Model.update() no trae las instancias: se lee cómo estaban antes y cómo
  // quedaron, por la clave, en la misma transacción.
  sequelize.addHook("beforeBulkUpdate", "registroCambios", async function (options) {
    const M = this;
    if (excluido(M) || options.individualHooks) return;
    options.__registroCampos = Object.keys(options.attributes || {});
    options.__registroAntes = await M.unscoped().findAll({
      where: options.where, transaction: options.transaction, paranoid: false, raw: true, limit: TOPE + 1, ...sinHooks,
    });
  });

  sequelize.addHook("afterBulkUpdate", "registroCambios", async function (options) {
    const M = this;
    const antes = options.__registroAntes;
    if (!antes || excluido(M)) return;
    delete options.__registroAntes;
    if (!antes.length) return;
    if (antes.length > TOPE) {
      const campos = (options.__registroCampos || []).filter((c) => !SIN_INTERES.has(c));
      await anotar([{ tabla: M.tableName, accion: "cambio", descripcion: `más de ${TOPE} registros a la vez`, cambios: { campos } }], options);
      return;
    }
    const pk = M.primaryKeyAttribute;
    const despues = await M.unscoped().findAll({
      where: { [pk]: antes.map((f) => f[pk]) }, transaction: options.transaction, paranoid: false, raw: true, ...sinHooks,
    });
    const porId = new Map(despues.map((f) => [String(f[pk]), f]));
    const filas = antes.map((a) => filaDeCambio(M, a, porId.get(String(a[pk])))).filter(Boolean);
    await anotar(filas, options);
  });

  sequelize.addHook("beforeBulkDestroy", "registroCambios", async function (options) {
    const M = this;
    if (excluido(M) || options.individualHooks) return;
    options.__registroAntes = await M.unscoped().findAll({
      where: options.where, transaction: options.transaction,
      // Sin forzar, un modelo con papelera solo se lleva lo que no estaba en ella.
      paranoid: !!M.options?.paranoid && !options.force,
      raw: true, limit: TOPE + 1, ...sinHooks,
    });
  });

  sequelize.addHook("afterBulkDestroy", "registroCambios", async function (options) {
    const M = this;
    const antes = options.__registroAntes;
    if (!antes || excluido(M)) return;
    delete options.__registroAntes;
    const accion = M.options?.paranoid && !options.force ? "papelera" : "borrado";
    if (antes.length > TOPE) {
      await anotar([{ tabla: M.tableName, accion, descripcion: `más de ${TOPE} registros a la vez` }], options);
      return;
    }
    await anotar(antes.map((a) => filaDeAlta(M, a, accion)), options);
  });

  sequelize.addHook("beforeBulkRestore", "registroCambios", async function (options) {
    const M = this;
    const k = campoBorrado(M);
    if (excluido(M) || options.individualHooks || !k) return;
    options.__registroAntes = await M.unscoped().findAll({
      where: { [Op.and]: [options.where || {}, { [k]: { [Op.ne]: null } }] },
      transaction: options.transaction, paranoid: false, raw: true, limit: TOPE + 1, ...sinHooks,
    });
  });

  sequelize.addHook("afterBulkRestore", "registroCambios", async function (options) {
    const M = this;
    const antes = options.__registroAntes;
    if (!antes || excluido(M)) return;
    delete options.__registroAntes;
    await anotar(antes.slice(0, TOPE).map((a) => filaDeAlta(M, a, "restaurado")), options);
  });
}

instalarRegistroCambios();
