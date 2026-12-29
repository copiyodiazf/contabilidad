// Un cobro que parece cargado dos veces (mismo día y mismo importe): el servidor
// lo rechaza con COBRO_REPETIDO y acá se pregunta si es otro. En Falube los
// cobros de noviembre se cargaron dos veces y nada lo avisó (29/12/2026).
import api from "../config/axios.Config.js";

/** Como api.post, con la pregunta. Devuelve null si era el mismo y no se carga. */
export async function cargarCobro(url, datos, opciones) {
  try {
    return await api.post(url, datos, opciones);
  } catch (e) {
    if (e.response?.status !== 409 || e.response.data?.codigo !== "COBRO_REPETIDO") throw e;
    if (!confirm(`${e.response.data.message}\n\n¿Es OTRO cobro, distinto, y lo cargás igual?`)) return null;
    if (datos instanceof FormData) datos.append("confirmar_repetido", "true");
    else datos = { ...datos, confirmar_repetido: true };
    return api.post(url, datos, opciones);
  }
}
