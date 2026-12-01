<template>
  <div class="cheque-socio">
    <div class="titulo">
      {{ recibido ? '🧾 Cheque recibido del socio' : '🧾 Cheque que emite la empresa' }}
    </div>
    <p class="nota">
      <template v-if="recibido">Queda registrado solo en el movimiento: no va a la pantalla de Cheques.</template>
      <template v-else>Se agrega en <strong>Cheques</strong> (vencimientos, aviso semanal y conciliación). El débito se marca allá.</template>
    </p>
    <div class="grilla">
      <div class="form-group"><label>N° de cheque *</label><input v-model="modelValue.numero" placeholder="12345678" /></div>
      <div class="form-group" v-if="!recibido">
        <label>Cuenta emisora</label>
        <select v-model="modelValue.cuenta_bancaria_id" @change="aplicarCuenta(modelValue, cuentas)">
          <option value="">—</option>
          <option v-for="c in cuentas.filter((x) => x.activa)" :key="c.id" :value="c.id">{{ c.nombre }}</option>
        </select>
      </div>
      <div class="form-group">
        <label>Banco</label>
        <input v-model="modelValue.banco" list="lista-bancos-socio" />
        <datalist id="lista-bancos-socio"><option v-for="b in bancos" :key="b.id" :value="b.nombre" /></datalist>
      </div>
      <div class="form-group"><label>Emisión</label><input type="date" v-model="modelValue.fecha_emision" /></div>
      <div class="form-group"><label>Vencimiento *</label><input type="date" v-model="modelValue.fecha_vencimiento" /></div>
      <div class="form-group">
        <label>{{ recibido ? 'Fecha de cobro' : 'Fecha de débito' }} (si ya {{ recibido ? 'se cobró' : 'se debitó' }})</label>
        <input type="date" v-model="modelValue.fecha_cobro" :disabled="emitidoCobrado" />
        <small v-if="emitidoCobrado">Ya figura debitado en Cheques: se cambia desde ahí.</small>
      </div>
    </div>
  </div>
</template>

<script>
import { cargarCuentasBancarias, aplicarCuenta } from "../utils/cuentasBancarias.js";
import { cargarBancos } from "../utils/bancos.js";

export const chequeVacio = () => ({ numero: "", banco: "", cuenta_bancaria_id: "", fecha_emision: "", fecha_vencimiento: "", fecha_cobro: "" });

// Los datos del cheque de un movimiento de socio. El objeto se edita en el lugar.
export default {
  name: "ChequeSocio",
  props: {
    modelValue: { type: Object, required: true },
    tipo: { type: String, default: "retiro" },
    emitidoCobrado: { type: Boolean, default: false },
  },
  data() { return { cuentas: [], bancos: [] }; },
  computed: {
    recibido() { return this.tipo === "aporte"; },
  },
  methods: { aplicarCuenta },
  mounted() {
    cargarCuentasBancarias().then((c) => { this.cuentas = c; }).catch(() => {});
    cargarBancos().then((l) => { this.bancos = l; }).catch(() => {});
  },
};
</script>

<style scoped>
.cheque-socio { border: 1.5px solid var(--color-surface-2); border-radius: 10px; padding: 12px; margin: 8px 0; }
.titulo { font-weight: 700; color: var(--color-accent); font-size: 0.9rem; }
.nota { font-size: 0.8rem; color: var(--color-text-muted); margin: 4px 0 8px; }
.grilla { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.grilla .form-group { margin: 0; }
@media (max-width: 600px) { .grilla { grid-template-columns: 1fr; } }
</style>
