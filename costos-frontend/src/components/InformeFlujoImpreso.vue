<template>
  <!-- El informe de flujo de caja para el papel (o el PDF). No es la pantalla
       impresa: es un documento armado para leerse en una hoja A4, con su
       resumen, la explicación de lo que pasó con la plata y el detalle de cada
       ingreso y de cada pago (pedido de un socio, 07/10/2026: el PDF era una
       captura de pantalla). En pantalla no se ve; lo muestra la impresión. -->
  <article class="ii">
    <!-- ── Encabezado ── -->
    <EncabezadoImpreso titulo="Flujo de caja" :subtitulo="capital(periodoLargo)">
      <div><span>Criterio</span> caja: lo que efectivamente entró y salió</div>
      <div><span>Desde</span> {{ fecha(informe.desde) }} <span>hasta</span> {{ fecha(informe.hasta) }}</div>
    </EncabezadoImpreso>

    <!-- ── 1. Resumen ── -->
    <section class="ii-sec">
      <h2 class="ii-h2"><span class="ii-num">1</span> Resumen {{ esRango ? 'del período' : 'del mes' }}</h2>

      <!-- La cuenta del período, como la leen los socios: lo que entró menos lo
           que salió da la diferencia; el saldo inicial más la diferencia da el
           saldo final. -->
      <div class="ii-ecuacion">
        <div class="ii-eq"><span class="k-etq">Ingresos</span><strong class="pos">{{ moneda(ing.total) }}</strong><span class="k-sub">lo que entró</span></div>
        <span class="ii-op">−</span>
        <div class="ii-eq"><span class="k-etq">Egresos</span><strong class="egr">{{ moneda(informe.salidas) }}</strong><span class="k-sub">lo que salió</span></div>
        <span class="ii-op">=</span>
        <div class="ii-eq"><span class="k-etq">Diferencia</span><strong :class="informe.diferencia >= 0 ? 'pos' : 'neg'">{{ signo(informe.diferencia) }}{{ moneda(Math.abs(informe.diferencia)) }}</strong><span class="k-sub">lo que cambió la caja</span></div>
      </div>
      <div class="ii-ecuacion">
        <div class="ii-eq"><span class="k-etq">Saldo al {{ fecha(diaAntes(informe.desde)) }}</span><strong :class="{ neg: informe.saldo_inicial < 0 }">{{ moneda(informe.saldo_inicial) }}</strong><span class="k-sub">saldo inicial</span></div>
        <span class="ii-op">{{ informe.diferencia >= 0 ? '+' : '−' }}</span>
        <div class="ii-eq"><span class="k-etq">Diferencia</span><strong :class="informe.diferencia >= 0 ? 'pos' : 'neg'">{{ moneda(Math.abs(informe.diferencia)) }}</strong><span class="k-sub">{{ esRango ? 'del período' : 'del mes' }}</span></div>
        <span class="ii-op">=</span>
        <div class="ii-eq destacado"><span class="k-etq">Saldo al {{ fecha(informe.hasta) }}</span><strong :class="{ neg: informe.saldo_final < 0 }">{{ moneda(informe.saldo_final) }}</strong><span class="k-sub">saldo final</span></div>
      </div>
      <!-- De ese saldo, la plata de la empresa que tiene cada socio en su caja
           (Dinero → Cajas de socios): lo que se le dio no salió, sale con cada gasto. -->
      <table v-if="(informe.cajas || []).length" class="ii-tabla ii-cajas">
        <thead><tr><th>De ese saldo, en poder de socios</th><th class="n">Tenía</th><th class="n">Se le dio</th><th class="n">Pagó gastos</th><th class="n">Retiros y préstamos</th><th class="n">Devolvió</th><th class="n">Le queda</th></tr></thead>
        <tbody>
          <tr v-for="c in informe.cajas" :key="c.id">
            <td>{{ c.nombre }}</td><td class="n">{{ moneda(c.al_inicio) }}</td><td class="n">{{ moneda(c.entregado) }}</td>
            <td class="n">{{ moneda(c.pagado) }}</td><td class="n">{{ moneda(c.retiros_prestamos) }}</td><td class="n">{{ moneda(c.devuelto) }}</td><td class="n"><b>{{ moneda(c.al_cierre) }}</b></td>
          </tr>
        </tbody>
        <tfoot><tr><td colspan="6">En los bancos y la caja de la empresa (el resto del saldo)</td><td class="n">{{ moneda(informe.saldo_final - totalCajas) }}</td></tr></tfoot>
      </table>

      <!-- Con varios meses, el cuadro mes a mes va primero, debajo de los totales. -->
      <table v-if="esRango" class="ii-tabla ii-mesames">
        <thead><tr><th>Mes</th><th class="n">Saldo anterior</th><th class="n">Ingresos</th><th class="n">Egresos</th><th class="n">Diferencia</th><th class="n">Saldo al cierre</th></tr></thead>
        <tbody>
          <tr v-for="m in informe.meses" :key="m.periodo">
            <td>{{ capital(nombreMes(m.periodo)) }}</td><td class="n">{{ moneda(m.saldo_inicial) }}</td>
            <td class="n">{{ moneda(m.ingresos) }}</td><td class="n">{{ moneda(m.salidas) }}</td>
            <td :class="['n', m.diferencia < 0 ? 'neg' : '']">{{ moneda(m.diferencia) }}</td><td class="n"><b>{{ moneda(m.saldo_final) }}</b></td>
          </tr>
        </tbody>
      </table>
      <!-- La cuenta, paso a paso (pedido de un socio, 09/10/2026): el saldo con que
           arranca, más lo que entró, da lo disponible; menos lo que salió, da el
           saldo al cierre. Las barras están en la misma escala y las guías
           punteadas muestran dónde termina un paso y empieza el siguiente. La
           cascada vertical de antes no se leía como una suma y una resta. -->
      <figure class="ii-fig">
        <h3 class="ii-h3" style="margin-top:4px;">La cuenta, paso a paso</h3>
        <svg :viewBox="`0 0 ${PW} ${pasos.alto}`" class="ii-cascada" role="img"
             aria-label="Saldo inicial más ingresos es lo disponible; menos egresos es el saldo al cierre">
          <line v-if="pasos.hayNegativos" :x1="pasos.x0" :x2="pasos.x0" :y1="4" :y2="pasos.alto - 4" class="p-cero" />
          <line v-for="(g, k) in pasos.guias" :key="'g' + k" :x1="g.x" :x2="g.x" :y1="g.y1" :y2="g.y2" class="p-guia" />
          <g v-for="f in pasos.filas" :key="f.clave">
            <text :x="6" :y="f.y + 14" :class="['p-op', f.clave]">{{ f.op }}</text>
            <text :x="30" :y="f.y + 14" :class="['p-etq', { fuerte: f.fuerte }]">{{ f.etiqueta }}</text>
            <rect :x="f.x" :y="f.y + 2" :width="Math.max(2, f.w)" height="18" rx="3" :fill="f.relleno" :stroke="f.borde || 'none'" stroke-width="1.2" />
            <text :x="PW - 6" :y="f.y + 15" text-anchor="end" :class="['p-valor', { fuerte: f.fuerte, neg: f.negativo }]">{{ f.valor }}</text>
          </g>
        </svg>
        <figcaption class="ii-muted ii-chico">
          Se arranca con el saldo, se le suma lo que entró y queda lo disponible; se le resta lo que salió y queda el saldo al cierre.
        </figcaption>
      </figure>

      <p class="ii-texto">{{ resumenTexto }}</p>

      <div v-if="(informe.advertencias || []).length" class="ii-nota">
        <strong>Para tener en cuenta:</strong>
        <ul><li v-for="(a, i) in informe.advertencias" :key="i">{{ a }}</li></ul>
      </div>

    </section>

    <!-- ── 2. Ingresos ── -->
    <section class="ii-sec ii-salto">
      <h2 class="ii-h2"><span class="ii-num">2</span> Ingresos <span class="ii-h2-total">{{ moneda(ing.total) }}</span></h2>

      <div class="ii-apilada" aria-hidden="true">
        <span v-for="c in conceptosConMonto" :key="c.clave" :style="{ width: (c.total / (ing.total || 1)) * 100 + '%', background: colorEntrada(c.clave) }"></span>
      </div>
      <table class="ii-tabla">
        <thead><tr><th>Concepto</th><th class="n">Importe</th><th class="n">%</th><th>¿Es resultado?</th></tr></thead>
        <tbody>
          <tr v-for="c in conceptosConMonto" :key="c.clave">
            <td><i class="ii-sw" :style="{ background: colorEntrada(c.clave) }"></i>{{ c.texto }}</td>
            <td class="n"><b>{{ moneda(c.total) }}</b></td>
            <td class="n">{{ pct(c.total, ing.total) }}</td>
            <td class="ii-muted">{{ esResultado(c.clave) ? 'Sí' : porQueNoEsResultado(c.clave) }}</td>
          </tr>
        </tbody>
        <tfoot><tr><td>Total de ingresos</td><td class="n">{{ moneda(ing.total) }}</td><td class="n">100%</td><td></td></tr></tfoot>
      </table>
      <p v-if="(ing.presentados_sin_cobrar || []).length" class="ii-muted ii-chico">
        Presentados en el período y todavía sin cobrar (no suman, la plata no entró):
        <template v-for="(c, i) in ing.presentados_sin_cobrar" :key="i">{{ c.obra }} {{ c.tipo === 'devolucion_fondo_reparo' ? (c.numero ? 'dev. fondo de reparo cert. ' + c.numero : 'dev. fondo de reparo') : 'N° ' + c.numero }} {{ moneda(c.monto) }}{{ i < ing.presentados_sin_cobrar.length - 1 ? ' · ' : '.' }}</template>
      </p>

      <table class="ii-tabla ii-detalle">
        <caption class="ii-h3 ii-titulo-tabla">Detalle de los ingresos</caption>
        <thead><tr><th>Concepto y detalle</th><th class="n">Importe</th><th class="n">Subtotal</th></tr></thead>
        <tbody v-for="c in conceptosConMonto" :key="'d' + c.clave" class="ii-grupo">
          <tr class="g1"><td><i class="ii-sw" :style="{ background: colorEntrada(c.clave) }"></i>{{ c.texto }}</td><td></td><td class="n">{{ moneda(c.total) }}</td></tr>
          <template v-for="(it, i) in c.items" :key="i">
            <tr class="g2"><td>{{ it.texto }}</td><td class="n">{{ moneda(it.importe) }}</td><td></td></tr>
            <template v-if="(it.partes || []).length > 1">
              <tr v-for="(p, j) in it.partes" :key="j" class="g3"><td>{{ p.texto }}</td><td class="n">{{ moneda(p.importe) }}</td><td></td></tr>
            </template>
          </template>
        </tbody>
      </table>
    </section>

    <!-- ── 3. Egresos ── -->
    <!-- Cada sección arranca en una hoja nueva: antes el final de una y el
         título de la siguiente quedaban en la misma página. -->
    <section class="ii-sec ii-salto">
      <div class="ii-bloque">
      <h2 class="ii-h2"><span class="ii-num">3</span> Egresos <span class="ii-h2-total">{{ moneda(informe.salidas) }}</span></h2>

      <p class="ii-texto">
        De todo lo que salió, <b>{{ moneda(nat.gasto) }}</b> ({{ pct(nat.gasto, informe.salidas) }}) fueron <b>costos</b>:
        <b>{{ moneda(costoObra) }}</b> de <b>costos directos de obra</b> (mano de obra, materiales, equipos y gastos de las obras) y
        <b>{{ moneda(costoEstructura) }}</b> de <b>gastos de estructura</b> (oficina y administración, que se reparte entre las obras).
        {{ textoNoCosto }}
      </p>

      <div class="ii-apilada alta" aria-hidden="true">
        <span v-for="n in naturalezas" :key="n.clave" :style="{ width: (n.total / (informe.salidas || 1)) * 100 + '%', background: n.color }"></span>
      </div>
      <div class="ii-ley">
        <span v-for="n in naturalezas" :key="n.clave"><i class="ii-sw" :style="{ background: n.color }"></i>{{ n.nombre }} <b>{{ moneda(n.total) }}</b> · {{ pct(n.total, informe.salidas) }}</span>
      </div>
      </div>

      <div class="ii-dos">
        <div>
          <h3 class="ii-h3">Costos por categoría (obra y estructura)</h3>
          <table class="ii-tabla">
            <thead><tr><th>Categoría</th><th class="n">Importe</th><th class="n">%</th></tr></thead>
            <tbody>
              <tr v-for="c in gastoPorCategoria" :key="c.categoria">
                <td><i class="ii-sw" :style="{ background: colorCategoria(c.categoria) }"></i>{{ c.nombre }}
                  <span class="ii-barrita"><span :style="{ width: (c.total / (nat.gasto || 1)) * 100 + '%', background: colorCategoria(c.categoria) }"></span></span></td>
                <td class="n">{{ moneda(c.total) }}</td><td class="n">{{ pct(c.total, nat.gasto) }}</td>
              </tr>
            </tbody>
            <tfoot><tr><td>Total de costos</td><td class="n">{{ moneda(nat.gasto) }}</td><td class="n">100%</td></tr></tfoot>
          </table>
        </div>
        <div>
          <h3 class="ii-h3">Costos por obra</h3>
          <table class="ii-tabla">
            <thead><tr><th>Obra</th><th class="n">Importe</th><th class="n">%</th></tr></thead>
            <tbody>
              <tr v-for="o in informe.gasto_por_obra || []" :key="o.obra">
                <td>{{ o.obra }}</td><td class="n">{{ moneda(o.total) }}</td><td class="n">{{ pct(o.total, nat.gasto) }}</td>
              </tr>
            </tbody>
          </table>
          <p class="ii-muted ii-chico">Lo de la oficina se reparte después entre las obras activas, en el costo de cada una.</p>
        </div>
      </div>

      <!-- Los dos cuadros de arriba, cruzados: de cada categoría, cuánto fue a cada
           obra (pedido de un socio, 23/10/2026: "del total de materiales, cuánto se gastó
           en cada obra"). Sin centavos, para que entren todas las columnas. -->
      <div v-if="cruceObraCategoria.filas.length" class="ii-bloque">
        <h3 class="ii-h3">Cada categoría, por obra</h3>
        <table class="ii-tabla ii-cruce">
          <thead><tr><th>Obra</th><th v-for="c in cruceObraCategoria.cats" :key="c.categoria" class="n">{{ nombreCorto(c) }}</th><th class="n">Total</th></tr></thead>
          <tbody>
            <tr v-for="f in cruceObraCategoria.filas" :key="f.obra" :class="{ 'ii-muted': f.estructura }">
              <td>{{ f.obra }}</td>
              <td v-for="c in cruceObraCategoria.cats" :key="c.categoria" class="n">{{ f.por[c.categoria] ? pesos(f.por[c.categoria]) : '—' }}</td>
              <td class="n"><b>{{ pesos(f.total) }}</b></td>
            </tr>
          </tbody>
          <tfoot><tr><td>Total de costos</td><td v-for="c in cruceObraCategoria.cats" :key="c.categoria" class="n">{{ pesos(c.total) }}</td><td class="n">{{ pesos(nat.gasto) }}</td></tr></tfoot>
        </table>
        <p class="ii-muted ii-chico">Solo los costos, en pesos sin centavos. La oficina (estructura) va aparte: después se reparte entre las obras activas.</p>
      </div>

      <div v-if="ranking.length" class="ii-bloque">
        <h3 class="ii-h3">Los 5 rubros en que más se gastó</h3>
        <table class="ii-tabla">
          <thead><tr><th style="width:22px;">#</th><th>Rubro</th><th>Categoría</th><th class="n">Importe</th><th class="n">% de los costos</th></tr></thead>
          <tbody>
            <tr v-for="(r, i) in ranking" :key="r.clave">
              <td><span class="ii-pos">{{ i + 1 }}</span></td>
              <td><b>{{ r.rubro }}</b>
                <span class="ii-barrita"><span :style="{ width: (r.total / (ranking[0].total || 1)) * 100 + '%', background: r.color }"></span></span></td>
              <td class="ii-muted">{{ r.categoria }}</td>
              <td class="n">{{ moneda(r.total) }}</td><td class="n">{{ pct(r.total, nat.gasto) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="noCosto.length" class="ii-bloque">
        <h3 class="ii-h3">Lo que salió sin ser costo</h3>
        <table class="ii-tabla">
          <thead><tr><th>Concepto</th><th>Categoría</th><th class="n">Importe</th></tr></thead>
          <tbody v-for="g in noCosto" :key="g.clave" class="ii-grupo">
            <tr class="g1"><td colspan="2"><i class="ii-sw" :style="{ background: g.color }"></i>{{ g.nombre }} <span class="ii-muted ii-chico">· {{ g.explicacion }}</span></td><td class="n">{{ moneda(g.total) }}</td></tr>
            <tr v-for="r in g.rubros" :key="r.categoria + r.rubro" class="g2"><td>{{ r.rubro }}</td><td class="ii-muted">{{ r.categoriaNombre }}</td><td class="n">{{ moneda(r.total) }}</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- ── 4. Egresos por categoría y rubro ── -->
    <section class="ii-sec ii-salto">
      <h2 class="ii-h2"><span class="ii-num">4</span> Egresos por categoría y rubro <span class="ii-h2-total">{{ moneda(informe.salidas) }}</span></h2>
      <table class="ii-tabla ii-detalle">
        <thead><tr><th>Categoría y rubro</th><th>Tipo</th><th class="n">Importe</th><th class="n">% de lo que salió</th></tr></thead>
        <tbody v-for="c in categoriasConMonto" :key="'c' + c.categoria" class="ii-grupo">
          <tr class="g1"><td colspan="2"><i class="ii-sw" :style="{ background: colorCategoria(c.categoria) }"></i>{{ c.nombre }}</td>
            <td class="n">{{ moneda(c.total) }}</td><td class="n">{{ pct(c.total, informe.salidas) }}</td></tr>
          <tr v-for="r in c.rubros" :key="r.rubro" class="g2">
            <td>{{ r.rubro }}</td><td :class="r.naturaleza === 'gasto' ? '' : 'ii-muted'">{{ nombreNat(r.naturaleza) }}</td>
            <td class="n">{{ moneda(r.total) }}</td><td class="n">{{ pct(r.total, informe.salidas) }}</td>
          </tr>
        </tbody>
        <tfoot><tr><td colspan="2">Total de egresos</td><td class="n">{{ moneda(informe.salidas) }}</td><td class="n">100%</td></tr></tfoot>
      </table>
    </section>

    <!-- ── 5. Anexo: cada pago ── -->
    <section class="ii-sec ii-salto">
      <h2 class="ii-h2"><span class="ii-num">5</span> Anexo: los pagos, por rubro</h2>
      <p class="ii-muted ii-chico">Cada salida de plata del período, agrupada por categoría y rubro, con la fecha en que salió del banco o de la caja.</p>
      <table class="ii-tabla ii-anexo">
        <thead><tr><th>Fecha</th><th>Proveedor / a quién</th><th>Detalle</th><th>Obra</th><th class="n">Importe</th></tr></thead>
        <template v-for="c in categoriasConMonto" :key="'a' + c.categoria">
          <tbody v-for="r in c.rubros" :key="c.categoria + r.rubro" class="ii-grupo">
            <tr class="g1"><td colspan="4"><i class="ii-sw" :style="{ background: colorRubro(c, r) }"></i>{{ c.nombre }} · {{ r.rubro }}
              <span v-if="r.naturaleza !== 'gasto'" class="ii-muted ii-chico">({{ nombreNat(r.naturaleza).toLowerCase() }})</span></td>
              <td class="n">{{ moneda(r.total) }}</td></tr>
            <tr v-for="(p, i) in r.items || []" :key="i" class="g2">
              <td class="ii-fecha">{{ fecha(p.fecha) }}</td><td>{{ p.proveedor || '—' }}</td><td>{{ detalleDePago(p) || '—' }}</td>
              <td class="ii-muted">{{ p.obra || (r.naturaleza === 'gasto' ? 'Oficina' : '—') }}</td><td class="n">{{ moneda(p.importe) }}</td>
            </tr>
          </tbody>
        </template>
      </table>
    </section>

    <footer class="ii-pie">
      {{ empresa.razonSocial }} · Flujo de caja {{ periodoLargo }} · emitido el {{ fechaHoy }} desde el Sistema de Costos.
    </footer>
  </article>
</template>

<script>
// El informe impreso del Flujo de caja (FlujoCajaView lo pone y la impresión
// lo muestra en lugar de la pantalla). Lee lo mismo que la pantalla: el
// informe del servidor y los conceptos de ingreso ya armados.
import { empresa, marca } from "../config/empresa.js";
import EncabezadoImpreso from "./EncabezadoImpreso.vue";
import { detalleDePago } from "../utils/numeroGasto.js";
import { COLOR_CATEGORIA, COLOR_ENTRADA, COLOR_NO_COSTO, NOMBRE_NATURALEZA, pesosCorto } from "../utils/coloresGraficos.js";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
// La devolución del fondo de reparo es parte de lo cobrado por la obra: también es resultado.
const RESULTADO = ["certificados", "fondo_reparo", "anticipos", "otros"];

export default {
  name: "InformeFlujoImpreso",
  components: { EncabezadoImpreso },
  props: {
    informe: { type: Object, required: true },
    // Los conceptos de ingreso de la pantalla: [{ clave, texto, total, items: [{ texto, importe, partes }] }]
    conceptos: { type: Array, default: () => [] },
    periodoLargo: { type: String, default: "" },
    fechaHoy: { type: String, default: "" },
    esRango: { type: Boolean, default: false },
  },
  data() {
    // Medidas del gráfico de la cuenta (en unidades del dibujo; se estira al ancho de la hoja).
    return { PW: 760, PX: { desde: 250, hasta: 590 }, PF: 30 };
  },
  computed: {
    empresa: () => empresa,
    ing() { return this.informe?.ingresos || {}; },
    conceptosConMonto() { return this.conceptos.filter((c) => Math.abs(Number(c.total) || 0) > 0.005); },
    resultadoIngresos() {
      return this.conceptosConMonto.filter((c) => RESULTADO.includes(c.clave)).reduce((s, c) => s + Number(c.total || 0), 0);
    },
    categoriasConMonto() { return (this.informe?.gastos_por_categoria || []).filter((c) => Math.abs(c.total) > 0.005); },
    // Lo que salió, por naturaleza: gasto real, inversión, movimiento, a cuenta.
    nat() {
      const n = { gasto: 0, inversion: 0, movimiento: 0, a_cuenta: 0 };
      for (const c of this.categoriasConMonto) for (const r of c.rubros || []) n[r.naturaleza] = (n[r.naturaleza] || 0) + Number(r.total || 0);
      return n;
    },
    // Los costos se abren en los de las obras (directos) y los de la oficina (estructura).
    costoObra() { return this.categoriasConMonto.flatMap((c) => (c.rubros || []).filter((r) => r.naturaleza === "gasto").flatMap((r) => r.items || [])).filter((p) => p.obra).reduce((s, p) => s + p.importe, 0); },
    costoEstructura() { return this.nat.gasto - this.costoObra; },
    // Los cinco rubros en que más se gastó (solo costos).
    ranking() {
      const m = new Map();
      for (const c of this.categoriasConMonto) for (const r of (c.rubros || []).filter((x) => x.naturaleza === "gasto")) {
        const k = `${c.categoria}|${r.rubro}`;
        const x = m.get(k) || { clave: k, rubro: r.rubro, categoria: c.nombre, color: this.colorCategoria(c.categoria), total: 0 };
        x.total += r.total;
        m.set(k, x);
      }
      return [...m.values()].sort((a, b) => b.total - a.total).slice(0, 5);
    },
    naturalezas() {
      return [
        { clave: "obra", nombre: "Costos directos de obra", total: this.costoObra, color: marca.acento },
        { clave: "estructura", nombre: "Gastos de estructura", total: this.costoEstructura, color: marca.detalle },
        { clave: "inversion", nombre: "Inversiones", total: this.nat.inversion, color: COLOR_NO_COSTO.inversion },
        { clave: "movimiento", nombre: "Movimientos de fondos", total: this.nat.movimiento, color: COLOR_NO_COSTO.movimiento },
        { clave: "a_cuenta", nombre: "A cuenta de impuestos", total: this.nat.a_cuenta, color: COLOR_NO_COSTO.a_cuenta },
      ].filter((x) => x.total > 0.005);
    },
    gastoPorCategoria() {
      return this.categoriasConMonto
        .map((c) => ({ categoria: c.categoria, nombre: c.nombre, total: (c.rubros || []).filter((r) => r.naturaleza === "gasto").reduce((s, r) => s + r.total, 0) }))
        .filter((c) => c.total > 0.005).sort((a, b) => b.total - a.total);
    },
    // Los costos de cada categoría, por obra: cada pago va a la obra de su porción
    // (un gasto repartido ya viene partido); sin obra, es la oficina.
    cruceObraCategoria() {
      const filas = new Map();
      for (const c of this.categoriasConMonto) for (const r of (c.rubros || []).filter((x) => x.naturaleza === "gasto")) for (const p of r.items || []) {
        const obra = p.obra || "Oficina (estructura)";
        const f = filas.get(obra) || { obra, estructura: !p.obra, por: {}, total: 0 };
        f.por[c.categoria] = (f.por[c.categoria] || 0) + Number(p.importe || 0);
        f.total += Number(p.importe || 0);
        filas.set(obra, f);
      }
      return { cats: this.gastoPorCategoria, filas: [...filas.values()].sort((a, b) => (a.estructura - b.estructura) || (b.total - a.total)) };
    },
    // Lo que tienen los socios en sus cajas al cierre: es parte del saldo final.
    totalCajas() { return (this.informe?.cajas || []).reduce((s, c) => s + Number(c.al_cierre || 0), 0); },
    noCosto() {
      const textos = {
        inversion: ["Inversiones", "la plata sigue siendo de la empresa, en otra forma"],
        movimiento: ["Movimientos de fondos", "préstamos, pagos por cuenta de otras empresas y socios: se recuperan o se deben"],
        a_cuenta: ["A cuenta de impuestos", "retenciones y percepciones: quedan a favor"],
      };
      return Object.keys(textos).map((k) => {
        const rubros = this.categoriasConMonto.flatMap((c) => (c.rubros || []).filter((r) => r.naturaleza === k)
          .map((r) => ({ ...r, categoria: c.categoria, categoriaNombre: c.nombre })));
        return { clave: k, nombre: textos[k][0], explicacion: textos[k][1], color: COLOR_NO_COSTO[k], rubros, total: rubros.reduce((s, r) => s + r.total, 0) };
      }).filter((g) => g.rubros.length);
    },
    // Lo que salió sin ser costo, explicado en una frase con su puntuación.
    textoNoCosto() {
      const p = [];
      if (this.nat.inversion) p.push(`${this.moneda(this.nat.inversion)} se invirtieron (fondos, bonos, bienes de uso: la plata sigue siendo de la empresa, en otra forma)`);
      if (this.nat.movimiento) p.push(`${this.moneda(this.nat.movimiento)} fueron movimientos de fondos (préstamos y pagos por cuenta de otras empresas, devoluciones y socios: se recuperan o se deben)`);
      if (this.nat.a_cuenta) p.push(`${this.moneda(this.nat.a_cuenta)} fueron pagos a cuenta de impuestos (retenciones y percepciones: quedan a favor)`);
      if (!p.length) return "Todo lo que salió fueron costos.";
      const lista = p.length === 1 ? p[0] : `${p.slice(0, -1).join("; ")}; y ${p[p.length - 1]}`;
      return `El resto salió de la caja pero no es costo: ${lista}.`;
    },
    // "En noviembre de 2024" o "Entre octubre y diciembre de 2024".
    cuando() {
      const d = this.informe?.periodo_desde, h = this.informe?.periodo_hasta;
      const mes = (p) => MESES[Number(String(p).slice(5, 7)) - 1];
      const anio = (p) => String(p).slice(0, 4);
      if (!this.esRango || !d || !h) return `En ${mes(d)} de ${anio(d)}`;
      return anio(d) === anio(h) ? `Entre ${mes(d)} y ${mes(h)} de ${anio(h)}` : `Entre ${mes(d)} de ${anio(d)} y ${mes(h)} de ${anio(h)}`;
    },
    resumenTexto() {
      const i = this.informe;
      const sube = i.diferencia >= 0;
      const partes = [];
      if (this.nat.inversion) partes.push(`${this.moneda(this.nat.inversion)} en inversiones`);
      if (this.nat.movimiento) partes.push(`${this.moneda(this.nat.movimiento)} en movimientos de fondos`);
      if (this.nat.a_cuenta) partes.push(`${this.moneda(this.nat.a_cuenta)} a cuenta de impuestos`);
      const resultado = this.resultadoIngresos - this.nat.gasto;
      return `${this.cuando} entraron ${this.moneda(this.ing.total)} y salieron ${this.moneda(i.salidas)}: ` +
        `la caja ${sube ? "aumentó" : "bajó"} ${this.moneda(Math.abs(i.diferencia))} y cerró en ${this.moneda(i.saldo_final)} ` +
        `(había arrancado con ${this.moneda(i.saldo_inicial)}). ` +
        `De lo que salió, ${this.moneda(this.nat.gasto)} fueron costos (${this.moneda(this.costoObra)} directos de obra y ${this.moneda(this.costoEstructura)} de estructura)` +
        (partes.length ? `; el resto no es costo: ${partes.join(", ").replace(/, ([^,]*)$/, " y $1")}. ` : ". ") +
        `Lo que entró como resultado (certificados, devoluciones de fondo de reparo, anticipos y otros ingresos) suma ${this.moneda(this.resultadoIngresos)}; ` +
        `descontados los costos, el resultado ${this.esRango ? "del período" : "del mes"} es de ${this.moneda(resultado)}.`;
    },
    // La cuenta, paso a paso: saldo inicial + ingresos = disponible − egresos = saldo al cierre.
    // Cada barra va de un valor a otro sobre la misma escala; las de ingresos y
    // egresos arrancan donde terminó el paso anterior.
    pasos() {
      const i = this.informe;
      const S = Number(i.saldo_inicial) || 0, I = Number(this.ing.total) || 0, E = Number(i.salidas) || 0;
      const D = S + I, F = Number(i.saldo_final) || 0;
      const lo = Math.min(0, S, D, F), hi = Math.max(0, S, D, F) || 1;
      const { desde, hasta } = this.PX;
      const x = (v) => desde + ((v - lo) / (hi - lo || 1)) * (hasta - desde);
      const tramo = (a, b) => ({ x: x(Math.min(a, b)), w: Math.abs(x(b) - x(a)) });
      const cuando = this.esRango ? "del período" : "del mes";
      const filas = [
        { clave: "inicio", op: "", etiqueta: `Saldo al ${this.fecha(this.diaAntes(i.desde))}`, ...tramo(0, S), relleno: "#94a3b8", valor: this.moneda(S), negativo: S < 0 },
        { clave: "suma", op: "+", etiqueta: `Ingresos ${cuando}`, ...tramo(S, D), relleno: "#1baf7a", valor: this.moneda(I) },
        { clave: "igual", op: "=", etiqueta: "Disponible", ...tramo(0, D), relleno: marca.suave, borde: marca.acento, valor: this.moneda(D), negativo: D < 0 },
        { clave: "resta", op: "−", etiqueta: `Egresos ${cuando}`, ...tramo(D - E, D), relleno: "#eb6834", valor: this.moneda(E) },
        { clave: "igual", op: "=", etiqueta: `Saldo al ${this.fecha(i.hasta)}`, ...tramo(0, F), relleno: marca.acento, valor: this.moneda(F), fuerte: true, negativo: F < 0 },
      ].map((f, k) => ({ ...f, clave: `${f.clave}-${k}`, y: 6 + k * this.PF }));
      const y = (k) => 6 + k * this.PF;
      const guias = [
        { x: x(S), y1: y(0) + 2, y2: y(1) + 20 },  // el saldo termina donde empiezan los ingresos
        { x: x(D), y1: y(1) + 2, y2: y(3) + 20 },  // los ingresos llegan a lo disponible, y de ahí se restan los egresos
        { x: x(F), y1: y(3) + 2, y2: y(4) + 20 },  // donde terminan los egresos queda el saldo al cierre
      ];
      return { filas, guias, alto: y(4) + 28, x0: x(0), hayNegativos: lo < 0 };
    },
  },
  methods: {
    detalleDePago,
    moneda(v) { return "$" + Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    pesos(v) { return "$" + Math.round(Number(v || 0)).toLocaleString("es-AR"); },
    nombreCorto(c) {
      return { mano_obra: "Mano de obra", materiales: "Materiales", equipos: "Equipos", gastos_generales: "Gastos generales",
        administrativos_financieros: "Administrativos", inversiones: "Inversiones" }[c.categoria] || c.nombre;
    },
    corto: pesosCorto,
    pct(v, total) {
      const n = total ? (Number(v) / Number(total)) * 100 : 0;
      if (n > 0 && n < 0.1) return "<0,1%";
      return `${n.toLocaleString("es-AR", { maximumFractionDigits: 1 })}%`;
    },
    signo(v) { return v >= 0 ? "+" : "−"; },
    fecha(f) { const [a, m, d] = String(f || "").slice(0, 10).split("-"); return d ? `${d}/${m}/${a}` : "—"; },
    diaAntes(f) {
      const [a, m, d] = String(f || "").slice(0, 10).split("-").map(Number);
      return new Date(Date.UTC(a, m - 1, d - 1)).toISOString().slice(0, 10);
    },
    nombreMes(p) { const [a, m] = String(p || "").split("-"); return MESES[Number(m) - 1] ? `${MESES[Number(m) - 1]} ${a}` : p; },
    capital(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; },
    colorEntrada(clave) { return COLOR_ENTRADA[clave] || "#8a8fa8"; },
    colorCategoria(cat) { return COLOR_CATEGORIA[cat] || "#8a8fa8"; },
    colorRubro(c, r) { return r.naturaleza === "gasto" ? this.colorCategoria(c.categoria) : (COLOR_NO_COSTO[r.naturaleza] || "#8a8fa8"); },
    nombreNat(n) { return n === "gasto" ? "Costo" : (NOMBRE_NATURALEZA[n] || n); },
    esResultado(clave) { return RESULTADO.includes(clave); },
    porQueNoEsResultado(clave) {
      if (clave === "rescates") return "No: ya era de la empresa";
      if (clave === "rendiciones") return "No: era plata de la empresa";
      return "No: se devuelve";
    },
    // 1, 2 o 5 por una potencia de diez: ticks redondos para el eje.
  },
};
</script>

<style scoped>
/* Un documento para la hoja A4: tipografía en puntos, tablas limpias y los
   colores de cada categoría iguales a los de la pantalla. */
.ii { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #1a1a2e; font-size: 9.5pt; line-height: 1.4; background: #fff; }
.ii * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }

.ii-sec { margin-bottom: 16px; }
.ii-salto { break-before: page; }
.ii-h2 { display: flex; align-items: baseline; gap: 8px; font-size: 13pt; font-weight: 800; color: #1a1a2e; margin: 6px 0 10px;
  padding-bottom: 4px; border-bottom: 1px solid #cbd5e1; break-after: avoid; }
.ii-num { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%;
  background: var(--color-accent, #2D2D7E); color: #fff; font-size: 9pt; }
.ii-h2-total { margin-left: auto; font-size: 12pt; }
.ii-h3 { font-size: 10pt; font-weight: 700; color: #334155; margin: 12px 0 6px; break-after: avoid; }
/* Un título dentro de la tabla (caption) sale siempre junto con su primer renglón. */
.ii-titulo-tabla { caption-side: top; text-align: left; padding: 0; }

.ii-ecuacion { display: grid; grid-template-columns: 1fr 18px 1fr 18px 1fr; gap: 6px; align-items: center; margin-bottom: 6px; break-inside: avoid; }
.ii-eq { border: 1px solid #e2e8f0; border-radius: 8px; padding: 7px 10px; display: flex; flex-direction: column; gap: 1px; }
.ii-eq.destacado { border: 1.5px solid var(--color-accent, #2D2D7E); background: rgba(var(--accent-rgb, 45, 45, 126), .06); }
.ii-eq strong { font-size: 12pt; font-weight: 800; }
.ii-op { text-align: center; font-size: 15pt; font-weight: 300; color: #64748b; }
.k-etq { font-size: 7.5pt; color: #64748b; text-transform: uppercase; letter-spacing: .03em; }
.k-sub { font-size: 7.5pt; color: #64748b; }
.pos { color: #166534; } .neg { color: #b91c1c; } .egr { color: #c2410c; }

.ii-fig { margin: 4px 0 8px; break-inside: avoid; }
.ii-cascada { width: 100%; height: auto; display: block; }
.p-guia { stroke: #64748b; stroke-width: 1; stroke-dasharray: 3 3; }
.p-cero { stroke: #94a3b8; stroke-width: 1; }
.p-op { font-size: 15px; font-weight: 800; fill: var(--color-accent, #2D2D7E); }
.p-etq { font-size: 11px; fill: #334155; }
.p-etq.fuerte, .p-valor.fuerte { font-weight: 800; fill: #1a1a2e; }
.p-valor { font-size: 11px; font-weight: 700; fill: #1a1a2e; font-variant-numeric: tabular-nums; }
.p-valor.neg { fill: #b91c1c; }
.c-grid { stroke: #eef1f6; stroke-width: 1; }
.c-base { stroke: #94a3b8; stroke-width: 1; }
.c-conector { stroke: #94a3b8; stroke-width: 1; }
.c-eje { font-size: 9px; fill: #64748b; }
.c-valor { font-size: 10px; font-weight: 700; fill: #1a1a2e; }
.c-nombre { font-size: 10px; fill: #334155; }

.ii-texto { margin: 6px 0 8px; text-align: justify; }
.ii-nota { border-left: 3px solid #b45309; background: #fff7ed; padding: 6px 10px; font-size: 8.5pt; margin: 8px 0; break-inside: avoid; }
.ii-nota ul { margin: 2px 0 0 16px; padding: 0; }

.ii-tabla { width: 100%; border-collapse: collapse; font-size: 8.5pt; margin: 4px 0 6px; }
.ii-tabla th { text-align: left; font-size: 7.5pt; text-transform: uppercase; letter-spacing: .03em; color: #475569;
  border-bottom: 1.5px solid #334155; padding: 4px 6px; }
.ii-tabla td { padding: 3px 6px; border-bottom: 1px solid #edf1f6; vertical-align: top; }
.ii-tabla tr { break-inside: avoid; }
.ii-tabla .n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
/* El total va una sola vez, al final: como pie de tabla, Chrome lo repetía en
   cada hoja y parecía un total parcial. */
.ii-tabla tfoot { display: table-row-group; }
.ii-tabla tfoot td { border-top: 1.5px solid #334155; border-bottom: none; font-weight: 800; padding-top: 5px; }
/* Un grupo (categoría con sus rubros) no se parte si entra en la hoja, y el
   bloque de explicación de egresos va junto. */
tbody.ii-grupo { break-inside: avoid; }
.ii-bloque { break-inside: avoid; }
.ii-grupo .g1 td { font-weight: 700; background: #f4f6fa; border-top: 1px solid #dfe5ee; }
.ii-grupo .g2 td:first-child { padding-left: 18px; }
.ii-grupo .g3 td { color: #64748b; font-size: 8pt; }
.ii-grupo .g3 td:first-child { padding-left: 34px; }
/* En el detalle, una línea guía punteada debajo de cada renglón, para seguir el
   concepto hasta su importe: la de #edf1f6 no se veía en el papel (23/10/2026). */
.ii-detalle td { border-bottom: 1px dotted #aab4c3; }
.ii-detalle .g3 td { border-bottom-color: #c9d0da; }
.ii-anexo td { font-size: 8pt; }
/* El cruce obra × categoría: muchas columnas de importes, en letra más chica. */
.ii-cruce th, .ii-cruce td { font-size: 7.6pt; padding: 3px 4px; }
.ii-cruce th.n { white-space: normal; }
.ii-cruce td:first-child { max-width: 52mm; }
.ii-cajas { margin-top: 8px; }
.ii-cajas th, .ii-cajas td { font-size: 8.2pt; }
.ii-anexo .ii-fecha { white-space: nowrap; color: #475569; }
.ii-sw { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 6px; vertical-align: baseline; }
.ii-muted { color: #64748b; }
.ii-chico { font-size: 8pt; }

.ii-apilada { display: flex; gap: 2px; height: 10px; border-radius: 3px; overflow: hidden; margin: 2px 0 8px; }
.ii-apilada.alta { height: 14px; }
.ii-apilada span { height: 100%; min-width: 2px; }
.ii-ley { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 8.5pt; margin-bottom: 8px; }
.ii-dos { display: grid; grid-template-columns: 1.15fr 1fr; gap: 16px; break-inside: avoid; }
.ii-pos { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%;
  background: var(--color-accent, #2D2D7E); color: #fff; font-size: 7.5pt; font-weight: 800; }
.ii-barrita { display: block; height: 3px; background: #eef1f6; border-radius: 2px; margin-top: 3px; }
.ii-barrita span { display: block; height: 100%; border-radius: 2px; }

.ii-pie { margin-top: 18px; padding-top: 6px; border-top: 1px solid #cbd5e1; font-size: 7.5pt; color: #64748b; text-align: center; }
</style>
