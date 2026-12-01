<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="encabezado">
        <div>
          <div class="card-title" style="margin:0;">💵 Ingresos y certificados</div>
          <p class="ayuda">
            La plata que entra: los certificados de cada obra y su cobro. Acá están los de
            <strong>todas las obras</strong> juntos; para ver el detalle de una, se entra a la obra.
          </p>
        </div>
        <button v-if="authStore.canModify" class="btn-action" @click="paraDevolucion = false; modalObra = true">
          <i class="fas fa-plus"></i> Registrar certificado
        </button>
      </div>
    </div>

    <!-- Lo que entró del extracto sin saber todavía de qué obra es -->
    <CobrosSinObra ref="cobrosSinObra" :obras="obras" :can-modify="authStore.canModify" @cambio="cargar" />

    <!-- Resumen -->
    <div class="tarjetas">
      <div class="tarjeta">
        <span class="n">${{ fmt(total.certificado) }}</span>
        <span class="l">Certificado</span>
      </div>
      <div class="tarjeta ok">
        <span class="n">${{ fmt(total.cobrado) }}</span>
        <span class="l">Cobrado</span>
      </div>
      <div class="tarjeta pendiente">
        <span class="n">${{ fmt(total.por_cobrar) }}</span>
        <span class="l">Por cobrar</span>
      </div>
      <div class="tarjeta">
        <span class="n">{{ filas.length }}</span>
        <span class="l">Certificados</span>
      </div>
    </div>

    <!-- Filtros -->
    <div class="card" style="margin-bottom:14px;">
      <div class="filtros">
        <div class="form-group">
          <label>Obra</label>
          <select v-model="filtros.obra" @change="cargar">
            <option value="">Todas</option>
            <option v-for="o in obras" :key="o.id" :value="String(o.id)">{{ o.nombre }}</option>
          </select>
        </div>
        <div class="form-group">
          <label>Estado</label>
          <select v-model="filtros.estado">
            <option value="">Todos</option>
            <option value="presentado">Presentados (por cobrar)</option>
            <option value="cobrado">Cobrados</option>
          </select>
        </div>
        <div class="form-group"><label>Desde</label><input type="date" v-model="filtros.desde" /></div>
        <div class="form-group"><label>Hasta</label><input type="date" v-model="filtros.hasta" /></div>
        <div class="botones">
          <button class="btn-action btn-plano" @click="limpiar">Limpiar</button>
        </div>
      </div>
    </div>

    <!-- Listado -->
    <div class="card">
      <div v-if="cargando" class="vacio">Cargando...</div>
      <div v-else-if="!filas.length" class="vacio">
        Todavía no hay certificados cargados.
        <span v-if="authStore.canModify">Se cargan con el botón de arriba, eligiendo la obra.</span>
      </div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Obra</th><th>N°</th><th>Presentado</th><th class="num">Monto neto</th>
              <th>Estado</th><th>Cobrado el</th><th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in filas" :key="c.id">
              <td><strong>{{ nombreObra(c.obra_id) }}</strong></td>
              <td>{{ c.tipo === 'devolucion_fondo_reparo' ? (c.numero ? `Fondo de reparo del cert. N° ${c.numero}` : 'Fondo de reparo') : c.numero }}</td>
              <td>{{ formatFecha(c.fecha_presentacion) }}</td>
              <td class="num">${{ fmt(c.monto) }}</td>
              <td>
                <span :class="['badge', c.estado === 'cobrado' ? 'b-cobrado' : 'b-pendiente']">
                  {{ c.estado === 'cobrado' ? 'Cobrado' : 'Por cobrar' }}
                </span>
              </td>
              <td>{{ c.fecha_cobro ? formatFecha(c.fecha_cobro) : '—' }}
                <span v-if="c.cobro_sin_imputar_id" title="Se cobró con un cobro que entró sin obra asignada">🔗</span>
              </td>
              <td>
                <router-link :to="{ name: 'IngresosObra', params: { obraId: c.obra_id } }" class="btn-sm b-ver">
                  Ver en la obra
                </router-link>
              </td>
            </tr>
          </tbody>
        </table>
        <div class="total">{{ filas.length }} certificado(s) · Total: ${{ fmt(total.certificado) }}</div>
      </div>
    </div>

    <!-- ¿De qué obra es el certificado? -->
    <div v-if="modalObra" class="modal-overlay" @click.self="modalObra = false">
      <div class="modal-box">
        <div class="modal-header">
          <h3>{{ paraDevolucion ? "¿De qué obra es el fondo de reparo?" : "¿De qué obra es el certificado?" }}</h3>
          <button class="modal-close" @click="modalObra = false">✕</button>
        </div>
        <div class="modal-body">
          <label v-for="o in obras" :key="o.id" :class="['obra-op', { activa: destino === String(o.id) }]">
            <input type="radio" :value="String(o.id)" v-model="destino" />
            <span><strong>🏗 {{ o.nombre }}</strong></span>
          </label>
          <p v-if="!obras.length" class="vacio">No hay obras cargadas.</p>
          <button class="btn-action" style="width:100%; margin-top:12px;" :disabled="!destino" @click="irALaObra">
            Continuar
          </button>
          <!-- Pedido de la contadora de Falube (01/12/2026): le devolvían fondos de
               reparo sin saber de qué obra eran. Entra como cobro sin obra asignada
               y se imputa a la obra cuando se sepa. -->
          <button class="sin-obra" @click="sinSaberLaObra">
            Todavía no sé de qué obra es
            <small>Queda como cobro sin obra asignada: entra a la caja y se imputa a la obra cuando se sepa.</small>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { formatFecha } from "../utils/fechas.js";
import CobrosSinObra from "../components/CobrosSinObra.vue";

export default {
  name: "IngresosView",
  components: { CobrosSinObra },
  setup() { return { authStore: useAuthStore() }; },
  data() {
    return {
      certificados: [],
      obras: [],
      cargando: false,
      modalObra: false,
      destino: "",
      // Se llegó por "Fondo de reparo": la obra abre su formulario con ese tipo.
      paraDevolucion: false,
      filtros: { obra: "", estado: "", desde: "", hasta: "" },
    };
  },
  computed: {
    filas() {
      const f = this.filtros;
      return this.certificados
        .filter((c) => !f.estado || c.estado === f.estado)
        .filter((c) => !f.desde || String(c.fecha_presentacion) >= f.desde)
        .filter((c) => !f.hasta || String(c.fecha_presentacion) <= f.hasta)
        .sort((a, b) => String(b.fecha_presentacion).localeCompare(String(a.fecha_presentacion)));
    },
    total() {
      const certificado = this.filas.reduce((s, c) => s + Number(c.monto || 0), 0);
      const cobrado = this.filas.filter((c) => c.estado === "cobrado").reduce((s, c) => s + Number(c.monto || 0), 0);
      return { certificado, cobrado, por_cobrar: certificado - cobrado };
    },
  },
  methods: {
    formatFecha,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    nombreObra(id) { return this.obras.find((o) => o.id === Number(id))?.nombre || `Obra ${id}`; },
    limpiar() { this.filtros = { obra: "", estado: "", desde: "", hasta: "" }; this.cargar(); },
    sinSaberLaObra() {
      this.modalObra = false;
      this.$refs.cobrosSinObra?.abrirAlta({ fondoReparo: this.paraDevolucion });
    },
    irALaObra() {
      this.modalObra = false;
      this.$router.push({ name: "IngresosObra", params: { obraId: this.destino }, query: this.paraDevolucion ? { tipo: "devolucion_fondo_reparo" } : {} });
    },
    async cargar() {
      this.cargando = true;
      try {
        const params = this.filtros.obra ? { obra_id: this.filtros.obra } : {};
        this.certificados = (await api.get("/certificados", { params })).data || [];
      } catch { this.certificados = []; } finally { this.cargando = false; }
    },
    // Desde el menú Ingresos → Fondo de reparo. Estando ya en esta pantalla, el
    // menú solo cambia la dirección y la pantalla no se vuelve a abrir: sin
    // mirar el cambio, el recuadro no aparecía (la contadora de Falube tocaba
    // "Fondo de reparo" y no pasaba nada, 24/11/2026). Y se saca de la
    // dirección, para que tocarlo otra vez lo vuelva a abrir.
    abrirFondoDeReparo() {
      if (this.$route.query.alta !== "fondo_reparo" || !this.authStore.canModify) return;
      this.paraDevolucion = true;
      this.destino = "";
      this.modalObra = true;
      const resto = { ...this.$route.query };
      delete resto.alta;
      this.$router.replace({ query: resto });
    },
  },
  watch: {
    "$route.query.alta"() { this.abrirFondoDeReparo(); },
  },
  async mounted() {
    try { this.obras = (await api.get("/obras")).data || []; } catch { this.obras = []; }
    this.abrirFondoDeReparo();
    await this.cargar();
  },
};
</script>

<style scoped>
.encabezado { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.ayuda { color: var(--color-text-muted); font-size: 0.9rem; margin: 6px 0 0; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; padding: 10px 0; }
.tarjetas { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 14px; }
.tarjeta { background: var(--color-surface); border-radius: 10px; padding: 12px 14px; text-align: center; box-shadow: 0 1px 4px rgba(0,0,0,0.06); }
.tarjeta .n { display: block; font-size: 1.3rem; font-weight: 800; color: var(--color-accent); }
.tarjeta .l { font-size: 0.74rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--color-text-muted); }
.tarjeta.ok .n { color: #15803d; }
.tarjeta.pendiente .n { color: #b45309; }
.filtros { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; }
.filtros .form-group { margin: 0; flex: 1; min-width: 140px; }
.botones { display: flex; gap: 8px; }
.btn-plano { background: #6b7280; }
.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.total { text-align: right; font-weight: 800; color: var(--color-accent); margin-top: 12px; font-size: 1.05rem; }
.badge { padding: 2px 8px; border-radius: 10px; font-size: 0.75rem; font-weight: 700; white-space: nowrap; }
.b-cobrado { background: rgba(21,128,61,0.14); color: #15803d; }
.b-pendiente { background: rgba(180,83,9,0.14); color: #b45309; }
.btn-sm { padding: 5px 10px; border-radius: 6px; font-size: 0.8rem; text-decoration: none; }
.b-ver { background: rgba(var(--accent-rgb),0.12); color: var(--color-accent); }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb),0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 480px; max-height: 88vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb),0.2); }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
.modal-body { padding: 18px 20px; }
.obra-op { display: flex; gap: 10px; align-items: center; padding: 10px 12px; border: 1.5px solid var(--color-surface-2); border-radius: 10px; margin: 6px 0; cursor: pointer; }
.obra-op input { width: auto; }
.obra-op.activa { border-color: var(--color-accent); background: var(--color-accent-dim); }
.sin-obra { display: block; width: 100%; margin-top: 10px; padding: 9px 12px; border: 1.5px dashed var(--color-surface-2); border-radius: 10px; background: none; cursor: pointer; text-align: left; font-weight: 600; color: var(--color-accent); font-size: 0.9rem; }
.sin-obra small { display: block; font-weight: 400; color: var(--color-text-muted); font-size: 0.78rem; margin-top: 2px; }
.sin-obra:hover { border-color: var(--color-accent); }
</style>
