<template>
  <div>
    <!-- Solapas dentro de la obra -->
    <div class="solapas-obra">
      <router-link :to="{ name: 'Gastos', params: { obraId } }" class="solapa">🧱 Gastos de obra</router-link>
      <router-link :to="{ name: 'GastosAdminObra', params: { obraId } }" class="solapa activa">🏢 Gastos administrativos</router-link>
      <router-link :to="{ name: 'CostoRealObra', params: { obraId } }" class="solapa">💰 Costo real</router-link>
      <router-link :to="{ name: 'IngresosObra', params: { obraId } }" class="solapa">💵 Ingresos</router-link>
      <router-link :to="{ name: 'ComparativaObra', params: { obraId } }" class="solapa">📊 Comparativa</router-link>
    </div>

    <div class="card">
      <div class="card-title">🏢 Gastos administrativos prorrateados <span v-if="obra"> — {{ obra.nombre }}</span></div>
      <p style="color:var(--color-text-muted); font-size:.9rem; margin-top:-4px;">
        Los gastos de oficina se cargan una sola vez y acá se ven con el <b>monto que le toca a esta obra</b>,
        según su participación en la fecha de cada gasto.
      </p>

      <!-- Filtros -->
      <div class="filtros">
        <label>Desde <input type="date" v-model="filtroDesde" @change="cargar" /></label>
        <label>Hasta <input type="date" v-model="filtroHasta" @change="cargar" /></label>
        <button class="btn-action" style="background:#6b7280; padding:6px 14px;" @click="limpiar">Limpiar</button>
      </div>

      <!-- Total -->
      <div class="total-box">
        Total que absorbe esta obra:
        <b>${{ formatMonto(total) }}</b>
      </div>

      <!-- Tabla -->
      <div class="tabla-wrap">
        <table>
          <thead>
            <tr>
              <th>Sale el</th><th>Descripción</th><th>Categoría</th>
              <th class="num">Importe</th><th class="num">% obra</th><th class="num">Prorrateado</th>
            </tr>
          </thead>
          <tbody>
            <!-- Un gasto pagado en varias veces aparece una vez por cada
                 parte, en el mes en que sale esa plata. -->
            <tr v-for="(g, i) in gastos" :key="`${g.id}-${g.fecha}-${i}`">
              <td>{{ formatFecha(g.fecha) }}</td>
              <td>
                {{ g.descripcion }}
                <small v-if="g.fecha_gasto && g.fecha_gasto !== g.fecha" style="color:var(--color-text-muted);">
                  · gasto del {{ formatFecha(g.fecha_gasto) }}
                </small>
              </td>
              <td><span class="cat">{{ g.categoria }}</span></td>
              <td class="num">${{ formatMonto(g.monto_admin) }}</td>
              <td class="num">{{ g.porcentaje }}%</td>
              <td class="num"><b>${{ formatMonto(g.monto_prorrateado) }}</b></td>
            </tr>
            <tr v-if="gastos.length === 0">
              <td colspan="6" style="text-align:center; color:var(--color-text-muted); padding:18px;">
                Sin gastos administrativos que le impacten a esta obra en el período.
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

export default {
  name: "GastosAdminObraView",
  props: ["obraId"],
  data() {
    return { obra: null, gastos: [], total: 0, filtroDesde: "", filtroHasta: "" };
  },
  methods: {
    formatMonto(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    formatFecha(f) {
      if (!f) return "—";
      const d = new Date(f + "T00:00:00");
      return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
    },
    async cargarObra() {
      try { const r = await api.get(`/obras/${this.obraId}`); this.obra = r.data; } catch {}
    },
    async cargar() {
      try {
        const params = {};
        if (this.filtroDesde) params.fecha_desde = this.filtroDesde;
        if (this.filtroHasta) params.fecha_hasta = this.filtroHasta;
        const r = await api.get(`/gastos-admin/prorrateo/obra/${this.obraId}`, { params });
        this.gastos = r.data.gastos || [];
        this.total = r.data.total_prorrateado || 0;
      } catch { this.gastos = []; this.total = 0; }
    },
    limpiar() { this.filtroDesde = ""; this.filtroHasta = ""; this.cargar(); },
  },
  mounted() { this.cargarObra(); this.cargar(); },
  watch: { obraId() { this.cargarObra(); this.cargar(); } },
};
</script>

<style scoped>
.solapas-obra { display:flex; gap:6px; margin-bottom:14px; }
.solapa { padding:8px 16px; border-radius:8px 8px 0 0; background:#eef2f7; color:#334155; text-decoration:none; font-weight:600; font-size:.9rem; }
.solapa.activa { background:#fff; color:var(--color-primary, #b45309); box-shadow:0 -2px 6px rgba(0,0,0,.06); }
.filtros { display:flex; gap:14px; align-items:end; flex-wrap:wrap; margin:12px 0; font-size:.85rem; }
.filtros input { display:block; padding:6px 8px; border:1px solid #cbd5e1; border-radius:6px; }
.total-box { background:#f0fdf4; border:1px solid #bbf7d0; border-radius:8px; padding:10px 14px; margin:10px 0; font-size:.95rem; }
.total-box b { color:#166534; font-size:1.1rem; }
.tabla-wrap { overflow-x:auto; }
table { width:100%; border-collapse:collapse; font-size:.85rem; }
th, td { border-bottom:1px solid #e2e8f0; padding:8px 10px; text-align:left; }
th { background:#f8fafc; color:#475569; font-size:.78rem; }
td.num, th.num { text-align:right; white-space:nowrap; }
.cat { background:#eef2f7; border-radius:10px; padding:2px 8px; font-size:.75rem; }
</style>
