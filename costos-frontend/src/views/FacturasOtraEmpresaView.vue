<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="cabecera">
        <div class="card-title" style="margin:0;">⛽ Facturas por cuenta de otra empresa</div>
        <button v-if="authStore.canModify && !form" class="btn-action" @click="nueva">
          <i class="fas fa-plus"></i> Cargar factura
        </button>
      </div>
      <p class="ayuda">
        La factura sale a nombre de la empresa pero el gasto es de <strong>otra empresa</strong>, que es la que lo
        pagó (por ejemplo el combustible de su obra). Acá <strong>solo cuenta el IVA</strong>: suma al IVA crédito
        del mes y se cruza contra ARCA, pero no es un gasto. No aparece en costos, prorrateo, flujo de caja,
        resultado ni en las deudas con la otra empresa.
      </p>
    </div>

    <!-- ═══════════ CARGA ═══════════ -->
    <div v-if="form" class="card" style="margin-bottom:14px;">
      <div class="card-title">{{ form.id ? "Corregir factura" : "Nueva factura" }}</div>
      <div class="grilla">
        <div class="form-group">
          <label>De qué empresa es el gasto *</label>
          <select v-model="form.cuenta_id" @change="alElegirEmpresa">
            <option value="">Elegí la empresa</option>
            <option v-for="c in cuentas" :key="c.id" :value="c.id">{{ c.nombre }}</option>
            <option value="nueva">+ Agregar otra empresa…</option>
          </select>
        </div>
        <div class="form-group"><label>Fecha de la factura *</label><input type="date" v-model="form.fecha" :max="hoy" /></div>
        <div class="form-group">
          <label>Comprobante *</label>
          <select v-model="form.clase">
            <option value="factura">Factura</option>
            <option value="nota_credito">Nota de crédito</option>
            <option value="nota_debito">Nota de débito</option>
          </select>
        </div>
        <div class="form-group">
          <label>Tipo *</label>
          <select v-model="form.tipo_comprobante">
            <option value="A">A</option>
            <option value="M">M</option>
          </select>
        </div>
        <div class="form-group"><label>Proveedor *</label><input v-model="form.proveedor" placeholder="Ej.: YPF Estación Garay" /></div>
        <div class="form-group"><label>CUIT del proveedor</label><input v-model="form.cuit" placeholder="30-12345678-9" /></div>
        <div class="form-group"><label>N° de comprobante</label><input v-model="form.nro_comprobante" placeholder="0005-00012345" /></div>
        <div class="form-group">
          <label>Alícuota *</label>
          <select v-model.number="form.alicuota_iva">
            <option :value="21">21%</option>
            <option :value="10.5">10,5%</option>
            <option :value="27">27%</option>
          </select>
        </div>
        <div class="form-group"><label>Total de la factura *</label><input type="number" v-model="form.monto_total" step="0.01" min="0" /></div>
        <div class="form-group">
          <label>No gravado (ICL, IDC…)</label>
          <input type="number" v-model="form.no_gravado" step="0.01" min="0" placeholder="0" />
        </div>
        <div class="form-group ancho"><label>Descripción</label><input v-model="form.descripcion" maxlength="300" placeholder="Ej.: combustible obra Parque de la Chacarera" /></div>
      </div>
      <div class="calculo" v-if="Number(form.monto_total) > 0">
        IVA crédito: <strong>${{ fmt(ivaEstimado) }}</strong> · neto ${{ fmt(netoEstimado) }}
      </div>
      <div class="acciones">
        <button class="btn-action" :disabled="guardando" @click="guardar">Guardar</button>
        <button class="btn-sm" @click="form = null">Cancelar</button>
      </div>
    </div>

    <!-- ═══════════ LISTADO ═══════════ -->
    <div class="card">
      <!-- Arrancaba siempre en el mes de hoy: las facturas de junio cargadas en
           octubre "no aparecían". Ahora se ve cuántas hay en cada mes. -->
      <div class="filtros">
        <div class="filtro-campos">
          <label>Mes <input type="month" v-model="mes" /></label>
          <button class="btn-sm" :class="{ activo: !mes }" @click="mes = ''">Todos los meses</button>
          <label>Empresa
            <select v-model="empresa">
              <option value="">Todas</option>
              <option v-for="e in empresasConFacturas" :key="e.id" :value="e.id">{{ e.nombre }}</option>
            </select>
          </label>
        </div>
        <span class="total">IVA crédito {{ mes ? `de ${mesLargo(mes)}` : 'de todos los meses' }}: <strong>${{ fmt(totalIva) }}</strong>
          <small> · {{ visibles.length }} comprobante(s)</small></span>
      </div>
      <div v-if="porMes.length" class="meses">
        <button v-for="m in porMes" :key="m.mes" :class="['mes-chip', { activo: mes === m.mes }]" @click="mes = m.mes">
          {{ mesLargo(m.mes) }} <small>{{ m.cantidad }} · ${{ fmt(m.iva) }}</small>
        </button>
      </div>
      <p v-if="cargando">Cargando…</p>
      <p v-else-if="!visibles.length" class="vacio">
        No hay facturas {{ mes ? `en ${mesLargo(mes)}` : '' }}{{ empresa ? ' de esa empresa' : '' }}.
        <template v-if="todas.length && mes"> Hay {{ todas.length }} en otros meses: elegí uno arriba o "Todos los meses".</template>
      </p>
      <table v-else class="tabla-gastos">
        <thead>
          <tr><th>Fecha</th><th>Proveedor</th><th>Comprobante</th><th>Empresa</th><th class="num">Total</th><th class="num">IVA</th><th></th></tr>
        </thead>
        <tbody>
          <tr v-for="f in visibles" :key="f.id">
            <td>{{ fechaCorta(f.fecha) }}</td>
            <td>{{ f.proveedor || "—" }}<small v-if="f.cuit"> · {{ f.cuit }}</small></td>
            <td>
              <span v-if="f.clase === 'nota_credito'" class="chip resta">NC (resta)</span>
              <span v-else-if="f.clase === 'nota_debito'" class="chip">ND</span>
              {{ f.tipo_comprobante }} {{ f.nro_comprobante || "" }}
            </td>
            <td>{{ f.empresa || "—" }}</td>
            <td class="num">${{ fmt(f.monto_total) }}</td>
            <td class="num">${{ fmt(f.iva) }} <span class="origen">{{ f.iva_origen === "arca" ? "ARCA" : "estimado" }}</span></td>
            <td class="acc">
              <button v-if="authStore.canModify" class="btn-sm btn-edit" @click="editar(f)">Editar</button>
              <button v-if="authStore.canModify" class="btn-sm btn-delete" @click="borrar(f)">Borrar</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script>
// Facturas a nombre de la empresa por un gasto de otra empresa: solo cuenta el
// IVA (models/FacturaOtraEmpresa.js del backend).
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import { hoyArgentina } from "../utils/fechas.js";
import { desglosarIva } from "../utils/iva.js";

const vacia = () => ({
  id: null, cuenta_id: "", fecha: hoyArgentina(), clase: "factura", tipo_comprobante: "A", proveedor: "", cuit: "",
  nro_comprobante: "", alicuota_iva: 21, monto_total: "", no_gravado: "", descripcion: "",
});

export default {
  name: "FacturasOtraEmpresaView",
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() {
    return {
      todas: [], cuentas: [], mes: hoyArgentina().slice(0, 7), empresa: "",
      form: null, cargando: false, guardando: false, hoy: hoyArgentina(),
    };
  },
  computed: {
    visibles() {
      return this.todas.filter((f) => (!this.mes || String(f.fecha).startsWith(this.mes))
        && (!this.empresa || Number(f.cuenta_id) === Number(this.empresa)));
    },
    // La nota de crédito resta, como en el IVA del mes.
    totalIva() {
      return Math.round(this.visibles.reduce((s, f) => s + (f.clase === "nota_credito" ? -1 : 1) * Number(f.iva || 0), 0) * 100) / 100;
    },
    porMes() {
      const m = new Map();
      for (const f of this.todas) {
        if (this.empresa && Number(f.cuenta_id) !== Number(this.empresa)) continue;
        const k = String(f.fecha).slice(0, 7);
        const x = m.get(k) || { mes: k, cantidad: 0, iva: 0 };
        x.cantidad++;
        x.iva += (f.clase === "nota_credito" ? -1 : 1) * Number(f.iva || 0);
        m.set(k, x);
      }
      return [...m.values()].sort((a, b) => b.mes.localeCompare(a.mes));
    },
    empresasConFacturas() {
      const m = new Map();
      for (const f of this.todas) if (!m.has(f.cuenta_id)) m.set(f.cuenta_id, { id: f.cuenta_id, nombre: f.empresa || `#${f.cuenta_id}` });
      return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
    },
    desglose() {
      return desglosarIva(this.form?.monto_total, this.form?.tipo_comprobante, this.form?.alicuota_iva, this.form?.no_gravado);
    },
    ivaEstimado() { return this.desglose.iva || 0; },
    netoEstimado() { return this.desglose.neto_gravado || 0; },
  },
  mounted() {
    this.cargar();
    this.cargarCuentas();
  },
  methods: {
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    mesLargo(m) {
      if (!m) return "";
      const [a, mm] = m.split("-").map(Number);
      return new Date(a, mm - 1, 1).toLocaleDateString("es-AR", { month: "long", year: "numeric" });
    },
    fechaCorta(f) { if (!f) return ""; const [a, m, d] = String(f).slice(0, 10).split("-"); return `${d}/${m}/${a}`; },
    async cargar() {
      this.cargando = true;
      try {
        // Todas, y se filtran acá: son pocas y así se ve cuántas hay en cada mes.
        const { data } = await api.get("/facturas-otra-empresa");
        this.todas = data.facturas || [];
        // Si el mes de hoy no tiene ninguna, se abre en el último que tenga.
        if (this.mes && this.todas.length && !this.todas.some((f) => String(f.fecha).startsWith(this.mes))) {
          this.mes = String(this.todas[0].fecha).slice(0, 7);
        }
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudieron traer las facturas.");
      } finally { this.cargando = false; }
    },
    async cargarCuentas() {
      try {
        const { data } = await api.get("/cuentas-relacionadas");
        this.cuentas = (data.cuentas || []).filter((c) => c.activo !== false);
      } catch { this.cuentas = []; }
    },
    nueva() { this.form = vacia(); },
    // La empresa dueña del gasto puede no estar todavía en Cuentas con otras
    // empresas (Ibasoft, por ejemplo): se agrega desde acá, sin salir.
    async alElegirEmpresa() {
      if (this.form.cuenta_id !== "nueva") return;
      this.form.cuenta_id = "";
      const nombre = String(prompt("Nombre de la empresa dueña del gasto:") || "").trim();
      if (!nombre) return;
      try {
        const { data } = await api.post("/cuentas-relacionadas", { nombre, tipo: "empresa" });
        const nueva = data.cuenta || data;
        await this.cargarCuentas();
        this.form.cuenta_id = nueva.id;
        this.toast.success(`${nombre} agregada a Cuentas con otras empresas`);
      } catch (e) {
        // Si ya existía con ese nombre, el servidor la devuelve: se usa esa.
        const ya = e.response?.data?.cuenta;
        if (ya?.id) { await this.cargarCuentas(); this.form.cuenta_id = ya.id; return; }
        this.toast.error(e.response?.data?.message || "No se pudo agregar la empresa.");
      }
    },
    editar(f) {
      this.form = {
        ...vacia(), ...f,
        alicuota_iva: f.alicuota_iva === null ? 21 : Number(f.alicuota_iva),
        monto_total: Number(f.monto_total), no_gravado: Number(f.no_gravado) || "",
      };
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    async guardar(permitirDuplicado = false) {
      const f = this.form;
      if (!f.cuenta_id) return this.toast.warning("Elegí de qué empresa es el gasto.");
      if (!String(f.proveedor || "").trim() && !String(f.cuit || "").trim()) return this.toast.warning("Falta el proveedor.");
      if (!(Number(f.monto_total) > 0)) return this.toast.warning("Poné el total de la factura.");
      this.guardando = true;
      try {
        const cuerpo = { ...f, permitir_duplicado: permitirDuplicado === true ? "true" : undefined };
        if (f.id) await api.put(`/facturas-otra-empresa/${f.id}`, cuerpo);
        else await api.post("/facturas-otra-empresa", cuerpo);
        // Se muestra el mes de la factura: si no, guardar una de junio mirando
        // octubre parecía no haber guardado nada.
        const suMes = String(f.fecha).slice(0, 7);
        if (this.mes && this.mes !== suMes) this.mes = suMes;
        this.toast.success(`Factura guardada en ${this.mesLargo(suMes)}: solo suma su IVA.`);
        this.form = null;
        await this.cargar();
      } catch (e) {
        const r = e.response;
        if (r?.status === 409 && r.data?.codigo === "GASTO_DUPLICADO" && confirm(`${r.data.message}\n\n¿Guardarla igual?`)) {
          this.guardando = false;
          return await this.guardar(true);
        }
        this.toast.error(r?.data?.message || "No se pudo guardar la factura.");
      } finally { this.guardando = false; }
    },
    async borrar(f) {
      if (!confirm(`¿Borrar la factura ${f.nro_comprobante || ""} de ${f.proveedor || ""}?`)) return;
      try {
        await api.delete(`/facturas-otra-empresa/${f.id}`);
        this.toast.success("Factura borrada");
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo borrar.");
      }
    },
  },
};
</script>

<style scoped>
.cabecera { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.ayuda { font-size: 0.87rem; color: var(--color-text-muted); margin: 8px 0 0; }
.grilla { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
.ancho { grid-column: 1 / -1; }
.calculo { margin-top: 6px; font-size: 0.9rem; color: var(--color-accent); }
.acciones { display: flex; gap: 8px; margin-top: 10px; }
.filtros { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.total { font-size: 0.9rem; }
.vacio { color: var(--color-text-muted); }
.num { text-align: right; white-space: nowrap; }
.acc { white-space: nowrap; }
.chip { font-size: 0.72rem; padding: 1px 6px; border-radius: 6px; background: rgba(100,116,139,0.15); margin-right: 4px; }
.chip.resta { background: rgba(220,38,38,0.12); color: #b91c1c; }
.origen { font-size: 0.7rem; color: var(--color-text-muted); margin-left: 4px; }
.filtro-campos { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.filtro-campos select, .filtro-campos input { margin-left: 4px; }
.btn-sm.activo { background: var(--color-accent, #2a78d6); color: #fff; }
.meses { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.mes-chip { border: 1px solid var(--color-surface-2, #e2e8f0); background: #fff; border-radius: 999px; padding: 4px 10px;
  font-size: 0.8rem; cursor: pointer; text-transform: capitalize; }
.mes-chip small { color: var(--color-text-muted); margin-left: 4px; }
.mes-chip.activo { border-color: var(--color-accent, #2a78d6); background: #f0f6ff; }
</style>
