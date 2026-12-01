<template>
  <!-- La torta de los informes, en anillo. Al pasar por una porción (o por su
       renglón de la leyenda) esa sale hacia afuera, las demás se apagan y el
       centro dice qué es, cuánto y qué parte del total. Si la porción trae su
       `detalle`, al pasar por la TORTA la leyenda se desvanece y en su lugar se
       ve de qué se compone (pedido de un socio, 07/10/2026); al pasar por la
       leyenda no, porque se iría el renglón que uno está mirando. La leyenda
       lleva siempre el nombre, el % y el importe: el color nunca va solo, y los
       importes se leen sin pasar el mouse (es también la versión en tabla). -->
  <div :class="['dona', { cargando }]">
    <div class="dona-graf" :style="{ width: tamano + 'px', height: tamano + 'px' }" @mouseleave="cerrarEnUnRato">
      <svg :viewBox="`0 0 ${tamano} ${tamano}`" role="img" :aria-label="resumen">
        <g :transform="`translate(${tamano / 2} ${tamano / 2})`">
          <circle :r="(R + r) / 2" class="pista" :stroke-width="R - r" />
          <path v-for="s in segmentos" :key="s.clave" :d="s.d" :fill="s.color"
                :class="['seg', { activa: activa === s.clave, apagada: activa && activa !== s.clave, clic: clickable }]"
                tabindex="0" :aria-label="`${s.nombre}: ${moneda(s.total)}, ${pct(s.pct)}`"
                @mouseenter="activar(s.clave, 'torta')" @focus="activar(s.clave, 'torta')" @blur="activa = null"
                @click="elegir(s)" @keydown.enter.prevent="elegir(s)" />
        </g>
      </svg>
      <div class="centro" aria-hidden="true">
        <span class="c-etq">{{ actual ? actual.nombre : etiquetaTotal }}</span>
        <strong class="c-valor">{{ pesosCorto(actual ? actual.total : suma) }}</strong>
        <span v-if="actual" class="c-sub">{{ pct(actual.pct) }} del total</span>
        <span v-else class="c-sub c-pista">pasá el mouse por una porción</span>
      </div>
    </div>

    <!-- La leyenda y el detalle ocupan el mismo lugar: uno se desvanece y el otro aparece. -->
    <div class="panel">
      <ul :class="['leyenda', { oculta: verDetalle }]" :aria-hidden="verDetalle ? 'true' : null">
        <li v-for="s in segmentos" :key="s.clave"
            :class="{ activa: activa === s.clave, apagada: activa && activa !== s.clave, clic: clickable }"
            @mouseenter="activar(s.clave, 'leyenda')" @mouseleave="activa = null" @click="elegir(s)">
          <span class="sw" :style="{ background: s.color }"></span>
          <span class="nombre">{{ s.nombre }}<small v-if="s.nota">{{ s.nota }}</small></span>
          <b class="pct">{{ pct(s.pct) }}</b>
          <span class="monto">{{ moneda(s.total) }}</span>
          <span class="barrita" aria-hidden="true"><span :style="{ width: s.pct + '%', background: s.color }"></span></span>
        </li>
      </ul>

      <transition name="detalle">
        <div v-if="verDetalle" :key="actual.clave" class="detalle" role="status"
             @mouseenter="seguirAbierto" @mouseleave="cerrar">
          <div class="d-cab">
            <span class="sw" :style="{ background: actual.color }"></span>
            <span class="d-nombre">{{ actual.nombre }}</span>
            <strong class="d-total">{{ moneda(actual.total) }}</strong>
          </div>
          <div class="d-sub">
            {{ pct(actual.pct) }} del total · se compone de {{ actual.detalle.length }}
            {{ actual.detalle.length === 1 ? 'parte' : 'partes' }}<template v-if="actual.detalle.length > 5"> · desplazá para ver todas</template>
          </div>
          <ul class="d-lista">
            <li v-for="(x, i) in detalleVisible" :key="i">
              <span class="d-k" :style="{ background: x.color || actual.color }"></span>
              <span class="d-item">{{ x.nombre }}<small v-if="x.nota">{{ x.nota }}</small></span>
              <span class="d-imp">{{ moneda(x.total) }}</span>
              <span class="d-pct">{{ pct(actual.total ? (x.total / actual.total) * 100 : 0) }}</span>
              <span class="barrita" aria-hidden="true"><span :style="{ width: (actual.total ? (x.total / actual.total) * 100 : 0) + '%', background: x.color || actual.color }"></span></span>
            </li>
          </ul>
          <div v-if="detalleResto.cuantos" class="d-resto">
            y {{ detalleResto.cuantos }} más · {{ moneda(detalleResto.total) }}
          </div>
          <div v-if="clickable" class="d-pie">Tocá la porción para ir al detalle completo.</div>
        </div>
      </transition>
    </div>
  </div>
</template>

<script>
// Torta en anillo con lectura al pasar el mouse. La usan el Flujo de caja y
// el Informe anual. Las porciones van en el orden en que llegan (el de las
// categorías), no de mayor a menor: así cada una tiene siempre los mismos
// vecinos y su color, que es lo que la hace legible para un daltónico.
import { pesosCorto } from "../utils/coloresGraficos.js";

const VUELTA = 2 * Math.PI;

export default {
  name: "DonaInteractiva",
  props: {
    // [{ clave, nombre, total, color, nota? }]
    items: { type: Array, default: () => [] },
    etiquetaTotal: { type: String, default: "Total" },
    tamano: { type: Number, default: 240 },
    // Al cambiar de período la torta queda a media luz, sin saltar.
    cargando: { type: Boolean, default: false },
    // Si al hacer clic en una porción pasa algo (la pantalla escucha @elegir).
    clickable: { type: Boolean, default: false },
  },
  emits: ["elegir"],
  data() { return { activa: null, origen: null, progreso: 1, animando: null }; },
  computed: {
    R() { return this.tamano / 2 - 10; },
    r() { return this.tamano / 2 - 46; },
    vivos() {
      return this.items
        .map((x) => ({ ...x, total: Math.abs(Number(x.total) || 0) }))
        .filter((x) => x.total > 0.005);
    },
    suma() { return this.vivos.reduce((s, x) => s + x.total, 0); },
    segmentos() {
      if (!this.suma) return [];
      let acum = 0;
      return this.vivos.map((x) => {
        const frac = x.total / this.suma;
        const a0 = acum * VUELTA * this.progreso;
        acum += frac;
        const a1 = acum * VUELTA * this.progreso;
        const sale = this.activa === x.clave ? 7 : 0;
        return { ...x, pct: frac * 100, d: this.sector(a0, a1, this.R + sale, this.r) };
      });
    },
    actual() { return this.segmentos.find((s) => s.clave === this.activa) || null; },
    // El detalle se ve al pasar por la torta, si la porción lo trae.
    verDetalle() { return !!(this.actual && this.origen === "torta" && (this.actual.detalle || []).length); },
    // Hasta doce renglones (el recuadro se desplaza por dentro); el resto se resume.
    detalleVisible() { return (this.actual?.detalle || []).slice(0, 12); },
    detalleResto() {
      const resto = (this.actual?.detalle || []).slice(12);
      return { cuantos: resto.length, total: resto.reduce((s, x) => s + Number(x.total || 0), 0) };
    },
    resumen() {
      return `${this.etiquetaTotal}: ${this.moneda(this.suma)}. ` +
        this.segmentos.map((s) => `${s.nombre} ${this.pct(s.pct)}`).join(", ");
    },
    // Para volver a dibujar con la animación cuando cambian los datos.
    firma() { return this.vivos.map((x) => `${x.clave}:${x.total}`).join("|"); },
  },
  watch: { firma() { this.animar(); } },
  mounted() { this.animar(); },
  beforeUnmount() { if (this.animando) cancelAnimationFrame(this.animando); clearTimeout(this.cierre); },
  methods: {
    pesosCorto,
    moneda(v) { return "$" + Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    // Una parte chiquita no es "0%": dice que es menos de una décima.
    pct(v) {
      const n = Number(v || 0);
      if (n > 0 && n < 0.1) return "<0,1%";
      return `${n.toLocaleString("es-AR", { maximumFractionDigits: 1 })}%`;
    },
    elegir(s) { if (this.clickable) this.$emit("elegir", s.clave); },
    activar(clave, origen) { clearTimeout(this.cierre); this.activa = clave; this.origen = origen; },
    // Al salir de la torta el recuadro espera un momento: si el mouse llega
    // hasta él, queda abierto para leerlo (y desplazarlo, si es largo).
    cerrarEnUnRato() { clearTimeout(this.cierre); this.cierre = setTimeout(() => { this.activa = null; }, 250); },
    seguirAbierto() { clearTimeout(this.cierre); },
    cerrar() { clearTimeout(this.cierre); this.activa = null; },
    // Un trozo de anillo entre dos ángulos (desde las 12, en el sentido del reloj).
    sector(a0, a1, R, r) {
      const p = (a, rad) => `${(rad * Math.cos(a - Math.PI / 2)).toFixed(2)} ${(rad * Math.sin(a - Math.PI / 2)).toFixed(2)}`;
      if (a1 - a0 <= 0.0005) return "";
      if (a1 - a0 >= VUELTA - 0.0005) {
        // La vuelta entera: dos medias lunas por borde, y el agujero por "evenodd".
        return `M ${p(0, R)} A ${R} ${R} 0 1 1 ${p(Math.PI, R)} A ${R} ${R} 0 1 1 ${p(0, R)} Z ` +
               `M ${p(0, r)} A ${r} ${r} 0 1 0 ${p(Math.PI, r)} A ${r} ${r} 0 1 0 ${p(0, r)} Z`;
      }
      const g = a1 - a0 > Math.PI ? 1 : 0;
      return `M ${p(a0, R)} A ${R} ${R} 0 ${g} 1 ${p(a1, R)} L ${p(a1, r)} A ${r} ${r} 0 ${g} 0 ${p(a0, r)} Z`;
    },
    // Se dibuja abriéndose en medio segundo; con "reducir movimiento" no se anima.
    animar() {
      if (this.animando) cancelAnimationFrame(this.animando);
      const quieto = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (quieto || typeof requestAnimationFrame === "undefined") { this.progreso = 1; return; }
      const inicio = performance.now();
      const paso = (t) => {
        const x = Math.min(1, (t - inicio) / 650);
        this.progreso = 1 - Math.pow(1 - x, 3);
        this.animando = x < 1 ? requestAnimationFrame(paso) : null;
      };
      this.progreso = 0;
      this.animando = requestAnimationFrame(paso);
    },
  },
};
</script>

<style scoped>
/* La torta queda arriba: centrada, se corría cada vez que cambiaba el alto de
   lo de al lado, el mouse quedaba afuera y el detalle se cerraba (setiembre de
   2026, con los doce rubros de administrativos y financieros). */
.dona { display: flex; align-items: flex-start; gap: 22px; flex-wrap: wrap; transition: opacity .2s; }
.dona.cargando { opacity: .45; }
.dona-graf { position: relative; flex: none; margin: 0 auto; }
.dona-graf svg { width: 100%; height: 100%; overflow: visible; display: block; }
.pista { fill: none; stroke: #e9ecf5; }
/* El hueco entre porciones es del color de la tarjeta: separa sin dibujar bordes. */
.seg { stroke: var(--color-surface, #F5F7FF); stroke-width: 2; stroke-linejoin: round; outline: none;
  transition: opacity .18s, d .18s; }
.seg.apagada { opacity: .32; }
.seg.clic { cursor: pointer; }
.seg:focus-visible { stroke: #1a1a3e; }
.centro { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center; pointer-events: none; padding: 0 56px; }
.c-etq { font-size: .74rem; color: var(--color-text-muted, #64748b); line-height: 1.25; max-height: 2.6em; overflow: hidden; }
.c-valor { font-size: 1.45rem; font-weight: 800; color: var(--color-text, #1a1a3e); line-height: 1.15; margin: 2px 0; }
.c-sub { font-size: .72rem; color: var(--color-text-muted, #64748b); }

/* El panel mide lo que mide la leyenda. El detalle flota encima, como un
   recuadro: si es más largo, se desplaza por dentro en vez de agrandar la
   tarjeta (antes la agrandaba y movía todo). */
.panel { flex: 1 1 260px; min-width: 0; position: relative; min-height: 190px; }
.leyenda { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px;
  transition: opacity .18s, filter .18s; }
.leyenda.oculta { opacity: 0; filter: blur(2px); pointer-events: none; }
/* Nunca más alto que el panel: si sobresalía por abajo de la tarjeta aparecía
   la barra de la página, el ancho se achicaba 15px y todo se reacomodaba. */
.detalle { position: absolute; top: 0; left: 0; right: 0; z-index: 20; max-height: 100%; overflow-y: auto;
  overscroll-behavior: contain; background: #ffffff; border: 1px solid #e3e7f3; border-radius: 12px; padding: 12px 14px;
  box-shadow: 0 8px 24px rgba(26, 26, 62, .08); }
.detalle-enter-active, .detalle-leave-active { transition: opacity .18s, transform .18s; }
.detalle-enter-from, .detalle-leave-to { opacity: 0; transform: translateY(4px); }
.d-cab { display: grid; grid-template-columns: 12px minmax(0, 1fr) auto; gap: 8px; align-items: baseline; }
.d-nombre { font-weight: 700; color: var(--color-text, #1a1a3e); font-size: .9rem; }
.d-total { font-size: 1rem; color: var(--color-text, #1a1a3e); white-space: nowrap; }
.d-sub { font-size: .72rem; color: var(--color-text-muted, #64748b); margin: 1px 0 6px 20px; }
.d-lista { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1px; }
.d-lista li { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto 46px; grid-template-rows: auto 3px;
  column-gap: 8px; align-items: baseline; padding: 2px 0; font-size: .78rem; }
.d-k { width: 10px; height: 3px; border-radius: 2px; align-self: center; }
.d-item { color: #334155; min-width: 0; line-height: 1.3; }
.d-item small { display: block; font-size: .7rem; color: var(--color-text-muted, #64748b); }
.d-imp { font-variant-numeric: tabular-nums; color: var(--color-text, #1a1a3e); white-space: nowrap; }
.d-pct { font-variant-numeric: tabular-nums; color: var(--color-text-muted, #64748b); text-align: right; font-size: .74rem; }
.d-lista .barrita { grid-column: 2 / 5; margin-top: 2px; height: 2px; }
/* Un difuminado abajo dice que hay más para desplazar. */
.detalle::after { content: ""; position: sticky; bottom: -12px; display: block; height: 20px; margin: 0 -14px -12px;
  background: linear-gradient(rgba(255, 255, 255, 0), #fff); pointer-events: none; }
.d-resto { font-size: .76rem; color: var(--color-text-muted, #64748b); margin-top: 6px; }
.d-pie { font-size: .72rem; color: var(--color-accent, #2d2d7e); margin-top: 8px; }
.leyenda li { display: grid; grid-template-columns: 12px minmax(0, 1fr) auto auto; grid-template-rows: auto 4px;
  column-gap: 8px; align-items: baseline; padding: 6px 8px; border-radius: 8px; font-size: .84rem; transition: background .15s, opacity .15s; }
.leyenda li.clic { cursor: pointer; }
.leyenda li.activa { background: #eef1fa; }
.leyenda li.apagada { opacity: .55; }
.sw { width: 10px; height: 10px; border-radius: 3px; align-self: center; }
.nombre { color: var(--color-text, #1a1a3e); min-width: 0; }
.nombre small { display: block; font-size: .72rem; color: var(--color-text-muted, #64748b); }
.pct { font-variant-numeric: tabular-nums; color: var(--color-text, #1a1a3e); }
.monto { font-variant-numeric: tabular-nums; color: var(--color-text-muted, #64748b); font-size: .8rem; white-space: nowrap; }
/* Una barrita debajo de cada renglón: el mismo % que la porción, leído en largo. */
.barrita { grid-column: 2 / 5; height: 3px; margin-top: 4px; background: #e9ecf5; border-radius: 2px; overflow: hidden; }
.barrita span { display: block; height: 100%; border-radius: 2px; }
@media print {
  .seg.apagada, .leyenda li.apagada { opacity: 1; }
  /* En el papel no hay mouse. */
  .c-pista { display: none; }
}
</style>
