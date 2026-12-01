// El pedido que se está atendiendo, para quien no lo recibe como parámetro: los
// hooks de Sequelize que anotan cada cambio (utils/registroCambios.js) saben así
// qué usuario lo hizo y por qué ruta, sin tocar cada ruta del sistema.
//
// AsyncLocalStorage sigue a las promesas y a los await, pero no a los eventos de
// un stream: multer lee el archivo con eventos y llama a next() desde ahí, y la
// ruta de un gasto con comprobante quedaba sin pedido (el cambio aparecía sin
// usuario). `conContexto` envuelve cada multer para devolverle el pedido.

import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

export const contexto = new AsyncLocalStorage();

// Va después de express.json() y del limitador: los dos terminan en callbacks de
// eventos, y cualquier cosa que corra antes de este punto no tiene pedido.
export function middlewareContexto(req, res, next) {
  contexto.run({ req, pedido: randomUUID() }, () => next());
}

export function pedidoActual() {
  return contexto.getStore() || null;
}

export function conContexto(subida) {
  for (const metodo of ["single", "array", "fields", "any", "none"]) {
    if (typeof subida[metodo] !== "function") continue;
    const original = subida[metodo].bind(subida);
    subida[metodo] = (...args) => {
      const mw = original(...args);
      return (req, res, next) => {
        const store = contexto.getStore();
        mw(req, res, (...r) => (store ? contexto.run(store, () => next(...r)) : next(...r)));
      };
    };
  }
  return subida;
}
