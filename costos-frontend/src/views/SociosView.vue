<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div>
          <div class="card-title" style="margin:0;"><i class="fas fa-user-tie"></i> Socios</div>
          <p class="ayuda">
            Lo que cada socio pagó o le prestó a la empresa, lo que se le reintegró, y aparte sus retiros a cuenta de utilidades.
            No son gastos: no suman al costo ni se prorratean. Acá van solo personas: lo que se presta o se debe con otra
            empresa va en <router-link :to="{ name: 'CuentasRelacionadas' }">Deudas y créditos con otras empresas</router-link>.
          </p>
        </div>
        <div v-if="authStore.canModify" style="display:flex; gap:8px;">
          <button class="btn-action btn-plano" @click="formSocio = { nombre: '', cuit: '' }"><i class="fas fa-user-plus"></i> Nuevo socio</button>
          <button class="btn-action" :disabled="!sociosActivos.length" @click="nuevoMovimiento()"><i class="fas fa-plus"></i> Registrar movimiento</button>
        </div>
      </div>
    </div>

    <div class="tarjetas">
      <!-- Lo que la empresa le debe al socio: lo que pagó por ella y lo que le
           prestó, menos lo que ya se le reintegró. Los retiros van aparte: son
           a cuenta de futuras utilidades y no se descuentan de esa deuda. -->
      <div v-for="s in sociosVisibles" :key="s.id" :class="['tarjeta', { elegida: filtro.socio_id === s.id, inactivo: !s.activo }]" @click="elegir(s)">
        <div class="t-nombre">{{ s.nombre }} <span v-if="!s.activo" class="sub">(inactivo)</span></div>
        <div class="t-fila"><span>Gastos que pagó</span><strong class="ok">$ {{ fmt(s.gastos_pagados) }}</strong></div>
        <div class="t-fila"><span>Préstamos</span><strong class="ok">$ {{ fmt(s.aportes) }}</strong></div>
        <div class="t-fila"><span>− Reintegros</span><strong>$ {{ fmt(s.reintegros) }}</strong></div>
        <!-- Lo que la empresa le prestó a él (sale de la caja de un socio): se lo debe. -->
        <div v-if="s.prestamos_al_socio" class="t-fila"><span>− Préstamos de la empresa</span><strong>$ {{ fmt(s.prestamos_al_socio) }}</strong></div>
        <div class="t-fila saldo">
          <span>{{ textoSaldo(s) }}</span>
          <strong :class="s.saldo >= 0 ? 'ok' : 'mal'">$ {{ fmt(Math.abs(s.saldo)) }}</strong>
        </div>
        <div class="t-retiros">
          <span>Retiros a cuenta de utilidades</span>
          <strong>$ {{ fmt(s.retiros) }}</strong>
        </div>
        <!-- La plata de la empresa que tiene en su caja (Dinero → Cajas de socios):
             no es deuda ni a su favor, va aparte. -->
        <div v-if="s.en_caja" class="t-caja" title="Ver la caja" @click.stop="$router.push({ name: 'Cajas', query: { caja: s.caja_id } })">
          <span>Tiene en su caja (plata de la empresa)</span>
          <strong>$ {{ fmt(s.en_caja) }}</strong>
        </div>
      </div>
      <div v-if="!sociosVisibles.length" class="card vacio">Todavía no hay socios cargados.</div>
    </div>

    <div class="card">
      <div class="filtros">
        <div class="form-group">
          <label>Socio</label>
          <select v-model="filtro.socio_id" @change="cargarMovimientos">
            <option :value="null">Todos</option>
            <option v-for="s in sociosVisibles" :key="s.id" :value="s.id">{{ s.nombre }}</option>
          </select>
        </div>
        <div class="form-group">
          <label>Tipo</label>
          <select v-model="filtro.tipo" @change="cargarMovimientos">
            <option value="">Todos</option>
            <option value="gasto_pagado">Gastos que pagó</option>
            <option value="aporte">Préstamos</option>
            <option value="reintegro">Reintegros</option>
            <option value="retiro">Retiros a cuenta de utilidades</option>
            <option value="prestamo_al_socio">Préstamos de la empresa al socio</option>
          </select>
        </div>
        <div class="form-group"><label>Desde</label><input type="date" v-model="filtro.desde" @change="cargarMovimientos" /></div>
        <div class="form-group"><label>Hasta</label><input type="date" v-model="filtro.hasta" @change="cargarMovimientos" /></div>
      </div>

      <div v-if="!movimientos.length" class="vacio" style="margin-top:12px;">No hay movimientos con esos filtros.</div>
      <div v-else class="table-wrapper" style="margin-top:12px;">
        <table>
          <thead><tr><th>Fecha</th><th>Socio</th><th>Tipo</th><th>Forma</th><th>Descripción</th><th class="num">Importe</th><th></th></tr></thead>
          <tbody>
            <tr v-for="m in movimientos" :key="m.id">
              <td>{{ formatFecha(m.fecha) }}</td>
              <td>{{ m.socio?.nombre }}</td>
              <td><span :class="['badge', `b-${m.tipo}`]">{{ TEXTO[m.tipo] }}</span></td>
              <td>
                <!-- El material que se llevó de una compra: lo arma el gasto (utils/repartoGasto.js). -->
                {{ m.forma === 'en_especie' ? 'En especie (material de una compra)' : labelPago(m.forma) }}
                <!-- Un retiro puede salir en varios cheques (16/12/2026): cada uno con lo suyo. -->
                <template v-if="(m.cheques || []).length > 1">
                  <span v-for="ch in m.cheques" :key="ch.id" class="sub bloque">
                    N° {{ ch.numero }} · vto {{ formatFecha(ch.fecha_vencimiento) }} · ${{ fmt(ch.importe) }}
                    <span :class="['badge', ch.estado === 'pagado' ? 'b-aporte' : 'b-reintegro']">{{ ch.estado === 'pagado' ? `debitado ${formatFecha(ch.fecha_pago)}` : ch.estado }}</span>
                  </span>
                </template>
                <template v-else>
                  <span v-if="m.cheque_numero" class="sub bloque">
                    N° {{ m.cheque_numero }} · vto {{ formatFecha(m.cheque_fecha_vencimiento) }}
                  </span>
                  <span v-if="m.cheque" :class="['badge', m.cheque.estado === 'pagado' ? 'b-aporte' : 'b-reintegro']">
                    {{ m.cheque.estado === 'pagado' ? `debitado ${formatFecha(m.cheque.fecha_pago)}` : m.cheque.estado }}
                  </span>
                  <span v-else-if="m.cheque_numero" :class="['badge', m.cheque_fecha_cobro ? 'b-aporte' : 'b-reintegro']">
                    {{ m.cheque_fecha_cobro ? `cobrado ${formatFecha(m.cheque_fecha_cobro)}` : 'a cobrar' }}
                  </span>
                </template>
              </td>
              <td>
                <template v-if="m.gasto">
                  {{ m.gasto.descripcion }}
                  <span class="sub bloque">{{ m.gasto.destino }}{{ m.gasto.proveedor ? ` · ${m.gasto.proveedor}` : '' }}{{ m.gasto.nro_comprobante ? ` · Fac. ${m.gasto.nro_comprobante}` : '' }}</span>
                </template>
                <template v-else>{{ m.descripcion || '—' }}</template>
                <span v-if="m.referencia" class="sub bloque">{{ m.referencia }}</span>
                <router-link v-if="m.rendicion" class="sub bloque" :to="{ name: 'Rendiciones', query: { id: m.rendicion.id } }">
                  Rendición de caja N° {{ m.rendicion.numero }}
                </router-link>
                <router-link v-if="m.caja" class="sub bloque" :to="{ name: 'Cajas', query: { caja: m.caja.id } }">
                  Salió de la {{ m.caja.nombre }}
                </router-link>
              </td>
              <td :class="['num', ['aporte', 'gasto_pagado'].includes(m.tipo) ? 'ok' : '']"><strong>$ {{ fmt(m.importe) }}</strong></td>
              <td class="acciones">
                <template v-if="m.tipo !== 'gasto_pagado' && m.forma !== 'en_especie' && !m.caja">
                  <button v-if="authStore.canModify" class="btn-sm b-edit" @click="editarMovimiento(m)"><i class="fas fa-edit"></i></button>
                  <button v-if="authStore.isAdmin" class="btn-sm b-delete" @click="eliminar(m)"><i class="fas fa-trash"></i></button>
                </template>
                <span v-else-if="m.caja" class="sub" title="Se corrige o se borra desde Cajas de socios">desde la caja</span>
                <span v-else class="sub" title="Se corrige desde el gasto o su pago">desde el gasto</span>
              </td>
            </tr>
          </tbody>
        </table>
        <div class="total">
          Gastos que pagó $ {{ fmt(totales.gastos_pagados) }} + Préstamos $ {{ fmt(totales.aportes) }}
          − Reintegros $ {{ fmt(totales.reintegros) }}
          <template v-if="totales.prestamos_al_socio">− Préstamos de la empresa $ {{ fmt(totales.prestamos_al_socio) }}</template>
          = {{ textoSaldo(totales) }}
          <span :class="totales.saldo >= 0 ? 'ok' : 'mal'">$ {{ fmt(Math.abs(totales.saldo || 0)) }}</span>
        </div>
        <div class="total aparte">Retiros a cuenta de utilidades (aparte): $ {{ fmt(totales.retiros) }}</div>
      </div>
    </div>

    <!-- Socio -->
    <div v-if="formSocio" class="modal-overlay" @click.self="formSocio = null">
      <div class="modal-box">
        <div class="modal-header"><h3>{{ formSocio.id ? 'Editar socio' : 'Nuevo socio' }}</h3><button class="modal-close" @click="formSocio = null">✕</button></div>
        <div class="modal-body">
          <div class="form-group"><label>Nombre</label><input v-model="formSocio.nombre" /></div>
          <div class="form-group"><label>CUIT (opcional)</label><input v-model="formSocio.cuit" /></div>
          <label v-if="formSocio.id" class="check"><input type="checkbox" v-model="formSocio.activo" /> Activo</label>
          <button class="btn-action ancho" :disabled="guardando" @click="guardarSocio">Guardar</button>
        </div>
      </div>
    </div>

    <!-- Movimiento -->
    <div v-if="formMov" class="modal-overlay" @click.self="formMov = null">
      <div class="modal-box">
        <div class="modal-header"><h3>{{ formMov.id ? 'Editar movimiento' : 'Registrar movimiento' }}</h3><button class="modal-close" @click="formMov = null">✕</button></div>
        <div class="modal-body">
          <div class="form-group">
            <label>Socio</label>
            <select v-model="formMov.socio_id">
              <option v-for="s in sociosActivos" :key="s.id" :value="s.id">{{ s.nombre }}</option>
            </select>
          </div>
          <div class="form-group">
            <label>Tipo</label>
            <select v-model="formMov.tipo">
              <option value="aporte">Préstamo (el socio pone plata y se le devuelve)</option>
              <option value="reintegro">Reintegro (se le devuelve lo que pagó o prestó)</option>
              <option value="retiro">Retiro a cuenta de utilidades</option>
            </select>
          </div>
          <div class="fila2">
            <div class="form-group"><label>Fecha</label><input type="date" v-model="formMov.fecha" :max="hoy" /></div>
            <div class="form-group">
              <label>Importe ($)</label>
              <input v-if="variosCheques" type="text" :value="fmt(sumaCheques)" disabled title="Con varios cheques, es lo que suman" />
              <input v-else type="number" step="0.01" v-model="formMov.importe" />
            </div>
          </div>
          <!-- Un retiro también puede salir de la plata que tiene un socio en su caja. -->
          <div v-if="puedeSalirDeCaja" class="form-group">
            <label>¿De dónde salió la plata?</label>
            <select v-model="formMov.caja_id">
              <option value="">Del banco o de la empresa</option>
              <option v-for="c in cajasAbiertas" :key="c.id" :value="c.id">👛 {{ textoCaja(c) }}</option>
            </select>
            <small v-if="formMov.caja_id" class="sub bloque">La caja baja. Se corrige o se borra desde Dinero → Cajas de socios.</small>
          </div>
          <template v-if="!saleDeCaja">
          <div class="form-group">
            <label>Forma</label>
            <select v-model="formMov.forma">
              <option value="transferencia">Transferencia</option>
              <option value="efectivo">Efectivo</option>
              <option value="cheque">Cheque (físico)</option>
              <option value="echeq">Echeq</option>
            </select>
          </div>
          <template v-if="formMov.forma === 'cheque' || formMov.forma === 'echeq'">
            <!-- El que recibe la empresa (préstamo del socio): uno solo. -->
            <ChequeSocio v-if="formMov.tipo === 'aporte'" v-model="formMov.cheque" :tipo="formMov.tipo" :emitido-cobrado="!!formMov.chequeEstado && formMov.chequeEstado !== 'pendiente'" />
            <!-- Los que emite la empresa (retiro, reintegro): uno o varios (16/12/2026). -->
            <template v-else>
              <div v-for="(c, i) in formMov.cheques" :key="c.clave" class="cheque-de-varios">
                <div v-if="formMov.cheques.length > 1" class="cdv-cab">
                  <strong>Cheque {{ i + 1 }} de {{ formMov.cheques.length }}</strong>
                  <label>Importe de este cheque ($)
                    <input type="number" step="0.01" v-model="c.importe" :disabled="c.estado === 'pagado'" />
                  </label>
                  <button type="button" class="cdv-quitar" :disabled="c.estado === 'pagado'" title="Sacar este cheque" @click="formMov.cheques.splice(i, 1)">✕</button>
                </div>
                <ChequeSocio v-model="formMov.cheques[i]" :tipo="formMov.tipo" :emitido-cobrado="!!c.estado && c.estado !== 'pendiente'" />
              </div>
              <button type="button" class="cdv-agregar" @click="agregarCheque">+ Agregar otro cheque</button>
              <small v-if="variosCheques" class="sub bloque">El importe del {{ TEXTO[formMov.tipo].toLowerCase() }} es lo que suman los cheques. Cada uno sale en Cheques con su vencimiento y su importe.</small>
            </template>
          </template>
          </template>
          <div class="form-group"><label>Descripción</label><input v-model="formMov.descripcion" /></div>
          <div class="form-group"><label>Referencia (N° de operación...)</label><input v-model="formMov.referencia" /></div>
          <button class="btn-action ancho" :disabled="guardando" @click="guardarMovimiento(false)">Guardar</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { hoyArgentina, formatFecha } from "../utils/fechas.js";
import { labelPago } from "../utils/formasPago.js";
import { textoCaja } from "../utils/pagoDesdeCaja.js";
import ChequeSocio, { chequeVacio } from "../components/ChequeSocio.vue";

// "Préstamo" es el que hace el socio (aporte); el que le hace la empresa a él sale de la caja de un socio.
// Una clave para cada cheque del formulario (los nuevos todavía no tienen id).
let ultimaClave = 0;
const claveNueva = () => `n${++ultimaClave}`;

const TEXTO = { retiro: "Retiro", aporte: "Préstamo", reintegro: "Reintegro", gasto_pagado: "Gasto que pagó", prestamo_al_socio: "Préstamo de la empresa" };

export default {
  name: "SociosView",
  components: { ChequeSocio },
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      TEXTO, socios: [], movimientos: [], totales: {},
      filtro: { socio_id: null, tipo: "", desde: "", hasta: "" },
      formSocio: null, formMov: null, guardando: false, cajas: [],
      // Con qué tipo arranca "Registrar movimiento" (desde el menú Ingresos, préstamo).
      tipoInicial: "retiro",
    };
  },
  computed: {
    hoy() { return hoyArgentina(); },
    cajasAbiertas() { return this.cajas.filter((c) => c.activa); },
    // Solo al cargarlo: lo que ya salió de una caja se corrige desde la caja.
    puedeSalirDeCaja() { return !!this.formMov && !this.formMov.id && this.formMov.tipo === "retiro" && this.cajasAbiertas.length > 0; },
    saleDeCaja() { return this.puedeSalirDeCaja && !!this.formMov.caja_id; },
    sociosActivos() { return this.socios.filter((s) => s.activo); },
    // Uno dado de baja sin movimientos no tiene nada que mostrar (así quedaron
    // las empresas que se habían cargado como socios).
    sociosVisibles() { return this.socios.filter((s) => s.activo || s.movimientos > 0); },
    // Un retiro o un reintegro en varios cheques: el importe es lo que suman.
    variosCheques() { return !!this.formMov && !this.saleDeCaja && this.formMov.tipo !== "aporte" && (this.formMov.cheques || []).length > 1; },
    sumaCheques() { return Math.round((this.formMov?.cheques || []).reduce((t, c) => t + (Number(c.importe) || 0), 0) * 100) / 100; },
  },
  methods: {
    formatFecha, labelPago, textoCaja,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    // En menos: si la empresa le prestó, él le debe; si no, se le reintegró de más.
    textoSaldo(s) {
      if ((s.saldo || 0) >= 0) return "La empresa le debe";
      return s.prestamos_al_socio ? "Le debe a la empresa" : "Se le reintegró de más";
    },
    error(err, texto) { this.toast.error(err.response?.data?.message || texto); },
    async cargarSocios() {
      try { this.socios = (await api.get("/socios")).data.socios || []; }
      catch (err) { this.error(err, "No se pudieron cargar los socios"); }
    },
    async cargarMovimientos() {
      const params = {};
      if (this.filtro.socio_id) params.socio_id = this.filtro.socio_id;
      if (this.filtro.tipo) params.tipo = this.filtro.tipo;
      if (this.filtro.desde) params.desde = this.filtro.desde;
      if (this.filtro.hasta) params.hasta = this.filtro.hasta;
      try {
        const { data } = await api.get("/socios/movimientos", { params });
        this.movimientos = data.movimientos || [];
        this.totales = data.totales || {};
      } catch (err) { this.error(err, "No se pudieron cargar los movimientos"); }
    },
    elegir(s) {
      this.filtro.socio_id = this.filtro.socio_id === s.id ? null : s.id;
      this.cargarMovimientos();
    },
    async cargarCajas() { try { this.cajas = (await api.get("/cajas")).data.cajas || []; } catch { /* sin cajas se carga como siempre */ } },
    async recargar() { await Promise.all([this.cargarSocios(), this.cargarMovimientos(), this.cargarCajas()]); },
    async guardarSocio() {
      // Sin esto, un doble clic daba de alta al socio dos veces.
      if (this.guardando) return;
      this.guardando = true;
      try {
        if (this.formSocio.id) await api.put(`/socios/${this.formSocio.id}`, this.formSocio);
        else await api.post("/socios", this.formSocio);
        this.formSocio = null;
        this.recargar();
      } catch (err) { this.error(err, "No se pudo guardar el socio"); }
      finally { this.guardando = false; }
    },
    // Desde el menú Ingresos → Préstamos de socios: se abre la pantalla, no el
    // formulario (primero se mira la cuenta del socio); "Registrar movimiento"
    // arranca en préstamo.
    abrirSegunLaDireccion() {
      this.tipoInicial = this.$route.query.alta === "aporte" ? "aporte" : "retiro";
    },
    nuevoMovimiento() {
      this.formMov = {
        socio_id: this.filtro.socio_id || this.sociosActivos[0]?.id, tipo: this.tipoInicial, fecha: this.hoy,
        importe: "", forma: "transferencia", descripcion: "", referencia: "", caja_id: "", cheque: chequeVacio(),
        cheques: [{ ...chequeVacio(), importe: "", clave: claveNueva() }],
      };
    },
    agregarCheque() {
      const lista = this.formMov.cheques;
      // El primero se queda con el importe que ya estaba escrito.
      if (lista.length === 1 && !lista[0].importe && this.formMov.importe) lista[0].importe = this.formMov.importe;
      const ultimo = lista[lista.length - 1] || {};
      // El siguiente número y la misma cuenta y banco, que casi siempre son correlativos.
      const n = String(ultimo.numero || "").trim();
      const siguiente = /^\d+$/.test(n) ? String(Number(n) + 1).padStart(n.length, "0") : "";
      lista.push({ ...chequeVacio(), numero: siguiente, banco: ultimo.banco || "", cuenta_bancaria_id: ultimo.cuenta_bancaria_id || "",
        fecha_emision: ultimo.fecha_emision || "", importe: "", clave: claveNueva() });
    },
    editarMovimiento(m) {
      this.formMov = {
        id: m.id, socio_id: m.socio_id, tipo: m.tipo, fecha: m.fecha, importe: m.importe,
        forma: m.forma, descripcion: m.descripcion || "", referencia: m.referencia || "",
        chequeEstado: m.cheque?.estado || null,
        cheque: {
          numero: m.cheque_numero || "", banco: m.cheque_banco || "",
          fecha_emision: m.cheque_fecha_emision || "", fecha_vencimiento: m.cheque_fecha_vencimiento || "",
          fecha_cobro: m.cheque?.fecha_pago || m.cheque_fecha_cobro || "",
        },
        // Los que emitió la empresa, cada uno con su importe (pueden ser varios).
        cheques: (m.cheques || []).length
          ? m.cheques.map((c) => ({
              id: c.id, clave: `c${c.id}`, numero: c.numero || "", banco: c.banco || "", cuenta_bancaria_id: c.cuenta_bancaria_id || "",
              fecha_emision: c.fecha_emision || "", fecha_vencimiento: c.fecha_vencimiento || "", fecha_cobro: c.fecha_pago || "",
              importe: c.importe, estado: c.estado,
            }))
          : [{
              ...chequeVacio(), clave: claveNueva(), numero: m.cheque_numero || "", banco: m.cheque_banco || "",
              fecha_emision: m.cheque_fecha_emision || "", fecha_vencimiento: m.cheque_fecha_vencimiento || "",
              fecha_cobro: m.cheque_fecha_cobro || "", importe: m.importe,
            }],
      };
    },
    async guardarMovimiento(permitirDuplicado = false) {
      this.guardando = true;
      const body = { ...this.formMov, permitir_duplicado: permitirDuplicado, caja_id: this.saleDeCaja ? this.formMov.caja_id : null };
      if (body.caja_id) body.forma = "efectivo";
      // Los cheques que emite la empresa van en una lista, cada uno con su importe;
      // con uno solo, es el del movimiento.
      const emite = (body.forma === "cheque" || body.forma === "echeq") && body.tipo !== "aporte";
      if (emite) {
        const uno = body.cheques.length === 1;
        body.cheques = body.cheques.map(({ clave, estado, ...c }) => ({ ...c, importe: uno ? body.importe : c.importe }));
        if (!uno) body.importe = this.sumaCheques;
        body.cheque = body.cheques[0];
      } else delete body.cheques;
      try {
        if (this.formMov.id) await api.put(`/socios/movimientos/${this.formMov.id}`, body);
        else await api.post("/socios/movimientos", body);
        this.toast.success("Movimiento guardado");
        this.formMov = null;
        this.recargar();
      } catch (err) {
        if (err.response?.data?.codigo === "CHEQUE_DUPLICADO" && confirm(err.response.data.message)) {
          this.guardando = false;
          return await this.guardarMovimiento(true);
        }
        this.error(err, "No se pudo guardar");
      } finally { this.guardando = false; }
    },
    async eliminar(m) {
      if (!confirm(`¿Eliminar el ${TEXTO[m.tipo].toLowerCase()} de $ ${this.fmt(m.importe)}?`)) return;
      try { await api.delete(`/socios/movimientos/${m.id}`); this.recargar(); }
      catch (err) { this.error(err, "No se pudo eliminar"); }
    },
  },
  watch: {
    "$route.query.alta"() { this.abrirSegunLaDireccion(); },
  },
  async mounted() {
    await this.recargar();
    this.abrirSegunLaDireccion();
  },
};
</script>

<style scoped>
/* Un retiro en varios cheques (16/12/2026). */
.cheque-de-varios { margin-top: 6px; }
.cdv-cab { display: flex; gap: 10px; align-items: center; justify-content: space-between; font-size: 0.86rem; margin-top: 10px; }
.cdv-cab label { display: inline-flex; gap: 6px; align-items: center; font-size: 0.84rem; margin: 0 0 0 auto; }
.cdv-cab input { width: 140px; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; text-align: right; }
.cdv-quitar { border: none; background: #fee2e2; color: #b91c1c; border-radius: 6px; padding: 4px 9px; cursor: pointer; }
.cdv-quitar:disabled { opacity: 0.4; cursor: default; }
.cdv-agregar { border: none; background: none; color: var(--color-accent); cursor: pointer; font-size: 0.86rem; padding: 4px 0; }
.ayuda { margin: 4px 0 0; font-size: 0.85rem; color: var(--color-text-muted); }
.btn-plano { background: #6b7280; }
.tarjetas { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; margin-bottom: 14px; }
.tarjeta { background: var(--color-surface); border-radius: 12px; padding: 14px; cursor: pointer; border: 2px solid transparent; box-shadow: 0 1px 4px rgba(0,0,0,0.06); }
.tarjeta.elegida { border-color: var(--color-accent); }
.tarjeta.inactivo { opacity: 0.6; }
.t-nombre { font-weight: 800; margin-bottom: 8px; }
.t-fila { display: flex; justify-content: space-between; font-size: 0.88rem; margin: 2px 0; }
.t-fila.saldo { border-top: 1px solid var(--color-surface-2); margin-top: 6px; padding-top: 6px; font-size: 0.95rem; }
.t-retiros { display: flex; justify-content: space-between; gap: 8px; margin-top: 10px; padding: 7px 9px; border-radius: 8px;
  background: rgba(220,38,38,0.07); font-size: 0.85rem; }
.t-retiros strong { color: #b91c1c; white-space: nowrap; }
.t-caja { display: flex; justify-content: space-between; gap: 8px; margin-top: 6px; padding: 7px 9px; border-radius: 8px;
  background: rgba(42,120,214,0.08); font-size: 0.85rem; cursor: pointer; }
.t-caja strong { color: #1e40af; white-space: nowrap; }
.total.aparte { margin-top: 4px; font-weight: 600; color: #b91c1c; font-size: 0.9rem; }
.ok { color: #15803d; }
.mal { color: #dc2626; }
.sub { font-size: 0.78rem; color: var(--color-text-muted); }
.bloque { display: block; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; }
.filtros { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; }
.filtros .form-group { margin: 0; flex: 1; min-width: 140px; }
.num { text-align: right; white-space: nowrap; }
.total { text-align: right; font-weight: 700; margin-top: 12px; }
.badge { padding: 2px 8px; border-radius: 10px; font-size: 0.75rem; font-weight: 700; }
.b-retiro { background: rgba(220,38,38,0.12); color: #dc2626; }
.b-aporte { background: rgba(21,128,61,0.14); color: #15803d; }
.b-reintegro { background: rgba(180,83,9,0.14); color: #b45309; }
.b-gasto_pagado { background: rgba(14,116,144,0.12); color: #0e7490; }
.b-prestamo_al_socio { background: rgba(109,40,217,0.12); color: #6d28d9; }
.acciones { white-space: nowrap; }
.btn-sm { padding: 5px 8px; border: none; border-radius: 6px; cursor: pointer; font-size: 0.8rem; margin-left: 4px; }
.b-edit { background: rgba(var(--accent-rgb), 0.12); color: var(--color-accent); }
.b-delete { background: rgba(220,38,38,0.12); color: #dc2626; }
.check { display: flex; align-items: center; gap: 8px; font-size: 0.88rem; margin: 6px 0; }
.check input { width: auto; }
.fila2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.ancho { width: 100%; margin-top: 10px; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb), 0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 480px; max-height: 88vh; overflow-y: auto; }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
.modal-body { padding: 18px 20px; }
@media (max-width: 600px) { .fila2 { grid-template-columns: 1fr; } }
</style>
