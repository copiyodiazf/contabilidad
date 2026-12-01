<template>
  <div>
    <div class="card">
      <div class="card-title">🗑 Papelera de gastos</div>
      <p style="color:var(--color-text-muted); font-size:0.9rem; margin-bottom:16px;">
        Gastos enviados a la papelera. Podés restaurarlos o eliminarlos en forma definitiva.
      </p>

      <p v-if="loading" style="color:var(--color-text-muted);">Cargando...</p>
      <p v-else-if="gastos.length === 0" style="color:var(--color-text-muted); text-align:center; padding:24px;">
        La papelera está vacía. 🎉
      </p>

      <div v-else style="overflow-x:auto;">
        <table class="tabla-papelera">
          <thead>
            <tr>
              <th>Obra</th>
              <th>Fecha</th>
              <th>Descripción</th>
              <th style="text-align:right;">Monto</th>
              <th>Borrado por</th>
              <th>Cuándo</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="g in gastos" :key="g.id">
              <td>{{ g.obra?.nombre || '—' }}</td>
              <td>{{ g.fecha }}</td>
              <td>{{ g.descripcion }}</td>
              <td style="text-align:right;"><strong>${{ formatMonto(g.monto_total) }}</strong></td>
              <td>{{ g.eliminadoPor?.nombre || '—' }}</td>
              <td>{{ formatFecha(g.deletedAt) }}</td>
              <td style="white-space:nowrap; text-align:right;">
                <button @click="restaurar(g)" class="btn-mini btn-restaurar" :disabled="g._busy">
                  <i class="fas fa-undo"></i> Restaurar
                </button>
                <button @click="eliminarDef(g)" class="btn-mini btn-def" :disabled="g._busy">
                  <i class="fas fa-trash"></i> Definitivo
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";

export default {
  name: "PapeleraView",
  setup() { return { toast: useToast() }; },
  data() {
    return { loading: false, gastos: [] };
  },
  methods: {
    formatMonto(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    formatFecha(v) { return v ? new Date(v).toLocaleString("es-AR") : "—"; },

    async cargar() {
      this.loading = true;
      try {
        const { data } = await api.get("/gastos/papelera");
        this.gastos = (data || []).map((g) => ({ ...g, _busy: false }));
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al cargar la papelera");
        this.gastos = [];
      } finally {
        this.loading = false;
      }
    },

    async restaurar(g) {
      g._busy = true;
      try {
        await api.put(`/gastos/${g.id}/restaurar`);
        this.toast.success("Gasto restaurado");
        this.gastos = this.gastos.filter((x) => x.id !== g.id);
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al restaurar");
        g._busy = false;
      }
    },

    async eliminarDef(g) {
      if (!window.confirm("¿Eliminar este gasto en forma DEFINITIVA? Esta acción no se puede deshacer y también borra el comprobante.")) return;
      g._busy = true;
      try {
        await api.delete(`/gastos/${g.id}?permanent=true`);
        this.toast.success("Gasto eliminado definitivamente");
        this.gastos = this.gastos.filter((x) => x.id !== g.id);
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al eliminar");
        g._busy = false;
      }
    },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.tabla-papelera {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.9rem;
}
.tabla-papelera th, .tabla-papelera td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--color-accent-dim, #e5e7eb);
  text-align: left;
}
.tabla-papelera th {
  color: var(--color-accent, var(--color-accent));
  font-size: 0.78rem;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.btn-mini {
  padding: 6px 10px;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.8rem;
  font-weight: 600;
  margin-left: 6px;
  color: #fff;
}
.btn-mini:disabled { opacity: 0.5; cursor: default; }
.btn-restaurar { background: #16a34a; }
.btn-def { background: #dc2626; }
</style>
