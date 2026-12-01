<template>
  <!-- Seguros: pagar y después repartir entre las obras (pedido de la
       contadora de Falube, 01/12/2026). El seguro del personal se le paga todo
       junto a la aseguradora; se registra el pago como salió del banco y
       después se dice cuánto es de cada obra. Ver routes/seguros.js. -->
  <div>
    <div class="card seg-cab">
      <div>
        <div class="card-title" style="margin:0;">☂️ Seguros</div>
        <p class="ayuda">
          El seguro del personal se paga todo junto a la aseguradora. Registrá el pago <strong>completo</strong>, tal
          como salió del banco, y después repartilo entre las obras: cada obra se lleva su parte y lo que no va a
          ninguna (oficina, galpón, supervisores) queda en la oficina. Mientras no se reparte, cuenta como gasto de oficina.
        </p>
      </div>
      <div v-if="authStore.canModify" class="seg-alta">
        <select v-if="rubros.length > 1" v-model="rubroAlta" title="Rubro del pago">
          <option v-for="r in rubros" :key="r.id" :value="r.id">{{ r.nombre }}</option>
        </select>
        <button class="btn-action" :disabled="!rubros.length" @click="registrar">
          <i class="fas fa-plus"></i> Registrar un pago de seguro
        </button>
      </div>
    </div>
    <p v-if="!cargando && !rubros.length" class="card seg-aviso">
      No hay ningún rubro de seguros en el catálogo. Creá uno en Gastos → Rubros y conceptos (por ejemplo "SEGURO OBREROS").
    </p>

    <!-- Lo que falta repartir -->
    <div v-if="pendientes.length" class="card seg-pend">
      <div class="card-title" style="margin-top:0;">Para repartir entre las obras</div>
      <div v-for="p in pendientes" :key="p.id" class="seg-fila-pend">
        <div class="seg-quien">
          <span class="seg-fecha">{{ formatFecha(p.fecha) }}</span>
          <strong>{{ p.proveedor || 'Aseguradora' }}</strong>
          <small>{{ p.rubro || '' }}{{ p.periodo ? ' · ' + p.periodo : '' }}</small>
          <small class="seg-desc">{{ p.descripcion }}</small>
        </div>
        <b class="seg-num">${{ fmt(p.monto) }}</b>
        <button v-if="authStore.canModify" class="btn-action seg-btn" @click="abrirReparto(p)">Repartir</button>
      </div>
    </div>

    <!-- Lo que lleva cada obra en el período -->
    <div class="card">
      <div class="seg-filtros">
        <div class="form-group"><label>Desde</label><input type="date" v-model="desde" @change="cargar" /></div>
        <div class="form-group"><label>Hasta</label><input type="date" v-model="hasta" @change="cargar" /></div>
      </div>
      <div v-if="cargando" class="vacio">Cargando...</div>
      <template v-else>
        <div v-if="resumen.length" class="seg-resumen">
          <div v-for="x in resumen" :key="x.clave" :class="['seg-tarjeta', { ofi: x.clave === 'oficina' }]">
            <span class="n">${{ fmt(x.importe) }}</span>
            <span class="l">{{ x.nombre }}</span>
          </div>
        </div>
        <div v-if="!pagos.length" class="vacio">No hay pagos de seguros en estas fechas.</div>
        <div v-else class="table-wrapper">
          <table>
            <thead>
              <tr><th>Fecha</th><th>Aseguradora</th><th>Rubro</th><th class="num">Pagado</th><th>Reparto</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="p in pagos" :key="p.id">
                <td>{{ formatFecha(p.fecha) }}</td>
                <td><strong>{{ p.proveedor || '—' }}</strong><small class="seg-desc">{{ p.descripcion }}</small></td>
                <td>{{ p.rubro || '—' }}<small v-if="p.periodo" class="seg-desc">{{ p.periodo }}</small></td>
                <td class="num">${{ fmt(p.monto) }}</td>
                <td>
                  <span v-if="p.reparto_pendiente" class="chip pend">Falta repartir</span>
                  <template v-else>
                    <span v-for="x in p.partes" :key="x.obra_id" class="chip">🏗 {{ x.obra }} <b>${{ fmt(x.importe) }}</b></span>
                    <span v-if="p.en_oficina > 0.005" class="chip ofi">🏢 Oficina <b>${{ fmt(p.en_oficina) }}</b></span>
                  </template>
                  <small v-if="p.se_pasa" class="seg-alerta">El reparto suma más que el pago: corregilo.</small>
                  <small v-if="p.por_factura" class="seg-desc">Repartido por factura: se cambia desde el gasto.</small>
                </td>
                <td class="acc">
                  <template v-if="authStore.canModify">
                    <button v-if="!p.por_factura" class="btn-sm" :title="p.reparto_pendiente ? 'Repartir' : 'Corregir el reparto'" @click="abrirReparto(p)">
                      {{ p.reparto_pendiente ? 'Repartir' : '✏️ Reparto' }}
                    </button>
                    <router-link :to="{ name: 'GastosAdmin', query: { editar: p.id, volver: $route.fullPath } }" class="btn-sm" title="Ver o corregir el pago"><i class="fas fa-receipt"></i></router-link>
                  </template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>

    <!-- Repartir -->
    <div v-if="repartiendo" class="modal-overlay" @click.self="repartiendo = null">
      <div class="modal-box seg-modal">
        <div class="modal-header">
          <h3>Repartir el pago del {{ formatFecha(repartiendo.fecha) }}</h3>
          <button class="modal-close" @click="repartiendo = null">✕</button>
        </div>
        <div class="modal-body">
          <p class="seg-nota" style="margin-top:0;">
            {{ repartiendo.proveedor || 'Aseguradora' }}: <b>${{ fmt(repartiendo.monto) }}</b>. Lo que no va a ninguna obra queda en la oficina.
          </p>
          <div class="seg-modo">
            <label><input type="radio" value="importe" v-model="modo" /> Por importe</label>
            <label><input type="radio" value="personas" v-model="modo" /> Por cantidad de personas</label>
          </div>
          <p v-if="modo === 'personas'" class="seg-nota">
            Poné cuántas personas hay en cada obra y en la oficina: el pago se divide en partes iguales por persona
            <template v-if="porPersona"> (<b>${{ fmt(porPersona) }}</b> cada una)</template>.
          </p>

          <div class="seg-lista">
            <div v-for="o in obrasVisibles" :key="o.id" class="seg-renglon">
              <span>🏗 {{ o.nombre }}<small v-if="!o.activa"> (terminada)</small></span>
              <input v-if="modo === 'personas'" type="number" min="0" step="1" v-model="personas[o.id]" placeholder="0" class="seg-pers" />
              <input v-if="modo === 'importe'" type="number" min="0" step="0.01" v-model="importes[o.id]" placeholder="0,00" />
              <b v-else class="seg-calc">${{ fmt(importeDe(o.id)) }}</b>
            </div>
            <div class="seg-renglon ofi">
              <span>🏢 Oficina <small>(galpón, oficina, supervisores)</small></span>
              <input v-if="modo === 'personas'" type="number" min="0" step="1" v-model="personasOficina" placeholder="0" class="seg-pers" />
              <b :class="['seg-calc', { mal: oficina < -0.005 }]">${{ fmt(oficina) }}</b>
            </div>
          </div>
          <button v-if="hayOtrasObras" class="seg-ver-mas" @click="verTodas = !verTodas">
            {{ verTodas ? 'Ver solo las obras activas' : 'Ver también las obras terminadas' }}
          </button>

          <div :class="['seg-total', { mal: oficina < -0.005 }]">
            <span>A obras <b>${{ fmt(aObras) }}</b> · en la oficina <b>${{ fmt(Math.max(0, oficina)) }}</b></span>
            <span v-if="oficina < -0.005">Se pasa por ${{ fmt(-oficina) }}: no puede ser más que el pago.</span>
          </div>
          <button class="btn-action" style="width:100%;" :disabled="guardando || oficina < -0.005" @click="guardarReparto">
            {{ guardando ? 'Guardando...' : 'Guardar el reparto' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import { formatFecha, hoyArgentina } from "../utils/fechas.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

export default {
  name: "SegurosView",
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() {
    const hoy = hoyArgentina();
    return {
      rubros: [], pagos: [], obras: [], cargando: false, guardando: false,
      desde: `${hoy.slice(0, 4)}-01-01`, hasta: hoy, rubroAlta: "",
      repartiendo: null, modo: "importe", importes: {}, personas: {}, personasOficina: "", verTodas: false,
    };
  },
  computed: {
    pendientes() { return this.pagos.filter((p) => p.reparto_pendiente); },
    // Lo que lleva cada obra (y la oficina) en el período.
    resumen() {
      const m = new Map();
      const sumar = (clave, nombre, importe) => {
        const x = m.get(clave) || { clave, nombre, importe: 0 };
        x.importe = r2(x.importe + importe);
        m.set(clave, x);
      };
      for (const p of this.pagos) {
        if (p.reparto_pendiente) { sumar("pendiente", "Falta repartir", p.monto); continue; }
        for (const x of p.partes) sumar(`o${x.obra_id}`, x.obra, x.importe);
        if (p.en_oficina > 0.005) sumar("oficina", "Oficina", p.en_oficina);
      }
      return [...m.values()].sort((a, b) => (a.clave === "pendiente") - (b.clave === "pendiente") || b.importe - a.importe);
    },
    // Las obras activas siempre; las terminadas si se piden o si ya tienen parte.
    obrasVisibles() {
      const conParte = new Set((this.repartiendo?.partes || []).map((x) => Number(x.obra_id)));
      return this.obras.filter((o) => o.activa || this.verTodas || conParte.has(o.id));
    },
    hayOtrasObras() { return this.obras.some((o) => !o.activa); },
    totalPersonas() {
      return this.obras.reduce((s, o) => s + (Number(this.personas[o.id]) || 0), 0) + (Number(this.personasOficina) || 0);
    },
    porPersona() { return this.totalPersonas > 0 && this.repartiendo ? this.repartiendo.monto / this.totalPersonas : 0; },
    aObras() { return r2(this.obras.reduce((s, o) => s + this.importeDe(o.id), 0)); },
    oficina() { return this.repartiendo ? r2(this.repartiendo.monto - this.aObras) : 0; },
  },
  methods: {
    formatFecha,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    async cargar() {
      this.cargando = true;
      try {
        const { data } = await api.get("/seguros", { params: { desde: this.desde, hasta: this.hasta } });
        this.rubros = data.rubros || [];
        this.pagos = data.pagos || [];
        this.obras = data.obras || [];
        // El rubro que más se usa, para el alta.
        if (!this.rubroAlta && this.rubros.length) this.rubroAlta = [...this.rubros].sort((a, b) => b.usos - a.usos)[0].id;
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudieron traer los seguros");
      } finally { this.cargando = false; }
    },
    // El pago se carga con el formulario de la oficina (cheques, transferencia,
    // comprobantes) y vuelve acá, marcado para repartir.
    registrar() {
      // La aseguradora del último pago: casi siempre es la misma.
      const ultima = this.pagos.find((p) => p.proveedor)?.proveedor;
      this.$router.push({
        name: "GastosAdmin",
        query: {
          nuevo: 1, rubro_id: this.rubroAlta, forma_pago: "transferencia", reparto_pendiente: 1,
          descripcion: "Seguro del personal", ...(ultima ? { proveedor: ultima } : {}), volver: this.$route.fullPath,
        },
      });
    },
    importeDe(obraId) {
      if (this.modo === "personas") return r2((Number(this.personas[obraId]) || 0) * this.porPersona);
      return r2(this.importes[obraId]);
    },
    abrirReparto(p) {
      this.repartiendo = p;
      this.modo = "importe";
      this.importes = Object.fromEntries((p.partes || []).map((x) => [x.obra_id, x.importe]));
      this.personas = {};
      this.personasOficina = "";
      this.verTodas = false;
    },
    async guardarReparto() {
      const p = this.repartiendo;
      const partes = this.obras.map((o) => ({ obra_id: o.id, importe: this.importeDe(o.id) })).filter((x) => x.importe > 0);
      if (!partes.length && !confirm("No va nada a ninguna obra: el pago queda entero en la oficina. ¿Seguro?")) return;
      this.guardando = true;
      try {
        if (p.reparto_pendiente) await api.post(`/seguros/${p.id}/repartir`, { partes });
        else await api.put(`/seguros/${p.id}/reparto`, { partes });
        this.toast.success("Reparto guardado: cada obra ya tiene su parte");
        this.repartiendo = null;
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo guardar el reparto");
      } finally { this.guardando = false; }
    },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.seg-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.ayuda { color: var(--color-text-muted); font-size: 0.9rem; margin: 6px 0 0; max-width: 760px; line-height: 1.5; }
.seg-alta { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.seg-alta select { padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; max-width: 260px; }
.seg-aviso { color: #92400e; background: rgba(180, 83, 9, 0.08); margin-bottom: 14px; }
.seg-pend { margin-bottom: 14px; border-left: 4px solid #f59e0b; }
.seg-fila-pend { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; padding: 10px 0; border-top: 1px solid var(--color-surface-2); }
.seg-quien { flex: 1 1 260px; min-width: 0; display: flex; flex-wrap: wrap; gap: 2px 10px; align-items: baseline; }
.seg-fecha { color: var(--color-text-muted); font-size: 0.85rem; font-variant-numeric: tabular-nums; }
.seg-quien small { color: var(--color-text-muted); font-size: 0.8rem; }
.seg-desc { display: block; color: var(--color-text-muted); font-size: 0.78rem; font-weight: 400; }
.seg-num { font-variant-numeric: tabular-nums; min-width: 120px; text-align: right; }
.seg-btn { padding: 6px 14px; font-size: 0.85rem; }
.seg-filtros { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; margin-bottom: 12px; }
.seg-filtros .form-group { margin: 0; min-width: 150px; }
.seg-resumen { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-bottom: 14px; }
.seg-tarjeta { background: var(--color-accent-dim); border-radius: 10px; padding: 10px 12px; }
.seg-tarjeta.ofi { background: rgba(107, 114, 128, 0.1); }
.seg-tarjeta .n { display: block; font-size: 1.1rem; font-weight: 800; color: var(--color-accent); font-variant-numeric: tabular-nums; }
.seg-tarjeta .l { font-size: 0.78rem; color: var(--color-text-muted); }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; padding: 10px 0; }
.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.chip { display: inline-flex; gap: 4px; align-items: center; padding: 2px 8px; margin: 2px 4px 2px 0; border-radius: 12px; background: rgba(21, 128, 61, 0.1); color: #166534; font-size: 0.78rem; }
.chip b { font-variant-numeric: tabular-nums; }
.chip.ofi { background: rgba(107, 114, 128, 0.12); color: #374151; }
.chip.pend { background: rgba(180, 83, 9, 0.12); color: #92400e; font-weight: 700; }
.seg-alerta { display: block; color: #b91c1c; font-size: 0.78rem; font-weight: 600; }
.acc { white-space: nowrap; }
.acc .btn-sm { border: none; background: #eef2f7; border-radius: 6px; padding: 4px 9px; cursor: pointer; margin-right: 4px; text-decoration: none; font-size: 0.8rem; color: #334155; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb), 0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-height: 88vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb), 0.2); }
.seg-modal { max-width: 560px; }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
.modal-body { padding: 18px 20px; }
.seg-nota { color: var(--color-text-muted); font-size: 0.84rem; margin: 6px 0 10px; }
.seg-modo { display: flex; gap: 16px; flex-wrap: wrap; font-size: 0.88rem; }
.seg-modo label { display: inline-flex; gap: 6px; align-items: center; cursor: pointer; }
.seg-modo input { width: auto; }
.seg-lista { margin-top: 10px; border: 1.5px solid var(--color-surface-2); border-radius: 10px; }
.seg-renglon { display: flex; gap: 10px; align-items: center; padding: 7px 12px; border-top: 1px solid var(--color-surface-2); }
.seg-renglon:first-child { border-top: none; }
.seg-renglon span { flex: 1; min-width: 0; font-size: 0.88rem; }
.seg-renglon small { color: var(--color-text-muted); font-size: 0.76rem; }
.seg-renglon input { width: 140px; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; text-align: right; }
.seg-renglon .seg-pers { width: 70px; }
.seg-renglon.ofi { background: rgba(107, 114, 128, 0.06); }
.seg-calc { min-width: 120px; text-align: right; font-variant-numeric: tabular-nums; }
.seg-calc.mal { color: #b91c1c; }
.seg-ver-mas { background: none; border: none; color: var(--color-accent); cursor: pointer; font-size: 0.82rem; padding: 6px 0; }
.seg-total { display: flex; flex-direction: column; gap: 2px; margin: 12px 0; padding: 8px 12px; border-radius: 8px; background: var(--color-accent-dim); font-size: 0.88rem; }
.seg-total.mal { background: rgba(220, 38, 38, 0.1); color: #b91c1c; }
@media (max-width: 560px) {
  .seg-renglon { flex-wrap: wrap; }
  .seg-renglon span { flex-basis: 100%; }
}
</style>
