<template>
  <div>
    <div class="card">
      <div class="cabecera">
        <div class="card-title" style="margin:0;">📈 Intereses ganados</div>
        <label class="anio">Año
          <select v-model.number="anio" @change="cargar">
            <option v-for="a in anios" :key="a" :value="a">{{ a }}</option>
          </select>
        </label>
      </div>
      <p class="ayuda">
        Todo lo que la empresa gana por tener la plata colocada o prestada, junto: los plazos fijos y fondos, los
        intereses de lo que le prestamos a otras empresas y lo que se cargó a mano en Otros ingresos.
        <strong>Es resultado</strong>: en el informe anual, devengado mes a mes, y en la caja cuando se cobra.
      </p>
      <div v-if="datos" class="resumen">
        <div class="dato principal"><span>Ganado en {{ anio }}</span><strong>$ {{ fmt(t.ganado_en_el_anio) }}</strong></div>
        <div class="dato"><span>Inversiones (devengado)</span><strong>$ {{ fmt(t.inversiones_en_el_anio) }}</strong>
          <small>cobrado $ {{ fmt(t.inversiones_cobrado) }} · por cobrar $ {{ fmt(t.inversiones_por_cobrar) }}</small></div>
        <div class="dato"><span>Préstamos a otras empresas</span><strong>$ {{ fmt(t.prestamos_registrados + t.prestamos_a_registrar) }}</strong>
          <small>cobrado $ {{ fmt(t.prestamos_cobrado) }} · a cobrar $ {{ fmt(t.prestamos_a_cobrar) }}<template v-if="t.prestamos_a_registrar"> · sin registrar $ {{ fmt(t.prestamos_a_registrar) }}</template></small></div>
        <div class="dato"><span>Otros ingresos (intereses)</span><strong>$ {{ fmt(t.otros) }}</strong></div>
      </div>
    </div>

    <p v-if="cargando" class="vacio">Cargando…</p>
    <template v-else-if="datos">
      <!-- Inversiones -->
      <div class="card">
        <div class="cabecera">
          <div class="card-title" style="margin:0;">Plazos fijos, fondos y títulos</div>
          <router-link :to="{ name: 'Inversiones' }" class="link">Ir a Inversiones →</router-link>
        </div>
        <p v-if="!datos.inversiones.length" class="vacio">No hay inversiones en {{ anio }}.</p>
        <div v-else class="table-wrapper">
          <table class="tabla-gastos">
            <thead><tr><th>Inversión</th><th>Desde</th><th>Hasta</th><th class="num">Capital</th><th class="num">TNA</th><th>Estado</th><th class="num">Cobrado</th><th class="num">Por cobrar</th><th class="num">En {{ anio }}</th></tr></thead>
            <tbody>
              <tr v-for="i in datos.inversiones" :key="i.id">
                <td><strong>{{ i.nombre_tipo }}</strong> {{ i.descripcion }}<small v-if="i.entidad" class="sub"> · {{ i.entidad }}</small><small v-if="i.moneda === 'USD'" class="sub"> · en dólares</small></td>
                <td>{{ fecha(i.fecha_confeccion) }}</td>
                <td>{{ fecha(i.fecha_cancelacion || i.fecha_vencimiento) || '—' }}</td>
                <td class="num">{{ simbolo(i.moneda) }} {{ fmt(i.capital) }}</td>
                <td class="num">{{ i.tna ? fmt(i.tna) + '%' : '—' }}</td>
                <td><span :class="['badge', i.estado === 'cancelada' ? 'b-ok' : 'b-vig']">{{ i.estado === 'cancelada' ? 'Cobrada' : 'Vigente' }}</span></td>
                <td :class="['num', i.cobrado < 0 ? 'mal' : '']">{{ i.cobrado ? `${simbolo(i.moneda)} ${fmt(i.cobrado)}` : '—' }}</td>
                <td class="num">{{ i.por_cobrar ? `${simbolo(i.moneda)} ${fmt(i.por_cobrar)}` : '—' }}<small v-if="i.a_devengar" class="sub bloque">falta devengar {{ fmt(i.a_devengar) }}</small></td>
                <td :class="['num', i.en_el_anio < 0 ? 'mal' : '']"><strong>{{ simbolo(i.moneda) }} {{ fmt(i.en_el_anio) }}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Préstamos -->
      <div class="card">
        <div class="cabecera">
          <div class="card-title" style="margin:0;">Intereses de préstamos a otras empresas</div>
          <router-link :to="{ name: 'CuentasRelacionadas' }" class="link">Ir a Deudas y créditos →</router-link>
        </div>
        <p v-if="!datos.prestamos.registrados.length && !datos.prestamos.a_registrar.length" class="vacio">
          No hay intereses de préstamos en {{ anio }}. Se generan cuando un préstamo a otra empresa tiene interés mensual.
        </p>
        <div v-else class="table-wrapper">
          <table class="tabla-gastos">
            <thead><tr><th>Fecha</th><th>Empresa</th><th>Concepto</th><th class="num">Interés</th><th class="num">Cobrado</th><th class="num">A cobrar</th></tr></thead>
            <tbody>
              <tr v-for="p in datos.prestamos.registrados" :key="'r' + p.id">
                <td>{{ fecha(p.fecha) }}</td><td><strong>{{ p.cuenta }}</strong></td><td>{{ p.concepto }}</td>
                <td class="num">{{ simbolo(p.moneda) }} {{ fmt(p.importe) }}</td>
                <td class="num">{{ p.cobrado ? fmt(p.cobrado) : '—' }}</td>
                <td class="num">{{ p.saldo ? fmt(p.saldo) : '—' }}</td>
              </tr>
              <tr v-for="p in datos.prestamos.a_registrar" :key="`a${p.obligacion_id}-${p.mes}`" class="sin-registrar">
                <td>{{ fecha(p.fecha) }}</td><td><strong>{{ p.cuenta }}</strong></td>
                <td>Mes {{ p.mes }} de "{{ p.concepto }}" <span class="badge b-vig">sin registrar</span></td>
                <td class="num">{{ simbolo(p.moneda) }} {{ fmt(p.interes) }}</td><td class="num">—</td><td class="num">{{ fmt(p.interes) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Otros ingresos -->
      <div class="card">
        <div class="cabecera">
          <div class="card-title" style="margin:0;">Cargados en Otros ingresos</div>
          <router-link :to="{ name: 'OtrosIngresos' }" class="link">Ir a Otros ingresos →</router-link>
        </div>
        <p class="sub" style="margin:0 0 8px;">Los que tienen "interés" en el rubro, el concepto o la descripción.</p>
        <p v-if="!datos.otros.length" class="vacio">No hay en {{ anio }}.</p>
        <div v-else class="table-wrapper">
          <table class="tabla-gastos">
            <thead><tr><th>Fecha</th><th>Rubro</th><th>Descripción</th><th>De quién</th><th class="num">Importe</th></tr></thead>
            <tbody>
              <tr v-for="o in datos.otros" :key="o.id">
                <td>{{ fecha(o.fecha) }}</td><td>{{ o.rubro }}{{ o.concepto ? ` · ${o.concepto}` : '' }}</td>
                <td>{{ o.descripcion }}</td><td>{{ o.contraparte || '—' }}</td><td class="num">$ {{ fmt(o.importe) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>
  </div>
</template>

<script>
// Intereses ganados: inversiones, préstamos a otras empresas y otros ingresos,
// juntos (costos-backend/routes/interesesGanados.js).
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { hoyArgentina } from "../utils/fechas.js";

export default {
  name: "InteresesGanadosView",
  setup() { return { toast: useToast() }; },
  data() {
    const actual = Number(hoyArgentina().slice(0, 4));
    return { anio: actual, anios: [actual - 2, actual - 1, actual, actual + 1].filter((a) => a >= 2024), datos: null, cargando: false };
  },
  computed: {
    t() { return this.datos?.totales || {}; },
  },
  methods: {
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    simbolo(m) { return m === "USD" ? "US$" : "$"; },
    fecha(f) { if (!f) return ""; const [a, m, d] = String(f).slice(0, 10).split("-"); return `${d}/${m}/${a}`; },
    async cargar() {
      this.cargando = true;
      try { this.datos = (await api.get("/intereses-ganados", { params: { anio: this.anio } })).data; }
      catch (e) { this.toast.error(e.response?.data?.message || "No se pudieron traer los intereses."); }
      finally { this.cargando = false; }
    },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.cabecera { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
.ayuda { font-size: .87rem; color: var(--color-text-muted); margin: 8px 0 12px; line-height: 1.5; }
.anio { display: flex; align-items: center; gap: 6px; font-size: .85rem; color: var(--color-text-muted); }
.anio select { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; }
.resumen { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
.dato { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; }
.dato span { font-size: .78rem; font-weight: 700; color: var(--color-text-muted); text-transform: uppercase; letter-spacing: .02em; }
.dato strong { font-size: 1.1rem; color: #166534; font-variant-numeric: tabular-nums; }
.dato small { font-size: .78rem; color: var(--color-text-muted); }
.dato.principal { background: #f0fdf4; border-color: #86efac; }
.dato.principal strong { font-size: 1.35rem; }
.link { font-size: .85rem; color: var(--color-accent); text-decoration: none; }
.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.mal { color: #b91c1c; }
.sub { color: var(--color-text-muted); font-size: .78rem; }
.bloque { display: block; }
.vacio { color: var(--color-text-muted); padding: 12px 0; }
.badge { padding: 2px 8px; border-radius: 10px; font-size: .72rem; font-weight: 700; }
.b-ok { background: rgba(21,128,61,.14); color: #15803d; }
.b-vig { background: rgba(180,83,9,.14); color: #b45309; }
tr.sin-registrar td { color: var(--color-text-muted); }
</style>
