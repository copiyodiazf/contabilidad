<template>
  <div class="periodo-sueldo">
    <div class="form-group">
      <label>Liquidación *</label>
      <select v-model="modelValue.periodo_tipo">
        <option value="mensual">Mensual</option>
        <option value="quincenal">Quincenal</option>
      </select>
    </div>
    <div class="form-group">
      <label>Mes *</label>
      <input type="month" v-model="modelValue.periodo" required />
    </div>
    <div class="form-group" v-if="modelValue.periodo_tipo === 'quincenal'">
      <label>Quincena *</label>
      <select v-model.number="modelValue.quincena">
        <option :value="1">1ra (del 1 al 15)</option>
        <option :value="2">2da (del 16 a fin de mes)</option>
      </select>
    </div>
  </div>
</template>

<script>
// El período de un gasto de sueldos y jornales: mensual (el mes) o quincenal
// (el mes y la quincena). El objeto se edita en el lugar: { periodo, periodo_tipo, quincena }.
export default {
  name: "PeriodoSueldo",
  props: { modelValue: { type: Object, required: true } },
  mounted() {
    if (!this.modelValue.periodo_tipo) this.modelValue.periodo_tipo = "mensual";
    if (this.modelValue.periodo_tipo === "quincenal" && !this.modelValue.quincena) {
      this.modelValue.quincena = new Date().getDate() <= 15 ? 1 : 2;
    }
  },
  watch: {
    "modelValue.periodo_tipo"(t) {
      if (t === "quincenal" && !this.modelValue.quincena) this.modelValue.quincena = new Date().getDate() <= 15 ? 1 : 2;
    },
  },
};

export function textoPeriodoSueldo(g) {
  if (!g?.periodo) return "";
  const [a, m] = String(g.periodo).split("-");
  if (g.periodo_tipo === "quincenal") return `${g.quincena === 2 ? "2da" : "1ra"} quincena ${m}/${a}`;
  return `${m}/${a}`;
}
</script>

<style scoped>
.periodo-sueldo { display: flex; gap: 10px; flex-wrap: wrap; }
.periodo-sueldo .form-group { margin: 0; flex: 1; min-width: 140px; }
</style>
