// El motivo de cada corrección o borrado (pedido de las contadoras, 23/11/2026).
//
// Antes de mandar un pedido que corrige, anula, restaura o borra un registro, se
// abre un recuadro que pide por qué. Viaja en el encabezado X-Motivo y el servidor
// lo exige (costos-backend/utils/motivo.js). El registro de cambios lo guarda junto
// a quién, cuándo y qué cambió.
//
// Está en el interceptor de axios (config/axios.Config.js) y no en cada pantalla:
// así vale para todas, también para las que se agreguen.
//
// LAS MISMAS REGLAS que en el servidor: si se cambia una, hay que cambiar la otra.

export const MINIMO = 5;

const EXENTOS = [
  /^\/auth\//,
  /^\/usuarios\/mi-password$/,
  /^\/notas-pedido\/\d+\/(enviar|aprobar)$/,
  /^\/cotizaciones\/\d+\/adjudicar$/,
  /^\/cheques\/aviso-semanal$/,
  /^\/proyeccion-caja\//,
  /^\/whatsapp\//,
];
const POST_QUE_CORRIGEN = [
  /\/anular$/, /\/deshacer-rechazo$/, /\/desimputar$/, /\/reabrir$/, /\/reactivar$/, /\/unificar$/,
  /^\/inversiones\/bienes\/\d+\/baja$/, /^\/mano-obra\/empleados\/baja$/, /^\/mano-obra\/empleados\/cambiar-obra$/,
];

const rutaDe = (url) => "/" + String(url || "").replace(/^https?:\/\/[^/]+/, "").split("?")[0].replace(/^\/?(api\/)?/, "");

function esDebitoDeCheque(ruta, datos) {
  if (!/^\/cheques\/\d+$/.test(ruta) || !datos || typeof datos !== "object" || datos instanceof FormData) return false;
  return datos.estado === "pagado" && Object.keys(datos).every((k) => k === "estado" || k === "fecha_pago");
}

export function necesitaMotivo(config) {
  const metodo = String(config.method || "get").toUpperCase();
  const ruta = rutaDe(config.url);
  let datos = config.data;
  if (typeof datos === "string") { try { datos = JSON.parse(datos); } catch { /* no es JSON */ } }
  if (EXENTOS.some((re) => re.test(ruta))) return false;
  if (metodo === "DELETE") return true;
  if (metodo === "PUT" || metodo === "PATCH") return !esDebitoDeCheque(ruta, datos);
  if (metodo === "POST") return POST_QUE_CORRIGEN.some((re) => re.test(ruta));
  return false;
}

// ── Qué se está por hacer, dicho en criollo ─────────────────────────────────
const QUE = {
  gastos: "un gasto de obra", "gastos-admin": "un gasto de oficina", cheques: "un cheque", chequeras: "una chequera",
  pagos: "un pago", certificados: "un certificado", "cobros-sin-imputar": "un cobro sin obra asignada", obras: "una obra",
  socios: "un movimiento de socio", rendiciones: "una rendición de caja", cajas: "una caja de socio",
  "cuentas-relacionadas": "una deuda o crédito con otra empresa", inversiones: "una inversión",
  "flujo-caja": "un movimiento de fondos", "saldos-a-favor": "un saldo a favor", "documentos-descontados": "un documento descontado",
  "facturas-otra-empresa": "una factura por cuenta de otra empresa", extractos: "un resumen bancario", periodos: "un mes cerrado",
  "mano-obra": "datos de mano de obra", liquidaciones: "una liquidación", usuarios: "un usuario", proveedores: "un proveedor",
  bancos: "un banco", "cuentas-bancarias": "una cuenta bancaria", "catalogo-gastos": "el catálogo de rubros", rubros: "un rubro",
  contabilidad: "un asiento", facturacion: "una factura", "fondo-reparo": "el fondo de reparo", presupuesto: "el presupuesto",
  seguros: "un pago de seguros o pólizas", informes: "el saldo inicial de caja", glosario: "el glosario", "notas-pedido": "una nota de pedido", cotizaciones: "una cotización",
};
function queSeHace(config) {
  const metodo = String(config.method || "get").toUpperCase();
  const ruta = rutaDe(config.url);
  const que = QUE[ruta.split("/")[1]] || "un registro";
  if (/\/restaurar$/.test(ruta)) return `restaurar ${que} de la papelera`;
  if (/\/anular$/.test(ruta)) return `anular ${que}`;
  if (/\/deshacer-rechazo$/.test(ruta)) return `deshacer el rechazo de ${que}`;
  if (/\/desimputar$/.test(ruta)) return `deshacer la imputación de ${que}`;
  if (/\/reabrir$/.test(ruta)) return `reabrir ${que}`;
  if (/\/reactivar$/.test(ruta)) return `reactivar ${que}`;
  if (/\/unificar$/.test(ruta)) return `unificar ${que} con otra`;
  if (/\/baja$/.test(ruta)) return `dar de baja ${que}`;
  if (/\/cambiar-obra$/.test(ruta)) return "cambiar de obra a empleados";
  if (/\/cancelaciones\/\d+\/imputaciones$/.test(ruta)) return "cambiar a qué deudas va una devolución o un cobro";
  if (metodo === "DELETE") return `borrar ${que}`;
  return `corregir ${que}`;
}

// ── El recuadro ────────────────────────────────────────────────────────────
// Sin Vue a propósito: lo abre el interceptor de axios, que no es una pantalla.
// Los colores son las variables de la marca de cada empresa.
let abierto = null;           // si hay un recuadro abierto, los pedidos que lleguen esperan el mismo
let ultimo = { texto: null, hasta: 0 };   // una misma acción manda a veces varios pedidos seguidos
// Solo para los pedidos que la misma acción manda uno atrás del otro (guardar un
// gasto con sus cheques, dar de baja varios): llegan en milisegundos. Con 4
// segundos, tocar "Restaurar" en otro gasto se llevaba el motivo del anterior sin
// preguntar.
const REUSAR_MS = 1200;

export function motivoUsado() {
  ultimo.hasta = Date.now() + REUSAR_MS;
}

export function pedirMotivo(config) {
  if (ultimo.texto && Date.now() < ultimo.hasta) return Promise.resolve(ultimo.texto);
  if (abierto) return abierto;
  abierto = new Promise((resolver) => {
    const fondo = document.createElement("div");
    fondo.setAttribute("role", "dialog");
    fondo.setAttribute("aria-modal", "true");
    fondo.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;z-index:100000;padding:16px;";
    const caja = document.createElement("div");
    caja.style.cssText = "background:var(--color-surface,#fff);color:var(--color-text,#1f2937);border-radius:12px;max-width:480px;width:100%;padding:20px 22px;box-shadow:0 20px 50px rgba(0,0,0,.3);";
    // La letra de las pantallas está en .dashboard (Dashboard.css), no en el body
    // donde se cuelga esto.
    caja.style.fontFamily = getComputedStyle(document.querySelector(".dashboard") || document.body).fontFamily;
    caja.innerHTML = `
      <div style="font-size:1.05rem;font-weight:700;color:var(--color-accent,#2D2D7E);margin-bottom:4px;">¿Por qué?</div>
      <div data-que style="font-size:.9rem;color:var(--color-text-muted,#64748b);margin-bottom:10px;"></div>
      <textarea data-texto rows="3" maxlength="500" placeholder="Ej.: el importe estaba mal cargado, era $ 120.000"
        style="width:100%;box-sizing:border-box;border:1px solid var(--color-accent-dim,#d7daee);border-radius:8px;padding:8px 10px;font:inherit;font-size:.92rem;resize:vertical;background:var(--color-bg,#fff);color:inherit;"></textarea>
      <div data-error style="color:#b91c1c;font-size:.8rem;min-height:1.1em;margin-top:4px;"></div>
      <div style="font-size:.78rem;color:var(--color-text-muted,#64748b);margin-bottom:12px;">Queda en el registro de cambios, con tu nombre y lo que cambió.</div>
      <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
        <button type="button" data-cancelar style="padding:8px 14px;border-radius:8px;border:1px solid var(--color-accent-dim,#d7daee);background:transparent;color:inherit;cursor:pointer;font:inherit;">Cancelar</button>
        <button type="button" data-ok style="padding:8px 14px;border-radius:8px;border:none;background:var(--color-accent,#2D2D7E);color:#fff;font-weight:600;cursor:pointer;font:inherit;">Guardar con este motivo</button>
      </div>`;
    caja.querySelector("[data-que]").textContent = `Vas a ${queSeHace(config)}. Contá en pocas palabras por qué.`;
    fondo.appendChild(caja);
    document.body.appendChild(fondo);
    const texto = caja.querySelector("[data-texto]");
    const error = caja.querySelector("[data-error]");
    const cerrar = (valor) => {
      document.removeEventListener("keydown", teclas, true);
      fondo.remove();
      abierto = null;
      if (valor) ultimo = { texto: valor, hasta: Date.now() + REUSAR_MS };
      resolver(valor);
    };
    const aceptar = () => {
      const v = texto.value.replace(/\s+/g, " ").trim();
      if (v.length < MINIMO) { error.textContent = `Escribí el motivo (al menos ${MINIMO} letras).`; texto.focus(); return; }
      cerrar(v);
    };
    const teclas = (e) => {
      if (e.key === "Escape") { e.preventDefault(); cerrar(null); }
      else if (e.key === "Enter" && !e.shiftKey && document.activeElement === texto) { e.preventDefault(); aceptar(); }
    };
    document.addEventListener("keydown", teclas, true);
    caja.querySelector("[data-ok]").addEventListener("click", aceptar);
    caja.querySelector("[data-cancelar]").addEventListener("click", () => cerrar(null));
    setTimeout(() => texto.focus(), 0);
  });
  return abierto;
}

// El error que reciben las pantallas si no se escribe el motivo: con el mismo
// formato que uno del servidor, así cada pantalla muestra su aviso de siempre.
export function errorSinMotivo() {
  const e = new Error("Sin motivo");
  e.sinMotivo = true;
  e.response = { status: 400, data: { message: "No se guardó: para corregir, anular o borrar hay que escribir el motivo.", falta_motivo: true } };
  return e;
}
