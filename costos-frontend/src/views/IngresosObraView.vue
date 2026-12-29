<template>
  <div>
    <!-- Solapas dentro de la obra -->
    <div class="solapas-obra">
      <router-link :to="{ name: 'Gastos', params: { obraId } }" class="solapa">🧱 Gastos de obra</router-link>
      <router-link :to="{ name: 'GastosAdminObra', params: { obraId } }" class="solapa">🏢 Gastos administrativos</router-link>
      <router-link :to="{ name: 'CostoRealObra', params: { obraId } }" class="solapa">💰 Costo real</router-link>
      <router-link :to="{ name: 'IngresosObra', params: { obraId } }" class="solapa activa">💵 Ingresos</router-link>
      <router-link :to="{ name: 'ComparativaObra', params: { obraId } }" class="solapa">📊 Comparativa</router-link>
    </div>

    <div class="card" v-if="d">
      <div class="card-title">💵 Ingresos <span> — {{ d.obra.nombre }}</span></div>

      <!-- Resumen -->
      <div class="cards3">
        <div class="mini">
          <div class="l">Anticipo cobrado</div>
          <div class="n">${{ fmt(d.anticipo.monto) }}</div>
          <div class="sub">{{ tipoLabel(d.obra.tipo) }}</div>
        </div>
        <div class="mini"><div class="l">Certificados (neto)</div><div class="n">${{ fmt(d.total_certificados_neto) }}</div></div>
        <div class="mini ok"><div class="l">Total ingresos</div><div class="n">${{ fmt(d.total_ingresos) }}</div></div>
      </div>

      <!-- El anticipo: se carga cuando se cobra, con el monto que entró (ya
           con sus retenciones y sumas). Antes se calculaba solo como un
           porcentaje del contrato y se daba por cobrado en una fecha que nadie
           había cargado. -->
      <div class="anticipo">
        <b>Anticipo financiero</b>
        <p class="ayuda-ant">
          Se carga <strong>cuando se cobra</strong>, con el monto que entró de verdad. Solo lo cargado
          cuenta como ingreso.
        </p>
        <div class="alta-row" v-if="canModify">
          <input v-model="nuevoAnticipo.monto" type="number" step="0.01" placeholder="Monto cobrado" />
          <label>Cobrado el <input v-model="nuevoAnticipo.fecha_cobro" type="date" :max="hoyMax" /></label>
          <input v-model="nuevoAnticipo.observaciones" placeholder="Observaciones (opcional)" style="flex:1; min-width:180px;" />
          <button class="btn-action" @click="agregarAnticipo" :disabled="guardando">Cargar cobro</button>
        </div>
        <table v-if="d.anticipo.cobros.length" class="tabla-ant">
          <thead><tr><th>Cobrado el</th><th class="num">Monto</th><th>Observaciones</th><th></th></tr></thead>
          <tbody>
            <tr v-for="c in d.anticipo.cobros" :key="c.id">
              <td>{{ formatFecha(c.fecha_cobro) }}</td>
              <td class="num"><b>${{ fmt(c.monto) }}</b></td>
              <td class="obs">{{ c.observaciones || '—' }}</td>
              <td class="acc">
                <!-- Vino de un cobro sin obra asignada: se saca deshaciendo la imputación. -->
                <router-link v-if="c.cobro_sin_imputar_id" :to="{ name: 'Ingresos' }" class="vino-de"
                  title="Vino de un cobro que entró sin obra asignada: se cambia desde Ingresos">🔗</router-link>
                <button v-else-if="canModify" @click="borrarAnticipo(c)" title="Borrar este cobro">🗑</button>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else class="sin-ant">Todavía no hay cobros de anticipo cargados.</p>
      </div>

      <!-- Alta de certificado -->
      <div class="alta" v-if="canModify" ref="alta">
        <b>{{ esDevolucion(nuevo) ? 'Cargar fondo de reparo' : 'Cargar certificado' }}</b>
        <div class="alta-row">
          <!-- El fondo de reparo que se presenta y se cobra aparte (Parque de la
               Chacarera, cert. 6) no tenía dónde cargarse: la contadora lo cargaba
               como un certificado más, con el texto en el número. -->
          <select v-model="nuevo.tipo" class="sel-tipo">
            <option value="certificado">Certificado de obra</option>
            <option value="devolucion_fondo_reparo">Fondo de reparo</option>
          </select>
          <!-- El certificado del fondo de reparo se elige, no se escribe el número
               (pedido de un socio, 21/10/2026). Si no se sabe cuál es, va sin
               certificado (pedido de la contadora de Falube, 24/11/2026). -->
          <select v-if="esDevolucion(nuevo)" v-model="nuevo.certificado_origen_id" class="sel-cert">
            <option value="">Sin certificado (no sé de cuál es)</option>
            <option v-for="o in certificadosDeLaObra" :key="o.id" :value="String(o.id)">Del cert. N° {{ o.numero }} · {{ formatFecha(o.fecha_presentacion) }} · ${{ fmt(o.neto) }}</option>
          </select>
          <input v-else v-model="nuevo.numero" placeholder="N° (ej: 1)" style="width:130px;" />
          <input v-model="nuevo.monto" type="number" step="0.01" :placeholder="esDevolucion(nuevo) ? 'Monto del fondo de reparo' : 'Monto neto (final)'" />
          <!-- Si ya se cobró, la presentación puede quedar vacía: se toma la del
               cobro (pedido de la contadora de Falube, 01/12/2026). -->
          <label v-if="!esDevolucion(nuevo)">Presentado <small v-if="nuevo.fecha_cobro" class="opc">(si se sabe)</small>
            <input v-model="nuevo.fecha_presentacion" type="date" :max="nuevo.fecha_cobro || hoyMax" />
          </label>
          <!-- Casi siempre se carga cuando ya se cobró (pedido de un socio, 08/10/2026):
               antes había que cargarlo y después marcarlo cobrado aparte. -->
          <label>Cobrado el <input v-model="nuevo.fecha_cobro" type="date" :min="nuevo.fecha_presentacion || undefined" :max="hoyMax" /></label>
          <!-- Del fondo de reparo casi nunca se sabe cuándo se presentó: si queda
               vacía, es la del cobro. -->
          <label v-if="esDevolucion(nuevo)">Presentado <small class="opc">(si se sabe)</small>
            <input v-model="nuevo.fecha_presentacion" type="date" :max="nuevo.fecha_cobro || hoyMax" />
          </label>
          <!-- Si el fondo de reparo llegó junto con el cobro (Jardín 12): el monto
               es el total que entró y esto es la parte que fue devolución. -->
          <label v-if="nuevo.fecha_cobro && !esDevolucion(nuevo)" class="fr-label">De lo cobrado, dev. fondo de reparo
            <input v-model="nuevo.devolucion_fondo_reparo" type="number" step="0.01" min="0" placeholder="0,00 si no hubo" style="width:150px;" />
          </label>
          <button class="btn-action" @click="agregar" :disabled="guardando">Agregar</button>
        </div>
        <small v-if="!esDevolucion(nuevo)" style="color:var(--color-text-muted); display:block;">Si ya se cobró, poné la fecha en <b>Cobrado el</b>: queda cobrado en esa fecha y entra a la caja ese día. Si todavía no, dejala vacía.
          Si se cobró y no sabés cuándo se presentó, dejá <b>Presentado</b> vacío: se toma el día del cobro.</small>
        <small v-if="!esDevolucion(nuevo)" style="color:var(--color-text-muted);">Cargá el <b>neto final</b> del certificado (ya con todos los débitos y créditos aplicados).
          Si el fondo de reparo se presenta y se cobra aparte, elegí <b>Fondo de reparo</b>.</small>
        <small v-else style="color:var(--color-text-muted);">El fondo de reparo que el comitente devuelve <b>aparte</b> del certificado. Alcanza con el
          <b>monto</b> y el día en que <b>se cobró</b>: entra a la caja ese día. Si sabés de qué certificado es o cuándo se presentó, elegilo;
          si no, dejalo así. No se factura. Si llegó en la misma transferencia que el certificado, no va acá: se pone al marcar
          cobrado el certificado.</small>

        <!-- Comprobantes del certificado -->
        <ComprobantesInput
          ref="comprobantesInput"
          ayuda="el certificado firmado, la factura, el comprobante de cobro"
          tipo-por-defecto="certificado"
          @update:nuevos="(n) => (comprobantesNuevos = n)"
        />
      </div>

      <!-- Tabla de certificados -->
      <div class="tabla-wrap">
        <table>
          <thead>
            <tr>
              <th>N°</th><th>Presentado</th><th>Cobra</th>
              <th class="num">Monto neto</th><th>Estado</th><th></th>
            </tr>
          </thead>
          <tbody>
            <template v-for="c in d.certificados" :key="c.id">
            <tr>
              <td>
                <template v-if="esDevolucion(c)"><span class="badge dev">Fondo de reparo</span><template v-if="c.numero"> del cert. N° {{ c.numero }}</template></template>
                <template v-else>{{ c.numero }}</template>
              </td>
              <td>{{ formatFecha(c.fecha_presentacion) }}</td>
              <td>{{ formatFecha(c.fecha_cobro) }}</td>
              <td class="num"><b>${{ fmt(c.neto) }}</b>
                <small v-if="c.devolucion_fondo_reparo" class="fr" :title="c.observaciones || ''">
                  incluye ${{ fmt(c.devolucion_fondo_reparo) }} de devolución del fondo de reparo
                </small>
              </td>
              <td><span :class="['badge', c.cobrado ? 'cob' : 'pre']">{{ c.cobrado ? 'Cobrado' : 'Presentado' }}</span></td>
              <td class="acc">
                <a v-for="cp in c.comprobantes || []" :key="cp.id" :href="comprobanteHref(cp.url)" target="_blank" rel="noopener"
                  class="btn-comp" :title="`${labelTipo(cp.tipo)}: ${cp.nombre}`">
                  <i :class="iconoComprobante(cp.nombre)"></i>
                </a>
                <template v-if="canModify">
                  <button @click="adjuntar(c)" title="Adjuntar comprobante">📎</button>
                  <!-- Cobrado con un cobro que entró sin obra asignada: la fecha y el
                       monto son de ese cobro; se cambian deshaciendo la imputación. -->
                  <router-link v-if="c.cobro_sin_imputar_id" :to="{ name: 'Ingresos' }" class="vino-de"
                    title="Se cobró con un cobro que entró sin obra asignada: se cambia desde Ingresos">🔗</router-link>
                  <template v-else>
                    <button v-if="!c.cobrado" @click="abrirCobro(c)" title="Marcar cobrado">✔</button>
                    <button v-else @click="abrirCobro(c)" title="Cambiar la fecha de cobro">📅</button>
                    <button @click="abrirEdicion(c)" title="Corregir número, monto, fecha o tipo">✏️</button>
                    <button @click="borrar(c)" title="Eliminar">🗑</button>
                  </template>
                </template>
              </td>
            </tr>
            <!-- La fecha de cobro se elige: antes el ✔ ponía la de hoy sin
                 preguntar, y un certificado de julio cobrado en julio quedaba
                 cobrado el día que se cargó (y aparecía en otro mes del flujo). -->
            <tr v-if="cobrando === c.id" class="fila-cobro">
              <td colspan="6">
                <span>{{ c.cobrado ? 'Corregir la fecha en que se cobró' : '¿Qué día se cobró?' }} {{ nombreCert(c) }}:</span>
                <input type="date" v-model="fechaCobro" :min="c.fecha_presentacion" :max="hoyMax" />
                <!-- Hay comitentes que devuelven el fondo de reparo junto con el
                     certificado, en otra transferencia (Jardín 12): el monto es
                     el total que entró y esto dice cuánto de eso fue la devolución. -->
                <label v-if="!esDevolucion(c)" class="fr-label">De lo cobrado, devolución del fondo de reparo
                  <input type="number" step="0.01" min="0" v-model="devolucionFR" placeholder="0,00 si no hubo" style="width:150px;" />
                </label>
                <button class="btn-action" @click="guardarCobro(c)" :disabled="guardando">Guardar</button>
                <button class="btn-sm" @click="cobrando = null">Cancelar</button>
                <small v-if="!esDevolucion(c)">El flujo de caja lo cuenta en el mes de esta fecha. Si el fondo de reparo se devolvió junto con el
                  certificado, el monto del certificado es el total que entró y acá va cuánto fue la devolución: el flujo
                  muestra las dos partes.</small>
                <small v-else>El flujo de caja lo cuenta en el mes de esta fecha.</small>
              </td>
            </tr>
            <!-- Corregir lo cargado. También sirve para pasar a "devolución del
                 fondo de reparo" algo que se cargó como certificado. -->
            <tr v-if="editando === c.id" class="fila-cobro">
              <td colspan="6">
                <div class="edicion">
                  <label>Es
                    <select v-model="edicion.tipo">
                      <option value="certificado">Certificado de obra</option>
                      <option value="devolucion_fondo_reparo">Fondo de reparo</option>
                    </select>
                  </label>
                  <label v-if="esDevolucion(edicion)">Del certificado
                    <select v-model="edicion.certificado_origen_id">
                      <option value="">Sin certificado</option>
                      <option v-for="o in certificadosDeLaObra.filter((x) => x.id !== c.id)" :key="o.id" :value="String(o.id)">Cert. N° {{ o.numero }} · {{ formatFecha(o.fecha_presentacion) }}</option>
                    </select>
                  </label>
                  <label v-else>N° <input v-model="edicion.numero" style="width:110px;" /></label>
                  <label>Monto <input type="number" step="0.01" v-model="edicion.monto" style="width:150px;" /></label>
                  <label>Presentado <input type="date" v-model="edicion.fecha_presentacion" :max="edicion.fecha_cobro || hoyMax" /></label>
                  <!-- Si la fecha de cobro quedó mal (pedido de un socio, 08/10/2026). Vacía:
                       todavía no se cobró. -->
                  <label>Cobrado el <input type="date" v-model="edicion.fecha_cobro" :min="edicion.fecha_presentacion || undefined" :max="hoyMax" /></label>
                  <label v-if="edicion.fecha_cobro && !esDevolucion(edicion)">De lo cobrado, dev. fondo de reparo
                    <input type="number" step="0.01" min="0" v-model="edicion.devolucion_fondo_reparo" placeholder="0,00 si no hubo" style="width:140px;" />
                  </label>
                  <label class="obs-ed">Observaciones <input v-model="edicion.observaciones" /></label>
                </div>
                <button class="btn-action" @click="guardarEdicion(c)" :disabled="guardando">Guardar</button>
                <button class="btn-sm" @click="editando = null">Cancelar</button>
                <small>Si "Cobrado el" queda vacío, el certificado vuelve a "Presentado" (todavía no se cobró) y sale de la caja.</small>
              </td>
            </tr>
            </template>
            <tr v-if="d.certificados.length === 0">
              <td colspan="6" style="text-align:center; color:var(--color-text-muted); padding:16px;">
                Sin certificados cargados todavía.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    <p v-else style="color:var(--color-text-muted); padding:14px;">Cargando…</p>

    <!-- Adjuntar a un certificado ya cargado, sin abrir un formulario -->
    <input
      ref="adjuntarInput"
      type="file"
      multiple
      accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,.xls,.xlsx"
      @change="onAdjuntar"
      style="display:none"
    />
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { cargarCobro } from "../utils/cobroRepetido.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { hoyArgentina } from "../utils/fechas.js";
import { agregarComprobantesAFormData, comprobanteHref, iconoComprobante, labelTipo, MAX_MB } from "../utils/comprobantes.js";
import ComprobantesInput from "../components/ComprobantesInput.vue";

export default {
  name: "IngresosObraView",
  components: { ComprobantesInput },
  props: ["obraId"],
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      d: null,
      guardando: false,
      nuevo: { tipo: "certificado", numero: "", certificado_origen_id: "", monto: "", fecha_presentacion: "", fecha_cobro: "", devolucion_fondo_reparo: "" },
      editando: null,
      edicion: {},
      nuevoAnticipo: { monto: "", fecha_cobro: "", observaciones: "" },
      cobrando: null,
      fechaCobro: "",
      devolucionFR: "",
      comprobantesNuevos: [],
      certificadoAdjuntando: null,
    };
  },
  computed: {
    canModify() { return this.authStore.canModify; },
    // Un certificado no se puede haber presentado mañana.
    hoyMax() { return hoyArgentina(); },
    // A qué certificados se puede atar un fondo de reparo: los de la obra (no otro fondo de reparo).
    certificadosDeLaObra() { return (this.d?.certificados || []).filter((c) => !this.esDevolucion(c)); },
  },
  methods: {
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    tipoLabel(t) { return { muni: "Municipalidad", provincia: "Prov. (Arquitectura)" }[t] || "Sin tipo"; },
    formatFecha(f) {
      if (!f) return "—";
      const d = new Date(f + "T00:00:00");
      return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
    },
    async cargar() {
      try { const r = await api.get(`/obras/${this.obraId}/ingresos`); this.d = r.data; } catch { this.d = null; }
    },
    comprobanteHref, iconoComprobante, labelTipo,

    async agregarAnticipo() {
      const a = this.nuevoAnticipo;
      if (!a.monto || !a.fecha_cobro) {
        this.toast.warning("Completá el monto cobrado y la fecha en que entró."); return;
      }
      this.guardando = true;
      try {
        await api.post(`/obras/${this.obraId}/anticipos`, a);
        this.nuevoAnticipo = { monto: "", fecha_cobro: "", observaciones: "" };
        this.toast.success("Cobro del anticipo cargado");
        await this.cargar();
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo cargar el cobro"); }
      finally { this.guardando = false; }
    },
    async borrarAnticipo(c) {
      if (!confirm(`¿Borrar el cobro del anticipo de $${this.fmt(c.monto)} del ${this.formatFecha(c.fecha_cobro)}?`)) return;
      try {
        await api.delete(`/obras/${this.obraId}/anticipos/${c.id}`);
        this.toast.success("Cobro borrado");
        await this.cargar();
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo borrar"); }
    },

    esDevolucion(c) { return c?.tipo === "devolucion_fondo_reparo"; },
    nombreCert(c) {
      if (this.esDevolucion(c)) return c.numero ? `el fondo de reparo del certificado N° ${c.numero}` : `el fondo de reparo de $${this.fmt(c.neto ?? c.monto)}`;
      return `el certificado N° ${c.numero}`;
    },
    async agregar() {
      const dev = this.esDevolucion(this.nuevo);
      const sinFecha = !this.nuevo.fecha_cobro && !this.nuevo.fecha_presentacion;
      if (dev ? (!this.nuevo.monto || sinFecha) : (!this.nuevo.numero || !this.nuevo.monto || sinFecha)) {
        this.toast.warning(dev
          ? "Completá el monto del fondo de reparo y el día en que se cobró."
          : "Completá número, monto y la fecha de presentación (o la de cobro, si ya se cobró)."); return;
      }
      this.guardando = true;
      try {
        // FormData porque puede llevar el certificado escaneado adjunto.
        const fd = new FormData();
        fd.append("obra_id", this.obraId);
        fd.append("tipo", this.nuevo.tipo);
        if (dev) { if (this.nuevo.certificado_origen_id) fd.append("certificado_origen_id", this.nuevo.certificado_origen_id); }
        else fd.append("numero", this.nuevo.numero);
        fd.append("monto", this.nuevo.monto);
        // Sin fecha de presentación (fondo de reparo, o certificado ya cobrado): el servidor pone la del cobro.
        if (this.nuevo.fecha_presentacion) fd.append("fecha_presentacion", this.nuevo.fecha_presentacion);
        if (this.nuevo.fecha_cobro) {
          fd.append("estado", "cobrado");
          fd.append("fecha_cobro", this.nuevo.fecha_cobro);
          if (!this.esDevolucion(this.nuevo) && Number(this.nuevo.devolucion_fondo_reparo) > 0) {
            fd.append("devolucion_fondo_reparo", this.nuevo.devolucion_fondo_reparo);
          }
        }
        agregarComprobantesAFormData(fd, this.comprobantesNuevos, []);
        if (!(await cargarCobro("/certificados", fd, { headers: { "Content-Type": "multipart/form-data" } }))) return;
        const fueDevolucion = this.esDevolucion(this.nuevo);
        const cobrado = this.nuevo.fecha_cobro;
        this.nuevo = { tipo: "certificado", numero: "", certificado_origen_id: "", monto: "", fecha_presentacion: "", fecha_cobro: "", devolucion_fondo_reparo: "" };
        this.comprobantesNuevos = [];
        if (this.$refs.comprobantesInput) this.$refs.comprobantesInput.reset();
        this.toast.success((fueDevolucion ? "Fondo de reparo cargado" : "Certificado cargado")
          + (cobrado ? `, cobrado el ${this.formatFecha(cobrado)}` : ""));
        await this.cargar();
      } catch (e) { this.toast.error(e.response?.data?.message || "Error al cargar"); }
      finally { this.guardando = false; }
    },

    // Adjuntar a un certificado que ya está cargado.
    adjuntar(c) {
      this.certificadoAdjuntando = c;
      this.$refs.adjuntarInput.click();
    },
    async onAdjuntar(e) {
      const archivos = Array.from(e.target.files || []);
      this.$refs.adjuntarInput.value = "";
      if (archivos.length === 0 || !this.certificadoAdjuntando) return;

      const pesado = archivos.find((f) => f.size > MAX_MB * 1024 * 1024);
      if (pesado) { this.toast.error(`"${pesado.name}" pesa más de ${MAX_MB} MB.`); return; }

      try {
        const fd = new FormData();
        agregarComprobantesAFormData(fd, archivos.map((file) => ({ file, tipo: "certificado" })), []);
        await api.put(`/certificados/${this.certificadoAdjuntando.id}`, fd, { headers: { "Content-Type": "multipart/form-data" } });
        this.toast.success(archivos.length === 1 ? "Comprobante adjuntado" : `${archivos.length} comprobantes adjuntados`);
        await this.cargar();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo adjuntar");
      } finally {
        this.certificadoAdjuntando = null;
      }
    },
    // El cobro se registra con su fecha real. Para uno sin cobrar se propone
    // la estimada (un mes después de presentado), si ya pasó; si no, hoy.
    abrirCobro(c) {
      const estimada = String(c.fecha_cobro || "").slice(0, 10);
      this.fechaCobro = c.cobrado ? estimada : (estimada && estimada <= this.hoyMax ? estimada : this.hoyMax);
      this.devolucionFR = c.devolucion_fondo_reparo || "";
      this.editando = null;
      this.cobrando = c.id;
    },
    abrirEdicion(c) {
      this.cobrando = null;
      this.edicion = {
        tipo: c.tipo || "certificado", numero: c.numero, monto: c.neto,
        certificado_origen_id: c.certificado_origen_id ? String(c.certificado_origen_id) : "",
        fecha_presentacion: String(c.fecha_presentacion || "").slice(0, 10), observaciones: c.observaciones || "",
        // La de un certificado sin cobrar es la estimada: esa no se muestra.
        fecha_cobro: c.cobrado ? String(c.fecha_cobro || "").slice(0, 10) : "",
        devolucion_fondo_reparo: c.devolucion_fondo_reparo || "",
      };
      this.editando = c.id;
    },
    async guardarEdicion(c) {
      const e = this.edicion;
      const dev = this.esDevolucion(e);
      const sinFecha = !e.fecha_presentacion && !e.fecha_cobro;
      if (dev ? (!(Number(e.monto) > 0) || sinFecha)
        : (!String(e.numero || "").trim() || !(Number(e.monto) > 0) || sinFecha)) {
        this.toast.warning(dev ? "Completá el monto del fondo de reparo y el día en que se cobró."
          : "Completá el número, el monto y la fecha de presentación (o la de cobro, si ya se cobró)."); return;
      }
      this.guardando = true;
      try {
        await api.put(`/certificados/${c.id}`, {
          ...e, estado: e.fecha_cobro ? "cobrado" : "presentado", fecha_cobro: e.fecha_cobro || null,
          devolucion_fondo_reparo: e.fecha_cobro && e.devolucion_fondo_reparo !== "" ? e.devolucion_fondo_reparo : null,
        });
        this.toast.success("Corregido");
        this.editando = null;
        await this.cargar();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo corregir");
      } finally { this.guardando = false; }
    },
    async guardarCobro(c) {
      if (!this.fechaCobro) { this.toast.warning("Elegí la fecha de cobro."); return; }
      this.guardando = true;
      try {
        await api.put(`/certificados/${c.id}`, { estado: "cobrado", fecha_cobro: this.fechaCobro, devolucion_fondo_reparo: this.devolucionFR === "" ? null : this.devolucionFR });
        this.toast.success(`Cobro registrado el ${this.formatFecha(this.fechaCobro)}.`);
        this.cobrando = null;
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo actualizar");
      } finally { this.guardando = false; }
    },
    async borrar(c) {
      if (!confirm(`¿Eliminar ${this.nombreCert(c)}?`)) return;
      try { await api.delete(`/certificados/${c.id}`); await this.cargar(); }
      catch (e) { this.toast.error(e.response?.data?.message || "No se pudo eliminar"); }
    },
  },
  async mounted() {
    // Desde "Fondo de reparo" (menú Ingresos o la pantalla de control).
    if (this.$route.query.tipo === "devolucion_fondo_reparo") this.nuevo.tipo = "devolucion_fondo_reparo";
    await this.cargar();
    if (this.$route.query.tipo) this.$nextTick(() => this.$refs.alta?.scrollIntoView({ behavior: "smooth", block: "center" }));
  },
  watch: { obraId() { this.cargar(); } },
};
</script>

<style scoped>
.fila-cobro td { background: #f0f6ff; padding: 10px 12px; }
.fila-cobro td > * { vertical-align: middle; margin-right: 8px; }
.fila-cobro input { padding: 5px 8px; border: 1px solid #cbd5e1; border-radius: 6px; }
.fila-cobro small { display: block; margin-top: 6px; color: var(--color-text-muted); font-size: .76rem; }
.fr-label { display: inline-flex; align-items: center; gap: 6px; font-size: .82rem; color: #334155; }
td small.fr { display: block; font-weight: 400; font-size: .72rem; color: var(--color-text-muted); white-space: normal; }
.vino-de { text-decoration: none; font-size: 1rem; padding: 0 4px; }
.sel-tipo, .sel-cert { padding: 7px 9px; border: 1px solid #cbd5e1; border-radius: 6px; }
.sel-cert { max-width: 320px; }
.opc { font-size: .74rem; color: var(--color-text-muted); }
.badge.dev { background: #e0f2fe; color: #075985; margin-right: 4px; }
.edicion { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; margin-bottom: 8px; }
.edicion label { display: inline-flex; align-items: center; gap: 6px; font-size: .82rem; color: #334155; }
.edicion select { padding: 5px 8px; border: 1px solid #cbd5e1; border-radius: 6px; }
.edicion .obs-ed { flex: 1 1 260px; }
.edicion .obs-ed input { flex: 1; }
.anticipo { background: rgba(var(--accent-rgb), 0.05); border-radius: 10px; padding: 12px 14px; margin: 14px 0; }
.ayuda-ant { font-size: .82rem; color: var(--color-text-muted); margin: 4px 0 10px; line-height: 1.45; }
.tabla-ant { width: 100%; margin-top: 10px; font-size: .86rem; border-collapse: collapse; }
.tabla-ant th, .tabla-ant td { padding: 6px 8px; border-bottom: 1px solid #eef1f6; text-align: left; }
.tabla-ant .num { text-align: right; font-variant-numeric: tabular-nums; }
.tabla-ant .obs { color: var(--color-text-muted); font-size: .8rem; }
.sin-ant { font-size: .82rem; color: var(--color-text-muted); margin: 8px 0 0; }
.solapas-obra { display:flex; gap:6px; margin-bottom:14px; flex-wrap:wrap; }
.solapa { padding:8px 16px; border-radius:8px 8px 0 0; background:#eef2f7; color:#334155; text-decoration:none; font-weight:600; font-size:.9rem; }
.solapa.activa { background:#fff; color:var(--color-primary, #b45309); box-shadow:0 -2px 6px rgba(0,0,0,.06); }
.cards3 { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; margin:12px 0; }
.mini { background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:12px 14px; }
.mini .l { font-size:.78rem; color:#64748b; } .mini .n { font-size:1.3rem; font-weight:800; color:#1e293b; margin-top:2px; }
.mini .sub { font-size:.72rem; color:#94a3b8; } .mini.ok { background:#f0fdf4; border-color:#bbf7d0; } .mini.ok .n { color:#166534; }
.alta { background:#f8fafc; border:1px dashed #cbd5e1; border-radius:10px; padding:12px 14px; margin:10px 0; }
.alta-row { display:flex; gap:10px; align-items:end; flex-wrap:wrap; margin:8px 0 4px; }
.alta-row input { padding:7px 9px; border:1px solid #cbd5e1; border-radius:6px; }
.tabla-wrap { overflow-x:auto; }
table { width:100%; border-collapse:collapse; font-size:.85rem; }
th, td { border-bottom:1px solid #e2e8f0; padding:8px 10px; text-align:left; }
th { background:#f8fafc; color:#475569; font-size:.76rem; }
td.num, th.num { text-align:right; white-space:nowrap; }
.badge { padding:2px 8px; border-radius:10px; font-size:.72rem; font-weight:700; }
.badge.cob { background:#dcfce7; color:#166534; } .badge.pre { background:#fef9c3; color:#854d0e; }
.acc button { border:none; background:#eef2f7; border-radius:6px; padding:3px 8px; cursor:pointer; margin-right:4px; }
.btn-comp { background:rgba(21,128,61,0.12); color:#15803d; border-radius:6px; padding:3px 8px; margin-right:4px; text-decoration:none; display:inline-flex; align-items:center; }
</style>
