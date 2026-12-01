// El Sistema de Compras, ahora aparte (pedido de un socio, 29/11/2026).
//
// Hasta noviembre de 2026 el circuito de compras —notas de pedido, cotizaciones,
// cuadros comparativos, rubros de materiales y glosario— vivía acá, con los
// mismos usuarios. un socio pidió separarlo del todo: las contadoras y los socios
// (un socio, un socio, un socio y un socio) trabajan en Costos; jefe de obra, control de
// gestión y compras, en el Sistema de Compras (compras-backend, compras-frontend),
// con su base, su página y sus usuarios. Nadie cruza.
//
// El cambio se prende con una variable, el día de la mudanza:
//
//   COMPRAS_SEPARADO=true   los de compras ya no entran acá (se les dice a
//                           dónde ir), y acá se apagan las rutas de compras
//   COMPRAS_URL             la página del Sistema de Compras, para decírselo
//
// Sin COMPRAS_SEPARADO todo sigue como siempre: así este código se puede
// desplegar antes de que el Sistema de Compras esté listo.
//
// Son sistemas TOTALMENTE distintos (un socio, 30/11/2026): cada uno con sus obras
// y sus proveedores, y no se pasan datos entre ellos. Lo único que Costos sabe
// de Compras es su dirección, para decírsela a quien es de compras.

export const ROLES_DE_COMPRAS = ["jefe_obra", "control_gestion", "compras"];

export function comprasSeparado() {
  return String(process.env.COMPRAS_SEPARADO || "").trim().toLowerCase() === "true";
}

export function comprasUrl() {
  return String(process.env.COMPRAS_URL || "").trim().replace(/\/+$/, "") || null;
}

export function esRolDeCompras(rol) {
  return ROLES_DE_COMPRAS.includes(String(rol || "").toLowerCase().trim());
}

/** Lo que se le dice a alguien de compras que intenta entrar acá. */
export function mensajeParaCompras() {
  const url = comprasUrl();
  return "Compras tiene su propio sistema: el Sistema de Compras" +
    (url ? `. Entrá en ${url} con tu usuario de Compras.` : ". Pedile la dirección a un administrador.");
}
