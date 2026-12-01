<template>
  <div>
    <div class="card">
      <div class="card-title">Documentos descontados</div>
      <p class="ayuda">
        Un cheque a fecha futura que el banco paga hoy, quedándose con una parte por adelantar la plata.
        Se carga lo que dice el cheque y lo que acreditó el banco: la diferencia queda sola como
        <strong>gasto financiero</strong>, ya pagado. Según de dónde vino el cheque, el sistema marca el
        certificado como cobrado o deja la deuda con la empresa que prestó.
      </p>
    </div>

    <!-- ── La carga ─────────────────────────────────────────────────────── -->
    <div class="card" v-if="authStore.canModify">
      <div class="card-title">Cargar un descuento</div>
      <div class="grilla">
        <div class="form-group">
          <label>Fecha en que acreditó el banco *</label>
          <input type="date" v-model="form.fecha" :max="hoy" />
        </div>
        <div class="form-group">
          <label>Cuenta donde entró</label>
          <select v-model="form.cuenta_bancaria_id">
            <option value="">—</option>
            <option v-for="c in cuentasBancarias" :key="c.id" :value="c.id">{{ c.nombre }}</option>
          </select>
        </div>
        <div class="form-group">
          <label>N° de cheque *</label>
          <input type="text" v-model="form.numero" />
        </div>
        <div class="form-group">
          <label>Banco del cheque</label>
          <input type="text" v-model="form.banco" placeholder="Galicia" />
        </div>
        <div class="form-group">
          <label>Librador</label>
          <input type="text" v-model="form.librador" placeholder="Quién firmó el cheque" />
        </div>
        <div class="form-group">
          <label>Vence *</label>
          <input type="date" v-model="form.fecha_vencimiento" />
        </div>
        <div class="form-group">
          <label>Importe del cheque *</label>
          <input type="number" v-model.number="form.importe" step="0.01" min="0" />
        </div>
        <div class="form-group">
          <label>Lo que acreditó el banco *</label>
          <input type="number" v-model.number="form.importe_acreditado" step="0.01" min="0" />
        </div>
      </div>

      <p v-if="intereses !== null" class="calculo" :class="{ mal: intereses < 0 }">
        <template v-if="intereses < 0">El banco no puede acreditar más que el cheque.</template>
        <template v-else-if="intereses === 0">El banco acreditó el total: no hay intereses.</template>
        <template v-else>
          Intereses que se queda el banco: <strong>{{ pesos(intereses) }}</strong>
          ({{ tasa }}% del cheque) → quedan como gasto financiero, ya pagado.
        </template>
      </p>

      <div class="form-group" style="margin-top:10px">
        <label>¿De dónde vino el cheque? *</label>
        <div class="origenes">
          <label><input type="radio" value="certificado" v-model="form.origen" /> Cobro de un certificado de obra</label>
          <label><input type="radio" value="prestamo" v-model="form.origen" /> Préstamo de una empresa</label>
          <label><input type="radio" value="otro" v-model="form.origen" /> Otro</label>
        </div>
      </div>

      <div class="form-group" v-if="form.origen === 'certificado'">
        <label>Certificado que cobra *</label>
        <select v-model="form.certificado_id">
          <option value="">Elegí…</option>
          <option v-for="c in certificados" :key="c.id" :value="c.id">
            {{ c.obra }} — N° {{ c.numero }} — {{ pesos(c.monto) }}
          </option>
        </select>
        <small v-if="!certificados.length" class="sub">No hay certificados presentados sin cobrar.</small>
        <small v-else-if="certElegido && Math.abs(certElegido.monto - Number(form.importe || 0)) > 0.01" class="aviso-chico">
          El certificado es de {{ pesos(certElegido.monto) }} y el cheque de {{ pesos(form.importe) }}: revisá que sea el correcto.
        </small>
      </div>
      <div class="form-group" v-if="form.origen === 'prestamo'">
        <label>Empresa que prestó *</label>
        <select v-model="form.cuenta_relacionada_id">
          <option value="">Elegí…</option>
          <option v-for="c in cuentas" :key="c.id" :value="c.id">{{ c.nombre }}</option>
        </select>
        <small class="sub">Queda la deuda por el cheque entero: los intereses los paga MDF.</small>
      </div>
      <div class="form-group" v-if="form.origen === 'otro'">
        <label>De qué es *</label>
        <input type="text" v-model="form.concepto" />
      </div>

      <div class="form-group">
        <label>Observaciones</label>
        <input type="text" v-model="form.observaciones" />
      </div>
      <button class="btn-action" :disabled="guardando" @click="guardar">{{ guardando ? "Guardando…" : "Cargar el descuento" }}</button>
    </div>

    <!-- ── La lista ─────────────────────────────────────────────────────── -->
    <div class="card">
      <div class="card-title">Descuentos cargados</div>
      <p v-if="!documentos.length" class="sub">Todavía no hay documentos descontados.</p>
      <div v-else class="tabla-wrap">
        <table class="tabla-gastos">
          <thead>
            <tr>
              <th>Acreditado el</th><th>Cheque</th><th>Vence</th><th>De dónde vino</th>
              <th class="num">Importe</th><th class="num">Acreditó</th><th class="num">Intereses</th><th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in documentos" :key="d.id">
              <td>{{ fecha(d.fecha) }}<span class="sub bloque">{{ d.cuenta_bancaria || "" }}</span></td>
              <td>N° {{ d.numero }}<span class="sub bloque">{{ [d.banco, d.librador].filter(Boolean).join(" · ") }}</span></td>
              <td>
                {{ fecha(d.fecha_vencimiento) }}
                <span v-if="!d.vencido" class="badge-pendiente" title="Si el cheque rebota antes de vencer, el banco lo devuelve">a vencer</span>
              </td>
              <td>
                <template v-if="d.origen === 'certificado'">Certificado N° {{ d.certificado?.numero }}<span class="sub bloque">{{ d.certificado?.obra }}</span></template>
                <template v-else-if="d.origen === 'prestamo'">Préstamo<span class="sub bloque">{{ d.empresa }}</span></template>
                <template v-else>{{ d.concepto }}</template>
              </td>
              <td class="num">{{ pesos(d.importe) }}</td>
              <td class="num">{{ pesos(d.importe_acreditado) }}</td>
              <td class="num">{{ pesos(d.intereses) }}</td>
              <td><button v-if="authStore.canModify" class="btn-sm-delete" title="Borrar y deshacer todo lo que generó" @click="borrar(d)">✕</button></td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td colspan="4">Total</td>
              <td class="num">{{ pesos(totales.importe) }}</td>
              <td class="num">{{ pesos(totales.acreditado) }}</td>
              <td class="num">{{ pesos(totales.intereses) }}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import { cargarCuentasBancarias } from "../utils/cuentasBancarias.js";
import { hoyArgentina } from "../utils/fechas.js";

const formVacio = () => ({
  fecha: hoyArgentina(), cuenta_bancaria_id: "", numero: "", banco: "", librador: "",
  fecha_vencimiento: "", importe: null, importe_acreditado: null,
  origen: "certificado", certificado_id: "", cuenta_relacionada_id: "", concepto: "", observaciones: "",
});

export default {
  name: "DocumentosDescontadosView",
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      hoy: hoyArgentina(),
      form: formVacio(),
      guardando: false,
      documentos: [],
      totales: { importe: 0, acreditado: 0, intereses: 0 },
      cuentasBancarias: [],
      certificados: [],
      cuentas: [],
    };
  },
  computed: {
    intereses() {
      const a = Number(this.form.importe), b = Number(this.form.importe_acreditado);
      if (!(a > 0) || !(b > 0)) return null;
      return Math.round((a - b) * 100) / 100;
    },
    tasa() {
      return this.intereses > 0 ? ((this.intereses / Number(this.form.importe)) * 100).toLocaleString("es-AR", { maximumFractionDigits: 2 }) : "0";
    },
    certElegido() { return this.certificados.find((c) => c.id === Number(this.form.certificado_id)) || null; },
  },
  methods: {
    pesos(v) { return "$" + Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    fecha(f) { return f ? String(f).slice(0, 10).split("-").reverse().join("/") : ""; },
    async cargar() {
      try {
        const [d, c] = await Promise.all([
          api.get("/documentos-descontados"),
          api.get("/documentos-descontados/certificados-a-cobrar"),
        ]);
        this.documentos = d.data.documentos || [];
        this.totales = d.data.totales || this.totales;
        this.certificados = c.data || [];
      } catch { this.toast.error("No se pudieron cargar los documentos descontados"); }
    },
    async guardar() {
      this.guardando = true;
      try {
        const r = await api.post("/documentos-descontados", this.form);
        this.toast.success(r.data.intereses > 0
          ? `Descuento cargado. Intereses: ${this.pesos(r.data.intereses)}`
          : "Descuento cargado");
        this.form = formVacio();
        await this.cargar();
      } catch (e) {
        this.toast.error(e?.response?.data?.message || "No se pudo cargar el descuento");
      } finally { this.guardando = false; }
    },
    async borrar(d) {
      const que = d.origen === "certificado" ? " El certificado vuelve a quedar sin cobrar." : d.origen === "prestamo" ? " Se borra también la deuda con la empresa." : "";
      if (!confirm(`¿Borrar el descuento del cheque N° ${d.numero}? Se deshace el gasto de intereses.${que}`)) return;
      try {
        await api.delete(`/documentos-descontados/${d.id}`);
        this.toast.success("Descuento borrado");
        await this.cargar();
      } catch (e) {
        this.toast.error(e?.response?.data?.message || "No se pudo borrar");
      }
    },
  },
  async mounted() {
    cargarCuentasBancarias().then((c) => { this.cuentasBancarias = c; }).catch(() => {});
    api.get("/cuentas-relacionadas").then(({ data }) => {
      this.cuentas = (data.cuentas || []).filter((c) => c.activo !== false);
    }).catch(() => {});
    await this.cargar();
  },
};
</script>

<style scoped>
.ayuda { margin: 4px 0 0; font-size: .86rem; color: var(--color-text-muted); line-height: 1.5; }
.grilla { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
.calculo { margin: 10px 0 0; padding: 8px 12px; border-radius: 8px; background: rgba(42, 120, 214, .08); font-size: .9rem; }
.calculo.mal { background: rgba(220, 38, 38, .1); color: #b91c1c; }
.origenes { display: flex; gap: 18px; flex-wrap: wrap; font-size: .9rem; }
.origenes label { display: inline-flex; align-items: center; gap: 6px; font-weight: 500; cursor: pointer; }
.sub { color: var(--color-text-muted); font-size: .8rem; }
.bloque { display: block; }
.aviso-chico { display: block; color: #92400e; font-size: .8rem; margin-top: 4px; }
.num { text-align: right; white-space: nowrap; }
.tabla-wrap { overflow-x: auto; }
tfoot td { font-weight: 700; }
</style>
