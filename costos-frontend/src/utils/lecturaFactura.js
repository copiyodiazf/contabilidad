// Lo que la IA leyó de una factura, llevado a los campos del formulario del
// gasto. Ver costos-backend/utils/lecturaFactura.js.

const TIPO_DOC = {
  factura: "Factura", nota_credito: "Nota de crédito", nota_debito: "Nota de débito",
  ticket: "Ticket", ticket_factura: "Ticket factura", recibo: "Recibo", remito: "Remito",
  presupuesto: "Presupuesto", otro: "Comprobante",
};

export function tituloLectura(l) {
  const d = l?.datos || {};
  const tipo = TIPO_DOC[d.tipo_documento] || "Comprobante";
  const numero = l?.resumen?.numero;
  return [tipo, d.letra, numero ? `N° ${numero}` : null].filter(Boolean).join(" ");
}

// Lo que se puede cargar como comprobante del gasto. Un presupuesto o un
// remito se lee igual (queda el detalle), pero no completa el formulario solo.
export const esComprobanteFiscal = (l) =>
  ["factura", "nota_credito", "nota_debito", "ticket", "ticket_factura"].includes(l?.datos?.tipo_documento)
  && l?.datos?.letra !== "X";

/** Los valores para el formulario (solo los que la IA leyó). */
export function datosParaFormulario(l) {
  const d = l?.datos || {};
  const r = l?.resumen || {};
  // Solo las alícuotas con importe: un renglón "IVA 10,5%" vacío en el papel no cuenta.
  const alicuotas = (d.iva || []).filter((x) => Number(x.importe) > 0).map((x) => Number(x.alicuota)).filter((x) => x > 0);
  // El tipo, solo si el sistema lo conoce: una X (presupuesto) no es un tipo de comprobante.
  const tipo = ["A", "B", "C", "M"].includes(d.letra) ? d.letra
    : String(d.tipo_documento || "").startsWith("ticket") ? "ticket" : null;
  const v = {
    proveedor: d.emisor?.razon_social || null,
    cuit: d.emisor?.cuit || null,
    tipo_comprobante: tipo,
    nro_comprobante: r.numero || null,
    fecha: d.fecha || null,
    total: d.total != null ? Number(d.total) : null,
    clase: d.tipo_documento === "nota_credito" ? "nota_credito" : d.tipo_documento === "nota_debito" ? "nota_debito" : "factura",
    // El sistema lleva una alícuota por factura: si tiene una sola, es esa.
    alicuota_iva: alicuotas.length === 1 ? alicuotas[0] : null,
    no_gravado: r.sin_iva > 0 ? r.sin_iva : (r.discrimina ? 0 : null),
    varias_alicuotas: new Set(alicuotas).size > 1,
  };
  return v;
}

const vacio = (x) => x == null || String(x).trim() === "";
const hoyAR = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());

/**
 * Pasa la lectura al formulario del gasto (obra u oficina).
 *
 * Automático (apenas termina de leer): solo completa lo que está vacío, para
 * no pisar lo que la contadora ya escribió. La fecha de hoy cuenta como
 * vacía (es la que el formulario trae por defecto), y los importes y la
 * alícuota se completan si todavía no había importe. A pedido ("Volver a
 * completar"), reemplaza todo con lo leído.
 *
 * `campoMonto`: "monto_total" (obra) o "monto" (oficina).
 * `agregarFactura`: la función del formulario que suma una fila de factura.
 * `noGravadoEnFactura`: en obra lo que no lleva IVA solo se carga en una
 * factura del gasto; si la leída lo tiene, se arma la fila para no perderlo.
 *
 * Devuelve cuántos campos cambió y si la factura tiene varias alícuotas.
 */
export function aplicarLectura(form, lectura, { automatico = false, campoMonto, agregarFactura, noGravadoEnFactura = false }) {
  const v = datosParaFormulario(lectura);
  let cambios = 0;
  const poner = (obj, campo, valor, { libre = false } = {}) => {
    if (valor == null || valor === "") return;
    if (automatico && !libre && !vacio(obj[campo])) return;
    if (String(obj[campo] ?? "") === String(valor)) return;
    obj[campo] = valor;
    cambios++;
  };

  // Una factura en dólares pone el gasto en dólares (el cambio lo propone el
  // selector de moneda con el BNA de la fecha). Solo si todavía no hay importe.
  const sinImporteArriba = vacio(form[campoMonto]) && !form.facturas.some((x) => !vacio(x.monto_total));
  if (/USD|U\$S|DOL/i.test(String(lectura?.datos?.moneda || "")) && "moneda" in form && form.moneda !== "USD"
      && (!automatico || sinImporteArriba)) {
    form.moneda = "USD";
    cambios++;
  }
  poner(form, "proveedor", v.proveedor);
  poner(form, "cuit", v.cuit);
  poner(form, "fecha", v.fecha, { libre: !automatico || vacio(form.fecha) || form.fecha === hoyAR() });

  if (!form.facturas.length && noGravadoEnFactura && v.no_gravado > 0) {
    agregarFactura();
    // El número pasa a la factura: dejarlo también arriba lo mandaría dos veces.
    if (v.nro_comprobante) form.nro_comprobante = "";
  }

  if (form.facturas.length) {
    // Con facturas: la del mismo número, una vacía o una fila nueva.
    const nro = (s) => String(s || "").replace(/\D/g, "");
    let fila = form.facturas.find((x) => v.nro_comprobante && nro(x.nro_comprobante) && nro(x.nro_comprobante).endsWith(nro(v.nro_comprobante).slice(-6)));
    if (!fila) fila = form.facturas.find((x) => vacio(x.nro_comprobante) && vacio(x.monto_total));
    if (!fila) { agregarFactura(); fila = form.facturas[form.facturas.length - 1]; }
    const sinImporte = vacio(fila.monto_total);
    poner(fila, "clase", v.clase, { libre: !automatico || sinImporte });
    poner(fila, "nro_comprobante", v.nro_comprobante);
    poner(fila, "fecha", v.fecha, { libre: !automatico || sinImporte });
    poner(fila, "tipo_comprobante", v.tipo_comprobante);
    poner(fila, "monto_total", v.total);
    poner(fila, "alicuota_iva", v.alicuota_iva, { libre: !automatico || sinImporte });
    poner(fila, "no_gravado", v.no_gravado || null, { libre: !automatico || sinImporte });
  } else {
    const sinImporte = vacio(form[campoMonto]);
    poner(form, "nro_comprobante", v.nro_comprobante);
    poner(form, "tipo_comprobante", v.tipo_comprobante);
    poner(form, campoMonto, v.total);
    poner(form, "alicuota_iva", v.alicuota_iva, { libre: !automatico || sinImporte });
    if ("no_gravado" in form) poner(form, "no_gravado", v.no_gravado || null, { libre: !automatico || sinImporte });
  }
  return { cambios, variasAlicuotas: v.varias_alicuotas };
}
