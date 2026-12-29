<template>
  <!-- Ingresos → Depósito de cheque / Reversa del banco (pedido de un socio,
       08/10/2026). La contadora piensa la plata que entra por cómo entró: "se
       depositó un cheque", "el banco hizo una reversa". El sistema la carga por
       lo que es (un certificado, un préstamo, un recupero), así que esta
       pantalla pregunta qué es y la registra donde va. La reversa de una
       transferencia nuestra no es un ingreso: es un pago que no se hizo, y se
       anula (si no, el mes muestra un ingreso que no existió y la factura queda
       como pagada). -->
  <div class="card ig">
    <div class="card-title">{{ esCheque ? '🏦 Depósito de cheque' : '↩️ Reversa o acreditación del banco' }}</div>
    <p class="ig-ayuda" v-if="esCheque">
      Un cheque que se depositó y ya se acreditó. Cargá los datos del cheque, elegí <strong>qué es esa plata</strong> y el sistema
      la registra donde corresponde: un certificado, un préstamo, otro ingreso.
    </p>
    <p class="ig-ayuda" v-else>
      El banco acreditó plata por una reversa. Según <strong>qué revierte</strong>, es un ingreso (el banco devuelve algo que había
      cobrado) o es un pago nuestro que no se hizo (volvió una transferencia).
    </p>

    <template v-if="!listo">
      <h4 class="ig-paso"><span>1</span> {{ esCheque ? 'El cheque' : 'Lo que acreditó el banco' }}</h4>
      <div class="ig-grid">
        <div class="form-group">
          <label>{{ esCheque ? 'Fecha en que se acreditó' : 'Fecha del extracto' }}</label>
          <input type="date" v-model="d.fecha" :max="hoy" />
        </div>
        <div class="form-group">
          <label>Importe</label>
          <input type="number" step="0.01" min="0" v-model="d.importe" placeholder="0,00" />
        </div>
        <template v-if="esCheque">
          <div class="form-group"><label>N° de cheque</label><input v-model="d.numero" maxlength="40" /></div>
          <div class="form-group"><label>Banco del cheque (opcional)</label><input v-model="d.banco" maxlength="80" /></div>
          <div class="form-group ig-ancho">
            <label>De quién es el cheque</label>
            <input v-model="d.librador" maxlength="150" placeholder="Ej.: Municipalidad de Santiago del Estero" />
          </div>
        </template>
        <div v-else class="form-group ig-ancho">
          <label>Cómo figura en el extracto</label>
          <input v-model="d.detalle" maxlength="200" placeholder="Ej.: REVERSA DE OPERACION / DEV. IMP. DEBITOS" />
        </div>
      </div>

      <h4 class="ig-paso"><span>2</span> ¿Qué es esa plata?</h4>
      <div class="ig-opciones">
        <label v-for="o in opciones" :key="o.id" :class="['ig-op', { activa: que === o.id, aparte: o.ir }]">
          <input type="radio" :value="o.id" v-model="que" @change="alElegir" />
          <span>
            <strong>{{ o.titulo }}</strong>
            <small>{{ o.ayuda }}</small>
          </span>
        </label>
      </div>

      <div v-if="opcion" class="ig-detalle">
        <h4 class="ig-paso"><span>3</span> {{ opcion.paso3 || 'Dónde va' }}</h4>

        <!-- Certificado o anticipo de una obra -->
        <template v-if="que === 'certificado'">
          <div class="ig-grid">
            <div class="form-group">
              <label>Obra</label>
              <select v-model="c.obra_id" @change="alCambiarObra">
                <option value="">Todavía no sé de qué obra es</option>
                <option v-for="o in obras" :key="o.id" :value="String(o.id)">{{ o.nombre }}</option>
              </select>
            </div>
            <div v-if="c.obra_id" class="form-group">
              <label>Es</label>
              <select v-model="c.tipo">
                <option value="certificado_existente">Un certificado ya cargado</option>
                <option value="certificado_nuevo">Un certificado nuevo</option>
                <option value="anticipo">El anticipo</option>
                <option value="fondo_reparo">Un fondo de reparo (devolución)</option>
              </select>
            </div>
            <div v-if="c.obra_id && c.tipo === 'certificado_existente'" class="form-group ig-ancho">
              <label>Certificado</label>
              <select v-model="c.certificado_id">
                <option value="">{{ presentados.length ? 'Elegir...' : 'No hay certificados presentados sin cobrar' }}</option>
                <option v-for="ct in presentados" :key="ct.id" :value="String(ct.id)">
                  {{ ct.tipo === 'devolucion_fondo_reparo' ? (ct.numero ? 'Fondo de reparo del cert. N° ' + ct.numero : 'Fondo de reparo') : 'N° ' + ct.numero }}
                  · presentado {{ formatFecha(ct.fecha_presentacion) }} · ${{ fmt(ct.monto) }}
                </option>
              </select>
            </div>
            <template v-if="c.obra_id && c.tipo === 'certificado_nuevo'">
              <div class="form-group"><label>N° de certificado</label><input v-model="c.numero" maxlength="40" /></div>
              <div class="form-group"><label>Presentado el (opcional)</label><input type="date" v-model="c.fecha_presentacion" :max="d.fecha || hoy" /></div>
            </template>
          </div>
          <p v-if="!c.obra_id" class="ig-nota">
            Queda como <strong>cobro sin obra asignada</strong>: entra a la caja hoy y se imputa a la obra cuando se sepa, desde Ingresos.
          </p>
          <p v-else-if="avisoMonto" class="ig-nota ig-alerta">{{ avisoMonto }}</p>
          <p v-else-if="c.tipo === 'fondo_reparo'" class="ig-nota">La devolución del fondo de reparo queda cobrada en la fecha en que se acreditó el cheque, sin certificado (se le puede elegir después, desde la obra).</p>
          <p v-else class="ig-nota">El certificado queda cobrado en la fecha en que se acreditó el cheque.</p>
        </template>

        <!-- Préstamo de un socio -->
        <template v-else-if="que === 'socio'">
          <div class="ig-grid">
            <div class="form-group">
              <label>Socio</label>
              <select v-model="s.socio_id">
                <option value="">Elegir...</option>
                <option v-for="x in socios" :key="x.id" :value="String(x.id)">{{ x.nombre }}</option>
              </select>
            </div>
            <div class="form-group ig-ancho"><label>Descripción (opcional)</label><input v-model="s.descripcion" maxlength="300" /></div>
          </div>
          <p class="ig-nota">Queda en la cuenta del socio como préstamo: entra a la caja pero no es resultado, porque se le devuelve.</p>
        </template>

        <!-- Préstamo de otra empresa -->
        <template v-else-if="que === 'empresa'">
          <div class="ig-grid">
            <div class="form-group">
              <label>Empresa</label>
              <select v-model="e.cuenta_id">
                <option value="">Elegir...</option>
                <option v-for="x in cuentas" :key="x.id" :value="String(x.id)">{{ x.nombre }}</option>
              </select>
            </div>
            <div class="form-group ig-ancho"><label>Concepto</label><input v-model="e.concepto" maxlength="200" /></div>
          </div>
          <p class="ig-nota">Queda como deuda con esa empresa, en Deudas y créditos con otras empresas: entra a la caja pero no es resultado.</p>
        </template>

        <!-- Un ingreso que no se devuelve: recupero, reintegro, devolución del banco -->
        <template v-else-if="que === 'otro' || que === 'cargo'">
          <div v-if="rubros.length" class="ig-grid">
            <div class="form-group">
              <label>Rubro</label>
              <select v-model="o.rubro_id" @change="o.concepto_id = ''">
                <option value="">Elegir...</option>
                <option v-for="r in rubros" :key="r.id" :value="String(r.id)">{{ r.nombre }}</option>
              </select>
            </div>
            <div v-if="conceptosDelRubro.length" class="form-group">
              <label>Concepto</label>
              <select v-model="o.concepto_id">
                <option value="">Elegir...</option>
                <option v-for="x in conceptosDelRubro" :key="x.id" :value="String(x.id)">{{ x.nombre }}</option>
              </select>
            </div>
            <div class="form-group ig-ancho"><label>Descripción</label><input v-model="o.descripcion" maxlength="300" /></div>
          </div>
          <p v-else class="ig-nota ig-alerta">
            Todavía no hay rubros de ingreso. Se agregan en
            <router-link :to="{ name: 'CatalogoGastos', query: { categoria: 'ingresos' } }">Rubros y conceptos de ingreso</router-link>.
          </p>
          <p class="ig-nota">
            Va a <strong>Otros ingresos</strong> y suma al resultado del mes.
            <template v-if="que === 'cargo'">El gasto bancario queda como está: así el total de egresos sigue coincidiendo con el extracto.</template>
          </p>
        </template>

        <!-- Volvió una transferencia nuestra: se anula el pago -->
        <template v-else-if="que === 'transferencia'">
          <p class="ig-nota" style="margin-top:0;">
            No es un ingreso: la transferencia no llegó, así que <strong>el pago no se hizo</strong>. Se anula el pago y la factura vuelve a
            quedar pendiente; cuando se vuelva a transferir, se registra el pago de nuevo.
          </p>
          <div v-if="!puedeBuscar" class="ig-nota">Completá la fecha y el importe de arriba para buscar el pago.</div>
          <div v-else-if="buscandoPagos" class="ig-nota">Buscando pagos...</div>
          <template v-else>
            <p v-if="!pagosCandidatos.length" class="ig-nota ig-alerta">
              No hay pagos confirmados de ${{ fmt(d.importe) }} en los 60 días anteriores. Revisá el importe, o buscalo en los pagos del proveedor.
              Si lo que volvió es un cheque, se marca rechazado en Cheques.
            </p>
            <div v-for="p in pagosCandidatos" :key="p.id" class="ig-pago">
              <div>
                <strong>{{ formatFecha(p.fecha) }} · ${{ fmt(p.importe) }}</strong> · {{ p.medio }}
                <small>{{ aQuienPaga(p) }}</small>
              </div>
              <button class="btn-action" :disabled="guardando" @click="anularPago(p)">Anular este pago</button>
            </div>
          </template>
        </template>

        <!-- Lo que se carga en su propia pantalla -->
        <template v-else-if="opcion.ir">
          <p class="ig-nota" style="margin-top:0;">{{ opcion.explicacion }}</p>
          <router-link :to="opcion.ir" class="btn-action ig-ir">{{ opcion.boton }}</router-link>
        </template>

        <button v-if="!opcion.ir && que !== 'transferencia'" class="btn-action ig-guardar" :disabled="guardando" @click="registrar">
          {{ guardando ? 'Registrando...' : 'Registrar' }}
        </button>
      </div>
    </template>

    <!-- Hecho -->
    <div v-else class="ig-listo">
      <div class="ig-listo-tit">✓ {{ listo.texto }}</div>
      <p v-if="listo.detalle" class="ig-nota">{{ listo.detalle }}</p>
      <div class="ig-listo-acc">
        <router-link v-if="listo.ir" :to="listo.ir" class="btn-action">{{ listo.boton }}</router-link>
        <button class="btn-action ig-plano" @click="reiniciar">{{ esCheque ? 'Cargar otro cheque' : 'Cargar otra reversa' }}</button>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { cargarCobro } from "../utils/cobroRepetido.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import { formatFecha, hoyArgentina } from "../utils/fechas.js";

const OPCIONES_CHEQUE = [
  { id: "certificado", titulo: "Cobro de un certificado o de un anticipo", ayuda: "Lo pagó el comitente: la Municipalidad, el Gobierno.", paso3: "De qué obra" },
  { id: "socio", titulo: "Préstamo de un socio", ayuda: "Plata que pone un socio y se le devuelve.", paso3: "Qué socio" },
  { id: "empresa", titulo: "Préstamo de otra empresa", ayuda: "MDF, Segundo Siglo, una UTE: queda como deuda.", paso3: "Qué empresa" },
  { id: "otro", titulo: "Otro ingreso que no se devuelve", ayuda: "Un reintegro, un recupero, la venta de algo.", paso3: "Rubro del ingreso" },
  {
    id: "devuelven", titulo: "Otra empresa nos devuelve lo que le prestamos", ayuda: "Cancela un crédito que ya está cargado.",
    ir: { name: "CuentasRelacionadas" }, boton: "Ir a Deudas y créditos",
    explicacion: "Se registra como cobro del crédito, en la cuenta de esa empresa: así el crédito baja. No es un ingreso nuevo.",
  },
  {
    id: "proveedor", titulo: "Un proveedor nos devuelve lo que le pagamos de más", ayuda: "Un saldo a favor que el proveedor devuelve.",
    ir: { name: "SaldosAFavor" }, boton: "Ir a Saldos a favor",
    explicacion: "Se registra en Saldos a favor, en el proveedor: entra a la caja como recupero y el saldo a favor baja.",
  },
  {
    id: "descuento", titulo: "El banco lo adelantó cobrando intereses", ayuda: "Un cheque a fecha que se descontó.",
    ir: { name: "DocumentosDescontados" }, boton: "Ir a Documentos descontados",
    explicacion: "Se carga como documento descontado: los intereses quedan como gasto financiero y el cheque cobra lo que corresponda.",
  },
];
const OPCIONES_REVERSA = [
  {
    id: "cargo", titulo: "El banco devuelve algo que había cobrado", paso3: "Rubro del ingreso",
    ayuda: "Una comisión, el impuesto a los débitos y créditos, un sellado, el mantenimiento de cuenta.",
  },
  {
    id: "transferencia", titulo: "Volvió una transferencia que hicimos", paso3: "Qué pago volvió",
    ayuda: "No se pudo acreditar al proveedor o al empleado: el pago no se hizo.",
  },
  { id: "otro", titulo: "Otra cosa que entra y no se devuelve", ayuda: "Se carga como otro ingreso, con su rubro.", paso3: "Rubro del ingreso" },
];

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const datosVacios = () => ({ fecha: hoyArgentina(), importe: "", numero: "", banco: "", librador: "", detalle: "" });
const restarDias = (f, n) => {
  const [a, m, dd] = String(f).split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, dd - n)).toISOString().slice(0, 10);
};

export default {
  name: "IngresoGuiadoView",
  props: { modo: { type: String, default: "cheque" } },
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() {
    return {
      d: datosVacios(), que: "", guardando: false, listo: null,
      obras: [], socios: [], cuentas: [], rubros: [], certificadosDe: {},
      c: { obra_id: "", tipo: "certificado_existente", certificado_id: "", numero: "", fecha_presentacion: "" },
      s: { socio_id: "", descripcion: "" },
      e: { cuenta_id: "", concepto: "Préstamo recibido" },
      o: { rubro_id: "", concepto_id: "", descripcion: "" },
      pagos: [], buscandoPagos: false, pagosBuscados: "",
    };
  },
  computed: {
    esCheque() { return this.modo !== "reversa"; },
    hoy() { return hoyArgentina(); },
    opciones() { return this.esCheque ? OPCIONES_CHEQUE : OPCIONES_REVERSA; },
    opcion() { return this.opciones.find((x) => x.id === this.que) || null; },
    importe() { return r2(this.d.importe); },
    referencia() {
      if (!this.esCheque) return this.d.detalle ? String(this.d.detalle).trim() : null;
      return [this.d.numero && `Cheque N° ${String(this.d.numero).trim()}`, this.d.banco && String(this.d.banco).trim()].filter(Boolean).join(" · ") || null;
    },
    presentados() {
      return (this.certificadosDe[this.c.obra_id] || [])
        .filter((x) => x.estado !== "cobrado" && (!this.d.fecha || String(x.fecha_presentacion).slice(0, 10) <= this.d.fecha));
    },
    certElegido() { return this.presentados.find((x) => x.id === Number(this.c.certificado_id)) || null; },
    avisoMonto() {
      const ct = this.certElegido;
      if (!ct || !this.importe) return "";
      const m = r2(ct.monto);
      if (m > this.importe + 0.01) return `El certificado es por $${this.fmt(m)} y el cheque por $${this.fmt(this.importe)}: no alcanza para cobrarlo. Si se cobró con más de un cheque, cargá este como "Todavía no sé de qué obra es" y avisá.`;
      if (m < this.importe - 0.01) return `El certificado es por $${this.fmt(m)}: los $${this.fmt(this.importe - m)} que sobran quedan como cobro sin obra asignada, para imputarlos después.`;
      return "";
    },
    conceptosDelRubro() {
      return (this.rubros.find((r) => r.id === Number(this.o.rubro_id))?.conceptos || []).filter((x) => x.activo !== false);
    },
    puedeBuscar() { return !!this.d.fecha && this.importe > 0; },
    pagosCandidatos() {
      // El importe exacto (un centavo de tolerancia), sin cheques: un cheque que
      // vuelve se marca rechazado en Cheques.
      return this.pagos.filter((p) => Math.abs(r2(p.importe) - this.importe) <= 0.01 && !p.cheque_id && p.medio !== "saldo_a_favor");
    },
  },
  watch: {
    modo() { this.reiniciar(); },
    // La búsqueda de pagos sigue a la fecha y al importe.
    "d.fecha"() { if (this.que === "transferencia") this.buscarPagos(); },
    "d.importe"() { if (this.que === "transferencia") this.buscarPagos(); },
  },
  methods: {
    formatFecha,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    reiniciar() {
      this.d = datosVacios(); this.que = ""; this.listo = null; this.pagos = [];
      this.c = { obra_id: "", tipo: "certificado_existente", certificado_id: "", numero: "", fecha_presentacion: "" };
      this.s = { socio_id: "", descripcion: "" };
      this.e = { cuenta_id: "", concepto: "Préstamo recibido" };
      this.o = { rubro_id: "", concepto_id: "", descripcion: "" };
    },
    alElegir() {
      if (this.que === "transferencia") this.buscarPagos();
      if (this.que === "cargo" || this.que === "otro") {
        // La devolución de un cargo del banco va casi siempre al rubro de las comisiones.
        if (this.que === "cargo" && !this.o.rubro_id) {
          const r = this.rubros.find((x) => /banc|comisi/i.test(x.nombre));
          if (r) this.o.rubro_id = String(r.id);
        }
        if (!this.o.descripcion) {
          this.o.descripcion = this.esCheque
            ? [`Cheque depositado`, this.d.librador && `de ${this.d.librador}`].filter(Boolean).join(" ")
            : (this.d.detalle ? `Reversa del banco: ${this.d.detalle}` : "Reversa del banco");
        }
      }
    },
    async alCambiarObra() {
      this.c.certificado_id = "";
      const id = this.c.obra_id;
      if (!id || this.certificadosDe[id]) return;
      try {
        const lista = (await api.get("/certificados", { params: { obra_id: id } })).data || [];
        this.certificadosDe = { ...this.certificadosDe, [id]: lista };
      } catch { this.certificadosDe = { ...this.certificadosDe, [id]: [] }; }
    },
    async buscarPagos() {
      if (!this.puedeBuscar) { this.pagos = []; return; }
      const clave = `${this.d.fecha}|${this.importe}`;
      if (clave === this.pagosBuscados) return;
      this.buscandoPagos = true;
      try {
        const { data } = await api.get("/pagos", { params: { fecha_desde: restarDias(this.d.fecha, 60), fecha_hasta: this.d.fecha, estado: "confirmado" } });
        this.pagos = data.pagos || [];
        this.pagosBuscados = clave;
      } catch { this.pagos = []; } finally { this.buscandoPagos = false; }
    },
    aQuienPaga(p) {
      const partes = (p.imputaciones || []).map((i) => {
        const g = i.gasto || i.gastoAdmin;
        if (!g) return null;
        const quien = g.proveedor || g.descripcion || "gasto";
        return i.gasto ? `${quien}${g.obra?.nombre ? ` (${g.obra.nombre})` : ""}` : `${quien} (oficina)`;
      }).filter(Boolean);
      return partes.length ? `Paga: ${partes.join(" · ")}` : (p.tercero || p.observaciones || "Sin factura imputada");
    },

    validarDatos() {
      if (!this.d.fecha) return "Falta la fecha.";
      if (!(this.importe > 0)) return "Falta el importe.";
      if (this.esCheque && !String(this.d.numero).trim() && this.que === "socio") return "Falta el número del cheque.";
      return "";
    },
    async registrar() {
      const falta = this.validarDatos();
      if (falta) { this.toast.warning(falta); return; }
      this.guardando = true;
      try {
        if (this.que === "certificado") await this.registrarCertificado();
        else if (this.que === "socio") await this.registrarSocio();
        else if (this.que === "empresa") await this.registrarEmpresa();
        else await this.registrarOtroIngreso();
      } catch (err) {
        this.toast.error(err.response?.data?.message || err.response?.data?.error || err.message || "No se pudo registrar");
      } finally { this.guardando = false; }
    },
    // El cobro entra siempre como un cobro (con la referencia del cheque) y,
    // si se sabe de qué es, se imputa en el momento: así queda dicho con qué
    // cheque se cobró el certificado, y si no alcanza, lo que sobra espera.
    async registrarCertificado() {
      const c = this.c;
      if (c.obra_id) {
        if (c.tipo === "certificado_existente" && !c.certificado_id) throw new Error("Elegí el certificado.");
        if (c.tipo === "certificado_existente" && this.certElegido && r2(this.certElegido.monto) > this.importe + 0.01) throw new Error(this.avisoMonto);
        if (c.tipo === "certificado_nuevo" && !String(c.numero).trim()) throw new Error("Falta el número de certificado.");
      }
      const cargado = await cargarCobro("/cobros-sin-imputar", {
        fecha: this.d.fecha, importe: this.importe, pagador: this.d.librador || null, referencia: this.referencia,
        observaciones: "Depósito de cheque",
      });
      if (!cargado) return;
      const cobro = cargado.data;
      if (!c.obra_id) {
        this.listo = {
          texto: `Cobro de $${this.fmt(this.importe)} registrado sin obra asignada.`,
          detalle: "Ya cuenta en la caja. Cuando se sepa de qué obra es, se imputa desde Ingresos → Certificados de obra.",
          ir: { name: "Ingresos" }, boton: "Ver los cobros sin obra",
        };
        return;
      }
      const obra = this.obras.find((o) => o.id === Number(c.obra_id));
      const parte = c.tipo === "certificado_existente" ? { tipo: c.tipo, certificado_id: Number(c.certificado_id) }
        : { tipo: c.tipo, obra_id: Number(c.obra_id), monto: this.importe, numero: c.numero || undefined, fecha_presentacion: c.fecha_presentacion || undefined };
      try {
        const r = (await api.post(`/cobros-sin-imputar/${cobro.id}/imputar`, { imputaciones: [parte] })).data;
        this.listo = {
          texto: c.tipo === "anticipo" ? `Anticipo de ${obra?.nombre} cobrado el ${formatFecha(this.d.fecha)}.`
            : c.tipo === "fondo_reparo" ? `Fondo de reparo de ${obra?.nombre} cobrado el ${formatFecha(this.d.fecha)}.`
            : `Certificado de ${obra?.nombre} cobrado el ${formatFecha(this.d.fecha)}.`,
          detalle: r.saldo > 0.005 ? `Quedan $${this.fmt(r.saldo)} del cheque sin imputar: se imputan desde Ingresos.` : null,
          ir: { name: "IngresosObra", params: { obraId: c.obra_id } }, boton: "Ver los ingresos de la obra",
        };
      } catch (err) {
        // El cobro quedó cargado: lo que no se pudo es imputarlo.
        this.listo = {
          texto: `El cheque quedó registrado como cobro sin obra asignada, pero no se pudo imputar.`,
          detalle: err.response?.data?.message || "Imputalo desde Ingresos → Certificados de obra.",
          ir: { name: "Ingresos" }, boton: "Ir a imputarlo",
        };
      }
    },
    async registrarSocio() {
      if (!this.s.socio_id) throw new Error("Elegí el socio.");
      const body = {
        socio_id: Number(this.s.socio_id), tipo: "aporte", fecha: this.d.fecha, importe: this.importe, forma: "cheque",
        descripcion: this.s.descripcion || "Préstamo con cheque depositado", referencia: this.referencia,
        cheque: { numero: String(this.d.numero).trim(), banco: this.d.banco || null, fecha_vencimiento: this.d.fecha, fecha_cobro: this.d.fecha },
      };
      try {
        await api.post("/socios/movimientos", body);
      } catch (err) {
        if (err.response?.data?.codigo === "CHEQUE_DUPLICADO" && confirm(err.response.data.message)) {
          await api.post("/socios/movimientos", { ...body, permitir_duplicado: true });
        } else throw err;
      }
      const socio = this.socios.find((x) => x.id === Number(this.s.socio_id));
      this.listo = {
        texto: `Préstamo de ${socio?.nombre} por $${this.fmt(this.importe)} registrado.`,
        detalle: "Quedó en su cuenta: entra a la caja pero no es resultado.",
        ir: { name: "Socios" }, boton: "Ver Socios",
      };
    },
    async registrarEmpresa() {
      if (!this.e.cuenta_id) throw new Error("Elegí la empresa.");
      await api.post(`/cuentas-relacionadas/${this.e.cuenta_id}/obligaciones`, {
        sentido: "debemos", tipo: "dinero", moneda: "ARS", fecha: this.d.fecha, importe: this.importe,
        concepto: this.e.concepto || "Préstamo recibido", observaciones: this.referencia ? `Depósito de ${this.referencia}` : "Depósito de cheque",
      });
      const cuenta = this.cuentas.find((x) => x.id === Number(this.e.cuenta_id));
      this.listo = {
        texto: `Préstamo de ${cuenta?.nombre} por $${this.fmt(this.importe)} registrado.`,
        detalle: "Quedó como deuda con esa empresa: entra a la caja pero no es resultado.",
        ir: { name: "CuentasRelacionadas" }, boton: "Ver Deudas y créditos",
      };
    },
    async registrarOtroIngreso() {
      const o = this.o;
      if (!o.rubro_id) throw new Error("Elegí el rubro del ingreso.");
      if (this.conceptosDelRubro.length && !o.concepto_id) throw new Error("Elegí el concepto.");
      if (String(o.descripcion || "").trim().length < 3) throw new Error("Falta la descripción.");
      await api.post("/flujo-caja/movimientos", {
        sentido: "entrada", fecha: this.d.fecha, importe: this.importe, rubro_id: Number(o.rubro_id), concepto_id: o.concepto_id ? Number(o.concepto_id) : null,
        descripcion: String(o.descripcion).trim(), forma_pago: this.esCheque ? "cheque" : "otro",
        contraparte: this.esCheque ? (this.d.librador || null) : "Banco", banco: this.esCheque ? (this.d.banco || null) : null,
        referencia: this.esCheque ? (this.d.numero ? String(this.d.numero).trim() : null) : this.referencia,
      });
      this.listo = {
        texto: `Ingreso de $${this.fmt(this.importe)} registrado en Otros ingresos.`,
        detalle: "Suma al resultado del mes.",
        ir: { name: "OtrosIngresos" }, boton: "Ver Otros ingresos",
      };
    },
    async anularPago(p) {
      const quien = this.aQuienPaga(p);
      if (!confirm(`¿Anular el pago de $${this.fmt(p.importe)} del ${formatFecha(p.fecha)}? ${quien}.\nLa factura vuelve a quedar pendiente de pago.`)) return;
      this.guardando = true;
      try {
        const nota = `Anulado: el banco revirtió la transferencia el ${formatFecha(this.d.fecha)}${this.d.detalle ? ` (${this.d.detalle})` : ""}.`;
        await api.put(`/pagos/${p.id}`, { estado: "anulado", observaciones: [p.observaciones, nota].filter(Boolean).join(" · ") });
        this.listo = {
          texto: `Pago del ${formatFecha(p.fecha)} anulado.`,
          detalle: `${quien}. La factura vuelve a quedar pendiente; cuando se vuelva a transferir, se registra el pago de nuevo.`,
        };
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo anular el pago");
      } finally { this.guardando = false; }
    },
  },
  async mounted() {
    const traer = async (ruta, sacar) => { try { return sacar((await api.get(ruta)).data); } catch { return []; } };
    const [obras, socios, cuentas, rubros] = await Promise.all([
      traer("/obras", (d) => d || []),
      traer("/socios", (d) => (d.socios || []).filter((s) => s.activo !== false)),
      traer("/cuentas-relacionadas", (d) => (d.cuentas || []).filter((x) => !x.solo_facturas_iva)),
      traer("/catalogo-gastos?activos=1", (d) => (d.rubros || []).filter((r) => r.destino === "ingreso" || r.naturaleza === "ingreso")),
    ]);
    Object.assign(this, { obras, socios, cuentas, rubros });
  },
};
</script>

<style scoped>
.ig { max-width: 980px; }
.ig-ayuda { color: var(--color-text-muted); font-size: 0.9rem; margin: 6px 0 4px; }
.ig-paso { display: flex; align-items: center; gap: 8px; margin: 18px 0 8px; font-size: 0.95rem; color: var(--color-accent); }
.ig-paso span { display: inline-flex; width: 22px; height: 22px; border-radius: 50%; align-items: center; justify-content: center;
  background: var(--color-accent); color: #fff; font-size: 0.78rem; }
.ig-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 0 14px; }
.ig-ancho { grid-column: 1 / -1; }
.ig-opciones { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 8px; }
.ig-op { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border: 1.5px solid var(--color-surface-2); border-radius: 10px; cursor: pointer; }
.ig-op input { width: auto; margin-top: 3px; }
.ig-op span { display: flex; flex-direction: column; gap: 2px; }
.ig-op small { color: var(--color-text-muted); font-size: 0.8rem; }
.ig-op.aparte { border-style: dashed; }
.ig-op.activa { border-color: var(--color-accent); background: var(--color-accent-dim); border-style: solid; }
.ig-detalle { margin-top: 6px; padding: 4px 14px 14px; border-radius: 10px; background: rgba(var(--accent-rgb), 0.04); }
.ig-nota { color: var(--color-text-muted); font-size: 0.84rem; margin: 6px 0 10px; }
.ig-alerta { color: #92400e; background: rgba(180, 83, 9, 0.1); padding: 8px 10px; border-radius: 8px; }
.ig-guardar { margin-top: 4px; min-width: 180px; }
.ig-ir { display: inline-block; text-decoration: none; }
.ig-pago { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; padding: 10px 12px;
  border: 1.5px solid var(--color-surface-2); border-radius: 10px; margin-bottom: 8px; }
.ig-pago small { display: block; color: var(--color-text-muted); font-size: 0.8rem; margin-top: 2px; }
.ig-listo { margin-top: 14px; padding: 14px 16px; border-radius: 10px; background: rgba(21, 128, 61, 0.08); }
.ig-listo-tit { font-weight: 700; color: #166534; }
.ig-listo-acc { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 10px; }
.ig-listo-acc a { text-decoration: none; }
.ig-plano { background: #6b7280; }
</style>
