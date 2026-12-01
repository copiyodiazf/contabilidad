<template>
  <!-- La deuda (o el crédito) por cheques que todavía no vencieron: un renglón
       que no suma y que, al tocarlo, muestra cada cheque, cuándo vence y qué
       pagó (pedido de un socio, 16/11/2026). -->
  <div class="av">
    <button type="button" class="av-fila" :aria-expanded="abierto" @click="abierto = !abierto">
      <span>
        {{ titulo }}<span class="av-sub"> · {{ resumen }} (no suma)</span>
        <span class="av-ver">{{ abierto ? "ocultar ▴" : "ver detalle ▾" }}</span>
      </span>
      <strong>{{ simbolo }} {{ fmt(total) }}</strong>
    </button>
    <div v-if="abierto" class="av-detalle">
      <table>
        <thead>
          <tr><th>Vence</th><th>Cheque</th><th>Qué pagó</th><th class="num">Importe</th></tr>
        </thead>
        <tbody>
          <tr v-for="o in ordenadas" :key="o.id">
            <td>
              {{ formatFecha(o.cheque?.fecha_vencimiento) }}
              <span class="av-sub bloque">{{ faltan(o.cheque?.fecha_vencimiento) }}</span>
            </td>
            <td class="nw">N° {{ o.cheque?.numero || "—" }}</td>
            <td>
              <template v-if="o.origen">
                {{ o.origen.descripcion || o.concepto }}
                <span class="av-sub bloque">{{ [o.origen.proveedor, o.origen.nro_comprobante ? `Fac ${o.origen.nro_comprobante}` : "", o.origen.obra].filter(Boolean).join(" · ") }}</span>
              </template>
              <template v-else>{{ o.concepto }}</template>
            </td>
            <td class="num">{{ simbolo }} {{ fmt(valor(o)) }}</td>
          </tr>
        </tbody>
        <tfoot v-if="porFecha.length > 1">
          <tr v-for="f in porFecha" :key="f.fecha">
            <td colspan="3">Vence el {{ formatFecha(f.fecha) }}</td>
            <td class="num">{{ simbolo }} {{ fmt(f.total) }}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  </div>
</template>

<script>
import { hoyArgentina, formatFecha } from "../utils/fechas.js";

export default {
  name: "DetalleAVencer",
  props: {
    titulo: { type: String, required: true },
    moneda: { type: String, default: "ARS" },
    total: { type: Number, default: 0 },
    obligaciones: { type: Array, default: () => [] },
    // El saldo de arriba cuenta lo que queda pendiente; el cuadro del mes, el importe.
    usarSaldo: { type: Boolean, default: false },
  },
  data() { return { abierto: false }; },
  computed: {
    simbolo() { return this.moneda === "USD" ? "US$" : "$"; },
    ordenadas() {
      return [...this.obligaciones].sort((a, b) =>
        String(a.cheque?.fecha_vencimiento || "").localeCompare(String(b.cheque?.fecha_vencimiento || "")) || a.id - b.id);
    },
    porFecha() {
      const m = new Map();
      for (const o of this.ordenadas) {
        const f = o.cheque?.fecha_vencimiento || "";
        m.set(f, (m.get(f) || 0) + this.valor(o));
      }
      return [...m].map(([fecha, total]) => ({ fecha, total }));
    },
    // "3 cheques, vencen el 30/11 y el 30/12"
    resumen() {
      const n = this.obligaciones.length;
      const fechas = this.porFecha.map((f) => f.fecha).filter(Boolean).map((f) => f.split("-").reverse().slice(0, 2).join("/"));
      const cuantos = n === 1 ? "1 cheque" : `${n} cheques`;
      if (!fechas.length) return cuantos;
      const lista = fechas.length === 1 ? fechas[0] : `${fechas.slice(0, -1).join(", el ")} y el ${fechas[fechas.length - 1]}`;
      return `${cuantos}, ${n === 1 ? "vence" : "vencen"} el ${lista}`;
    },
  },
  methods: {
    formatFecha,
    valor(o) { return Number(this.usarSaldo ? o.saldo : o.importe) || 0; },
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    faltan(f) {
      if (!f) return "";
      const dias = Math.round((new Date(`${f}T12:00:00`) - new Date(`${hoyArgentina()}T12:00:00`)) / 86400000);
      return dias === 1 ? "mañana" : `en ${dias} días`;
    },
  },
};
</script>

<style scoped>
.av { margin-top: 4px; border-top: 1px dashed #bfd3fb; padding-top: 3px; }
.av-fila {
  display: flex; justify-content: space-between; gap: 10px; width: 100%;
  background: none; border: 0; padding: 2px 0; margin: 0; cursor: pointer; text-align: left;
  font: inherit; font-size: .86rem; color: #1d4ed8; font-variant-numeric: tabular-nums;
}
.av-fila:hover .av-ver { text-decoration: underline; }
.av-fila strong { white-space: nowrap; }
.av-sub { font-size: .85em; opacity: .85; }
.av-ver { margin-left: 6px; font-size: .8em; font-weight: 600; white-space: nowrap; }
.bloque { display: block; }
.av-detalle { margin: 4px 0 2px; overflow-x: auto; }
.av-detalle table { width: 100%; border-collapse: collapse; font-size: .8rem; background: #f5f9ff; }
.av-detalle th, .av-detalle td { padding: 4px 6px; border-bottom: 1px solid #dbe6fb; text-align: left; vertical-align: top; }
.av-detalle th { color: #1e3a8a; font-weight: 600; background: #e8f0fe; }
.av-detalle .nw { white-space: nowrap; }
.av-detalle .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.av-detalle tfoot td { color: #1d4ed8; font-weight: 600; }
</style>
