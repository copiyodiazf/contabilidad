// Lo pagado aparte de la carga de un gasto: desde Registrar pago, o en la carga
// de una planilla. Al corregir el gasto, «Ya está pagado» lo muestra y no lo
// vuelve a proponer: en un gasto ya pagado, tildarlo proponía pagar el total
// otra vez, y el gasto quedaba al doble con la mitad a favor del proveedor
// (Aylen, Falube, 16/12/2026). El servidor lo frena igual
// (verificarQueNoSePagaDosVeces); esto es para que la pantalla lo diga antes.

const MEDIO = {
  transferencia: "transferencia", efectivo: "efectivo", debito_automatico: "débito automático",
  cheque: "cheque", echeq: "echeq", saldo_a_favor: "saldo a favor", tarjeta: "tarjeta",
};

// Los que cuentan para «Ya está pagado». Lo que pagó un socio, otra empresa o
// la caja de un socio se elige en «¿Quién lo pagó?»: si se cambia, el servidor
// saca ese pago, así que no se cuenta acá.
export function pagosAparteDe(g, aMoneda) {
  return (g.pagos_aparte || []).filter((p) => !p.quien).map((p) => ({ ...p, importe: Number(aMoneda(p.importe, g)) || 0 }));
}

export function sumaAparte(lista) {
  return Math.round((lista || []).reduce((s, p) => s + Number(p.importe || 0), 0) * 100) / 100;
}

// "efectivo del 07/05 por $125.450,00 («Lo pagó un tercero…»)", hasta tres.
export function textoPagosAparte(lista, fmt) {
  const l = lista || [];
  const fecha = (f) => String(f || "").slice(0, 10).split("-").reverse().join("/");
  return l.slice(0, 3).map((p) => `${MEDIO[p.medio] || p.medio} del ${fecha(p.fecha)} por $${fmt(p.importe)}` +
    (p.detalle ? ` («${String(p.detalle).slice(0, 50)}${String(p.detalle).length > 50 ? "…" : ""}»)` : "")).join("; ") +
    (l.length > 3 ? `; y ${l.length - 3} más` : "");
}

export function mensajePagaDosVeces(lista, fmt) {
  return `Este gasto ya tiene $${fmt(sumaAparte(lista))} pagados aparte: ${textoPagosAparte(lista, fmt)}. ` +
    "Lo que marcaste en «Ya está pagado» sería pagarlo otra vez. Si se pagó de otra forma, primero borrá ese pago " +
    "desde 💳 Pagos del gasto; si no, destildá «Ya está pagado».";
}
