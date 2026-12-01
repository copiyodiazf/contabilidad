<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title">📊 Prorrateo de Gastos Administrativos</div>
      <p style="color:var(--color-text-muted); font-size:0.88rem; margin:0 0 16px;">
        Los gastos administrativos se distribuyen entre las obras activas según el porcentaje que representa el monto de cada obra sobre el total.
      </p>

      <!-- Filtros -->
      <div style="display:flex; gap:12px; flex-wrap:wrap; align-items:flex-end;">
        <div class="form-group" style="margin:0; flex:1; min-width:150px;">
          <label>Período (AAAA-MM)</label>
          <input type="month" v-model="filtroPeriodo" />
        </div>
        <div class="form-group" style="margin:0; flex:1; min-width:130px;">
          <label>Desde</label>
          <input type="date" v-model="filtroDesde" />
        </div>
        <div class="form-group" style="margin:0; flex:1; min-width:130px;">
          <label>Hasta</label>
          <input type="date" v-model="filtroHasta" />
        </div>
        <button @click="calcular" class="btn-action btn-info" style="height:42px;" :disabled="loading">
          <span v-if="loading"><i class="fas fa-spinner fa-spin"></i></span>
          <span v-else><i class="fas fa-calculator"></i> Calcular</span>
        </button>
      </div>
    </div>

    <!-- Resultado -->
    <div v-if="resultado" class="card" style="margin-bottom:14px;">
      <div class="stats-grid">
        <div class="stat-box">
          <div class="stat-label">Total gastos admin del período</div>
          <div class="stat-value">${{ formatMonto(resultado.totalAdmin) }}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">Repartido entre las obras</div>
          <div class="stat-value">${{ formatMonto(resultado.totalProrrateado) }}</div>
        </div>
        <div class="stat-box" :class="{ 'stat-alerta': resultado.no_prorrateado > 0 }">
          <div class="stat-label">Sin repartir</div>
          <div class="stat-value">${{ formatMonto(resultado.no_prorrateado) }}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">Suma montos de obras que participan</div>
          <div class="stat-value">${{ formatMonto(resultado.totalObras) }}</div>
        </div>
      </div>

      <!-- Avisos: plata que no cayó en ninguna obra u obras que quedaron afuera -->
      <div v-for="(a, i) in resultado.advertencias" :key="i" class="aviso">
        ⚠️ {{ a }}
      </div>

      <div v-if="resultado.gastos_sin_repartir?.length" class="aviso-detalle">
        <b>Gastos que no absorbió ninguna obra:</b>
        <ul>
          <li v-for="g in resultado.gastos_sin_repartir" :key="g.id">
            {{ formatFecha(g.fecha) }} — {{ g.descripcion }} — <b>${{ formatMonto(g.monto) }}</b>
          </li>
        </ul>
      </div>

      <div v-if="resultado.prorrateo.length === 0" style="color:var(--color-text-muted);">
        No hay obras que participen del prorrateo en este período.
      </div>
      <div v-else>
        <div class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Obra</th>
                <th title="Monto total presupuestado de la obra">Monto obra</th>
                <th title="Qué parte del total repartido de gastos administrativos absorbe esta obra">% de lo repartido</th>
                <th title="Suma de la parte que le tocó a esta obra en cada gasto administrativo del período">Absorbe de gastos admin ⓘ</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in resultado.prorrateo" :key="p.obra_id">
                <td><strong>{{ p.obra_nombre }}</strong></td>
                <td>${{ formatMonto(p.monto_obra) }}</td>
                <td>
                  <div style="display:flex; align-items:center; gap:8px;">
                    <div class="barra-bg">
                      <div class="barra-fill" :style="{ width: p.porcentaje + '%' }"></div>
                    </div>
                    <span :title="`${p.porcentaje}% de $${formatMonto(resultado.totalProrrateado)} repartidos`">{{ p.porcentaje }}%</span>
                  </div>
                </td>
                <td :title="`${p.porcentaje}% de $${formatMonto(resultado.totalProrrateado)} = $${formatMonto(p.monto_absorbido)}`">
                  <strong style="color:var(--color-accent);">${{ formatMonto(p.monto_absorbido) }}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="pie">
          El reparto de cada gasto queda congelado con las obras que participaban en su fecha,
          así que cambiar el monto de una obra o darla de baja no altera los períodos ya cerrados.
        </p>
      </div>
    </div>

    <div v-if="!resultado" class="card" style="text-align:center; color:var(--color-text-muted); padding:40px;">
      Seleccioná un período y hacé click en <strong>Calcular</strong> para ver el prorrateo.
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { formatFecha } from "../utils/fechas.js";

export default {
  name: "ProrrateoView",
  setup() { return { toast: useToast() }; },
  data() {
    return { filtroPeriodo: "", filtroDesde: "", filtroHasta: "", resultado: null, loading: false };
  },
  methods: {
    formatFecha,
    formatMonto(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    async calcular() {
      this.loading = true;
      try {
        const params = {};
        if (this.filtroPeriodo) params.periodo = this.filtroPeriodo;
        if (this.filtroDesde) params.fecha_desde = this.filtroDesde;
        if (this.filtroHasta) params.fecha_hasta = this.filtroHasta;
        const r = await api.get("/gastos-admin/prorrateo", { params });
        this.resultado = r.data;
      } catch { this.toast.error("Error al calcular prorrateo"); }
      finally { this.loading = false; }
    },
  },
};
</script>

<style scoped>
.stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 14px; margin-bottom: 20px; }
.stat-box { background: var(--color-surface-2); border-radius: var(--radius-md); padding: 16px; }
.stat-box.stat-alerta { background: #fef2f2; border: 1px solid #fecaca; }
.stat-box.stat-alerta .stat-value { color: #b91c1c; }
.aviso { background: #fffbeb; border: 1px solid #fde68a; color: #854d0e; border-radius: 8px; padding: 10px 14px; font-size: 0.87rem; margin-bottom: 10px; }
.aviso-detalle { background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 8px; padding: 10px 14px; font-size: 0.85rem; margin-bottom: 14px; }
.aviso-detalle ul { margin: 6px 0 0; padding-left: 18px; }
.pie { font-size: 0.8rem; color: var(--color-text-muted); margin-top: 12px; }
.stat-label { font-size: 0.8rem; color: var(--color-text-muted); text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 6px; }
.stat-value { font-size: 1.5rem; font-weight: 900; color: var(--color-accent); }
.barra-bg { flex: 1; height: 8px; background: var(--color-surface-2); border-radius: 4px; overflow: hidden; }
.barra-fill { height: 100%; background: var(--color-accent); border-radius: 4px; transition: width 0.4s ease; }
</style>