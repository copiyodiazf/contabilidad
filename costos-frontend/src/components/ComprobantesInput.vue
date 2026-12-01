<template>
  <div class="comprobantes">
    <div class="cabecera">
      <h3>
        📎 Comprobantes
        <span class="opcional">{{ ayuda }}</span>
      </h3>
      <span class="contador" :class="{ lleno: totalActivos >= maxArchivos }">
        {{ totalActivos }} de {{ maxArchivos }}
      </span>
    </div>

    <!-- Comprobantes ya guardados -->
    <div v-if="existentes.length > 0" class="lista">
      <div
        v-for="c in existentes"
        :key="c.id"
        class="fila"
        :class="{ 'fila--quitado': eliminar.includes(c.id) }"
      >
        <i :class="iconoComprobante(c.nombre)"></i>
        <span class="nombre" :title="c.nombre">{{ c.nombre }}</span>
        <span class="tipo">{{ labelTipo(c.tipo) }}</span>
        <a :href="comprobanteHref(c.url)" target="_blank" rel="noopener" class="btn-ver">
          <i class="fas fa-eye"></i> Ver
        </a>
        <button v-if="!eliminar.includes(c.id)" type="button" @click="quitarExistente(c.id)" class="btn-quitar" title="Quitar">
          <i class="fas fa-times"></i>
        </button>
        <button v-else type="button" @click="deshacerQuitar(c.id)" class="btn-deshacer" title="Deshacer">
          <i class="fas fa-undo"></i> Deshacer
        </button>
      </div>
      <p v-if="eliminar.length > 0" class="aviso-quitar">
        Se van a eliminar al guardar {{ eliminar.length === 1 ? 'el comprobante marcado' : `los ${eliminar.length} comprobantes marcados` }}.
      </p>
    </div>

    <!-- Archivos nuevos, todavía sin subir -->
    <div v-if="nuevos.length > 0" class="lista">
      <div v-for="(n, i) in nuevos" :key="`n${i}`" class="fila fila--nuevo">
        <i :class="iconoComprobante(n.file.name)"></i>
        <span class="nombre" :title="n.file.name">{{ n.file.name }}</span>
        <span class="peso">{{ formatTamanio(n.file.size) }}</span>
        <select v-model="n.tipo" @change="alCambiarTipo(n)" class="select-tipo">
          <option v-for="t in tipos" :key="t.valor" :value="t.valor">{{ t.label }}</option>
        </select>
        <button type="button" @click="quitarNuevo(i)" class="btn-quitar" title="Sacar">
          <i class="fas fa-times"></i>
        </button>
        <!-- Lo que la IA leyó de la factura: se ofrece, no se aplica solo. -->
        <div v-if="leerConIa && (n.leyendo || n.lectura || n.errorLectura)" class="lectura">
          <span v-if="n.leyendo">🤖 Leyendo la factura…</span>
          <template v-else-if="n.lectura">
            <span>
              🤖 <strong>{{ tituloLectura(n.lectura) }}</strong>
              <template v-if="n.lectura.datos?.emisor?.razon_social"> · {{ n.lectura.datos.emisor.razon_social }}</template>
              · total ${{ fmt(n.lectura.datos?.total) }}
              <template v-if="n.lectura.resumen?.discrimina"> · IVA ${{ fmt(n.lectura.resumen.iva_total) }}</template>
              · {{ (n.lectura.datos?.items || []).length }} renglón(es)
            </span>
            <template v-if="esComprobanteFiscal(n.lectura)">
              <span class="ok-auto">✔ completado en el formulario</span>
              <button type="button" class="btn-usar" title="Reemplaza lo escrito por lo que dice la factura"
                      @click="$emit('usar-lectura', n.lectura, { automatico: false })">Volver a completar</button>
            </template>
            <template v-else>
              <span class="no-fiscal">⚠️ No es una factura (es un {{ (n.lectura.datos?.tipo_documento || 'comprobante').replace('_', ' ') }}): no se completó el formulario.</span>
              <button type="button" class="btn-usar" @click="$emit('usar-lectura', n.lectura, { automatico: false })">Completar igual</button>
            </template>
          </template>
          <template v-else>
            <span class="error-lectura">{{ n.errorLectura }}</span>
            <button type="button" class="btn-usar" @click="leer(n)">Reintentar</button>
          </template>
        </div>
      </div>
    </div>

    <!-- Zona para agregar -->
    <div v-if="totalActivos < maxArchivos">
      <input
        ref="fileInput"
        type="file"
        multiple
        accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.xls,.xlsx"
        @change="onSeleccion"
        style="display:none"
      />
      <div class="drop" @click="$refs.fileInput.click()" @dragover.prevent @drop.prevent="onDrop">
        <i class="fas fa-cloud-upload-alt"></i>
        <span>Hacé click o arrastrá los archivos acá</span>
        <small>Imagen, PDF o Excel · hasta {{ maxMb }} MB cada uno</small>
      </div>
    </div>
    <p v-else class="tope">
      Llegaste al máximo de {{ maxArchivos }} comprobantes. Sacá alguno para poder agregar otro.
    </p>

    <p v-if="error" class="error">{{ error }}</p>
  </div>
</template>

<script>
import {
  MAX_ARCHIVOS, MAX_MB, TIPOS_COMPROBANTE,
  labelTipo, comprobanteHref, iconoComprobante, formatTamanio,
} from "../utils/comprobantes.js";
import api from "../config/axios.Config.js";
import { tituloLectura, esComprobanteFiscal } from "../utils/lecturaFactura.js";

// La IA lee facturas en PDF o en foto; una planilla no.
const LEGIBLE = ["pdf", "jpg", "jpeg", "png", "webp", "gif"];

const EXT_OK = ["jpg", "jpeg", "png", "webp", "gif", "pdf", "xls", "xlsx"];

export default {
  name: "ComprobantesInput",
  props: {
    // Comprobantes ya guardados (vienen de la API).
    existentes: { type: Array, default: () => [] },
    // Texto de ayuda según el módulo (qué se suele adjuntar acá).
    ayuda: { type: String, default: "(opcional)" },
    // Tipo que se propone por defecto para los archivos nuevos.
    tipoPorDefecto: { type: String, default: "factura" },
    // Leer con IA cada factura que se sube (gastos). Ver utils/lecturaFactura.js.
    leerConIa: { type: Boolean, default: false },
  },
  emits: ["update:nuevos", "update:eliminar", "usar-lectura"],
  data() {
    return {
      nuevos: [],   // [{ file, tipo }]
      eliminar: [], // ids de existentes que el usuario sacó
      error: "",
      tipos: TIPOS_COMPROBANTE,
      maxArchivos: MAX_ARCHIVOS,
      maxMb: MAX_MB,
    };
  },
  computed: {
    // Los que van a quedar guardados: existentes que no se sacaron + nuevos.
    totalActivos() {
      return this.existentes.length - this.eliminar.length + this.nuevos.length;
    },
  },
  methods: {
    labelTipo, comprobanteHref, iconoComprobante, formatTamanio, tituloLectura, esComprobanteFiscal,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },

    // Al subirla, la factura se lee sola: así, cuando la contadora termina de
    // adjuntarla, ya puede completar el formulario con lo leído.
    async leer(n) {
      const ext = n.file.name.split(".").pop().toLowerCase();
      if (!this.leerConIa || n.tipo !== "factura" || !LEGIBLE.includes(ext) || n.leyendo || n.lectura) return;
      n.leyendo = true; n.errorLectura = "";
      try {
        const fd = new FormData();
        fd.append("archivo", n.file);
        n.lectura = (await api.post("/lecturas/archivo", fd)).data;
        // Se completa sola: solo lo que está vacío, sin pisar lo escrito. Un
        // presupuesto o un remito no: no es el comprobante del gasto.
        if (esComprobanteFiscal(n.lectura)) this.$emit("usar-lectura", n.lectura, { automatico: true });
      } catch (e) {
        n.errorLectura = e.response?.data?.message || "No se pudo leer la factura.";
      } finally { n.leyendo = false; }
    },
    alCambiarTipo(n) { this.emitir(); this.leer(n); },

    emitir() {
      this.$emit("update:nuevos", this.nuevos);
      this.$emit("update:eliminar", this.eliminar);
    },

    agregarArchivos(files) {
      this.error = "";
      for (const file of files) {
        if (this.totalActivos >= this.maxArchivos) {
          this.error = `Máximo ${this.maxArchivos} comprobantes por registro.`;
          break;
        }
        const ext = file.name.split(".").pop().toLowerCase();
        if (!EXT_OK.includes(ext)) {
          this.error = `"${file.name}": solo se aceptan imagen, PDF o Excel.`;
          continue;
        }
        if (file.size > this.maxMb * 1024 * 1024) {
          this.error = `"${file.name}" pesa más de ${this.maxMb} MB.`;
          continue;
        }
        this.nuevos.push({ file, tipo: this.tipoPorDefecto, leyendo: false, lectura: null, errorLectura: "" });
      }
      this.emitir();
      // Reactivo: se lee el objeto que quedó en la lista, no el suelto.
      for (const n of this.nuevos) this.leer(n);
    },

    onSeleccion(e) {
      this.agregarArchivos(Array.from(e.target.files || []));
      if (this.$refs.fileInput) this.$refs.fileInput.value = "";
    },
    onDrop(e) {
      this.agregarArchivos(Array.from(e.dataTransfer.files || []));
    },
    quitarNuevo(i) { this.nuevos.splice(i, 1); this.error = ""; this.emitir(); },
    quitarExistente(id) { this.eliminar.push(id); this.emitir(); },
    deshacerQuitar(id) { this.eliminar = this.eliminar.filter((x) => x !== id); this.emitir(); },

    // Para que el formulario pueda limpiar después de guardar.
    reset() { this.nuevos = []; this.eliminar = []; this.error = ""; this.emitir(); },
  },
};
</script>

<style scoped>
.lectura { flex-basis: 100%; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 4px 0 2px 24px;
  font-size: .8rem; color: #1e3a5f; background: #eef4fb; border-radius: 6px; padding: 5px 9px; }
.lectura .btn-usar { font-size: .76rem; padding: 3px 9px; border-radius: 5px; border: 1px solid #93b4dc; background: #fff; cursor: pointer; }
.lectura .error-lectura { color: #b91c1c; }
.lectura .ok-auto { color: #166534; font-weight: 600; }
.lectura .no-fiscal { color: #92400e; font-weight: 600; }
.comprobantes {
  margin-top: 16px;
  padding: 14px;
  background: var(--color-surface-2, #f8fafc);
  border-radius: var(--radius-md, 10px);
  border: 1.5px solid var(--color-accent-dim, var(--color-surface-2));
}
.cabecera { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; gap: 10px; }
.cabecera h3 { margin: 0; color: var(--color-accent, var(--color-accent)); font-size: 0.98rem; }
.opcional { font-weight: 400; color: var(--color-text-muted, #64748b); font-size: 0.82rem; }
.contador { font-size: 0.78rem; color: var(--color-text-muted, #64748b); white-space: nowrap; }
.contador.lleno { color: #b45309; font-weight: 700; }

.lista { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; }
.fila {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  background: #fff; border-radius: 8px; padding: 8px 10px; font-size: 0.86rem;
}
.fila--nuevo { border: 1px dashed var(--color-accent-dim, var(--color-surface-2)); }
.fila--quitado { opacity: 0.5; }
.fila--quitado .nombre { text-decoration: line-through; }
.fila > i { font-size: 1.15rem; color: var(--color-accent, var(--color-accent)); }
.nombre { flex: 1; min-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tipo { font-size: 0.72rem; background: rgba(var(--accent-rgb), 0.1); color: var(--color-accent); padding: 2px 8px; border-radius: 10px; }
.peso { font-size: 0.75rem; color: var(--color-text-muted, #64748b); }
.select-tipo { padding: 4px 6px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 0.78rem; }

.btn-ver {
  padding: 4px 10px; background: rgba(21, 128, 61, 0.12); color: #15803d;
  border: none; border-radius: 6px; font-size: 0.78rem; font-weight: 700;
  text-decoration: none; display: inline-flex; align-items: center; gap: 5px;
}
.btn-quitar { padding: 4px 9px; background: rgba(220, 38, 38, 0.1); color: #dc2626; border: none; border-radius: 6px; cursor: pointer; font-size: 0.78rem; }
.btn-deshacer { padding: 4px 9px; background: rgba(var(--accent-rgb), 0.1); color: var(--color-accent); border: none; border-radius: 6px; cursor: pointer; font-size: 0.76rem; }
.aviso-quitar { margin: 2px 0 0; font-size: 0.78rem; color: #b45309; }

.drop {
  border: 2px dashed var(--color-accent-dim, var(--color-surface-2)); border-radius: var(--radius-md, 10px);
  padding: 18px 14px; text-align: center; cursor: pointer;
  color: var(--color-text-muted, #64748b); font-size: 0.88rem;
  display: flex; flex-direction: column; align-items: center; gap: 4px;
  transition: border-color 0.15s, background 0.15s;
}
.drop:hover { border-color: var(--color-accent, var(--color-accent)); background: rgba(var(--accent-rgb), 0.04); }
.drop i { font-size: 1.6rem; color: var(--color-accent, var(--color-accent)); }
.drop small { font-size: 0.76rem; }
.tope { font-size: 0.82rem; color: #b45309; margin: 0; }
.error { color: #b91c1c; font-size: 0.82rem; margin: 8px 0 0; font-weight: 600; }
</style>
