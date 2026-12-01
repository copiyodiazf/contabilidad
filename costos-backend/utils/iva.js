// El IVA de un gasto.
//
// Los gastos se cargan con el IVA INCLUIDO —lo que dice el papel y lo que sale
// del banco— y se marca qué tipo de comprobante es. Con eso el sistema separa
// el neto y el IVA, y va llevando el crédito fiscal de cada mes.
//
// ── Qué comprobante da crédito fiscal ────────────────────────────────────
//
//   A / M            IVA discriminado → hay crédito fiscal
//   B / C / ticket   el IVA no se discrimina (o no existe) → no hay crédito
//   sin comprobante  no hay nada que computar
//
// ── Estimado y confirmado ────────────────────────────────────────────────
//
// Al cargar, el IVA se ESTIMA con la alícuota elegida (21% si no se dice
// otra). Cuando el gasto se cruza contra "Mis Comprobantes" de ARCA, el
// estimado se reemplaza por el IVA real de la factura. Así nadie tiene que
// saber de memoria si una factura vino al 10,5 o al 21: la estimación sirve
// hasta que llega el dato verdadero.

export const TIPOS_COMPROBANTE = ["A", "B", "C", "M", "ticket", "sin_comprobante"];
export const ALICUOTAS_IVA = [21, 10.5, 27];
export const ALICUOTA_POR_DEFECTO = 21;

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

/** ¿Este tipo de comprobante da crédito fiscal? */
export function discriminaIva(tipo) {
  return tipo === "A" || tipo === "M";
}

/**
 * Separa neto e IVA de un total con IVA incluido.
 *
 * El IVA sale como total − neto, no como neto × alícuota: así neto + IVA da
 * siempre el total exacto, sin un centavo de diferencia por redondeo.
 *
 * `noGravado` es lo que la factura suma SIN IVA y hay que sacar antes de
 * dividir: los impuestos al combustible de un ticket de nafta (ICL e IDC), el
 * sellado provincial de una póliza, tasas y percepciones. Sin esto el sistema
 * les calculaba IVA igual y el crédito fiscal del mes salía inflado: en un
 * ticket de YPF de $20.000 eran $527 de crédito que no existían.
 *
 * Un tipo sin especificar (null) devuelve IVA 0 y neto null: no se adivina.
 * Tomarlo como A inventaría crédito fiscal; tomarlo como B lo perdería.
 */
export function desglosar(total, tipo, alicuota, noGravado = 0) {
  const t = r2(total);
  // Nunca puede ser más que el total ni negativo: si viene cualquier cosa, se
  // ignora, que es preferible a devolver un neto absurdo.
  const ng = Math.min(Math.max(r2(noGravado) || 0, 0), Math.abs(t));
  if (!tipo) {
    return { neto_gravado: null, iva: 0, alicuota_iva: null, no_gravado: ng };
  }
  if (!discriminaIva(tipo)) {
    return { neto_gravado: t, iva: 0, alicuota_iva: null, no_gravado: ng };
  }
  const al = ALICUOTAS_IVA.includes(Number(alicuota)) ? Number(alicuota) : ALICUOTA_POR_DEFECTO;
  // El signo importa: una nota de crédito viene en negativo y tiene que
  // desglosarse igual.
  const gravado = r2(t - (t < 0 ? -ng : ng));
  const neto = r2(gravado / (1 + al / 100));
  return { neto_gravado: neto, iva: r2(gravado - neto), alicuota_iva: al, no_gravado: ng };
}

/**
 * La letra del comprobante tal como la exporta ARCA.
 *
 * El export trae texto libre y cambia de formato cada tanto: "1 - Factura A",
 * "Factura A", "FACTURAS A", o solo el código. Se reconocen las dos formas:
 * la letra después de la palabra, y el código numérico de AFIP.
 */
export function letraDeTipoArca(texto) {
  const s = String(texto || "").toUpperCase().trim();
  if (!s) return null;

  const porCodigo = { 1: "A", 2: "A", 3: "A", 6: "B", 7: "B", 8: "B",
                      11: "C", 12: "C", 13: "C", 51: "M", 52: "M", 53: "M" };
  const cod = s.match(/^(\d{1,3})\b/);
  if (cod && porCodigo[Number(cod[1])]) return porCodigo[Number(cod[1])];

  const letra = s.match(/(?:FACTURA|NOTA DE CR[EÉ]DITO|NOTA DE D[EÉ]BITO|RECIBO)S?\s+([ABCM])\b/);
  if (letra) return letra[1];

  return null;
}
