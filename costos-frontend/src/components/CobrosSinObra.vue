<template>
  <!-- Cobros de certificados que entraron sin saber de qué obra son: la
       contadora los ve en el extracto antes de tener el detalle. Se registran
       acá (ya son plata que entró) y se imputan cuando llega el dato. -->
  <div class="card csi">
    <div class="csi-encabezado">
      <div>
        <div class="card-title" style="margin:0;">🏦 Cobros sin obra asignada</div>
        <p class="csi-ayuda">
          Lo que entró al banco y todavía no se sabe de qué obra es: un certificado, un anticipo o un fondo de reparo.
          Cuenta en la caja desde el día que entró; cuando llega el dato se <strong>imputa</strong> a la obra.
        </p>
      </div>
      <button v-if="canModify" class="btn-action" @click="abrirAlta()">
        <i class="fas fa-plus"></i> Registrar cobro sin obra
      </button>
    </div>

    <div v-if="cargando" class="csi-vacio">Cargando...</div>
    <template v-else>
      <div v-if="pendientes" class="csi-aviso">
        <strong>${{ fmt(sinImputar) }}</strong> sin imputar en {{ pendientes }} cobro(s).
      </div>
      <div v-if="!cobros.length" class="csi-vacio">
        {{ verTodos ? 'Todavía no se registró ningún cobro sin obra.' : 'No hay cobros esperando el dato de la obra.' }}
      </div>

      <div v-for="c in cobros" :key="c.id" :class="['csi-cobro', { completo: c.saldo <= 0.005 }]">
        <div class="csi-linea">
          <div class="csi-quien">
            <span class="csi-fecha">{{ formatFecha(c.fecha) }}</span>
            <strong>{{ c.pagador || 'Cobro de certificado' }}</strong>
            <small v-if="c.referencia">ref. {{ c.referencia }}</small>
            <small v-if="c.observaciones" class="csi-obs">{{ c.observaciones }}</small>
          </div>
          <div class="csi-num">
            <span class="csi-rotulo">Entró</span>
            <span>${{ fmt(c.importe) }}</span>
          </div>
          <div class="csi-num">
            <span class="csi-rotulo">Sin imputar</span>
            <span :class="c.saldo > 0.005 ? 'csi-falta' : 'csi-listo'">{{ c.saldo > 0.005 ? '$' + fmt(c.saldo) : 'Imputado ✓' }}</span>
          </div>
          <div v-if="canModify" class="csi-acciones">
            <button v-if="c.saldo > 0.005" class="btn-action csi-imputar" @click="abrirImputar(c)">Imputar a obra</button>
            <button class="csi-icono" title="Corregir el cobro" @click="abrirEdicion(c)">✏️</button>
            <button v-if="!c.imputaciones.length" class="csi-icono" title="Borrar el cobro" @click="borrar(c)">🗑</button>
          </div>
        </div>
        <div v-if="c.imputaciones.length" class="csi-chips">
          <span v-for="i in c.imputaciones" :key="i.tipo + i.id" class="csi-chip">
            🏗 {{ i.obra || 'Obra borrada' }} · {{ i.tipo === 'anticipo' ? 'Anticipo' : i.devolucion_fondo_reparo ? (i.numero ? 'Fondo de reparo del cert. N° ' + i.numero : 'Fondo de reparo') : 'Cert. N° ' + i.numero }}
            <b>${{ fmt(i.monto) }}</b>
            <button v-if="canModify" title="Deshacer esta imputación: el importe vuelve a quedar sin imputar"
              @click="desimputar(c, i)">✕</button>
          </span>
        </div>
      </div>

      <label class="csi-ver-todos">
        <input type="checkbox" v-model="verTodos" @change="cargar" /> Ver también los ya imputados
      </label>
    </template>

    <!-- Alta / corrección del cobro -->
    <div v-if="form" class="modal-overlay csi-modal" @click.self="form = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>{{ form.id ? 'Corregir el cobro' : form.fondoReparo ? 'Fondo de reparo sin obra asignada' : 'Registrar un cobro sin obra asignada' }}</h3>
          <button class="modal-close" @click="form = null">✕</button>
        </div>
        <div class="modal-body">
          <div class="csi-grid">
            <div class="form-group">
              <label>Fecha en que entró</label>
              <input type="date" v-model="form.fecha" :max="hoy" :disabled="form.bloqueaFecha" />
            </div>
            <div class="form-group">
              <label>Importe</label>
              <input type="number" step="0.01" min="0" v-model="form.importe" placeholder="0,00" />
            </div>
          </div>
          <small v-if="form.bloqueaFecha" class="csi-nota">Ya tiene imputaciones: para cambiar la fecha, primero hay que deshacerlas.</small>
          <div class="form-group">
            <label>Quién pagó</label>
            <input v-model="form.pagador" maxlength="150" placeholder="Ej.: Gobierno de Santiago del Estero" list="csi-pagadores" />
            <datalist id="csi-pagadores">
              <option v-for="p in pagadoresConocidos" :key="p" :value="p" />
            </datalist>
          </div>
          <div class="form-group">
            <label>Referencia del extracto (opcional)</label>
            <input v-model="form.referencia" maxlength="120" placeholder="N° de transferencia u orden de pago" />
          </div>
          <div class="form-group">
            <label>Observaciones (opcional)</label>
            <textarea v-model="form.observaciones" rows="2"></textarea>
          </div>
          <p v-if="form.fondoReparo" class="csi-nota">
            La devolución del fondo de reparo entra a la caja en esta fecha, como cobro sin obra asignada. Cuando sepas de qué
            obra es, tocá <b>Imputar a obra</b> y elegí <b>Un fondo de reparo</b>: pasa a la obra sin cambiar la caja.
          </p>
          <p v-else class="csi-nota">Entra a la caja en esta fecha como "certificados cobrados · sin obra asignada". Imputarlo después no cambia la caja: solo dice de qué obra era.</p>
          <button class="btn-action" style="width:100%;" :disabled="guardando" @click="guardar">
            {{ guardando ? 'Guardando...' : (form.id ? 'Guardar cambios' : 'Registrar cobro') }}
          </button>
        </div>
      </div>
    </div>

    <!-- Imputar: repartir el cobro entre certificados y anticipos -->
    <div v-if="imputando" class="modal-overlay csi-modal" @click.self="imputando = null">
      <div class="modal-box csi-box-ancho">
        <div class="modal-header">
          <h3>Imputar el cobro del {{ formatFecha(imputando.fecha) }}</h3>
          <button class="modal-close" @click="imputando = null">✕</button>
        </div>
        <div class="modal-body">
          <p class="csi-nota" style="margin-top:0;">
            {{ imputando.pagador || 'Cobro' }}: entraron <b>${{ fmt(imputando.importe) }}</b>, quedan
            <b>${{ fmt(imputando.saldo) }}</b> sin imputar. Si pagó varios certificados, se agrega una parte por cada uno.
          </p>

          <div v-for="(p, k) in partes" :key="k" class="csi-parte">
            <div class="csi-parte-tit">
              <span>Parte {{ k + 1 }}</span>
              <button v-if="partes.length > 1" class="csi-icono" title="Sacar esta parte" @click="partes.splice(k, 1)">✕</button>
            </div>
            <div class="csi-grid">
              <div class="form-group">
                <label>Obra</label>
                <select v-model="p.obra_id" @change="alCambiarObra(p)">
                  <option value="">Elegir...</option>
                  <option v-for="o in obras" :key="o.id" :value="String(o.id)">{{ o.nombre }}</option>
                </select>
              </div>
              <div class="form-group">
                <label>Es</label>
                <select v-model="p.tipo" @change="alCambiarTipo(p)">
                  <option value="certificado_existente">Un certificado ya cargado</option>
                  <option value="certificado_nuevo">Un certificado nuevo</option>
                  <option value="anticipo">El anticipo</option>
                  <option value="fondo_reparo">Un fondo de reparo (devolución)</option>
                </select>
              </div>
            </div>

            <template v-if="p.tipo === 'certificado_existente'">
              <div class="form-group">
                <label>Certificado</label>
                <select v-model="p.certificado_id" :disabled="!p.obra_id">
                  <option value="">{{ !p.obra_id ? 'Primero la obra' : (presentadosDe(p.obra_id).length ? 'Elegir...' : 'No hay certificados presentados sin cobrar') }}</option>
                  <option v-for="ct in presentadosDe(p.obra_id)" :key="ct.id" :value="String(ct.id)"
                    :disabled="usadoEnOtra(ct.id, k)">
                    {{ ct.tipo === 'devolucion_fondo_reparo' ? (ct.numero ? 'Fondo de reparo del cert. N° ' + ct.numero : 'Fondo de reparo') : 'N° ' + ct.numero }} · presentado {{ formatFecha(ct.fecha_presentacion) }} · ${{ fmt(ct.monto) }}
                  </option>
                </select>
                <small v-if="p.obra_id && !presentadosDe(p.obra_id).length" class="csi-nota">
                  Solo aparecen los presentados antes del cobro y sin cobrar. Si no está cargado, elegí "Un certificado nuevo".
                </small>
              </div>
            </template>
            <div v-else class="csi-grid">
              <div v-if="p.tipo === 'certificado_nuevo'" class="form-group">
                <label>N° de certificado</label>
                <input v-model="p.numero" maxlength="40" />
              </div>
              <!-- Del fondo de reparo casi nunca se sabe de qué certificado es: va sin él. -->
              <div v-if="p.tipo === 'fondo_reparo'" class="form-group">
                <label>De qué certificado (opcional)</label>
                <select v-model="p.certificado_origen_id" :disabled="!p.obra_id">
                  <option value="">{{ p.obra_id ? 'No sé de cuál es' : 'Primero la obra' }}</option>
                  <option v-for="ct in certificadosDeObra(p.obra_id)" :key="ct.id" :value="String(ct.id)">
                    N° {{ ct.numero }} · presentado {{ formatFecha(ct.fecha_presentacion) }}
                  </option>
                </select>
              </div>
              <div class="form-group">
                <label>Monto</label>
                <input type="number" step="0.01" min="0" v-model="p.monto" />
              </div>
              <div v-if="p.tipo === 'certificado_nuevo' || p.tipo === 'fondo_reparo'" class="form-group">
                <label>Presentado el (opcional)</label>
                <input type="date" v-model="p.fecha_presentacion" :max="imputando.fecha" />
              </div>
            </div>
          </div>

          <button class="btn-action csi-otra" @click="agregarParte">+ Otra parte</button>

          <div :class="['csi-resto', { pasa: restante < -0.01 }]">
            <span>Se imputan <b>${{ fmt(totalPartes) }}</b></span>
            <span v-if="restante < -0.01">Se pasa por ${{ fmt(-restante) }}: no puede ser más de lo que queda sin imputar.</span>
            <span v-else-if="restante > 0.01">Quedan ${{ fmt(restante) }} sin imputar (se puede imputar después).</span>
            <span v-else>Queda todo imputado.</span>
          </div>
          <button class="btn-action" style="width:100%;" :disabled="guardando || restante < -0.01" @click="confirmarImputacion">
            {{ guardando ? 'Imputando...' : 'Imputar' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { cargarCobro } from "../utils/cobroRepetido.js";
import { useToast } from "vue-toastification";
import { formatFecha } from "../utils/fechas.js";

const parteVacia = (monto = "", tipo = "certificado_existente") => ({
  tipo, obra_id: "", certificado_id: "", certificado_origen_id: "", numero: "", monto, fecha_presentacion: "",
});
// Un cobro registrado como fondo de reparo: al imputarlo, ya se propone eso.
const esDeFondoDeReparo = (c) => /fondo de reparo/i.test(c?.observaciones || "");

export default {
  name: "CobrosSinObra",
  props: {
    obras: { type: Array, default: () => [] },
    canModify: { type: Boolean, default: false },
  },
  emits: ["cambio"],
  setup() { return { toast: useToast() }; },
  data() {
    return {
      cobros: [], sinImputar: 0, pendientes: 0, verTodos: false, cargando: false, guardando: false,
      form: null, imputando: null, partes: [], certificadosDe: {},
    };
  },
  computed: {
    hoy() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    },
    pagadoresConocidos() {
      return [...new Set(this.cobros.map((c) => c.pagador).filter(Boolean))];
    },
    totalPartes() {
      return Math.round(this.partes.reduce((s, p) => s + this.montoDe(p), 0) * 100) / 100;
    },
    restante() { return this.imputando ? Math.round((this.imputando.saldo - this.totalPartes) * 100) / 100 : 0; },
  },
  methods: {
    formatFecha,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    async cargar() {
      this.cargando = true;
      try {
        const { data } = await api.get("/cobros-sin-imputar", { params: { estado: this.verTodos ? "todos" : "pendientes" } });
        this.cobros = data.cobros || [];
        this.sinImputar = data.sin_imputar || 0;
        this.pendientes = data.pendientes || 0;
      } catch { this.cobros = []; } finally { this.cargando = false; }
    },
    // { fondoReparo: true }: desde "Fondo de reparo → Todavía no sé de qué obra es".
    abrirAlta({ fondoReparo = false } = {}) {
      this.form = {
        id: null, fecha: this.hoy, importe: "", pagador: "", referencia: "", bloqueaFecha: false, fondoReparo,
        observaciones: fondoReparo ? "Devolución del fondo de reparo" : "",
      };
    },
    abrirEdicion(c) {
      this.form = {
        id: c.id, fecha: c.fecha, importe: c.importe, pagador: c.pagador || "", referencia: c.referencia || "",
        observaciones: c.observaciones || "", bloqueaFecha: c.imputaciones.length > 0,
      };
    },
    async guardar() {
      const f = this.form;
      if (!f.fecha || !(Number(f.importe) > 0)) { this.toast.warning("Completá la fecha y el importe que entró."); return; }
      this.guardando = true;
      try {
        const datos = { fecha: f.fecha, importe: f.importe, pagador: f.pagador, referencia: f.referencia, observaciones: f.observaciones };
        if (f.id) await api.put(`/cobros-sin-imputar/${f.id}`, datos);
        else if (!(await cargarCobro("/cobros-sin-imputar", datos))) return;
        this.toast.success(f.id ? "Cobro corregido" : "Cobro registrado: ya cuenta en la caja");
        this.form = null;
        await this.cargar();
        this.$emit("cambio");
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo guardar el cobro");
      } finally { this.guardando = false; }
    },
    async borrar(c) {
      if (!confirm(`¿Borrar el cobro de $${this.fmt(c.importe)} del ${formatFecha(c.fecha)}? Sale de la caja.`)) return;
      try {
        await api.delete(`/cobros-sin-imputar/${c.id}`);
        this.toast.success("Cobro borrado");
        await this.cargar();
        this.$emit("cambio");
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo borrar el cobro"); }
    },
    async desimputar(c, i) {
      const que = i.tipo === "anticipo" ? `el anticipo de ${i.obra}`
        : i.devolucion_fondo_reparo ? `el fondo de reparo${i.numero ? ` del certificado N° ${i.numero}` : ""} de ${i.obra}`
        : `el certificado N° ${i.numero} de ${i.obra}`;
      const consecuencia = i.tipo === "anticipo" ? "El anticipo se borra"
        : i.devolucion_fondo_reparo ? "El fondo de reparo queda en la obra sin cobrar (si no va, se borra desde la obra)"
        : "El certificado vuelve a quedar presentado, sin cobrar";
      if (!confirm(`¿Deshacer la imputación a ${que}? ${consecuencia} y los $${this.fmt(i.monto)} vuelven a quedar sin imputar.`)) return;
      try {
        await api.post(`/cobros-sin-imputar/${c.id}/desimputar`, { tipo: i.tipo, id: i.id });
        this.toast.success("Imputación deshecha");
        await this.cargar();
        this.$emit("cambio");
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo deshacer la imputación"); }
    },

    // ── Imputar ──
    abrirImputar(c) {
      this.imputando = c;
      this.partes = [esDeFondoDeReparo(c) ? parteVacia(c.saldo, "fondo_reparo") : parteVacia()];
      this.certificadosDe = {};
    },
    async alCambiarObra(p) {
      p.certificado_id = "";
      p.certificado_origen_id = "";
      if (!p.obra_id || this.certificadosDe[p.obra_id]) return;
      try {
        const lista = (await api.get("/certificados", { params: { obra_id: p.obra_id } })).data || [];
        this.certificadosDe = { ...this.certificadosDe, [p.obra_id]: lista };
      } catch { this.certificadosDe = { ...this.certificadosDe, [p.obra_id]: [] }; }
    },
    alCambiarTipo(p) {
      p.certificado_id = "";
      p.certificado_origen_id = "";
      // Lo nuevo arranca con lo que falta imputar: casi siempre es eso.
      if (p.tipo !== "certificado_existente" && !p.monto) p.monto = Math.max(0, this.restante) || "";
    },
    // Solo los presentados antes del cobro y sin cobrar: los demás el servidor los rechaza.
    presentadosDe(obraId) {
      return (this.certificadosDe[obraId] || [])
        .filter((c) => c.estado !== "cobrado" && String(c.fecha_presentacion).slice(0, 10) <= this.imputando.fecha);
    },
    // De qué certificado puede ser un fondo de reparo: los de la obra (no otro fondo de reparo).
    certificadosDeObra(obraId) {
      return (this.certificadosDe[obraId] || []).filter((c) => c.tipo !== "devolucion_fondo_reparo");
    },
    usadoEnOtra(certId, k) {
      return this.partes.some((p, j) => j !== k && p.tipo === "certificado_existente" && Number(p.certificado_id) === certId);
    },
    montoDe(p) {
      if (p.tipo === "certificado_existente") {
        const c = (this.certificadosDe[p.obra_id] || []).find((x) => x.id === Number(p.certificado_id));
        return c ? Number(c.monto) : 0;
      }
      return Number(p.monto) || 0;
    },
    agregarParte() {
      this.partes.push(parteVacia(this.restante > 0.01 ? this.restante : ""));
    },
    async confirmarImputacion() {
      for (const [k, p] of this.partes.entries()) {
        const n = `Parte ${k + 1}: `;
        if (!p.obra_id) { this.toast.warning(`${n}falta la obra.`); return; }
        if (p.tipo === "certificado_existente" && !p.certificado_id) { this.toast.warning(`${n}falta elegir el certificado.`); return; }
        if (p.tipo === "certificado_nuevo" && !String(p.numero).trim()) { this.toast.warning(`${n}falta el número de certificado.`); return; }
        if (p.tipo !== "certificado_existente" && !(Number(p.monto) > 0)) { this.toast.warning(`${n}falta el monto.`); return; }
      }
      this.guardando = true;
      try {
        const imputaciones = this.partes.map((p) => ({
          tipo: p.tipo, obra_id: Number(p.obra_id),
          certificado_id: p.certificado_id ? Number(p.certificado_id) : undefined,
          numero: p.tipo === "certificado_nuevo" ? p.numero || undefined : undefined,
          monto: p.tipo === "certificado_existente" ? undefined : Number(p.monto),
          fecha_presentacion: p.fecha_presentacion || undefined,
          certificado_origen_id: p.tipo === "fondo_reparo" && p.certificado_origen_id ? Number(p.certificado_origen_id) : undefined,
        }));
        await api.post(`/cobros-sin-imputar/${this.imputando.id}/imputar`, { imputaciones });
        this.toast.success("Cobro imputado: ya figura en la obra");
        this.imputando = null;
        await this.cargar();
        this.$emit("cambio");
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo imputar el cobro");
      } finally { this.guardando = false; }
    },
  },
  watch: {
    // Desde el menú se puede llegar estando ya en Ingresos: la pantalla no se rearma.
    "$route.query.alta"(v) { if (v === "cobro" && this.canModify) this.abrirAlta(); },
  },
  async mounted() {
    await this.cargar();
    // Ingresos → Cobro sin obra asignada abre el formulario directo.
    if (this.$route?.query?.alta === "cobro" && this.canModify) this.abrirAlta();
  },
};
</script>

<style scoped>
.csi { margin-bottom: 14px; }
.csi-encabezado { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.csi-ayuda { color: var(--color-text-muted); font-size: 0.88rem; margin: 6px 0 0; max-width: 720px; }
.csi-vacio { color: var(--color-text-muted); font-size: 0.9rem; padding: 10px 0 2px; }
.csi-aviso { margin: 12px 0 4px; padding: 8px 12px; border-radius: 8px; background: rgba(180, 83, 9, 0.1); color: #92400e; font-size: 0.9rem; }
.csi-cobro { border: 1.5px solid var(--color-surface-2); border-radius: 10px; padding: 10px 12px; margin-top: 10px; }
.csi-cobro.completo { opacity: 0.75; }
.csi-linea { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; }
.csi-quien { flex: 1 1 260px; min-width: 0; display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
.csi-fecha { font-variant-numeric: tabular-nums; color: var(--color-text-muted); font-size: 0.85rem; }
.csi-quien small { color: var(--color-text-muted); font-size: 0.8rem; }
.csi-obs { flex-basis: 100%; }
.csi-num { display: flex; flex-direction: column; align-items: flex-end; font-variant-numeric: tabular-nums; font-weight: 700; min-width: 130px; }
.csi-rotulo { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--color-text-muted); font-weight: 600; }
.csi-falta { color: #b45309; }
.csi-listo { color: #15803d; }
.csi-acciones { display: flex; gap: 6px; align-items: center; }
.csi-imputar { padding: 6px 12px; font-size: 0.85rem; }
.csi-icono { background: none; border: none; cursor: pointer; font-size: 1rem; padding: 2px 4px; }
.csi-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.csi-chip { display: inline-flex; align-items: center; gap: 6px; padding: 3px 4px 3px 10px; border-radius: 14px; background: rgba(21, 128, 61, 0.1); color: #166534; font-size: 0.8rem; }
.csi-chip b { font-variant-numeric: tabular-nums; }
.csi-chip button { background: none; border: none; cursor: pointer; color: #166534; font-size: 0.8rem; padding: 0 6px; border-radius: 10px; }
.csi-chip button:hover { background: rgba(21, 128, 61, 0.18); }
.csi-ver-todos { display: inline-flex; gap: 6px; align-items: center; margin-top: 12px; font-size: 0.85rem; color: var(--color-text-muted); cursor: pointer; }
.csi-ver-todos input { width: auto; }
.csi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 0 12px; }
.csi-nota { display: block; color: var(--color-text-muted); font-size: 0.8rem; margin: 4px 0 12px; }
.csi-parte { border: 1.5px solid var(--color-surface-2); border-radius: 10px; padding: 8px 12px 2px; margin-bottom: 10px; }
.csi-parte-tit { display: flex; justify-content: space-between; align-items: center; font-weight: 700; font-size: 0.85rem; color: var(--color-accent); margin-bottom: 4px; }
.csi-otra { background: #6b7280; padding: 6px 12px; font-size: 0.85rem; }
.csi-resto { display: flex; flex-direction: column; gap: 2px; margin: 12px 0; padding: 8px 12px; border-radius: 8px; background: var(--color-accent-dim); font-size: 0.88rem; }
.csi-resto.pasa { background: rgba(220, 38, 38, 0.1); color: #b91c1c; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb),0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 480px; max-height: 88vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb),0.2); }
.csi-box-ancho { max-width: 620px; }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
.modal-body { padding: 18px 20px; }
</style>
