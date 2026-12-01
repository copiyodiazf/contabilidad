<template>
  <div class="viz-root">
    <!-- Un solo filtro arriba: alcanza a todo lo de abajo -->
    <div class="card filtros-card no-imprimir">
      <div class="filtros">
        <label>Año
          <select v-model.number="anio" @change="cargar">
            <option v-for="a in anios" :key="a" :value="a">{{ a }}</option>
          </select>
        </label>

        <label>Mes
          <select v-model="mes" @change="cargar">
            <option :value="''">Todo el año</option>
            <option v-for="(n, i) in MESES_LARGO" :key="n" :value="i + 1">{{ n }}</option>
          </select>
        </label>

        <label>Criterio
          <select v-model="criterio" @change="cargar">
            <option value="caja">Caja — cuándo se movió la plata</option>
            <option value="devengado">Devengado — a qué mes corresponde</option>
          </select>
        </label>

        <label>Obra
          <select v-model="obraId" @change="cargar">
            <option :value="''">Toda la empresa</option>
            <option v-for="o in obras" :key="o.id" :value="o.id">{{ o.nombre }}</option>
          </select>
        </label>

        <button class="btn-action" style="background:#6b7280; padding:7px 14px;" @click="imprimir">📄 Descargar PDF / Imprimir</button>
      </div>
      <p class="criterio-texto" v-if="d">{{ d.criterio_texto }}</p>

      <!-- El punto de partida del saldo de caja: lo que había en caja y bancos
           al 1 de enero. No se puede deducir de lo cargado, así que se carga
           una vez por año. Solo administración: mueve el saldo de todo el año. -->
      <div v-if="criterio === 'caja' && !obraId && authStore.isAdmin" class="saldo-inicial">
        <label>
          Saldo de caja al 1 de enero de {{ anio }}
          <input type="number" step="0.01" v-model="saldoInicialForm" placeholder="lo que había en caja y bancos" />
        </label>
        <button class="btn-action" :disabled="guardandoSaldo" @click="guardarSaldoInicial">
          {{ guardandoSaldo ? "Guardando…" : "Guardar" }}
        </button>
      </div>
    </div>

    <p v-if="cargando" class="cargando">Cargando…</p>
    <p v-else-if="!d" class="cargando">No se pudo armar el informe.</p>

    <template v-else>
      <!-- En el papel, el título va primero (antes salía debajo de los totales). -->
      <EncabezadoImpreso :titulo="mes ? `Informe de ${periodoTexto}` : `Informe anual ${anio}`"
                         :subtitulo="obraId ? nombreObra : 'Toda la empresa'">
        <div><span>Criterio</span> {{ criterio === 'caja' ? 'lo que se pagó y se cobró (caja)' : 'a qué mes corresponde (devengado)' }}</div>
      </EncabezadoImpreso>

      <!-- ── Lo que hace que el informe no cierre ────────────────────────── -->
      <div v-if="d.advertencias.length" class="avisos">
        <p v-for="(a, i) in d.advertencias" :key="i"><span aria-hidden="true">⚠️</span> {{ a }}</p>
      </div>

      <p v-if="mes" class="aviso-mes">
        Mostrando <strong>{{ periodoTexto }}</strong>: los titulares, las tortas y los repartos son de
        ese mes. Los gráficos y el cuadro de abajo siguen mostrando los doce meses, con el mes
        elegido marcado.
      </p>

      <!-- ── Titulares ───────────────────────────────────────────────────── -->
      <div class="kpis">
        <div class="kpi">
          <div class="kpi-label">{{ criterio === 'caja' ? 'Entró' : 'Se certificó' }}</div>
          <div class="kpi-valor"><span class="punto punto-ing"></span>{{ pesos(d.totales.ingresos) }}</div>
          <div class="kpi-sub">
            {{ pesos(d.ingresos_detalle.anticipos) }} de anticipos ·
            {{ pesos(d.totales.ingresos - d.ingresos_detalle.anticipos) }} de certificados
          </div>
        </div>
        <div class="kpi">
          <div class="kpi-label">{{ criterio === 'caja' ? 'Salió' : 'Costó' }}</div>
          <div class="kpi-valor"><span class="punto punto-egr"></span>{{ pesos(d.totales.egresos) }}</div>
          <div class="kpi-sub">{{ d.egresos_por_rubro.length }} rubro(s) con movimiento</div>
        </div>
        <div class="kpi" :class="ganancia ? 'kpi--bien' : 'kpi--mal'">
          <div class="kpi-label">Resultado de {{ periodoTexto }}</div>
          <div class="kpi-valor">{{ pesos(d.totales.resultado) }}</div>
          <div class="kpi-sub kpi-estado">
            <span aria-hidden="true">{{ ganancia ? '▲' : '▼' }}</span>
            {{ ganancia ? 'Ganancia' : 'Pérdida' }} · {{ pct(d.totales.margen_pct) }}% de lo que entra
          </div>
        </div>
        <div class="kpi" v-if="criterio === 'caja'">
          <div class="kpi-label">{{ mes ? 'Saldo al cerrar el mes' : 'Saldo al cerrar el año' }}</div>
          <div class="kpi-valor">{{ pesos(d.totales.saldo_final) }}</div>
          <div class="kpi-sub">
            Arrancó con {{ pesos(d.totales.saldo_inicial) }}
            <template v-if="!mes">{{ d.totales.saldo_inicial_origen === 'cargado' ? '(saldo cargado al 1/1)' : '(calculado: no hay saldo cargado al 1/1)' }}</template>
            <template v-else>(lo que había al empezar el mes)</template>
          </div>
          <!-- De ese saldo, la plata de la empresa que tiene cada socio en su caja. -->
          <div v-if="(d.totales.en_cajas || []).length" class="kpi-sub">
            De eso, en cajas de socios: {{ d.totales.en_cajas.map((c) => `${c.nombre} ${pesos(c.al_cierre)}`).join(' · ') }}
          </div>
        </div>
      </div>

      <!-- ── Plata que se mueve pero no es resultado ─────────────────────── -->

      <div v-if="hayFuera" class="card card-fuera">
        <div class="card-title">Se movió, pero no es resultado</div>
        <p class="card-sub">
          Lo que la planilla sumaba como gasto y no lo es: préstamos y devoluciones con otras empresas,
          retiros y aportes de socios, las compras de bienes de uso (se deprecian) y las retenciones
          (son saldo a favor). No tocan ninguno de los números de arriba.
        </p>
        <div class="fuera">
          <div v-for="f in fuera" :key="f.label" class="fuera-item">
            <span class="fuera-label">{{ f.label }}</span>
            <b>{{ pesos(f.monto) }}</b>
          </div>
        </div>
      </div>

      <!-- ── Los doce meses ──────────────────────────────────────────────── -->
      <div class="card">
        <div class="card-title">Mes a mes</div>
        <p class="card-sub">Los doce meses están siempre: un mes en cero es un mes sin movimiento, no un mes que falta cargar.</p>

        <div class="leyenda">
          <span><i class="sw sw-ing"></i>{{ criterio === 'caja' ? 'Ingresos cobrados' : 'Ingresos certificados' }}</span>
          <span><i class="sw sw-egr"></i>{{ criterio === 'caja' ? 'Egresos pagados' : 'Costo del mes' }}</span>
        </div>

        <p v-if="sinMovimiento" class="vacio">No hay nada cargado en {{ anio }} con este criterio.</p>
        <div v-else class="chart-wrap" @mouseleave="hover = null">
          <svg :viewBox="`0 0 ${W} ${H}`" class="chart" role="img" aria-label="Ingresos y egresos por mes">
            <g>
              <line v-for="t in ticks" :key="`g${t.v}`" :x1="P.l" :x2="W - P.r" :y1="t.y" :y2="t.y" class="grid" />
              <text v-for="t in ticks" :key="`t${t.v}`" :x="P.l - 10" :y="t.y + 4" class="tick">{{ compacto(t.v) }}</text>
            </g>
            <line :x1="P.l" :x2="W - P.r" :y1="baseY" :y2="baseY" class="axis" />

            <g v-for="(m, i) in meses" :key="m.periodo">
              <rect :x="bandX(i)" :y="P.t" :width="bandW" :height="baseY - P.t" class="hit"
                @mousemove="(e) => onHover(e, i)" />
              <path :d="barPath(bandX(i) + bandW / 2 - anchoBarra - 1, yMes(m.ingresos), anchoBarra, baseY - yMes(m.ingresos))"
                class="barra barra-ing" />
              <path :d="barPath(bandX(i) + bandW / 2 + 1, yMes(m.egresos), anchoBarra, baseY - yMes(m.egresos))"
                class="barra barra-egr" />
            </g>

            <!-- Una sola etiqueta directa: el mes más grande del año -->
            <text v-if="mesPico" :x="bandX(mesPico.i) + bandW / 2" :y="yMes(mesPico.valor) - 8" class="etiqueta-directa">
              {{ compacto(mesPico.valor) }}
            </text>

            <text v-for="(m, i) in meses" :key="`x${m.periodo}`" :x="bandX(i) + bandW / 2" :y="H - 16" class="tick tick-x">
              {{ MESES[m.mes - 1] }}
            </text>
          </svg>

          <div v-if="hover" class="tooltip" :style="{ left: hover.x + 'px', top: hover.y + 'px' }">
            <div class="tt-mes">{{ MESES_LARGO[meses[hover.i].mes - 1] }} {{ anio }}</div>
            <div class="tt-fila"><i class="sw sw-ing"></i>Ingresos<b>{{ pesos(meses[hover.i].ingresos) }}</b></div>
            <div class="tt-fila"><i class="sw sw-egr"></i>Egresos<b>{{ pesos(meses[hover.i].egresos) }}</b></div>
            <div class="tt-fila tt-saldo">Resultado<b>{{ pesos(meses[hover.i].resultado) }}</b></div>
          </div>
        </div>
      </div>

      <!-- ── El acumulado y el saldo arrastrado ──────────────────────────── -->
      <div v-if="!sinMovimiento" class="card">
        <div class="card-title">{{ criterio === 'caja' ? 'Saldo de caja, mes a mes' : 'Resultado acumulado' }}</div>
        <p class="card-sub">
          <template v-if="criterio === 'caja'">
            Cada mes arranca con el saldo que dejó el anterior. Es lo que sale de lo cargado en el sistema,
            no el saldo del banco: para eso está la conciliación bancaria.
          </template>
          <template v-else>Lo que la empresa lleva ganado o perdido en el año hasta ese mes.</template>
        </p>

        <div class="chart-wrap" @mouseleave="hoverAc = null">
          <svg :viewBox="`0 0 ${W} ${H}`" class="chart" role="img" aria-label="Acumulado del año">
            <g>
              <line v-for="t in ticksAc" :key="`ga${t.v}`" :x1="P.l" :x2="W - P.r" :y1="t.y" :y2="t.y" class="grid" />
              <text v-for="t in ticksAc" :key="`ta${t.v}`" :x="P.l - 10" :y="t.y + 4" class="tick">{{ compacto(t.v) }}</text>
            </g>
            <!-- El cero, marcado: sin esto no se ve cuándo el saldo se da vuelta -->
            <line :x1="P.l" :x2="W - P.r" :y1="yAc(0)" :y2="yAc(0)" class="axis" />

            <polyline :points="lineaAcum" class="linea linea-ac" />
            <circle :cx="puntoX(11)" :cy="yAc(serieAcum[11])" r="5" class="punta punta-ac" />

            <line v-if="hoverAc" :x1="puntoX(hoverAc.i)" :x2="puntoX(hoverAc.i)" :y1="P.t" :y2="baseY" class="crosshair" />
            <rect v-for="(m, i) in meses" :key="`ha${m.periodo}`" :x="bandX(i)" :y="P.t" :width="bandW"
              :height="baseY - P.t" class="hit" @mousemove="(e) => onHoverAc(e, i)" />

            <text v-for="(m, i) in meses" :key="`xa${m.periodo}`" :x="bandX(i) + bandW / 2" :y="H - 16" class="tick tick-x">
              {{ MESES[m.mes - 1] }}
            </text>
          </svg>

          <div v-if="hoverAc" class="tooltip" :style="{ left: hoverAc.x + 'px', top: hoverAc.y + 'px' }">
            <div class="tt-mes">{{ MESES_LARGO[meses[hoverAc.i].mes - 1] }} {{ anio }}</div>
            <div class="tt-fila" v-if="criterio === 'caja'">Empezó con<b>{{ pesos(meses[hoverAc.i].saldo_inicial) }}</b></div>
            <div class="tt-fila">{{ criterio === 'caja' ? 'Resultado del mes' : 'Del mes' }}<b>{{ pesos(meses[hoverAc.i].resultado) }}</b></div>
            <!-- El saldo también se mueve con plata que no es resultado. -->
            <div class="tt-fila" v-if="criterio === 'caja'">Préstamos, socios y otras<b>{{ pesos(meses[hoverAc.i].entradas_mov - meses[hoverAc.i].salidas_mov) }}</b></div>
            <div class="tt-fila tt-saldo">
              {{ criterio === 'caja' ? 'Quedó' : 'Acumulado' }}<b>{{ pesos(serieAcum[hoverAc.i]) }}</b>
            </div>
          </div>
        </div>
      </div>

      <!-- ── Las dos tortas del informe de la contadora ─────────────── -->
      <div class="dos-columnas" v-if="tortaEgresos.length || tortaEntradas.length">
        <div class="card" v-if="tortaEgresos.length">
          <div class="card-title">En qué se fue la plata, por categoría</div>
          <p class="card-sub">Las seis categorías del informe de siempre.</p>
          <DonaInteractiva :items="tortaEgresos" etiqueta-total="Egresos" :tamano="250" :cargando="cargando" />
        </div>

        <div class="card" v-if="tortaEntradas.length">
          <div class="card-title">De dónde entró la plata</div>
          <p class="card-sub">
            Toda la que entró, como la mira la planilla. <strong>Solo los certificados, los anticipos y
            los otros ingresos son resultado</strong>: los préstamos y los aportes hay que devolverlos.
          </p>
          <DonaInteractiva :items="tortaEntradas" etiqueta-total="Entró" :tamano="250" :cargando="cargando" />
        </div>
      </div>

      <!-- ── En qué se fue la plata ──────────────────────────────────────── -->
      <div class="card" v-if="d.egresos_por_rubro.length">
        <div class="card-title">En qué se fue la plata</div>
        <p class="card-sub">Los rubros del catálogo. Lo que todavía no tiene rubro asignado aparece entre paréntesis, agrupado por tipo de gasto.</p>
        <div class="desglose">
          <div v-for="r in d.egresos_por_rubro" :key="r.nombre" class="rubro">
            <span class="rubro-label">{{ r.nombre }}</span>
            <span class="rubro-barra"><span class="rubro-fill" :style="{ width: (r.total / maxRubro) * 100 + '%' }"></span></span>
            <b class="rubro-monto">{{ pesos(r.total) }}</b>
            <span class="rubro-pct">{{ porcentaje(r.total, d.totales.egresos) }}%</span>
          </div>
          <div v-if="d.egresos_otros_rubros > 0" class="rubro rubro-otros">
            <span class="rubro-label">Los demás rubros</span>
            <span class="rubro-barra"><span class="rubro-fill" :style="{ width: (d.egresos_otros_rubros / maxRubro) * 100 + '%' }"></span></span>
            <b class="rubro-monto">{{ pesos(d.egresos_otros_rubros) }}</b>
            <span class="rubro-pct">{{ porcentaje(d.egresos_otros_rubros, d.totales.egresos) }}%</span>
          </div>
        </div>
      </div>

      <!-- ── Reparto por obra y por proveedor ────────────────────────────── -->
      <div class="dos-columnas">
        <div class="card" v-if="d.ingresos_por_obra.length">
          <div class="card-title">De dónde entró la plata</div>
          <p class="card-sub">Por obra. Los préstamos de otras empresas no están acá: no son ingreso.</p>
          <div class="desglose">
            <div v-for="o in d.ingresos_por_obra" :key="o.nombre" class="rubro">
              <span class="rubro-label">{{ o.nombre }}</span>
              <span class="rubro-barra"><span class="rubro-fill fill-ing" :style="{ width: (o.total / maxObra) * 100 + '%' }"></span></span>
              <b class="rubro-monto">{{ pesos(o.total) }}</b>
              <span class="rubro-pct">{{ porcentaje(o.total, d.totales.ingresos) }}%</span>
            </div>
          </div>
        </div>

        <div class="card" v-if="d.proveedores.length">
          <div class="card-title">A quién se le pagó más</div>
          <p class="card-sub">Los diez proveedores más grandes del año.</p>
          <div class="desglose">
            <div v-for="p in d.proveedores" :key="p.nombre" class="rubro">
              <span class="rubro-label">{{ p.nombre }}</span>
              <span class="rubro-barra"><span class="rubro-fill" :style="{ width: (p.total / maxProveedor) * 100 + '%' }"></span></span>
              <b class="rubro-monto">{{ pesos(p.total) }}</b>
              <span class="rubro-pct">{{ porcentaje(p.total, d.totales.egresos) }}%</span>
            </div>
            <p v-if="d.proveedores_otros > 0" class="nota-resto">
              Los demás proveedores suman {{ pesos(d.proveedores_otros) }}.
            </p>
          </div>
        </div>
      </div>

      <!-- ── La tabla: todos los valores, sin depender del color ─────────── -->
      <div class="card">
        <div class="card-title">Cuadro de los doce meses</div>
        <div class="tabla-wrap">
          <table>
            <thead>
              <tr>
                <th>Mes</th>
                <th class="num">Ingresos</th>
                <th class="num">Egresos</th>
                <th class="num">Resultado</th>
                <!-- En caja: la plata que entró y salió sin ser resultado
                     (préstamos, aportes, socios). Es lo que cierra el saldo. -->
                <th class="num" v-if="criterio === 'caja'" title="Préstamos recibidos, aportes de socios, cobros de otras empresas">Otras entradas</th>
                <th class="num" v-if="criterio === 'caja'" title="Plata puesta por otras empresas, devoluciones, retiros de socios">Otras salidas</th>
                <th class="num" v-if="criterio !== 'caja'">Ingresos acum.</th>
                <th class="num" v-if="criterio !== 'caja'">Egresos acum.</th>
                <th class="num">{{ criterio === 'caja' ? 'Saldo de caja' : 'Resultado acum.' }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(m, i) in meses" :key="m.periodo" :class="{ 'fila-vacia': m.ingresos === 0 && m.egresos === 0, 'fila-elegida': mes === m.mes }">
                <td>{{ MESES_LARGO[m.mes - 1] }}</td>
                <td class="num">{{ pesos(m.ingresos) }}</td>
                <td class="num">{{ pesos(m.egresos) }}</td>
                <td class="num" :class="m.resultado >= 0 ? 'pos' : 'neg'">{{ pesos(m.resultado) }}</td>
                <td class="num" v-if="criterio === 'caja'">{{ pesos(m.entradas_mov) }}</td>
                <td class="num" v-if="criterio === 'caja'">{{ pesos(m.salidas_mov) }}</td>
                <td class="num" v-if="criterio !== 'caja'">{{ pesos(m.ingresos_acum) }}</td>
                <td class="num" v-if="criterio !== 'caja'">{{ pesos(m.egresos_acum) }}</td>
                <td class="num" :class="serieAcum[i] >= 0 ? 'pos' : 'neg'">{{ pesos(serieAcum[i]) }}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td>Total {{ anio }}</td>
                <td class="num">{{ pesos(d.totales.ingresos) }}</td>
                <td class="num">{{ pesos(d.totales.egresos) }}</td>
                <td class="num" :class="ganancia ? 'pos' : 'neg'">{{ pesos(d.totales.resultado) }}</td>
                <td colspan="3"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </template>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { empresa } from "../config/empresa.js";
import { useToast } from "vue-toastification";
import DonaInteractiva from "../components/DonaInteractiva.vue";
import EncabezadoImpreso from "../components/EncabezadoImpreso.vue";
import { COLOR_CATEGORIA, COLOR_ENTRADA } from "../utils/coloresGraficos.js";

// Los colores de las tortas están en utils/coloresGraficos.js: cada categoría
// con el suyo, igual que en el Flujo de caja.
// Como rotula el informe los ingresos que no son de una obra.
const RECUPEROS = "Otros ingresos";

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MESES_LARGO = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export default {
  name: "InformeAnualView",
  components: { DonaInteractiva, EncabezadoImpreso },
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      MESES, MESES_LARGO,
      d: null,
      cargando: true,
      anio: new Date().getFullYear(),
      criterio: "caja",
      obraId: "",
      mes: "",
      saldoInicialForm: "",
      guardandoSaldo: false,
      anios: [],
      obras: [],
      hover: null,
      hoverAc: null,
      // Sistema de coordenadas del SVG. El alto incluye la banda del eje X,
      // para que las etiquetas nunca queden cortadas.
      W: 860, H: 300,
      P: { l: 78, r: 16, t: 18, b: 44 },
    };
  },
  computed: {
    empresa: () => empresa,
    // "enero 2026" o "2026", segun haya filtro de mes.
    periodoTexto() { return this.mes ? `${MESES_LARGO[this.mes - 1]} ${this.anio}` : String(this.anio); },
    fechaHoy() { return new Date().toLocaleDateString("es-AR"); },
    nombreObra() { return this.obras.find((o) => String(o.id) === String(this.obraId))?.nombre || ""; },
    meses() { return this.d?.meses || []; },
    ganancia() { return (this.d?.totales.resultado ?? 0) >= 0; },
    sinMovimiento() { return this.meses.every((m) => m.ingresos === 0 && m.egresos === 0); },

    // En caja se sigue el saldo (que arrastra de años anteriores); en devengado,
    // el resultado acumulado del año. Son dos preguntas distintas.
    serieAcum() {
      return this.meses.map((m) => (this.criterio === "caja" ? m.saldo_final : m.resultado_acum));
    },

    // ── Las dos tortas ────────────────────────────────────────
    // Se reparte la vuelta entera entre las porciones y cada una se queda con
    // su tajada: así el dibujo y el porcentaje salen del mismo número.
    // En el orden de las categorías y cada una con su color (DonaInteractiva).
    tortaEgresos() {
      return (this.d?.egresos_por_categoria || []).map((c) => ({
        clave: c.categoria, nombre: c.nombre, total: c.total, color: COLOR_CATEGORIA[c.categoria] || "#8a8fa8",
      })).filter((x) => Math.abs(Number(x.total) || 0) > 0.005);
    },

    tortaEntradas() {
      const porObra = this.d?.ingresos_por_obra || [];
      const recuperos = porObra.filter((o) => o.nombre === RECUPEROS).reduce((s, o) => s + o.total, 0);
      const obras = porObra.filter((o) => o.nombre !== RECUPEROS).reduce((s, o) => s + o.total, 0);
      // Solo en caja hay entradas que no son resultado: en devengado el informe
      // mira los certificados presentados, no la plata que se movió.
      const prestamos = this.criterio === "caja" ? (this.d?.totales?.entradas_mov || 0) : 0;
      // Los anticipos van aparte de los certificados, como en el Flujo de caja.
      const anticipos = Math.min(obras, Number(this.d?.ingresos_detalle?.anticipos || 0));
      return [
        { clave: "certificados", nombre: "Certificados de obra", total: obras - anticipos, color: COLOR_ENTRADA.certificados },
        { clave: "anticipos", nombre: "Anticipos de obra", total: anticipos, color: COLOR_ENTRADA.anticipos },
        { clave: "otros", nombre: "Otros ingresos", total: recuperos, color: COLOR_ENTRADA.otros },
        { clave: "prestamos", nombre: "Préstamos, aportes y rescates", nota: "no es resultado", total: prestamos, color: COLOR_ENTRADA.prestamos },
      ].filter((x) => Math.abs(Number(x.total) || 0) > 0.005);
    },

    fuera() {
      const f = this.d?.fuera_del_resultado || {};
      return [
        { label: "Movimientos con otras empresas y socios", monto: f.movimientos || 0 },
        { label: "Compras de bienes de uso", monto: f.inversiones || 0 },
        { label: "Retenciones y percepciones", monto: f.a_cuenta || 0 },
      ].filter((x) => x.monto !== 0);
    },
    hayFuera() { return this.fuera.length > 0; },

    baseY() { return this.H - this.P.b; },
    anchoTrama() { return this.W - this.P.l - this.P.r; },
    bandW() { return this.anchoTrama / 12; },
    // Barra fina: nunca llena la banda, y tope de 24px.
    anchoBarra() { return Math.max(6, Math.min(24, this.bandW / 2 - 6)); },

    maxMes() { return Math.max(1, ...this.meses.flatMap((m) => [m.ingresos, m.egresos])); },
    ticks() { return this.calcularTicks(0, this.maxMes).map((t) => ({ v: t, y: this.yMes(t) })); },

    // El acumulado puede ser negativo (se gastó más de lo que entró): la escala
    // tiene que incluir el cero, si no la línea se sale del gráfico.
    dominioAc() {
      const v = this.serieAcum.length ? this.serieAcum : [0];
      return { min: Math.min(0, ...v), max: Math.max(0, ...v) };
    },
    ticksAc() {
      const { min, max } = this.dominioAc;
      return this.calcularTicks(min, max).map((t) => ({ v: t, y: this.yAc(t) }));
    },
    lineaAcum() { return this.serieAcum.map((v, i) => `${this.puntoX(i)},${this.yAc(v)}`).join(" "); },

    // Se etiqueta un solo punto: el mes más grande del año.
    mesPico() {
      let mejor = null;
      this.meses.forEach((m, i) => {
        const valor = Math.max(m.ingresos, m.egresos);
        if (!mejor || valor > mejor.valor) mejor = { i, valor };
      });
      return mejor && mejor.valor > 0 ? mejor : null;
    },

    maxRubro() {
      return Math.max(1, this.d?.egresos_otros_rubros || 0, ...(this.d?.egresos_por_rubro || []).map((r) => r.total));
    },
    maxObra() { return Math.max(1, ...(this.d?.ingresos_por_obra || []).map((o) => o.total)); },
    maxProveedor() { return Math.max(1, ...(this.d?.proveedores || []).map((p) => p.total)); },
  },
  methods: {
    pesos(v) { return "$" + Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    pct(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }); },
    porcentaje(parte, total) { return total > 0 ? Math.round((parte / total) * 100) : 0; },
    // Números cortos para los ejes: 12,5 M / 340 mil.
    compacto(v) {
      const n = Number(v || 0);
      const abs = Math.abs(n);
      if (abs >= 1e6) return `${(n / 1e6).toLocaleString("es-AR", { maximumFractionDigits: 1 })} M`;
      if (abs >= 1e3) return `${(n / 1e3).toLocaleString("es-AR", { maximumFractionDigits: 0 })} mil`;
      return n.toLocaleString("es-AR", { maximumFractionDigits: 0 });
    },

    // Ticks redondeados a números limpios, cubriendo todo el dominio.
    calcularTicks(min, max) {
      const rango = Math.max(Math.abs(max - min), 1);
      const paso = Math.pow(10, Math.floor(Math.log10(rango)));
      let unidad = paso;
      if (rango / paso > 5) unidad = paso * 2;
      else if (rango / paso < 2) unidad = paso / 2;
      const desde = Math.floor(min / unidad) * unidad;
      const hasta = Math.ceil(max / unidad) * unidad;
      const salida = [];
      for (let v = desde; v <= hasta + 1e-6; v += unidad) salida.push(v);
      return salida;
    },

    yMes(v) {
      const tope = Math.max(...this.calcularTicks(0, this.maxMes), 1);
      return this.baseY - (Number(v || 0) / tope) * (this.baseY - this.P.t);
    },
    yAc(v) {
      const ts = this.calcularTicks(this.dominioAc.min, this.dominioAc.max);
      const piso = Math.min(...ts), techo = Math.max(...ts);
      const alto = this.baseY - this.P.t;
      if (techo === piso) return this.baseY;
      return this.baseY - ((Number(v || 0) - piso) / (techo - piso)) * alto;
    },

    bandX(i) { return this.P.l + i * this.bandW; },
    puntoX(i) { return this.bandX(i) + this.bandW / 2; },

    // Columna con la punta redondeada y el pie cuadrado sobre la base.
    barPath(x, y, w, h) {
      const alto = Math.max(0, h);
      if (alto <= 0) return "";
      const r = Math.min(4, alto, w / 2);
      return `M${x},${y + alto} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + alto} Z`;
    },

    // El tooltip sigue al cursor y se recorta para no salirse de la tarjeta.
    posicionTooltip(e) {
      const caja = e.currentTarget.closest(".chart-wrap").getBoundingClientRect();
      const medio = 105;
      return {
        x: Math.min(Math.max(e.clientX - caja.left, medio), caja.width - medio),
        y: Math.min(e.clientY - caja.top + 16, caja.height - 120),
      };
    },
    onHover(e, i) { this.hover = { i, ...this.posicionTooltip(e) }; },
    onHoverAc(e, i) { this.hoverAc = { i, ...this.posicionTooltip(e) }; },

    // El navegador le pone al PDF el nombre del titulo de la pestana.
    imprimir() {
      const antes = document.title;
      document.title = `${this.mes ? "Informe de " + this.periodoTexto : "Informe anual " + this.anio} - ${this.criterio === "caja" ? "caja" : "devengado"}`;
      window.print();
      setTimeout(() => { document.title = antes; }, 1000);
    },

    async traerSaldoInicial() {
      try {
        const r = await api.get("/informes/saldo-inicial", { params: { anio: this.anio } });
        this.saldoInicialForm = r.data.importe ?? "";
      } catch { this.saldoInicialForm = ""; }
    },
    async guardarSaldoInicial() {
      this.guardandoSaldo = true;
      try {
        await api.put("/informes/saldo-inicial", { anio: this.anio, importe: this.saldoInicialForm });
        this.toast.success(`Saldo al 1 de enero de ${this.anio} guardado`);
        await this.cargar();
      } catch (e) {
        this.toast.error(e?.response?.data?.error || "No se pudo guardar el saldo inicial");
      } finally { this.guardandoSaldo = false; }
    },

    async cargar() {
      this.cargando = true;
      try {
        const params = { anio: this.anio, criterio: this.criterio };
        if (this.obraId) params.obra_id = this.obraId;
        if (this.mes) params.mes = this.mes;
        const r = await api.get("/informes/anual", { params });
        this.d = r.data;
        if (this.criterio === "caja" && !this.obraId) this.traerSaldoInicial();
      } catch {
        this.d = null;
      } finally {
        this.cargando = false;
      }
    },
  },
  async mounted() {
    try {
      const [a, o] = await Promise.all([api.get("/informes/anios"), api.get("/obras")]);
      this.anios = a.data?.anios || [this.anio];
      if (!this.anios.includes(this.anio)) this.anio = this.anios[0];
      this.obras = o.data || [];
    } catch { this.anios = [this.anio]; }
    await this.cargar();
  },
};
</script>

<style scoped>
/* Misma paleta de datos que la comparativa de obra: los colores van por rol
   (lo que entra / lo que sale), no sueltos, para que los dos informes se lean
   igual. Los checks de daltonismo y contraste están corridos sobre el fondo
   real de las tarjetas. */
.viz-root {
  --serie-ing:   #2a78d6;  /* lo que entra */
  --serie-egr:   #eb6834;  /* lo que sale  */
  --viz-surface: var(--color-surface);
  --viz-grid:    #e2e5f5;
  --viz-axis:    rgba(var(--accent-rgb), 0.28);
  --ink:         var(--color-text);
  --ink-muted:   var(--color-text-muted);
  --bien:        #0ca30c;
  --mal:         #d03b3b;
}

.filtros-card { margin-bottom: 14px; }
.filtros { display: flex; gap: 14px; align-items: end; flex-wrap: wrap; font-size: .85rem; }
.filtros select { display: block; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; max-width: 280px; }
.criterio-texto { font-size: .82rem; color: var(--ink-muted); margin: 10px 0 0; }
.saldo-inicial { display: flex; align-items: end; gap: 10px; flex-wrap: wrap; margin-top: 12px; font-size: .85rem; }
.saldo-inicial input { display: block; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; width: 220px; }
.cargando { color: var(--ink-muted); padding: 14px; }

.avisos { margin-bottom: 14px; }
.avisos p { font-size: .82rem; color: #92400e; background: #fffbeb; border: 1px solid #fde68a;
  border-radius: 8px; padding: 8px 12px; margin: 0 0 6px; }

/* ── Titulares ─────────────────────────────────────────────────────────── */
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; margin-bottom: 14px; }
.kpi { background: var(--viz-surface); border: 1px solid #e2e5f5; border-radius: 12px; padding: 14px 16px; }
.kpi-label { font-size: .78rem; color: var(--ink-muted); text-transform: uppercase; letter-spacing: .04em; }
.kpi-valor { font-size: 1.5rem; font-weight: 700; color: var(--ink); margin-top: 4px; display: flex; align-items: center; gap: 7px; }
.kpi-sub { font-size: .76rem; color: var(--ink-muted); margin-top: 3px; }
.kpi--bien { background: #f2fbf2; border-color: #cdebcd; }
.kpi--bien .kpi-valor, .kpi--bien .kpi-estado { color: var(--bien); }
.kpi--mal { background: #fdf3f3; border-color: #f5d2d2; }
.kpi--mal .kpi-valor, .kpi--mal .kpi-estado { color: var(--mal); }
.kpi-estado { font-weight: 700; }

/* El punto de color al lado del texto: la identidad la lleva la marca, nunca la letra. */
.punto { width: 9px; height: 9px; border-radius: 50%; display: inline-block; flex: 0 0 auto; }
.punto-ing { background: var(--serie-ing); }
.punto-egr { background: var(--serie-egr); }

.card-fuera { margin-bottom: 14px; }
.fuera { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; }
.fuera-item { display: flex; justify-content: space-between; align-items: center; gap: 12px;
  background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; font-size: .84rem; }
.fuera-label { color: var(--ink-muted); }

/* ── Gráficos ──────────────────────────────────────────────────────────── */
.card-sub { font-size: .82rem; color: var(--ink-muted); margin: -6px 0 12px; }
.vacio { color: var(--ink-muted); font-size: .88rem; padding: 10px 0; }
.leyenda { display: flex; gap: 18px; font-size: .82rem; color: var(--ink-muted); margin-bottom: 6px; }
.leyenda span { display: inline-flex; align-items: center; gap: 7px; }
.sw { width: 12px; height: 3px; border-radius: 2px; display: inline-block; }
.sw-ing { background: var(--serie-ing); }
.sw-egr { background: var(--serie-egr); }

.chart-wrap { position: relative; width: 100%; }
.chart { width: 100%; height: auto; display: block; overflow: visible; }
/* Grilla y ejes: finos, sólidos, un paso del fondo. Nunca punteados. */
.grid { stroke: var(--viz-grid); stroke-width: 1; }
.axis { stroke: var(--viz-axis); stroke-width: 1; }
.tick { fill: var(--ink-muted); font-size: 11px; text-anchor: end; font-variant-numeric: tabular-nums; }
.tick-x { text-anchor: middle; }
.etiqueta-directa { fill: var(--ink); font-size: 12px; font-weight: 700; text-anchor: middle; }

.barra-ing { fill: var(--serie-ing); }
.barra-egr { fill: var(--serie-egr); }
.hit { fill: transparent; }

.linea { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.linea-ac { stroke: var(--serie-ing); }
.punta { stroke: var(--viz-surface); stroke-width: 2; }
.punta-ac { fill: var(--serie-ing); }
.crosshair { stroke: var(--viz-axis); stroke-width: 1; }

.tooltip { position: absolute; transform: translate(-50%, 0); background: #1f2937; color: #fff;
  border-radius: 8px; padding: 8px 10px; font-size: .78rem; pointer-events: none; min-width: 190px;
  box-shadow: 0 6px 18px rgba(0,0,0,.22); z-index: 5; }
.tt-mes { font-weight: 700; margin-bottom: 5px; }
.tt-fila { display: flex; align-items: center; gap: 7px; }
.tt-fila b { margin-left: auto; font-variant-numeric: tabular-nums; }
.tt-saldo { border-top: 1px solid rgba(255,255,255,.2); margin-top: 5px; padding-top: 5px; }

/* ── Barras horizontales (rubros, obras, proveedores) ──────────────────── */
.dos-columnas { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 14px; }
.desglose { display: flex; flex-direction: column; gap: 9px; }
.rubro { display: grid; grid-template-columns: minmax(120px, 1.4fr) 2fr auto 44px; align-items: center; gap: 10px; font-size: .84rem; }
.rubro-label { color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rubro-barra { background: rgba(235, 104, 52, 0.12); border-radius: 5px; height: 10px; overflow: hidden; }
.rubro-fill { display: block; height: 100%; background: var(--serie-egr); border-radius: 5px; }
.rubro-fill.fill-ing { background: var(--serie-ing); }

/* Las tortas son DonaInteractiva (components/). */
.punto { width: 10px; height: 10px; border-radius: 3px; align-self: center; }
.rubro-monto { font-variant-numeric: tabular-nums; }
.rubro-pct { color: var(--ink-muted); text-align: right; font-variant-numeric: tabular-nums; }
.rubro-otros .rubro-label { font-style: italic; color: var(--ink-muted); }
.nota-resto { font-size: .8rem; color: var(--ink-muted); margin: 4px 0 0; }

/* ── Tabla ─────────────────────────────────────────────────────────────── */
.tabla-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: .85rem; }
th, td { padding: 7px 10px; border-bottom: 1px solid #eef1f6; text-align: left; }
th { color: var(--ink-muted); font-weight: 600; font-size: .78rem; text-transform: uppercase; letter-spacing: .03em; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.pos { color: var(--bien); }
.neg { color: var(--mal); }
.fila-vacia td { color: var(--ink-muted); }
tfoot td { font-weight: 700; border-top: 2px solid #e2e5f5; }

@media (max-width: 760px) {
  .chart-wrap { overflow-x: auto; }
  .chart { min-width: 620px; }
  .rubro { grid-template-columns: 1fr auto; }
  .rubro-barra, .rubro-pct { display: none; }
}

.aviso-mes { font-size: .84rem; color: #1e3a5f; background: #eef4fb; border: 1px solid #cddff0;
  border-radius: 8px; padding: 9px 12px; margin: 0 0 12px; line-height: 1.5; }
/* La fila del mes que se esta mirando, para encontrarla en el cuadro. */
tbody tr.fila-elegida { background: rgba(42,120,214,0.09); font-weight: 600; }

.only-print { display: none; }

@media print {
  @page { size: A4 portrait; margin: 12mm 10mm; }
  .only-print { display: block !important; }
  .filtros, .no-imprimir, .avisos, .saldo-inicial, .btn-action { display: none !important; }
  .card { break-inside: avoid; margin-bottom: 10px; box-shadow: none; border: 1px solid #e5e7eb; }
  /* En el papel, los títulos de las tablas en el color de la empresa. */
  th { color: var(--color-accent); border-bottom: 1.5px solid var(--color-accent); }
  /* Sin esto las tortas y las barras salen en blanco: los fondos no se
     imprimen por omision. */
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { background: #fff; }
}
</style>
