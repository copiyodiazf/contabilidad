// ¿Compras ya es un sistema aparte? (pedido de un socio, 29/11/2026)
//
// Lo dice el servidor (GET /api/auth/sistema, que no pide sesión: la pantalla
// de ingreso lo necesita antes de que haya una). Con Compras aparte:
//   - al que es de compras, el ingreso le dice que entre al Sistema de Compras;
//   - en Usuarios no se ofrecen los roles de compras (se administran allá);
//   - en Proveedores no están los rubros de materiales (son de Compras).
// Mientras no llega la respuesta se asume que no: así se ve como siempre.
import { reactive } from "vue";
import api from "../config/axios.Config.js";

export const sistema = reactive({ comprasSeparado: false, comprasUrl: null, cargado: false });

let pedido = null;
export function cargarSistema() {
  if (!pedido) {
    pedido = api.get("/auth/sistema")
      .then(({ data }) => {
        sistema.comprasSeparado = !!data?.compras_separado;
        sistema.comprasUrl = data?.compras_url || null;
      })
      .catch(() => {})
      .finally(() => { sistema.cargado = true; });
  }
  return pedido;
}
