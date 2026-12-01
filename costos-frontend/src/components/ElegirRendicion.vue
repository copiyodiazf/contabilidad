<template>
  <div class="form-group elegir-rendicion">
    <label>Rendición de caja <span v-if="requerida">*</span></label>

    <!-- Una rendición pagada ya no cambia: el pago se hizo por ese folio. -->
    <template v-if="bloqueada">
      <div class="fija">
        N° {{ actual.numero }} · {{ actual.estado_texto }}
      </div>
      <small>Ya se pagó: el gasto se puede corregir, pero no sacar de la rendición.</small>
    </template>

    <template v-else>
      <select :value="modelValue || ''" @change="elegir($event.target.value)" :disabled="!socioId || creando">
        <option value="">{{ requerida ? 'Elegí la rendición' : 'Sin rendición' }}</option>
        <option v-for="r in abiertas" :key="r.id" :value="r.id">
          N° {{ r.numero }} · {{ periodo(r) }} · {{ r.cantidad_gastos }} {{ r.cantidad_gastos === 1 ? 'gasto' : 'gastos' }} ${{ fmt(r.total_gastos) }}
        </option>
        <option value="nueva">➕ Nueva rendición</option>
      </select>
      <!-- La nueva se crea con su período: desde y hasta. -->
      <div v-if="nueva" class="nueva">
        <label>N° <input type="number" min="1" step="1" v-model.number="nueva.numero" style="max-width:90px;" /></label>
        <label>Desde <input type="date" v-model="nueva.desde" /></label>
        <label>Hasta <input type="date" v-model="nueva.hasta" :min="nueva.desde" /></label>
        <button type="button" class="btn-action" :disabled="creando" @click="crear">Crear</button>
        <button type="button" class="btn-sm" @click="nueva = null">Cancelar</button>
      </div>
      <small v-if="creando">Creando la rendición…</small>
      <small v-else-if="!nueva">Solo las abiertas de este socio. Se paga con cheque o transferencia desde Dinero → Rendiciones de caja.</small>
    </template>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";

// El folio de gastos que trae un socio: cada gasto que pagó de su bolsillo va
// a una rendición abierta, y la rendición se le devuelve con un cheque o una
// transferencia.
// Ver costos-backend/utils/rendiciones.js.
export default {
  name: "ElegirRendicion",
  props: {
    modelValue: { type: [Number, String], default: "" },
    socioId: { type: [Number, String], default: "" },
    // La rendición que ya tenía el gasto (al editar), con su estado.
    actual: { type: Object, default: null },
    requerida: { type: Boolean, default: true },
    // La fecha del gasto: con ella se propone el período de una nueva.
    fecha: { type: String, default: "" },
  },
  emits: ["update:modelValue"],
  setup() { return { toast: useToast() }; },
  data() { return { abiertas: [], proximo: 1, creando: false, nueva: null }; },
  computed: {
    // El formulario también traba el socio: la rendición es de él.
    bloqueada() { return !!this.actual && this.actual.estado !== "abierta"; },
  },
  watch: {
    socioId: { immediate: true, handler(nuevo, viejo) {
      // Otro socio: la rendición elegida era del anterior. (Desde vacío no: es
      // la edición cargando el gasto, que trae socio y rendición juntos.)
      if (viejo && String(nuevo) !== String(viejo) && !this.bloqueada) this.$emit("update:modelValue", "");
      this.cargar();
    } },
  },
  methods: {
    async cargar() {
      if (!this.socioId) { this.abiertas = []; return; }
      try {
        const { data } = await api.get("/rendiciones/abiertas", { params: { socio_id: this.socioId } });
        this.abiertas = data.rendiciones || [];
        this.proximo = data.proximo_numero || 1;
        // Con una sola abierta, es esa.
        if (!this.modelValue && this.requerida && this.abiertas.length === 1) this.$emit("update:modelValue", this.abiertas[0].id);
      } catch {
        this.abiertas = [];
      }
    },
    async elegir(valor) {
      if (valor !== "nueva") { this.nueva = null; this.$emit("update:modelValue", valor ? Number(valor) : ""); return; }
      // El período se propone: el mes de la fecha del gasto, hasta esa fecha.
      const base = /^\d{4}-\d{2}-\d{2}$/.test(this.fecha || "") ? this.fecha
        : new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
      this.nueva = { numero: this.proximo, desde: `${base.slice(0, 7)}-01`, hasta: base };
      this.$emit("update:modelValue", "");
    },
    async crear() {
      if (!(Number(this.nueva?.numero) > 0)) { this.toast.warning("Poné el número de la rendición"); return; }
      if (!this.nueva?.desde || !this.nueva?.hasta) { this.toast.warning("Poné el período: desde y hasta"); return; }
      if (this.nueva.desde > this.nueva.hasta) { this.toast.warning("El período está al revés"); return; }
      this.creando = true;
      try {
        const { data } = await api.post("/rendiciones", { socio_id: this.socioId, numero: this.nueva.numero, desde: this.nueva.desde, hasta: this.nueva.hasta });
        this.nueva = null;
        this.abiertas.push(data);
        this.proximo = Math.max(this.proximo, data.numero + 1);
        this.$emit("update:modelValue", data.id);
        this.toast.success(`Rendición de caja N° ${data.numero} creada.`);
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo crear la rendición");
        this.$emit("update:modelValue", this.modelValue || "");
      } finally { this.creando = false; }
    },
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    fechaCorta(f) {
      const [a, m, d] = String(f || "").slice(0, 10).split("-");
      return d ? `${d}/${m}/${a}` : "—";
    },
    periodo(r) { return r.desde ? `${this.fechaCorta(r.desde)} al ${this.fechaCorta(r.hasta)}` : `abierta el ${this.fechaCorta(r.fecha)}`; },
  },
};
</script>

<style scoped>
.elegir-rendicion .fija {
  padding: 8px 10px; border: 1px solid var(--color-border, #d6dce5); border-radius: 6px;
  background: var(--color-bg-muted, #f4f6f9); font-weight: 600;
}
.elegir-rendicion .nueva { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 6px; font-size: .8rem; }
.elegir-rendicion .nueva label { display: flex; align-items: center; gap: 4px; }
.elegir-rendicion .nueva input { max-width: 150px; }
.elegir-rendicion small { display: block; margin-top: 4px; color: var(--color-text-muted); font-size: .78rem; }
</style>
