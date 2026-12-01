<template>
  <div>
    <!-- Solapas dentro de la obra -->
    <div class="solapas-obra">
      <router-link :to="{ name: 'Gastos', params: { obraId } }" class="solapa">🧱 Gastos de obra</router-link>
      <router-link :to="{ name: 'GastosAdminObra', params: { obraId } }" class="solapa">🏢 Gastos administrativos</router-link>
      <router-link :to="{ name: 'CostoRealObra', params: { obraId } }" class="solapa activa">💰 Costo real</router-link>
      <router-link :to="{ name: 'IngresosObra', params: { obraId } }" class="solapa">💵 Ingresos</router-link>
      <router-link :to="{ name: 'ComparativaObra', params: { obraId } }" class="solapa">📊 Comparativa</router-link>
    </div>

    <div class="card">
      <div class="card-title">💰 Costo real y margen <span v-if="d"> — {{ d.obra.nombre }}</span></div>

      <div class="filtros">
        <label>Desde <input type="date" v-model="filtroDesde" @change="cargar" /></label>
        <label>Hasta <input type="date" v-model="filtroHasta" @change="cargar" /></label>
        <button class="btn-action" style="background:#6b7280; padding:6px 14px;" @click="limpiar">Limpiar</button>
      </div>

      <template v-if="d">
        <!-- Tarjetas resumen -->
        <div class="cards4">
          <div class="mini"><div class="l">Presupuesto (contrato)</div><div class="n">${{ fmt(d.obra.monto_contrato) }}</div></div>
          <div class="mini"><div class="l">Costo real</div><div class="n">${{ fmt(d.costo_real) }}</div></div>
          <div class="mini" :class="d.margen >= 0 ? 'ok' : 'bad'">
            <div class="l">Margen</div>
            <div class="n">${{ fmt(d.margen) }}</div>
            <div class="sub">{{ d.margen >= 0 ? 'Ganancia' : 'Pérdida' }}</div>
          </div>
          <div class="mini"><div class="l">Avance de costo</div><div class="n">{{ d.avance_costo_pct }}%</div></div>
        </div>

        <!-- Barra de avance -->
        <div class="barra">
          <div class="fill" :class="d.avance_costo_pct > 100 ? 'over' : ''" :style="{ width: Math.min(100, d.avance_costo_pct) + '%' }"></div>
        </div>
        <p v-if="d.avance_costo_pct > 100" class="alerta">⚠️ El costo real superó el presupuesto en ${{ fmt(-d.margen) }}.</p>

        <!-- Desglose -->
        <table class="desglose">
          <tbody>
            <tr><td>👷 Mano de obra</td><td class="num">${{ fmt(d.directo.mano_obra) }}</td></tr>
            <tr><td>🧱 Materiales (devengados)</td><td class="num">${{ fmt(d.directo.materiales) }}</td></tr>
            <tr><td>📋 Gastos generales de la obra</td><td class="num">${{ fmt(d.directo.gastos_generales) }}</td></tr>
            <tr><td>🚜 Equipos</td><td class="num">${{ fmt(d.directo.equipos) }}</td></tr>
            <tr v-if="d.directo.administrativos"><td>🏢 Gastos administrativos de la obra</td><td class="num">${{ fmt(d.directo.administrativos) }}</td></tr>
            <tr class="sub-t"><td>Subtotal directo</td><td class="num">${{ fmt(d.directo.total) }}</td></tr>
            <tr><td>🏢 Casa central (prorrateo)</td><td class="num">${{ fmt(d.admin_prorrateado) }}</td></tr>
            <tr><td>🚚 Depreciación de bienes de uso de la obra</td><td class="num">${{ fmt(d.depreciacion_bienes) }}</td></tr>
            <tr class="total-t"><td>COSTO REAL TOTAL</td><td class="num">${{ fmt(d.costo_real) }}</td></tr>
          </tbody>
        </table>
        <p class="nota">El costo real junta los gastos directos de la obra (materiales devengados al vencimiento de cada cheque) + los gastos generales propios de la obra + la parte que le toca de los gastos de oficina (incluida la depreciación de los bienes de la oficina) + la depreciación de los bienes de uso que trabajan en la obra. La compra de un bien no suma: suma su depreciación.</p>
      </template>
      <p v-else style="color:var(--color-text-muted); padding:14px;">Cargando…</p>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";

export default {
  name: "CostoRealObraView",
  props: ["obraId"],
  data() { return { d: null, filtroDesde: "", filtroHasta: "" }; },
  methods: {
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    async cargar() {
      try {
        const params = {};
        if (this.filtroDesde) params.fecha_desde = this.filtroDesde;
        if (this.filtroHasta) params.fecha_hasta = this.filtroHasta;
        const r = await api.get(`/obras/${this.obraId}/costo-real`, { params });
        this.d = r.data;
      } catch { this.d = null; }
    },
    limpiar() { this.filtroDesde = ""; this.filtroHasta = ""; this.cargar(); },
  },
  mounted() { this.cargar(); },
  watch: { obraId() { this.cargar(); } },
};
</script>

<style scoped>
.solapas-obra { display:flex; gap:6px; margin-bottom:14px; flex-wrap:wrap; }
.solapa { padding:8px 16px; border-radius:8px 8px 0 0; background:#eef2f7; color:#334155; text-decoration:none; font-weight:600; font-size:.9rem; }
.solapa.activa { background:#fff; color:var(--color-primary, #b45309); box-shadow:0 -2px 6px rgba(0,0,0,.06); }
.filtros { display:flex; gap:14px; align-items:end; flex-wrap:wrap; margin:12px 0; font-size:.85rem; }
.filtros input { display:block; padding:6px 8px; border:1px solid #cbd5e1; border-radius:6px; }
.cards4 { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:12px; margin:12px 0; }
.mini { background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:12px 14px; }
.mini .l { font-size:.78rem; color:#64748b; }
.mini .n { font-size:1.35rem; font-weight:800; color:#1e293b; margin-top:2px; }
.mini .sub { font-size:.72rem; font-weight:700; }
.mini.ok { background:#f0fdf4; border-color:#bbf7d0; } .mini.ok .n, .mini.ok .sub { color:#166534; }
.mini.bad { background:#fef2f2; border-color:#fecaca; } .mini.bad .n, .mini.bad .sub { color:#b91c1c; }
.barra { height:14px; background:#e2e8f0; border-radius:8px; overflow:hidden; margin:6px 0; }
.barra .fill { height:100%; background:#16a34a; transition:width .3s; }
.barra .fill.over { background:#dc2626; }
.alerta { color:#b91c1c; font-size:.85rem; font-weight:600; }
.desglose { width:100%; border-collapse:collapse; margin-top:14px; font-size:.9rem; }
.desglose td { padding:9px 12px; border-bottom:1px solid #eef2f7; }
.desglose td.num { text-align:right; white-space:nowrap; font-weight:600; }
.desglose .sub-t td { border-top:1px solid #cbd5e1; font-weight:700; background:#f8fafc; }
.desglose .total-t td { border-top:2px solid #b45309; font-weight:800; font-size:1.05rem; color:#b45309; }
.nota { font-size:.8rem; color:#64748b; margin-top:10px; }
</style>
