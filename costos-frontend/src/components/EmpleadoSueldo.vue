<template>
  <div class="empleado-sueldo">
    <div class="form-group" v-if="empleados.length">
      <label>Empleado</label>
      <select :value="elegido" @change="elegir($event.target.value)">
        <option value="">Otro / contratista (cargar a mano)</option>
        <optgroup v-for="g in grupos" :key="g.tipo" :label="g.texto">
          <option v-for="e in g.lista" :key="e.id" :value="e.id">
            {{ e.apellido }}, {{ e.nombre }} — {{ e.categoria }}{{ !e.situacion ? ' (sin clasificar)' : '' }}{{ !e.activo ? (e.baja ? ` · baja el ${fechaCorta(e.baja.fecha)}` : ' · inactivo') : '' }}
          </option>
        </optgroup>
      </select>
      <small v-if="empleadoElegido?.sueldo_mensual">
        Sueldo de referencia: $ {{ Number(empleadoElegido.sueldo_mensual).toLocaleString('es-AR', { minimumFractionDigits: 2 }) }}
      </small>
    </div>
    <div class="form-group">
      <label>Empleado</label>
      <input type="text" v-model="modelValue.proveedor" :readonly="!!empleadoElegido"
             placeholder="Nombre y apellido o razón social" />
    </div>
    <div class="form-group">
      <label>CUIT</label>
      <input type="text" v-model="modelValue.cuit" :readonly="!!empleadoElegido" placeholder="20-12345678-9" />
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";

// Empleado (o contratista) de un gasto de sueldos y jornales. Se elige de la
// lista de empleados y se completan solos el nombre y el CUIT; para un
// contratista que no está en el legajo se sigue cargando a mano.
// Edita el objeto en el lugar: { proveedor, cuit }.

// Todos los empleados: los administrativos siempre están en blanco; los de obra
// pueden estar sin clasificar todavía, pero igual hay que poder elegirlos para
// registrar el gasto (la clasificación se resuelve aparte, en Mano de obra →
// Empleados). Los dados de baja van al final, en su grupo: la liquidación final
// se carga después de la baja, y un sueldo viejo se edita con su empleado.
let cache = null;
export async function cargarEmpleados(forzar = false) {
  if (cache && !forzar) return cache;
  try {
    cache = (await api.get("/mano-obra/empleados")).data;
  } catch {
    cache = [];
  }
  return cache;
}

const soloDigitos = (v) => String(v || "").replace(/\D/g, "");
export const formatoCuit = (v) => {
  const d = soloDigitos(v);
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : (v || "");
};

export default {
  name: "EmpleadoSueldo",
  props: { modelValue: { type: Object, required: true } },
  data() {
    return { empleados: [], elegido: "" };
  },
  computed: {
    grupos() {
      const activos = this.empleados.filter((e) => e.activo);
      return [
        { tipo: "administrativo", texto: "Administrativos (UECARA)", lista: activos.filter((e) => e.tipo === "administrativo") },
        { tipo: "obra", texto: "De obra (UOCRA)", lista: activos.filter((e) => e.tipo === "obra") },
        { tipo: "baja", texto: "Dados de baja", lista: this.empleados.filter((e) => !e.activo) },
      ].filter((g) => g.lista.length);
    },
    empleadoElegido() {
      return this.empleados.find((e) => String(e.id) === String(this.elegido)) || null;
    },
  },
  methods: {
    fechaCorta(f) {
      const [a, m, d] = String(f || "").slice(0, 10).split("-");
      return d ? `${d}/${m}/${a}` : "";
    },
    elegir(id) {
      this.elegido = id;
      const e = this.empleadoElegido;
      if (e) {
        this.modelValue.proveedor = `${e.apellido}, ${e.nombre}`;
        this.modelValue.cuit = formatoCuit(e.cuit);
      } else {
        this.modelValue.proveedor = "";
        this.modelValue.cuit = "";
      }
    },
    // Al editar un gasto, reconoce al empleado por el CUIT.
    reconocer() {
      const cuit = soloDigitos(this.modelValue.cuit);
      const e = cuit ? this.empleados.find((x) => soloDigitos(x.cuit) === cuit) : null;
      this.elegido = e ? String(e.id) : "";
    },
  },
  watch: {
    "modelValue.cuit"() {
      if (!this.empleadoElegido) this.reconocer();
    },
  },
  async mounted() {
    this.empleados = (await cargarEmpleados(true)) || [];
    this.reconocer();
  },
};
</script>

<style scoped>
.empleado-sueldo { display: flex; gap: 10px; flex-wrap: wrap; grid-column: 1 / -1; }
.empleado-sueldo .form-group { margin: 0; flex: 1; min-width: 180px; }
.empleado-sueldo small { display: block; margin-top: 4px; font-size: 0.78rem; color: var(--color-text-muted); }
</style>
