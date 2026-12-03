// Las facturas de un gasto: validarlas, desglosarles el IVA y resumirlas.
//
// El gasto es la compra; las facturas son los comprobantes con que el
// proveedor la facturó. El IVA se calcula por factura (una compra puede venir
// en una A y en una B), y el gasto guarda el resumen para que el listado, la
// búsqueda, el panel y los asientos sigan leyendo un solo lugar.

import FacturaGasto from "../models/FacturaGasto.js";
import { desglosar, TIPOS_COMPROBANTE, ALICUOTAS_IVA } from "./iva.js";
import { esFecha, esMonto, enLista } from "./validacion.js";
import { problemaDePoliza, camposDePoliza, POLIZA_CAMPOS } from "./polizas.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const vacio = (v) => v === "" || v === null || v === undefined;

// 50: un lote de facturas de caución trae una por póliza vigente, y cada
// certificado con fondo de reparo sustituido suma una (antes eran 20).
export const MAX_FACTURAS = 50;

// La nota de débito suma al gasto; la de crédito resta.
export const CLASES_COMPROBANTE = ["factura", "nota_debito", "nota_credito"];
export const signoDe = (f) => (f?.clase === "nota_credito" ? -1 : 1);

// Las facturas pueden llegar como JSON string (FormData) o como array (JSON).
export function parsearFacturas(valor) {
  if (valor === undefined || valor === null || valor === "") return null;
  if (Array.isArray(valor)) return valor;
  if (typeof valor === "string") {
    try {
      const p = JSON.parse(valor);
      return Array.isArray(p) ? p : null;
    } catch {
      return null;
    }
  }
  return null;
}

// Cada factura necesita importe > 0; el tipo y la alícuota, si vienen, válidos.
export function facturasValidas(lista) {
  return (
    Array.isArray(lista) && lista.length > 0 && lista.length <= MAX_FACTURAS &&
    lista.every((f) =>
      f && esMonto(f.monto_total) &&
      (vacio(f.clase) || enLista(f.clase, CLASES_COMPROBANTE)) &&
      (vacio(f.tipo_comprobante) || enLista(f.tipo_comprobante, TIPOS_COMPROBANTE)) &&
      (vacio(f.alicuota_iva) || ALICUOTAS_IVA.includes(Number(f.alicuota_iva))) &&
      // Lo que no lleva IVA no puede ser negativo ni mayor que la factura.
      (vacio(f.no_gravado) || (Number(f.no_gravado) >= 0 && Number(f.no_gravado) <= Math.abs(Number(f.monto_total)))) &&
      (vacio(f.fecha) || esFecha(f.fecha)) &&
      // La póliza de caución, si la factura la trae (utils/polizas.js).
      !problemaDePoliza(f)
    )
  );
}

// El primer problema con la póliza de alguna factura, para decirlo tal cual.
export function problemaDePolizas(lista) {
  for (const [i, f] of (lista || []).entries()) {
    const p = problemaDePoliza(f);
    if (p) return `En ${f?.nro_comprobante ? `la factura N° ${f.nro_comprobante}` : `la factura ${i + 1}`}: ${p}.`;
  }
  return null;
}

// Cada factura con su neto e IVA calculados. `fechaGasto` es la que vale
// cuando la factura no trae fecha propia.
export function desglosarFacturas(lista, fechaGasto = null) {
  return (lista || []).map((f, i) => {
    const tipo = vacio(f.tipo_comprobante) ? null : f.tipo_comprobante;
    const alicuota = vacio(f.alicuota_iva) ? undefined : Number(f.alicuota_iva);
    const d = desglosar(f.monto_total, tipo, alicuota, f.no_gravado);
    return {
      id: f.id ? Number(f.id) : null,
      clase: enLista(f.clase, CLASES_COMPROBANTE) ? f.clase : "factura",
      nro_comprobante: vacio(f.nro_comprobante) ? null : String(f.nro_comprobante).trim(),
      fecha: vacio(f.fecha) ? fechaGasto : String(f.fecha).slice(0, 10),
      tipo_comprobante: tipo,
      no_gravado: d.no_gravado,
      monto_total: r2(f.monto_total),
      alicuota_iva: d.alicuota_iva,
      neto_gravado: d.neto_gravado,
      iva: d.iva,
      // El IVA de ARCA se conserva: lo escribe el cruce, no la pantalla.
      iva_origen: f.iva_origen === "arca" ? "arca" : (tipo ? "estimado" : null),
      // El rubro de lo que deja en la oficina (ya validado: clasificarFacturas).
      rubro_flujo_id: vacio(f.rubro_flujo_id) ? null : Number(f.rubro_flujo_id),
      concepto_id: vacio(f.concepto_id) ? null : Number(f.concepto_id),
      // La póliza de caución (tipo, número, endoso, vigencia, suma asegurada).
      // Solo si la pantalla la mandó: una que no habla de pólizas (la de los
      // gastos de obra, un importador) deja la que la factura tenía.
      ...(POLIZA_CAMPOS.some((k) => f[k] !== undefined) ? camposDePoliza(f) : {}),
      orden: i,
    };
  });
}

// Lo que se guarda en el gasto: la suma de sus facturas y notas de débito,
// menos sus notas de crédito.
// El tipo y la alícuota quedan solo si TODAS coinciden; si la compra vino en
// una A y una B, en el gasto no hay un tipo único y va null (el detalle está
// en cada factura).
export function resumenDeFacturas(filas) {
  const unico = (campo) => {
    const valores = new Set(filas.map((f) => String(f[campo] ?? "")));
    return valores.size === 1 ? filas[0][campo] : null;
  };
  const prefijo = { nota_debito: "ND ", nota_credito: "NC " };
  const numeros = filas.filter((f) => f.nro_comprobante).map((f) => `${prefijo[f.clase] || ""}${f.nro_comprobante}`);
  const conIva = filas.filter((f) => f.tipo_comprobante);
  const sumar = (valor) => r2(filas.reduce((s, f) => s + signoDe(f) * valor(f), 0));

  return {
    monto_total: sumar((f) => f.monto_total),
    nro_comprobante: numeros.length ? numeros.join(" + ").slice(0, 255) : null,
    tipo_comprobante: unico("tipo_comprobante"),
    alicuota_iva: unico("alicuota_iva"),
    neto_gravado: conIva.length ? sumar((f) => f.neto_gravado ?? f.monto_total) : null,
    iva: sumar((f) => f.iva),
    no_gravado: sumar((f) => f.no_gravado || 0),
    iva_origen: conIva.length === 0 ? null : (conIva.every((f) => f.iva_origen === "arca") ? "arca" : "estimado"),
  };
}

// El resumen a partir de las facturas YA GUARDADAS (vienen de la base, con los
// importes como texto y el IVA que pueda haber escrito el cruce contra ARCA:
// no se recalcula nada).
export function resumenDeGuardadas(filas) {
  const num = (v) => (v === null || v === undefined ? null : Number(v));
  return resumenDeFacturas((filas || []).map((f) => {
    const j = typeof f.toJSON === "function" ? f.toJSON() : f;
    return {
      ...j,
      monto_total: r2(j.monto_total),
      alicuota_iva: num(j.alicuota_iva),
      neto_gravado: num(j.neto_gravado),
      iva: r2(j.iva),
      no_gravado: r2(j.no_gravado),
    };
  }));
}

// Deja las facturas del gasto exactamente como vienen en `filas`:
// las que traen id se actualizan (conservando el IVA de ARCA), las nuevas se
// crean y las que faltan se borran. Devuelve el resumen para el gasto.
export async function sincronizarFacturas({ filas, duenio, transaction }) {
  const existentes = await FacturaGasto.findAll({ where: duenio, transaction });
  const ids = new Set(filas.filter((f) => f.id).map((f) => f.id));

  for (const ex of existentes) {
    if (!ids.has(ex.id)) await ex.destroy({ transaction });
  }
  for (const f of filas) {
    const { id, ...datos } = f;
    const ex = id ? existentes.find((e) => e.id === id) : null;
    if (ex) await ex.update(datos, { transaction });
    else await FacturaGasto.create({ ...duenio, ...datos }, { transaction });
  }
  return resumenDeFacturas(filas);
}

// Las facturas de un gasto, para devolverlas con él.
export async function facturasDe(duenio, transaction) {
  return FacturaGasto.findAll({ where: duenio, order: [["orden", "ASC"], ["id", "ASC"]], transaction });
}
