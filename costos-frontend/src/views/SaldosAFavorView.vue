<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0 0 6px;">💚 Saldos a favor con proveedores</div>
      <p class="ayuda">
        Cuando los cheques (o lo pagado) de una factura pasan lo que ella dice, la diferencia queda
        <strong>a favor de la empresa con ese proveedor</strong>. Se usa para pagar otra factura suya desde
        <strong>Registrar pago</strong> (medio "Saldo a favor con el proveedor"), o se registra acá cuando el
        proveedor <strong>devuelve la plata</strong>: entra a la caja como recupero.
      </p>
      <div class="total">
        A favor de la empresa: <strong>${{ fmt(totalDisponible) }}</strong>
        <label class="todos"><input type="checkbox" v-model="verTodos" @change="cargar" /> Ver también los que ya quedaron en cero</label>
      </div>
    </div>

    <div v-if="cargando" class="card">Cargando…</div>
    <div v-else-if="!proveedores.length" class="card vacio">No hay saldos a favor con proveedores.</div>

    <div v-for="p in proveedores" :key="p.clave" class="card prov">
      <div class="prov-cabecera">
        <div>
          <div class="prov-nombre">{{ p.proveedor || "(sin nombre)" }}</div>
          <small v-if="p.cuit">CUIT {{ formatoCuit(p.cuit) }}</small>
        </div>
        <div class="prov-cifras">
          <span>Quedó a favor <b>${{ fmt(p.generado) }}</b></span>
          <span>Usado <b>${{ fmt(p.aplicado) }}</b></span>
          <span>Devuelto <b>${{ fmt(p.devuelto) }}</b></span>
          <span class="disp">Disponible <b>${{ fmt(p.disponible) }}</b></span>
        </div>
      </div>

      <button type="button" class="link" @click="abierto[p.clave] = !abierto[p.clave]">
        {{ abierto[p.clave] ? "Ocultar detalle" : "Ver detalle" }}
      </button>
      <table v-if="abierto[p.clave]" class="tabla-gastos detalle">
        <thead><tr><th>Fecha</th><th>Qué</th><th style="text-align:right;">Importe</th><th></th></tr></thead>
        <tbody>
          <tr v-for="o in p.origenes" :key="'o' + o.tipo + o.id">
            <td>{{ fechaCorta(o.fecha) }}</td>
            <td>Factura pagada de más{{ o.nro_comprobante ? ` N° ${o.nro_comprobante}` : "" }} — {{ o.descripcion }}
              <small>({{ o.tipo === "gasto" ? "gasto de obra" : "gasto de oficina" }})</small></td>
            <td class="num pos">+${{ fmt(o.importe) }}</td>
            <td></td>
          </tr>
          <tr v-for="u in p.usos" :key="'u' + u.id">
            <td>{{ fechaCorta(u.fecha) }}</td>
            <td>
              <template v-if="u.tipo === 'aplicado'">Usado para pagar otra factura (pago N° {{ u.pago_id }})</template>
              <template v-else>Lo devolvió ({{ u.medio }})</template>
              <small v-if="u.observaciones"> — {{ u.observaciones }}</small>
            </td>
            <td class="num neg">−${{ fmt(u.importe) }}</td>
            <td>
              <button v-if="u.tipo === 'devuelto' && authStore.isAdmin" class="btn-sm btn-delete" @click="borrar(u)">Borrar</button>
            </td>
          </tr>
        </tbody>
      </table>

      <div v-if="authStore.canModify && p.disponible > 0.009" class="devolver">
        <template v-if="devolucion?.clave === p.clave">
          <div class="grilla">
            <div class="form-group"><label>Fecha *</label><input type="date" v-model="devolucion.fecha" :max="hoy" /></div>
            <div class="form-group">
              <label>Importe *</label>
              <input type="number" v-model="devolucion.importe" step="0.01" min="0" :max="p.disponible" />
            </div>
            <div class="form-group">
              <label>Cómo lo devolvió *</label>
              <select v-model="devolucion.medio">
                <option value="transferencia">Transferencia</option>
                <option value="efectivo">Efectivo</option>
                <option value="echeq">Echeq</option>
                <option value="cheque">Cheque físico</option>
              </select>
            </div>
            <div class="form-group ancho"><label>Observaciones</label><input v-model="devolucion.observaciones" maxlength="300" /></div>
          </div>
          <div class="acciones">
            <button class="btn-action" :disabled="guardando" @click="guardarDevolucion(p)">Registrar devolución</button>
            <button class="btn-sm" @click="devolucion = null">Cancelar</button>
          </div>
        </template>
        <button v-else class="btn-sm" @click="abrirDevolucion(p)">
          <i class="fas fa-rotate-left"></i> Lo devolvió
        </button>
      </div>
    </div>
  </div>
</template>

<script>
// Saldos a favor con proveedores (utils/saldoAFavor.js del backend): lo que se
// le pagó de más a un proveedor, en qué se usó y cuándo lo devolvió.
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import { hoyArgentina } from "../utils/fechas.js";

export default {
  name: "SaldosAFavorView",
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() {
    return {
      proveedores: [], totalDisponible: 0, cargando: false, guardando: false,
      verTodos: false, abierto: {}, devolucion: null, hoy: hoyArgentina(),
    };
  },
  mounted() { this.cargar(); },
  methods: {
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    fechaCorta(f) { if (!f) return ""; const [a, m, d] = String(f).slice(0, 10).split("-"); return `${d}/${m}/${a}`; },
    formatoCuit(c) { const d = String(c || "").replace(/\D/g, ""); return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : c; },
    async cargar() {
      this.cargando = true;
      try {
        const { data } = await api.get("/saldos-a-favor", { params: { todos: this.verTodos ? "true" : undefined } });
        this.proveedores = data.proveedores || [];
        this.totalDisponible = data.total_disponible || 0;
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudieron traer los saldos a favor.");
      } finally { this.cargando = false; }
    },
    abrirDevolucion(p) {
      this.devolucion = { clave: p.clave, fecha: this.hoy, importe: p.disponible, medio: "transferencia", observaciones: "" };
    },
    async guardarDevolucion(p) {
      const d = this.devolucion;
      if (!(Number(d.importe) > 0)) return this.toast.warning("Poné el importe que devolvió.");
      if (Number(d.importe) > p.disponible + 0.01) return this.toast.warning(`No puede devolver más de lo que tiene a favor ($${this.fmt(p.disponible)}).`);
      this.guardando = true;
      try {
        await api.post("/saldos-a-favor/devoluciones", {
          proveedor: p.proveedor, cuit: p.cuit, fecha: d.fecha, importe: Number(d.importe),
          medio: d.medio, observaciones: d.observaciones || undefined,
        });
        this.toast.success("Devolución registrada: entra a la caja como recupero.");
        this.devolucion = null;
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo registrar la devolución.");
      } finally { this.guardando = false; }
    },
    async borrar(u) {
      if (!confirm(`¿Borrar la devolución de $${this.fmt(u.importe)} del ${this.fechaCorta(u.fecha)}?`)) return;
      try {
        await api.delete(`/saldos-a-favor/usos/${u.id}`);
        this.toast.success("Devolución borrada");
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo borrar.");
      }
    },
  },
};
</script>

<style scoped>
.ayuda { font-size: 0.87rem; color: var(--color-text-muted); margin: 0 0 10px; }
.total { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 0.95rem; }
.todos { font-size: 0.8rem; display: flex; gap: 6px; align-items: center; cursor: pointer; }
.vacio { color: var(--color-text-muted); }
.prov { margin-bottom: 12px; }
.prov-cabecera { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; align-items: flex-start; }
.prov-nombre { font-weight: 800; font-size: 1rem; }
.prov-cifras { display: flex; gap: 14px; flex-wrap: wrap; font-size: 0.85rem; }
.prov-cifras .disp { color: #047857; }
.link { background: none; border: none; padding: 0; margin-top: 8px; cursor: pointer; color: var(--color-accent); font-weight: 700; font-size: 0.8rem; }
.detalle { margin-top: 8px; font-size: 0.85rem; }
.num { text-align: right; white-space: nowrap; }
.pos { color: #047857; }
.neg { color: #b91c1c; }
.devolver { margin-top: 10px; }
.grilla { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; }
.ancho { grid-column: 1 / -1; }
.acciones { display: flex; gap: 8px; margin-top: 6px; }
</style>
