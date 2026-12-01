<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;">📚 Contabilidad</div>
      <p class="ayuda">
        El sistema ya sabe todo lo que pasa, pero en el idioma de la obra. Acá lo dice en el idioma
        del contador: <strong>plan de cuentas, libro diario, mayor y balance</strong>. La mayoría de
        los asientos los genera solo desde los gastos, pagos y certificados que ya están cargados.
      </p>
      <p class="ayuda">
        Arma el trabajo mecánico. Los criterios —qué se activa, cómo se amortiza, cómo se valúa— los
        pone quien firma el balance.
      </p>
    </div>

    <div v-if="planVacio" class="card avisos" style="margin-bottom:14px;">
      <div class="card-title" style="color:#b45309; margin-top:0;">Todavía no hay plan de cuentas</div>
      <p class="ayuda" style="margin-top:6px;">
        Sin plan no se puede hacer nada. El plan base ya viene con las cuentas que una constructora
        de obra pública necesita y en un plan genérico no están: derechos a facturar, fondo de
        reparo, anticipo financiero a devengar, fondo de cese de la ley 22.250.
      </p>
      <button v-if="authStore.isAdmin" class="btn-action" style="margin-top:10px;"
              @click="sembrar" :disabled="cargando">
        <i class="fas fa-seedling"></i> Cargar el plan base
      </button>
    </div>

    <div class="solapas">
      <button v-for="s in solapas" :key="s.id"
              :class="['solapa', { activa: solapa === s.id }]"
              @click="cambiar(s.id)">{{ s.texto }}</button>
    </div>

    <!-- ═══════════ BALANCE ═══════════ -->
    <template v-if="solapa === 'balance'">
      <div class="card" style="margin-bottom:14px;">
        <div class="fila-form">
          <label>Desde <input type="date" v-model="desde" @change="cargarBalance" /></label>
          <label>Hasta <input type="date" v-model="hasta" @change="cargarBalance" /></label>
          <button class="btn-action btn-info" @click="cargarBalance" :disabled="cargando">
            <i class="fas fa-rotate"></i> Actualizar
          </button>
        </div>
      </div>

      <div v-if="balance?.advertencias?.length" class="card avisos" style="margin-bottom:14px;">
        <div class="card-title" style="color:#b45309; margin-top:0;">⚠️ Para revisar</div>
        <ul><li v-for="(a, i) in balance.advertencias" :key="i">{{ a }}</li></ul>
      </div>

      <template v-if="balance">
        <!-- Si el libro no balancea, es lo primero que hay que ver -->
        <div :class="['card', 'cierre', balance.balanceado ? 'ok' : 'mal']" style="margin-bottom:14px;">
          <div class="cierre-txt">
            <template v-if="balance.balanceado">
              ✅ <strong>El libro balancea.</strong>
              Debe ${{ fmt(balance.suma_debe) }} = Haber ${{ fmt(balance.suma_haber) }}
            </template>
            <template v-else>
              ❌ <strong>El libro NO balancea.</strong>
              Debe ${{ fmt(balance.suma_debe) }} contra Haber ${{ fmt(balance.suma_haber) }} —
              diferencia de ${{ fmt(Math.abs(balance.diferencia)) }}
            </template>
          </div>
        </div>

        <div class="card" style="margin-bottom:14px;">
          <div class="card-title">El resultado del período</div>
          <div class="cifras">
            <div class="cifra">
              <span class="et">Ingresos</span>
              <strong>${{ fmt(balance.resultado.ingresos) }}</strong>
            </div>
            <div class="cifra">
              <span class="et">Gastos y costos</span>
              <strong>${{ fmt(balance.resultado.gastos) }}</strong>
            </div>
            <div class="cifra destacada">
              <span class="et">{{ balance.resultado.es_ganancia ? "Ganancia" : "Pérdida" }}</span>
              <strong :class="{ rojo: !balance.resultado.es_ganancia }">
                ${{ fmt(balance.resultado.resultado) }}
              </strong>
            </div>
          </div>
          <div class="ecuacion">
            Activo ${{ fmt(balance.resultado.ecuacion.activo) }}
            = Pasivo ${{ fmt(balance.resultado.ecuacion.pasivo) }}
            + Patrimonio ${{ fmt(balance.resultado.ecuacion.patrimonio) }}
            <span v-if="Math.abs(balance.resultado.ecuacion.diferencia) > 0.01" class="rojo">
              — no cierra por ${{ fmt(balance.resultado.ecuacion.diferencia) }}
            </span>
            <span v-else class="verde">— cierra</span>
          </div>
        </div>

        <div class="card">
          <div class="card-title">Balance de sumas y saldos</div>
          <div class="tabla-scroll">
            <table class="tabla">
              <thead>
                <tr>
                  <th>Código</th><th>Cuenta</th><th class="der">Debe</th>
                  <th class="der">Haber</th><th class="der">Saldo</th><th></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="f in balance.filas" :key="f.cuenta_id" :class="{ ojo: f.invertido }">
                  <td class="cod">{{ f.codigo }}</td>
                  <td>
                    <a href="#" @click.prevent="verMayor(f.cuenta_id)">{{ f.nombre }}</a>
                    <small v-if="f.invertido" class="invertido">
                      saldo {{ f.tipo_saldo }} — debería ser {{ f.naturaleza }}
                    </small>
                  </td>
                  <td class="der">${{ fmt(f.debe) }}</td>
                  <td class="der">${{ fmt(f.haber) }}</td>
                  <td class="der"><strong>${{ fmt(f.saldo) }}</strong></td>
                  <td><span :class="['chip', f.tipo]">{{ f.tipo }}</span></td>
                </tr>
                <tr class="total-fila">
                  <td colspan="2"><strong>Totales</strong></td>
                  <td class="der"><strong>${{ fmt(balance.suma_debe) }}</strong></td>
                  <td class="der"><strong>${{ fmt(balance.suma_haber) }}</strong></td>
                  <td colspan="2"></td>
                </tr>
                <tr v-if="!balance.filas.length">
                  <td colspan="6" class="vacio">No hay asientos confirmados en el período.</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </template>

    <!-- ═══════════ LIBRO DIARIO ═══════════ -->
    <template v-if="solapa === 'diario'">
      <div class="card" style="margin-bottom:14px;">
        <div class="fila-form">
          <label>Desde <input type="date" v-model="desde" @change="cargarDiario" /></label>
          <label>Hasta <input type="date" v-model="hasta" @change="cargarDiario" /></label>
          <label>Estado
            <select v-model="filtroEstado" @change="cargarDiario">
              <option value="">todos</option>
              <option value="borrador">borradores</option>
              <option value="confirmado">confirmados</option>
              <option value="reversado">reversados</option>
            </select>
          </label>
          <button class="btn-action btn-info" @click="cargarDiario" :disabled="cargando">
            <i class="fas fa-rotate"></i> Actualizar
          </button>
        </div>
        <div v-if="authStore.canModify" class="fila-form" style="margin-top:10px;">
          <button class="btn-action" @click="generar" :disabled="cargando || !desde || !hasta">
            <i class="fas fa-wand-magic-sparkles"></i> Generar asientos del período
          </button>
          <button class="btn-action btn-info" @click="confirmarLote"
                  :disabled="cargando || !diario?.borradores">
            <i class="fas fa-lock"></i> Confirmar los {{ diario?.borradores || 0 }} borradores
          </button>
          <button class="btn-action" @click="abrirAsiento">
            <i class="fas fa-plus"></i> Asiento manual
          </button>
        </div>
      </div>

      <div class="card">
        <div class="card-title">Libro diario</div>
        <p class="ayuda" style="margin-bottom:10px;">
          Un asiento confirmado <strong>no se edita ni se borra: se reversa</strong> con un
          contraasiento. Un libro al que se le pueden sacar renglones no se puede auditar, y el
          libro diario es justamente lo que se audita.
        </p>

        <div v-for="a in diario?.asientos || []" :key="a.id" class="asiento">
          <div class="asiento-cab">
            <div>
              <span class="asiento-num">{{ a.numero ? "N° " + a.numero : "(borrador)" }}</span>
              <span class="asiento-fecha">{{ formatFecha(a.fecha) }}</span>
              <span :class="['chip', a.estado]">{{ a.estado }}</span>
              <span v-if="a.tipo !== 'manual'" class="chip origen">{{ a.tipo }}</span>
            </div>
            <div class="asiento-acciones" v-if="authStore.canModify">
              <button v-if="a.estado === 'borrador'" class="btn-action btn-sm"
                      @click="confirmar(a)">Confirmar</button>
              <button v-if="a.estado === 'borrador'" class="btn-icono" title="Descartar"
                      @click="borrar(a)"><i class="fas fa-trash"></i></button>
              <button v-if="a.estado === 'confirmado'" class="btn-action btn-sm btn-secundario"
                      @click="reversar(a)">Reversar</button>
            </div>
          </div>
          <div class="asiento-desc">
            {{ a.descripcion }}
            <small v-if="a.obra"> · {{ a.obra.nombre }}</small>
          </div>

          <table class="tabla partidas">
            <tbody>
              <tr v-for="p in a.partidas" :key="p.id">
                <td class="cod">{{ p.cuenta?.codigo }}</td>
                <td>
                  {{ p.cuenta?.nombre }}
                  <small v-if="p.detalle">{{ p.detalle }}</small>
                </td>
                <td class="der">{{ Number(p.debe) > 0 ? "$" + fmt(p.debe) : "" }}</td>
                <td class="der">{{ Number(p.haber) > 0 ? "$" + fmt(p.haber) : "" }}</td>
              </tr>
              <tr class="sub">
                <td colspan="2"></td>
                <td class="der"><strong>${{ fmt(a.total_debe) }}</strong></td>
                <td class="der"><strong>${{ fmt(a.total_haber) }}</strong></td>
              </tr>
            </tbody>
          </table>
          <p v-if="a.motivo_reversion" class="motivo">Motivo: {{ a.motivo_reversion }}</p>
        </div>

        <p v-if="!diario?.asientos?.length" class="vacio">
          No hay asientos en el período. Probá "Generar asientos del período".
        </p>
      </div>
    </template>

    <!-- ═══════════ PLAN DE CUENTAS ═══════════ -->
    <template v-if="solapa === 'plan'">
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <div class="card-title" style="margin:0;">Plan de cuentas</div>
          <button v-if="authStore.canModify" class="btn-action btn-info" @click="modalCuenta = true">
            <i class="fas fa-plus"></i> Nueva cuenta
          </button>
        </div>
        <p class="ayuda">
          Solo las cuentas <strong>imputables</strong> (las hojas) reciben asientos. Las de arriba son
          títulos que suman: imputar a un título haría que el total de un rubro deje de ser la suma
          de sus cuentas.
        </p>
        <div class="tabla-scroll" style="margin-top:10px;">
          <table class="tabla">
            <thead>
              <tr><th>Código</th><th>Cuenta</th><th>Tipo</th><th>Saldo por</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="c in cuentas" :key="c.id"
                  :class="{ titulo: !c.imputable, inactiva: !c.activa }">
                <td class="cod">{{ c.codigo }}</td>
                <td :style="{ paddingLeft: (c.nivel - 1) * 14 + 'px' }">
                  <a v-if="c.imputable" href="#" @click.prevent="verMayor(c.id)">{{ c.nombre }}</a>
                  <strong v-else>{{ c.nombre }}</strong>
                  <small v-if="c.clave_sistema" class="clave">la usan los asientos automáticos</small>
                </td>
                <td>{{ c.tipo }}</td>
                <td>{{ c.imputable ? c.naturaleza : "—" }}</td>
                <td>
                  <span v-if="!c.activa" class="chip reversado">inactiva</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- ═══════════ MAYOR ═══════════ -->
    <template v-if="solapa === 'mayor'">
      <div class="card" style="margin-bottom:14px;">
        <div class="fila-form">
          <label>Cuenta
            <select v-model="cuentaMayor" @change="cargarMayor">
              <option value="">— elegí una —</option>
              <option v-for="c in cuentas.filter((x) => x.imputable)" :key="c.id" :value="c.id">
                {{ c.codigo }} — {{ c.nombre }}
              </option>
            </select>
          </label>
          <label>Desde <input type="date" v-model="desde" @change="cargarMayor" /></label>
          <label>Hasta <input type="date" v-model="hasta" @change="cargarMayor" /></label>
        </div>
      </div>

      <div class="card" v-if="mayor">
        <div class="card-title">{{ mayor.cuenta.codigo }} — {{ mayor.cuenta.nombre }}</div>
        <p class="ayuda">{{ mayor.nota }}</p>
        <div class="tabla-scroll" style="margin-top:10px;">
          <table class="tabla">
            <thead>
              <tr>
                <th>Fecha</th><th>N°</th><th>Concepto</th>
                <th class="der">Debe</th><th class="der">Haber</th><th class="der">Saldo</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="m in mayor.movimientos" :key="m.id">
                <td>{{ formatFecha(m.asiento.fecha) }}</td>
                <td>{{ m.asiento.numero || "—" }}</td>
                <td>
                  {{ m.asiento.descripcion }}
                  <small v-if="m.detalle">{{ m.detalle }}</small>
                </td>
                <td class="der">{{ Number(m.debe) > 0 ? "$" + fmt(m.debe) : "" }}</td>
                <td class="der">{{ Number(m.haber) > 0 ? "$" + fmt(m.haber) : "" }}</td>
                <td class="der" :class="{ rojo: m.saldo_acumulado < 0 }">
                  ${{ fmt(m.saldo_acumulado) }}
                </td>
              </tr>
              <tr class="total-fila">
                <td colspan="3"><strong>Totales</strong></td>
                <td class="der"><strong>${{ fmt(mayor.totales.debe) }}</strong></td>
                <td class="der"><strong>${{ fmt(mayor.totales.haber) }}</strong></td>
                <td class="der"><strong>${{ fmt(mayor.totales.saldo) }}</strong></td>
              </tr>
              <tr v-if="!mayor.movimientos.length">
                <td colspan="6" class="vacio">Sin movimientos confirmados en el período.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div class="card" v-else><p class="vacio">Elegí una cuenta para ver su mayor.</p></div>
    </template>

    <!-- ═══ Modal asiento manual ═══ -->
    <div v-if="modalAsiento" class="modal-overlay" @click.self="modalAsiento = false">
      <div class="modal-box" style="max-width:720px;">
        <div class="modal-header">
          <h3>Asiento manual</h3>
          <button @click="modalAsiento = false" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <div class="fila">
            <div class="form-group">
              <label>Fecha *</label>
              <input type="date" v-model="formAsiento.fecha" />
            </div>
            <div class="form-group" style="flex:2;">
              <label>Descripción *</label>
              <input type="text" v-model="formAsiento.descripcion" placeholder="Qué registra este asiento" />
            </div>
          </div>

          <table class="tabla editor">
            <thead>
              <tr><th>Cuenta</th><th class="der">Debe</th><th class="der">Haber</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="(p, i) in formAsiento.partidas" :key="i">
                <td>
                  <select v-model="p.cuenta_id">
                    <option value="">— elegí —</option>
                    <option v-for="c in cuentas.filter((x) => x.imputable && x.activa)"
                            :key="c.id" :value="c.id">{{ c.codigo }} — {{ c.nombre }}</option>
                  </select>
                </td>
                <td><input type="number" v-model="p.debe" step="0.01" min="0" class="num" /></td>
                <td><input type="number" v-model="p.haber" step="0.01" min="0" class="num" /></td>
                <td>
                  <button class="btn-icono" @click="formAsiento.partidas.splice(i, 1)"
                          :disabled="formAsiento.partidas.length <= 2">
                    <i class="fas fa-trash"></i>
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <button class="btn-action btn-sm btn-info" @click="agregarPartida">
            <i class="fas fa-plus"></i> Otra partida
          </button>

          <!-- Que el desbalance se vea mientras se carga, no al guardar -->
          <div :class="['balance-vivo', balanceaForm ? 'ok' : 'mal']">
            Debe ${{ fmt(totalDebeForm) }} · Haber ${{ fmt(totalHaberForm) }}
            <span v-if="!balanceaForm">
              — faltan ${{ fmt(Math.abs(totalDebeForm - totalHaberForm)) }}
            </span>
            <span v-else>— balancea</span>
          </div>

          <button class="btn-action" style="width:100%; margin-top:12px;"
                  @click="guardarAsiento" :disabled="cargando || !balanceaForm">
            <i class="fas fa-save"></i> Guardar como borrador
          </button>
        </div>
      </div>
    </div>

    <!-- ═══ Modal cuenta ═══ -->
    <div v-if="modalCuenta" class="modal-overlay" @click.self="modalCuenta = false">
      <div class="modal-box" style="max-width:460px;">
        <div class="modal-header">
          <h3>Nueva cuenta</h3>
          <button @click="modalCuenta = false" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <div class="form-group">
            <label>Código *</label>
            <input type="text" v-model="formCuenta.codigo" placeholder="Ej: 5.1.1.07" />
            <small>Numérico con puntos. El orden del código es el orden del plan.</small>
          </div>
          <div class="form-group">
            <label>Nombre *</label>
            <input type="text" v-model="formCuenta.nombre" />
          </div>
          <div class="form-group">
            <label>Tipo *</label>
            <select v-model="formCuenta.tipo">
              <option v-for="t in tipos" :key="t.id" :value="t.id">{{ t.nombre }}</option>
            </select>
          </div>
          <div class="form-group">
            <label>
              <input type="checkbox" v-model="formCuenta.imputable" />
              Recibe asientos (destildar si es un título que solo agrupa)
            </label>
          </div>
          <button class="btn-action" style="width:100%;" @click="guardarCuenta" :disabled="cargando">
            Crear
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
  name: "ContabilidadView",
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    const hoy = hoyArgentina();
    return {
      solapa: "balance",
      solapas: [
        { id: "balance", texto: "⚖️ Balance" },
        { id: "diario", texto: "📖 Libro diario" },
        { id: "mayor", texto: "📑 Mayor" },
        { id: "plan", texto: "🗂 Plan de cuentas" },
      ],
      desde: hoy.slice(0, 4) + "-01-01",
      hasta: hoy,
      filtroEstado: "",
      cuentas: [],
      tipos: [],
      planVacio: false,
      balance: null,
      diario: null,
      mayor: null,
      cuentaMayor: "",
      modalAsiento: false,
      modalCuenta: false,
      formAsiento: { fecha: hoy, descripcion: "", partidas: [] },
      formCuenta: { codigo: "", nombre: "", tipo: "gasto", imputable: true },
      cargando: false,
    };
  },
  computed: {
    totalDebeForm() {
      return (this.formAsiento.partidas || []).reduce((s, p) => s + (Number(p.debe) || 0), 0);
    },
    totalHaberForm() {
      return (this.formAsiento.partidas || []).reduce((s, p) => s + (Number(p.haber) || 0), 0);
    },
    balanceaForm() {
      return this.totalDebeForm > 0 &&
        Math.abs(this.totalDebeForm - this.totalHaberForm) < 0.005;
    },
  },
  methods: {
    formatFecha,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },

    cambiar(id) {
      this.solapa = id;
      if (id === "balance") this.cargarBalance();
      if (id === "diario") this.cargarDiario();
      if (id === "mayor" && this.cuentaMayor) this.cargarMayor();
    },

    async cargarCuentas() {
      try {
        const d = (await api.get("/contabilidad/cuentas")).data;
        this.cuentas = d.cuentas || [];
        this.tipos = d.tipos || [];
        this.planVacio = d.vacio;
      } catch { this.cuentas = []; }
    },
    async sembrar() {
      this.cargando = true;
      try {
        const d = (await api.post("/contabilidad/cuentas/sembrar")).data;
        this.toast.success(d.nota);
        await this.cargarCuentas();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo cargar el plan");
      } finally { this.cargando = false; }
    },

    async cargarBalance() {
      this.cargando = true;
      try {
        this.balance = (await api.get(
          `/contabilidad/balance?desde=${this.desde}&hasta=${this.hasta}`
        )).data;
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo armar el balance");
      } finally { this.cargando = false; }
    },
    async cargarDiario() {
      this.cargando = true;
      try {
        const est = this.filtroEstado ? `&estado=${this.filtroEstado}` : "";
        this.diario = (await api.get(
          `/contabilidad/asientos?desde=${this.desde}&hasta=${this.hasta}${est}`
        )).data;
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo traer el libro diario");
      } finally { this.cargando = false; }
    },
    async cargarMayor() {
      if (!this.cuentaMayor) { this.mayor = null; return; }
      try {
        this.mayor = (await api.get(
          `/contabilidad/mayor/${this.cuentaMayor}?desde=${this.desde}&hasta=${this.hasta}`
        )).data;
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo armar el mayor");
      }
    },
    verMayor(cuentaId) {
      this.cuentaMayor = cuentaId;
      this.solapa = "mayor";
      this.cargarMayor();
    },

    async generar() {
      if (!confirm(
        `Generar los asientos del ${this.desde} al ${this.hasta}?\n\n` +
        `Salen en BORRADOR: no impactan hasta que los confirmes. ` +
        `Los que ya existan no se duplican.`
      )) return;
      this.cargando = true;
      try {
        const d = (await api.post("/contabilidad/generar", {
          desde: this.desde, hasta: this.hasta,
        })).data;
        this.toast.success(d.nota, { timeout: 12000 });
        // El sistema puede haber tocado el libro solo: rehacer un borrador que
        // ya no coincidía con su comprobante, o sacar el de un gasto borrado.
        // Es un cambio en el libro, así que se dice; en silencio no.
        if (d.total_actualizados > 0) {
          this.toast.info(
            `${d.total_actualizados} asiento(s) en borrador se rehicieron: su comprobante se ` +
            `había corregido después de generarlos.`, { timeout: 12000 }
          );
        }
        if (d.total_huerfanos_borrados > 0) {
          this.toast.info(
            `${d.total_huerfanos_borrados} asiento(s) en borrador salieron del libro: su ` +
            `comprobante se borró.`, { timeout: 12000 }
          );
        }
        for (const k of ["gastos", "gastos_admin", "pagos", "certificados", "inversiones", "depreciacion", "socios"]) {
          for (const p of d[k]?.problemas || []) this.toast.warning(p, { timeout: 12000 });
        }
        await this.cargarDiario();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudieron generar los asientos");
      } finally { this.cargando = false; }
    },
    async confirmar(a) {
      // Confirmado no se deshace: queda en el libro con su número.
      if (!confirm(`¿Confirmar el asiento${a.descripcion ? ` "${a.descripcion}"` : ""}? Una vez confirmado no se puede editar ni borrar: solo reversar.`)) return;
      try {
        const d = (await api.post(`/contabilidad/asientos/${a.id}/confirmar`)).data;
        this.toast.success(`Asiento confirmado con el N° ${d.numero}`);
        await this.cargarDiario();
      } catch (e) {
        const err = e.response?.data;
        this.toast.error(err?.error || "No se pudo confirmar");
        for (const x of err?.errores || []) this.toast.warning(x);
      }
    },
    async confirmarLote() {
      if (!confirm(
        `Confirmar los ${this.diario?.borradores} borradores del período?\n\n` +
        `Una vez confirmados no se editan: se reversan.`
      )) return;
      this.cargando = true;
      try {
        const d = (await api.post("/contabilidad/asientos/confirmar-lote", {
          desde: this.desde, hasta: this.hasta,
        })).data;
        this.toast.success(`${d.confirmados} de ${d.revisados} confirmados`);
        for (const p of d.problemas || []) this.toast.warning(p, { timeout: 12000 });
        await this.cargarDiario();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo confirmar el lote");
      } finally { this.cargando = false; }
    },
    async reversar(a) {
      const motivo = prompt(
        `¿Por qué se reversa el asiento N° ${a.numero}?\n\n` +
        `El motivo queda en el libro: es lo que se audita.`
      );
      if (!motivo) return;
      try {
        const d = (await api.post(`/contabilidad/asientos/${a.id}/reversar`, { motivo })).data;
        this.toast.success(d.nota, { timeout: 12000 });
        await this.cargarDiario();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo reversar");
      }
    },
    async borrar(a) {
      if (!confirm("¿Descartar este borrador?")) return;
      try {
        await api.delete(`/contabilidad/asientos/${a.id}`);
        this.toast.success("Descartado");
        await this.cargarDiario();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo descartar");
      }
    },

    abrirAsiento() {
      this.formAsiento = {
        fecha: hoyArgentina(), descripcion: "",
        partidas: [
          { cuenta_id: "", debe: "", haber: "", detalle: "" },
          { cuenta_id: "", debe: "", haber: "", detalle: "" },
        ],
      };
      this.modalAsiento = true;
    },
    agregarPartida() {
      this.formAsiento.partidas.push({ cuenta_id: "", debe: "", haber: "", detalle: "" });
    },
    async guardarAsiento() {
      this.cargando = true;
      try {
        await api.post("/contabilidad/asientos", {
          fecha: this.formAsiento.fecha,
          descripcion: this.formAsiento.descripcion,
          partidas: this.formAsiento.partidas
            .filter((p) => p.cuenta_id)
            .map((p) => ({
              cuenta_id: Number(p.cuenta_id),
              debe: Number(p.debe) || 0,
              haber: Number(p.haber) || 0,
              detalle: p.detalle || null,
            })),
        });
        this.toast.success("Asiento guardado como borrador");
        this.modalAsiento = false;
        await this.cargarDiario();
      } catch (e) {
        const err = e.response?.data;
        this.toast.error(err?.error || err?.message || "No se pudo guardar");
        for (const x of err?.errores || []) this.toast.warning(x, { timeout: 10000 });
      } finally { this.cargando = false; }
    },

    async guardarCuenta() {
      this.cargando = true;
      try {
        await api.post("/contabilidad/cuentas", this.formCuenta);
        this.toast.success("Cuenta creada");
        this.modalCuenta = false;
        this.formCuenta = { codigo: "", nombre: "", tipo: "gasto", imputable: true };
        await this.cargarCuentas();
      } catch (e) {
        const err = e.response?.data;
        this.toast.error(err?.error || err?.message || "No se pudo crear");
        for (const x of err?.errores || []) this.toast.warning(x);
      } finally { this.cargando = false; }
    },
  },
  async mounted() {
    await this.cargarCuentas();
    await this.cargarBalance();
  },
};
</script>

<style scoped>
.ayuda { margin: 10px 0 0; font-size: 0.88rem; color: var(--color-text-muted); line-height: 1.55; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; padding: 12px 0; text-align: center; }
.der { text-align: right; }
.rojo { color: #eb6834; }
.verde { color: #1a7f4b; }
.cod { font-family: ui-monospace, monospace; font-size: 0.82rem; color: #666; white-space: nowrap; }

.avisos { border-left: 4px solid #f59e0b; }
.avisos ul { margin: 6px 0 0 18px; font-size: 0.88rem; line-height: 1.6; }

.solapas { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 14px; }
.solapa { padding: 8px 16px; border: 1px solid var(--color-border); background: var(--color-surface);
          border-radius: 8px 8px 0 0; cursor: pointer; font-size: 0.9rem; color: var(--color-text); }
.solapa.activa { background: var(--color-primary, #2a78d6); color: #fff; border-color: transparent; }

.fila-form { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; }
.fila-form label { display: flex; gap: 8px; align-items: center; font-size: 0.9rem; }

/* Si el libro no balancea, es lo primero que hay que ver */
.cierre { padding: 14px 16px; }
.cierre.ok { border-left: 4px solid #1a7f4b; }
.cierre.mal { border-left: 4px solid #eb6834; background: #fff8f5; }
.cierre-txt { font-size: 0.95rem; }

.cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
.cifra { padding: 12px; border: 1px solid var(--color-border); border-radius: 8px;
         display: flex; flex-direction: column; gap: 3px; }
.cifra.destacada { background: var(--color-surface-alt, #f7f7f9); }
.cifra .et { font-size: 0.78rem; text-transform: uppercase; color: #666; }
.cifra strong { font-size: 1.2rem; }
.ecuacion { margin-top: 12px; padding-top: 10px; border-top: 1px dashed var(--color-border);
            font-size: 0.85rem; color: var(--color-text-muted); }

.tabla-scroll { overflow-x: auto; }
.tabla { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
.tabla th, .tabla td { padding: 6px 9px; border-bottom: 1px solid var(--color-border); text-align: left; }
.tabla th { font-size: 0.76rem; text-transform: uppercase; color: #666; }
.tabla small { display: block; font-size: 0.74rem; color: #888; }
.tabla tr.ojo { background: #fff8f5; }
.tabla tr.total-fila td { border-top: 2px solid var(--color-border); }
.tabla tr.titulo { background: var(--color-surface-alt, #fafafa); }
.tabla tr.inactiva { opacity: 0.5; }
.invertido { color: #b5471c !important; }
.clave { color: #1c5ba8 !important; font-size: 0.7rem !important; }

.asiento { padding: 12px 0; border-bottom: 1px solid var(--color-border); }
.asiento:last-child { border-bottom: none; }
.asiento-cab { display: flex; justify-content: space-between; align-items: center;
               gap: 10px; flex-wrap: wrap; }
.asiento-num { font-weight: 600; margin-right: 8px; }
.asiento-fecha { color: var(--color-text-muted); font-size: 0.85rem; margin-right: 8px; }
.asiento-desc { font-size: 0.9rem; margin: 4px 0 6px; }
.asiento-acciones { display: flex; gap: 6px; align-items: center; }
.partidas { background: var(--color-surface-alt, #fafafa); border-radius: 6px; }
.partidas tr.sub td { border-top: 1px solid var(--color-border); border-bottom: none; }
.motivo { font-size: 0.82rem; color: #b45309; margin: 6px 0 0; }

.chip { padding: 2px 9px; border-radius: 999px; font-size: 0.74rem; margin-right: 4px; }
.chip.borrador { background: #fef3c7; color: #92400e; }
.chip.confirmado { background: #eafdf0; color: #1a7f4b; }
.chip.reversado { background: #eee; color: #666; }
.chip.origen { background: #eaf3fd; color: #1c5ba8; }
.chip.activo, .chip.gasto { background: #eaf3fd; color: #1c5ba8; }
.chip.pasivo, .chip.ingreso { background: #fdf0ea; color: #b5471c; }
.chip.patrimonio { background: #f0eafd; color: #5b2ea8; }

.editor { margin-top: 14px; }
.editor .num { width: 120px; text-align: right; }
.editor select { width: 100%; }
/* Que el desbalance se vea mientras se carga, no recién al guardar */
.balance-vivo { margin-top: 12px; padding: 8px 12px; border-radius: 6px; font-size: 0.88rem; }
.balance-vivo.ok { background: #eafdf0; color: #1a7f4b; }
.balance-vivo.mal { background: #fdf0ea; color: #b5471c; }

.btn-sm { padding: 4px 12px; font-size: 0.8rem; }
.btn-secundario { background: #e5e7eb !important; color: #374151 !important; }
.btn-icono { background: none; border: none; cursor: pointer;
             color: var(--color-text-muted); padding: 4px 6px; }
.btn-icono:hover:not(:disabled) { color: #eb6834; }
.btn-icono:disabled { opacity: 0.3; cursor: not-allowed; }
</style>
