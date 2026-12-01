<template>
  <div>
    <EncabezadoImpreso titulo="Proyección de caja" :subtitulo="d ? `${d.meses[0].nombre} y ${d.meses[1].nombre}` : ''">
      <div v-if="d"><span>Gastos</span> promedio de {{ d.base_nombres.join(', ').toLowerCase() }}</div>
    </EncabezadoImpreso>

    <div class="card">
      <div class="pr-cabecera">
        <div class="card-title" style="margin:0;">📈 Proyección de caja</div>
        <div class="pr-meses no-imprimir">
          <button class="btn-sm" @click="moverMes(-1)" title="Mes anterior">◀</button>
          <strong v-if="d">{{ d.meses[0].nombre }} y {{ d.meses[1].nombre.toLowerCase() }}</strong>
          <button class="btn-sm" @click="moverMes(1)" :disabled="mes >= mesActual" title="Mes siguiente">▶</button>
          <button v-if="mes !== mesActual" class="btn-sm" @click="irA(mesActual)">Este mes</button>
          <button class="btn-action btn-gris" @click="imprimir" :disabled="!d">📄 PDF / Imprimir</button>
          <button class="btn-action btn-gris" @click="bajarExcel" :disabled="!d || bajando">📊 Excel</button>
        </div>
      </div>
      <p class="ayuda no-imprimir">
        Con cuánta plata se cierra el mes y el que viene. <strong>Gastos:</strong> cada rubro proyecta el promedio de lo que
        salió en los tres meses anteriores<template v-if="d"> ({{ d.base_nombres.join(', ').toLowerCase() }})</template>; si los cheques
        que vencen en el mes pasan el promedio, van los cheques. <strong>Ingresos:</strong> lo que esperan cobrar los gerentes,
        que se carga <a href="#cobros" @click.prevent="irACobros">más abajo</a>.
        <template v-if="mes < mesActual"> Este mes ya pasó: la proyección se compara con lo que salió de verdad.</template>
      </p>
      <div v-if="cargando" class="vacio">Armando la proyección…</div>

      <template v-if="d && !cargando">
        <div class="pr-saldo-real no-imprimir">
          <span>El sistema calcula que {{ d.meses[0].nombre.toLowerCase() }} arrancó con <b>{{ plata(d.meses[0].saldo_inicial) }}</b>.</span>
          <label>Si el banco dice otra cosa, escribí el saldo real:
            <input type="number" step="0.01" v-model="saldoReal" placeholder="saldo del banco" />
          </label>
          <button v-if="saldoReal !== ''" class="btn-sm" @click="saldoReal = ''">Volver al del sistema</button>
        </div>

        <!-- La cuenta de cada mes, de arriba abajo -->
        <div class="pr-cuentas">
          <div v-for="m in meses" :key="m.periodo" class="pr-cuenta">
            <div class="pr-cuenta-titulo">{{ m.nombre }} <small v-if="m.en_curso">· en curso</small></div>
            <div class="pr-renglon"><span>Saldo al empezar</span><b>{{ plata(m.saldo_inicial) }}</b></div>
            <div class="pr-renglon entra"><span>+ Cobros esperados</span><b>${{ fmt(m.ingresos.total) }}</b></div>
            <div class="pr-sub" v-if="m.ingresos.total">seguro ${{ fmt(m.ingresos.seguro) }} · probable ${{ fmt(m.ingresos.probable) }} · dudoso ${{ fmt(m.ingresos.dudoso) }}</div>
            <div class="pr-renglon sale"><span>− Gastos proyectados</span><b>${{ fmt(m.gastos.total) }}</b></div>
            <div class="pr-sub">ya firmado en cheques: ${{ fmt(m.gastos.en_cheques) }} ({{ pct(m.gastos.en_cheques, m.gastos.total) }})<template v-if="m.gastos.real != null"> · salió hasta hoy: ${{ fmt(m.gastos.real) }}</template></div>
            <div class="pr-renglon sale" v-if="m.movimientos.total"><span>− Otras salidas con cheque</span><b>${{ fmt(m.movimientos.total) }}</b></div>
            <div class="pr-sub" v-if="m.movimientos.total">préstamos, socios, cajas: no es gasto, pero sale</div>
            <div class="pr-renglon sale" v-if="m.vencidos.total"><span>− Cheques vencidos sin débito</span><b>${{ fmt(m.vencidos.total) }}</b></div>
            <div :class="['pr-renglon', 'pr-final', { negativo: m.saldo_final < 0 }]"><span>= Saldo al cierre</span><b>{{ plata(m.saldo_final) }}</b></div>
            <div :class="['pr-renglon', 'pr-seguro', { negativo: m.saldo_final_seguro < 0 }]"><span>Solo con lo seguro</span><b>{{ plata(m.saldo_final_seguro) }}</b></div>
          </div>
        </div>

        <ul v-if="d.advertencias.length" class="pr-avisos">
          <li v-for="(a, i) in d.advertencias" :key="i">⚠️ {{ a }}</li>
        </ul>
      </template>
    </div>

    <!-- Los gastos, rubro por rubro -->
    <div class="card" v-if="d && !cargando">
      <div class="card-title" style="margin:0 0 8px;">Gastos por rubro</div>
      <div class="pr-tabla-envoltura">
        <table class="tabla-gastos pr-tabla">
          <thead>
            <tr>
              <th rowspan="2">Rubro</th>
              <th colspan="4" class="grupo">Lo que salió</th>
              <th :colspan="meses[0].gastos.real != null ? 3 : 2" class="grupo">{{ meses[0].nombre }}</th>
              <th :colspan="meses[1].gastos.real != null ? 3 : 2" class="grupo">{{ meses[1].nombre }}</th>
            </tr>
            <tr>
              <th v-for="b in d.base_nombres" :key="b" class="num">{{ b.split(' ')[0].slice(0, 3) }}</th>
              <th class="num">Promedio</th>
              <template v-for="(m, i) in meses" :key="'h' + i">
                <th class="num">Cheques</th>
                <th class="num">Proyectado</th>
                <th v-if="m.gastos.real != null" class="num">Salió</th>
              </template>
            </tr>
          </thead>
          <tbody>
            <template v-for="c in filasGastos" :key="c.categoria">
              <tr class="pr-cat">
                <td>{{ c.nombre }}</td>
                <td v-for="(x, i) in c.por_mes" :key="i" class="num">{{ fmtCorto(x) }}</td>
                <td class="num">{{ fmtCorto(c.promedio) }}</td>
                <template v-for="(m, i) in meses" :key="'c' + i">
                  <td class="num">{{ fmtCorto(c.meses[i].cheques) }}</td>
                  <td class="num"><b>{{ fmtCorto(c.meses[i].proyectado) }}</b></td>
                  <td v-if="m.gastos.real != null" class="num">{{ fmtCorto(c.meses[i].real) }}</td>
                </template>
              </tr>
              <tr v-for="r in c.rubros" :key="c.categoria + r.rubro">
                <td class="pr-rubro">{{ r.rubro }}</td>
                <td v-for="(x, i) in r.por_mes" :key="i" class="num suave">{{ fmtCorto(x) }}</td>
                <td class="num">{{ fmtCorto(r.promedio) }}</td>
                <template v-for="(m, i) in meses" :key="'r' + i">
                  <td class="num suave">{{ fmtCorto(r.meses[i].cheques) }}</td>
                  <td class="num">
                    {{ fmtCorto(r.meses[i].proyectado) }}
                    <span v-if="r.meses[i].fuente === 'cheques'" class="pr-chip" title="Los cheques que vencen en el mes pasan el promedio">cheques</span>
                  </td>
                  <td v-if="m.gastos.real != null" class="num">{{ fmtCorto(r.meses[i].real) }}</td>
                </template>
              </tr>
            </template>
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              <td v-for="(x, i) in totalBase" :key="i" class="num">{{ fmtCorto(x) }}</td>
              <td class="num">{{ fmtCorto(totalPromedio) }}</td>
              <template v-for="(m, i) in meses" :key="'t' + i">
                <td class="num">{{ fmtCorto(chequesDelMes(i)) }}</td>
                <td class="num">{{ fmtCorto(m.gastos.total) }}</td>
                <td v-if="m.gastos.real != null" class="num">{{ fmtCorto(m.gastos.real) }}</td>
              </template>
            </tr>
          </tfoot>
        </table>
      </div>

      <template v-for="m in meses" :key="'mv' + m.periodo">
        <details v-if="m.movimientos.cheques.length || m.vencidos.cheques.length" class="pr-detalle">
          <summary>{{ m.nombre }}: cheques que salen y no son gasto, o vencidos sin débito ({{ m.movimientos.cheques.length + m.vencidos.cheques.length }})</summary>
          <table class="tabla-gastos">
            <thead><tr><th>N°</th><th>A nombre de</th><th>Vence</th><th>Qué es</th><th class="num">Importe</th></tr></thead>
            <tbody>
              <tr v-for="c in [...m.vencidos.cheques.map((x) => ({ ...x, rubro: 'Vencido sin débito marcado' })), ...m.movimientos.cheques]" :key="c.id">
                <td>{{ c.numero }}</td><td>{{ c.beneficiario || '—' }}</td><td>{{ formatFecha(c.vencimiento) }}</td>
                <td>{{ c.rubro }}</td><td class="num">${{ fmt(c.importe) }}</td>
              </tr>
            </tbody>
          </table>
        </details>
      </template>
    </div>

    <!-- Lo que esperan cobrar los gerentes -->
    <div class="card" id="cobros" ref="cobros">
      <div class="card-title" style="margin:0;">Cobros esperados</div>
      <p class="ayuda no-imprimir">
        Lo que cada gerente espera cobrar: el certificado, el anticipo, la devolución del fondo de reparo. No es plata
        que entró: solo alimenta la proyección. Cuando entra, se carga como siempre (certificado, cobro sin obra asignada)
        y acá se marca <em>Entró</em>, con la fecha y el importe reales: así se ve cuánto se corren los estimados.
      </p>

      <div v-if="authStore.canModify" class="pr-alta no-imprimir">
        <div class="fila">
          <label class="crece">Obra
            <select v-model="form.obra_id">
              <option value="">Elegí…</option>
              <option v-for="o in obras" :key="o.id" :value="o.id">{{ o.nombre }}</option>
            </select>
          </label>
          <label>Qué es
            <select v-model="form.concepto">
              <option v-for="c in conceptos" :key="c.id" :value="c.id">{{ c.nombre }}</option>
            </select>
          </label>
          <label class="crece">Detalle <input type="text" v-model="form.detalle" placeholder="Ej: certificado N° 9 de octubre" /></label>
        </div>
        <div class="fila">
          <label>Importe que entra <input type="number" step="0.01" min="0" v-model="form.importe" placeholder="0,00" /></label>
          <label>Cuándo se espera <input type="date" v-model="form.fecha_esperada" /></label>
          <label>Qué tan seguro
            <select v-model="form.confianza">
              <option value="seguro">Seguro</option>
              <option value="probable">Probable</option>
              <option value="dudoso">Dudoso</option>
            </select>
          </label>
          <label class="crece">Lo informó <input type="text" v-model="form.informado_por" placeholder="Ej: el gerente de la obra" /></label>
        </div>
        <div class="acciones-alta">
          <button class="btn-action" @click="guardar" :disabled="guardando">
            <i :class="['fas', form.id ? 'fa-save' : 'fa-plus']"></i> {{ form.id ? 'Guardar cambios' : 'Cargar cobro esperado' }}
          </button>
          <button v-if="form.id" class="btn-action btn-gris" @click="form = formVacio()">Cancelar</button>
        </div>
      </div>

      <div class="pr-filtro no-imprimir">
        <label><input type="checkbox" v-model="verTodos" @change="cargarCobros" /> Ver también los que ya entraron y los descartados</label>
        <span v-if="atraso.medidos" class="pr-atraso">
          Lo que ya entró llegó en promedio <b>{{ Math.abs(atraso.promedio) }} días {{ atraso.promedio >= 0 ? 'después' : 'antes' }}</b>
          de lo esperado ({{ atraso.medidos }} cobro{{ atraso.medidos === 1 ? '' : 's' }}).
        </span>
      </div>

      <table class="tabla-gastos" v-if="cobros.length">
        <thead>
          <tr><th>Se espera</th><th>Obra</th><th>Qué es</th><th>Confianza</th><th>Lo informó</th><th class="num">Importe</th><th>Estado</th><th v-if="authStore.canModify" class="no-imprimir"></th></tr>
        </thead>
        <tbody>
          <tr v-for="c in cobros" :key="c.id" :class="{ 'pr-atrasado': c.estado === 'esperado' && c.fecha_esperada < hoy }">
            <td>{{ formatFecha(c.fecha_esperada) }}</td>
            <td>{{ c.obra || '—' }}</td>
            <td>{{ c.concepto_nombre }}<small v-if="c.detalle" class="pr-det"> · {{ c.detalle }}</small></td>
            <td><span :class="['pr-conf', c.confianza]">{{ c.confianza }}</span></td>
            <td>{{ c.informado_por || '—' }}</td>
            <td class="num"><b>${{ fmt(c.importe) }}</b></td>
            <td>
              <template v-if="c.estado === 'cobrado'">
                entró el {{ formatFecha(c.fecha_cobro) }}<template v-if="c.importe_cobrado != null"> por ${{ fmt(c.importe_cobrado) }}</template>
                <small class="pr-det"> ({{ textoAtraso(c.dias_de_atraso) }})</small>
              </template>
              <template v-else-if="c.estado === 'descartado'">no va a entrar</template>
              <template v-else-if="c.fecha_esperada < hoy"><span class="pr-alerta">atrasado</span></template>
              <template v-else>esperado</template>
            </td>
            <td v-if="authStore.canModify" class="acc no-imprimir">
              <template v-if="marcando === c.id">
                <input type="date" v-model="entro.fecha" :max="hoy" />
                <input type="number" step="0.01" v-model="entro.importe" class="pr-imp" />
                <button class="btn-sm btn-edit" @click="confirmarEntro(c)">Listo</button>
                <button class="btn-sm" @click="marcando = null">✕</button>
              </template>
              <template v-else-if="c.estado === 'esperado'">
                <button class="btn-sm btn-edit" @click="empezarEntro(c)">Entró</button>
                <button class="btn-sm" @click="editar(c)">Editar</button>
                <button class="btn-sm" @click="cambiarEstado(c, 'descartado')" title="No va a entrar">Descartar</button>
                <button v-if="authStore.isAdmin" class="btn-sm btn-delete" @click="borrar(c)">Borrar</button>
              </template>
              <template v-else>
                <button class="btn-sm" @click="cambiarEstado(c, 'esperado')">Volver a esperado</button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else class="vacio">Todavía no hay cobros esperados cargados. Sin ellos, la proyección no tiene ingresos.</p>
    </div>
  </div>
</template>

<script>
// La proyección de caja del mes en curso y del siguiente, y lo que esperan
// cobrar los gerentes (backend utils/proyeccionCaja.js). Los gastos son el
// promedio de cada rubro en los tres meses anteriores (o los cheques que vencen,
// si pasan el promedio); los ingresos, los cobros esperados. Lo decidió un socio el
// 05/11/2026: más allá del mes siguiente no se proyecta.
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import EncabezadoImpreso from "../components/EncabezadoImpreso.vue";
import { hoyArgentina, mesArgentina, formatFecha } from "../utils/fechas.js";
import { imprimirApaisado } from "../utils/impresion.js";
// ExcelJS se carga recién al pedir el Excel: lo hace excelMarca.js.
import { nuevoLibro, hojaConMarca, cabeceraTabla, seccion, filaDato, filaTotal, descargarLibro, DINERO, FILA_INICIO } from "../utils/excelMarca.js";

const formVacio = () => ({
  id: null, obra_id: "", concepto: "certificado", detalle: "", importe: "", fecha_esperada: "", confianza: "probable", informado_por: "",
});
const corrido = (m, n) => {
  let [a, x] = m.split("-").map(Number);
  x += n;
  while (x > 12) { x -= 12; a++; }
  while (x < 1) { x += 12; a--; }
  return `${a}-${String(x).padStart(2, "0")}`;
};

export default {
  name: "ProyeccionCajaView",
  components: { EncabezadoImpreso },
  setup() {
    return { toast: useToast(), authStore: useAuthStore() };
  },
  data() {
    return {
      hoy: hoyArgentina(),
      mesActual: mesArgentina(),
      mes: mesArgentina(),
      d: null,
      cargando: true,
      saldoReal: "",
      obras: [],
      conceptos: [{ id: "certificado", nombre: "Certificado" }],
      cobros: [],
      atraso: { promedio: null, medidos: 0 },
      verTodos: false,
      form: formVacio(),
      guardando: false,
      marcando: null,
      entro: { fecha: "", importe: "" },
      bajando: false,
    };
  },
  computed: {
    // Los dos meses, con el saldo real del banco si se escribió: lo que cambia
    // es el punto de partida, y se corre igual todo lo que sigue.
    meses() {
      if (!this.d) return [];
      const real = this.saldoReal === "" ? null : Number(this.saldoReal);
      const delta = real == null || !Number.isFinite(real) ? 0 : real - this.d.meses[0].saldo_inicial;
      return this.d.meses.map((m) => ({
        ...m,
        saldo_inicial: m.saldo_inicial + delta, saldo_inicial_seguro: m.saldo_inicial_seguro + delta,
        saldo_final: m.saldo_final + delta, saldo_final_seguro: m.saldo_final_seguro + delta,
      }));
    },
    // Una fila por rubro con los dos meses al lado, agrupadas por categoría.
    filasGastos() {
      if (!this.d) return [];
      const cats = new Map();
      this.d.meses.forEach((m, i) => {
        for (const c of m.gastos.categorias) {
          const cat = cats.get(c.categoria) || { categoria: c.categoria, nombre: c.nombre, rubros: new Map() };
          for (const r of c.rubros) {
            const fila = cat.rubros.get(r.rubro) || {
              rubro: r.rubro, por_mes: r.por_mes, promedio: r.promedio,
              meses: this.d.meses.map(() => ({ cheques: 0, proyectado: 0, real: null, fuente: null })),
            };
            fila.meses[i] = { cheques: r.cheques, proyectado: r.proyectado, real: r.real, fuente: r.fuente };
            cat.rubros.set(r.rubro, fila);
          }
          cats.set(c.categoria, cat);
        }
      });
      return [...cats.values()].map((c) => {
        const rubros = [...c.rubros.values()].sort((a, b) => b.meses[0].proyectado - a.meses[0].proyectado);
        const suma = (f) => rubros.reduce((s, r) => s + (f(r) || 0), 0);
        return {
          categoria: c.categoria, nombre: c.nombre, rubros,
          por_mes: this.d.base.map((_, k) => suma((r) => r.por_mes[k])),
          promedio: suma((r) => r.promedio),
          meses: this.d.meses.map((_, i) => ({
            cheques: suma((r) => r.meses[i].cheques), proyectado: suma((r) => r.meses[i].proyectado), real: suma((r) => r.meses[i].real),
          })),
        };
      });
    },
    totalBase() { return this.d ? this.d.base.map((_, k) => this.filasGastos.reduce((s, c) => s + c.por_mes[k], 0)) : []; },
    totalPromedio() { return this.filasGastos.reduce((s, c) => s + c.promedio, 0); },
  },
  methods: {
    formatFecha,
    formVacio,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    // Un saldo puede quedar en menos: "−$4.557.362,71", no "$-4.557.362,71".
    plata(v) { return `${Number(v) < 0 ? "−" : ""}$${this.fmt(Math.abs(Number(v) || 0))}`; },
    // En la tabla, sin centavos: son promedios y estimados.
    fmtCorto(v) { return v ? Number(v).toLocaleString("es-AR", { maximumFractionDigits: 0 }) : "—"; },
    pct(a, b) { return b ? `${Math.round((a / b) * 100)} %` : "0 %"; },
    chequesDelMes(i) { return this.filasGastos.reduce((s, c) => s + c.meses[i].cheques, 0); },
    textoAtraso(d) {
      if (d == null) return "";
      if (d === 0) return "el día esperado";
      return `${Math.abs(d)} día${Math.abs(d) === 1 ? "" : "s"} ${d > 0 ? "después" : "antes"}`;
    },
    moverMes(n) { this.irA(corrido(this.mes, n)); },
    irA(m) {
      if (m > this.mesActual) return;
      this.mes = m;
      this.cargar();
    },
    irACobros() { this.$refs.cobros?.scrollIntoView({ behavior: "smooth" }); },
    async cargar() {
      this.cargando = true;
      try {
        const { data } = await api.get("/proyeccion-caja", { params: { mes: this.mes } });
        this.d = data;
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo armar la proyección.");
      } finally { this.cargando = false; }
    },
    async cargarCobros() {
      try {
        const { data } = await api.get("/proyeccion-caja/cobros", { params: { estado: this.verTodos ? "todos" : "esperados" } });
        this.cobros = data.cobros || [];
        this.conceptos = data.conceptos || this.conceptos;
        this.atraso = { promedio: data.atraso_promedio, medidos: data.medidos || 0 };
      } catch { this.cobros = []; }
    },
    async recargar() { await Promise.all([this.cargar(), this.cargarCobros()]); },
    async guardar() {
      const f = this.form;
      if (!f.obra_id || !(Number(f.importe) > 0) || !f.fecha_esperada) {
        this.toast.warning("Completá la obra, el importe y cuándo se espera cobrar.");
        return;
      }
      this.guardando = true;
      try {
        const datos = { ...f, id: undefined };
        if (f.id) await api.put(`/proyeccion-caja/cobros/${f.id}`, datos);
        else await api.post("/proyeccion-caja/cobros", datos);
        this.toast.success(f.id ? "Cobro esperado corregido." : "Cobro esperado cargado.");
        this.form = formVacio();
        await this.recargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo guardar el cobro esperado.");
      } finally { this.guardando = false; }
    },
    editar(c) {
      this.form = {
        id: c.id, obra_id: c.obra_id, concepto: c.concepto, detalle: c.detalle || "", importe: c.importe,
        fecha_esperada: c.fecha_esperada, confianza: c.confianza, informado_por: c.informado_por || "",
      };
      this.irACobros();
    },
    empezarEntro(c) {
      this.marcando = c.id;
      this.entro = { fecha: this.hoy, importe: c.importe };
    },
    async confirmarEntro(c) {
      await this.cambiarEstado(c, "cobrado", { fecha_cobro: this.entro.fecha, importe_cobrado: this.entro.importe });
      this.marcando = null;
    },
    async cambiarEstado(c, estado, extra = {}) {
      try {
        await api.put(`/proyeccion-caja/cobros/${c.id}`, { estado, ...extra });
        await this.recargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo cambiar el cobro esperado.");
      }
    },
    async borrar(c) {
      if (!confirm(`¿Borrar el cobro esperado de $${this.fmt(c.importe)} de ${c.obra || "la obra"}?`)) return;
      try {
        await api.delete(`/proyeccion-caja/cobros/${c.id}`);
        await this.recargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo borrar.");
      }
    },
    // Apaisada: la tabla de rubros tiene diez columnas. El navegador le pone al
    // PDF el nombre del título de la pestaña.
    imprimir() {
      const antes = document.title;
      document.title = `Proyección de caja - ${this.d.meses[0].nombre} y ${this.d.meses[1].nombre}`;
      imprimirApaisado();
      setTimeout(() => { document.title = antes; }, 1000);
    },
    async bajarExcel() {
      this.bajando = true;
      try {
        const libro = await nuevoLibro();
        const [m1, m2] = this.meses;
        const titulo = `Proyección de caja · ${m1.nombre} y ${m2.nombre}`;
        const anchos = [42, 15, 15, 15, 15, 15, 15, 15, 15];
        const hoja = hojaConMarca(libro, "Proyección", {
          titulo, bajada: `Gastos: promedio de ${this.d.base_nombres.join(", ").toLowerCase()} o los cheques que vencen, si pasan el promedio. Ingresos: lo que esperan cobrar los gerentes.`,
          columnas: anchos, apaisada: true,
        });
        let f = seccion(hoja, FILA_INICIO, "La cuenta de cada mes", 3);
        cabeceraTabla(hoja.getRow(f++), ["", m1.nombre, m2.nombre], { derecha: [1, 2] });
        const cuenta = [
          ["Saldo al empezar", (m) => m.saldo_inicial],
          ["+ Cobros esperados", (m) => m.ingresos.total],
          ["   de eso, seguro", (m) => m.ingresos.seguro],
          ["− Gastos proyectados", (m) => m.gastos.total],
          ["   de eso, ya firmado en cheques", (m) => m.gastos.en_cheques],
          ["− Otras salidas con cheque", (m) => m.movimientos.total],
          ["− Cheques vencidos sin débito", (m) => m.vencidos.total],
        ];
        for (const [texto, valor] of cuenta) {
          const fila = hoja.getRow(f++);
          fila.values = [texto, valor(m1), valor(m2)];
          filaDato(fila, 3);
          [2, 3].forEach((k) => { fila.getCell(k).numFmt = DINERO; });
        }
        for (const [texto, valor] of [["= Saldo al cierre", (m) => m.saldo_final], ["Solo con lo seguro", (m) => m.saldo_final_seguro]]) {
          const fila = hoja.getRow(f++);
          fila.values = [texto, valor(m1), valor(m2)];
          filaTotal(fila, 3);
          [2, 3].forEach((k) => { fila.getCell(k).numFmt = DINERO; });
        }

        f = seccion(hoja, f + 1, "Gastos por rubro", 9);
        const mesCorto = (n) => n.split(" ")[0].slice(0, 3);
        cabeceraTabla(hoja.getRow(f++), ["Rubro", ...this.d.base_nombres.map(mesCorto), "Promedio",
          `${mesCorto(m1.nombre)}: cheques`, `${mesCorto(m1.nombre)}: proyectado`, `${mesCorto(m2.nombre)}: cheques`, `${mesCorto(m2.nombre)}: proyectado`],
        { derecha: [1, 2, 3, 4, 5, 6, 7, 8] });
        const numeros = (fila) => { for (let k = 2; k <= 9; k++) fila.getCell(k).numFmt = DINERO; };
        for (const c of this.filasGastos) {
          const fila = hoja.getRow(f++);
          fila.values = [c.nombre, ...c.por_mes, c.promedio, c.meses[0].cheques, c.meses[0].proyectado, c.meses[1].cheques, c.meses[1].proyectado];
          filaDato(fila, 9, { suave: true, negrita: true });
          numeros(fila);
          for (const r of c.rubros) {
            const fr = hoja.getRow(f++);
            fr.values = [`   ${r.rubro}`, ...r.por_mes, r.promedio, r.meses[0].cheques, r.meses[0].proyectado, r.meses[1].cheques, r.meses[1].proyectado];
            filaDato(fr, 9);
            numeros(fr);
          }
        }
        const ft = hoja.getRow(f++);
        ft.values = ["Total", ...this.totalBase, this.totalPromedio, this.chequesDelMes(0), m1.gastos.total, this.chequesDelMes(1), m2.gastos.total];
        filaTotal(ft, 9);
        numeros(ft);

        f = seccion(hoja, f + 1, "Cobros esperados", 6);
        cabeceraTabla(hoja.getRow(f++), ["Obra", "Se espera", "Qué es", "Confianza", "Lo informó", "Importe"], { derecha: [5] });
        for (const c of [...m1.ingresos.cobros, ...m2.ingresos.cobros]) {
          const fila = hoja.getRow(f++);
          fila.values = [c.obra || "—", formatFecha(c.fecha_esperada), [c.concepto_nombre, c.detalle].filter(Boolean).join(" · "), c.confianza, c.informado_por || "", c.importe];
          filaDato(fila, 6);
          fila.getCell(6).numFmt = DINERO;
        }
        await descargarLibro(libro, `Proyección de caja - ${m1.nombre} y ${m2.nombre}.xlsx`);
      } catch (e) {
        console.error(e);
        this.toast.error("No se pudo armar el Excel.");
      } finally { this.bajando = false; }
    },
  },
  async mounted() {
    api.get("/obras").then(({ data }) => {
      this.obras = (data || []).filter((o) => o.activa !== false).sort((a, b) => a.nombre.localeCompare(b.nombre));
    }).catch(() => {});
    await this.recargar();
    // Desde el menú Ingresos → Cobros esperados se llega directo a la carga.
    if (this.$route.query.seccion === "cobros") this.$nextTick(() => this.irACobros());
  },
};
</script>

<style scoped>
.ayuda { font-size: .85rem; color: var(--color-text-muted); line-height: 1.5; margin: 6px 0 12px; }
.ayuda a { color: var(--color-accent); }
.vacio { color: var(--color-text-muted); text-align: center; padding: 18px; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.suave { color: var(--color-text-muted); }
.btn-gris { background: #6b7280; padding: 7px 14px; }

.pr-cabecera { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.pr-meses { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pr-saldo-real { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: .85rem; margin-bottom: 12px; }
.pr-saldo-real label { display: flex; align-items: center; gap: 6px; color: var(--color-text-muted); }
.pr-saldo-real input { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; width: 170px; }

.pr-cuentas { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; }
.pr-cuenta { border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; background: #fff; break-inside: avoid; }
.pr-cuenta-titulo { font-weight: 700; font-size: 1.05rem; margin-bottom: 8px; }
.pr-cuenta-titulo small { font-weight: 400; color: var(--color-text-muted); }
.pr-renglon { display: flex; justify-content: space-between; gap: 10px; padding: 4px 0; font-variant-numeric: tabular-nums; }
.pr-renglon.entra b { color: #047857; }
.pr-renglon.sale b { color: #b91c1c; }
.pr-sub { font-size: .76rem; color: var(--color-text-muted); margin: -2px 0 4px 12px; }
.pr-final { border-top: 2px solid #e2e5f5; margin-top: 6px; padding-top: 8px; font-size: 1.05rem; }
.pr-seguro { font-size: .85rem; color: var(--color-text-muted); }
.pr-renglon.negativo b { color: #b91c1c; }
.pr-avisos { margin: 14px 0 0; padding-left: 4px; list-style: none; font-size: .82rem; color: #92400e; display: flex; flex-direction: column; gap: 4px; }

.pr-tabla-envoltura { overflow-x: auto; }
.pr-tabla { min-width: 860px; }
.pr-tabla th.grupo { text-align: center; border-bottom: 1px solid #e2e5f5; }
.pr-cat td { font-weight: 700; background: #f8fafc; }
.pr-rubro { padding-left: 20px !important; }
.pr-tabla td:first-child, .pr-tabla th:first-child { min-width: 230px; }
.pr-chip { display: inline-block; margin-left: 4px; font-size: .68rem; padding: 1px 6px; border-radius: 999px; background: #fef3c7; color: #92400e; }
tfoot td { font-weight: 700; border-top: 2px solid #e2e5f5; }
.pr-detalle { margin-top: 10px; font-size: .85rem; }
.pr-detalle summary { cursor: pointer; color: var(--color-accent); }

.pr-alta { display: flex; flex-direction: column; gap: 10px; margin-bottom: 12px; }
.fila { display: flex; gap: 10px; flex-wrap: wrap; }
.fila label { display: flex; flex-direction: column; gap: 4px; font-size: .8rem; color: var(--color-text-muted); }
.fila label.crece { flex: 1 1 200px; }
.fila input, .fila select { padding: 7px 9px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: .9rem; color: var(--color-text); }
.acciones-alta { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.pr-filtro { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-size: .85rem; margin: 6px 0 10px; }
.pr-filtro label { display: flex; align-items: center; gap: 6px; color: var(--color-text-muted); }
.pr-atraso { color: var(--color-text-muted); }
.pr-det { color: var(--color-text-muted); }
.pr-conf { font-size: .75rem; padding: 2px 8px; border-radius: 999px; text-transform: capitalize; }
.pr-conf.seguro { background: #d1fae5; color: #065f46; }
.pr-conf.probable { background: #e0f2fe; color: #075985; }
.pr-conf.dudoso { background: #fee2e2; color: #991b1b; }
.pr-alerta { color: #b45309; font-weight: 600; }
tr.pr-atrasado td { background: #fffbeb; }
.acc { white-space: nowrap; }
.acc input { padding: 4px 6px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: .8rem; }
.pr-imp { width: 120px; }

@media print {
  .no-imprimir { display: none !important; }
  .card { box-shadow: none; border: 1px solid #e5e7eb; break-inside: avoid; }
  .pr-tabla-envoltura { overflow: visible; }
  .pr-tabla { min-width: 0; font-size: 8.5pt; }
}
</style>
