<template>
  <div>
    <div class="card">
      <div class="card-title" style="margin:0;">💰 Otros ingresos</div>
      <p class="ayuda">
        La plata que entra y <strong>no hay que devolver</strong>, pero no es un certificado de obra: el banco
        que reintegra comisiones, intereses, la venta de un sobrante. <strong>Suma al resultado del mes.</strong>
        Un préstamo o un aporte de socio no va acá: esa plata se devuelve (está en sus propias opciones del menú).
      </p>

      <!-- Cargar un ingreso: rubro y concepto, igual que un gasto -->
      <div v-if="authStore.canModify" class="alta">
        <div class="fila">
          <label>Fecha <input type="date" v-model="form.fecha" :max="hoy" /></label>
          <label class="crece">Rubro
            <select v-model="form.rubro_id" @change="form.concepto_id = ''">
              <option value="">Elegí…</option>
              <option v-for="r in rubros" :key="r.id" :value="r.id">{{ r.nombre }}</option>
            </select>
          </label>
          <label class="crece" v-if="conceptosDelRubro.length">Concepto
            <select v-model="form.concepto_id">
              <option value="">Elegí…</option>
              <option v-for="c in conceptosDelRubro" :key="c.id" :value="c.id">{{ c.nombre }}</option>
            </select>
          </label>
          <label>Importe <input type="number" step="0.01" min="0" v-model="form.importe" placeholder="0,00" /></label>
        </div>
        <div class="fila">
          <label class="crece">Descripción <input type="text" v-model="form.descripcion" placeholder="Ej: reintegro de mantenimiento de cuenta" /></label>
          <label>De quién <input type="text" v-model="form.contraparte" placeholder="Ej: Banco" /></label>
          <label>Cómo entró
            <select v-model="form.forma_pago">
              <option value="transferencia">Transferencia</option>
              <option value="efectivo">Efectivo</option>
              <option value="cheque">Cheque</option>
              <option value="otro">Otro</option>
            </select>
          </label>
        </div>
        <div class="acciones-alta">
          <button class="btn-action" @click="guardar" :disabled="guardando">
            <i :class="['fas', form.id ? 'fa-save' : 'fa-plus']"></i> {{ form.id ? 'Guardar cambios' : 'Cargar ingreso' }}
          </button>
          <button v-if="form.id" class="btn-action btn-plano" @click="cancelarEdicion">Cancelar</button>
          <span v-if="form.id" class="editando">Corrigiendo el ingreso del {{ fechaCorta(editandoFecha) }}</span>
          <!-- Los rubros y conceptos se manejan donde los de gastos: misma pantalla, solapa Ingresos. -->
          <router-link :to="{ name: 'CatalogoGastos', query: { categoria: 'ingresos' } }" class="link-catalogo">
            <i class="fas fa-list-check"></i> Agregar o cambiar rubros y conceptos de ingreso
          </router-link>
        </div>
        <small v-if="!rubros.length" class="aviso">
          Todavía no hay rubros de ingreso: agregá uno en <em>Rubros y conceptos</em>, solapa Ingresos.
        </small>
      </div>
    </div>

    <!-- Los cargados. Antes se veía solo el mes de hoy, y lo de meses
         anteriores (recuperos de comisiones, intereses) parecía no estar:
         ahora se ven los meses que tienen algo, todos juntos, y por rubro. -->
    <div class="card">
      <div class="card-title" style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin:0;">
        <span>Otros ingresos cargados</span>
        <div class="filtros-ing">
          <label>Mes <input type="month" v-model="periodo" /></label>
          <button class="btn-sm" :class="{ activo: !periodo }" @click="periodo = ''">Todos los meses</button>
          <label>Rubro
            <select v-model="filtroRubro">
              <option value="">Todos</option>
              <option v-for="r in rubrosConIngresos" :key="r.id" :value="String(r.id)">{{ r.nombre }}</option>
            </select>
          </label>
        </div>
      </div>
      <div v-if="porMes.length" class="meses">
        <button v-for="m in porMes" :key="m.mes" :class="['mes-chip', { activo: periodo === m.mes }]" @click="periodo = m.mes">
          {{ mesLargo(m.mes) }} <small>{{ m.cantidad }} · ${{ fmt(m.total) }}</small>
        </button>
      </div>
      <table class="tabla-gastos" v-if="ingresos.length">
        <thead>
          <tr><th>Fecha</th><th>Rubro</th><th>Concepto</th><th>Descripción</th><th>De quién</th><th class="num">Importe</th><th v-if="authStore.canModify"></th></tr>
        </thead>
        <tbody>
          <tr v-for="m in ingresos" :key="m.id">
            <td>{{ fechaCorta(m.fecha) }}</td>
            <td>{{ m.rubro?.nombre || '—' }}</td>
            <td>{{ m.concepto?.nombre || '—' }}</td>
            <td>{{ m.descripcion }}</td>
            <td>{{ m.contraparte || '—' }}</td>
            <td class="num"><b>${{ fmt(m.importe) }}</b></td>
            <td v-if="authStore.canModify" class="acc">
              <button class="btn-sm btn-edit" @click="editar(m)">Editar</button>
              <button v-if="authStore.isAdmin" class="btn-sm btn-delete" @click="borrar(m)">Borrar</button>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr><td colspan="5">Total {{ periodo ? `de ${mesLargo(periodo)}` : 'de todos los meses' }}</td><td class="num"><b>${{ fmt(total) }}</b></td><td v-if="authStore.canModify"></td></tr>
          <tr v-for="s in subtotales" :key="s.nombre" class="sub-rubro"><td colspan="5">{{ s.nombre }} ({{ s.cantidad }})</td><td class="num">${{ fmt(s.total) }}</td><td v-if="authStore.canModify"></td></tr>
        </tfoot>
      </table>
      <p v-else class="vacio">
        No hay otros ingresos {{ periodo ? `en ${mesLargo(periodo)}` : '' }}{{ filtroRubro ? ' de ese rubro' : '' }}.
        <template v-if="todos.length && periodo"> Hay {{ todos.length }} en otros meses: elegí uno arriba o "Todos los meses".</template>
      </p>
    </div>
  </div>
</template>

<script>
// Otros ingresos: lo que entra sin ser certificado y no hay que devolver.
//
// Se guardan como movimientos de fondos de entrada con un rubro de ingreso (ver
// costos-backend/models/RubroFlujo.js): es eso lo que los hace sumar al
// resultado del mes. Los rubros y sus conceptos se manejan igual que los de
// gastos, en la misma pantalla (Rubros y conceptos, solapa Ingresos): así lo
// pidieron las contadoras.
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import { hoyArgentina } from "../utils/fechas.js";

const formVacio = () => ({
  fecha: hoyArgentina(), rubro_id: "", concepto_id: "", importe: "", descripcion: "", contraparte: "", forma_pago: "transferencia",
});

export default {
  name: "OtrosIngresosView",
  setup() {
    return { toast: useToast(), authStore: useAuthStore() };
  },
  data() {
    return {
      hoy: hoyArgentina(),
      periodo: hoyArgentina().slice(0, 7),
      form: formVacio(),
      rubros: [],
      todos: [],
      filtroRubro: "",
      editandoFecha: null,
      guardando: false,
    };
  },
  computed: {
    rubroElegido() { return this.rubros.find((r) => r.id === Number(this.form.rubro_id)) || null; },
    conceptosDelRubro() { return this.rubroElegido?.conceptos || []; },
    // Lo que se ve: el mes elegido (o todos) y el rubro elegido (o todos).
    ingresos() {
      return this.todos.filter((m) => (!this.periodo || String(m.fecha).startsWith(this.periodo))
        && (!this.filtroRubro || String(m.rubro_id) === this.filtroRubro));
    },
    total() { return this.ingresos.reduce((s, m) => s + Number(m.importe || 0), 0); },
    porMes() {
      const m = new Map();
      for (const x of this.todos) {
        if (this.filtroRubro && String(x.rubro_id) !== this.filtroRubro) continue;
        const k = String(x.fecha).slice(0, 7);
        const v = m.get(k) || { mes: k, cantidad: 0, total: 0 };
        v.cantidad++; v.total += Number(x.importe || 0);
        m.set(k, v);
      }
      return [...m.values()].sort((a, b) => b.mes.localeCompare(a.mes));
    },
    rubrosConIngresos() {
      const m = new Map();
      for (const x of this.todos) if (x.rubro && !m.has(x.rubro.id)) m.set(x.rubro.id, x.rubro);
      return [...m.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
    },
    // Cuánto suma cada rubro de lo que se ve (con más de uno).
    subtotales() {
      const m = new Map();
      for (const x of this.ingresos) {
        const nombre = `${x.rubro?.nombre || "Sin rubro"}${x.concepto ? ` · ${x.concepto.nombre}` : ""}`;
        const v = m.get(nombre) || { nombre, cantidad: 0, total: 0 };
        v.cantidad++; v.total += Number(x.importe || 0);
        m.set(nombre, v);
      }
      return m.size > 1 ? [...m.values()].sort((a, b) => b.total - a.total) : [];
    },
  },
  methods: {
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    fechaCorta(f) {
      const [a, m, d] = String(f || "").slice(0, 10).split("-");
      return d ? `${d}/${m}/${a}` : "—";
    },
    async cargarRubros() {
      try {
        // Los activos, con sus conceptos activos: el mismo catálogo que los gastos.
        const { data } = await api.get("/catalogo-gastos", { params: { activos: 1 } });
        this.rubros = (data.rubros || []).filter((r) => r.destino === "ingreso" || r.naturaleza === "ingreso")
          .sort((a, b) => a.nombre.localeCompare(b.nombre));
      } catch { this.toast.error("No se pudieron traer los rubros de ingreso."); }
    },
    mesLargo(m) {
      if (!m) return "";
      const [a, mm] = m.split("-").map(Number);
      return new Date(a, mm - 1, 1).toLocaleDateString("es-AR", { month: "long", year: "numeric" });
    },
    // Todos de una vez (son pocos) y se filtran acá.
    async cargarIngresos() {
      try {
        const { data } = await api.get("/flujo-caja/movimientos");
        this.todos = (data.movimientos || [])
          .filter((m) => m.sentido === "entrada" && m.rubro?.naturaleza === "ingreso")
          .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
        // Si el mes de hoy no tiene ninguno, se abre en el último que tenga.
        if (this.periodo && this.todos.length && !this.todos.some((m) => String(m.fecha).startsWith(this.periodo))) {
          this.periodo = String(this.todos[this.todos.length - 1].fecha).slice(0, 7);
        }
      } catch { this.todos = []; }
    },
    async guardar() {
      const f = this.form;
      if (!f.fecha || !f.rubro_id || !(Number(f.importe) > 0) || String(f.descripcion).trim().length < 3) {
        this.toast.warning("Completá la fecha, el rubro, el importe y una descripción.");
        return;
      }
      if (this.conceptosDelRubro.length && !f.concepto_id) {
        this.toast.warning(`Elegí el concepto de "${this.rubroElegido.nombre}".`);
        return;
      }
      this.guardando = true;
      try {
        if (f.id) {
          await api.put(`/flujo-caja/movimientos/${f.id}`, { ...f, concepto_id: f.concepto_id || null });
          this.toast.success("Ingreso corregido.");
        } else {
          await api.post("/flujo-caja/movimientos", {
            ...f, concepto_id: f.concepto_id || null, sentido: "entrada",
          });
          this.toast.success("Ingreso cargado.");
        }
        this.editandoFecha = null;
        // El mes que se ve pasa a ser el del ingreso recién cargado.
        this.periodo = String(f.fecha).slice(0, 7);
        this.form = formVacio();
        await this.cargarIngresos();
      } catch (e) {
        this.toast.error(e.response?.data?.message || e.response?.data?.error || "No se pudo cargar el ingreso.");
      } finally { this.guardando = false; }
    },
    // Corregir uno ya cargado: sus datos suben al formulario de arriba.
    editar(m) {
      this.form = {
        id: m.id, fecha: String(m.fecha).slice(0, 10), rubro_id: m.rubro_id || "", concepto_id: m.concepto_id || "",
        importe: Number(m.importe), descripcion: m.descripcion || "", contraparte: m.contraparte || "", forma_pago: m.forma_pago || "transferencia",
      };
      this.editandoFecha = m.fecha;
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    cancelarEdicion() { this.form = formVacio(); this.editandoFecha = null; },
    async borrar(m) {
      if (!confirm(`¿Borrar el ingreso de $${this.fmt(m.importe)} del ${this.fechaCorta(m.fecha)}?`)) return;
      try {
        await api.delete(`/flujo-caja/movimientos/${m.id}`);
        await this.cargarIngresos();
      } catch (e) {
        this.toast.error(e.response?.data?.message || e.response?.data?.error || "No se pudo borrar.");
      }
    },
  },
  mounted() {
    this.cargarRubros();
    this.cargarIngresos();
  },
};
</script>

<style scoped>
.ayuda { font-size: .85rem; color: var(--color-text-muted); line-height: 1.5; margin: 6px 0 12px; }
.alta { display: flex; flex-direction: column; gap: 10px; }
.fila { display: flex; gap: 10px; flex-wrap: wrap; }
.fila label { display: flex; flex-direction: column; gap: 4px; font-size: .8rem; color: var(--color-text-muted); }
.fila label.crece { flex: 1 1 200px; }
.fila input, .fila select { padding: 7px 9px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: .9rem; color: var(--color-text); }
.acciones-alta { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.link-catalogo { font-size: .85rem; color: var(--color-accent); text-decoration: none; }
.link-catalogo:hover { text-decoration: underline; }
.aviso { color: #92400e; font-size: .8rem; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.vacio { color: var(--color-text-muted); text-align: center; padding: 18px; }
tfoot td { font-weight: 600; border-top: 2px solid #e2e5f5; }
.filtros-ing { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: .85rem; font-weight: 400; }
.filtros-ing label { display: flex; align-items: center; gap: 6px; color: var(--color-text-muted); }
.filtros-ing select, .filtros-ing input { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; }
.btn-sm.activo { background: var(--color-accent, #2a78d6); color: #fff; }
.meses { display: flex; gap: 6px; flex-wrap: wrap; margin: 10px 0; }
.mes-chip { border: 1px solid #e2e8f0; background: #fff; border-radius: 999px; padding: 4px 10px; font-size: .8rem; cursor: pointer; text-transform: capitalize; }
.mes-chip small { color: var(--color-text-muted); margin-left: 4px; }
.mes-chip.activo { border-color: var(--color-accent, #2a78d6); background: #f0f6ff; }
tr.sub-rubro td { font-weight: 400; font-size: .85rem; color: var(--color-text-muted); border-top: none; }
.editando { font-size: .82rem; color: #b45309; }
.acc { white-space: nowrap; }
.btn-plano { background: #6b7280; }
</style>
