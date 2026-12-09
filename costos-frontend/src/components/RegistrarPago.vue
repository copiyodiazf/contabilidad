<template>
  <div class="modal-overlay" @click.self="$emit('cerrar')">
    <div class="modal-box">
      <div class="modal-header">
        <h3>{{ pagadoCompleto ? 'Pagos del gasto' : 'Registrar pago' }}</h3>
        <button @click="$emit('cerrar')" class="modal-close">✕</button>
      </div>

      <div style="padding:20px;">
        <!-- Qué se está pagando y cuánto falta. Es lo primero que hay que ver. -->
        <div class="comprobante">
          <div class="comp-desc">{{ gasto.descripcion }}</div>
          <div class="comp-datos" v-if="esPersonal">
            <span v-if="gasto.proveedor">{{ gasto.proveedor }}</span>
            <span v-if="gasto.cuit">· CUIT {{ gasto.cuit }}</span>
          </div>
          <div class="comp-datos" v-else>
            <span v-if="gasto.proveedor">{{ gasto.proveedor }}</span>
            <span v-if="gasto.nro_comprobante">· Factura {{ gasto.nro_comprobante }}</span>
          </div>
          <div class="comp-cifras">
            <div><span class="et">Total</span><strong>${{ fmt(monto) }}</strong></div>
            <div><span class="et">Ya pagado</span><strong>${{ fmt(pagado.cubierto) }}</strong></div>
            <div class="debe"><span class="et">Falta</span><strong>${{ fmt(pagado.saldo) }}</strong></div>
          </div>
          <!-- Una factura en dólares se debe en dólares: los pesos de arriba son
               al cambio de la factura. -->
          <div v-if="gastoEnDolares" class="comp-usd">
            Factura en dólares: US$ {{ fmt(comp.monto_moneda) }} a ${{ fmt(tcGasto) }} ·
            falta <strong>US$ {{ fmt(pagado.saldo / tcGasto) }}</strong>
          </div>
        </div>

        <!-- Los pagos que ya tiene el gasto. Antes no había dónde corregirlos:
             una póliza cargada como pagada por el bruto, cuando se debitó el
             neto, quedaba mal y la nota de crédito no se podía restar. -->
        <div v-if="pagosCargados.length" class="pagos-cargados">
          <div class="cp-titulo">Pagos cargados</div>
          <div v-for="i in pagosCargados" :key="i.id" class="cp-fila">
            <span class="cp-dato">
              {{ fechaCorta(i.pago.fecha) }} · {{ medioDe(i.pago) }} · <b>${{ fmt(i.importe) }}</b>
              <small v-if="i.pago.estado === 'previsto'"> (previsto)</small>
            </span>
            <span class="pc-acciones">
              <button v-if="corregible(i)" type="button" class="btn-sm btn-edit" :disabled="guardando" @click="corregirImporte(i)">Corregir importe</button>
              <button v-if="authStore.isAdmin" type="button" class="btn-sm btn-delete" :disabled="guardando" @click="borrarPago(i)">Borrar</button>
            </span>
          </div>
          <small>¿Se pagó menos de lo cargado (por ejemplo el neto de una póliza con nota de crédito)? Corregí el importe acá.</small>
        </div>

        <!-- Un gasto con cheques se paga cuando se debita cada cheque: eso no
             es un pago nuevo, es marcar el cheque. Antes estaba solo en
             Dinero → Cheques, y desde acá el sistema rechazaba el "pago". -->
        <div v-if="chequesSinDebitar.length" class="cheques-pend">
          <div class="cp-titulo">¿Se debitó un cheque de este gasto? Marcalo acá:</div>
          <div v-for="ch in chequesSinDebitar" :key="ch.id" class="cp-fila">
            <span class="cp-dato">
              N° {{ ch.numero }}<template v-if="ch.banco"> · {{ ch.banco }}</template>
              · vence {{ fechaCorta(ch.fecha_vencimiento) }} · <b>${{ fmt(ch.importe) }}</b>
            </span>
            <label class="cp-fecha">debitado el
              <input type="date" v-model="fechasDebito[ch.id]" :max="hoy" />
            </label>
            <button type="button" class="btn-action cp-btn" :disabled="guardando" @click="marcarDebitado(ch)">
              Se debitó
            </button>
          </div>
          <small>Para un pago que no es de estos cheques (otra parte en transferencia o efectivo), usá el formulario de abajo.</small>
        </div>

        <!-- El proveedor tiene saldo a favor de la empresa (una factura suya
             pagada de más): se ofrece usarlo antes que sacar plata. -->
        <div v-if="puedeUsarSaldo" class="saldo-favor">
          <span>
            <strong>{{ saldoAFavor.proveedor || 'El proveedor' }}</strong> tiene
            <strong>${{ fmt(saldoAFavor.disponible) }}</strong> a favor de la empresa (de una factura pagada de más).
          </span>
          <button type="button" class="btn-action cp-btn" @click="usarSaldo">Usarlo en este pago</button>
        </div>

        <!-- Pagado completo: no hay nada que registrar. Se abre para ver los
             pagos de arriba y borrar uno mal cargado (09/12/2026). -->
        <p v-if="pagadoCompleto" class="nota-pagado">
          Este gasto está pagado completo. Si un pago está mal o repetido, borralo arriba
          <template v-if="!authStore.isAdmin">(lo puede hacer un usuario administrador)</template>
          y después corregí el gasto si hace falta.
        </p>
        <template v-else>
        <!-- La moneda del pago (utils/moneda.js). Contra una factura en dólares
             se cancelan dólares, salgan en pesos o en dólares: lo que cambia es
             cuántos pesos salen, al dólar del día. -->
        <div class="fila">
          <div class="form-group">
            <label>La plata sale en</label>
            <div class="opciones-moneda">
              <button type="button" :class="{ activa: form.moneda !== 'USD' }" @click="form.moneda = 'ARS'">$ Pesos</button>
              <button type="button" :class="{ activa: form.moneda === 'USD' }" @click="form.moneda = 'USD'">US$ Dólares</button>
            </div>
          </div>
          <div class="form-group" v-if="enDolares">
            <label>Dólar del día del pago *</label>
            <input type="number" v-model="form.tipo_cambio" step="0.0001" min="0" @input="tcManual = true" />
            <small v-if="bna">BNA del {{ fechaCorta(bna.fecha) }}: ${{ fmt(bna.venta) }}
              <button v-if="Number(form.tipo_cambio) !== bna.venta" type="button" class="link" @click="form.tipo_cambio = bna.venta; tcManual = false">usar</button>
            </small>
            <small v-else-if="errorBna" style="color:#b91c1c;">{{ errorBna }}</small>
          </div>
        </div>

        <div class="form-group">
          <label>{{ enDolares ? 'Dólares' : 'Importe' }} *</label>
          <input type="number" v-model="form.importe" step="0.01" min="0" :max="maximoInput" />
          <button type="button" class="link" @click="form.importe = maximoInput">
            Cancelar todo el saldo ({{ enDolares ? 'US$ ' : '$' }}{{ fmt(maximoInput) }})
          </button>
          <small v-if="enDolares && Number(form.importe) > 0 && tcPago" class="cuenta-usd">
            Salen <strong>${{ fmt(pesosQueSalen) }}</strong> en pesos<template v-if="form.moneda === 'USD'"> (US$ {{ fmt(form.importe) }})</template>.
            <template v-if="gastoEnDolares && Math.abs(diferenciaCambio) >= 0.01">
              Cancelan ${{ fmt(pesosQueSalen - diferenciaCambio) }} de la factura y
              <strong>${{ fmt(Math.abs(diferenciaCambio)) }}</strong> son diferencia de cambio {{ diferenciaCambio > 0 ? 'en contra' : 'a favor' }}.
            </template>
          </small>
          <small v-if="pagado.comprometido > 0 || pagado.en_cheques > 0">
            ${{ fmt(Number(pagado.comprometido || 0) + Number(pagado.en_cheques || 0)) }} ya están comprometidos en
            cheques entregados que todavía no se debitaron. Entre todos los medios de pago no se puede pasar
            el total del comprobante.
          </small>
          <!-- Pago mixto: el gasto se paga con cheques y esta plata es otra
               parte del mismo gasto (el 30% en dos transferencias, o una que
               quedó sin cargar). Se pide explícito porque, si no, sería el
               mismo pago cargado dos veces. -->
          <label v-if="ofreceAmpliar" class="ampliar">
            <input type="checkbox" v-model="form.ampliar_gasto" />
            Es otra parte de este gasto, pagada aparte de los cheques: sumarla al gasto
            <span>El gasto pasa a valer sus cheques más lo que se pagó en el momento.</span>
          </label>
        </div>

        <div class="fila">
          <div class="form-group">
            <label>Fecha *</label>
            <input type="date" v-model="form.fecha" :max="form.estado === 'previsto' ? null : hoy" />
          </div>
          <div class="form-group">
            <label>Medio *</label>
            <select v-model="form.medio">
              <option value="efectivo">Efectivo</option>
              <option value="transferencia">Transferencia</option>
              <option value="debito_automatico">Débito automático</option>
              <option value="cheque">Cheque</option>
              <option value="tarjeta">Tarjeta</option>
              <option value="otro">Otro</option>
              <option v-if="puedeUsarSaldo || form.medio === 'saldo_a_favor'" value="saldo_a_favor">
                Saldo a favor con el proveedor (${{ fmt(saldoAFavor.disponible) }})
              </option>
            </select>
            <small v-if="form.medio === 'saldo_a_favor'">
              No sale plata: se usa lo que se le pagó de más en otra factura. No vuelve a contar como costo.
            </small>
          </div>
        </div>

        <!-- Si el gasto tiene cheques sin debitar, se elige cuál se pagó:
             registrar el pago deja ese cheque pagado. -->
        <div class="form-group" v-if="form.medio === 'cheque' && chequesPendientes.length && !gastoEnDolares">
          <label>¿Qué cheque se debitó?</label>
          <select v-model="form.cheque_id" @change="elegirCheque">
            <option :value="null">— Un cheque que NO es de este gasto (es un pago nuevo) —</option>
            <option v-for="c in chequesPendientes" :key="c.id" :value="c.id">
              N° {{ c.numero }}{{ c.banco ? ` (${c.banco})` : '' }} · vence {{ fechaCorta(c.fecha_vencimiento) }} · ${{ fmt(c.importe) }}
            </option>
          </select>
          <small v-if="form.cheque_id">Al registrar el pago, el cheque queda marcado como pagado.</small>
        </div>

        <div class="form-group" v-if="!form.cheque_id && form.medio !== 'saldo_a_favor'">
          <label>Estado</label>
          <select v-model="form.estado">
            <option value="confirmado">Ya salió la plata</option>
            <option value="previsto">Todavía no salió (cheque a vencer)</option>
          </select>
          <!-- La diferencia no es cosmética: define qué cuenta como caja. -->
          <small v-if="form.estado === 'previsto'">
            Cubre la deuda con el proveedor, pero no cuenta como plata que salió.
          </small>
        </div>

        <div class="fila" v-if="form.medio === 'cheque' || form.medio === 'transferencia'">
          <div class="form-group">
            <label>Banco</label>
            <input type="text" v-model="form.banco" list="lista-bancos-pago" placeholder="Banco" />
            <datalist id="lista-bancos-pago"><option v-for="b in bancos" :key="b.id" :value="b.nombre" /></datalist>
          </div>
          <div class="form-group">
            <label>{{ form.medio === 'cheque' ? 'N° de cheque' : 'N° de operación' }}</label>
            <input type="text" v-model="form.referencia" />
          </div>
        </div>

        <div class="form-group tercero" v-if="form.medio !== 'saldo_a_favor'">
          <label>¿Quién lo pagó?</label>
          <select v-model="form.quien">
            <option value="empresa">La empresa</option>
            <option value="socio">Un socio, de su bolsillo</option>
            <option value="otra">Otra empresa por nosotros</option>
            <option v-if="cajasAbiertas.length" value="caja">Desde la caja de un socio (plata de la empresa)</option>
          </select>
          <template v-if="form.quien === 'socio'">
            <select v-model="form.socio_id" style="margin-top:8px;">
              <option :value="null">Elegí el socio</option>
              <option v-for="s in socios" :key="s.id" :value="s.id">{{ s.nombre }}</option>
            </select>
            <small>El gasto queda pagado y en <b>Socios</b> figura a favor del socio, hasta que se le reintegre.</small>
            <!-- El folio de gastos del socio: igual que al cargar el gasto. -->
            <ElegirRendicion v-if="form.socio_id" v-model="form.rendicion_id" :socio-id="form.socio_id" :fecha="form.fecha" style="margin-top:8px;" />
          </template>
          <!-- Las empresas de Deudas y créditos (Falube, las UTE), en la lista: antes
               había que escribir el nombre y la deuda se cargaba aparte. -->
          <template v-if="form.quien === 'otra'">
            <select v-model="form.cuenta_id" style="margin-top:8px;">
              <option :value="null">Elegí la empresa</option>
              <option v-for="c in cuentas" :key="c.id" :value="c.id">{{ c.nombre }}</option>
              <option value="nueva">Otra, que no está en la lista…</option>
            </select>
            <input v-if="form.cuenta_id === 'nueva'" type="text" v-model="form.tercero"
                   placeholder="¿Quién lo pagó?" />
            <small v-if="form.cuenta_id && form.cuenta_id !== 'nueva'">
              La factura queda pagada y en <b>Deudas y créditos</b> queda registrado que le debemos a esa empresa.
            </small>
            <small v-else-if="form.cuenta_id === 'nueva'">
              La factura queda pagada; la deuda con esa empresa se registra después en <b>Deudas y créditos</b>.
            </small>
          </template>
          <!-- La plata de la empresa que tenía un socio en su caja (Dinero → Cajas de socios).
               Si no le alcanzó y puso de su bolsillo, esa parte es otro pago: "Un socio". -->
          <template v-if="form.quien === 'caja'">
            <select v-model="form.caja_id" style="margin-top:8px;">
              <option :value="null">Elegí la caja</option>
              <option v-for="c in cajasAbiertas" :key="c.id" :value="c.id">{{ c.nombre }} (tiene ${{ fmt(c.saldo) }})</option>
            </select>
            <small>
              Es plata que salió, en efectivo, desde la caja: la caja baja. Si no le alcanzó y puso la diferencia de su
              bolsillo, esa parte es otro pago con <b>Un socio, de su bolsillo</b>.
            </small>
          </template>
        </div>

        <div class="form-group">
          <label>Observaciones</label>
          <textarea v-model="form.observaciones" rows="2"></textarea>
        </div>

        <button @click="guardar" class="btn-action" style="width:100%;" :disabled="!valido || guardando">
          <span v-if="guardando"><i class="fas fa-spinner fa-spin"></i> Guardando...</span>
          <span v-else><i class="fas fa-check"></i> Registrar pago de {{ enDolares ? 'US$ ' : '$' }}{{ fmt(form.importe || 0) }}</span>
        </button>
        </template>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { hoyArgentina } from "../utils/fechas.js";
import { cargarBancos } from "../utils/bancos.js";
import { leerImporte, importeParaEditar } from "../utils/importes.js";
import ElegirRendicion from "./ElegirRendicion.vue";
import { useAuthStore } from "../stores/authStore.js";

export default {
  name: "RegistrarPago",
  components: { ElegirRendicion },
  // tipo: "gasto" (de obra) o "gasto-admin" (de casa central). Cambia qué
  // campo tiene el monto, a qué ruta se consulta el saldo y qué campo de la
  // imputación se manda.
  props: {
    gasto: { type: Object, required: true },
    tipo: { type: String, default: "gasto" },
  },
  emits: ["cerrar", "guardado"],
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() {
    return {
      guardando: false,
      bancos: [],
      chequesSinDebitar: [],
      fechasDebito: {},
      hoy: hoyArgentina(),
      cuentas: [],
      pagado: { cubierto: 0, saldo: Number(this.tipo === "gasto-admin" ? this.gasto.monto : this.gasto.monto_total) || 0 },
      form: {
        importe: "", fecha: hoyArgentina(), medio: "transferencia", estado: "confirmado", cheque_id: null,
        moneda: "ARS", tipo_cambio: "",
        ampliar_gasto: false,
        banco: "", referencia: "", quien: "empresa", socio_id: null, rendicion_id: "", tercero: "", cuenta_id: null, caja_id: null, observaciones: "",
      },
      socios: [],
      cajas: [],
      // El comprobante como lo devuelve el servidor (con su moneda).
      comp: {},
      bna: null, errorBna: "", tcManual: false,
      // Lo que el proveedor tiene a favor de la empresa (utils/saldoAFavor.js del backend).
      saldoAFavor: { proveedor: null, disponible: 0 },
      // Los pagos que ya tiene el comprobante (con su pago).
      pagosCargados: [],
    };
  },
  computed: {
    // No falta nada: la ventana queda para ver y corregir los pagos.
    pagadoCompleto() { return this.pagosCargados.length > 0 && Number(this.pagado?.saldo) <= 0.009 && !this.chequesSinDebitar.length; },
    hoy() { return hoyArgentina(); },
    cajasAbiertas() { return this.cajas.filter((c) => c.activa); },
    // El campo del monto cambia según el tipo de comprobante.
    monto() { return this.tipo === "gasto-admin" ? this.gasto.monto : this.gasto.monto_total; },
    // Sueldos y jornales: no tienen proveedor ni factura, tienen empleado y CUIT.
    esPersonal() {
      return this.gasto.tipo === "mano_obra" || this.gasto.categoria === "sueldo" ||
        this.gasto.rubroFlujo?.categoria_admin === "sueldo";
    },
    // Los cheques del gasto que todavía no se debitaron.
    chequesPendientes() { return (this.gasto.cheques || []).filter((c) => c.estado === "pendiente"); },
    // Lo que se puede imputar: lo no cubierto por otro pago (confirmado o
    // previsto) ni por cheques ya entregados sin debitar. Si se paga CON uno
    // de esos cheques, ese no cuenta contra sí mismo.
    maximo() {
      const base = Number(this.pagado.disponible ?? this.pagado.saldo) || 0;
      const elegido = this.chequesPendientes.find((c) => c.id === this.form.cheque_id);
      return Math.round((base + (elegido ? Number(elegido.importe) : 0)) * 100) / 100;
    },
    // ── Dólares ──
    gastoEnDolares() { return this.comp.moneda === "USD" && Number(this.comp.tipo_cambio) > 0; },
    tcGasto() { return Number(this.comp.tipo_cambio) || 0; },
    tcPago() { return Number(this.form.tipo_cambio) || 0; },
    // El importe se escribe en dólares si la factura es en dólares o si la
    // plata sale en dólares.
    enDolares() { return this.gastoEnDolares || this.form.moneda === "USD"; },
    // Lo que falta, en la unidad en que se escribe.
    maximoInput() {
      if (!this.enDolares) return this.maximo;
      const tc = this.gastoEnDolares ? this.tcGasto : this.tcPago;
      return tc ? Math.round((this.maximo / tc) * 100) / 100 : 0;
    },
    pesosQueSalen() { return Math.round(Number(this.form.importe || 0) * this.tcPago * 100) / 100; },
    diferenciaCambio() {
      if (!this.gastoEnDolares) return 0;
      return Math.round(Number(this.form.importe || 0) * (this.tcPago - this.tcGasto) * 100) / 100;
    },
    // Un gasto de obra pagado con cheques vale lo que se entregó: si se paga
    // otra parte por transferencia, el gasto crece con ella.
    ofreceAmpliar() {
      if (this.tipo !== "gasto") return false;
      if (!["echeq", "cheque"].includes(this.gasto.forma_pago)) return false;
      if (this.form.cheque_id || !["efectivo", "transferencia", "debito_automatico"].includes(this.form.medio)) return false;
      if (this.gastoEnDolares) return false;
      return Number(this.form.importe || 0) > this.maximoInput + 0.01 || this.maximo <= 0.01;
    },
    // Se puede pagar con el saldo a favor: hay saldo, falta pagar y es en pesos.
    puedeUsarSaldo() {
      return Number(this.saldoAFavor.disponible) > 0.009 && this.maximo > 0.009 && !this.gastoEnDolares;
    },
    valido() {
      const i = Number(this.form.importe);
      if (!(i > 0)) return false;
      if (this.form.medio === "saldo_a_favor") {
        return i <= Number(this.saldoAFavor.disponible) + 0.01 && i <= this.maximo + 0.01 &&
          this.form.moneda === "ARS" && !!this.form.fecha;
      }
      if (i > this.maximoInput + 0.01 && !(this.ofreceAmpliar && this.form.ampliar_gasto)) return false;
      if (this.enDolares && !(this.tcPago > 0)) return false;
      if (this.form.quien === "otra" && (!this.form.cuenta_id || (this.form.cuenta_id === "nueva" && !this.form.tercero.trim()))) return false;
      if (this.form.quien === "socio" && (!this.form.socio_id || !this.form.rendicion_id || this.form.cheque_id)) return false;
      if (this.form.quien === "caja" && (!this.form.caja_id || this.form.cheque_id || this.form.moneda !== "ARS" || this.form.estado === "previsto")) return false;
      return !!this.form.fecha && !!this.form.medio;
    },
  },
  methods: {
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    fechaCorta(f) { if (!f) return ""; const [a, m, d] = String(f).slice(0, 10).split("-"); return `${d}/${m}/${a}`; },
    // Elegido el cheque: el importe es el del cheque (o lo que falte, si es menos)
    // y el pago va confirmado, porque se registra cuando se debitó.
    elegirCheque() {
      const ch = this.chequesPendientes.find((c) => c.id === this.form.cheque_id);
      if (!ch) return;
      this.form.importe = Math.min(Number(ch.importe), this.maximo);
      this.form.banco = ch.banco || this.form.banco;
      this.form.referencia = ch.numero;
      this.form.estado = "confirmado";
    },
    fechaCorta(f) {
      if (!f) return "—";
      const [a, m, d] = String(f).slice(0, 10).split("-");
      return `${d}/${m}/${a}`;
    },
    // Lo mismo que marcarlo pagado en Dinero → Cheques: el débito es el pago.
    async marcarDebitado(ch) {
      const fecha = this.fechasDebito[ch.id];
      if (!fecha) { this.toast.warning("Falta la fecha en que se debitó."); return; }
      this.guardando = true;
      try {
        await api.put(`/cheques/${ch.id}`, { estado: "pagado", fecha_pago: fecha });
        this.toast.success(`Cheque N° ${ch.numero} registrado como debitado.`);
        await this.cargarSaldo();
        this.$emit("guardado");
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo marcar el cheque.");
      } finally { this.guardando = false; }
    },
    medioDe(p) {
      const nombres = { efectivo: "Efectivo", transferencia: "Transferencia", debito_automatico: "Débito automático",
        cheque: "Cheque", tarjeta: "Tarjeta", otro: "Otro", saldo_a_favor: "Saldo a favor" };
      return p.pagado_por_tercero ? `Lo pagó ${p.tercero || "otro"}` : (nombres[p.medio] || p.medio);
    },
    // Lo que el servidor deja corregir acá (routes/pagos.js → PUT /:id/importe).
    corregible(i) {
      const p = i.pago;
      return !p.cheque_id && !["contado", "registro"].includes(p.origen) && p.medio !== "saldo_a_favor" &&
        !p.socio_id && (p.moneda || "ARS") === "ARS";
    },
    async corregirImporte(i) {
      // El importe llega como "50000.00": propuesto tal cual y leído borrando
      // los puntos, aceptar sin tocar guardaba 5.000.000.
      const texto = prompt(`¿Cuánto se pagó de verdad? (hoy dice $${this.fmt(i.importe)})`, importeParaEditar(i.importe));
      if (texto === null) return;
      const importe = leerImporte(texto);
      if (!(importe > 0)) return this.toast.warning("Poné un importe mayor a 0.");
      this.guardando = true;
      try {
        await api.put(`/pagos/${i.pago.id}/importe`, { importe });
        this.toast.success("Pago corregido");
        await this.cargarSaldo();
        this.$emit("guardado");
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo corregir el pago.");
      } finally { this.guardando = false; }
    },
    async borrarPago(i) {
      if (!confirm(`¿Borrar el pago de $${this.fmt(i.importe)} del ${this.fechaCorta(i.pago.fecha)}?`)) return;
      this.guardando = true;
      try {
        await api.delete(`/pagos/${i.pago.id}`);
        this.toast.success("Pago borrado");
        await this.cargarSaldo();
        this.$emit("guardado");
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo borrar el pago.");
      } finally { this.guardando = false; }
    },
    // Pagar con lo que el proveedor tiene a favor: hasta donde alcance.
    usarSaldo() {
      this.form.medio = "saldo_a_favor";
      this.form.moneda = "ARS";
      this.form.quien = "empresa";
      this.form.estado = "confirmado";
      this.form.cheque_id = null;
      this.form.importe = Math.min(Number(this.saldoAFavor.disponible), this.maximo);
    },
    async cargarSaldo() {
      try {
        const r = await api.get(`/pagos/comprobante/${this.tipo}/${this.gasto.id}`);
        this.pagado = r.data.saldo;
        this.saldoAFavor = r.data.saldo_a_favor_proveedor || { proveedor: null, disponible: 0 };
        this.pagosCargados = (r.data.imputaciones || []).filter((i) => i.pago && i.pago.estado !== "anulado");
        this.comp = r.data.comprobante || {};
        if (this.gastoEnDolares) this.buscarDolar();
        this.chequesSinDebitar = r.data.cheques_pendientes || [];
        // La fecha que se propone: la del vencimiento, si ya pasó; si no, hoy.
        for (const ch of this.chequesSinDebitar) {
          if (!this.fechasDebito[ch.id]) {
            this.fechasDebito[ch.id] = ch.fecha_vencimiento && ch.fecha_vencimiento <= this.hoy ? ch.fecha_vencimiento : this.hoy;
          }
        }
        // Por defecto se propone cancelar todo lo que falta: es lo más común.
        this.form.importe = this.maximoInput > 0 ? this.maximoInput : "";
      } catch { /* se queda con el saldo estimado del prop */ }
    },
    // El dólar BNA del día del pago; si la contadora lo escribió, no se pisa.
    async buscarDolar() {
      if (!this.enDolares || !this.form.fecha) return;
      this.errorBna = "";
      try {
        this.bna = (await api.get("/moneda/cotizacion", { params: { fecha: this.form.fecha } })).data;
        if (!this.tcManual || !this.tcPago) this.form.tipo_cambio = this.bna.venta;
        // Recién con el dólar se sabe cuánto falta en dólares.
        if (!Number(this.form.importe) && this.maximoInput > 0) this.form.importe = this.maximoInput;
      } catch (e) {
        this.bna = null;
        this.errorBna = e.response?.data?.message || "No se pudo traer el dólar del BNA: escribilo a mano.";
      }
    },
    async cargarCuentas() {
      try {
        const r = await api.get("/cuentas-relacionadas");
        this.cuentas = (r.data.cuentas || []).filter((c) => c.activo !== false && !c.solo_facturas_iva);
      } catch { this.cuentas = []; }
    },
    async guardar() {
      this.guardando = true;
      try {
        const { data: pago } = await api.post("/pagos", {
          fecha: this.form.fecha,
          medio: this.form.medio,
          // Con un cheque del gasto el pago va confirmado y deja el cheque pagado.
          estado: this.form.cheque_id || this.form.medio === "saldo_a_favor" ? "confirmado" : this.form.estado,
          cheque_id: this.form.medio === "cheque" && this.form.cheque_id ? this.form.cheque_id : undefined,
          banco: this.form.banco || undefined,
          referencia: this.form.referencia || undefined,
          pagado_por_tercero: this.form.quien === "otra",
          tercero: this.form.quien === "otra" && this.form.cuenta_id === "nueva" ? this.form.tercero : undefined,
          // Una empresa de la lista: el servidor registra la deuda con ella junto con el pago.
          cuenta_relacionada_id: this.form.quien === "otra" && this.form.cuenta_id !== "nueva" ? this.form.cuenta_id : undefined,
          socio_id: this.form.quien === "socio" ? this.form.socio_id : undefined,
          rendicion_id: this.form.quien === "socio" && this.form.rendicion_id ? this.form.rendicion_id : undefined,
          caja_id: this.form.quien === "caja" ? this.form.caja_id : undefined,
          observaciones: this.form.observaciones || undefined,
          ampliar_gasto: this.ofreceAmpliar && this.form.ampliar_gasto ? true : undefined,
          moneda: this.form.moneda,
          tipo_cambio: this.enDolares ? this.tcPago : undefined,
          imputaciones: [{
            ...(this.tipo === "gasto-admin" ? { gasto_admin_id: this.gasto.id } : { gasto_id: this.gasto.id }),
            // Contra una factura en dólares se cancelan dólares; contra una en
            // pesos, pesos (si salieron dólares, al cambio del día).
            ...(this.gastoEnDolares
              ? { importe_moneda: Number(this.form.importe) }
              : { importe: this.form.moneda === "USD" ? this.pesosQueSalen : Number(this.form.importe) }),
          }],
        });
        const empresa = this.form.quien === "otra" && this.form.cuenta_id !== "nueva" ? this.cuentas.find((c) => c.id === this.form.cuenta_id) : null;
        this.toast.success(empresa ? `Pago registrado: quedó la deuda con ${empresa.nombre} en Deudas y créditos` : "Pago registrado");
        this.$emit("guardado");
        // Una empresa que no está en la lista: la deuda se ofrece cargar aparte.
        if (this.form.quien === "otra" && this.form.cuenta_id === "nueva" && pago?.id &&
            confirm(`Lo pagó ${this.form.tercero}. ¿Registrar ahora lo que le debemos en "Cuentas con otras empresas"?`)) {
          this.$router.push({ name: "CuentasRelacionadas", query: { pago_id: pago.id } });
        }
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo registrar el pago");
      } finally { this.guardando = false; }
    },
  },
  watch: {
    "form.moneda"() { this.buscarDolar(); this.form.importe = this.maximoInput > 0 ? this.maximoInput : ""; },
    "form.fecha"() { this.buscarDolar(); },
    // Desde una caja sale en efectivo, en pesos y ya pagado.
    "form.quien"(v) {
      if (v !== "caja") return;
      Object.assign(this.form, { medio: "efectivo", estado: "confirmado", cheque_id: null, moneda: "ARS" });
    },
  },
  mounted() {
    this.cargarSaldo();
    this.cargarCuentas();
    cargarBancos().then((l) => { this.bancos = l; }).catch(() => {});
    api.get("/socios").then(({ data }) => { this.socios = (data.socios || []).filter((s) => s.activo); }).catch(() => {});
    api.get("/cajas").then(({ data }) => { this.cajas = data.cajas || []; }).catch(() => {});
  },
};
</script>

<style scoped>
.nota-pagado { margin: 4px 0 0; padding: 10px 12px; border-radius: 8px; background: rgba(21,128,61,0.08); color: #14532d; font-size: 0.9rem; }
.pagos-cargados { margin-bottom: 12px; padding: 10px 12px; border-radius: 8px; background: rgba(100,116,139,0.08); font-size: 0.87rem; }
.pc-acciones { display: flex; gap: 6px; }
.saldo-favor { display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap;
  margin-bottom: 12px; padding: 10px 12px; border-radius: 8px; background: rgba(16,185,129,0.1);
  border: 1px solid rgba(16,185,129,0.35); font-size: 0.87rem; }
.cheques-pend { background: #f0f6ff; border: 1px solid #cddff0; border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; }
.cp-titulo { font-weight: 600; font-size: .88rem; margin-bottom: 8px; color: #1e3a5f; }
.cp-fila { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 6px 0; border-top: 1px solid #e3edf8; }
.cp-fila:first-of-type { border-top: 0; }
.cp-dato { flex: 1 1 220px; font-size: .86rem; }
.cp-fecha { font-size: .8rem; color: var(--color-text-muted); display: flex; align-items: center; gap: 6px; }
.cp-fecha input { padding: 4px 6px; border: 1px solid #cbd5e1; border-radius: 6px; }
.cp-btn { padding: 5px 12px; font-size: .82rem; }
.cheques-pend small { display: block; margin-top: 6px; font-size: .76rem; color: var(--color-text-muted); }
.ampliar {
  display: block; margin-top: 10px; padding: 8px 10px; border-radius: 8px;
  background: rgba(21,128,61,0.08); font-size: 0.85rem; font-weight: 700; cursor: pointer;
}
.ampliar input { width: auto; margin-right: 6px; }
.ampliar span { display: block; margin-top: 4px; font-weight: 400; color: var(--color-text-muted); font-size: 0.78rem; }
.comprobante { background: #EEF0FB; border-radius: 10px; padding: 12px 14px; margin-bottom: 16px; }
.comp-desc { font-weight: 700; color: var(--color-accent); font-size: 0.95rem; }
.comp-datos { font-size: 0.8rem; color: var(--color-text-muted); margin-top: 2px; }
.comp-cifras { display: flex; gap: 18px; margin-top: 10px; flex-wrap: wrap; }
.comp-cifras .et { display: block; font-size: 0.7rem; color: var(--color-text-muted); text-transform: uppercase; letter-spacing: 0.03em; }
.comp-cifras strong { font-size: 1rem; color: var(--color-accent); }
.comp-cifras .debe strong { color: #eb6834; }
.comp-usd { margin-top: 8px; font-size: .82rem; color: #1e3a5f; }
.opciones-moneda { display: inline-flex; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; }
.opciones-moneda button { border: none; background: #fff; padding: 6px 12px; font-size: .84rem; cursor: pointer; }
.opciones-moneda button.activa { background: var(--color-accent, #2a78d6); color: #fff; font-weight: 600; }
.cuenta-usd { color: #1e3a5f !important; }

.fila { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.form-group { margin-bottom: 14px; }
.form-group small { display: block; margin-top: 4px; font-size: 0.78rem; color: var(--color-text-muted); line-height: 1.4; }
.link { background: none; border: none; color: #2a78d6; font-size: 0.78rem; cursor: pointer; padding: 4px 0 0; text-decoration: underline; }
.check { display: flex; align-items: center; gap: 8px; font-size: 0.88rem; cursor: pointer; }
.check input { width: auto; }
.tercero input[type="text"] { margin-top: 8px; }

.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb),0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 480px; max-height: 88vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb),0.2); }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 18px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
</style>
