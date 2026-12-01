// Las cuentas desde las que se emiten cheques (BSE MDF, Galicia...).
import api from "../config/axios.Config.js";

let cache = null;
let cuando = 0;

export async function cargarCuentasBancarias({ forzar = false } = {}) {
  if (!forzar && cache && Date.now() - cuando < 60000) return cache;
  const { data } = await api.get("/cuentas-bancarias");
  cache = data || [];
  cuando = Date.now();
  return cache;
}

export function olvidarCuentasBancarias() { cache = null; }

// Al elegir la cuenta, el banco sale de ella si no se escribió otro. Y si es
// un cheque físico sin número, se propone el próximo libre de su chequera
// (routes/chequeras.js): la cuenta que tiene chequeras solo acepta esos.
export function aplicarCuenta(cheque, cuentas, fisico = false) {
  const c = (cuentas || []).find((x) => x.id === Number(cheque.cuenta_bancaria_id));
  if (c?.banco && !cheque.banco) cheque.banco = c.banco;
  if (fisico && cheque.cuenta_bancaria_id && !String(cheque.numero || "").trim()) {
    api.get("/chequeras/proximo", { params: { cuenta_bancaria_id: cheque.cuenta_bancaria_id } })
      .then(({ data }) => { if (data?.numero && !String(cheque.numero || "").trim()) cheque.numero = String(data.numero); })
      .catch(() => {});
  }
}

// Un rechazado ya reemplazado no cuenta (lo mismo que calcula el servidor).
export function chequeCuenta(ch) {
  const e = String(ch?.estado || "").toLowerCase();
  return !(e === "anulado" || (e === "rechazado" && ch?.reemplazado_por_id));
}
