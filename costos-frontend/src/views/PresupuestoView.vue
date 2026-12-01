<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;">🎯 Presupuesto contra realidad</div>
      <p class="ayuda">
        El pliego dice lo que la empresa <strong>cobra</strong>. Esto dice lo que espera
        <strong>gastar</strong>, y entre los dos está el margen.
      </p>
      <p class="ayuda">
        El desvío compara <strong>cuánta plata se usó</strong> contra <strong>cuánta obra se
        hizo</strong>. Gastar el 40% del presupuesto es bueno o malo según el avance, no por sí solo:
        por eso, sin avance de obra, el sistema no inventa un desvío.
      </p>
    </div>

    <div class="card" style="margin-bottom:14px;">
      <div class="fila-form">
        <label>Obra
          <select v-model="obraId" @change="cargarDetalle">
            <option value="">— todas —</option>
            <option v-for="o in obras" :key="o.obra.id" :value="o.obra.id">
              {{ o.obra.nombre }}{{ o.tiene_presupuesto ? "" : "  (sin presupuesto)" }}
            </option>
          </select>
        </label>
        <label>Hasta <input type="date" v-model="hasta" @change="recargar" /></label>
        <button class="btn-action btn-info" @click="recargar" :disabled="cargando">
          <i class="fas fa-rotate"></i> Actualizar
        </button>
      </div>
    </div>

    <!-- ═══════════ TODAS LAS OBRAS ═══════════ -->
    <template v-if="!obraId && informe">
      <div class="card" style="margin-bottom:14px;">
        <div class="card-title">La empresa</div>
        <div class="cifras">
          <div class="cifra">
            <span class="et">Presupuestado</span>
            <strong>${{ fmt(informe.consolidado.presupuestado) }}</strong>
          </div>
          <div class="cifra">
            <span class="et">Gastado</span>
            <strong>${{ fmt(informe.consolidado.gastado) }}</strong>
            <span class="pie" v-if="informe.consolidado.consumido_pct !== null">
              {{ informe.consolidado.consumido_pct }}% del presupuesto
            </span>
          </div>
          <div class="cifra">
            <span class="et">Saldo</span>
            <strong :class="{ rojo: informe.consolidado.saldo < 0 }">
              ${{ fmt(informe.consolidado.saldo) }}
            </strong>
          </div>
          <div class="cifra" v-if="informe.consolidado.con_alerta">
            <span class="et">Obras con alerta</span>
            <strong class="rojo">{{ informe.consolidado.con_alerta }}</strong>
          </div>
        </div>
        <p v-if="informe.consolidado.sin_presupuesto" class="nota alerta">
          Hay <strong>{{ informe.consolidado.sin_presupuesto }}</strong> obra(s) sin presupuesto
          cargado. Su gasto no entra en estos totales: sumarlo contra un presupuesto de cero haría
          que el consolidado mienta.
        </p>
      </div>

      <div class="card">
        <div class="card-title">Obra por obra</div>
        <div v-for="o in informe.obras" :key="o.obra.id" class="obra">
          <div class="obra-cab" @click="abrir(o.obra.id)">
            <div class="obra-izq">
              <span class="obra-nombre">{{ o.obra.nombre }}</span>
              <span v-if="!o.tiene_presupuesto" class="chip sin">sin presupuesto</span>
              <span v-else-if="peor(o)" :class="['chip', peor(o).estado]">{{ etiquetaEstado(peor(o).estado) }}</span>
            </div>
            <div class="obra-der" v-if="o.tiene_presupuesto">
              <span v-if="o.total.consumido_pct !== null">{{ o.total.consumido_pct }}% gastado</span>
              <span v-if="o.avance_obra !== null" class="sep">· {{ o.avance_obra }}% de obra</span>
            </div>
          </div>

          <!-- Dos barras: la plata usada y la obra hecha. Que se despeguen es
               exactamente lo que hay que ver. -->
          <template v-if="o.tiene_presupuesto">
            <div class="barras">
              <div class="barra-fila">
                <span class="barra-et">Plata</span>
                <div class="barra"><div class="barra-llena plata"
                  :style="{ width: Math.min(100, o.total.consumido_pct || 0) + '%' }"></div></div>
                <span class="barra-num">{{ o.total.consumido_pct ?? '—' }}%</span>
              </div>
              <div class="barra-fila">
                <span class="barra-et">Obra</span>
                <div class="barra"><div class="barra-llena obra-b"
                  :style="{ width: Math.min(100, o.avance_obra || 0) + '%' }"></div></div>
                <span class="barra-num">{{ o.avance_obra ?? '—' }}%</span>
              </div>
            </div>
            <div class="obra-cifras">
              <span>Presupuesto <strong>${{ fmt(o.total.presupuestado) }}</strong></span>
              <span>Gastado <strong>${{ fmt(o.total.gastado) }}</strong></span>
              <span :class="{ rojo: o.total.saldo < 0 }">Saldo <strong>${{ fmt(o.total.saldo) }}</strong></span>
            </div>
          </template>
          <p v-else class="vacio">
            Todavía no tiene presupuesto. Sin él no hay contra qué comparar el gasto.
          </p>
        </div>
        <p v-if="!informe.obras.length" class="vacio">No hay obras activas.</p>
      </div>

      <p class="pie-informe">{{ informe.nota }}</p>
    </template>

    <!-- ═══════════ UNA OBRA ═══════════ -->
    <template v-if="obraId && detalle">
      <div v-if="detalle.advertencias?.length" class="card avisos" style="margin-bottom:14px;">
        <div class="card-title" style="color:#b45309; margin-top:0;">⚠️ Para tener en cuenta</div>
        <ul><li v-for="(a, i) in detalle.advertencias" :key="i">{{ a }}</li></ul>
      </div>

      <!-- La proyección: los dos caminos, no uno -->
      <div class="card" style="margin-bottom:14px;" v-if="detalle.presupuesto">
        <div class="card-title">¿Cómo va a terminar esta obra?</div>
        <div class="proyecciones">
          <div class="proy">
            <span class="et">Si se cumple el presupuesto</span>
            <strong>${{ fmt(detalle.proyeccion.segun_presupuesto) }}</strong>
            <span class="pie" v-if="detalle.proyeccion.margen_segun_presupuesto !== null"
                  :class="{ rojo: detalle.proyeccion.margen_segun_presupuesto < 0 }">
              margen ${{ fmt(detalle.proyeccion.margen_segun_presupuesto) }}
            </span>
          </div>
          <div class="proy" :class="{ destacada: detalle.proyeccion.segun_ritmo !== null }">
            <span class="et">Si sigue este ritmo</span>
            <strong v-if="detalle.proyeccion.segun_ritmo !== null">
              ${{ fmt(detalle.proyeccion.segun_ritmo) }}
            </strong>
            <strong v-else class="sin-dato">—</strong>
            <span class="pie" v-if="detalle.proyeccion.margen_segun_ritmo !== null"
                  :class="{ rojo: detalle.proyeccion.margen_segun_ritmo < 0 }">
              margen ${{ fmt(detalle.proyeccion.margen_segun_ritmo) }}
            </span>
          </div>
          <div class="proy dif" v-if="detalle.proyeccion.diferencia !== null">
            <span class="et">Diferencia</span>
            <strong :class="{ rojo: detalle.proyeccion.diferencia > 0 }">
              ${{ fmt(detalle.proyeccion.diferencia) }}
            </strong>
            <span class="pie">cuánto se aleja la realidad de lo previsto</span>
          </div>
        </div>
        <!-- Se dice por qué no hay extrapolación, en vez de mostrar un guión. -->
        <p v-if="detalle.proyeccion.por_que_no_extrapola" class="nota">
          {{ detalle.proyeccion.por_que_no_extrapola }}
        </p>
        <p v-else class="nota">
          Los dos números son legítimos y suelen dar distinto. Se muestran los dos a propósito:
          elegir uno y presentarlo como <em>el</em> costo final sería inventar precisión que no hay.
        </p>
      </div>

      <!-- Rubro por rubro -->
      <div class="card" style="margin-bottom:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <div class="card-title" style="margin:0;">
            Rubro por rubro
            <span v-if="detalle.presupuesto" class="version">
              versión {{ detalle.presupuesto.version }} · {{ nombreMotivo(detalle.presupuesto.motivo) }}
            </span>
          </div>
          <button v-if="authStore.canModify" class="btn-action btn-info" @click="abrirEditor">
            <i class="fas fa-pen"></i>
            {{ detalle.presupuesto ? "Nueva versión" : "Cargar presupuesto" }}
          </button>
        </div>

        <div v-if="!detalle.presupuesto" class="vacio">
          Esta obra no tiene presupuesto cargado. Sin él, el sistema sabe lo que gastaste pero no si
          es mucho o poco, y no puede proyectar el margen al cierre.
        </div>

        <div v-else class="tabla-scroll" style="margin-top:10px;">
          <table class="tabla">
            <thead>
              <tr>
                <th>Rubro</th><th class="der">Presupuesto</th><th class="der">Gastado</th>
                <th class="der">Saldo</th><th class="der">Usado</th><th class="der">Desvío</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="l in detalle.por_tipo" :key="l.clave" :class="{ ojo: l.estado === 'grave' || l.estado === 'excedido' }">
                <td>{{ l.nombre }}</td>
                <td class="der">${{ fmt(l.presupuestado) }}</td>
                <td class="der">${{ fmt(l.gastado) }}</td>
                <td class="der" :class="{ rojo: l.saldo < 0 }">${{ fmt(l.saldo) }}</td>
                <td class="der">{{ l.consumido_pct ?? '—' }}%</td>
                <td class="der" :class="{ rojo: l.desvio_pct > 0, verde: l.desvio_pct < 0 }">
                  {{ l.desvio_pct === null ? '—' : (l.desvio_pct > 0 ? '+' : '') + l.desvio_pct }}
                </td>
                <td><span :class="['chip', l.estado]">{{ etiquetaEstado(l.estado) }}</span></td>
              </tr>
              <tr class="total-fila">
                <td><strong>Total</strong></td>
                <td class="der"><strong>${{ fmt(detalle.total.presupuestado) }}</strong></td>
                <td class="der"><strong>${{ fmt(detalle.total.gastado) }}</strong></td>
                <td class="der" :class="{ rojo: detalle.total.saldo < 0 }">
                  <strong>${{ fmt(detalle.total.saldo) }}</strong>
                </td>
                <td class="der"><strong>{{ detalle.total.consumido_pct ?? '—' }}%</strong></td>
                <td class="der"><strong>{{ detalle.total.desvio_pct === null ? '—' : detalle.total.desvio_pct }}</strong></td>
                <td><span :class="['chip', detalle.total.estado]">{{ etiquetaEstado(detalle.total.estado) }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Lo que hay que leer: la explicación en castellano de cada desvío -->
        <ul v-if="detalle.alertas?.length" class="explicaciones">
          <li v-for="l in detalle.alertas" :key="l.clave" :class="l.estado">{{ l.explicacion }}</li>
        </ul>
      </div>

      <!-- Las versiones -->
      <div class="card" v-if="detalle.versiones?.length > 1">
        <div class="card-title">Versiones del presupuesto</div>
        <p class="ayuda">
          En obra pública el presupuesto cambia: una redeterminación, un adicional, un replanteo.
          Las versiones viejas quedan porque son <strong>contra las que se venía midiendo</strong>:
          un desvío explicado por una redeterminación no es un descontrol.
        </p>
        <div class="tabla-scroll" style="margin-top:10px;">
          <table class="tabla">
            <thead>
              <tr><th>Versión</th><th>Motivo</th><th>Desde</th><th>Detalle</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="v in detalle.versiones" :key="v.id" :class="{ vigente: v.vigente }">
                <td>{{ v.version }}</td>
                <td>{{ v.motivo_nombre }}</td>
                <td>{{ formatFecha(v.vigente_desde) }}</td>
                <td>{{ v.descripcion || '—' }}</td>
                <td>
                  <span v-if="v.vigente" class="chip en_linea">vigente</span>
                  <button v-else-if="authStore.canModify" class="btn-action btn-sm"
                          @click="activar(v)">Volver a esta</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- ═══ Editor ═══ -->
    <div v-if="editor" class="modal-overlay" @click.self="editor = false">
      <div class="modal-box" style="max-width:620px;">
        <div class="modal-header">
          <h3>{{ detalle?.presupuesto ? "Nueva versión del presupuesto" : "Cargar el presupuesto" }}</h3>
          <button @click="editor = false" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <p v-if="detalle?.presupuesto" class="ayuda" style="margin-top:0;">
            La versión {{ detalle.presupuesto.version }} <strong>no se pisa</strong>: queda guardada.
          </p>
          <div class="fila">
            <div class="form-group">
              <label>¿Por qué? *</label>
              <select v-model="form.motivo">
                <option v-for="m in detalle?.catalogo?.motivos || []" :key="m.id" :value="m.id">
                  {{ m.nombre }}
                </option>
              </select>
            </div>
            <div class="form-group">
              <label>Vigente desde *</label>
              <input type="date" v-model="form.vigente_desde" />
            </div>
          </div>
          <div class="form-group">
            <label>Detalle</label>
            <input type="text" v-model="form.descripcion" placeholder="Ej: redeterminación de junio" />
          </div>

          <div class="editor-items">
            <div v-for="t in detalle?.catalogo?.tipos || []" :key="t.id" class="editor-fila">
              <label>{{ t.nombre }}</label>
              <input type="number" v-model="form.montos[t.id]" step="0.01" min="0" placeholder="0" />
            </div>
          </div>
          <div class="editor-total">
            Total presupuestado: <strong>${{ fmt(totalForm) }}</strong>
          </div>

          <button class="btn-action" style="width:100%; margin-top:14px;"
                  @click="guardar" :disabled="cargando || totalForm <= 0">
            <i class="fas fa-save"></i> Guardar
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { formatFecha, hoyArgentina } from "../utils/fechas.js";

export default {
  name: "PresupuestoView",
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      informe: null,
      detalle: null,
      obraId: "",
      hasta: "",
      editor: false,
      form: { motivo: "original", vigente_desde: hoyArgentina(), descripcion: "", montos: {} },
      cargando: false,
    };
  },
  computed: {
    obras() { return this.informe?.obras || []; },
    totalForm() {
      return Object.values(this.form.montos || {}).reduce((s, v) => s + (Number(v) || 0), 0);
    },
  },
  methods: {
    formatFecha,
    fmt(v) { return v === null || v === undefined ? "—" : Number(v).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    etiquetaEstado(e) {
      return {
        en_linea: "en línea", aviso: "atención", grave: "se va",
        excedido: "excedido", adelantado: "adelantado", sin_datos: "sin avance",
      }[e] || e;
    },
    nombreMotivo(m) {
      return (this.detalle?.catalogo?.motivos || []).find((x) => x.id === m)?.nombre || m;
    },
    // El rubro que peor está, para la chapita del listado.
    peor(o) {
      const orden = { excedido: 4, grave: 3, aviso: 2, adelantado: 1 };
      return (o.alertas || []).slice().sort((a, b) => (orden[b.estado] || 0) - (orden[a.estado] || 0))[0];
    },

    async cargarInforme() {
      this.cargando = true;
      try {
        const q = this.hasta ? `?hasta=${this.hasta}` : "";
        this.informe = (await api.get(`/presupuesto${q}`)).data;
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo armar el informe");
      } finally { this.cargando = false; }
    },
    async cargarDetalle() {
      if (!this.obraId) { this.detalle = null; return; }
      this.cargando = true;
      try {
        const q = this.hasta ? `?hasta=${this.hasta}` : "";
        this.detalle = (await api.get(`/presupuesto/${this.obraId}${q}`)).data;
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo traer el presupuesto");
        this.detalle = null;
      } finally { this.cargando = false; }
    },
    async recargar() {
      await Promise.all([this.cargarInforme(), this.cargarDetalle()]);
    },
    abrir(id) { this.obraId = id; this.cargarDetalle(); },

    abrirEditor() {
      // Arranca con los montos de la versión vigente: una redeterminación es
      // casi siempre la misma estructura con otros números.
      const montos = {};
      for (const t of this.detalle?.catalogo?.tipos || []) {
        const l = (this.detalle?.por_tipo || []).find((x) => x.clave === t.id);
        montos[t.id] = l?.presupuestado || "";
      }
      this.form = {
        motivo: this.detalle?.presupuesto ? "redeterminacion" : "original",
        vigente_desde: hoyArgentina(),
        descripcion: "",
        montos,
      };
      this.editor = true;
    },
    async guardar() {
      const items = Object.entries(this.form.montos)
        .filter(([, v]) => Number(v) > 0)
        .map(([tipo, monto]) => ({ tipo, monto: Number(monto) }));

      if (!items.length) {
        this.toast.error("Cargá al menos un rubro con monto.");
        return;
      }
      this.cargando = true;
      try {
        const d = (await api.post(`/presupuesto/${this.obraId}`, {
          motivo: this.form.motivo,
          vigente_desde: this.form.vigente_desde,
          descripcion: this.form.descripcion,
          items,
        })).data;
        this.toast.success(`Presupuesto guardado (versión ${d.version})`);
        if (d.nota) this.toast.info(d.nota, { timeout: 10000 });
        this.editor = false;
        await this.recargar();
      } catch (e) {
        const err = e.response?.data;
        this.toast.error(err?.message || err?.error || "No se pudo guardar");
        for (const x of err?.errores || []) this.toast.warning(x);
      } finally { this.cargando = false; }
    },
    async activar(v) {
      if (!confirm(`¿Volver a la versión ${v.version}? El informe va a comparar contra ella.`)) return;
      try {
        await api.post(`/presupuesto/versiones/${v.id}/activar`);
        this.toast.success(`Ahora rige la versión ${v.version}`);
        await this.recargar();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo activar");
      }
    },
  },
  mounted() { this.cargarInforme(); },
};
</script>

<style scoped>
.ayuda { margin: 10px 0 0; font-size: 0.88rem; color: var(--color-text-muted); line-height: 1.55; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; padding: 10px 0; }
.der { text-align: right; }
.rojo { color: #eb6834; }
.verde { color: #1a7f4b; }
.sin-dato { color: var(--color-text-muted); }
.sep { color: var(--color-text-muted); }

.avisos { border-left: 4px solid #f59e0b; }
.avisos ul { margin: 6px 0 0 18px; font-size: 0.88rem; line-height: 1.6; }

.fila-form { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; }
.fila-form label { display: flex; gap: 8px; align-items: center; font-size: 0.9rem; }

.cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
.cifra { padding: 12px; border: 1px solid var(--color-border); border-radius: 8px;
         display: flex; flex-direction: column; gap: 3px; }
.cifra .et { font-size: 0.78rem; text-transform: uppercase; color: #666; }
.cifra strong { font-size: 1.15rem; }
.cifra .pie { font-size: 0.76rem; color: #888; }

.proyecciones { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
.proy { padding: 14px; border-radius: 10px; background: var(--color-surface-alt, #f7f7f9);
        display: flex; flex-direction: column; gap: 4px; }
.proy.destacada { background: #eaf3fd; }
.proy.dif { background: #fdf6ea; }
.proy .et { font-size: 0.78rem; text-transform: uppercase; color: #555; }
.proy strong { font-size: 1.3rem; }
.proy .pie { font-size: 0.8rem; color: #666; }

.nota { margin: 12px 0 0; font-size: 0.84rem; color: var(--color-text-muted); line-height: 1.55;
        border-top: 1px dashed var(--color-border); padding-top: 10px; }
.nota.alerta { color: #b45309; border-top: none; padding-top: 0; }
.pie-informe { margin-top: 12px; font-size: 0.83rem; color: var(--color-text-muted); line-height: 1.55; }

.obra { padding: 14px 0; border-bottom: 1px solid var(--color-border); }
.obra:last-child { border-bottom: none; }
.obra-cab { display: flex; justify-content: space-between; align-items: center;
            cursor: pointer; gap: 10px; flex-wrap: wrap; }
.obra-izq { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.obra-nombre { font-weight: 600; }
.obra-der { font-size: 0.85rem; color: var(--color-text-muted); }
.obra-cifras { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 8px; font-size: 0.85rem; }

/* Las dos barras juntas: que se despeguen es lo que hay que ver */
.barras { margin: 10px 0 4px; display: flex; flex-direction: column; gap: 4px; }
.barra-fila { display: flex; align-items: center; gap: 8px; }
.barra-et { font-size: 0.72rem; color: var(--color-text-muted); width: 42px; }
.barra { flex: 1; height: 9px; background: #eee; border-radius: 5px; overflow: hidden; }
.barra-llena { height: 100%; border-radius: 5px; }
.barra-llena.plata { background: #eb6834; }
.barra-llena.obra-b { background: #2a78d6; }
.barra-num { font-size: 0.72rem; color: var(--color-text-muted); width: 46px; text-align: right; }

.chip { padding: 2px 9px; border-radius: 999px; font-size: 0.75rem; white-space: nowrap; }
.chip.en_linea { background: #eafdf0; color: #1a7f4b; }
.chip.aviso { background: #fef3c7; color: #92400e; }
.chip.grave { background: #fdf0ea; color: #b5471c; }
.chip.excedido { background: #fee2e2; color: #991b1b; }
.chip.adelantado { background: #eaf3fd; color: #1c5ba8; }
.chip.sin_datos, .chip.sin { background: #eee; color: #555; }

.tabla-scroll { overflow-x: auto; }
.tabla { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
.tabla th, .tabla td { padding: 7px 9px; border-bottom: 1px solid var(--color-border); text-align: left; }
.tabla th { font-size: 0.78rem; text-transform: uppercase; color: #666; }
.tabla tr.ojo { background: #fff8f5; }
.tabla tr.total-fila td { border-top: 2px solid var(--color-border); }
.tabla tr.vigente { background: #f5faf7; }
.version { font-size: 0.78rem; font-weight: 400; color: var(--color-text-muted); }

.explicaciones { margin: 12px 0 0 18px; font-size: 0.86rem; line-height: 1.6; }
.explicaciones li.grave, .explicaciones li.excedido { color: #b5471c; }
.explicaciones li.aviso { color: #92400e; }
.explicaciones li.adelantado { color: #1c5ba8; }

.editor-items { margin-top: 14px; display: flex; flex-direction: column; gap: 8px; }
.editor-fila { display: flex; align-items: center; gap: 10px; }
.editor-fila label { flex: 1; font-size: 0.9rem; }
.editor-fila input { width: 170px; }
.editor-total { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--color-border);
                text-align: right; font-size: 0.95rem; }
.btn-sm { padding: 4px 10px; font-size: 0.8rem; }
</style>
