<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;">🕓 Registro de cambios</div>
      <p class="ayuda">
        Cada alta, corrección o borrado del sistema queda anotado: <strong>quién</strong> lo hizo,
        <strong>cuándo</strong>, <strong>desde dónde</strong> y <strong>qué decía antes</strong>.
        Para corregir, anular o borrar hay que escribir <strong>el motivo</strong>, y se ve acá.
        Lo que se hizo junto (guardar un gasto con sus cheques) se ve como una sola operación.
        El registro no se puede corregir ni borrar. Lo de antes de que existiera no aparece.
      </p>
      <p class="ayuda">
        <span class="origen o-pantalla">Pantalla</span> lo hizo una persona desde el sistema ·
        <span class="origen o-programa">Programa</span> se hizo con un programa que usa el usuario de alguien, sin la pantalla ·
        <span class="origen o-directo">Directo a la base</span> un programa conectado a la base, sin usuario.
      </p>
    </div>

    <div class="card">
      <div v-if="historialDe" class="historial">
        Historial de <strong>{{ historialDe }}</strong>
        <button class="btn-sm" @click="verTodo">Ver todo el registro</button>
      </div>

      <div class="filtros">
        <label>Desde <input type="date" v-model="f.desde" @change="buscar(1)" /></label>
        <label>Hasta <input type="date" v-model="f.hasta" @change="buscar(1)" /></label>
        <label>Quién
          <select v-model="f.usuario_id" @change="buscar(1)">
            <option value="">Todos</option>
            <option v-for="u in opciones.usuarios" :key="u.id" :value="String(u.id)">{{ u.nombre }}</option>
            <option value="ninguno">Sin usuario (programas y tareas del sistema)</option>
          </select>
        </label>
        <label>Qué
          <select v-model="f.tabla" @change="buscar(1)">
            <option value="">Todo</option>
            <option v-for="t in opciones.tablas" :key="t.tabla" :value="t.tabla">{{ t.nombre }}</option>
          </select>
        </label>
        <label>Acción
          <select v-model="f.accion" @change="buscar(1)">
            <option value="">Todas</option>
            <option v-for="a in opciones.acciones" :key="a" :value="a">{{ ACCIONES[a] || a }}</option>
          </select>
        </label>
        <label>Desde dónde
          <select v-model="f.origen" @change="buscar(1)">
            <option value="">Todo</option>
            <option v-for="o in opciones.origenes" :key="o.id" :value="o.id">{{ o.nombre }}</option>
          </select>
        </label>
        <label class="buscar">Buscar
          <input v-model.trim="f.q" placeholder="proveedor, número, importe, motivo…" @keyup.enter="buscar(1)" />
        </label>
        <button class="btn-action" @click="buscar(1)"><i class="fas fa-search"></i> Buscar</button>
        <button class="btn-sm" @click="limpiar">Limpiar</button>
      </div>

      <p v-if="cargando" class="vacio">Cargando…</p>
      <p v-else-if="!operaciones.length" class="vacio">No hay cambios con estos filtros.</p>

      <div v-else class="lista">
        <div v-for="op in operaciones" :key="op.id" class="op" :class="{ abierta: abiertas[op.id] }">
          <div class="op-cabeza" @click="alternar(op.id)">
            <div class="op-quien">
              <span class="cuando">{{ fechaHora(op.fecha) }}</span>
              <strong>{{ op.usuario ? op.usuario.nombre : "Sin usuario" }}</strong>
              <span class="origen" :class="'o-' + op.origen" :title="op.origen_texto">{{ ORIGENES_CORTOS[op.origen] || op.origen_texto }}</span>
              <!-- Sin usuario, lo único que dice quién fue es el programa. -->
              <span v-if="op.origen === 'directo' && op.ruta" class="cuando">{{ op.ruta }}</span>
            </div>
            <div class="op-resumen">
              <span v-if="op.motivo" class="motivo"><i class="fas fa-comment-dots"></i> {{ op.motivo }}</span>
              <span v-for="c in op.cambios.slice(0, 3)" :key="c.id" class="linea">
                <span class="accion" :class="'a-' + c.accion">{{ ACCIONES[c.accion] || c.accion }}</span>
                {{ c.que }}<span v-if="c.registro_id"> #{{ c.registro_id }}</span><span v-if="c.descripcion" class="desc"> — {{ c.descripcion }}</span>
                <span v-if="c.accion === 'cambio' && c.cambios" class="campos"> · {{ resumenCampos(c.cambios) }}</span>
              </span>
              <span v-if="op.total > 3" class="mas">y {{ op.total - 3 }} {{ op.total - 3 === 1 ? "cambio más" : "cambios más" }}</span>
            </div>
            <i class="fas" :class="abiertas[op.id] ? 'fa-chevron-up' : 'fa-chevron-down'"></i>
          </div>

          <div v-if="abiertas[op.id]" class="op-detalle">
            <div v-for="c in op.cambios" :key="c.id" class="item">
              <div class="item-titulo">
                <span class="accion" :class="'a-' + c.accion">{{ ACCIONES[c.accion] || c.accion }}</span>
                {{ c.que }}
                <a v-if="c.registro_id" href="#" @click.prevent="verHistorial(c)" title="Ver todo lo que le pasó a este registro">#{{ c.registro_id }}</a>
                <span v-if="c.descripcion" class="desc"> — {{ c.descripcion }}</span>
              </div>
              <table v-if="esDiferencias(c)" class="tabla-campos">
                <thead><tr><th>Dato</th><th>Antes</th><th>Después</th></tr></thead>
                <tbody>
                  <tr v-for="(v, campo) in c.cambios" :key="campo">
                    <td>{{ etiqueta(campo) }}</td>
                    <td class="antes">{{ valor(campo, v[0]) }}</td>
                    <td class="despues">{{ valor(campo, v[1]) }}</td>
                  </tr>
                </tbody>
              </table>
              <table v-else-if="c.cambios" class="tabla-campos">
                <thead><tr><th>Dato</th><th>{{ c.accion === 'alta' ? 'Con qué se cargó' : 'Lo que tenía' }}</th></tr></thead>
                <tbody>
                  <template v-for="(v, campo) in c.cambios" :key="campo">
                    <tr v-if="campo !== 'id'">
                      <td>{{ etiqueta(campo) }}</td>
                      <td>{{ valor(campo, v) }}</td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
            <p v-if="op.total > op.cambios.length" class="vacio">
              Se muestran {{ op.cambios.length }} de {{ op.total }}. Para ver el resto, filtrá por qué o buscá el número.
            </p>
            <p class="tecnico">
              {{ op.origen_texto }}<span v-if="op.ruta"> · {{ op.ruta }}</span><span v-if="op.ip"> · IP {{ op.ip }}</span>
            </p>
          </div>
        </div>
      </div>

      <div class="paginas" v-if="pagina > 1 || hayMas">
        <button class="btn-sm" :disabled="pagina <= 1 || cargando" @click="buscar(pagina - 1)">← Más nuevos</button>
        <span>Página {{ pagina }}</span>
        <button class="btn-sm" :disabled="!hayMas || cargando" @click="buscar(pagina + 1)">Más viejos →</button>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";

const ACCIONES = {
  alta: "Cargó",
  cambio: "Corrigió",
  papelera: "Mandó a la papelera",
  restaurado: "Restauró",
  borrado: "Borró definitivamente",
  unificada: "Unificó",
};

const ORIGENES_CORTOS = {
  pantalla: "Pantalla",
  programa: "Programa",
  directo: "Directo a la base",
  automatico: "Automático",
  sistema: "Sistema",
  otra_empresa: "Empresa hermana",
  sin_usuario: "Sin usuario",
};

// Los nombres de los datos que más se leen. El resto se arma del nombre de la
// columna (monto_contado → "Monto contado").
const ETIQUETAS = {
  monto_total: "Monto total",
  nro_comprobante: "N° de comprobante",
  tipo_comprobante: "Tipo de comprobante",
  forma_pago: "Forma de pago",
  fecha_vencimiento: "Vencimiento",
  fecha_pago: "Fecha de débito",
  fecha_emision: "Fecha de emisión",
  fecha_cobro: "Fecha de cobro",
  fecha_presentacion: "Fecha de presentación",
  alicuota_iva: "Alícuota de IVA",
  iva: "IVA",
  cuit: "CUIT",
  creado_por_id: "Cargado por",
  editado_por_id: "Corregido por",
  eliminado_por_id: "Borrado por",
  actualizado_por_id: "Actualizado por",
  descripcion: "Descripción",
  numero: "Número",
  categoria: "Categoría",
  periodo: "Período",
  periodo_tipo: "Tipo de período",
  observaciones: "Observaciones",
  razon_social: "Razón social",
  monto_contado: "Pagado en el momento",
  medio_contado: "Medio del pago en el momento",
  no_gravado: "No gravado",
  neto_gravado: "Neto gravado",
  tipo_cambio: "Tipo de cambio",
  rubro_flujo_id: "Rubro (N°)",
  concepto_id: "Concepto (N°)",
  obra_id: "Obra (N°)",
  gasto_id: "Gasto (N°)",
  gasto_admin_id: "Gasto de oficina (N°)",
  pago_id: "Pago (N°)",
  cheque_id: "Cheque (N°)",
  cuenta_bancaria_id: "Cuenta bancaria (N°)",
};

// Los datos que son plata: se muestran con $ y decimales.
const ES_PLATA = /monto|importe|saldo|total|^iva$|neto|gravado|precio|capital|cobrado|devolucion|deduccion|subtotal/;
const EN_PESOS = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const filtrosVacios = () => ({ desde: "", hasta: "", usuario_id: "", tabla: "", registro_id: "", accion: "", origen: "", q: "" });

export default {
  name: "RegistroCambiosView",
  setup() { return { toast: useToast() }; },
  data() {
    return {
      ACCIONES, ORIGENES_CORTOS,
      f: filtrosVacios(),
      opciones: { usuarios: [], tablas: [], origenes: [], acciones: [], nombres: {} },
      operaciones: [], pagina: 1, hayMas: false, cargando: false, abiertas: {},
    };
  },
  computed: {
    historialDe() {
      if (!this.f.tabla || !this.f.registro_id) return "";
      const t = this.opciones.tablas.find((x) => x.tabla === this.f.tabla);
      return `${t ? t.nombre : this.f.tabla} #${this.f.registro_id}`;
    },
  },
  methods: {
    async cargarOpciones() {
      try {
        const { data } = await api.get("/registro-cambios/opciones");
        this.opciones = data;
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudieron leer los filtros.");
      }
    },
    async buscar(pagina = 1) {
      this.cargando = true;
      try {
        const params = Object.fromEntries(Object.entries(this.f).filter(([, v]) => v !== "" && v != null));
        const { data } = await api.get("/registro-cambios", { params: { ...params, pagina } });
        this.operaciones = data.operaciones || [];
        this.hayMas = !!data.hay_mas;
        this.pagina = pagina;
        // Una sola operación (el historial de un registro chico) se abre sola.
        this.abiertas = this.operaciones.length === 1 ? { [this.operaciones[0].id]: true } : {};
        // Los filtros quedan en la dirección, para pasarle a alguien lo que se
        // está mirando. Sin perder el modo de la pantalla dividida.
        const embebido = this.$route.query?.embebido;
        this.$router.replace({ query: { ...(embebido ? { embebido } : {}), ...params } }).catch(() => {});
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo leer el registro de cambios.");
      } finally {
        this.cargando = false;
      }
    },
    limpiar() {
      this.f = filtrosVacios();
      this.buscar(1);
    },
    verTodo() {
      this.f.tabla = "";
      this.f.registro_id = "";
      this.buscar(1);
    },
    verHistorial(c) {
      this.f = { ...filtrosVacios(), tabla: c.tabla, registro_id: c.registro_id };
      this.buscar(1);
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    alternar(id) {
      this.abiertas = { ...this.abiertas, [id]: !this.abiertas[id] };
    },
    esDiferencias(c) {
      const vals = Object.values(c.cambios || {});
      return c.accion === "cambio" && vals.length > 0 && vals.every((v) => Array.isArray(v) && v.length === 2);
    },
    resumenCampos(cambios) {
      const campos = Object.keys(cambios || {});
      const nombres = campos.slice(0, 3).map((k) => this.etiqueta(k).toLowerCase());
      return nombres.join(", ") + (campos.length > 3 ? ` y ${campos.length - 3} más` : "");
    },
    etiqueta(campo) {
      if (ETIQUETAS[campo]) return ETIQUETAS[campo];
      const t = String(campo).replace(/_id$/, " (N°)").replace(/_/g, " ");
      return t.charAt(0).toUpperCase() + t.slice(1);
    },
    valor(campo, v) {
      if (v === null || v === undefined || v === "") return "—";
      if (typeof v === "boolean") return v ? "Sí" : "No";
      if (/_por_id$|^usuario_id$/.test(campo) && this.opciones.nombres?.[v]) return this.opciones.nombres[v];
      if (typeof v === "number") {
        if (ES_PLATA.test(campo) && !/_id$/.test(campo)) return `$ ${EN_PESOS.format(v)}`;
        return String(v);
      }
      if (typeof v === "object") {
        const s = JSON.stringify(v);
        return s.length > 200 ? s.slice(0, 200) + "…" : s;
      }
      const s = String(v);
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.split("-").reverse().join("/");
      if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return this.fechaHora(s);
      return s;
    },
    fechaHora(v) {
      if (!v) return "—";
      return new Date(v).toLocaleString("es-AR", {
        timeZone: "America/Argentina/Buenos_Aires",
        day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
      });
    },
  },
  async mounted() {
    // Se puede llegar con un filtro puesto (?tabla=gastos&registro_id=123): el
    // historial de un registro desde su pantalla.
    const q = this.$route.query || {};
    for (const k of Object.keys(this.f)) if (q[k] != null) this.f[k] = String(q[k]);
    await this.cargarOpciones();
    await this.buscar(Number(q.pagina) || 1);
  },
};
</script>

<style scoped>
.ayuda { font-size: 0.87rem; color: var(--color-text-muted); margin: 8px 0 0; }
.historial { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; padding: 8px 10px;
  border-radius: 8px; background: var(--color-surface-2); font-size: 0.9rem; flex-wrap: wrap; }
.filtros { display: flex; align-items: flex-end; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; font-size: 0.85rem; }
.filtros label { display: flex; flex-direction: column; gap: 3px; color: var(--color-text-muted); }
.filtros input, .filtros select { min-width: 0; max-width: 220px; }
.filtros .buscar input { width: 200px; }
.vacio { color: var(--color-text-muted); text-align: center; padding: 18px; }
.lista { display: flex; flex-direction: column; gap: 8px; }
.op { border: 1px solid var(--color-accent-dim); border-radius: 10px; background: var(--color-surface); }
.op.abierta { border-color: var(--color-accent); }
.op-cabeza { display: grid; grid-template-columns: minmax(180px, 260px) 1fr auto; gap: 12px; align-items: start;
  padding: 10px 12px; cursor: pointer; }
.op-quien { display: flex; flex-direction: column; gap: 3px; font-size: 0.86rem; }
.cuando { color: var(--color-text-muted); font-size: 0.8rem; }
.op-resumen { display: flex; flex-direction: column; gap: 3px; font-size: 0.86rem; min-width: 0; }
.linea { overflow-wrap: anywhere; }
.desc { color: var(--color-text-muted); }
.campos { color: var(--color-text-muted); font-style: italic; }
.mas { color: var(--color-text-muted); font-size: 0.8rem; }
.motivo { display: block; font-size: 0.84rem; padding: 4px 8px; margin-bottom: 2px; border-radius: 6px;
  background: var(--color-surface-2); color: var(--color-text); font-style: italic; overflow-wrap: anywhere; }
.motivo i { color: var(--color-accent); font-style: normal; margin-right: 4px; }
.accion { display: inline-block; font-size: 0.72rem; font-weight: 600; padding: 1px 7px; border-radius: 6px;
  margin-right: 4px; background: var(--color-surface-2); color: var(--color-text); }
.a-alta { background: rgba(21, 128, 61, 0.12); color: var(--color-green); }
.a-cambio { background: rgba(59, 95, 204, 0.12); color: var(--color-blue); }
.a-papelera, .a-borrado { background: rgba(220, 38, 38, 0.12); color: var(--color-red); }
.a-restaurado { background: rgba(180, 83, 9, 0.12); color: var(--color-yellow); }
.origen { display: inline-block; align-self: flex-start; font-size: 0.72rem; font-weight: 600; padding: 1px 7px;
  border-radius: 999px; background: var(--color-surface-2); color: var(--color-text-muted); }
.o-pantalla { background: rgba(21, 128, 61, 0.12); color: var(--color-green); }
.o-programa { background: rgba(180, 83, 9, 0.15); color: var(--color-yellow); }
.o-directo { background: rgba(220, 38, 38, 0.12); color: var(--color-red); }
.o-otra_empresa { background: rgba(59, 95, 204, 0.12); color: var(--color-blue); }
.op-detalle { border-top: 1px solid var(--color-accent-dim); padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 12px; }
.item-titulo { font-size: 0.88rem; margin-bottom: 6px; overflow-wrap: anywhere; }
.item-titulo a { color: var(--color-accent); font-weight: 600; }
.tabla-campos { width: 100%; border-collapse: collapse; font-size: 0.84rem; }
.tabla-campos th, .tabla-campos td { padding: 5px 8px; border-bottom: 1px solid var(--color-accent-dim); text-align: left;
  vertical-align: top; overflow-wrap: anywhere; }
.tabla-campos th { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.4px; color: var(--color-text-muted); }
.tabla-campos td:first-child { width: 30%; color: var(--color-text-muted); }
.antes { color: var(--color-red); text-decoration: line-through; text-decoration-color: rgba(220, 38, 38, 0.4); }
.despues { color: var(--color-green); font-weight: 600; }
.tecnico { font-size: 0.75rem; color: var(--color-text-muted); margin: 0; overflow-wrap: anywhere; }
.paginas { display: flex; justify-content: center; align-items: center; gap: 12px; margin-top: 14px; font-size: 0.85rem; }
@media (max-width: 700px) {
  .op-cabeza { grid-template-columns: 1fr auto; }
  .op-resumen { grid-column: 1 / -1; grid-row: 2; }
  .filtros input, .filtros select, .filtros .buscar input { max-width: 100%; width: 100%; }
  .filtros label { flex: 1 1 140px; }
}
</style>
