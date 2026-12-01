// El IVA de un gasto, del lado de la pantalla.
//
// Es la misma cuenta que hace el servidor (costos-backend/utils/iva.js). Acá
// sirve solo para MOSTRAR el desglose mientras se carga: la fuente de verdad
// es el servidor, que lo recalcula al guardar.

export const TIPOS_COMPROBANTE = [
  { valor: "A", texto: "Factura A — da crédito fiscal" },
  { valor: "M", texto: "Factura M — da crédito fiscal" },
  { valor: "B", texto: "Factura B" },
  { valor: "C", texto: "Factura C (monotributista)" },
  { valor: "ticket", texto: "Ticket" },
  { valor: "sin_comprobante", texto: "Sin comprobante" },
];

export const ALICUOTAS = [21, 10.5, 27];

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

export function discriminaIva(tipo) {
  return tipo === "A" || tipo === "M";
}

// `noGravado` es lo que la factura suma SIN IVA y hay que sacar antes de
// dividir: los impuestos al combustible de un ticket de nafta, el sellado de
// una póliza, tasas y percepciones.
export function desglosarIva(total, tipo, alicuota, noGravado = 0) {
  const t = r2(total);
  const ng = Math.min(Math.max(r2(noGravado) || 0, 0), Math.abs(t));
  if (!tipo) return { neto_gravado: null, iva: 0, alicuota_iva: null, no_gravado: ng };
  if (!discriminaIva(tipo)) return { neto_gravado: t, iva: 0, alicuota_iva: null, no_gravado: ng };
  const al = ALICUOTAS.includes(Number(alicuota)) ? Number(alicuota) : 21;
  const gravado = r2(t - (t < 0 ? -ng : ng));
  const neto = r2(gravado / (1 + al / 100));
  return { neto_gravado: neto, iva: r2(gravado - neto), alicuota_iva: al, no_gravado: ng };
}

export function alicuotaTexto(al) {
  return String(al ?? "").replace(".", ",");
}

// Las facturas, notas de crédito y notas de débito de un gasto, sumadas por
// separado: para mostrar "Factura $X − NC $Y = Neto $Z" y no solo el neto.
// Viendo solo el resultado, una póliza con nota de crédito parecía cargada
// sin la nota.
export function composicionFacturas(facturas) {
  const r = (n) => Math.round(n * 100) / 100;
  let fac = 0, nc = 0, nd = 0;
  for (const f of facturas || []) {
    const m = Number(f.monto_total) || 0;
    if (f.clase === "nota_credito") nc += m;
    else if (f.clase === "nota_debito") nd += m;
    else fac += m;
  }
  return { facturas: r(fac), notas_credito: r(nc), notas_debito: r(nd), neto: r(fac + nd - nc), hayNotas: nc > 0 || nd > 0 };
}

// Lo que un gasto suma en los listados. Una nota de crédito que deja saldo a
// favor con el proveedor (la póliza anulada que ya se había pagado, o la nota
// sola cuya factura está en otro gasto) vale lo que dicen sus comprobantes:
// cero, o negativa. El gasto guarda $0 y la diferencia en saldo_a_favor, y así
// la nota no restaba del total del listado (las contadoras de Falube, con las
// pólizas de caución). El saldo a favor se ve aparte, debajo del importe.
export function valorEnListado(g, monto = g?.monto ?? g?.monto_total) {
  const c = composicionFacturas(g?.facturas);
  if (c.notas_credito > 0 && Number(g?.saldo_a_favor) > 0) return c.neto;
  return Number(monto) || 0;
}
