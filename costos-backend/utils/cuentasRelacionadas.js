// Saldos de las cuentas con otras empresas. Sin base: se prueba solo.
//
// Dos direcciones que no se mezclan hasta el final:
//   debemos   → lo que esta empresa le debe a la otra; se cancela "pagando"
//   nos_deben → lo que la otra le debe a esta; se cancela "cobrando"
//
// Y dos monedas que tampoco se mezclan: un saldo en pesos y otro en dólares.
// Sumarlos exigiría elegir un tipo de cambio, y cualquiera sería discutible.
//
// Una deuda en materiales se mide dos veces: en cantidad (lo que falta
// devolver) y en plata a la cotización del día que se recibió (lo que suma al
// saldo). Cuando se devuelve —con material o con dinero— y el material vale
// otra cosa, esa diferencia de cotización queda registrada aparte.

export const CANCELA = { debemos: "pagamos", nos_deben: "cobramos" };
export const MONEDAS = ["ARS", "USD"];

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 1000) / 1000;
const positivo = (v) => Number.isFinite(Number(v)) && Number(v) > 0;

export class ImputacionInvalida extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = "ImputacionInvalida";
    this.status = 400;
  }
}

// El estado de una deuda o crédito según lo que ya se le imputó.
export function saldoDeObligacion(obligacion, imputaciones = []) {
  const tipo = obligacion.tipo || "dinero";
  const moneda = obligacion.moneda || "ARS";
  const importe = r2(obligacion.importe);
  const cancelado = r2(imputaciones.reduce((s, i) => s + Number(i.importe || 0), 0));
  const saldo = r2(Math.max(0, importe - cancelado));

  const r = { tipo, moneda, importe, cancelado, saldo };

  if (tipo === "materiales") {
    r.cantidad = r3(obligacion.cantidad);
    r.cantidad_devuelta = r3(imputaciones.reduce((s, i) => s + Number(i.cantidad || 0), 0));
    r.cantidad_pendiente = r3(Math.max(0, r.cantidad - r.cantidad_devuelta));
    r.estado = r.cantidad_pendiente <= 0.0005 ? "saldada" : r.cantidad_devuelta > 0 ? "parcial" : "pendiente";
  } else {
    r.estado = saldo <= 0.005 ? "saldada" : cancelado > 0.005 ? "parcial" : "pendiente";
  }

  // Diferencias de cotización o de cambio, por moneda.
  r.diferencias = {};
  for (const i of imputaciones) {
    const d = Number(i.diferencia || 0);
    if (!d) continue;
    const m = i.moneda_diferencia || moneda;
    r.diferencias[m] = r2((r.diferencias[m] || 0) + d);
  }
  return r;
}

// Los totales de una cuenta, separados por moneda.
// `imputacionesPor` es un Map obligacion_id → [imputaciones].
export function saldosDeCuenta(obligaciones = [], imputacionesPor = new Map()) {
  const vacio = () => ({ debemos: 0, pagado: 0, saldo_debemos: 0, nos_deben: 0, cobrado: 0, saldo_nos_deben: 0, neto: 0 });
  const porMoneda = { ARS: vacio(), USD: vacio() };
  const diferencias = { ARS: 0, USD: 0 };
  let materialesPendientes = 0;

  for (const o of obligaciones) {
    const s = saldoDeObligacion(o, imputacionesPor.get(o.id) || []);
    const t = porMoneda[s.moneda] || porMoneda.ARS;
    if (o.sentido === "debemos") { t.debemos += s.importe; t.pagado += s.cancelado; }
    else { t.nos_deben += s.importe; t.cobrado += s.cancelado; }
    for (const [m, d] of Object.entries(s.diferencias)) diferencias[m] = (diferencias[m] || 0) + d;
    if (s.tipo === "materiales" && s.estado !== "saldada") materialesPendientes++;
  }

  for (const t of Object.values(porMoneda)) {
    for (const k of Object.keys(t)) t[k] = r2(t[k]);
    t.saldo_debemos = r2(t.debemos - t.pagado);
    t.saldo_nos_deben = r2(t.nos_deben - t.cobrado);
    t.neto = r2(t.saldo_nos_deben - t.saldo_debemos);
  }

  return {
    por_moneda: porMoneda,
    diferencias: { ARS: r2(diferencias.ARS), USD: r2(diferencias.USD) },
    materiales_pendientes: materialesPendientes,
    // Atajos en pesos, que es lo que más se mira.
    ...porMoneda.ARS,
  };
}

// ¿Esta cancelación puede imputarse a esta obligación?
export function puedeCancelar(cancelacionSentido, obligacionSentido) {
  return CANCELA[obligacionSentido] === cancelacionSentido;
}

/**
 * Cuánto cancela una imputación y qué diferencia deja.
 *
 * @param obligacion  la deuda o crédito (con tipo, moneda, tipo_cambio, cotizacion_recepcion…)
 * @param estado      su saldo actual: { saldo, cantidad_pendiente }
 * @param cancelacion { forma: dinero|materiales, moneda, tipo_cambio }
 * @param datos       lo que mandó la pantalla: { importe } o { cantidad, cotizacion_devolucion }
 * @returns { importe, cantidad, cotizacion_devolucion, importe_pagado, diferencia, moneda_diferencia }
 */
export function calcularImputacion(obligacion, estado, cancelacion, datos) {
  const tipo = obligacion.tipo || "dinero";
  const monedaDeuda = obligacion.moneda || "ARS";
  const forma = cancelacion.forma || "dinero";
  const monedaPago = cancelacion.moneda || "ARS";
  const nombre = `"${obligacion.concepto}"`;

  // ── Deuda en materiales ────────────────────────────────────────────────
  if (tipo === "materiales") {
    if (!positivo(datos.cantidad)) throw new ImputacionInvalida(`${nombre}: falta la cantidad que se devuelve.`);
    const cantidad = r3(datos.cantidad);
    if (cantidad > (estado.cantidad_pendiente ?? 0) + 0.0005) {
      throw new ImputacionInvalida(
        `${nombre}: quedan ${estado.cantidad_pendiente} ${obligacion.material_unidad || "unidades"} por devolver, no ${cantidad}.`
      );
    }
    if (forma === "dinero" && monedaPago !== monedaDeuda) {
      throw new ImputacionInvalida(`${nombre}: el material se cotizó en ${monedaDeuda}; pagalo en la misma moneda.`);
    }
    const cotRecepcion = Number(obligacion.cotizacion_recepcion);
    // Pagado en plata, la cotización del día es obligatoria: es lo que se paga.
    // Devuelto en material, si no se dice se toma la misma de cuando se recibió.
    if (forma === "dinero" && !positivo(datos.cotizacion_devolucion)) {
      throw new ImputacionInvalida(`${nombre}: falta la cotización del material al día de la devolución.`);
    }
    const cotDevolucion = positivo(datos.cotizacion_devolucion) ? r2(datos.cotizacion_devolucion) : cotRecepcion;

    const importe = r2(cantidad * cotRecepcion);
    const pagado = r2(cantidad * cotDevolucion);
    return {
      importe, cantidad, cotizacion_devolucion: cotDevolucion,
      importe_pagado: pagado, diferencia: r2(pagado - importe), moneda_diferencia: monedaDeuda,
    };
  }

  // ── Deuda en dinero ────────────────────────────────────────────────────
  if (forma === "materiales") {
    throw new ImputacionInvalida(`${nombre} es una deuda en dinero: no se devuelve con materiales.`);
  }
  if (!positivo(datos.importe)) throw new ImputacionInvalida(`${nombre}: falta el importe que se cancela.`);
  const importe = r2(datos.importe);
  if (importe > (estado.saldo ?? 0) + 0.01) {
    throw new ImputacionInvalida(
      `${nombre} tiene un saldo de ${monedaDeuda} ${Number(estado.saldo).toLocaleString("es-AR")}: no se le pueden imputar ${importe.toLocaleString("es-AR")}.`
    );
  }

  if (monedaPago === monedaDeuda) {
    return { importe, cantidad: null, cotizacion_devolucion: null, importe_pagado: importe, diferencia: 0, moneda_diferencia: null };
  }

  if (monedaDeuda === "USD" && monedaPago === "ARS") {
    if (!positivo(cancelacion.tipo_cambio)) {
      throw new ImputacionInvalida(`${nombre} es en dólares: para devolverla en pesos hace falta el tipo de cambio del día.`);
    }
    const tcHoy = Number(cancelacion.tipo_cambio);
    const pagado = r2(importe * tcHoy);
    // Sin el tipo de cambio de cuando se recibió no hay contra qué comparar.
    const tcRecepcion = Number(obligacion.tipo_cambio);
    const diferencia = positivo(tcRecepcion) ? r2(importe * (tcHoy - tcRecepcion)) : 0;
    return { importe, cantidad: null, cotizacion_devolucion: null, importe_pagado: pagado, diferencia, moneda_diferencia: "ARS" };
  }

  throw new ImputacionInvalida(`${nombre} es en pesos: se devuelve en pesos.`);
}
