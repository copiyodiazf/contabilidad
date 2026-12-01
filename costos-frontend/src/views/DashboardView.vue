<template>
  <div :class="['dashboard', { embebido, 'con-division': dividido && !embebido }]">
    <header v-if="!embebido" class="header">
      <!-- El logo vuelve al panel. Es lo primero que prueba cualquiera para
           volver al inicio, y hasta ahora no hacía nada: una vez adentro de
           una obra, la única forma de salir era el botón "atrás". -->
      <router-link :to="{ name: 'DashboardHome' }" class="ir-al-panel" title="Volver al panel">
        <img :src="empresa.logo" :alt="empresa.nombre" class="logo" />
      </router-link>

      <div class="header-main-area">
        <h1 class="main-dashboard-title">
          <router-link :to="{ name: 'DashboardHome' }" class="titulo-link">
            {{ empresa.sistema }}
          </router-link>
        </h1>
        <!-- Los 17 botones sueltos ocupaban tres líneas y no se encontraba
             nada. Ahora se agrupan por lo que la persona está tratando de
             hacer, no por cómo está construido el sistema por dentro. -->
        <nav class="menus" ref="menus">
          <!-- Explícito además del logo: el logo lo prueba quien conoce la
               convención, el botón lo encuentra el resto. -->
          <button
            v-if="authStore.canViewCostos"
            @click="navegarA('DashboardHome')"
            :class="['btn-action', 'btn-panel', { activo: enElPanel }]"
          >
            <i class="fas fa-chart-line"></i> Panel
          </button>

          <button
            v-if="authStore.canModify"
            @click="navegarA('CrearObra')"
            class="btn-action btn-create-obra"
          >
            <i class="fas fa-hard-hat"></i> Nueva Obra
          </button>

          <div v-for="m in menus" :key="m.id" class="menu">
            <button
              :class="['btn-action', m.clase, { abierto: menuAbierto === m.id, activo: m.tieneRutaActual }]"
              @click="alternar(m.id)"
              :aria-expanded="menuAbierto === m.id"
              aria-haspopup="true"
            >
              <i :class="['fas', m.icono]"></i> {{ m.texto }}
              <span class="flecha">▾</span>
            </button>

            <div v-if="menuAbierto === m.id" class="desplegable" :style="altoDesplegable ? { maxHeight: altoDesplegable } : null">
              <!-- Las pantallas son enlaces: con la ruedita del mouse, Ctrl+clic o clic
                   derecho → "Abrir en una pestaña nueva" se ven dos a la vez (las
                   contadoras querían mirar dos pantallas juntas). Las acciones siguen
                   siendo botones. -->
              <template v-for="i in m.items" :key="i.texto">
                <a
                  v-if="i.ruta && !i.deshabilitado"
                  :href="hrefDe(i)"
                  :class="['item', { actual: esActual(i) }]"
                  @click="clicEnItem($event, i)"
                >
                  <i :class="['fas', i.icono]"></i>
                  <span>
                    {{ i.texto }}
                    <small v-if="i.ayuda">{{ i.ayuda }}</small>
                  </span>
                </a>
                <button
                  v-else
                  :class="['item', { actual: esActual(i) }]"
                  @click="elegir(i)"
                  :disabled="i.deshabilitado"
                >
                  <i :class="['fas', i.icono]"></i>
                  <span>
                    {{ i.texto }}
                    <small v-if="i.ayuda">{{ i.ayuda }}</small>
                  </span>
                </button>
              </template>
            </div>
          </div>
        </nav>
      </div>

      <div class="user-profile-widget">
        <p class="welcome-text">¡Bienvenido!</p>
        <p class="user-name">{{ authStore.user?.nombre || authStore.user?.email }}</p>
        <!-- Dos pantallas en la misma ventana (pedido de las contadoras): a la
             izquierda la de siempre, a la derecha otra con su propio selector. -->
        <button @click="alternarDivision" :class="['btn-dividir', { activo: dividido }]" type="button"
                :title="dividido ? 'Volver a una sola pantalla' : 'Partir la pantalla en dos: a la derecha se elige otra pantalla del sistema'">
          <i class="fas fa-table-columns"></i> {{ dividido ? 'Una sola pantalla' : 'Dividir pantalla' }}
        </button>
        <button @click="logout" class="btn-logout-visible" type="button">
          <span class="logout-icon">⎋</span>
          <span class="logout-text">Salir</span>
        </button>
      </div>

      <button class="hamburger" @click="toggleSidebar" type="button">☰</button>
    </header>

    <!-- La mitad derecha de la pantalla dividida: el sistema entero dentro de un
         marco, sin encabezado ni obras, con un selector para elegir qué ver. -->
    <div v-if="embebido" class="barra-embebida">
      <i class="fas fa-table-columns"></i>
      <label>Ver
        <select :value="pantallaEmbebida" @change="irDesdeSelector($event.target.value)">
          <option value="">{{ pantallaEmbebida ? '' : 'Elegí una pantalla…' }}</option>
          <option v-if="authStore.canViewCostos" :value="hrefPanel">Panel</option>
          <optgroup v-for="m in menus" :key="m.id" :label="m.texto">
            <option v-for="i in m.items.filter((x) => x.ruta && !x.deshabilitado)" :key="i.texto" :value="hrefDe(i)">{{ i.texto }}</option>
          </optgroup>
          <optgroup v-if="obras.length" label="Una obra">
            <option v-for="o in obras" :key="o.id" :value="hrefObra(o.id)">🏗 {{ o.nombre }}</option>
          </optgroup>
        </select>
      </label>
    </div>

    <div v-if="sidebarOpen" class="sidebar-overlay" @click="sidebarOpen = false"></div>

    <div :class="['main-content', { dividido: dividido && !embebido }]" ref="contenedor">
      <aside v-if="!embebido" :class="['sidebar', { open: sidebarOpen }]">
        <h2 class="sidebar-title">Obras</h2>
        <ul class="obra-list">
          <li
            v-for="obra in obras"
            :key="obra.id"
            :class="{ selected: obra.id == obraActiva }"
            @click="seleccionarObra(obra.id)"
          >
            <span class="icon">🏗</span>
            <a class="obra-nombre" :href="hrefObra(obra.id)" @click="clicEnObra($event)">{{ obra.nombre }}</a>
            <button
              v-if="authStore.canModify"
              type="button"
              class="obra-editar"
              title="Editar / cerrar obra"
              style="margin-left:auto; background:none; border:none; cursor:pointer; font-size:0.95rem; padding:2px 6px; opacity:.75;"
              @click.stop="editarObra(obra.id)"
            >✏️</button>
            <div v-if="obra.id == obraActiva" class="active-indicator"></div>
          </li>
        </ul>
        <p v-if="obras.length === 0" style="color: var(--color-text-muted); font-size: 0.85rem; text-align:center; margin-top:20px;">
          Sin obras registradas
        </p>
      </aside>

      <main class="panel-central" :style="dividido && !embebido ? { flex: `0 0 ${anchoIzquierda}%` } : null">
        <router-view />
      </main>
      <template v-if="dividido && !embebido">
        <div class="divisor" @mousedown.prevent="empezarArrastre" title="Arrastrá para cambiar el ancho de cada mitad"></div>
        <section class="panel-derecho">
          <iframe ref="iframeDerecho" :src="srcDerecho" title="Segunda pantalla" @load="alCargarDerecho"></iframe>
          <!-- Mientras se arrastra el divisor, el marco no se queda con el mouse. -->
          <div v-if="arrastrando" class="tapa-arrastre"></div>
        </section>
      </template>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { empresa } from "../config/empresa.js";
import { CATEGORIAS_GASTO } from "../utils/categoriasGasto.js";

export default {
  name: "DashboardView",
  setup() {
    const authStore = useAuthStore();
    const toast = useToast();
    return { authStore, toast, empresa };
  },
  data() {
    return {
      menuAbierto: null,
      // El alto que queda visible debajo del botón: el desplegable no puede
      // pasarlo (Dinero ya tiene más ítems de los que entran en un celular).
      altoDesplegable: null,
      obras: [],
      sidebarOpen: false,
      obraActiva: null,
      testingWA: false,
      // La mitad derecha de una pantalla dividida (ver srcDerecho): se marca en la dirección.
      embebido: new URLSearchParams(window.location.search).has("embebido"),
      dividido: false,
      srcDerecho: "",
      anchoIzquierda: 50,
      arrastrando: false,
    };
  },
  computed: {
    enElPanel() { return this.$route.name === "DashboardHome"; },
    hrefPanel() { return this.$router.resolve({ name: "DashboardHome" }).href; },
    // Qué pantalla está mostrando la mitad derecha, para que el selector lo diga.
    pantallaEmbebida() {
      const actual = "#" + this.$route.fullPath;
      if (actual === this.hrefPanel) return actual;
      for (const m of this.menus) for (const i of m.items) if (i.ruta && this.hrefDe(i) === actual) return actual;
      const obra = this.$route.params?.obraId;
      return obra && this.obras.some((o) => String(o.id) === String(obra)) ? this.hrefObra(obra) : "";
    },

    // Los menús se arman acá y no en el template para que cada ítem lleve su
    // propio permiso: un jefe de obra no tiene por qué ver un menú vacío.
    menus() {
      const a = this.authStore;
      const crudo = [
        // Los gastos se registran desde acá, por categoría, eligiendo el
        // destino (una obra o la oficina). La obra de la barra lateral quedó
        // solo para consultar.
        {
          id: "registro", texto: "Gastos", icono: "fa-file-invoice", clase: "btn-create-obra",
          items: CATEGORIAS_GASTO.map((c) => ({
            texto: c.texto, icono: c.icono, ayuda: c.ayuda,
            // Inversiones tiene pantalla propia: financieras, bienes de uso y facturas.
            ...(c.ruta ? { ruta: c.ruta } : { ruta: "GastosCategoria", params: { categoria: c.id } }),
            ver: a.canViewCostos,
          })).concat([
            // Ver y sumar gastos de varias categorías juntas (por rubro).
            { texto: "Buscar y sumar gastos", icono: "fa-layer-group", ruta: "GastosCategoria", params: { categoria: "todos" },
              ayuda: "de varias categorías juntas: tildás los rubros y ves el total", ver: a.canViewCostos },
            // El seguro del personal y las pólizas de caución se pagan todos
            // juntos y se reparten después (01/12/2026).
            { texto: "Seguros y pólizas", icono: "fa-umbrella", ruta: "Seguros",
              ayuda: "seguro del personal y pólizas de caución: se pagan juntos y se reparten después entre las obras", ver: a.canViewCostos },
            { texto: "Rubros y conceptos", icono: "fa-list-check", ruta: "CatalogoGastos",
              ayuda: "la lista de rubros y conceptos de los formularios", ver: a.canModify },
            // Vuelve al menú del lado de los gastos: el circuito de compras se
            // fue a otro sistema, pero el listado con CUIT es para cargar gastos.
            { texto: "Proveedores", icono: "fa-truck", ruta: "Proveedores",
              ayuda: "el listado con CUIT, compartido con la otra empresa", ver: a.canManageProveedores },
          ]),
        },
        // La plata que entra tiene su propia puerta: antes solo se llegaba a
        // los certificados entrando primero a una obra, y nadie lo encontraba.
        {
          id: "ingresos", texto: "Ingresos", icono: "fa-hand-holding-dollar", clase: "btn-ingresos",
          items: [
            // Las opciones de ingreso que definieron las contadoras. Solo los
            // certificados son ingreso del resultado; préstamos y aportes son
            // plata que entra y queda como deuda (con la empresa o con el socio).
            { texto: "Certificados de obra", icono: "fa-file-contract", ruta: "Ingresos",
              ayuda: "lo certificado de cada obra y su cobro", ver: a.canViewCostos },
            // El extracto trae la transferencia antes que el dato de la obra.
            { texto: "Cobro sin obra asignada", icono: "fa-building-columns", ruta: "Ingresos", query: { alta: "cobro" },
              ayuda: "entró del Gobierno o la Municipalidad y todavía no se sabe de qué certificado es", ver: a.canModify },
            // La contadora de Falube no la encontraba (21/10/2026): había que entrar
            // a la obra, cargar un certificado y cambiarle el tipo. "Fondo de reparo",
            // más abajo, es el control del crédito y no carga plata.
            { texto: "Fondo de reparo", icono: "fa-shield-halved", ruta: "Ingresos", query: { alta: "fondo_reparo" },
              ayuda: "el comitente devuelve lo que retuvo: elegís la obra, el monto y el día que se cobró", ver: a.canModify },
            // Las contadoras ven la plata por cómo entró (el extracto): estas dos
            // preguntan qué es y la cargan donde va.
            { texto: "Depósito de cheque", icono: "fa-money-check", ruta: "DepositoCheque",
              ayuda: "un cheque que se acreditó: elegís qué es y se carga donde corresponde", ver: a.canModify },
            { texto: "Reversa del banco", icono: "fa-rotate-left", ruta: "ReversaBanco",
              ayuda: "el banco devuelve un cargo, o vuelve una transferencia que hicimos", ver: a.canModify },
            // Lo que esperan cobrar los gerentes: el ingreso de la proyección de caja.
            { texto: "Cobros esperados", icono: "fa-calendar-check", ruta: "ProyeccionCaja", query: { seccion: "cobros" },
              ayuda: "lo que los gerentes esperan cobrar este mes y el que viene", ver: a.canModify },
            { texto: "Préstamos recibidos", icono: "fa-handshake", ruta: "CuentasRelacionadas", query: { alta: "prestamo" },
              ayuda: "de Falube, Segundo Siglo, las UTE y otras empresas: queda como deuda", ver: a.canModify },
            { texto: "Préstamos de socios", icono: "fa-user-tie", ruta: "Socios", query: { alta: "aporte" },
              ayuda: "plata que pone un socio y se le devuelve", ver: a.canModify },
            // Lo que entra sin ser certificado y no se devuelve, con sus propios
            // conceptos (como los rubros de los gastos): suma al resultado.
            { texto: "Otros ingresos", icono: "fa-coins", ruta: "OtrosIngresos",
              ayuda: "cargar y ver recuperos, intereses y lo que entra sin ser certificado", ver: a.canViewCostos },
            // Plazos fijos, fondos, préstamos a otras empresas e intereses cargados a mano, juntos.
            { texto: "Intereses ganados", icono: "fa-chart-line", ruta: "InteresesGanados",
              ayuda: "plazos fijos, fondos y préstamos a otras empresas: lo cobrado y lo por cobrar", ver: a.canViewCostos },
            { texto: "Rubros y conceptos de ingreso", icono: "fa-list-check", ruta: "CatalogoGastos", query: { categoria: "ingresos" },
              ayuda: "la lista para cargar ingresos, igual que la de gastos", ver: a.canModify },
            { texto: "Documentos descontados", icono: "fa-money-check-dollar", ruta: "DocumentosDescontados",
              ayuda: "cheques que el banco adelanta: los intereses van como gasto", ver: a.canViewCostos },
            { texto: "Facturación", icono: "fa-receipt", ruta: "Facturacion",
              ayuda: "certificados a facturar", ver: a.canModify },
            { texto: "Control del fondo de reparo", icono: "fa-shield-halved", ruta: "FondoReparo",
              ayuda: "lo retenido de los certificados y las pólizas", ver: a.canModify },
            { texto: "Obra en curso", icono: "fa-helmet-safety", ruta: "ObraEnCurso",
              ayuda: "lo ejecutado contra lo facturado (RT 54)", ver: a.canModify },
          ],
        },
        {
          id: "dinero", texto: "Dinero", icono: "fa-money-bill-wave", clase: "btn-cheques",
          items: [
            { texto: "Cheques", icono: "fa-file-invoice-dollar", ruta: "Cheques",
              ayuda: "emitidos, a vencer y pagados", ver: a.canModify },
            { texto: "Bancos", icono: "fa-building-columns", ruta: "Bancos",
              ayuda: "los bancos de esta empresa, para elegir en los cheques", ver: a.canModify },
            { texto: "Conciliaci\u00f3n bancaria", icono: "fa-university", ruta: "Conciliacion",
              ayuda: "subir el extracto y enganchar los movimientos", ver: a.canModify },
            { texto: "Flujo de caja", icono: "fa-money-bill-transfer", ruta: "FlujoCaja",
              ayuda: "la plata que se movi\u00f3 en el mes", ver: a.canModify },
            // Pedido de la contadora de Falube (25/11/2026): compran d\u00f3lares y los guardan.
            { texto: "D\u00f3lares", icono: "fa-dollar-sign", ruta: "Dolares",
              ayuda: "cu\u00e1ntos hay, a qu\u00e9 cambio se compraron y cu\u00e1nto valen hoy", ver: a.canViewCostos },
            { texto: "Proyecci\u00f3n de caja", icono: "fa-binoculars", ruta: "ProyeccionCaja",
              ayuda: "con cu\u00e1nta plata se cierra este mes y el que viene", ver: a.canModify },
            { texto: "Informe anual de la empresa", icono: "fa-chart-line", ruta: "InformeAnual",
              ayuda: "el año completo con gráficos: entró, salió y qué quedó", ver: a.canModify },
            { texto: "Deudas y créditos con otras empresas", icono: "fa-handshake", ruta: "CuentasRelacionadas",
              ayuda: "lo que le debemos y lo que nos deben otras empresas y UTE", ver: a.canModify },
            { texto: "Socios", icono: "fa-user-tie", ruta: "Socios",
              ayuda: "gastos que pagó, préstamos, reintegros y retiros de cada socio", ver: a.canModify },
            { texto: "Rendiciones de caja", icono: "fa-folder-open", ruta: "Rendiciones",
              ayuda: "el folio de gastos que pagó un socio y el cheque con que se le devuelve", ver: a.canModify },
            { texto: "Cajas de socios", icono: "fa-wallet", ruta: "Cajas",
              ayuda: "la plata de la empresa que tiene un socio para ir pagando gastos", ver: a.canModify },
            { texto: "Saldos a favor con proveedores", icono: "fa-hand-holding-dollar", ruta: "SaldosAFavor",
              ayuda: "lo que se le pagó de más a un proveedor: se usa en otra factura o lo devuelve", ver: a.canModify },
          ],
        },
        {
          id: "gastos", texto: "Control y cierre", icono: "fa-clipboard-list", clase: "btn-admin",
          items: [
            { texto: "Presupuesto de obra", icono: "fa-bullseye", ruta: "Presupuesto",
              ayuda: "lo previsto contra lo gastado, y el desvío", ver: a.canModify },
            { texto: "Prorrateo", icono: "fa-calculator", ruta: "Prorrateo",
              ayuda: "cu\u00e1nto absorbe cada obra", ver: a.canModify },
            { texto: "Contabilidad", icono: "fa-book", ruta: "Contabilidad",
              ayuda: "plan de cuentas, libro diario, mayor y balance", ver: a.canModify },
            { texto: "IVA crédito del mes", icono: "fa-receipt", ruta: "IvaCredito",
              ayuda: "el crédito fiscal de las facturas A, mes por mes", ver: a.canModify },
            { texto: "Facturas por cuenta de otra empresa", icono: "fa-gas-pump", ruta: "FacturasOtraEmpresa",
              ayuda: "a nombre de la empresa, pero el gasto es de otra: solo suma el IVA", ver: a.canModify },
            { texto: "Cruce contra ARCA", icono: "fa-magnifying-glass-dollar", ruta: "MisComprobantes",
              ayuda: "facturas que están en ARCA y no en el sistema", ver: a.canModify },
            { texto: "Cierre de per\u00edodos", icono: "fa-lock", ruta: "Periodos",
              ayuda: "congelar un mes ya informado", ver: a.canModify },
            { texto: "Papelera", icono: "fa-trash", ruta: "Papelera",
              ayuda: "gastos borrados, recuperables", ver: a.isAdmin },
            { texto: "Registro de cambios", icono: "fa-clock-rotate-left", ruta: "RegistroCambios",
              ayuda: "quién cargó, corrigió o borró cada cosa, y qué decía antes", ver: a.canViewCostos },
          ],
        },
        {
          id: "manoobra", texto: "Mano de obra", icono: "fa-helmet-safety", clase: "btn-info",
          items: [
            { texto: "Empleados", icono: "fa-id-card", ruta: "Empleados",
              ayuda: "legajo: CUIT, categoría y sueldo", ver: a.canModify },
            { texto: "Liquidar quincena", icono: "fa-file-invoice", ruta: "Liquidacion",
              ayuda: "calcular y cerrar la quincena", ver: a.canModify },
            { texto: "Configuraci\u00f3n", icono: "fa-sliders", ruta: "ManoObra",
              ayuda: "jornales, cargas sociales, empleados", ver: a.canModify },
          ],
        },
        // El circuito de compras —notas de pedido, cuadros comparativos,
        // proveedores, rubros de materiales y glosario— se saca del menú: va a
        // vivir en otro sistema, no en el de gastos. NO se borró nada: las
        // rutas, las pantallas y los datos siguen igual, y los roles del
        // circuito siguen llegando por su camino (al entrar y al elegir una
        // obra en el panel lateral). Es solo el acceso desde el encabezado.
        {
          id: "sistema", texto: "Sistema", icono: "fa-gear", clase: "btn-user",
          items: [
            { texto: "Cambiar mi contrase\u00f1a", icono: "fa-key", ruta: "CambiarPassword",
              ayuda: "la propia; nadie puede cambiar la de otro", ver: true },
            // Por rol, igual que el servidor. Antes esto miraba si el usuario
            // era el número 1, y entonces un administrador creado después
            // tenía el permiso pero no veía el botón. Ser el primero que se
            // creó no es un cargo, y si esa cuenta se da de baja nadie más
            // puede crear usuarios.
            { texto: "Crear usuario", icono: "fa-user-plus", ruta: "CrearUsuario", query: { alta: "usuario" },
              ayuda: "dar de alta una cuenta nueva", ver: a.isAdmin },
            { texto: "Usuarios", icono: "fa-users", ruta: "CrearUsuario",
              ayuda: "quién entra, con qué rol", ver: a.isAdmin },
            { texto: "Probar WhatsApp", icono: "fa-whatsapp", accion: "probarWhatsApp",
              ayuda: "manda la alerta de cheques de prueba", ver: a.isAdmin },
          ],
        },
      ];

      // Un men\u00fa sin \u00edtems visibles no se muestra.
      return crudo
        .map((m) => {
          const items = m.items.filter((i) => i.ver);
          return {
            ...m, items,
            tieneRutaActual: items.some((i) => this.esActual(i)),
          };
        })
        .filter((m) => m.items.length > 0);
    },
  },
  watch: {
    "$route.params.obraId": {
      immediate: true,
      handler(newId) { this.obraActiva = newId ? Number(newId) : null; },
    },
    // Al salir del formulario de la obra la lista se vuelve a pedir: sin esto,
    // una obra creada, renombrada o borrada no se veía hasta recargar.
    "$route.name"(nuevo, viejo) {
      if (viejo === "CrearObra" || viejo === "EditarObra") this.cargarObras();
    },
  },
  methods: {
    toggleSidebar() { this.sidebarOpen = !this.sidebarOpen; },

    alternar(id) {
      this.menuAbierto = this.menuAbierto === id ? null : id;
      if (this.menuAbierto) this.$nextTick(this.medirDesplegable);
    },
    // Con muchos ítems el desplegable se salía de la pantalla y los de abajo
    // no se podían tocar. Se lo limita al alto que queda debajo del botón y,
    // si no entra, se desplaza por dentro.
    medirDesplegable() {
      const el = this.$refs.menus?.querySelector(".desplegable");
      if (!el) return;
      const arriba = el.getBoundingClientRect().top;
      const alto = window.visualViewport?.height || window.innerHeight;
      this.altoDesplegable = `${Math.max(200, Math.floor(alto - arriba - 12))}px`;
    },
    alRedimensionar() { if (this.menuAbierto) this.medirDesplegable(); },
    cerrarMenus() { this.menuAbierto = null; },
    // A dónde lleva un ítem del menú, como dirección: para abrirlo en otra pestaña.
    hrefDe(item) {
      const to = { name: item.ruta };
      if (item.query) to.query = item.query;
      if (item.params) to.params = item.params;
      try { return this.$router.resolve(to).href; } catch { return "#"; }
    },
    // Clic común: se navega acá, como siempre. Con Ctrl, Mayúsculas o la ruedita
    // lo abre el navegador en otra pestaña o ventana, y esta pantalla queda.
    clicEnItem(e, item) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) { this.menuAbierto = null; return; }
      e.preventDefault();
      this.elegir(item);
    },
    hrefObra(id) {
      const name = this.authStore.isCompras ? "CuadrosComparativosObra"
        : (this.authStore.isJefeObra || this.authStore.isControlGestion) ? "NotasPedidoObra" : "Gastos";
      try { return this.$router.resolve({ name, params: { obraId: id } }).href; } catch { return "#"; }
    },
    // El nombre de la obra: el clic común lo maneja la fila; con Ctrl o la ruedita, otra pestaña.
    clicEnObra(e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) { e.stopPropagation(); return; }
      e.preventDefault();
    },
    // ── Pantalla dividida ──
    // La mitad derecha es el mismo sistema en un marco, con "?embebido" en la
    // dirección: sin encabezado ni obras, con un selector propio. Qué mostraba
    // y el ancho se recuerdan en este navegador.
    urlEmbebida(hash) {
      return `${window.location.pathname}?embebido=1${hash && String(hash).startsWith("#/") ? hash : "#/dashboard"}`;
    },
    alternarDivision() {
      if (this.dividido) {
        this.dividido = false;
        try { localStorage.removeItem("costos.dividido"); } catch {}
        return;
      }
      let derecha = null;
      try { derecha = localStorage.getItem("costos.derecha"); } catch {}
      this.srcDerecho = this.urlEmbebida(derecha || window.location.hash);
      this.dividido = true;
      this.menuAbierto = null;
      try { localStorage.setItem("costos.dividido", "1"); } catch {}
    },
    alCargarDerecho() {
      try {
        const w = this.$refs.iframeDerecho?.contentWindow;
        const recordar = () => { try { localStorage.setItem("costos.derecha", w.location.hash); } catch {} };
        recordar();
        w.addEventListener("hashchange", recordar);
      } catch {}
    },
    empezarArrastre() {
      this.arrastrando = true;
      const caja = this.$refs.contenedor.getBoundingClientRect();
      const mover = (ev) => {
        const pct = ((ev.clientX - caja.left) / caja.width) * 100;
        this.anchoIzquierda = Math.min(75, Math.max(25, Math.round(pct)));
      };
      const soltar = () => {
        this.arrastrando = false;
        window.removeEventListener("mousemove", mover);
        window.removeEventListener("mouseup", soltar);
        try { localStorage.setItem("costos.anchoIzquierda", String(this.anchoIzquierda)); } catch {}
      };
      window.addEventListener("mousemove", mover);
      window.addEventListener("mouseup", soltar);
    },
    // El selector de la mitad derecha: cada opción es la dirección de su pantalla.
    irDesdeSelector(href) {
      if (href) window.location.hash = href;
    },
    // Un \u00edtem puede llevar a una pantalla o disparar una acci\u00f3n.
    elegir(item) {
      this.menuAbierto = null;
      if (item.accion) return this[item.accion]();
      if (item.ruta && item.query) {
        // Abre la pantalla con el formulario ya elegido (un préstamo, un aporte).
        this.sidebarOpen = false;
        return this.$router.push({ name: item.ruta, query: item.query });
      }
      if (item.ruta && item.params) {
        // Las categorías del menú Gastos comparten pantalla y cambian por parámetro.
        this.sidebarOpen = false;
        return this.$router.push({ name: item.ruta, params: item.params });
      }
      if (item.ruta) this.navegarA(item.ruta);
    },
    // Un ítem está "actual" si es su pantalla y, cuando lleva parámetros, los mismos.
    esActual(item) {
      if (!item.ruta || this.$route.name !== item.ruta) return false;
      if (item.query) return Object.entries(item.query).every(([k, v]) => String(this.$route.query[k]) === String(v));
      return !item.params || Object.entries(item.params).every(([k, v]) => String(this.$route.params[k]) === String(v));
    },
    navegarA(nombre) {
      this.menuAbierto = null;
      this.navigate(nombre);
    },
    // Click afuera y Escape cierran el desplegable: sin esto queda abierto
    // tapando la pantalla y hay que volver a hacer click en el bot\u00f3n.
    alClickAfuera(e) {
      if (this.menuAbierto && this.$refs.menus && !this.$refs.menus.contains(e.target)) {
        this.menuAbierto = null;
      }
    },
    alEscape(e) { if (e.key === "Escape") this.menuAbierto = null; },
    async cargarObras() {
      try {
        const res = await api.get("/obras");
        this.obras = res.data || [];
      } catch {
        this.obras = [];
      }
    },
    logout() {
      this.authStore.logout();
    },
    navigate(name) {
      this.sidebarOpen = false;
      this.$router.push({ name });
    },
    editarObra(id) {
      this.sidebarOpen = false;
      this.$router.push({ name: "EditarObra", params: { obraId: id } });
    },
    seleccionarObra(id) {
      this.obraActiva = Number(id);
      this.sidebarOpen = false;
      if (this.authStore.isCompras) {
        this.$router.push({ name: "CuadrosComparativosObra", params: { obraId: id } });
      } else if (this.authStore.isJefeObra || this.authStore.isControlGestion) {
        this.$router.push({ name: "NotasPedidoObra", params: { obraId: id } });
      } else {
        this.$router.push({ name: "Gastos", params: { obraId: id } });
      }
    },
    async probarWhatsApp() {
      this.testingWA = true;
      try {
        const res = await api.post("/whatsapp/test");
        if (res.data?.sent) {
          this.toast.success("WhatsApp enviado correctamente");
        } else if (res.data?.ok) {
          this.toast.info(res.data?.message || "Sin cheques pendientes esta semana");
        } else {
          this.toast.warning(res.data?.message || "Sin respuesta del servicio");
        }
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al enviar WhatsApp");
      } finally {
        this.testingWA = false;
      }
    },
  },
  mounted() {
    this.cargarObras();
    // Si se había dejado la pantalla dividida, vuelve dividida.
    if (!this.embebido) {
      try {
        const ancho = Number(localStorage.getItem("costos.anchoIzquierda"));
        if (ancho >= 25 && ancho <= 75) this.anchoIzquierda = ancho;
        if (localStorage.getItem("costos.dividido") === "1") {
          this.srcDerecho = this.urlEmbebida(localStorage.getItem("costos.derecha") || window.location.hash);
          this.dividido = true;
        }
      } catch {}
    }
    document.addEventListener("click", this.alClickAfuera);
    document.addEventListener("keydown", this.alEscape);
    window.addEventListener("resize", this.alRedimensionar);
  },
  // Sacar los listeners al salir: si no, quedan vivos apuntando a un
  // componente que ya no existe.
  beforeUnmount() {
    document.removeEventListener("click", this.alClickAfuera);
    document.removeEventListener("keydown", this.alEscape);
    window.removeEventListener("resize", this.alRedimensionar);
  },
};
</script>

<style src="../assets/css/Dashboard.css"></style>