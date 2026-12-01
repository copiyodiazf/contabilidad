import { createRouter, createWebHashHistory } from "vue-router";
import { h } from "vue";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore";
import { empresa } from "../config/empresa.js";

import LoginView from "../views/LoginView.vue";
import DashboardView from "../views/DashboardView.vue";
import GastosView from "../views/GastosView.vue";
import AgregarGastoView from "../views/AgregarGastoView.vue";
import ChequesView from "../views/ChequesView.vue";
import ConciliacionView from "../views/ConciliacionView.vue";
import PeriodosView from "../views/PeriodosView.vue";
import ManoObraView from "../views/ManoObraView.vue";
import LiquidacionView from "../views/LiquidacionView.vue";
import EmpleadosView from "../views/EmpleadosView.vue";
import FacturacionView from "../views/FacturacionView.vue";
import FlujoCajaView from "../views/FlujoCajaView.vue";
import ProyeccionCajaView from "../views/ProyeccionCajaView.vue";
import InformeAnualView from "../views/InformeAnualView.vue";
import DocumentosDescontadosView from "../views/DocumentosDescontadosView.vue";
import ObraEnCursoView from "../views/ObraEnCursoView.vue";
import FondoReparoView from "../views/FondoReparoView.vue";
import PresupuestoView from "../views/PresupuestoView.vue";
import ContabilidadView from "../views/ContabilidadView.vue";
import CambiarPasswordView from "../views/CambiarPasswordView.vue";
import MisComprobantesView from "../views/MisComprobantesView.vue";
import IvaCreditoView from "../views/IvaCreditoView.vue";
import CuentasRelacionadasView from "../views/CuentasRelacionadasView.vue";
import GastosCategoriaView from "../views/GastosCategoriaView.vue";
import InversionesView from "../views/InversionesView.vue";
import DolaresView from "../views/DolaresView.vue";
import CatalogoGastosView from "../views/CatalogoGastosView.vue";
import SociosView from "../views/SociosView.vue";
import RendicionesView from "../views/RendicionesView.vue";
import CajasView from "../views/CajasView.vue";
import SaldosAFavorView from "../views/SaldosAFavorView.vue";
import FacturasOtraEmpresaView from "../views/FacturasOtraEmpresaView.vue";
import GastosAdminView from "../views/GastosAdminView.vue";
import GastosAdminObraView from "../views/GastosAdminObraView.vue";
import CostoRealObraView from "../views/CostoRealObraView.vue";
import ComparativaObraView from "../views/ComparativaObraView.vue";
import IngresosObraView from "../views/IngresosObraView.vue";
import IngresosView from "../views/IngresosView.vue";
import SegurosView from "../views/SegurosView.vue";
import ProrrateoView from "../views/ProrrateoView.vue";
import CrearObraView from "../views/CrearObraView.vue";
import PapeleraView from "../views/PapeleraView.vue";
import RegistroCambiosView from "../views/RegistroCambiosView.vue";
import CrearUsuarioView from "../views/CrearUsuarioView.vue";
import PanelInicioView from "../views/PanelInicioView.vue";
import NotasPedidoView from "../views/NotasPedidoView.vue";
import AgregarNotaPedidoView from "../views/AgregarNotaPedidoView.vue";
import NotaPedidoDetalleView from "../views/NotaPedidoDetalleView.vue";
import ProveedoresView from "../views/ProveedoresView.vue";
import BancosView from "../views/BancosView.vue";
import OtrosIngresosView from "../views/OtrosIngresosView.vue";
import IngresoGuiadoView from "../views/IngresoGuiadoView.vue";
import InteresesGanadosView from "../views/InteresesGanadosView.vue";
import RubrosView from "../views/RubrosView.vue";
import CotizacionView from "../views/CotizacionView.vue";
import CuadroComparativoView from "../views/CuadroComparativoView.vue";
import CuadrosComparativosView from "../views/CuadrosComparativosView.vue";
import GlosarioView from "../views/GlosarioView.vue";

// La pantalla de inicio depende de quién entra.
//
// Quien ve plata entra directo al panel: cómo viene la empresa y qué falta
// cargar. Antes acá había un título y la frase "seleccioná una obra", y todos
// los números consolidados estaban repartidos en cinco pantallas que había que
// saber encontrar.
//
// Quien NO ve plata —jefe de obra, compras, control de gestión— sigue viendo
// el mensaje: el panel le daría 401, porque los márgenes no son para su rol.
const DashboardHomeView = {
  setup() {
    const auth = useAuthStore();
    return { auth };
  },
  render() {
    if (this.auth.canViewCostos) return h(PanelInicioView);

    const msg = this.auth.isJefeObra
      ? "Seleccioná una obra del panel lateral para ver y gestionar sus notas de pedido."
      : "Seleccioná una obra del panel lateral.";
    return h("div", { class: "panel-content-centered" }, [
      h("h1", { class: "main-dashboard-title" }, empresa.sistema),
      h("p", {}, msg),
    ]);
  },
};

const routes = [
  { path: "/", name: "Login", component: LoginView, meta: { requiresAuth: false } },
  {
    path: "/dashboard",
    name: "Dashboard",
    component: DashboardView,
    meta: { requiresAuth: true },
    children: [
      { path: "", name: "DashboardHome", component: DashboardHomeView },
      // Pantallas de costos: solo los roles que pueden ver plata (igual que la API).
      { path: "obra/:obraId(\\d+)/gastos", name: "Gastos", component: GastosView, props: true, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "obra/:obraId(\\d+)/gastos/agregar", name: "AgregarGasto", component: AgregarGastoView, props: true, meta: { requiresAuth: true, requiresModification: true, requiresRole: "canViewCostos" } },
      { path: "obra/:obraId(\\d+)/gastos/:gastoId(\\d+)/editar", name: "EditarGasto", component: AgregarGastoView, props: true, meta: { requiresAuth: true, requiresModification: true, requiresRole: "canViewCostos" } },
      { path: "obra/:obraId(\\d+)/gastos-admin", name: "GastosAdminObra", component: GastosAdminObraView, props: true, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "obra/:obraId(\\d+)/costo-real", name: "CostoRealObra", component: CostoRealObraView, props: true, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "obra/:obraId(\\d+)/ingresos", name: "IngresosObra", component: IngresosObraView, props: true, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "obra/:obraId(\\d+)/comparativa", name: "ComparativaObra", component: ComparativaObraView, props: true, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "cheques", name: "Cheques", component: ChequesView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "conciliacion", name: "Conciliacion", component: ConciliacionView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "periodos", name: "Periodos", component: PeriodosView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "mano-obra", name: "ManoObra", component: ManoObraView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "empleados", name: "Empleados", component: EmpleadosView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "liquidacion", name: "Liquidacion", component: LiquidacionView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "ingresos", name: "Ingresos", component: IngresosView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "seguros", name: "Seguros", component: SegurosView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "facturacion", name: "Facturacion", component: FacturacionView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "flujo-caja", name: "FlujoCaja", component: FlujoCajaView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "proyeccion-caja", name: "ProyeccionCaja", component: ProyeccionCajaView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "informe-anual", name: "InformeAnual", component: InformeAnualView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "documentos-descontados", name: "DocumentosDescontados", component: DocumentosDescontadosView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "cuentas-empresas", name: "CuentasRelacionadas", component: CuentasRelacionadasView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "mis-comprobantes", name: "MisComprobantes", component: MisComprobantesView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "contabilidad", name: "Contabilidad", component: ContabilidadView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "presupuesto", name: "Presupuesto", component: PresupuestoView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "fondo-reparo", name: "FondoReparo", component: FondoReparoView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "obra-en-curso", name: "ObraEnCurso", component: ObraEnCursoView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "gastos-admin", name: "GastosAdmin", component: GastosAdminView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      // Registro de gastos por categoría (menú superior "Gastos").
      { path: "rubros-conceptos", name: "CatalogoGastos", component: CatalogoGastosView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "socios", name: "Socios", component: SociosView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "rendiciones-caja", name: "Rendiciones", component: RendicionesView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "cajas-socios", name: "Cajas", component: CajasView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "saldos-a-favor", name: "SaldosAFavor", component: SaldosAFavorView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "inversiones", name: "Inversiones", component: InversionesView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "dolares", name: "Dolares", component: DolaresView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "gastos/:categoria", name: "GastosCategoria", component: GastosCategoriaView, props: true, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "iva-credito", name: "IvaCredito", component: IvaCreditoView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "facturas-otra-empresa", name: "FacturasOtraEmpresa", component: FacturasOtraEmpresaView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "prorrateo", name: "Prorrateo", component: ProrrateoView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "obras/crear", name: "CrearObra", component: CrearObraView, meta: { requiresAuth: true, requiresModification: true } },
      { path: "obras/:obraId(\\d+)/editar", name: "EditarObra", component: CrearObraView, props: true, meta: { requiresAuth: true, requiresModification: true } },
      { path: "papelera", name: "Papelera", component: PapeleraView, meta: { requiresAuth: true, requiresRole: "isAdmin" } },
      // Lo ven todos los que ven la plata: que cualquiera pueda ver qué se tocó.
      { path: "registro-cambios", name: "RegistroCambios", component: RegistroCambiosView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      // Sin requiresRole: la contrasena propia la cambia cualquiera.
      { path: "mi-password", name: "CambiarPassword", component: CambiarPasswordView, meta: { requiresAuth: true } },
      // Solo admin, igual que la ruta del servidor. Sin esto, cualquiera que
      // escriba la direccion a mano llega al formulario, lo llena, y recien
      // ahi se entera de que no puede.
      { path: "usuarios/crear", name: "CrearUsuario", component: CrearUsuarioView, meta: { requiresAuth: true, requiresRole: "isAdmin" } },

      // ── Módulo Nota de Pedido — rutas globales (admin, control_gestion) ───
      { path: "notas-pedido", name: "NotasPedido", component: NotasPedidoView, meta: { requiresAuth: true, requiresRole: "canAccessNotas" } },
      { path: "notas-pedido/nueva", name: "NuevaNotaPedido", component: AgregarNotaPedidoView, meta: { requiresAuth: true, requiresRole: "canCreateNota" } },
      { path: "notas-pedido/:notaId(\\d+)/editar", name: "EditarNotaPedido", component: AgregarNotaPedidoView, props: true, meta: { requiresAuth: true, requiresRole: "canCreateNota" } },
      { path: "notas-pedido/:notaId(\\d+)", name: "NotaPedidoDetalle", component: NotaPedidoDetalleView, props: true, meta: { requiresAuth: true, requiresRole: "canAccessNotas" } },
      { path: "notas-pedido/:notaId(\\d+)/cotizar", name: "CotizarNota", component: CotizacionView, props: true, meta: { requiresAuth: true, requiresRole: "canEnterCotizaciones" } },
      { path: "notas-pedido/:notaId(\\d+)/comparativo", name: "CuadroComparativo", component: CuadroComparativoView, props: true, meta: { requiresAuth: true, requiresRole: "canAccessNotas" } },

      // ── Módulo Nota de Pedido — rutas por obra (jefe_obra) ─────────────
      { path: "obra/:obraId(\\d+)/notas-pedido", name: "NotasPedidoObra", component: NotasPedidoView, props: true, meta: { requiresAuth: true, requiresRole: "canAccessNotas" } },
      { path: "obra/:obraId(\\d+)/notas-pedido/nueva", name: "NuevaNotaPedidoObra", component: AgregarNotaPedidoView, props: true, meta: { requiresAuth: true, requiresRole: "canCreateNota" } },
      { path: "obra/:obraId(\\d+)/notas-pedido/:notaId(\\d+)/editar", name: "EditarNotaPedidoObra", component: AgregarNotaPedidoView, props: true, meta: { requiresAuth: true, requiresRole: "canCreateNota" } },
      { path: "obra/:obraId(\\d+)/notas-pedido/:notaId(\\d+)", name: "NotaPedidoDetalleObra", component: NotaPedidoDetalleView, props: true, meta: { requiresAuth: true, requiresRole: "canAccessNotas" } },
      { path: "obra/:obraId(\\d+)/notas-pedido/:notaId(\\d+)/cotizar", name: "CotizarNotaObra", component: CotizacionView, props: true, meta: { requiresAuth: true, requiresRole: "canEnterCotizaciones" } },
      { path: "obra/:obraId(\\d+)/notas-pedido/:notaId(\\d+)/comparativo", name: "CuadroComparativoObra", component: CuadroComparativoView, props: true, meta: { requiresAuth: true, requiresRole: "canAccessNotas" } },

      // ── Proveedores y Rubros ────────────────────────────────────────────
      { path: "proveedores", name: "Proveedores", component: ProveedoresView, meta: { requiresAuth: true, requiresRole: "canManageProveedores" } },
      { path: "bancos", name: "Bancos", component: BancosView, meta: { requiresAuth: true, requiresRole: "canModify" } },
      { path: "otros-ingresos", name: "OtrosIngresos", component: OtrosIngresosView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      // La plata que entra contada por cómo entró: la pantalla pregunta qué es y la carga donde va.
      { path: "ingresos/deposito-cheque", name: "DepositoCheque", component: IngresoGuiadoView, props: { modo: "cheque" }, meta: { requiresAuth: true, requiresModification: true, requiresRole: "canViewCostos" } },
      { path: "ingresos/reversa-banco", name: "ReversaBanco", component: IngresoGuiadoView, props: { modo: "reversa" }, meta: { requiresAuth: true, requiresModification: true, requiresRole: "canViewCostos" } },
      { path: "intereses-ganados", name: "InteresesGanados", component: InteresesGanadosView, meta: { requiresAuth: true, requiresRole: "canViewCostos" } },
      { path: "rubros", name: "Rubros", component: RubrosView, meta: { requiresAuth: true, requiresRole: "isAdmin" } },
      { path: "glosario", name: "Glosario", component: GlosarioView, meta: { requiresAuth: true, requiresRole: "canManageGlosario" } },

      // ── Vista Compras — cuadros comparativos de todas las notas aprobadas ──
      { path: "cuadros-comparativos", name: "CuadrosComparativos", component: CuadrosComparativosView, meta: { requiresAuth: true, requiresRole: "isCompras" } },
      { path: "obra/:obraId(\\d+)/cuadros-comparativos", name: "CuadrosComparativosObra", component: CuadrosComparativosView, props: true, meta: { requiresAuth: true, requiresRole: "isCompras" } },
    ],
  },
];

const router = createRouter({ history: createWebHashHistory(), routes });

router.beforeEach((to, from, next) => {
  const authStore = useAuthStore();
  const requiresAuth = to.matched.some((r) => r.meta.requiresAuth);
  const requiresModify = to.matched.some((r) => r.meta.requiresModification);
  const requiresRole = to.matched.map((r) => r.meta.requiresRole).filter(Boolean).pop();

  if (requiresAuth && !authStore.isLoggedIn) return next({ name: "Login" });
  if (requiresModify && !authStore.canModify) {
    const toast = useToast();
    toast.warning("Acceso denegado. Sin permisos de modificación.");
    return next({ name: "DashboardHome" });
  }
  if (requiresRole && !authStore[requiresRole]) {
    const toast = useToast();
    toast.warning("Acceso denegado. Rol sin autorización.");
    return next({ name: "DashboardHome" });
  }
  if (to.name === "Login" && authStore.isLoggedIn) return next({ name: "DashboardHome" });

  // La contraseña con la que la creó el administrador se cambia antes de
  // trabajar: si no, el administrador la conoce y puede entrar como esa
  // persona, y el registro de cambios le atribuiría lo que él haga.
  if (authStore.isLoggedIn && to.name !== "CambiarPassword" &&
      localStorage.getItem("debe_cambiar_password") === "true") {
    useToast().info("Antes de seguir, cambiá la contraseña que te dio el administrador.");
    return next({ name: "CambiarPassword" });
  }

  // Redirigir al home apropiado según rol cuando van a DashboardHome
  if (to.name === "DashboardHome" && authStore.isLoggedIn) {
    if (authStore.isCompras) return next({ name: "CuadrosComparativos" });
    if (authStore.isControlGestion) return next({ name: "NotasPedido" });
    // isJefeObra queda en DashboardHome con el sidebar de obras visible
  }

  next();
});

export default router;