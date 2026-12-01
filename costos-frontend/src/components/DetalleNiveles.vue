<template>
  <!-- Tres niveles, como en un estado contable: el grupo (un concepto, una
       obra, un rubro), lo que lo forma (cada certificado, cada rubro, cada
       pago) y, al hacer clic, de qué se compone cada uno. Los importes van
       escalonados: cada nivel en su columna, así no se confunde un total con
       una de sus partes. Lo usan los ingresos y el detalle de cada recuadro de
       gastos del Flujo de caja. La clase de lo que se abre no se llama
       "desplegable" (la de los menús de arriba, Dashboard.css) ni "fila" (la de
       los formularios): las dos desarmaron esta tabla alguna vez. -->
  <div class="tabla-ing">
    <div v-for="g in grupos" :key="g.clave" :id="idPrefijo ? idPrefijo + g.clave : null"
         :class="['concepto', { resaltada: resaltada && resaltada === idPrefijo + g.clave }]">
      <div :class="['ing-fila', 'n1', g.clase]">
        <span class="txt">
          <i v-if="g.color" class="sw" :style="{ background: g.color }"></i>
          <span class="texto">{{ g.texto }}</span>
          <small v-if="g.nota">{{ g.nota }}</small>
        </span>
        <span class="imp c1">${{ fmt(g.total) }}</span>
      </div>
      <template v-for="(it, i) in g.items" :key="g.clave + i">
        <div :class="['ing-fila', 'n2', { abrible: abrible(it), abierto: abierto(g.clave + '-' + i) }]"
             @click="abrible(it) && alternar(g.clave + '-' + i)">
          <span class="txt">
            <i v-if="abrible(it)" class="fas fa-chevron-right chev"></i>
            <span class="cuerpo">
              <span class="texto">{{ it.texto }}</span>
              <small v-if="it.nota" class="nota2">{{ it.nota }}</small>
              <span v-if="abrible(it)" class="ver">
                {{ abierto(g.clave + '-' + i) ? 'ocultar' : `${textoVer} (${it.partes.length})` }}
              </span>
            </span>
          </span>
          <span class="imp c2">${{ fmt(it.importe) }}</span>
        </div>
        <template v-if="abrible(it) && abierto(g.clave + '-' + i)">
          <div v-for="(p, j) in it.partes" :key="g.clave + i + '-' + j" class="ing-fila n3">
            <span class="txt">{{ p.texto }}</span>
            <span class="imp c3">${{ fmt(p.importe) }}</span>
          </div>
        </template>
      </template>
    </div>
  </div>
</template>

<script>
export default {
  name: "DetalleNiveles",
  props: {
    // [{ clave, texto, nota?, clase?, color?, total, items: [{ texto, nota?, importe, partes: [{ texto, importe }] }] }]
    grupos: { type: Array, default: () => [] },
    // Para poder ir hasta un grupo desde otro lado (las tortas): id = prefijo + clave.
    idPrefijo: { type: String, default: "" },
    resaltada: { type: String, default: null },
    // Desde cuántas partes un renglón se abre: un certificado con una sola
    // parte no tiene nada que abrir, pero un rubro con un solo pago sí (el pago).
    minPartes: { type: Number, default: 2 },
    textoVer: { type: String, default: "ver detalle" },
  },
  data() { return { abiertos: {} }; },
  watch: { grupos() { this.abiertos = {}; } },
  methods: {
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    abrible(it) { return (it.partes || []).length >= this.minPartes; },
    abierto(k) { return !!this.abiertos[k]; },
    alternar(k) { this.abiertos = { ...this.abiertos, [k]: !this.abiertos[k] }; },
  },
};
</script>

<style scoped>
/* Cada renglón es una grilla: el texto y tres columnas de importes. El grupo
   va en la de la derecha, lo que lo forma en la del medio y sus partes en la
   de la izquierda: al abrir todo, cada importe se lee en su nivel. */
.tabla-ing { --col: 135px; }
.ing-fila { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) var(--col) var(--col) calc(var(--col) + 10px);
  column-gap: 10px; align-items: baseline; font-variant-numeric: tabular-nums; }
/* La línea guía: debajo de cada renglón, desde donde empieza su texto hasta
   el borde de SU importe. Con los importes escalonados a la derecha, entre el
   texto y su importe queda un hueco, y sin la línea no se veía cuál importe era
   de cuál concepto (pedido de un socio, 23/10/2026). Cada nivel termina en su
   columna: --hasta es lo que queda a la derecha de ella (columnas y separaciones). */
.ing-fila::after { content: ""; position: absolute; bottom: 0; left: var(--desde, 0); right: var(--hasta, 0);
  border-bottom: 1px dotted #9eaabb; pointer-events: none; }
.ing-fila .txt { grid-column: 1; min-width: 0; }
.imp { text-align: right; white-space: nowrap; }
.c1 { grid-column: 4; } .c2 { grid-column: 3; } .c3 { grid-column: 2; }
.sw { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 7px; }
/* Nivel 1: el grupo. */
.n1 { padding: 10px 0 5px; margin-top: 6px; border-top: 1px solid #dfe5ee; font-size: .95rem; }
.concepto:first-child .n1 { margin-top: 0; }
.n1 .texto { font-weight: 700; color: #1e293b; }
.n1 .c1 { font-weight: 800; color: #0f172a; }
.n1 small { font-size: .74rem; font-weight: 400; color: var(--color-text-muted); margin-left: 6px; }
/* Lo que no es resultado (préstamos, rescates) va en gris. */
.n1.mov .texto, .n1.mov .c1 { color: #64748b; }
/* Nivel 2: cada certificado, cada rubro, cada pago. Su línea termina en la columna del medio. */
.n2 { padding: 4px 0; font-size: .86rem; color: #334155; --desde: 18px; --hasta: calc(var(--col) + 20px); }
.n2 .txt { display: flex; align-items: baseline; gap: 6px; padding-left: 18px; }
.n2.abrible { --desde: 2px; }
.n2.abrible .txt { padding-left: 2px; }
.n2 .c2 { font-weight: 600; color: #334155; }
.nota2 { font-size: .74rem; color: var(--color-text-muted); margin-left: 6px; }
/* Nivel 3: de qué se compone. Más chico, gris y con su línea. */
.n3 { padding: 3px 0; font-size: .8rem; color: #64748b; --desde: 44px; --hasta: calc(var(--col) * 2 + 30px); }
.n3::after { border-bottom-color: #bcc5d1; }
.n3 .txt { position: relative; padding-left: 44px; }
.n3 .txt::before { content: ""; position: absolute; left: 24px; top: -3px; bottom: -3px; border-left: 2px solid rgba(var(--accent-rgb), .22); }
.n3 .c3 { color: #64748b; }
/* Lo que se abre: el renglón entero es el botón. */
.cuerpo { min-width: 0; }
.cuerpo > .ver { margin-left: 6px; }
.abrible { cursor: pointer; user-select: none; border-radius: 6px; }
.abrible:hover { background: #f3f6fb; }
.abierto { background: #f7f9fc; }
.chev { flex: none; font-size: .68rem; color: var(--color-accent); width: 12px; transition: transform .15s; }
.abierto .chev { transform: rotate(90deg); }
.ver { display: inline-block; font-size: .72rem; font-weight: 600; color: var(--color-accent); background: rgba(var(--accent-rgb), .08);
  border-radius: 10px; padding: 1px 8px; white-space: nowrap; }
.abrible:hover .ver { background: rgba(var(--accent-rgb), .16); }
.concepto { transition: background .3s; border-radius: 8px; }
.concepto.resaltada { background: rgba(var(--accent-rgb), .07); box-shadow: 0 0 0 6px rgba(var(--accent-rgb), .07); }
/* En el celular no entran tres columnas: los importes van en una sola y el
   nivel se lee por el tamaño, el peso y el color. */
@media (max-width: 720px) {
  .ing-fila { grid-template-columns: minmax(0, 1fr) auto; }
  .c1, .c2, .c3 { grid-column: 2; }
  .n2 .txt { padding-left: 12px; }
  .n3 .txt { padding-left: 34px; }
  .n2, .n3 { --hasta: 0; }
  .n2 { --desde: 12px; } .n3 { --desde: 34px; }
  .n3 .txt::before { left: 18px; }
}
</style>
