<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;">👷 Liquidación de mano de obra</div>
      <p class="ayuda">
        Toma la asistencia de la quincena, la valoriza con el jornal vigente y genera el gasto de mano
        de obra de la obra. Se puede recalcular todas las veces que haga falta; al cerrarla se congela.
      </p>
    </div>

    <!-- Elegir qué liquidar -->
    <div class="card" style="margin-bottom:14px;">
      <div class="fila-form">
        <label>Obra
          <select v-model="sel.obra_id" @change="limpiar">
            <option value="">Elegí una obra</option>
            <option v-for="o in obras" :key="o.id" :value="o.id">{{ o.nombre }}</option>
          </select>
        </label>
        <label>Período
          <input type="month" v-model="sel.periodo" @change="limpiar" />
        </label>
        <label>Quincena
          <select v-model.number="sel.quincena" @change="limpiar">
            <option :value="1">1ª (del 1 al 15)</option>
            <option :value="2">2ª (del 16 a fin de mes)</option>
          </select>
        </label>
        <button class="btn-action btn-info" @click="previsualizar" :disabled="!listo || cargando">
          <i class="fas fa-calculator"></i> Calcular
        </button>
      </div>
    </div>

    <!-- Lo que falta resolver, antes que los números -->
    <div v-if="datos?.advertencias?.length" class="card avisos">
      <div class="card-title" style="color:#b45309; margin-top:0;">⚠️ Revisá esto antes de cerrar</div>
      <ul>
        <li v-for="(a, i) in datos.advertencias" :key="i">{{ a }}</li>
      </ul>
    </div>

    <template v-if="datos">
      <!-- Los totales, separados por quién paga qué -->
      <div class="card" style="margin-bottom:14px;">
        <div class="card-title">
          {{ nombreObra }} — {{ sel.periodo }}, {{ sel.quincena }}ª quincena
          <span class="rango">({{ formatFecha(datos.desde || datos.fecha_desde) }} al {{ formatFecha(datos.hasta || datos.fecha_hasta) }})</span>
          <span v-if="datos.estado" :class="['badge', `badge-${datos.estado}`]">{{ datos.estado }}</span>
        </div>

        <div class="cifras">
          <div class="cifra">
            <span class="et">Sueldos que paga {{ empresa.corto }}</span>
            <strong>${{ fmt(tot.total_bruto) }}</strong>
            <span class="pie">propios en blanco y en período de prueba</span>
          </div>
          <div class="cifra">
            <span class="et">Cargas sociales</span>
            <strong>${{ fmt(tot.total_cargas) }}</strong>
            <span class="pie">las paga {{ empresa.corto }}, también las de la gente del subcontratista</span>
          </div>
          <div class="cifra tenue">
            <span class="et">Sueldos del subcontratista</span>
            <strong>${{ fmt(tot.total_bruto_subcontratado) }}</strong>
            <span class="pie">no suman acá: ya vienen en su certificado</span>
          </div>
          <div class="cifra fuerte">
            <span class="et">Costo de la obra</span>
            <strong>${{ fmt(tot.total) }}</strong>
            <span class="pie">sueldos de {{ empresa.corto }} + todas las cargas</span>
          </div>
        </div>
      </div>

      <!-- Renglón por persona -->
      <div class="card" style="margin-bottom:14px;">
        <div class="card-title">Detalle por persona</div>
        <div v-if="!items.length" class="vacio">
          No se liquidó a nadie. Mirá las advertencias de arriba.
        </div>
        <div v-else class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Persona</th><th>Categoría</th><th>Depende de</th><th>Situación</th>
                <th class="der">Días</th><th class="der">Bruto</th><th class="der">Cargas</th>
                <th class="der">Le entra a la obra</th><th>Recibo</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(i, n) in items" :key="n" :class="{ subcontratado: i.relacion === 'subcontratista' }">
                <td><strong>{{ nombre(i) }}</strong></td>
                <td>{{ i.categoria }}</td>
                <td>
                  <template v-if="i.relacion === 'propio'">{{ empresa.corto }}</template>
                  <template v-else>
                    {{ i.subcontratista || 'subcontratista' }}
                    <span class="sub">{{ i.horas_pactadas }} hs pactadas</span>
                  </template>
                </td>
                <td><span :class="['badge', i.situacion === 'en_blanco' ? 'badge-listo' : 'badge-aviso']">
                  {{ labelSituacion(i.situacion) }}
                </span></td>
                <td class="der">
                  {{ i.dias_trabajados }}
                  <span v-if="Number(i.dias_a_revisar) > 0" class="sub aviso">{{ i.dias_a_revisar }} a revisar</span>
                </td>
                <td class="der">
                  ${{ fmt(i.bruto) }}
                  <span v-if="i.relacion === 'subcontratista'" class="sub">lo paga el subcontratista</span>
                </td>
                <td class="der">${{ fmt(i.cargas) }}</td>
                <td class="der costo"><strong>${{ fmt(i.costo_obra) }}</strong></td>
                <td>
                  <span v-if="i.genera_recibo" class="badge badge-listo">sí</span>
                  <span v-else class="sub">no</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- La nómina: NO es la misma lista -->
      <div v-if="nomina.length" class="card" style="margin-bottom:14px;">
        <div class="card-title">🧾 Recibos de sueldo ({{ nomina.length }})</div>
        <p class="ayuda">
          No es la misma lista que la de arriba: acá está quién entra en la nómina de
          {{ empresa.corto }}, que no coincide con quién cobra de {{ empresa.corto }}.
        </p>
        <div class="table-wrapper">
          <table>
            <thead>
              <tr><th>Persona</th><th>Categoría</th><th>El recibo va por</th><th class="der">Horas</th>
                  <th class="der">Bruto</th><th class="der">Cargas</th><th>El sueldo lo paga</th></tr>
            </thead>
            <tbody>
              <tr v-for="(n, k) in nomina" :key="k">
                <td><strong>{{ n.empleado }}</strong></td>
                <td>{{ n.categoria }}</td>
                <td>{{ n.base }}</td>
                <td class="der">{{ n.horas }}</td>
                <td class="der">${{ fmt(n.bruto) }}</td>
                <td class="der">${{ fmt(n.cargas) }}</td>
                <td :class="{ destacado: n.paga_el_sueldo !== empresa.corto }">{{ n.paga_el_sueldo }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Acciones -->
      <div v-if="authStore.canModify" class="card acciones">
        <template v-if="!datos.id">
          <div>Todavía no se guardó nada: esto es solo un cálculo.</div>
          <button class="btn-action" @click="guardarBorrador" :disabled="cargando || !items.length">
            <i class="fas fa-save"></i> Guardar borrador
          </button>
        </template>

        <template v-else-if="datos.estado === 'borrador'">
          <div>
            Al cerrar se genera el <strong>gasto de mano de obra por ${{ fmt(tot.total) }}</strong>
            y la quincena queda congelada.
          </div>
          <div class="botones">
            <button class="btn-action btn-info" @click="guardarBorrador" :disabled="cargando">
              <i class="fas fa-rotate"></i> Recalcular
            </button>
            <button class="btn-action" @click="cerrar" :disabled="cargando || !items.length">
              <i class="fas fa-lock"></i> Cerrar quincena
            </button>
          </div>
        </template>

        <template v-else-if="datos.estado === 'cerrada'">
          <div>
            Cerrada por {{ datos.cerradoPor?.nombre || '—' }}.
            Generó el gasto de mano de obra de la obra.
          </div>
          <button v-if="authStore.isAdmin" class="btn-action btn-anular" @click="anular" :disabled="cargando">
            <i class="fas fa-rotate-left"></i> Anular
          </button>
        </template>

        <template v-else-if="datos.estado === 'anulada'">
          <div>Esta quincena está anulada. Recalculala para volver a armarla.</div>
          <button class="btn-action btn-info" @click="guardarBorrador" :disabled="cargando">
            <i class="fas fa-rotate"></i> Recalcular
          </button>
        </template>
      </div>
    </template>

    <!-- Quincenas ya armadas -->
    <div class="card">
      <div class="card-title">📋 Quincenas</div>
      <div v-if="!liquidaciones.length" class="vacio">Todavía no se liquidó ninguna quincena.</div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr><th>Obra</th><th>Período</th><th>Quincena</th><th class="der">Costo de obra</th>
                <th class="der">Recibos</th><th>Estado</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="l in liquidaciones" :key="l.id">
              <td>{{ l.obra?.nombre || '—' }}</td>
              <td>{{ l.periodo }}</td>
              <td>{{ l.quincena }}ª</td>
              <td class="der"><strong>${{ fmt(l.total) }}</strong></td>
              <td class="der">{{ l.cantidad_recibos }}</td>
              <td><span :class="['badge', `badge-${l.estado}`]">{{ l.estado }}</span></td>
              <td><button class="btn-chico" @click="abrir(l)">Ver</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { empresa } from "../config/empresa.js";
import { formatFecha, hoyArgentina } from "../utils/fechas.js";

export default {
  name: "LiquidacionView",
  setup() { return { authStore: useAuthStore(), toast: useToast(), empresa }; },
  data() {
    return {
      obras: [],
      liquidaciones: [],
      sel: { obra_id: "", periodo: hoyArgentina().slice(0, 7), quincena: 1 },
      datos: null,
      cargando: false,
    };
  },
  computed: {
    listo() { return !!this.sel.obra_id && /^\d{4}-\d{2}$/.test(this.sel.periodo || ""); },
    nombreObra() { return this.obras.find((o) => o.id === Number(this.sel.obra_id))?.nombre || ""; },
    items() { return this.datos?.items || []; },
    nomina() { return this.datos?.nomina || []; },
    // Una liquidación guardada trae los totales sueltos; una previsualización
    // los trae adentro de `totales`.
    tot() {
      const d = this.datos || {};
      return d.totales || {
        total_bruto: d.total_bruto, total_cargas: d.total_cargas,
        total_bruto_subcontratado: d.total_bruto_subcontratado, total: d.total,
      };
    },
  },
  methods: {
    formatFecha,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    labelSituacion(x) {
      return { en_blanco: "en blanco", periodo_prueba: "período de prueba", no_registrado: "no registrada", mixta: "mixta" }[x] || x;
    },
    // El nombre viene como texto al calcular y como objeto al releer de la base.
    nombre(i) {
      if (typeof i.empleado === "string") return i.empleado;
      if (i.empleado) return `${i.empleado.apellido}, ${i.empleado.nombre}`;
      return "—";
    },
    limpiar() { this.datos = null; },

    async cargarObras() {
      try { this.obras = (await api.get("/obras")).data; } catch { this.obras = []; }
    },
    async cargarLiquidaciones() {
      try { this.liquidaciones = (await api.get("/liquidaciones")).data; } catch { this.liquidaciones = []; }
    },

    async previsualizar() {
      this.cargando = true;
      try {
        this.datos = (await api.post("/liquidaciones/previsualizar", { ...this.sel })).data;
        if (!this.items.length && !this.datos.advertencias?.length) {
          this.toast.info("No hay asistencia cargada para esa quincena.");
        }
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo calcular");
      } finally { this.cargando = false; }
    },
    async guardarBorrador() {
      this.cargando = true;
      try {
        const r = await api.post("/liquidaciones", { ...this.sel });
        this.datos = r.data;
        this.toast.success("Borrador guardado");
        this.cargarLiquidaciones();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo guardar");
      } finally { this.cargando = false; }
    },
    async cerrar() {
      const aviso =
        `Se va a generar el gasto de mano de obra por $${this.fmt(this.tot.total)} y la quincena ` +
        `queda congelada.\n\nCambiar un jornal después no la va a modificar. ¿Cerramos?`;
      if (!confirm(aviso)) return;
      this.cargando = true;
      try {
        const r = await api.post(`/liquidaciones/${this.datos.id}/cerrar`);
        this.datos = r.data;
        this.toast.success(r.data.mensaje || "Quincena cerrada");
        this.cargarLiquidaciones();
      } catch (e) {
        this.toast.error(e.response?.data?.error || e.response?.data?.message || "No se pudo cerrar");
      } finally { this.cargando = false; }
    },
    async anular() {
      const motivo = prompt("¿Por qué se anula esta quincena? Queda registrado.");
      if (!motivo || motivo.trim().length < 5) {
        if (motivo !== null) this.toast.error("Escribí el motivo (queda registrado)");
        return;
      }
      this.cargando = true;
      try {
        await api.post(`/liquidaciones/${this.datos.id}/anular`, { motivo });
        this.toast.success("Quincena anulada. El gasto se mandó a la papelera.");
        await this.abrir({ id: this.datos.id });
        this.cargarLiquidaciones();
      } catch (e) {
        this.toast.error(e.response?.data?.error || e.response?.data?.message || "No se pudo anular");
      } finally { this.cargando = false; }
    },
    async abrir(l) {
      this.cargando = true;
      try {
        const r = await api.get(`/liquidaciones/${l.id}`);
        this.datos = r.data;
        this.sel = { obra_id: r.data.obra_id, periodo: r.data.periodo, quincena: r.data.quincena };
      } catch {
        this.toast.error("No se pudo abrir la quincena");
      } finally { this.cargando = false; }
    },
  },
  mounted() {
    this.cargarObras();
    this.cargarLiquidaciones();
  },
};
</script>

<style scoped>
.ayuda { margin: 10px 0 0; font-size: 0.88rem; color: var(--color-text-muted); line-height: 1.55; }
.fila-form { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; }
.fila-form label { display: flex; flex-direction: column; gap: 4px; font-size: 0.82rem; color: var(--color-text-muted); }
.rango { font-weight: 400; color: var(--color-text-muted); font-size: 0.85rem; margin-left: 6px; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; }

.avisos { margin-bottom: 14px; border-left: 4px solid #b45309; }
.avisos ul { margin: 0; padding-left: 20px; font-size: 0.87rem; line-height: 1.7; color: #7c3d06; }

.cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-top: 12px; }
.cifra { background: rgba(var(--accent-rgb),0.05); border-radius: 10px; padding: 12px 14px; }
.cifra.tenue { opacity: 0.65; }
.cifra.fuerte { background: rgba(21,128,61,0.10); }
.cifra .et { display: block; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.03em; color: var(--color-text-muted); }
.cifra strong { display: block; font-size: 1.25rem; color: var(--color-accent); margin: 3px 0; }
.cifra.fuerte strong { color: #15803d; }
.cifra .pie { font-size: 0.71rem; color: var(--color-text-muted); line-height: 1.35; display: block; }

.der { text-align: right; }
.sub { display: block; font-size: 0.72rem; color: var(--color-text-muted); font-weight: 400; }
.sub.aviso { color: #b45309; }
.costo { color: #15803d; }
tr.subcontratado td { background: rgba(var(--accent-rgb),0.035); }
.destacado { color: #b45309; font-weight: 600; }

.acciones { display: flex; justify-content: space-between; align-items: center; gap: 14px;
  flex-wrap: wrap; margin-bottom: 14px; font-size: 0.9rem; }
.acciones .botones { display: flex; gap: 8px; flex-wrap: wrap; }
.btn-anular { background: #b45309; }
.btn-chico { border: none; border-radius: 6px; padding: 5px 12px; font-size: 0.8rem; cursor: pointer;
  font-weight: 600; background: rgba(var(--accent-rgb),0.12); color: var(--color-accent); }

.badge-borrador { background: rgba(180,83,9,0.14); color: #b45309; }
.badge-cerrada { background: rgba(21,128,61,0.14); color: #15803d; }
.badge-anulada { background: rgba(90,96,128,0.15); color: var(--color-text-muted); }
.badge-listo { background: rgba(21,128,61,0.14); color: #15803d; }
.badge-aviso { background: rgba(180,83,9,0.14); color: #b45309; }
</style>
