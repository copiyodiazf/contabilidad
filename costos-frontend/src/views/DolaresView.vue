<template>
  <div>
    <!-- Los dólares de la empresa (pedido de la contadora de Falube, 25/11/2026):
         compran dólares, los guardan hasta que suba el cambio y después los usan.
         Una compra es una inversión "Moneda extranjera" y cada venta o uso, un
         rescate (costos-backend/utils/dolares.js). -->
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0 0 6px;">💵 Dólares</div>
      <p class="ayuda">
        Los dólares que compró la empresa y cuántos le quedan. La compra sale de la caja en pesos y en el flujo
        va como <strong>inversión</strong>; cuando se venden o se usan, vuelven como rescate. Salen primero los de la
        compra más vieja. También se ven en <router-link :to="{ name: 'Inversiones' }">Inversiones</router-link>.
      </p>

      <div v-if="cargando" class="vacio">Cargando…</div>
      <template v-else-if="d">
        <div class="cifras">
          <div class="cifra principal">
            <span>Disponibles</span>
            <strong>US$ {{ fmt(d.disponibles) }}</strong>
          </div>
          <div class="cifra">
            <span>Costaron</span>
            <strong>$ {{ fmt(d.costo) }}</strong>
            <small v-if="d.cambio_promedio">a $ {{ fmt(d.cambio_promedio) }} por dólar, en promedio</small>
          </div>
          <div class="cifra">
            <span>Valen hoy</span>
            <strong>{{ valorHoy !== null ? `$ ${fmt(valorHoy)}` : '—' }}</strong>
            <small v-if="cambioValuacion">
              a $ {{ fmt(cambioValuacion) }}{{ cambioManual ? ' (el que escribiste)' : d.dolar_hoy ? ` (BNA ${d.dolar_hoy.compra ? 'comprador' : 'vendedor'} del ${formatFecha(d.dolar_hoy.fecha)})` : '' }}
            </small>
            <small v-else>No se pudo traer el dólar de hoy: escribí el cambio abajo.</small>
            <small v-if="diferencia !== null && d.disponibles > 0" :class="diferencia >= 0 ? 'gana' : 'pierde'">
              {{ diferencia >= 0 ? 'Ganancia' : 'Pérdida' }} si se venden hoy: $ {{ fmt(Math.abs(diferencia)) }}
            </small>
          </div>
        </div>
        <div class="acciones-fila">
          <label class="valuar">Valuar a otro cambio
            <input type="number" step="0.01" min="0" v-model="cambioManual" placeholder="$ por dólar" />
          </label>
          <span class="espacio"></span>
          <template v-if="authStore.canModify">
            <button class="btn-action" @click="abrirCompra">Comprar dólares</button>
            <button class="btn-action secundario" :disabled="!(d.disponibles > 0)" @click="abrirVenta">Vender o usar dólares</button>
          </template>
        </div>
      </template>
    </div>

    <div v-if="d && conDolares.length" class="card" style="margin-bottom:14px;">
      <h4>Dónde están</h4>
      <div class="table-wrapper">
        <table>
          <thead><tr><th>Compra</th><th>Dónde</th><th class="num">Comprados</th><th class="num">Cambio</th><th class="num">Quedan</th><th class="num">Costo de lo que queda</th></tr></thead>
          <tbody>
            <tr v-for="c in conDolares" :key="c.inversion_id">
              <td>{{ formatFecha(c.fecha) }}<span class="sub bloque">{{ c.descripcion }}</span></td>
              <td>{{ c.entidad || '—' }}</td>
              <td class="num">US$ {{ fmt(c.comprados) }}</td>
              <td class="num">$ {{ fmt(c.cambio) }}</td>
              <td class="num"><strong>US$ {{ fmt(c.quedan) }}</strong></td>
              <td class="num">$ {{ fmt(c.costo_quedan) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-if="d" class="card">
      <h4>Movimientos</h4>
      <div v-if="!d.movimientos.length" class="vacio">Todavía no hay compras de dólares cargadas.</div>
      <div v-else class="table-wrapper">
        <table>
          <thead><tr><th>Fecha</th><th>Qué</th><th class="num">Dólares</th><th class="num">Cambio</th><th class="num">Pesos</th><th class="num">Saldo</th><th></th></tr></thead>
          <tbody>
            <tr v-for="(m, i) in d.movimientos" :key="i">
              <td>{{ formatFecha(m.fecha) }}</td>
              <td>
                <span :class="['badge', m.tipo === 'compra' ? 'b-compra' : 'b-venta']">{{ m.tipo === 'compra' ? 'Compra' : 'Venta o uso' }}</span>
                <span v-if="m.tipo === 'compra' && m.entidad" class="sub"> · {{ m.entidad }}</span>
                <span v-if="m.observaciones" class="sub bloque">{{ m.observaciones }}</span>
                <span v-if="m.estimado" class="sub bloque">Cargada en Inversiones sin la cantidad de dólares: estimada con el cambio de la compra.</span>
              </td>
              <td :class="['num', m.tipo === 'compra' ? 'gana' : 'pierde']">{{ m.tipo === 'compra' ? '+' : '−' }} US$ {{ fmt(m.usd) }}</td>
              <td class="num">{{ m.cambio ? `$ ${fmt(m.cambio)}` : '—' }}</td>
              <td class="num">$ {{ fmt(m.pesos) }}</td>
              <td class="num">US$ {{ fmt(m.saldo_usd) }}</td>
              <td class="acciones">
                <button v-if="m.tipo === 'venta' && m.referencia && authStore.canModify" class="btn-sm btn-delete" title="Borrar esta venta: los dólares vuelven" @click="borrarVenta(m)">🗑</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="sub" style="margin-top:8px;">Una compra se corrige o se borra desde Inversiones.</p>
    </div>

    <!-- Comprar -->
    <div v-if="modal === 'compra'" class="modal-backdrop" @click.self="modal = null">
      <div class="modal-box">
        <div class="modal-header"><h3>Comprar dólares</h3><button class="modal-close" @click="modal = null">✕</button></div>
        <div class="modal-body">
          <div class="fila">
            <div class="form-group"><label>Fecha *</label><input type="date" v-model="form.fecha" :max="hoy" @change="proponerCambio('venta')" /></div>
            <div class="form-group"><label>Dólares *</label><input type="number" step="0.01" min="0" v-model="form.cantidad" placeholder="US$" /></div>
          </div>
          <div class="fila">
            <div class="form-group"><label>Cambio (pesos por dólar) *</label><input type="number" step="0.01" min="0" v-model="form.tipo_cambio" /></div>
            <div class="form-group"><label>Dónde quedan</label><input v-model="form.entidad" placeholder="Ej: caja fuerte, cuenta en dólares del BSE" /></div>
          </div>
          <small class="nota">{{ notaCambio }}</small>
          <div class="form-group"><label>Observaciones</label><textarea rows="2" v-model="form.observaciones"></textarea></div>
          <div v-if="pesosDelForm" class="total">Salen $ {{ fmt(pesosDelForm) }}</div>
          <button class="btn-action" style="width:100%;" :disabled="guardando || !formValido" @click="guardarCompra">Registrar la compra</button>
        </div>
      </div>
    </div>

    <!-- Vender o usar -->
    <div v-if="modal === 'venta'" class="modal-backdrop" @click.self="modal = null">
      <div class="modal-box">
        <div class="modal-header"><h3>Vender o usar dólares</h3><button class="modal-close" @click="modal = null">✕</button></div>
        <div class="modal-body">
          <div class="fila">
            <div class="form-group"><label>Fecha *</label><input type="date" v-model="form.fecha" :max="hoy" @change="proponerCambio('compra')" /></div>
            <div class="form-group">
              <label>Dólares * <small>(hay US$ {{ fmt(d.disponibles) }})</small></label>
              <input type="number" step="0.01" min="0" :max="d.disponibles" v-model="form.cantidad" placeholder="US$" />
            </div>
          </div>
          <div class="form-group"><label>Cambio (pesos por dólar) *</label><input type="number" step="0.01" min="0" v-model="form.tipo_cambio" /></div>
          <small class="nota">{{ notaCambio }}</small>
          <div class="form-group"><label>Para qué</label><textarea rows="2" v-model="form.observaciones" placeholder="Ej: venta en el BSE, pago a un proveedor"></textarea></div>
          <div v-if="pesosDelForm" class="total">Valen $ {{ fmt(pesosDelForm) }}</div>
          <small class="nota">
            Si los usás para pagar una factura en dólares, cargá acá la salida de los dólares y después el pago como
            siempre, en dólares: así la caja en pesos no los cuenta dos veces.
          </small>
          <button class="btn-action" style="width:100%;" :disabled="guardando || !formValido || Number(form.cantidad) > d.disponibles + 0.000001" @click="guardarVenta">Registrar</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { hoyArgentina, formatFecha } from "../utils/fechas.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

export default {
  name: "DolaresView",
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return { d: null, cargando: true, cambioManual: "", modal: null, form: {}, guardando: false, notaCambio: "" };
  },
  computed: {
    hoy() { return hoyArgentina(); },
    conDolares() { return (this.d?.compras || []).filter((c) => c.quedan > 0.000001); },
    cambioValuacion() {
      if (Number(this.cambioManual) > 0) return Number(this.cambioManual);
      const h = this.d?.dolar_hoy;
      return h ? (h.compra || h.venta) : null;
    },
    valorHoy() { return this.cambioValuacion && this.d ? r2(this.d.disponibles * this.cambioValuacion) : null; },
    diferencia() { return this.valorHoy !== null ? r2(this.valorHoy - this.d.costo) : null; },
    pesosDelForm() { return Number(this.form.cantidad) > 0 && Number(this.form.tipo_cambio) > 0 ? r2(Number(this.form.cantidad) * Number(this.form.tipo_cambio)) : 0; },
    formValido() { return !!this.form.fecha && Number(this.form.cantidad) > 0 && Number(this.form.tipo_cambio) > 0; },
  },
  methods: {
    formatFecha,
    fmt(n) { return Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    error(err, def) { this.toast.error(err.response?.data?.message || def); },
    async cargar() {
      this.cargando = true;
      try { this.d = (await api.get("/inversiones/dolares")).data; }
      catch (err) { this.error(err, "No se pudieron traer los dólares"); }
      finally { this.cargando = false; }
    },
    // El BNA del día: el vendedor para comprar, el comprador para vender.
    async proponerCambio(lado) {
      this.notaCambio = "";
      if (!this.form.fecha) return;
      try {
        const c = (await api.get("/moneda/cotizacion", { params: { fecha: this.form.fecha } })).data;
        const valor = c[lado] || c.venta;
        if (valor) {
          this.form.tipo_cambio = Number(valor).toFixed(2);
          this.notaCambio = `Propuesto: dólar BNA ${lado === "compra" && c.compra ? "comprador" : "vendedor"} del ${formatFecha(c.fecha)}. Si fue otro, cambialo.`;
        }
      } catch { this.notaCambio = "No se pudo traer el dólar del día: escribí el cambio."; }
    },
    abrirCompra() {
      this.form = { fecha: this.hoy, cantidad: "", tipo_cambio: "", entidad: "", observaciones: "" };
      this.modal = "compra";
      this.proponerCambio("venta");
    },
    abrirVenta() {
      this.form = { fecha: this.hoy, cantidad: "", tipo_cambio: "", observaciones: "" };
      this.modal = "venta";
      this.proponerCambio("compra");
    },
    async guardarCompra() {
      const f = this.form;
      this.guardando = true;
      try {
        await api.post("/inversiones/financieras", {
          tipo: "moneda_extranjera", descripcion: `Compra de US$ ${this.fmt(f.cantidad)}`,
          entidad: f.entidad || null, fecha_confeccion: f.fecha,
          cantidad: Number(f.cantidad), precio_compra: Number(f.tipo_cambio), observaciones: f.observaciones || null,
        });
        this.toast.success("Compra registrada");
        this.modal = null;
        await this.cargar();
      } catch (err) { this.error(err, "No se pudo registrar la compra"); }
      finally { this.guardando = false; }
    },
    async guardarVenta() {
      const f = this.form;
      this.guardando = true;
      try {
        await api.post("/inversiones/dolares/ventas", {
          fecha: f.fecha, cantidad: Number(f.cantidad), tipo_cambio: Number(f.tipo_cambio), observaciones: f.observaciones || null,
        });
        this.toast.success("Registrado");
        this.modal = null;
        await this.cargar();
      } catch (err) { this.error(err, "No se pudo registrar"); }
      finally { this.guardando = false; }
    },
    async borrarVenta(m) {
      if (!confirm(`¿Borrar la salida de US$ ${this.fmt(m.usd)} del ${formatFecha(m.fecha)}? Los dólares vuelven a estar disponibles.`)) return;
      try {
        await api.delete(`/inversiones/dolares/ventas/${encodeURIComponent(m.referencia)}`);
        this.toast.success("Borrada");
        await this.cargar();
      } catch (err) { this.error(err, "No se pudo borrar"); }
    },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.ayuda { font-size: .86rem; color: var(--color-text-muted); margin: 0 0 12px; line-height: 1.45; }
.cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-bottom: 12px; }
.cifra { border-radius: 10px; padding: 10px 14px; background: rgba(0,0,0,.03); display: flex; flex-direction: column; gap: 2px; }
.cifra span { font-size: .8rem; color: var(--color-text-muted); }
.cifra strong { font-size: 1.25rem; font-variant-numeric: tabular-nums; }
.cifra small { font-size: .76rem; color: var(--color-text-muted); }
.cifra.principal { background: #ecfdf3; }
.cifra.principal strong { font-size: 1.5rem; color: #166534; }
.gana { color: #166534 !important; }
.pierde { color: #b91c1c !important; }
.acciones-fila { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; }
.acciones-fila .espacio { flex: 1; }
.valuar { display: flex; flex-direction: column; font-size: .8rem; color: var(--color-text-muted); gap: 4px; }
.valuar input { max-width: 160px; }
.btn-action.secundario { background: #fff; color: var(--color-accent, #2c2c7a); border: 1px solid currentColor; }
.btn-action:disabled { opacity: .5; cursor: not-allowed; }
h4 { margin: 0 0 8px; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 7px 8px; border-bottom: 1px solid rgba(0,0,0,.06); text-align: left; font-size: .86rem; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.sub { font-size: .76rem; color: var(--color-text-muted); }
.bloque { display: block; }
.vacio { color: var(--color-text-muted); padding: 8px 0; }
.badge { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: .74rem; font-weight: 600; }
.b-compra { background: #dcfce7; color: #166534; }
.b-venta { background: #fee2e2; color: #991b1b; }
td.acciones { white-space: nowrap; width: 1%; }
.fila { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.nota { display: block; margin: -4px 0 12px; font-size: 0.78rem; color: var(--color-text-muted); line-height: 1.4; }
.total { font-weight: 700; margin: 6px 0 12px; }
.table-wrapper { overflow-x: auto; }
@media (max-width: 600px) { .fila { grid-template-columns: 1fr; } }
</style>
