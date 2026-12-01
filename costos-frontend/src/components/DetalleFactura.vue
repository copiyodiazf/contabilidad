<template>
  <div class="modal-overlay" @click.self="$emit('cerrar')">
    <div class="modal-box detalle-factura">
      <div class="modal-header">
        <h3>🧾 Detalle de factura — {{ titulo }}</h3>
        <button @click="$emit('cerrar')" class="modal-close">✕</button>
      </div>

      <div class="cuerpo">
        <p v-if="cargando" class="nota">Cargando…</p>
        <p v-else-if="!comprobantes.length" class="nota">El gasto no tiene comprobantes adjuntos.</p>

        <div v-for="c in comprobantes" :key="c.id" class="comprobante">
          <div class="comp-cab">
            <span class="comp-nombre">{{ c.nombre }} <small>({{ labelTipo(c.tipo) }})</small></span>
            <a :href="comprobanteHref(c.url)" target="_blank" rel="noopener" class="btn-sm">Ver archivo</a>
          </div>

          <!-- Sin leer: se lee a pedido (se paga una vez, después queda guardado). -->
          <div v-if="!c.lectura" class="sin-leer">
            <span>Todavía no se leyó con IA.</span>
            <button v-if="puedeLeer" class="btn-action" @click="leer(c)" :disabled="leyendo === c.id">
              {{ leyendo === c.id ? '🤖 Leyendo…' : '🤖 Leer con IA' }}
            </button>
          </div>

          <template v-else>
            <div class="encabezado">
              <div>
                <div class="titulo-fac">{{ tituloLectura(c.lectura) }}</div>
                <div class="sub">
                  <template v-if="d(c).fecha">{{ fecha(d(c).fecha) }}</template>
                  <template v-if="d(c).condicion_venta"> · {{ d(c).condicion_venta }}</template>
                  <template v-if="d(c).cae"> · CAE {{ d(c).cae }}<template v-if="d(c).vencimiento_cae"> (vto {{ fecha(d(c).vencimiento_cae) }})</template></template>
                </div>
              </div>
              <span :class="['confianza', d(c).confianza]">Lectura: confianza {{ d(c).confianza || '—' }}</span>
            </div>
            <div class="partes">
              <div><small>Emisor</small><strong>{{ d(c).emisor?.razon_social || '—' }}</strong>
                <span class="sub">{{ [d(c).emisor?.cuit && `CUIT ${d(c).emisor.cuit}`, d(c).emisor?.condicion_iva].filter(Boolean).join(' · ') }}</span></div>
              <div><small>Receptor</small><strong>{{ d(c).receptor?.razon_social || '—' }}</strong>
                <span class="sub">{{ [d(c).receptor?.cuit && `CUIT ${d(c).receptor.cuit}`, d(c).receptor?.condicion_iva].filter(Boolean).join(' · ') }}</span></div>
            </div>

            <div class="tabla-scroll">
              <table class="tabla-gastos tabla-items">
                <thead>
                  <tr><th>Código</th><th>Descripción</th><th class="num">Cant.</th><th>Unidad</th><th class="num">P. unitario</th><th class="num">Bonif.</th><th class="num">Subtotal</th><th class="num">IVA</th></tr>
                </thead>
                <tbody>
                  <tr v-for="(it, i) in d(c).items || []" :key="i">
                    <td>{{ it.codigo || '' }}</td>
                    <td>{{ it.descripcion }}</td>
                    <td class="num">{{ it.cantidad != null ? cant(it.cantidad) : '' }}</td>
                    <td>{{ it.unidad || '' }}</td>
                    <td class="num">{{ it.precio_unitario != null ? '$' + fmt(it.precio_unitario) : '' }}</td>
                    <td class="num">{{ it.bonificacion_pct ? it.bonificacion_pct + '%' : '' }}</td>
                    <td class="num">{{ it.subtotal != null ? '$' + fmt(it.subtotal) : '' }}</td>
                    <td class="num">{{ it.alicuota_iva != null ? it.alicuota_iva + '%' : '' }}</td>
                  </tr>
                  <tr v-if="!(d(c).items || []).length"><td colspan="8" class="nota">Sin renglones.</td></tr>
                </tbody>
              </table>
            </div>

            <div class="totales">
              <div v-if="d(c).neto_gravado != null" class="t"><span>Neto gravado</span><span>${{ fmt(d(c).neto_gravado) }}</span></div>
              <div v-for="(x, i) in d(c).iva || []" :key="'iva' + i" class="t"><span>IVA {{ x.alicuota }}%<template v-if="x.base"> s/ ${{ fmt(x.base) }}</template></span><span>${{ fmt(x.importe) }}</span></div>
              <div v-if="d(c).iva_contenido" class="t"><span>IVA contenido (informativo)</span><span>${{ fmt(d(c).iva_contenido) }}</span></div>
              <div v-if="d(c).no_gravado" class="t"><span>No gravado</span><span>${{ fmt(d(c).no_gravado) }}</span></div>
              <div v-if="d(c).exento" class="t"><span>Exento</span><span>${{ fmt(d(c).exento) }}</span></div>
              <div v-for="(x, i) in d(c).otros_tributos || []" :key="'ot' + i" class="t"><span>{{ x.concepto }}</span><span>${{ fmt(x.importe) }}</span></div>
              <div v-for="(x, i) in d(c).percepciones || []" :key="'pe' + i" class="t"><span>{{ x.concepto }}</span><span>${{ fmt(x.importe) }}</span></div>
              <div class="t total"><span>Total</span><span>${{ fmt(d(c).total) }}</span></div>
            </div>

            <ul v-if="(d(c).advertencias || []).length" class="advertencias">
              <li v-for="(a, i) in d(c).advertencias" :key="i">⚠️ {{ a }}</li>
            </ul>
            <p v-if="d(c).observaciones" class="nota">Observaciones: {{ d(c).observaciones }}</p>

            <!-- La comparación con lo cargado: la IA lee, la contadora decide. -->
            <div class="comparacion">
              <div class="comp-titulo">Contra lo cargado en el sistema</div>
              <p v-if="c.comparacion?.sin_factura" class="nota">
                El gasto tiene varias facturas y ninguna con el número {{ c.lectura.resumen?.numero || '—' }}: no se sabe con cuál compararla.
              </p>
              <template v-else-if="c.comparacion">
                <p class="nota">Se compara con {{ c.comparacion.origen }}.</p>
                <table class="tabla-gastos tabla-comp">
                  <thead><tr><th>Dato</th><th>En la factura</th><th>Cargado</th><th></th></tr></thead>
                  <tbody>
                    <tr v-for="f in c.comparacion.filas" :key="f.campo" :class="f.estado">
                      <td>{{ f.campo }}</td>
                      <td>{{ valor(f.leido, f.campo) }}</td>
                      <td>{{ valor(f.cargado, f.campo) }}</td>
                      <td>{{ f.estado === 'ok' ? '✅' : f.estado === 'distinto' ? '⚠️ no coincide' : '—' }}</td>
                    </tr>
                  </tbody>
                </table>
                <p v-if="c.comparacion.distintos" class="aviso-dif">
                  {{ c.comparacion.distintos }} dato(s) no coinciden con la factura: revisá el gasto antes de cerrar el mes.
                </p>
                <p v-else class="ok-comp">Lo cargado coincide con la factura.</p>
              </template>
            </div>
            <p class="pie">Leída con {{ c.lectura.modelo }} · costo estimado US$ {{ Number(c.lectura.costo_usd || 0).toFixed(3) }}</p>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import { labelTipo, comprobanteHref } from "../utils/comprobantes.js";
import { tituloLectura } from "../utils/lecturaFactura.js";

// El detalle de las facturas de un gasto, leído por la IA, y la comparación
// con lo que se cargó. Ver costos-backend/routes/lecturas.js.
export default {
  name: "DetalleFactura",
  props: {
    // { gasto_id } o { gasto_admin_id }
    duenio: { type: Object, required: true },
    titulo: { type: String, default: "" },
  },
  emits: ["cerrar"],
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() { return { comprobantes: [], cargando: true, leyendo: null }; },
  computed: {
    puedeLeer() { return !!this.authStore.canModify; },
  },
  methods: {
    labelTipo, comprobanteHref, tituloLectura,
    d(c) { return c.lectura?.datos || {}; },
    async cargar() {
      this.cargando = true;
      try {
        const { data } = await api.get("/lecturas/gasto", { params: this.duenio });
        this.comprobantes = data.comprobantes || [];
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo cargar el detalle");
      } finally { this.cargando = false; }
    },
    async leer(c) {
      this.leyendo = c.id;
      try {
        await api.post(`/lecturas/comprobante/${c.id}`);
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo leer el comprobante");
      } finally { this.leyendo = null; }
    },
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    cant(v) { return Number(v).toLocaleString("es-AR", { maximumFractionDigits: 3 }); },
    fecha(f) {
      const [a, m, d] = String(f || "").slice(0, 10).split("-");
      return d ? `${d}/${m}/${a}` : f;
    },
    valor(v, campo) {
      if (v == null || v === "") return "—";
      const esPlata = ["Total", "Neto gravado", "IVA"].includes(campo) || String(campo).startsWith("No gravado");
      if (esPlata) return "$" + this.fmt(v);
      if (campo === "Fecha") return this.fecha(v);
      return v;
    },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.detalle-factura { max-width: 960px; width: 96vw; max-height: 92vh; overflow-y: auto; }
.cuerpo { padding: 14px 16px; }
.comprobante { border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; margin-bottom: 14px; }
.comp-cab { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px; }
.comp-nombre { font-weight: 600; font-size: .88rem; overflow-wrap: anywhere; }
.sin-leer { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: .88rem; color: var(--color-text-muted); }
.encabezado { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; }
.titulo-fac { font-size: 1.05rem; font-weight: 700; }
.sub { font-size: .8rem; color: var(--color-text-muted); display: block; }
.confianza { font-size: .74rem; padding: 3px 8px; border-radius: 10px; background: #f1f5f9; }
.confianza.alta { background: #dcfce7; color: #166534; }
.confianza.media { background: #fef3c7; color: #92400e; }
.confianza.baja { background: #fee2e2; color: #991b1b; }
.partes { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin: 10px 0; font-size: .86rem; }
.partes small { display: block; color: var(--color-text-muted); font-size: .72rem; text-transform: uppercase; }
.tabla-scroll { overflow-x: auto; }
.tabla-items td, .tabla-items th, .tabla-comp td, .tabla-comp th { font-size: .8rem; }
.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.totales { margin: 8px 0 0 auto; max-width: 360px; font-size: .86rem; }
.totales .t { display: flex; justify-content: space-between; gap: 12px; padding: 2px 0; font-variant-numeric: tabular-nums; }
.totales .total { border-top: 1px solid #cbd5e1; margin-top: 4px; padding-top: 4px; font-weight: 700; }
.advertencias { margin: 8px 0 0; padding-left: 18px; font-size: .8rem; color: #92400e; }
.comparacion { margin-top: 12px; background: #f8fafc; border-radius: 8px; padding: 10px; }
.comp-titulo { font-weight: 700; font-size: .88rem; margin-bottom: 4px; }
.tabla-comp tr.distinto td { background: #fff7ed; color: #9a3412; }
.aviso-dif { margin: 8px 0 0; font-size: .84rem; color: #9a3412; font-weight: 600; }
.ok-comp { margin: 8px 0 0; font-size: .84rem; color: #166534; font-weight: 600; }
.nota { font-size: .82rem; color: var(--color-text-muted); margin: 4px 0; }
.pie { margin: 8px 0 0; font-size: .72rem; color: var(--color-text-muted); text-align: right; }
</style>
