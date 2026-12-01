<template>
  <div>
    <div class="card no-imprimir" style="margin-bottom:14px;">
      <div class="cabecera">
        <div class="card-title" style="margin:0;">🗂️ Rendiciones de caja</div>
        <button v-if="authStore.canModify && !elegida" class="btn-action" @click="abrirNueva">
          <i class="fas fa-plus"></i> Nueva rendición
        </button>
      </div>
      <p class="ayuda">
        El folio de gastos que pagó un socio de su bolsillo, y el cheque o la transferencia con que la empresa
        se lo devuelve. Cada gasto se carga como siempre, en <strong>¿Quién lo pagó?</strong> el socio y abajo
        su rendición. El pago <strong>no es un ingreso</strong>: cuando sale la plata (el cheque al debitarse,
        la transferencia en su fecha), el flujo de caja lo muestra en los rubros de los gastos que paga.
      </p>
    </div>

    <!-- ═══════════ NUEVA ═══════════ -->
    <div v-if="nueva" class="card no-imprimir" style="margin-bottom:14px;">
      <div class="card-title">Nueva rendición</div>
      <div class="grilla">
        <div class="form-group">
          <label>N° de rendición *</label>
          <input type="number" min="1" step="1" v-model.number="nueva.numero" />
          <small class="nota-num">Siguiente al más alto cargado: {{ proximoNumero }}. Si la numeración viene de antes, poné el que corresponda.</small>
        </div>
        <div class="form-group">
          <label>Socio que rinde *</label>
          <select v-model="nueva.socio_id">
            <option value="">Elegí el socio</option>
            <option v-for="s in socios" :key="s.id" :value="s.id">{{ s.nombre }}</option>
          </select>
        </div>
        <div class="form-group"><label>Período desde *</label><input type="date" v-model="nueva.desde" /></div>
        <div class="form-group"><label>Período hasta *</label><input type="date" v-model="nueva.hasta" :min="nueva.desde" /></div>
        <div class="form-group ancho">
          <label>Observaciones</label>
          <input v-model="nueva.observaciones" maxlength="300" placeholder="Ej.: folio de la obra Jardín 12" />
        </div>
      </div>
      <div class="acciones">
        <button class="btn-action" @click="crear" :disabled="guardando">Crear</button>
        <button class="btn-sm" @click="nueva = null">Cancelar</button>
      </div>
    </div>

    <!-- ═══════════ EL LISTADO ═══════════ -->
    <template v-if="!elegida">
      <div class="card" style="margin-bottom:14px;">
        <div class="filtros">
          <label>Socio
            <select v-model="filtro.socio_id" @change="cargar">
              <option value="">Todos</option>
              <option v-for="s in socios" :key="s.id" :value="s.id">{{ s.nombre }}</option>
            </select>
          </label>
          <label>Estado
            <select v-model="filtro.estado" @change="cargar">
              <option value="">Todas</option>
              <option value="abierta">Abiertas</option>
              <option value="cheque_entregado">Cheque entregado</option>
              <option value="pagada">Pagadas</option>
            </select>
          </label>
        </div>

        <div class="tabla-scroll">
          <table class="tabla-gastos">
            <thead>
              <tr>
                <th>N°</th><th>Socio</th><th>Período</th><th class="num">Gastos</th>
                <th class="num">Total gastos</th><th class="num">Pagado</th><th>Diferencia</th><th>Estado</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in rendiciones" :key="r.id" class="fila-click" @click="abrir(r.id)">
                <td><strong>{{ r.numero }}</strong></td>
                <td>{{ r.socio?.nombre }}</td>
                <td>{{ periodo(r) }}</td>
                <td class="num">{{ r.cantidad_gastos }}</td>
                <td class="num">${{ fmt(r.total_gastos) }}</td>
                <td class="num">{{ r.total_cheques ? '$' + fmt(r.total_cheques) : '—' }}</td>
                <td>{{ textoDiferencia(r) }}</td>
                <td><span :class="['estado', r.estado]">{{ r.estado_texto }}</span></td>
              </tr>
              <tr v-if="!rendiciones.length">
                <td colspan="8" class="vacio">{{ cargando ? 'Cargando…' : 'No hay rendiciones con ese filtro.' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- ═══════════ EL DETALLE ═══════════ -->
    <template v-else>
      <div class="card no-imprimir" style="margin-bottom:14px;">
        <div class="acciones" style="margin:0;">
          <button class="btn-sm" @click="volver"><i class="fas fa-arrow-left"></i> Volver al listado</button>
          <button class="btn-action" style="background:#6b7280;" @click="imprimir">📄 Descargar PDF / Imprimir</button>
          <button v-if="authStore.canModify && !elegida.cantidad_gastos && !elegida.cheques.length"
                  class="btn-sm b-delete" @click="borrar">Borrar rendición</button>
        </div>
      </div>

      <div class="card hoja rendicion-hoja">
        <EncabezadoImpreso :titulo="`Rendición de caja N° ${elegida.numero}`" :subtitulo="elegida.socio?.nombre || ''">
          <div><span>Período</span> {{ periodo(elegida) }}</div>
          <div v-if="elegida.socio?.cuit"><span>CUIT</span> {{ elegida.socio.cuit }}</div>
        </EncabezadoImpreso>

        <div class="det-cab">
          <!-- En el papel el título y el período ya van en el encabezado. -->
          <div class="no-imprimir">
            <div class="det-titulo">Rendición de caja N° {{ elegida.numero }} — {{ elegida.socio?.nombre }}</div>
            <div class="det-meta">
              Período: {{ periodo(elegida) }}
              <template v-if="elegida.socio?.cuit"> · CUIT {{ elegida.socio.cuit }}</template>
            </div>
          </div>
          <span :class="['estado', elegida.estado]">{{ elegida.estado_texto }}</span>
        </div>

        <div class="obs">
          <template v-if="editandoObs">
            <label class="no-imprimir per">N° <input type="number" min="1" step="1" v-model.number="perNumero" style="max-width:90px;" /></label>
            <label class="no-imprimir per">Desde <input type="date" v-model="perDesde" /></label>
            <label class="no-imprimir per">Hasta <input type="date" v-model="perHasta" :min="perDesde" /></label>
            <input v-model="obs" maxlength="300" class="no-imprimir" placeholder="Observaciones" />
            <button class="btn-sm no-imprimir" @click="guardarObs">Guardar</button>
            <button class="btn-sm no-imprimir" @click="editandoObs = false">Cancelar</button>
          </template>
          <template v-else>
            <span v-if="elegida.observaciones">Observaciones: {{ elegida.observaciones }}</span>
            <span v-else class="no-imprimir sin-obs">Sin observaciones</span>
            <button v-if="authStore.canModify" class="btn-sm no-imprimir" title="Corregir el período y las observaciones"
                    @click="obs = elegida.observaciones || ''; perNumero = elegida.numero; perDesde = elegida.desde || ''; perHasta = elegida.hasta || ''; editandoObs = true">
              <i class="fas fa-edit"></i>
            </button>
          </template>
        </div>

        <h4>Gastos</h4>
        <div class="tabla-scroll">
          <table class="tabla-gastos tabla-det">
            <thead>
              <tr><th>Fecha</th><th>Proveedor</th><th>Comprobante</th><th>Detalle</th><th>Rubro</th><th>Destino</th><th class="num">Importe</th></tr>
            </thead>
            <tbody>
              <tr v-for="(g, i) in elegida.gastos" :key="i" :class="{ fuera: g.fuera_de_periodo }">
                <td>{{ fechaCorta(g.fecha) }}<span v-if="g.fuera_de_periodo" title="La fecha del gasto está fuera del período de la rendición"> ⚠️</span></td>
                <td>{{ g.proveedor || '—' }}<div v-if="g.cuit" class="chico">{{ g.cuit }}</div></td>
                <td>{{ g.comprobante || '—' }}</td>
                <td>{{ g.descripcion }}</td>
                <td>{{ g.rubro || '—' }}</td>
                <td>{{ g.destino }}</td>
                <td class="num">${{ fmt(g.importe) }}</td>
              </tr>
              <tr v-if="!elegida.gastos.length">
                <td colspan="7" class="vacio">
                  Todavía no tiene gastos. Se cargan desde Gastos (de obra o de casa central): en
                  <strong>¿Quién lo pagó?</strong> el socio, y abajo esta rendición.
                </td>
              </tr>
            </tbody>
            <tfoot v-if="elegida.gastos.length">
              <tr><td colspan="6"><strong>Total gastos</strong></td><td class="num"><strong>${{ fmt(elegida.total_gastos) }}</strong></td></tr>
            </tfoot>
          </table>
        </div>

        <!-- Los pagos vienen en "cheques" (el nombre de cuando solo había cheques). -->
        <h4>Pagos</h4>
        <div class="tabla-scroll">
          <table class="tabla-gastos tabla-det">
            <thead>
              <tr><th>Pago</th><th>Banco</th><th>Fecha</th><th>Vencimiento</th><th>Estado</th><th class="num">Importe</th><th class="no-imprimir"></th></tr>
            </thead>
            <tbody>
              <tr v-for="c in elegida.cheques" :key="c.movimiento_id">
                <td>{{ textoPago(c) }}</td>
                <td>{{ c.banco || '—' }}</td>
                <td>{{ fechaCorta(c.fecha_emision) }}</td>
                <td>{{ fechaCorta(c.fecha_vencimiento) }}</td>
                <td>{{ textoCheque(c) }}</td>
                <td class="num">${{ fmt(c.importe) }}</td>
                <td class="no-imprimir">
                  <!-- Un cheque debitado ya no se saca; una transferencia cargada por error, sí. -->
                  <button v-if="authStore.canModify && (esTransferencia(c) || c.estado !== 'pagado')" class="btn-sm b-delete"
                          title="Sacar el pago" @click="sacarCheque(c)">
                    <i class="fas fa-trash"></i>
                  </button>
                </td>
              </tr>
              <tr v-if="!elegida.cheques.length">
                <td colspan="7" class="vacio">Todavía no se pagó.</td>
              </tr>
            </tbody>
            <tfoot v-if="elegida.cheques.length">
              <tr><td colspan="5"><strong>Total pagado</strong></td><td class="num"><strong>${{ fmt(elegida.total_cheques) }}</strong></td><td class="no-imprimir"></td></tr>
            </tfoot>
          </table>
        </div>

        <div :class="['resultado', claseDiferencia(elegida)]">
          <span>Total gastos <strong>${{ fmt(elegida.total_gastos) }}</strong></span>
          <span class="op">−</span>
          <span>Pagado <strong>${{ fmt(elegida.total_cheques) }}</strong></span>
          <span class="op">→</span>
          <strong>{{ textoDiferencia(elegida, true) }}</strong>
        </div>

        <div class="firmas only-print">
          <div>Rindió: {{ elegida.socio?.nombre }}</div>
          <div>Controló</div>
        </div>
      </div>

      <!-- Pagar: la primera vez, o lo que faltaba si el primer pago no alcanzó. -->
      <div v-if="authStore.canModify && puedePagar" class="card no-imprimir" style="margin-top:14px;">
        <div class="card-title">
          {{ elegida.cheques.length ? 'Pagar lo que falta' : 'Pagar la rendición' }}
        </div>
        <template v-if="!pago">
          <p class="ayuda" v-if="!elegida.cheques.length">
            Con cheque o con transferencia. Cuando se carga el pago la rendición se cierra: ya no se le pueden sumar gastos.
          </p>
          <button class="btn-action" @click="abrirPago">Cargar el pago</button>
        </template>
        <template v-else>
          <div class="grilla">
            <div class="form-group">
              <label>Cómo se le paga</label>
              <select v-model="pago.forma">
                <option value="cheque">Cheque</option>
                <option value="echeq">Echeq</option>
                <option value="transferencia">Transferencia</option>
              </select>
            </div>
            <div class="form-group">
              <label>Importe *</label>
              <input type="number" step="0.01" min="0" v-model="pago.importe" />
            </div>
            <template v-if="pago.forma === 'transferencia'">
              <div class="form-group">
                <label>Fecha de la transferencia *</label>
                <input type="date" v-model="pago.fecha" :max="hoy" />
              </div>
              <div class="form-group">
                <label>N° de operación</label>
                <input v-model="pago.referencia" maxlength="100" placeholder="Para encontrarla en el extracto" />
              </div>
            </template>
          </div>
          <ChequeSocio v-if="pago.forma !== 'transferencia'" v-model="pago.cheque" tipo="reintegro" />
          <p class="aviso" v-if="Number(pago.importe) > 0">{{ avisoPago }}</p>
          <div class="acciones">
            <button class="btn-action" @click="pagar()" :disabled="guardando">
              {{ pago.forma === 'transferencia' ? 'Guardar la transferencia' : 'Guardar el cheque' }}
            </button>
            <button class="btn-sm" @click="pago = null">Cancelar</button>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import { empresa } from "../config/empresa.js";
import ChequeSocio, { chequeVacio } from "../components/ChequeSocio.vue";
import EncabezadoImpreso from "../components/EncabezadoImpreso.vue";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const hoyAR = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());

// Rendiciones de caja: el folio de un socio y el cheque o la transferencia con
// que se le devuelve. La lógica vive en el backend (utils/rendiciones.js); acá
// se lista, se ve el detalle (con su PDF) y se carga el pago.
export default {
  name: "RendicionesView",
  components: { ChequeSocio, EncabezadoImpreso },
  setup() { return { toast: useToast(), authStore: useAuthStore(), empresa }; },
  data() {
    return {
      rendiciones: [], socios: [], proximoNumero: 1, cargando: false, guardando: false,
      filtro: { socio_id: "", estado: "" },
      nueva: null, elegida: null, pago: null,
      editandoObs: false, obs: "", perNumero: null, perDesde: "", perHasta: "", hoy: hoyAR(),
    };
  },
  computed: {
    puedePagar() {
      const e = this.elegida;
      return !!e && e.total_gastos > 0 && (e.estado === "abierta" || e.diferencia > 0);
    },
    // Cómo va a quedar el socio con este pago, antes de guardarlo.
    avisoPago() {
      const queda = r2(this.elegida.diferencia - Number(this.pago.importe));
      const este = this.pago.forma === "transferencia" ? "esta transferencia" : "este cheque";
      const elPago = this.pago.forma === "transferencia" ? "La transferencia" : "El cheque";
      if (queda === 0) return `Con ${este} la rendición queda justa: el socio queda en cero.`;
      if (queda > 0) return `${elPago} no alcanza: se le va a seguir debiendo al socio $${this.fmt(queda)}.`;
      return `${elPago} pasa el folio: el socio va a quedar debiendo $${this.fmt(-queda)}.`;
    },
  },
  methods: {
    async cargar() {
      this.cargando = true;
      try {
        const params = {};
        if (this.filtro.socio_id) params.socio_id = this.filtro.socio_id;
        if (this.filtro.estado) params.estado = this.filtro.estado;
        const { data } = await api.get("/rendiciones", { params });
        this.rendiciones = data.rendiciones || [];
        this.proximoNumero = data.proximo_numero || 1;
      } catch { this.toast.error("No se pudieron cargar las rendiciones"); }
      finally { this.cargando = false; }
    },
    // El período se propone del primero del mes a hoy; se corrige a mano.
    abrirNueva() { this.nueva = { socio_id: this.filtro.socio_id || "", numero: this.proximoNumero, desde: `${hoyAR().slice(0, 7)}-01`, hasta: hoyAR(), observaciones: "" }; },
    async crear() {
      if (!this.nueva.socio_id) return this.toast.warning("Elegí el socio que rinde");
      if (!(Number(this.nueva.numero) > 0)) return this.toast.warning("Poné el número de la rendición");
      if (!this.nueva.desde || !this.nueva.hasta) return this.toast.warning("Poné el período: desde y hasta");
      if (this.nueva.desde > this.nueva.hasta) return this.toast.warning("El período está al revés: desde es posterior a hasta");
      this.guardando = true;
      try {
        const { data } = await api.post("/rendiciones", this.nueva);
        this.toast.success(`Rendición de caja N° ${data.numero} creada.`);
        this.nueva = null;
        await this.cargar();
        await this.abrir(data.id);
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo crear"); }
      finally { this.guardando = false; }
    },
    async abrir(id) {
      try {
        const { data } = await api.get(`/rendiciones/${id}`);
        this.elegida = data;
        this.pago = null; this.editandoObs = false;
        if (String(this.$route.query.id) !== String(id)) this.$router.replace({ query: { ...this.$route.query, id } });
      } catch { this.toast.error("No se pudo abrir la rendición"); }
    },
    volver() {
      this.elegida = null;
      const { id, ...resto } = this.$route.query;
      this.$router.replace({ query: resto });
      this.cargar();
    },
    async guardarObs() {
      try {
        await api.put(`/rendiciones/${this.elegida.id}`, { numero: this.perNumero, observaciones: this.obs, desde: this.perDesde, hasta: this.perHasta });
        await this.abrir(this.elegida.id);
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo guardar"); }
    },
    async borrar() {
      if (!confirm(`¿Borrar la rendición de caja N° ${this.elegida.numero}?`)) return;
      try {
        await api.delete(`/rendiciones/${this.elegida.id}`);
        this.toast.success("Rendición borrada.");
        this.volver();
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo borrar"); }
    },
    abrirPago() {
      const falta = this.elegida.diferencia > 0 ? this.elegida.diferencia : this.elegida.total_gastos;
      this.pago = {
        forma: "cheque", importe: r2(falta), cheque: { ...chequeVacio(), fecha_emision: hoyAR() },
        fecha: hoyAR(), referencia: "",
      };
    },
    async pagar(permitirDuplicado = false) {
      const transferencia = this.pago.forma === "transferencia";
      const ch = this.pago.cheque;
      if (!(Number(this.pago.importe) > 0)) return this.toast.warning(`Poné el importe ${transferencia ? "de la transferencia" : "del cheque"}`);
      if (transferencia && !this.pago.fecha) return this.toast.warning("Poné la fecha de la transferencia");
      if (!transferencia && !String(ch.numero || "").trim()) return this.toast.warning("Falta el número del cheque");
      if (!transferencia && !ch.fecha_vencimiento) return this.toast.warning("Falta la fecha de vencimiento");
      this.guardando = true;
      try {
        const datos = transferencia
          ? { forma: "transferencia", importe: this.pago.importe, fecha: this.pago.fecha, referencia: this.pago.referencia || null }
          : {
            forma: this.pago.forma, importe: this.pago.importe, numero: ch.numero, banco: ch.banco,
            cuenta_bancaria_id: ch.cuenta_bancaria_id || null, fecha_emision: ch.fecha_emision || null,
            fecha_vencimiento: ch.fecha_vencimiento, fecha_cobro: ch.fecha_cobro || null,
            permitir_duplicado: permitirDuplicado,
          };
        await api.post(`/rendiciones/${this.elegida.id}/pagos`, datos);
        this.toast.success(transferencia ? "Transferencia cargada." : "Cheque cargado. El débito se marca en Cheques.");
        await this.abrir(this.elegida.id);
      } catch (e) {
        if (e.response?.data?.codigo === "CHEQUE_DUPLICADO" && confirm(e.response.data.message)) {
          this.guardando = false;
          return await this.pagar(true);
        }
        this.toast.error(e.response?.data?.message || "No se pudo cargar el pago");
      } finally { this.guardando = false; }
    },
    async sacarCheque(c) {
      const pregunta = this.esTransferencia(c)
        ? `¿Sacar la transferencia de $${this.fmt(c.importe)} de la rendición?`
        : `¿Sacar el cheque N° ${c.numero} de la rendición? Se borra también de Cheques.`;
      if (!confirm(pregunta)) return;
      try {
        await api.delete(`/rendiciones/${this.elegida.id}/pagos/${c.movimiento_id}`);
        await this.abrir(this.elegida.id);
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo sacar"); }
    },
    // El navegador le pone al PDF el título de la pestaña.
    imprimir() {
      const antes = document.title;
      document.title = `Rendicion de caja N ${this.elegida.numero} - ${this.elegida.socio?.nombre || ""}`;
      this.prepararImpresion();
      window.print();
      setTimeout(() => { document.title = antes; }, 1000);
    },
    // Solo mientras se imprime una rendición desde acá se oculta el resto de la
    // página (la regla de impresión de abajo cuelga de esta clase). Antes la
    // regla era para todo el sistema y dejaba en blanco el PDF de cualquier otro
    // informe: el flujo de caja, el informe anual, los cuadros comparativos.
    prepararImpresion() { if (this.elegida) document.body.classList.add("imprimiendo-rendicion"); },
    terminarImpresion() { document.body.classList.remove("imprimiendo-rendicion"); },
    textoDiferencia(r, largo = false) {
      if (!r.total_cheques) return largo ? `Se le deben al socio $${this.fmt(r.total_gastos)}` : "—";
      if (Math.abs(r.diferencia) < 0.005) return largo ? "Justo: el socio queda en cero" : "$0";
      return r.diferencia > 0
        ? `${largo ? "Se le sigue debiendo al socio" : "se le debe"} $${this.fmt(r.diferencia)}`
        : `${largo ? "El socio quedó debiendo" : "el socio debe"} $${this.fmt(-r.diferencia)}`;
    },
    claseDiferencia(r) {
      if (!r.total_cheques || Math.abs(r.diferencia) < 0.005) return "";
      return r.diferencia > 0 ? "debe-empresa" : "debe-socio";
    },
    esTransferencia(c) { return c.forma !== "cheque" && c.forma !== "echeq"; },
    textoPago(c) {
      if (this.esTransferencia(c)) return `Transferencia${c.numero ? ` N° ${c.numero}` : ""}`;
      return `${c.forma === "echeq" ? "Echeq" : "Cheque"} N° ${c.numero}`;
    },
    textoCheque(c) {
      if (this.esTransferencia(c)) return `Transferida el ${this.fechaCorta(c.fecha_pago)}`;
      if (c.estado === "pagado") return `Debitado el ${this.fechaCorta(c.fecha_pago)}`;
      if (c.estado === "rechazado") return "Rechazado";
      return "Sin debitar";
    },
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    fechaCorta(f) {
      const [a, m, d] = String(f || "").slice(0, 10).split("-");
      return d ? `${d}/${m}/${a}` : "—";
    },
    periodo(r) {
      if (!r?.desde && !r?.hasta) return this.fechaCorta(r?.fecha);
      return `del ${this.fechaCorta(r.desde)} al ${this.fechaCorta(r.hasta)}`;
    },
  },
  async mounted() {
    api.get("/socios").then(({ data }) => { this.socios = (data.socios || []).filter((s) => s.activo); }).catch(() => {});
    await this.cargar();
    if (this.$route.query.id) await this.abrir(this.$route.query.id);
    // También con Ctrl+P, no solo con el botón.
    window.addEventListener("beforeprint", this.prepararImpresion);
    window.addEventListener("afterprint", this.terminarImpresion);
  },
  beforeUnmount() {
    window.removeEventListener("beforeprint", this.prepararImpresion);
    window.removeEventListener("afterprint", this.terminarImpresion);
    this.terminarImpresion();
  },
};
</script>

<style scoped>
.cabecera { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.ayuda { margin: 8px 0 0; font-size: .86rem; color: var(--color-text-muted); line-height: 1.5; }
.grilla { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
.grilla .ancho { grid-column: 1 / -1; }
.acciones { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 10px; }
.filtros { display: flex; gap: 14px; flex-wrap: wrap; margin-bottom: 10px; }
.filtros label { display: flex; flex-direction: column; font-size: .8rem; color: var(--color-text-muted); gap: 3px; }
.tabla-scroll { overflow-x: auto; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.fila-click { cursor: pointer; }
.fila-click:hover td { background: rgba(42, 120, 214, .06); }
.vacio { text-align: center; color: var(--color-text-muted); padding: 14px; }
.chico { font-size: .74rem; color: var(--color-text-muted); }

.estado { font-size: .76rem; font-weight: 700; padding: 3px 8px; border-radius: 10px; white-space: nowrap; }
.estado.abierta { background: #fef3c7; color: #92400e; }
.estado.cheque_entregado { background: #dbeafe; color: #1e40af; }
.estado.pagada { background: #dcfce7; color: #166534; }

.det-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; }
.det-titulo { font-size: 1.15rem; font-weight: 700; }
.det-meta { font-size: .85rem; color: var(--color-text-muted); margin-top: 2px; }
.obs { display: flex; align-items: center; gap: 8px; margin: 8px 0 4px; font-size: .88rem; flex-wrap: wrap; }
.obs input { flex: 1; min-width: 200px; padding: 5px 8px; }
.sin-obs { color: var(--color-text-muted); font-style: italic; }
.obs .per { display: flex; align-items: center; gap: 4px; font-size: .8rem; }
.obs .per input { flex: 0 0 auto; min-width: 0; max-width: 150px; }
tr.fuera td { background: #fff7ed; }
.nota-num { display: block; margin-top: 3px; font-size: .76rem; color: var(--color-text-muted); }
.hoja h4 { margin: 16px 0 6px; font-size: .95rem; }
.tabla-det td, .tabla-det th { font-size: .84rem; }

.resultado { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; margin-top: 14px; padding: 10px 12px;
  border-radius: 8px; background: #f1f5f9; font-size: .92rem; }
.resultado .op { color: var(--color-text-muted); }
.resultado.debe-empresa { background: #eef4fb; color: #1e3a5f; }
.resultado.debe-socio { background: #fff7ed; color: #9a3412; }
.aviso { margin: 8px 0 0; font-size: .85rem; color: #1e3a5f; background: #eef4fb; border-radius: 8px; padding: 8px 11px; }

/* Las firmas: solo en el papel (o en el PDF). El encabezado es EncabezadoImpreso. */
.only-print { display: none; }
/* Sin display propio: el flex de acá le ganaba al display:none de .only-print
   y las firmas salían también en la pantalla. En el papel lo pone @media print. */
.firmas { margin-top: 48px; justify-content: space-around; font-size: 11px; }
.firmas div { border-top: 1px solid #333; padding-top: 4px; min-width: 180px; text-align: center; }

@media print {
  @page { size: A4 portrait; margin: 12mm 10mm; }
  .only-print { display: block !important; }
  .firmas.only-print { display: flex !important; }
  .no-imprimir, .btn-action, .btn-sm { display: none !important; }
  .card { box-shadow: none; border: none; }
  .hoja h4 { color: var(--color-accent); }
  .tabla-det th { background: var(--color-accent); color: #fff; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { background: #fff; }
}

@media (max-width: 560px) {
  .det-titulo { font-size: 1rem; }
}
</style>

<style>
/* En el papel sale solo la hoja de la rendición: sin el menú ni la barra del
   sistema, que viven fuera de esta pantalla. No es "scoped" porque tiene que
   alcanzar al body, así que cuelga de una clase que la pantalla pone solo
   mientras imprime una rendición: sin ella, ocultaba todo al imprimir
   cualquier otro informe y el PDF salía en blanco. */
@media print {
  body.imprimiendo-rendicion * { visibility: hidden; }
  body.imprimiendo-rendicion .rendicion-hoja, body.imprimiendo-rendicion .rendicion-hoja * { visibility: visible; }
  body.imprimiendo-rendicion .rendicion-hoja { position: absolute; left: 0; top: 0; width: 100%; }
}
</style>
