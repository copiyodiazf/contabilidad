<template>
  <div class="viz-root">
    <!-- Solapas dentro de la obra -->
    <div class="solapas-obra">
      <router-link :to="{ name: 'Gastos', params: { obraId } }" class="solapa">🧱 Gastos de obra</router-link>
      <router-link :to="{ name: 'GastosAdminObra', params: { obraId } }" class="solapa">🏢 Gastos administrativos</router-link>
      <router-link :to="{ name: 'CostoRealObra', params: { obraId } }" class="solapa">💰 Costo real</router-link>
      <router-link :to="{ name: 'IngresosObra', params: { obraId } }" class="solapa">💵 Ingresos</router-link>
      <router-link :to="{ name: 'ComparativaObra', params: { obraId } }" class="solapa activa">📊 Comparativa</router-link>
    </div>

    <!-- Un solo filtro arriba: alcanza a todo lo de abajo -->
    <div class="card filtros-card">
      <div class="filtros">
        <label>Desde <input type="date" v-model="filtroDesde" @change="cargar" /></label>
        <label>Hasta <input type="date" v-model="filtroHasta" @change="cargar" /></label>
        <button class="btn-action" style="background:#6b7280; padding:7px 14px;" @click="limpiar">Limpiar</button>
        <span v-if="d" class="obra-nombre">🏗 {{ d.obra.nombre }}</span>
      </div>
    </div>

    <p v-if="!d" class="cargando">Cargando…</p>

    <template v-else>
      <!-- ── Tarjetas de titulares ───────────────────────────────────────── -->
      <div class="kpis">
        <div class="kpi">
          <div class="kpi-label">Contrato</div>
          <div class="kpi-valor">{{ pesos(d.obra.monto_contrato) }}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Ingresos</div>
          <div class="kpi-valor"><span class="punto punto-ing"></span>{{ pesos(d.ingresos.total) }}</div>
          <div class="kpi-sub">
            {{ pesos(d.ingresos.cobrado) }} cobrado
            <template v-if="d.ingresos.pendiente_cobro > 0"> · {{ pesos(d.ingresos.pendiente_cobro) }} a cobrar</template>
          </div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Egresos</div>
          <div class="kpi-valor"><span class="punto punto-egr"></span>{{ pesos(d.egresos.total) }}</div>
          <div class="kpi-sub">{{ pesos(d.egresos.directo_total) }} de obra · {{ pesos(d.egresos.admin_prorrateado) }} de oficina<template v-if="d.egresos.depreciacion_bienes"> · {{ pesos(d.egresos.depreciacion_bienes) }} de depreciación</template></div>
        </div>
        <div class="kpi" :class="ganancia ? 'kpi--bien' : 'kpi--mal'">
          <div class="kpi-label">Resultado</div>
          <div class="kpi-valor">{{ pesos(d.resultado.monto) }}</div>
          <div class="kpi-sub kpi-estado">
            <span aria-hidden="true">{{ ganancia ? '▲' : '▼' }}</span>
            {{ ganancia ? 'Ganancia' : 'Pérdida' }} · {{ pct(d.resultado.pct_sobre_ingresos) }}% de lo que entra
          </div>
        </div>
      </div>

      <!-- ── Avance ─────────────────────────────────────────────────────── -->
      <div class="card">
        <div class="card-title">Avance sobre el contrato</div>
        <div class="medidores">
          <div class="medidor">
            <div class="medidor-top">
              <span><span class="punto punto-ing"></span>Certificado</span>
              <b>{{ pct(d.avance.certificado_pct) }}%</b>
            </div>
            <div class="track track-ing">
              <div class="fill fill-ing" :style="{ width: Math.min(100, d.avance.certificado_pct) + '%' }"></div>
            </div>
          </div>
          <div class="medidor">
            <div class="medidor-top">
              <span><span class="punto punto-egr"></span>Costo ejecutado</span>
              <b :class="{ excedido: d.avance.costo_pct > 100 }">{{ pct(d.avance.costo_pct) }}%</b>
            </div>
            <div class="track track-egr">
              <div class="fill" :class="d.avance.costo_pct > 100 ? 'fill-excedido' : 'fill-egr'"
                :style="{ width: Math.min(100, d.avance.costo_pct) + '%' }"></div>
            </div>
          </div>
        </div>
        <p v-if="d.avance.costo_pct > d.avance.certificado_pct + 0.01" class="nota-avance">
          <span aria-hidden="true">⚠️</span>
          Se gastó más de lo que se certificó: la obra va {{ pct(d.avance.costo_pct - d.avance.certificado_pct) }} puntos adelantada en costo.
        </p>
      </div>

      <!-- ── Mes a mes ──────────────────────────────────────────────────── -->
      <div class="card">
        <div class="card-title">Ingresos y egresos, mes a mes</div>
        <p class="card-sub">Cuándo entra y cuándo sale la plata: los cheques cuentan en el mes en que vencen, y los certificados presentados en su mes estimado de cobro.</p>

        <div class="leyenda">
          <span><i class="sw sw-ing"></i>Ingresos</span>
          <span><i class="sw sw-egr"></i>Egresos</span>
        </div>

        <p v-if="meses.length === 0" class="vacio">Todavía no hay movimientos en este período.</p>
        <div v-else class="chart-wrap" @mouseleave="hover = null">
          <svg :viewBox="`0 0 ${W} ${H}`" class="chart" role="img"
            aria-label="Ingresos y egresos por mes">
            <!-- grilla + eje Y -->
            <g>
              <line v-for="t in ticks" :key="`g${t.v}`" :x1="P.l" :x2="W - P.r" :y1="t.y" :y2="t.y" class="grid" />
              <text v-for="t in ticks" :key="`t${t.v}`" :x="P.l - 10" :y="t.y + 4" class="tick">{{ compacto(t.v) }}</text>
            </g>
            <line :x1="P.l" :x2="W - P.r" :y1="baseY" :y2="baseY" class="axis" />

            <!-- barras -->
            <g v-for="(m, i) in meses" :key="m.periodo">
              <rect :x="bandX(i)" :y="P.t" :width="bandW" :height="baseY - P.t"
                class="hit" @mousemove="(e) => onHover(e, i)" />
              <path :d="barPath(bandX(i) + bandW / 2 - anchoBarra - 1, yDe(m.ingresos), anchoBarra, baseY - yDe(m.ingresos))"
                class="barra barra-ing" />
              <path :d="barPath(bandX(i) + bandW / 2 + 1, yDe(m.egresos), anchoBarra, baseY - yDe(m.egresos))"
                class="barra barra-egr" />
            </g>

            <!-- etiqueta directa solo en el mes de mayor movimiento -->
            <text v-if="mesPico" :x="bandX(mesPico.i) + bandW / 2" :y="yDe(mesPico.valor) - 8"
              class="etiqueta-directa">{{ compacto(mesPico.valor) }}</text>

            <!-- eje X -->
            <text v-for="(m, i) in meses" :key="`x${m.periodo}`" :x="bandX(i) + bandW / 2" :y="H - 16" class="tick tick-x">
              {{ etiquetaMes(m.periodo) }}
            </text>
          </svg>

          <div v-if="hover" class="tooltip" :style="{ left: hover.x + 'px', top: hover.y + 'px' }">
            <div class="tt-mes">{{ etiquetaMesLargo(meses[hover.i].periodo) }}</div>
            <div class="tt-fila"><i class="sw sw-ing"></i>Ingresos<b>{{ pesos(meses[hover.i].ingresos) }}</b></div>
            <div class="tt-fila"><i class="sw sw-egr"></i>Egresos<b>{{ pesos(meses[hover.i].egresos) }}</b></div>
            <div class="tt-fila tt-saldo">Saldo del mes<b>{{ pesos(meses[hover.i].ingresos - meses[hover.i].egresos) }}</b></div>
          </div>
        </div>
      </div>

      <!-- ── Acumulado ──────────────────────────────────────────────────── -->
      <div v-if="meses.length > 1" class="card">
        <div class="card-title">Acumulado</div>
        <p class="card-sub">La distancia entre las dos líneas es la plata que la obra puso o devolvió hasta ese mes.</p>

        <div class="leyenda">
          <span><i class="sw sw-ing"></i>Ingresos acumulados</span>
          <span><i class="sw sw-egr"></i>Egresos acumulados</span>
        </div>

        <div class="chart-wrap" @mouseleave="hoverAc = null">
          <svg :viewBox="`0 0 ${W} ${H}`" class="chart" role="img" aria-label="Ingresos y egresos acumulados">
            <g>
              <line v-for="t in ticksAc" :key="`ga${t.v}`" :x1="P.l" :x2="W - P.r" :y1="t.y" :y2="t.y" class="grid" />
              <text v-for="t in ticksAc" :key="`ta${t.v}`" :x="P.l - 10" :y="t.y + 4" class="tick">{{ compacto(t.v) }}</text>
            </g>
            <line :x1="P.l" :x2="W - P.r" :y1="baseY" :y2="baseY" class="axis" />

            <polyline :points="linea('ingresos_acum')" class="linea linea-ing" />
            <polyline :points="linea('egresos_acum')" class="linea linea-egr" />

            <!-- punta de cada serie, con anillo del color de la tarjeta -->
            <circle :cx="puntoX(meses.length - 1)" :cy="yAc(ultimo.ingresos_acum)" r="5" class="punta punta-ing" />
            <circle :cx="puntoX(meses.length - 1)" :cy="yAc(ultimo.egresos_acum)" r="5" class="punta punta-egr" />

            <line v-if="hoverAc" :x1="puntoX(hoverAc.i)" :x2="puntoX(hoverAc.i)" :y1="P.t" :y2="baseY" class="crosshair" />

            <rect v-for="(m, i) in meses" :key="`ha${m.periodo}`" :x="bandX(i)" :y="P.t" :width="bandW" :height="baseY - P.t"
              class="hit" @mousemove="(e) => onHoverAc(e, i)" />

            <text v-for="(m, i) in meses" :key="`xa${m.periodo}`" :x="bandX(i) + bandW / 2" :y="H - 16" class="tick tick-x">
              {{ etiquetaMes(m.periodo) }}
            </text>
          </svg>

          <div v-if="hoverAc" class="tooltip" :style="{ left: hoverAc.x + 'px', top: hoverAc.y + 'px' }">
            <div class="tt-mes">{{ etiquetaMesLargo(meses[hoverAc.i].periodo) }}</div>
            <div class="tt-fila"><i class="sw sw-ing"></i>Ingresos<b>{{ pesos(meses[hoverAc.i].ingresos_acum) }}</b></div>
            <div class="tt-fila"><i class="sw sw-egr"></i>Egresos<b>{{ pesos(meses[hoverAc.i].egresos_acum) }}</b></div>
            <div class="tt-fila tt-saldo">Saldo<b>{{ pesos(meses[hoverAc.i].saldo_acum) }}</b></div>
          </div>
        </div>
      </div>

      <!-- ── En qué se fue la plata ─────────────────────────────────────── -->
      <div class="card">
        <div class="card-title">En qué se fue la plata</div>
        <div v-if="d.egresos.total === 0" class="vacio">Sin egresos registrados en el período.</div>
        <div v-else class="desglose">
          <div v-for="r in rubros" :key="r.label" class="rubro">
            <span class="rubro-label">{{ r.icono }} {{ r.label }}</span>
            <span class="rubro-barra"><span class="rubro-fill" :style="{ width: (r.monto / maxRubro) * 100 + '%' }"></span></span>
            <b class="rubro-monto">{{ pesos(r.monto) }}</b>
            <span class="rubro-pct">{{ Math.round((r.monto / d.egresos.total) * 100) }}%</span>
          </div>
        </div>
      </div>

      <!-- ── Tabla: todos los valores, sin depender del color ───────────── -->
      <div v-if="meses.length > 0" class="card">
        <div class="card-title">Detalle mes a mes</div>
        <div class="tabla-wrap">
          <table>
            <thead>
              <tr>
                <th>Mes</th>
                <th class="num">Ingresos</th><th class="num">Egresos</th><th class="num">Saldo del mes</th>
                <th class="num">Ingresos acum.</th><th class="num">Egresos acum.</th><th class="num">Saldo acum.</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="m in meses" :key="`tb${m.periodo}`">
                <td>{{ etiquetaMesLargo(m.periodo) }}</td>
                <td class="num">{{ pesos(m.ingresos) }}</td>
                <td class="num">{{ pesos(m.egresos) }}</td>
                <td class="num" :class="m.ingresos - m.egresos >= 0 ? 'pos' : 'neg'">{{ pesos(m.ingresos - m.egresos) }}</td>
                <td class="num">{{ pesos(m.ingresos_acum) }}</td>
                <td class="num">{{ pesos(m.egresos_acum) }}</td>
                <td class="num" :class="m.saldo_acum >= 0 ? 'pos' : 'neg'">{{ pesos(m.saldo_acum) }}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td class="num">{{ pesos(d.ingresos.total) }}</td>
                <td class="num">{{ pesos(d.egresos.total) }}</td>
                <td class="num" :class="ganancia ? 'pos' : 'neg'">{{ pesos(d.resultado.monto) }}</td>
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

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MESES_LARGO = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export default {
  name: "ComparativaObraView",
  props: ["obraId"],
  data() {
    return {
      d: null,
      filtroDesde: "",
      filtroHasta: "",
      hover: null,
      hoverAc: null,
      // Sistema de coordenadas del SVG. El alto incluye la banda del eje X,
      // para que las etiquetas nunca queden cortadas ni generen scroll interno.
      W: 860, H: 300,
      P: { l: 78, r: 16, t: 18, b: 44 },
    };
  },
  computed: {
    meses() { return this.d?.meses || []; },
    ultimo() { return this.meses[this.meses.length - 1] || {}; },
    ganancia() { return (this.d?.resultado.monto ?? 0) >= 0; },
    baseY() { return this.H - this.P.b; },
    anchoTrama() { return this.W - this.P.l - this.P.r; },
    bandW() { return this.meses.length ? this.anchoTrama / this.meses.length : 0; },
    // Barra fina: nunca llena la banda, y tope de 24px.
    anchoBarra() { return Math.max(6, Math.min(24, this.bandW / 2 - 6)); },

    maxMes() {
      const v = this.meses.flatMap((m) => [m.ingresos, m.egresos]);
      return Math.max(1, ...v);
    },
    maxAcum() {
      const v = this.meses.flatMap((m) => [m.ingresos_acum, m.egresos_acum]);
      return Math.max(1, ...v);
    },
    ticks() { return this.calcularTicks(this.maxMes); },
    ticksAc() { return this.calcularTicks(this.maxAcum, true); },

    // Se etiqueta un solo punto: el mes de mayor movimiento.
    mesPico() {
      if (!this.meses.length) return null;
      let mejor = null;
      this.meses.forEach((m, i) => {
        const valor = Math.max(m.ingresos, m.egresos);
        if (!mejor || valor > mejor.valor) mejor = { i, valor };
      });
      return mejor && mejor.valor > 0 ? mejor : null;
    },

    rubros() {
      const e = this.d.egresos;
      return [
        { label: "Mano de obra", icono: "👷", monto: e.mano_obra },
        { label: "Materiales", icono: "🧱", monto: e.materiales },
        { label: "Gastos generales de obra", icono: "📋", monto: e.gastos_generales },
        { label: "Equipos", icono: "🚜", monto: e.equipos },
        { label: "Administrativos de la obra", icono: "🗂", monto: e.administrativos || 0 },
        { label: "Casa central (prorrateo)", icono: "🏢", monto: e.admin_prorrateado },
        { label: "Depreciación de bienes de uso", icono: "🚚", monto: e.depreciacion_bienes || 0 },
      ].filter((r) => r.monto > 0).sort((a, b) => b.monto - a.monto);
    },
    maxRubro() { return Math.max(1, ...this.rubros.map((r) => r.monto)); },
  },
  methods: {
    pct(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }); },
    pesos(v) {
      return "$" + Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    },
    // Números cortos para los ejes: 12,5 M / 340 mil.
    compacto(v) {
      const n = Number(v || 0);
      const abs = Math.abs(n);
      if (abs >= 1e6) return `${(n / 1e6).toLocaleString("es-AR", { maximumFractionDigits: 1 })} M`;
      if (abs >= 1e3) return `${(n / 1e3).toLocaleString("es-AR", { maximumFractionDigits: 0 })} mil`;
      return n.toLocaleString("es-AR", { maximumFractionDigits: 0 });
    },
    etiquetaMes(p) {
      const [a, m] = p.split("-");
      return `${MESES[Number(m) - 1]} ${a.slice(2)}`;
    },
    etiquetaMesLargo(p) {
      const [a, m] = p.split("-");
      return `${MESES_LARGO[Number(m) - 1]} ${a}`;
    },

    // Ticks redondeados a números limpios.
    calcularTicks(max, acum = false) {
      const paso = Math.pow(10, Math.floor(Math.log10(max)));
      let unidad = paso;
      if (max / paso > 5) unidad = paso * 2;
      else if (max / paso < 2) unidad = paso / 2;
      const tope = Math.ceil(max / unidad) * unidad;
      const salida = [];
      for (let v = 0; v <= tope + 1e-6; v += unidad) {
        salida.push({ v, y: acum ? this.yAcCon(v, tope) : this.yDeCon(v, tope) });
      }
      this[acum ? "_topeAc" : "_tope"] = tope;
      return salida;
    },
    yDeCon(v, tope) { return this.baseY - (v / tope) * (this.baseY - this.P.t); },
    yAcCon(v, tope) { return this.baseY - (v / tope) * (this.baseY - this.P.t); },
    yDe(v) { return this.yDeCon(Number(v || 0), this._tope || this.maxMes); },
    yAc(v) { return this.yAcCon(Number(v || 0), this._topeAc || this.maxAcum); },

    bandX(i) { return this.P.l + i * this.bandW; },
    puntoX(i) { return this.bandX(i) + this.bandW / 2; },
    linea(campo) { return this.meses.map((m, i) => `${this.puntoX(i)},${this.yAc(m[campo])}`).join(" "); },

    // Columna con la punta redondeada y el pie cuadrado sobre la base.
    barPath(x, y, w, h) {
      const alto = Math.max(0, h);
      const r = Math.min(4, alto, w / 2);
      if (alto <= 0) return "";
      return `M${x},${y + alto} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + alto} Z`;
    },

    // El tooltip sigue al cursor: anclado arriba del gráfico quedaba tapado por
    // el encabezado, que es sticky. Se recorta para que no se salga de la tarjeta.
    posicionTooltip(e) {
      const caja = e.currentTarget.closest(".chart-wrap").getBoundingClientRect();
      const x = e.clientX - caja.left;
      const y = e.clientY - caja.top;
      const medio = 105; // media pantalla del tooltip
      return {
        x: Math.min(Math.max(x, medio), caja.width - medio),
        y: Math.min(y + 16, caja.height - 120),
      };
    },
    onHover(e, i) { this.hover = { i, ...this.posicionTooltip(e) }; },
    onHoverAc(e, i) { this.hoverAc = { i, ...this.posicionTooltip(e) }; },

    limpiar() { this.filtroDesde = ""; this.filtroHasta = ""; this.cargar(); },
    async cargar() {
      try {
        const params = {};
        if (this.filtroDesde) params.fecha_desde = this.filtroDesde;
        if (this.filtroHasta) params.fecha_hasta = this.filtroHasta;
        const r = await api.get(`/obras/${this.obraId}/comparativa`, { params });
        this.d = r.data;
      } catch { this.d = null; }
    },
  },
  mounted() { this.cargar(); },
  watch: { obraId() { this.cargar(); } },
};
</script>

<style scoped>
/* Paleta de datos validada (checks de daltonismo y contraste corridos sobre
   el fondo real de las tarjetas, var(--color-surface)). Los colores van por rol, no sueltos. */
.viz-root {
  --serie-ing:   #2a78d6;  /* ingresos  */
  --serie-egr:   #eb6834;  /* egresos   */
  --viz-surface: var(--color-surface);
  --viz-grid:    #e2e5f5;
  --viz-axis:    rgba(var(--accent-rgb), 0.28);
  --ink:         var(--color-text);
  --ink-muted:   var(--color-text-muted);
  --bien:        #0ca30c;
  --mal:         #d03b3b;
}

.solapas-obra { display: flex; gap: 6px; margin-bottom: 14px; flex-wrap: wrap; }
.solapa { padding: 8px 16px; border-radius: 8px 8px 0 0; background: #eef2f7; color: #334155; text-decoration: none; font-weight: 600; font-size: .9rem; }
.solapa.activa { background: #fff; color: var(--color-primary, #b45309); box-shadow: 0 -2px 6px rgba(0,0,0,.06); }

.filtros-card { margin-bottom: 14px; }
.filtros { display: flex; gap: 14px; align-items: end; flex-wrap: wrap; font-size: .85rem; }
.filtros input { display: block; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; }
.obra-nombre { margin-left: auto; font-weight: 700; color: var(--color-accent, var(--color-accent)); font-size: 1rem; }
.cargando { color: var(--ink-muted); padding: 14px; }

/* ── Titulares ─────────────────────────────────────────────────────────── */
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; margin-bottom: 14px; }
.kpi { background: var(--viz-surface); border: 1px solid #e2e5f5; border-radius: 12px; padding: 14px 16px; }
.kpi-label { font-size: .78rem; color: var(--ink-muted); text-transform: uppercase; letter-spacing: .04em; }
/* Números grandes con cifras proporcionales: tabular los haría ver flojos. */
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

/* ── Medidores de avance ───────────────────────────────────────────────── */
.medidores { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 18px; margin-top: 6px; }
.medidor-top { display: flex; justify-content: space-between; align-items: center; font-size: .86rem; color: var(--ink); margin-bottom: 6px; }
.medidor-top span { display: inline-flex; align-items: center; gap: 7px; }
.medidor-top b.excedido { color: var(--mal); }
.track { height: 12px; border-radius: 6px; overflow: hidden; }
.track-ing { background: rgba(42, 120, 214, 0.15); }
.track-egr { background: rgba(235, 104, 52, 0.15); }
.fill { height: 100%; border-radius: 6px; transition: width .35s ease; }
.fill-ing { background: var(--serie-ing); }
.fill-egr { background: var(--serie-egr); }
.fill-excedido { background: var(--mal); }
.nota-avance { font-size: .82rem; color: #92400e; background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 8px 12px; margin: 14px 0 0; }

/* ── Gráficos ──────────────────────────────────────────────────────────── */
.card-sub { font-size: .82rem; color: var(--ink-muted); margin: -6px 0 12px; }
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
.linea { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.linea-ing { stroke: var(--serie-ing); }
.linea-egr { stroke: var(--serie-egr); }
/* Anillo del color del fondo para que las puntas se lean aunque se crucen. */
.punta { stroke: var(--viz-surface); stroke-width: 2; }
.punta-ing { fill: var(--serie-ing); }
.punta-egr { fill: var(--serie-egr); }
.crosshair { stroke: var(--viz-axis); stroke-width: 1; }
.hit { fill: transparent; cursor: crosshair; }

.tooltip {
  position: absolute; transform: translateX(-50%); pointer-events: none;
  background: #fff; border: 1px solid #e2e5f5; border-radius: 10px;
  box-shadow: 0 6px 20px rgba(var(--accent-rgb),.16); padding: 9px 12px; font-size: .8rem;
  min-width: 190px; z-index: 20;
}
.tt-mes { font-weight: 800; color: var(--ink); margin-bottom: 5px; text-transform: capitalize; }
.tt-fila { display: flex; align-items: center; gap: 7px; color: var(--ink-muted); margin-top: 3px; }
.tt-fila b { margin-left: auto; color: var(--ink); font-variant-numeric: tabular-nums; }
.tt-saldo { border-top: 1px solid #eef0fa; margin-top: 6px; padding-top: 5px; font-weight: 700; }

/* ── Desglose ──────────────────────────────────────────────────────────── */
.desglose { display: flex; flex-direction: column; gap: 10px; margin-top: 4px; }
.rubro { display: grid; grid-template-columns: 165px 1fr auto 42px; gap: 12px; align-items: center; font-size: .87rem; }
.rubro-label { color: var(--ink); }
.rubro-barra { background: rgba(235, 104, 52, 0.14); border-radius: 5px; height: 10px; overflow: hidden; }
.rubro-fill { display: block; height: 100%; background: var(--serie-egr); border-radius: 5px; }
.rubro-monto { color: var(--ink); font-variant-numeric: tabular-nums; }
.rubro-pct { color: var(--ink-muted); text-align: right; font-variant-numeric: tabular-nums; }

/* ── Tabla ─────────────────────────────────────────────────────────────── */
.tabla-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: .85rem; }
th, td { border-bottom: 1px solid #e8eaf7; padding: 8px 10px; text-align: left; white-space: nowrap; }
th { background: var(--viz-surface); color: var(--ink-muted); font-size: .76rem; text-transform: uppercase; letter-spacing: .03em; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
tfoot td { font-weight: 800; border-top: 2px solid var(--viz-axis); background: var(--viz-surface); }
.pos { color: var(--bien); }
.neg { color: var(--mal); }
.vacio { color: var(--ink-muted); padding: 18px; text-align: center; }

@media (max-width: 760px) {
  /* En pantalla chica el gráfico no se achica hasta volverse ilegible:
     scrollea dentro de su propia caja. La página no scrollea de costado. */
  .chart-wrap { overflow-x: auto; }
  .chart { min-width: 620px; }
  .rubro { grid-template-columns: 1fr auto auto; gap: 8px; }
  .rubro-barra { display: none; }
}
</style>
