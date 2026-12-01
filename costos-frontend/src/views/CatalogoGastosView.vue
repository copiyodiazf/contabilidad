<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div>
          <div class="card-title" style="margin:0;"><i class="fas fa-list-check"></i> Rubros y conceptos</div>
          <p class="ayuda" v-if="!esIngresos">
            La lista que aparece al cargar un gasto. Lo que no se usa más se desactiva (no se borra: hay gastos que ya lo tienen).
          </p>
          <p class="ayuda" v-else>
            La lista que aparece al cargar un ingreso en <strong>Ingresos → Otros ingresos</strong>: lo que entra y no se
            devuelve, y suma al resultado. Funciona igual que la de los gastos: rubros, y adentro sus conceptos.
          </p>
        </div>
        <label class="check"><input type="checkbox" v-model="verInactivos" /> Ver desactivados</label>
      </div>
      <div class="solapas">
        <button v-for="c in solapas" :key="c.id" :class="['solapa', { activa: categoria === c.id }]" @click="categoria = c.id">
          {{ c.nombre }} <span class="cant">{{ rubrosDe(c.id).length }}</span>
        </button>
      </div>
    </div>

    <div class="card" v-if="authStore.canModify" style="margin-bottom:14px;">
      <button class="btn-action" @click="nuevoRubro"><i class="fas fa-plus"></i> Nuevo rubro en {{ nombreCategoria }}</button>
    </div>

    <div v-if="cargando" class="card vacio">Cargando...</div>
    <div v-else-if="!rubrosDe(categoria).length" class="card vacio">No hay rubros en esta categoría.</div>

    <div v-for="r in rubrosDe(categoria)" :key="r.id" :class="['card', 'rubro', { inactivo: !r.activo }]">
      <div class="rubro-cab">
        <div>
          <strong>{{ r.nombre }}</strong>
          <span v-if="!r.activo" class="chip gris">desactivado</span>
          <span v-if="r.destino === 'socio'" class="chip azul">va a Socios ({{ r.movimiento_socio }})</span>
          <span v-else-if="r.destino === 'otras_empresas'" class="chip azul">va a Cuentas con otras empresas</span>
          <span v-else-if="r.destino === 'ingreso' || r.naturaleza === 'ingreso'" class="chip verde">ingreso: suma al resultado</span>
          <span v-else-if="r.naturaleza !== 'gasto'" class="chip naranja">{{ r.naturaleza === 'movimiento' ? 'movimiento de fondos: no suma al costo' : 'inversión' }}</span>
          <span v-if="r.pide_periodo" class="chip">pide período</span>
          <span v-if="r.pide_bien" class="chip">pide vehículo/máquina</span>
          <div v-if="r.observacion" class="sub">{{ r.observacion }}</div>
        </div>
        <div v-if="authStore.canModify" class="acciones">
          <button class="btn-sm b-edit" title="Editar rubro" @click="editarRubro(r)"><i class="fas fa-edit"></i></button>
          <button class="btn-sm" :title="r.activo ? 'Desactivar' : 'Activar'" @click="alternarRubro(r)">
            <i :class="['fas', r.activo ? 'fa-eye-slash' : 'fa-eye']"></i>
          </button>
        </div>
      </div>

      <div class="conceptos">
        <span v-for="c in conceptosVisibles(r)" :key="c.id" :class="['concepto', { inactivo: !c.activo }]">
          {{ c.nombre }}
          <small v-if="c.pide_periodo" title="Pide período">📅</small>
          <small v-if="c.pide_bien" title="Pide vehículo o máquina">🚚</small>
          <small v-if="c.a_cuenta_impuesto" class="chip verde" title="No es costo: saldo a favor contra el impuesto">a cuenta de {{ IMPUESTOS[c.a_cuenta_impuesto] }}</small>
          <template v-if="authStore.canModify">
            <button class="mini" title="Editar" @click="editarConcepto(c)"><i class="fas fa-pen"></i></button>
            <button class="mini" :title="c.activo ? 'Desactivar' : 'Activar'" @click="alternarConcepto(c)">
              <i :class="['fas', c.activo ? 'fa-eye-slash' : 'fa-eye']"></i>
            </button>
          </template>
        </span>
        <span v-if="!conceptosVisibles(r).length" class="sub">Sin conceptos: se elige el rubro solo.</span>
        <form v-if="authStore.canModify" class="agregar" @submit.prevent="agregarConcepto(r)">
          <input v-model="nuevos[r.id]" placeholder="Nuevo concepto..." />
          <button class="btn-sm b-edit" type="submit" :disabled="!(nuevos[r.id] || '').trim()"><i class="fas fa-plus"></i></button>
        </form>
      </div>
    </div>

    <!-- Rubro -->
    <div v-if="formRubro" class="modal-overlay" @click.self="formRubro = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>{{ formRubro.id ? 'Editar rubro' : 'Nuevo rubro' }}</h3>
          <button class="modal-close" @click="formRubro = null">✕</button>
        </div>
        <div class="modal-body">
          <div class="form-group"><label>Nombre</label><input v-model="formRubro.nombre" /></div>
          <div class="form-group" v-if="formRubro.destino !== 'ingreso'">
            <label>Categoría</label>
            <select v-model="formRubro.categoria">
              <option v-for="c in categorias" :key="c.id" :value="c.id">{{ c.nombre }}</option>
            </select>
          </div>
          <p v-if="formRubro.destino === 'ingreso'" class="sub">
            Un rubro de ingresos: plata que entra y no se devuelve. Suma al resultado del mes.
          </p>
          <div class="form-group" v-else>
            <label>¿Qué es?</label>
            <select v-model="formRubro.destino">
              <option value="gasto">Un gasto (se registra en el formulario)</option>
              <option value="socio">Movimiento con un socio (va a Socios)</option>
              <option value="otras_empresas">Deuda o préstamo con otra empresa</option>
            </select>
          </div>
          <div class="form-group" v-if="formRubro.destino === 'socio'">
            <label>Movimiento</label>
            <select v-model="formRubro.movimiento_socio">
              <option value="retiro">Retiro (sale plata al socio)</option>
              <option value="aporte">Préstamo (el socio pone plata y se le devuelve)</option>
              <option value="reintegro">Reintegro (se le devuelve al socio)</option>
            </select>
          </div>
          <template v-if="formRubro.destino === 'gasto'">
            <div class="form-group">
              <label>¿Suma al costo?</label>
              <select v-model="formRubro.naturaleza">
                <option value="gasto">Sí: es un gasto</option>
                <option value="movimiento">No: plata que se mueve (no se prorratea)</option>
                <option value="inversion">No: inversión / bien de uso</option>
              </select>
            </div>
            <label class="check"><input type="checkbox" v-model="formRubro.pide_periodo" /> Pide el período (mes al que corresponde)</label>
            <label class="check"><input type="checkbox" v-model="formRubro.pide_bien" /> Pide el vehículo o la máquina</label>
            <div class="form-group" v-if="formRubro.categoria === 'mano_obra'">
              <label>Tipo de mano de obra</label>
              <select v-model="formRubro.subtipo">
                <option value="propio">Personal propio</option>
                <option value="subcontratista">Subcontratista (va a su cuenta en contabilidad)</option>
              </select>
            </div>
          </template>
          <div class="form-group"><label>Observación</label><input v-model="formRubro.observacion" /></div>
          <button class="btn-action ancho" :disabled="guardando" @click="guardarRubro">Guardar</button>
        </div>
      </div>
    </div>

    <!-- Concepto -->
    <div v-if="formConcepto" class="modal-overlay" @click.self="formConcepto = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Editar concepto</h3>
          <button class="modal-close" @click="formConcepto = null">✕</button>
        </div>
        <div class="modal-body">
          <div class="form-group"><label>Nombre</label><input v-model="formConcepto.nombre" /></div>
          <label class="check"><input type="checkbox" v-model="formConcepto.pide_periodo" /> Pide el período</label>
          <label class="check"><input type="checkbox" v-model="formConcepto.pide_bien" /> Pide el vehículo o la máquina</label>
          <div class="form-group">
            <label>¿Es un pago a cuenta de impuestos?</label>
            <select v-model="formConcepto.a_cuenta_impuesto">
              <option value="">No: es un gasto</option>
              <option v-for="(t, k) in IMPUESTOS" :key="k" :value="k">Sí, a cuenta de {{ t }} (no es costo)</option>
            </select>
            <small>Retenciones, percepciones y anticipos: no suman al costo ni se prorratean; son saldo a favor.</small>
          </div>
          <button class="btn-action ancho" :disabled="guardando" @click="guardarConcepto">Guardar</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { olvidarCatalogo } from "../utils/catalogoGastos.js";

export default {
  name: "CatalogoGastosView",
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      IMPUESTOS: { iva: "IVA", ganancias: "Ganancias", anticipo_ganancias: "Ganancias (anticipo)", iibb: "Ingresos Brutos" },
      rubros: [], categorias: [], categoria: this.$route?.query?.categoria === "ingresos" ? "ingresos" : "administrativos_financieros",
      verInactivos: false, cargando: false, guardando: false,
      nuevos: {}, formRubro: null, formConcepto: null,
    };
  },
  computed: {
    nombreCategoria() { return this.solapas.find((c) => c.id === this.categoria)?.nombre || ""; },
    // Las seis categorías de gastos, y una más para los ingresos.
    solapas() { return [...this.categorias, { id: "ingresos", nombre: "Ingresos" }]; },
    esIngresos() { return this.categoria === "ingresos"; },
  },
  methods: {
    esDeIngreso(r) { return r.destino === "ingreso" || r.naturaleza === "ingreso"; },
    rubrosDe(cat) {
      return this.rubros.filter((r) => (cat === "ingresos" ? this.esDeIngreso(r) : r.categoria === cat && !this.esDeIngreso(r))
        && (this.verInactivos || r.activo));
    },
    conceptosVisibles(r) { return (r.conceptos || []).filter((c) => this.verInactivos || c.activo); },
    error(err, texto) { this.toast.error(err.response?.data?.message || texto); },
    async cargar() {
      this.cargando = true;
      try {
        const { data } = await api.get("/catalogo-gastos");
        this.rubros = data.rubros || [];
        this.categorias = data.categorias || [];
        olvidarCatalogo();
      } catch (err) { this.error(err, "No se pudo cargar la lista"); }
      finally { this.cargando = false; }
    },
    nuevoRubro() {
      const ingreso = this.esIngresos;
      this.formRubro = {
        nombre: "", categoria: ingreso ? "administrativos_financieros" : this.categoria,
        destino: ingreso ? "ingreso" : "gasto", naturaleza: ingreso ? "ingreso" : "gasto", movimiento_socio: "retiro",
        pide_periodo: false, pide_bien: false, subtipo: "propio", observacion: "",
      };
    },
    editarRubro(r) {
      this.formRubro = {
        id: r.id, nombre: r.nombre, categoria: r.categoria, destino: r.destino, naturaleza: r.naturaleza,
        movimiento_socio: r.movimiento_socio || "retiro", pide_periodo: r.pide_periodo, pide_bien: r.pide_bien,
        // La agrupación vieja (categoria_admin) no se edita acá: no se manda y queda
        // la que tenía; un rubro nuevo cae en "otro", que no cambia ningún número.
        subtipo: r.subtipo || (r.categoria === "mano_obra" ? "propio" : ""),
        observacion: r.observacion || "",
      };
    },
    async guardarRubro() {
      const f = { ...this.formRubro };
      if (f.destino !== "socio") f.movimiento_socio = null;
      if (f.categoria !== "mano_obra") delete f.subtipo;
      this.guardando = true;
      try {
        if (f.id) await api.put(`/catalogo-gastos/rubros/${f.id}`, f);
        else await api.post("/catalogo-gastos/rubros", f);
        this.toast.success("Rubro guardado");
        this.formRubro = null;
        this.categoria = f.destino === "ingreso" ? "ingresos" : f.categoria;
        await this.cargar();
      } catch (err) { this.error(err, "No se pudo guardar el rubro"); }
      finally { this.guardando = false; }
    },
    async alternarRubro(r) {
      try { await api.put(`/catalogo-gastos/rubros/${r.id}`, { activo: !r.activo }); await this.cargar(); }
      catch (err) { this.error(err, "No se pudo cambiar"); }
    },
    async agregarConcepto(r) {
      const nombre = (this.nuevos[r.id] || "").trim();
      if (!nombre) return;
      try {
        await api.post("/catalogo-gastos/conceptos", { rubro_id: r.id, nombre });
        this.nuevos[r.id] = "";
        await this.cargar();
      } catch (err) { this.error(err, "No se pudo agregar el concepto"); }
    },
    editarConcepto(c) {
      this.formConcepto = {
        id: c.id, nombre: c.nombre, pide_periodo: c.pide_periodo, pide_bien: c.pide_bien,
        a_cuenta_impuesto: c.a_cuenta_impuesto || "",
      };
    },
    async guardarConcepto() {
      this.guardando = true;
      try {
        await api.put(`/catalogo-gastos/conceptos/${this.formConcepto.id}`, this.formConcepto);
        this.formConcepto = null;
        await this.cargar();
      } catch (err) { this.error(err, "No se pudo guardar el concepto"); }
      finally { this.guardando = false; }
    },
    async alternarConcepto(c) {
      try { await api.put(`/catalogo-gastos/conceptos/${c.id}`, { activo: !c.activo }); await this.cargar(); }
      catch (err) { this.error(err, "No se pudo cambiar"); }
    },
  },
  // Desde el menú se llega a la misma pantalla con o sin "ingresos": si ya
  // estaba abierta, la solapa se cambia acá (el componente no se vuelve a crear).
  watch: {
    "$route.query.categoria"(v) { this.categoria = v === "ingresos" ? "ingresos" : "administrativos_financieros"; },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.ayuda { margin: 4px 0 0; font-size: 0.85rem; color: var(--color-text-muted); }
.solapas { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 12px; }
.solapa { padding: 7px 12px; border-radius: 8px; border: 1.5px solid var(--color-surface-2); background: transparent; cursor: pointer; font-weight: 600; color: var(--color-text-muted); }
.solapa.activa { border-color: var(--color-accent); background: var(--color-accent-dim); color: var(--color-accent); }
.cant { font-size: 0.75rem; opacity: 0.7; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; }
.rubro { margin-bottom: 10px; }
.rubro.inactivo { opacity: 0.6; }
.rubro-cab { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
.chip { display: inline-block; margin-left: 6px; font-size: 0.72rem; font-weight: 700; padding: 1px 8px; border-radius: 10px; background: var(--color-surface-2); color: var(--color-text-muted); }
.chip.azul { background: rgba(14,116,144,0.12); color: #0e7490; }
.chip.naranja { background: rgba(180,83,9,0.12); color: #b45309; }
.chip.verde { background: rgba(21,128,61,0.14); color: #15803d; margin-left: 2px; }
.chip.gris { background: rgba(107,114,128,0.16); color: #4b5563; }
.sub { font-size: 0.8rem; color: var(--color-text-muted); }
.conceptos { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 10px; }
.concepto { display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border-radius: 8px; background: var(--color-surface-2); font-size: 0.85rem; }
.concepto.inactivo { text-decoration: line-through; opacity: 0.6; }
.mini { border: none; background: none; cursor: pointer; color: var(--color-text-muted); font-size: 0.72rem; padding: 0 2px; }
.agregar { display: inline-flex; gap: 4px; }
.agregar input { width: 180px; padding: 4px 8px; font-size: 0.85rem; }
.acciones { white-space: nowrap; }
.btn-sm { padding: 5px 8px; border: none; border-radius: 6px; cursor: pointer; font-size: 0.8rem; margin-left: 4px; background: var(--color-surface-2); }
.b-edit { background: rgba(var(--accent-rgb), 0.12); color: var(--color-accent); }
.check { display: flex; align-items: center; gap: 8px; font-size: 0.88rem; margin: 6px 0; }
.check input { width: auto; }
.ancho { width: 100%; margin-top: 10px; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb), 0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 500px; max-height: 88vh; overflow-y: auto; }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
.modal-body { padding: 18px 20px; }
</style>
