<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="cabecera">
        <div class="card-title" style="margin:0;">👛 Cajas de socios</div>
        <button v-if="authStore.canModify && !elegida" class="btn-action" @click="abrirNueva">
          <i class="fas fa-plus"></i> Nueva caja
        </button>
        <button v-if="elegida" class="btn-sm" @click="volver"><i class="fas fa-arrow-left"></i> Todas las cajas</button>
      </div>
      <p class="ayuda">
        La plata de la empresa que tiene un socio para ir pagando gastos. Lo que se le da (un cheque, una transferencia)
        <strong>no es un gasto</strong>: la plata cambia de lugar y sigue siendo de la empresa. Es gasto cada cosa que
        paga con ella, en su rubro y en su fecha: en el gasto, <strong>¿Quién lo pagó?</strong> → la caja. Lo que le
        queda sin gastar a fin de mes figura en el saldo, y el flujo de caja dice cuánto tiene cada uno.
        De la caja también puede salir un <strong>retiro</strong> de un socio o un <strong>préstamo</strong> a un socio
        o a otra empresa: queda en Socios o en Deudas y créditos, y la caja baja.
      </p>
    </div>

    <!-- ═══════════ NUEVA ═══════════ -->
    <div v-if="nueva" class="card" style="margin-bottom:14px;">
      <div class="card-title">Nueva caja</div>
      <div class="grilla">
        <div class="form-group">
          <label>De quién es *</label>
          <select v-model="nueva.socio_id">
            <option value="">Elegí el socio</option>
            <option v-for="s in sociosSinCaja" :key="s.id" :value="s.id">{{ s.nombre }}</option>
          </select>
        </div>
        <div class="form-group">
          <label>Nombre</label>
          <input v-model="nueva.nombre" maxlength="120" :placeholder="nombrePropuesto || 'Ej.: Caja de obra de Icaño'" />
          <small class="nota">Vacío: {{ nombrePropuesto || "el del socio" }}.</small>
        </div>
      </div>
      <div class="acciones">
        <button class="btn-action" @click="crear" :disabled="guardando || (!nueva.socio_id && !nueva.nombre.trim())">Crear</button>
        <button class="btn-sm" @click="nueva = null">Cancelar</button>
      </div>
    </div>

    <!-- ═══════════ EL LISTADO ═══════════ -->
    <div v-if="!elegida" class="card">
      <div v-if="cargando" class="vacio">Cargando…</div>
      <div v-else-if="!cajas.length" class="vacio">Todavía no hay cajas. Se abre una por socio con <strong>Nueva caja</strong>.</div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr><th>Caja</th><th class="num">Tiene hoy</th><th class="num">En cheques sin debitar</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="c in cajas" :key="c.id" class="fila-click" :class="{ cerrada: !c.activa }" @click="abrir(c.id)">
              <td>
                <strong>{{ c.nombre }}</strong>
                <span v-if="!c.activa" class="estado cerrada">cerrada</span>
              </td>
              <td class="num" :class="{ negativo: c.saldo < -0.005 }"><strong>${{ fmt(c.saldo) }}</strong></td>
              <td class="num">{{ c.en_cheques_sin_debitar ? '$' + fmt(c.en_cheques_sin_debitar) : '—' }}</td>
              <td class="num"><i class="fas fa-chevron-right"></i></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- ═══════════ UNA CAJA ═══════════ -->
    <template v-if="elegida">
      <div class="card" style="margin-bottom:14px;">
        <div class="det-cab">
          <div>
            <div class="det-titulo">{{ elegida.caja.nombre }} <span v-if="!elegida.caja.activa" class="estado cerrada">cerrada</span></div>
            <div class="det-meta">
              Tiene hoy <strong :class="{ negativo: elegida.saldo < -0.005 }">${{ fmt(elegida.saldo) }}</strong>
              <template v-if="totalPendiente"> · y ${{ fmt(totalPendiente) }} en cheques que todavía no se debitaron</template>
            </div>
          </div>
          <div v-if="authStore.canModify && elegida.caja.activa" class="acciones" style="margin-top:0;">
            <button class="btn-action" @click="abrirMovimiento('entrega')"><i class="fas fa-hand-holding-dollar"></i> Se le entregó plata</button>
            <button class="btn-action btn-plano" @click="abrirCheque"><i class="fas fa-money-check"></i> Darle un cheque</button>
            <button class="btn-action btn-plano" @click="abrirMovimiento('devolucion')"><i class="fas fa-rotate-left"></i> Devolvió</button>
            <button class="btn-action btn-plano" @click="abrirSalida"><i class="fas fa-arrow-right-from-bracket"></i> Retiro o préstamo</button>
          </div>
        </div>

        <!-- Un retiro o un préstamo con la plata de la caja -->
        <div v-if="salida" class="subform">
          <div class="subform-titulo">Salió plata de la caja para…</div>
          <div class="grilla">
            <div class="form-group">
              <label>Qué fue *</label>
              <select v-model="salida.destino" @change="cambiarDestino">
                <option value="retiro">Un retiro de un socio</option>
                <option value="prestamo_socio">Un préstamo a un socio</option>
                <option value="prestamo_empresa">Un préstamo a otra empresa</option>
              </select>
            </div>
            <div v-if="salida.destino !== 'prestamo_empresa'" class="form-group">
              <label>{{ salida.destino === 'retiro' ? 'Quién retiró *' : 'A qué socio *' }}</label>
              <select v-model="salida.socio_id">
                <option value="">Elegí el socio</option>
                <option v-for="s in socios" :key="s.id" :value="s.id">{{ s.nombre }}</option>
              </select>
            </div>
            <div v-else class="form-group">
              <label>A qué empresa *</label>
              <select v-model="salida.cuenta_id">
                <option value="">Elegí la empresa</option>
                <option v-for="c in cuentas" :key="c.id" :value="c.id">{{ c.nombre }}</option>
              </select>
            </div>
            <div class="form-group"><label>Fecha *</label><input type="date" v-model="salida.fecha" :max="hoy" /></div>
            <div class="form-group"><label>Importe *</label><input type="number" min="0" step="0.01" v-model.number="salida.importe" /></div>
          </div>
          <div class="form-group">
            <label>Concepto</label>
            <input v-model="salida.concepto" maxlength="300" :placeholder="`Vacío: «Desde la ${elegida.caja.nombre}»`" />
          </div>
          <small class="nota">{{ notaSalida }}</small>
          <div class="acciones">
            <button class="btn-action" @click="guardarSalida"
                    :disabled="guardando || !(salida.importe > 0) || !salida.fecha || (salida.destino === 'prestamo_empresa' ? !salida.cuenta_id : !salida.socio_id)">Guardar</button>
            <button class="btn-sm" @click="salida = null">Cancelar</button>
          </div>
        </div>

        <!-- Entregar o devolver -->
        <div v-if="mov" class="subform">
          <div class="subform-titulo">{{ mov.tipo === 'entrega' ? 'Se le entregó plata' : 'Devolvió lo que no gastó' }}</div>
          <div class="grilla">
            <div class="form-group"><label>Fecha *</label><input type="date" v-model="mov.fecha" :max="hoy" /></div>
            <div class="form-group"><label>Importe *</label><input type="number" min="0" step="0.01" v-model.number="mov.importe" /></div>
            <div class="form-group">
              <label>Cómo</label>
              <select v-model="mov.medio"><option value="transferencia">Transferencia</option><option value="efectivo">Efectivo</option></select>
            </div>
            <div class="form-group"><label>Referencia</label><input v-model="mov.referencia" maxlength="100" placeholder="N° de operación, planilla…" /></div>
          </div>
          <small class="nota">
            {{ mov.tipo === 'entrega' ? 'No es un gasto: la plata pasa del banco a la caja.' : 'No es un ingreso: la plata vuelve al banco.' }}
          </small>
          <div class="acciones">
            <button class="btn-action" @click="guardarMovimiento" :disabled="guardando || !(mov.importe > 0) || !mov.fecha">Guardar</button>
            <button class="btn-sm" @click="mov = null">Cancelar</button>
          </div>
        </div>

        <!-- Darle un cheque ya cargado sin gasto -->
        <div v-if="cheque" class="subform">
          <div class="subform-titulo">Darle un cheque</div>
          <div class="form-group">
            <label>Cheque emitido sin gasto *</label>
            <select v-model="cheque.id">
              <option value="">Elegí el cheque</option>
              <option v-for="ch in chequesSueltos" :key="ch.id" :value="ch.id">
                N° {{ ch.numero }} · ${{ fmt(ch.importe) }} · vence {{ fechaCorta(ch.fecha_vencimiento) }} · {{ ch.beneficiario || 'sin beneficiario' }}
              </option>
            </select>
            <small class="nota">
              Entra a la caja cuando el banco lo debita. Si no está en la lista, cargalo en
              <strong>Cheques → Agregar cheque → Todavía sin gasto</strong> y volvé.
            </small>
          </div>
          <div class="acciones">
            <button class="btn-action" @click="guardarCheque" :disabled="guardando || !cheque.id">Dárselo</button>
            <button class="btn-sm" @click="cheque = null">Cancelar</button>
          </div>
        </div>
      </div>

      <div v-if="elegida.pendientes.length" class="card" style="margin-bottom:14px;">
        <div class="card-title">Cheques que todavía no se debitaron</div>
        <div class="table-wrapper">
          <table>
            <thead><tr><th>N° de cheque</th><th>Vence</th><th class="num">Importe</th><th></th></tr></thead>
            <tbody>
              <tr v-for="p in elegida.pendientes" :key="p.id">
                <td><strong>{{ p.numero }}</strong> <span class="chico">{{ p.banco || '' }}</span></td>
                <td>{{ fechaCorta(p.fecha_vencimiento) }}</td>
                <td class="num">${{ fmt(p.importe) }}</td>
                <td class="num">
                  <button v-if="authStore.canModify" class="btn-sm" title="Ya no es de esta caja: vuelve a ser un cheque sin gasto" @click="sacarCheque(p)">Sacar de la caja</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-title">Lo que pasó por la caja</div>
        <div v-if="!elegida.renglones.length" class="vacio">Todavía no tiene movimientos.</div>
        <div v-else class="table-wrapper">
          <table class="tabla-caja">
            <thead>
              <tr><th>Fecha</th><th>Qué</th><th class="num">Entró</th><th class="num">Salió</th><th class="num">Le queda</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="(r, i) in elegida.renglones" :key="i">
                <td class="fecha">{{ fechaCorta(r.fecha) }}</td>
                <td>
                  {{ r.detalle }}
                  <span v-if="r.proveedor || r.destino" class="sub bloque">{{ [r.proveedor, r.destino].filter(Boolean).join(' · ') }}</span>
                  <span v-if="r.referencia" class="sub bloque">{{ r.referencia }}</span>
                </td>
                <td class="num">{{ r.importe > 0 ? '$' + fmt(r.importe) : '' }}</td>
                <td class="num">{{ r.importe < 0 ? '$' + fmt(-r.importe) : '' }}</td>
                <td class="num" :class="{ negativo: r.saldo < -0.005 }"><strong>${{ fmt(r.saldo) }}</strong></td>
                <td class="num">
                  <button v-if="authStore.canModify && r.movimiento_id" class="btn-sm btn-delete" title="Borrar" @click="borrarMovimiento(r)"><i class="fas fa-trash"></i></button>
                  <button v-if="authStore.canModify && r.salida_id" class="btn-sm btn-delete" title="Borrar: la plata vuelve a la caja" @click="borrarSalida(r)"><i class="fas fa-trash"></i></button>
                  <button v-if="authStore.canModify && r.clase === 'cheque'" class="btn-sm" title="Ya no es de esta caja: vuelve a ser un cheque sin gasto" @click="sacarCheque({ id: r.cheque_id, numero: r.numero })">Sacar</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="hayNegativo" class="aviso">
          En algún momento la caja quedó en menos: se pagaron gastos antes de que le llegara la plata (o le falta una
          entrega por cargar). Lo que puso él de su bolsillo va como <strong>lo pagó el socio</strong>.
        </p>
        <p class="ayuda">
          Para pagar desde esta caja: en el gasto, <strong>¿Quién lo pagó?</strong> → {{ elegida.caja.nombre }}. Si la caja
          no alcanzó y puso plata suya, en <strong>Registrar pago</strong> va una parte desde la caja y el resto como
          <strong>lo pagó el socio</strong>.
        </p>
        <div v-if="authStore.canModify" class="acciones">
          <button v-if="elegida.caja.activa" class="btn-sm" :disabled="Math.abs(elegida.saldo) > 0.005" title="Con la caja en $0" @click="cambiarEstado(false)">Cerrar la caja</button>
          <button v-else class="btn-sm" @click="cambiarEstado(true)">Volver a abrirla</button>
        </div>
      </div>
    </template>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";

const hoyAR = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());

// Las cajas en poder de los socios. La lógica vive en el backend (utils/cajas.js):
// acá se listan, se ve lo que pasó por cada una y se le entrega o se le saca plata.
export default {
  name: "CajasView",
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() {
    return {
      cajas: [], socios: [], cargando: false, guardando: false,
      nueva: null, elegida: null, mov: null, cheque: null, chequesSueltos: [], hoy: hoyAR(),
      salida: null, cuentas: [],
    };
  },
  computed: {
    sociosSinCaja() {
      const conCaja = new Set(this.cajas.filter((c) => c.activa && c.socio_id).map((c) => c.socio_id));
      return this.socios.filter((s) => !conCaja.has(s.id));
    },
    nombrePropuesto() {
      const s = this.socios.find((x) => x.id === Number(this.nueva?.socio_id));
      return s ? `Caja de ${s.nombre}` : "";
    },
    totalPendiente() { return (this.elegida?.pendientes || []).reduce((s, p) => s + Number(p.importe || 0), 0); },
    hayNegativo() { return (this.elegida?.renglones || []).some((r) => r.saldo < -0.005); },
    notaSalida() {
      return {
        retiro: "No es un gasto: es un retiro a cuenta de utilidades. Queda en Socios, aparte, y la caja baja.",
        prestamo_socio: "No es un gasto: el socio se lo debe a la empresa. Queda en su cuenta de Socios, y la caja baja.",
        prestamo_empresa: "No es un gasto: esa empresa nos lo debe. Queda como crédito en Deudas y créditos, y la caja baja.",
      }[this.salida?.destino] || "";
    },
  },
  methods: {
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    fechaCorta(f) { const [a, m, d] = String(f || "").slice(0, 10).split("-"); return d ? `${d}/${m}/${a}` : "—"; },
    async cargar() {
      this.cargando = true;
      try { this.cajas = (await api.get("/cajas")).data.cajas || []; } catch { this.toast.error("No se pudieron traer las cajas"); }
      this.cargando = false;
    },
    abrirNueva() { this.nueva = { socio_id: "", nombre: "" }; },
    async crear() {
      this.guardando = true;
      try {
        const { data } = await api.post("/cajas", { socio_id: this.nueva.socio_id || null, nombre: this.nueva.nombre.trim() || null });
        this.toast.success(`${data.nombre}: abierta`);
        this.nueva = null;
        await this.cargar();
        this.abrir(data.id);
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo crear la caja"); }
      this.guardando = false;
    },
    async abrir(id) {
      try {
        this.elegida = (await api.get(`/cajas/${id}`)).data;
        this.mov = null; this.cheque = null; this.salida = null;
        this.$router.replace({ query: { ...this.$route.query, caja: id } });
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo abrir la caja"); }
    },
    volver() {
      this.elegida = null;
      const q = { ...this.$route.query }; delete q.caja;
      this.$router.replace({ query: q });
      this.cargar();
    },
    abrirMovimiento(tipo) { this.cheque = null; this.salida = null; this.mov = { tipo, fecha: this.hoy, importe: null, medio: "transferencia", referencia: "" }; },
    async abrirSalida() {
      this.mov = null; this.cheque = null;
      // El retiro, de entrada, es del dueño de la caja.
      this.salida = { destino: "retiro", socio_id: this.elegida.caja.socio_id || "", cuenta_id: "", fecha: this.hoy, importe: null, concepto: "" };
      if (!this.cuentas.length) {
        try { this.cuentas = ((await api.get("/cuentas-relacionadas")).data.cuentas || []).slice().sort((a, b) => a.nombre.localeCompare(b.nombre)); } catch { this.cuentas = []; }
      }
    },
    cambiarDestino() {
      if (this.salida.destino === "retiro" && !this.salida.socio_id) this.salida.socio_id = this.elegida.caja.socio_id || "";
      if (this.salida.destino === "prestamo_socio" && this.salida.socio_id === this.elegida.caja.socio_id) this.salida.socio_id = "";
    },
    async guardarSalida() {
      this.guardando = true;
      try {
        await api.post(`/cajas/${this.elegida.caja.id}/salidas`, this.salida);
        this.toast.success({ retiro: "Retiro cargado", prestamo_socio: "Préstamo cargado", prestamo_empresa: "Préstamo cargado" }[this.salida.destino]);
        await this.abrir(this.elegida.caja.id);
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo guardar"); }
      this.guardando = false;
    },
    async borrarSalida(r) {
      if (!confirm(`¿Borrar "${r.detalle}" del ${this.fechaCorta(r.fecha)} por $${this.fmt(Math.abs(r.importe))}? La plata vuelve a la caja.`)) return;
      try {
        await api.delete(`/cajas/${this.elegida.caja.id}/salidas/${r.clase}/${r.salida_id}`);
        await this.abrir(this.elegida.caja.id);
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo borrar"); }
    },
    async guardarMovimiento() {
      this.guardando = true;
      try {
        await api.post(`/cajas/${this.elegida.caja.id}/movimientos`, this.mov);
        this.toast.success(this.mov.tipo === "entrega" ? "Entrega cargada" : "Devolución cargada");
        await this.abrir(this.elegida.caja.id);
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo guardar"); }
      this.guardando = false;
    },
    async abrirCheque() {
      this.mov = null; this.salida = null;
      this.cheque = { id: "" };
      try { this.chequesSueltos = ((await api.get("/cheques?sin_gasto=true")).data.cheques || []).filter((c) => !["anulado", "rechazado"].includes(c.estado) && !c.grupo_id); } catch { this.chequesSueltos = []; }
    },
    async guardarCheque() {
      this.guardando = true;
      try {
        await api.post(`/cajas/${this.elegida.caja.id}/cheques`, { cheque_id: this.cheque.id });
        this.toast.success("El cheque es de la caja");
        await this.abrir(this.elegida.caja.id);
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo"); }
      this.guardando = false;
    },
    async sacarCheque(ch) {
      if (!confirm(`¿El cheque N° ${ch.numero} ya no es de esta caja? Vuelve a ser un cheque sin gasto.`)) return;
      try {
        await api.delete(`/cajas/${this.elegida.caja.id}/cheques/${ch.id}`);
        await this.abrir(this.elegida.caja.id);
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo"); }
    },
    async borrarMovimiento(r) {
      if (!confirm(`¿Borrar "${r.detalle}" del ${this.fechaCorta(r.fecha)} por $${this.fmt(Math.abs(r.importe))}?`)) return;
      try {
        await api.delete(`/cajas/movimientos/${r.movimiento_id}`);
        await this.abrir(this.elegida.caja.id);
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo borrar"); }
    },
    async cambiarEstado(activa) {
      try {
        await api.put(`/cajas/${this.elegida.caja.id}`, { activa });
        await this.abrir(this.elegida.caja.id);
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo"); }
    },
  },
  async mounted() {
    api.get("/socios").then(({ data }) => { this.socios = (data.socios || []).filter((s) => s.activo); }).catch(() => {});
    await this.cargar();
    if (this.$route.query.caja) this.abrir(Number(this.$route.query.caja));
  },
};
</script>

<style scoped>
.cabecera { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.ayuda { margin: 10px 0 0; font-size: .86rem; color: var(--color-text-muted); line-height: 1.5; }
.grilla { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
.acciones { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 10px; }
.nota { display: block; margin-top: 3px; font-size: .78rem; color: var(--color-text-muted); }
.vacio { text-align: center; color: var(--color-text-muted); padding: 14px; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.fecha { white-space: nowrap; }
.fila-click { cursor: pointer; }
.fila-click:hover td { background: rgba(42, 120, 214, .06); }
tr.cerrada td { opacity: .6; }
.estado { font-size: .72rem; font-weight: 700; padding: 2px 8px; border-radius: 10px; margin-left: 6px; vertical-align: middle; }
.estado.cerrada { background: rgba(90, 96, 128, .15); color: var(--color-text-muted); }
.negativo { color: #b91c1c; }
.det-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.det-titulo { font-size: 1.15rem; font-weight: 700; }
.det-meta { font-size: .9rem; color: var(--color-text-muted); margin-top: 4px; }
.det-meta strong { color: var(--color-text); font-size: 1.05rem; }
.subform { margin-top: 14px; padding: 12px 14px; border-radius: 10px; background: var(--color-surface-2, #eef0f6); }
.subform-titulo { font-weight: 700; margin-bottom: 8px; }
.btn-plano { background: rgba(90, 96, 128, .12); color: var(--color-text-muted); }
.btn-sm { padding: 5px 9px; border: none; border-radius: 6px; cursor: pointer; font-size: .8rem; }
.btn-delete { background: rgba(220, 38, 38, .12); color: #dc2626; }
.sub { color: var(--color-text-muted); font-size: .78rem; }
.bloque { display: block; }
.chico { font-size: .76rem; color: var(--color-text-muted); }
.tabla-caja td { vertical-align: top; }
.aviso { margin: 10px 0 0; font-size: .85rem; color: #9a3412; background: #fff7ed; border-radius: 8px; padding: 8px 11px; }
</style>
