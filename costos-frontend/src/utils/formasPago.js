// Las formas de pago de un gasto, en un solo lugar.
//
// Echeq y cheque (el físico) llevan cheques: número, banco, vencimiento, y el
// monto del gasto es la suma de sus cheques. Mismo criterio que
// pagaConCheques() en el backend (utils/cheques.js).

export const FORMAS_PAGO = [
  { valor: "efectivo", texto: "Efectivo", icono: "💵" },
  { valor: "transferencia", texto: "Transferencia", icono: "🏦" },
  { valor: "debito_automatico", texto: "Débito automático", icono: "🔁" },
  { valor: "echeq", texto: "Echeq", icono: "📄" },
  { valor: "cheque", texto: "Cheque", icono: "🧾" },
];

const FORMAS_CON_CHEQUES = ["echeq", "cheque"];

export function pagaConCheques(formaPago) {
  return FORMAS_CON_CHEQUES.includes(formaPago);
}

export function labelPago(formaPago) {
  return FORMAS_PAGO.find((f) => f.valor === formaPago)?.texto || formaPago;
}
