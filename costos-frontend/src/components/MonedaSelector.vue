<template>
  <div class="moneda-selector">
    <div class="opciones">
      <button type="button" :class="{ activa: moneda !== 'USD' }" @click="elegir('ARS')">$ Pesos</button>
      <button type="button" :class="{ activa: moneda === 'USD' }" @click="elegir('USD')">US$ Dólares</button>
    </div>

    <template v-if="moneda === 'USD'">
      <label class="tc">
        Tipo de cambio *
        <input type="number" step="0.0001" min="0" :value="tipoCambio" @input="escribir($event.target.value)" placeholder="0,00" />
      </label>
      <small v-if="buscando">Buscando el dólar del Banco Nación…</small>
      <small v-else-if="bna">
        Dólar oficial BNA (venta) del {{ fechaCorta(bna.fecha) }}: <strong>${{ fmt(bna.venta) }}</strong>
        <button v-if="Number(tipoCambio) !== bna.venta" type="button" class="usar" @click="usarBna">usar este</button>
      </small>
      <small v-else-if="error" class="error">{{ error }}</small>
      <small v-if="total > 0 && Number(tipoCambio) > 0" class="cuenta">
        US$ {{ fmt(total) }} × ${{ fmt(tipoCambio) }} = <strong>${{ fmt(total * Number(tipoCambio)) }}</strong>
      </small>
      <small class="ayuda">{{ ayuda }}</small>
    </template>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";

// Pesos o dólares, y el tipo de cambio. En dólares propone el oficial del BNA
// de la fecha (lo trae el servidor, que lo guarda: ver utils/moneda.js) y la
// contadora lo puede corregir; una vez que lo escribe a mano, cambiar la fecha
// ya no se lo pisa.
export default {
  name: "MonedaSelector",
  props: {
    moneda: { type: String, default: "ARS" },
    tipoCambio: { type: [Number, String], default: "" },
    fecha: { type: String, default: "" },
    // El total en dólares, para mostrar la cuenta.
    total: { type: Number, default: 0 },
    ayuda: { type: String, default: "Escribí los importes en dólares: se guardan en pesos a este cambio." },
  },
  emits: ["update:moneda", "update:tipoCambio"],
  data() { return { bna: null, buscando: false, error: "", manual: !!Number(this.tipoCambio) }; },
  watch: {
    fecha() { this.buscar(); },
    moneda() { this.buscar(); },
  },
  mounted() { this.buscar(); },
  methods: {
    elegir(m) { this.$emit("update:moneda", m); },
    escribir(v) { this.manual = true; this.$emit("update:tipoCambio", v === "" ? "" : Number(v)); },
    usarBna() { this.manual = false; this.$emit("update:tipoCambio", this.bna.venta); },
    async buscar() {
      if (this.moneda !== "USD" || !this.fecha) return;
      this.buscando = true; this.error = "";
      try {
        this.bna = (await api.get("/moneda/cotizacion", { params: { fecha: this.fecha } })).data;
        if (!this.manual || !Number(this.tipoCambio)) this.$emit("update:tipoCambio", this.bna.venta);
      } catch (e) {
        this.bna = null;
        this.error = e.response?.data?.message || "No se pudo traer el dólar del BNA: escribí el tipo de cambio.";
      } finally { this.buscando = false; }
    },
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    fechaCorta(f) {
      const [a, m, d] = String(f || "").slice(0, 10).split("-");
      return d ? `${d}/${m}/${a}` : "";
    },
  },
};
</script>

<style scoped>
.moneda-selector { display: flex; flex-direction: column; gap: 5px; }
.opciones { display: inline-flex; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; width: fit-content; }
.opciones button { border: none; background: #fff; padding: 6px 12px; font-size: .84rem; cursor: pointer; }
.opciones button.activa { background: var(--color-accent, #2a78d6); color: #fff; font-weight: 600; }
.tc { display: flex; flex-direction: column; gap: 3px; font-size: .82rem; margin-top: 4px; }
.tc input { max-width: 160px; }
small { font-size: .78rem; color: var(--color-text-muted); }
small.error { color: #b91c1c; }
small.cuenta { color: #1e3a5f; }
.usar { margin-left: 6px; font-size: .74rem; border: 1px solid #93b4dc; background: #fff; border-radius: 5px; padding: 1px 7px; cursor: pointer; }
</style>
