import { defineStore } from "pinia";
import { jwtDecode } from "jwt-decode";
import { sistema } from "../utils/sistema.js";

function readTokenFromStorage() {
  const token = localStorage.getItem("token");
  if (token) {
    try {
      const decoded = jwtDecode(token);
      if (decoded.exp * 1000 > Date.now()) {
        const rol = (decoded.rol || decoded.role || "").toLowerCase().trim();
        return { token, user: decoded, role: rol };
      } else {
        localStorage.removeItem("token");
      }
    } catch {
      localStorage.removeItem("token");
    }
  }
  return { token: null, user: null, role: null };
}

// Al vencer el token (8 h) la pantalla salía igual "logueada": todo fallaba y
// las listas quedaban vacías como si no hubiera nada. Ahora se cierra sola.
let vencimiento = null;
function programarVencimiento(decoded) {
  clearTimeout(vencimiento);
  const faltan = (decoded?.exp || 0) * 1000 - Date.now();
  if (faltan <= 0) return;
  vencimiento = setTimeout(() => {
    localStorage.removeItem("token");
    window.location.replace("/");
  }, Math.min(faltan, 2 ** 31 - 1));
}

const initialState = readTokenFromStorage();
if (initialState.user) programarVencimiento(initialState.user);

export const useAuthStore = defineStore("auth", {
  state: () => ({
    token: initialState.token,
    user: initialState.user,
    role: initialState.role,
  }),
  getters: {
    isLoggedIn: (state) => !!state.token,
    canModify: (state) => {
      if (!state.role) return false;
      const rol = state.role.toLowerCase().trim();
      return rol === "admin" || rol === "operator";
    },
    isAdmin: (state) => !!state.role && state.role.toLowerCase().trim() === "admin",
    isJefeObra: (state) => !!state.role && state.role.toLowerCase().trim() === "jefe_obra",
    isControlGestion: (state) => !!state.role && state.role.toLowerCase().trim() === "control_gestion",
    isCompras: (state) => !!state.role && state.role.toLowerCase().trim() === "compras",
    // Puede ver plata: gastos, cheques, costo real, margen e ingresos.
    // Tiene que coincidir con ROLES_COSTOS del backend: jefe de obra, compras y
    // control de gestión trabajan en el circuito de compras y no ven márgenes.
    canViewCostos: (state) => {
      if (!state.role) return false;
      const rol = state.role.toLowerCase().trim();
      return ["admin", "operator", "viewer"].includes(rol);
    },
    // Puede acceder al módulo de notas de pedido
    canAccessNotas: (state) => {
      if (!state.role || sistema.comprasSeparado) return false;
      const rol = state.role.toLowerCase().trim();
      return ["admin", "operator", "jefe_obra", "control_gestion", "compras"].includes(rol);
    },
    // Puede crear/editar notas de pedido
    canCreateNota: (state) => {
      if (!state.role || sistema.comprasSeparado) return false;
      const rol = state.role.toLowerCase().trim();
      return ["admin", "operator", "jefe_obra"].includes(rol);
    },
    // Puede ver y gestionar el glosario de materiales
    canManageGlosario: (state) => {
      if (!state.role || sistema.comprasSeparado) return false;
      const rol = state.role.toLowerCase().trim();
      return ["admin", "operator", "jefe_obra"].includes(rol);
    },
    // Puede aprobar/rechazar notas de pedido
    canApproveNota: (state) => {
      if (!state.role || sistema.comprasSeparado) return false;
      const rol = state.role.toLowerCase().trim();
      return ["admin", "control_gestion"].includes(rol);
    },
    // Puede gestionar proveedores
    canManageProveedores: (state) => {
      if (!state.role) return false;
      const rol = state.role.toLowerCase().trim();
      // El operador también: es quien carga los gastos, y el listado de
      // proveedores con su CUIT es para eso (lo pidieron las contadoras).
      return ["admin", "compras", "operator"].includes(rol);
    },
    // Puede cargar cotizaciones
    canEnterCotizaciones: (state) => {
      if (!state.role || sistema.comprasSeparado) return false;
      const rol = state.role.toLowerCase().trim();
      return ["admin", "compras"].includes(rol);
    },
  },
  actions: {
    loadUserFromToken(token) {
      if (token) {
        try {
          const decoded = jwtDecode(token);
          const rol = (decoded.rol || decoded.role || "").toLowerCase().trim();
          this.user = decoded;
          this.role = rol;
          this.token = token;
          programarVencimiento(decoded);
        } catch {
          this.logout();
        }
      }
    },
    logout() {
      localStorage.removeItem("token");
      this.user = null;
      this.role = null;
      this.token = null;
      window.location.replace("/");
    },
  },
});