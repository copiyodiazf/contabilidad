// La póliza de caución de una factura de la aseguradora.
//
// Pedido de las contadoras (03/12/2026): las facturas de Alba llegan en lote,
// una por póliza (o por endoso de una póliza), y cada una se carga como una
// factura del pago, asignada a la obra que garantiza. Una póliza se vuelve a
// facturar cada período mientras siga vigente (no vence sola: se refactura
// hasta que se devuelve el original), así que la misma póliza aparece en muchos
// lotes con endosos sucesivos (971060: endoso 16 en agosto, 17 en noviembre).
//
// Los tipos son los riesgos que se garantizan en obra pública:
//   mantenimiento_oferta      → la oferta de una licitación (todavía no hay obra:
//                               va a la oficina si la obra no está cargada)
//   ejecucion_contrato        → el cumplimiento del contrato
//   anticipo_financiero       → el anticipo que paga el comitente
//   garantia_anticipos        → "Garantía de anticipos", como la llama la
//                               aseguradora (pedido de un socio, 07/12/2026)
//   sustitucion_fondo_reparo  → en vez de retener el fondo de reparo de un certificado

import { esFecha } from "./validacion.js";

export const TIPOS_POLIZA = ["mantenimiento_oferta", "ejecucion_contrato", "anticipo_financiero", "garantia_anticipos", "sustitucion_fondo_reparo"];

export const NOMBRE_TIPO_POLIZA = {
  mantenimiento_oferta: "Mantenimiento de oferta",
  ejecucion_contrato: "Ejecución de contrato",
  anticipo_financiero: "Anticipo financiero",
  garantia_anticipos: "Garantía de anticipos",
  sustitucion_fondo_reparo: "Sustitución de fondo de reparo",
};

export const POLIZA_CAMPOS = ["poliza_tipo", "poliza_numero", "poliza_endoso", "poliza_desde", "poliza_hasta", "poliza_suma_asegurada"];

const vacio = (v) => v === "" || v === null || v === undefined;
const texto = (v, largo) => (vacio(v) ? null : String(v).trim().slice(0, largo) || null);

// El número tal como lo escriben, sin los ceros de adelante ("000000971060" =
// "971060") ni "N°": así la misma póliza se reconoce en todos los lotes.
export function normalizarNumeroPoliza(v) {
  const t = texto(v, 40);
  if (!t) return null;
  const limpio = t.replace(/^(p[oó]liza\s*)?(n[°º.]?\s*)?/i, "").replace(/\s+/g, "");
  return /^\d+$/.test(limpio) ? String(Number(limpio)) : limpio.toUpperCase();
}

// El endoso, también sin ceros de adelante ("000017" = "17", "00" = "0").
export function normalizarEndoso(v) {
  const t = texto(v, 20);
  if (!t) return null;
  const limpio = t.replace(/^(endoso\s*)?(n[°º.]?\s*)?/i, "").replace(/\s+/g, "");
  return /^\d+$/.test(limpio) ? String(Number(limpio)) : limpio.toUpperCase();
}

// Lo que dice el problema, o null si los datos de la póliza están bien.
// Una factura sin datos de póliza es una factura común: no se le pide nada.
export function problemaDePoliza(f) {
  if (!f) return null;
  const tiene = POLIZA_CAMPOS.some((k) => !vacio(f[k]));
  if (!tiene) return null;
  if (vacio(f.poliza_tipo)) return "falta el tipo de póliza";
  if (!TIPOS_POLIZA.includes(f.poliza_tipo)) return "el tipo de póliza no es válido";
  if (!vacio(f.poliza_desde) && !esFecha(f.poliza_desde)) return "la vigencia desde no es una fecha";
  if (!vacio(f.poliza_hasta) && !esFecha(f.poliza_hasta)) return "la vigencia hasta no es una fecha";
  if (!vacio(f.poliza_desde) && !vacio(f.poliza_hasta) && String(f.poliza_hasta).slice(0, 10) < String(f.poliza_desde).slice(0, 10)) {
    return "la vigencia termina antes de empezar";
  }
  if (!vacio(f.poliza_suma_asegurada) && !(Number(f.poliza_suma_asegurada) >= 0)) return "la suma asegurada no es un importe válido";
  return null;
}

// Los campos de la póliza, listos para guardar en facturas_gasto.
export function camposDePoliza(f) {
  if (!f || vacio(f.poliza_tipo)) {
    return { poliza_tipo: null, poliza_numero: null, poliza_endoso: null, poliza_desde: null, poliza_hasta: null, poliza_suma_asegurada: null };
  }
  return {
    poliza_tipo: f.poliza_tipo,
    poliza_numero: normalizarNumeroPoliza(f.poliza_numero),
    poliza_endoso: normalizarEndoso(f.poliza_endoso),
    poliza_desde: vacio(f.poliza_desde) ? null : String(f.poliza_desde).slice(0, 10),
    poliza_hasta: vacio(f.poliza_hasta) ? null : String(f.poliza_hasta).slice(0, 10),
    poliza_suma_asegurada: vacio(f.poliza_suma_asegurada) ? null : Math.round(Number(f.poliza_suma_asegurada) * 100) / 100,
  };
}
