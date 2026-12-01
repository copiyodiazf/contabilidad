<template>
  <div>
    <div class="card" style="max-width:540px; margin:0 auto;">
      <div class="card-title">{{ esEdicion ? '✏️ Editar Obra' : '🏗 Nueva Obra' }}</div>
      <form @submit.prevent="guardar">
        <div class="form-group">
          <label>Nombre de la obra *</label>
          <input type="text" v-model="form.nombre" required placeholder="Ej: Edificio Central Plaza" />
        </div>
        <div class="form-group">
          <label>Descripción</label>
          <textarea v-model="form.descripcion" rows="2" placeholder="Descripción opcional de la obra..."></textarea>
        </div>
        <div class="form-group">
          <label>Monto total de la obra * <span style="color:var(--color-text-muted); font-weight:400;">(para cálculo de prorrateo)</span></label>
          <input type="number" v-model="form.monto_total" step="0.01" min="0" required placeholder="0.00" />
        </div>
        <div class="form-group">
          <label>Fecha de activación <span style="color:var(--color-text-muted); font-weight:400;">(desde cuándo la obra está en marcha y participa del prorrateo de gastos administrativos)</span></label>
          <div style="display:flex; gap:8px; align-items:center;">
            <input type="date" v-model="form.fecha_activacion" style="flex:1;" @input="enGestion = false" />
            <button v-if="form.fecha_activacion || (!esEdicion && !enGestion)" type="button" @click="form.fecha_activacion = ''; enGestion = true" class="btn-action" style="background:#6b7280; padding:8px 12px; white-space:nowrap;">Todavía no arrancó</button>
          </div>
          <small style="color:var(--color-text-muted);">
            <template v-if="form.fecha_activacion">Los gastos de obra hechos antes de esta fecha igual suman a su costo.</template>
            <template v-else-if="!esEdicion && !enGestion">
              <b>¿Desde cuándo está en marcha?</b> Poné el día en que empezó la obra, no el de hoy: desde esa fecha se lleva
              su parte de los gastos administrativos. Si todavía no arrancó, tocá el botón.
            </template>
            <template v-else>
              <b>Obra en gestión.</b> Se le pueden cargar los gastos que se adelantaron, pero no absorbe gastos administrativos
              hasta que tenga fecha. El panel de inicio lo va a recordar.
            </template>
          </small>
        </div>
        <div class="form-group">
          <label>Fecha de baja / cierre <span style="color:var(--color-text-muted); font-weight:400;">(desde esta fecha deja de participar del prorrateo; vacío = sigue activa)</span></label>
          <div style="display:flex; gap:8px; align-items:center;">
            <input type="date" v-model="form.fecha_desactivacion" style="flex:1;" />
            <button type="button" @click="cerrarHoy" class="btn-action" style="background:#b45309; padding:8px 12px; white-space:nowrap;">Cerrar hoy</button>
            <button v-if="form.fecha_desactivacion" type="button" @click="form.fecha_desactivacion = ''" class="btn-action" style="background:#6b7280; padding:8px 12px; white-space:nowrap;">Reabrir</button>
          </div>
        </div>
        <div class="form-group">
          <label>Tipo de obra</label>
          <select v-model="form.tipo">
            <option value="">— Sin especificar —</option>
            <option value="muni">🏛 Municipalidad</option>
            <option value="provincia">🏗 Arquitectura Provincia</option>
          </select>
        </div>
        <!-- El anticipo ya no se da por cobrado desde acá: se carga cuando entra
             la plata, con el monto y la fecha reales, en los ingresos de la obra. -->
        <p v-if="form.tipo" style="font-size:.84rem; color:var(--color-text-muted); margin:-4px 0 12px; line-height:1.45;">
          El anticipo se carga <strong>cuando se cobra</strong>, en <em>Ingresos</em> de la obra, con el monto
          y la fecha reales. Hasta entonces no cuenta como plata que entró.
        </p>
        <div class="form-group">
          <label>Estado</label>
          <select v-model="form.activa">
            <option :value="true">✅ Activa</option>
            <option :value="false">❌ Inactiva</option>
          </select>
        </div>
        <div style="display:flex; gap:12px; margin-top:8px;">
          <button type="submit" class="btn-action btn-create-obra" :disabled="loading" style="flex:1;">
            <span v-if="loading"><i class="fas fa-spinner fa-spin"></i> Guardando...</span>
            <span v-else><i class="fas fa-hard-hat"></i> {{ esEdicion ? 'Guardar cambios' : 'Crear Obra' }}</span>
          </button>
          <button type="button" @click="$router.push({ name: 'DashboardHome' })" class="btn-action" style="background:#6b7280; padding:10px 20px;">
            Cancelar
          </button>
        </div>
      </form>

      <!-- Borrar es para la obra que se creó por error o no se ganó: el servidor
           la rechaza si tiene algo cargado y dice qué (utils/borrarObra.js). -->
      <div v-if="esEdicion && authStore.isAdmin" class="zona-borrar">
        <p>
          Solo se borra una obra <strong>sin nada cargado</strong> (creada por error o que no se ganó).
          Si tiene gastos, certificados o presupuesto, se cierra con la fecha de baja.
        </p>
        <button type="button" class="btn-action btn-borrar" :disabled="borrando" @click="borrar">
          <span v-if="borrando"><i class="fas fa-spinner fa-spin"></i> Revisando...</span>
          <span v-else>🗑 Borrar obra</span>
        </button>
        <p v-if="motivoNoSeBorra" class="no-se-borra">{{ motivoNoSeBorra }}</p>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { hoyArgentina } from "../utils/fechas.js";
import { useAuthStore } from "../stores/authStore.js";

export default {
  name: "CrearObraView",
  props: ["obraId"],
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() {
    return {
      loading: false,
      borrando: false,
      motivoNoSeBorra: "",
      // La fecha de activación no se propone: antes venía con la de hoy, y en
      // Falube Chacarera, Paul Groussac e Icaño quedaron activas desde el día
      // en que se cargaron (septiembre) aunque tenían gastos desde enero, y la
      // oficina de enero a agosto se repartió entre las otras dos (10/11/2026).
      // Hay que escribirla, o decir que la obra todavía no arrancó.
      form: { nombre: "", descripcion: "", monto_total: "", activa: true, fecha_activacion: "", fecha_desactivacion: "", tipo: "" },
      enGestion: false,
    };
  },
  computed: {
    esEdicion() { return !!this.obraId; },
    hoyMax() { return hoyArgentina(); },
  },
  methods: {
    cerrarHoy() { this.form.fecha_desactivacion = hoyArgentina(); },

    async cargarObra() {
      try {
        const { data: o } = await api.get(`/obras/${this.obraId}`);
        this.form = {
          nombre: o.nombre || "",
          descripcion: o.descripcion || "",
          monto_total: o.monto_total ?? "",
          activa: o.activa !== false,
          fecha_activacion: o.fecha_activacion || "",
          fecha_desactivacion: o.fecha_desactivacion || "",
          tipo: o.tipo || "",
        };
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al cargar la obra");
      }
    },

    async guardar() {
      if (!this.esEdicion && !this.form.fecha_activacion && !this.enGestion) {
        this.toast.error("Poné desde cuándo está en marcha la obra (el día en que empezó, no el de hoy), o tocá «Todavía no arrancó».");
        return;
      }
      this.loading = true;
      try {
        // Las fechas vacías van como null (una cadena vacía rompe DATEONLY).
        // Sin activación la obra queda "en gestión".
        const payload = {
          ...this.form,
          fecha_activacion: this.form.fecha_activacion || null,
          fecha_desactivacion: this.form.fecha_desactivacion || null,
        };
        if (this.esEdicion) {
          await api.put(`/obras/${this.obraId}`, payload);
          this.toast.success("Obra actualizada correctamente");
        } else {
          await api.post("/obras", payload);
          this.toast.success("Obra creada correctamente");
        }
        this.$router.push({ name: "DashboardHome" });
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al guardar la obra");
      } finally { this.loading = false; }
    },

    async borrar() {
      this.motivoNoSeBorra = "";
      if (!confirm(`¿Borrar la obra «${this.form.nombre}»? Es para una obra sin nada cargado. Si terminó o no va más, no la borres: cerrala con la fecha de baja.`)) return;
      this.borrando = true;
      try {
        const { data } = await api.delete(`/obras/${this.obraId}`);
        this.toast.success(data?.message || "Obra borrada");
        this.$router.push({ name: "DashboardHome" });
      } catch (err) {
        // El motivo queda a la vista: dice qué tiene la obra, y un aviso que se
        // va solo no alcanza para leerlo.
        if (err.response?.status === 409) this.motivoNoSeBorra = err.response.data?.message;
        else this.toast.error(err.response?.data?.message || "Error al borrar la obra");
      } finally { this.borrando = false; }
    },
  },
  mounted() {
    if (this.esEdicion) this.cargarObra();
  },
};
</script>

<style scoped>
.zona-borrar {
  margin-top: 22px;
  padding-top: 16px;
  border-top: 1px solid var(--color-accent-dim);
}
.zona-borrar p {
  font-size: .84rem;
  color: var(--color-text-muted);
  margin: 0 0 10px;
  line-height: 1.45;
}
.btn-borrar {
  background: #b91c1c;
  padding: 8px 16px;
}
.no-se-borra {
  margin-top: 12px !important;
  padding: 10px 12px;
  border-radius: 6px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #991b1b !important;
}
</style>
