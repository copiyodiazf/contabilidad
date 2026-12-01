// El banco de un cheque, escrito de muchas maneras: "BSE", "bse", "Banco
// Santiago del Estero", "Banco Galicia". Sirve para dos cosas:
//
//   - completar la cuenta emisora de un cheque propio que se cargó solo con el
//     banco: en Falube 54 cheques decían "BSE" sin la cuenta "BSE Falube"
//     (16/10/2026) y el mismo banco aparecía dos veces en el listado y en los
//     informes de cheques a vencer;
//   - agrupar los informes por banco, con el nombre escrito siempre igual.
import CuentaBancaria from "../models/CuentaBancaria.js";

// Los nombres largos de un mismo banco: la clave es la que usan las cuentas.
const ALIAS = { "SANTIAGO ESTERO": "BSE", "NACION ARGENTINA": "NACION", BNA: "NACION" };
const VACIAS = new Set(["BANCO", "DE", "DEL", "LA", "EL", "S", "A", "SA"]);

const sinAcentos = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
/** La clave para comparar bancos: sin acentos, sin "Banco", en mayúsculas. */
export function claveDeBanco(texto) {
  const palabras = sinAcentos(texto).toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim().split(" ").filter((w) => w && !VACIAS.has(w));
  const j = palabras.join(" ");
  return ALIAS[j] || j;
}

/** Cómo se muestra el banco en un informe: "BSE", "GALICIA", "NACIÓN". */
export function etiquetaDeBanco(texto) {
  const clave = claveDeBanco(texto);
  if (!clave) return "SIN BANCO";
  if (Object.values(ALIAS).includes(clave) && !/[ÁÉÍÓÚ]/i.test(String(texto))) return clave;
  return String(texto).trim().toUpperCase().replace(/^BANCO\s+(DE\s+(LA\s+)?)?/, "") || clave;
}

/** La cuenta emisora activa de ese banco, si la empresa tiene una sola. */
export async function cuentaDelBanco(banco, transaction) {
  const clave = claveDeBanco(banco);
  if (!clave) return null;
  const cuentas = (await CuentaBancaria.findAll({ where: { activa: true }, transaction }))
    .filter((c) => claveDeBanco(c.banco || c.nombre) === clave);
  return cuentas.length === 1 ? cuentas[0].id : null;
}
