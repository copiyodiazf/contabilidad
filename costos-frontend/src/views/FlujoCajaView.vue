<template>
  <div class="flujo-root">
    <div class="card no-imprimir" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;">💵 Flujo de caja</div>
      <p class="ayuda">
        La foto de la plata que se movió en el mes, para toda la empresa.
        Se arma con los <strong>pagos confirmados</strong>: lo que todavía no salió de la cuenta no
        cuenta, aunque el gasto ya esté cargado.
      </p>
    </div>

    <div class="solapas">
      <button v-for="s in solapas" :key="s.id"
              :class="['solapa', { activa: solapa === s.id }]"
              @click="solapa = s.id">{{ s.texto }}</button>
    </div>

    <!-- ═══════════ EL INFORME ═══════════ -->
    <template v-if="solapa === 'informe'">
      <div class="card no-imprimir" style="margin-bottom:14px;">
        <div class="fila-form">
          <!-- Un mes, o varios seguidos: de febrero a mayo, por ejemplo. -->
          <label>Desde <input type="month" v-model="desdeMes" @change="alCambiarDesde" /></label>
          <label>Hasta <input type="month" v-model="hastaMes" :min="desdeMes" @change="alCambiarHasta" /></label>
          <button v-if="desdeMes !== hastaMes" class="btn-chico btn-plano no-imprimir" @click="soloUnMes">Solo {{ nombreMes(desdeMes) }}</button>
          <button class="btn-action btn-info" @click="cargarInforme" :disabled="cargando">
            <i class="fas fa-rotate"></i> Actualizar
          </button>
          <button class="btn-action no-imprimir" style="background:#6b7280;" @click="imprimir">
            📄 Descargar PDF / Imprimir
          </button>
          <!-- Lo mismo en planillas: para filtrar, ordenar y controlar contra el banco. -->
          <button class="btn-action no-imprimir" style="background:#15803d;" @click="descargarExcel" :disabled="!informe || generandoExcel">
            📊 {{ generandoExcel ? 'Armando el Excel…' : 'Descargar Excel' }}
          </button>
        </div>
      </div>

      <!-- Lo que sale al imprimir o descargar el PDF: un informe armado para el
           papel, no la pantalla (components/InformeFlujoImpreso.vue). -->
      <InformeFlujoImpreso v-if="informe" class="informe-impreso" :informe="informe" :conceptos="conceptosIngreso"
                           :periodo-largo="periodoLargo" :fecha-hoy="fechaHoy" :es-rango="esRango" />

      <div v-if="informe?.advertencias?.length" class="card avisos">
        <div class="card-title" style="color:#b45309; margin-top:0;">⚠️ El informe puede estar incompleto</div>
        <ul><li v-for="(a, i) in informe.advertencias" :key="i">{{ a }}</li></ul>
        <!-- Cuáles son los gastos sin pagar: se tocan para abrirlos. -->
        <details v-if="informe.gastos_sin_pago?.length" class="sin-pago" open>
          <summary>Cuáles son ({{ informe.gastos_sin_pago.length }})</summary>
          <table>
            <thead><tr><th>N° gasto</th><th>Fecha</th><th>Gasto</th><th>Dónde</th><th class="num">Importe</th><th>Qué falta</th><th></th></tr></thead>
            <tbody>
              <tr v-for="g in informe.gastos_sin_pago" :key="g.origen + g.id">
                <td style="white-space:nowrap;">{{ numeroGasto(g.origen, g.id) }}</td>
                <td>{{ g.fecha.split('-').reverse().join('/') }}</td>
                <td>{{ g.descripcion }}<template v-if="g.proveedor"> · {{ g.proveedor }}</template></td>
                <td>{{ g.obra || '—' }}</td>
                <td class="num">$ {{ Number(g.importe).toLocaleString('es-AR', { minimumFractionDigits: 2 }) }}</td>
                <td>{{ g.cheques.length ? `Debitar el cheque N° ${g.cheques.join(', ')}` : 'Cargar el pago («Ya está pagado»)' }}</td>
                <td><router-link :to="g.cheques.length ? { name: 'Cheques' } : g.origen === 'obra' ? { name: 'EditarGasto', params: { obraId: g.obra_id, gastoId: g.id }, query: { volver: $route.fullPath } } : { name: 'GastosAdmin', query: { editar: g.id, volver: $route.fullPath } }">Abrir</router-link></td>
              </tr>
            </tbody>
          </table>
        </details>
      </div>

      <template v-if="informe">
        <!-- El orden que pidieron los socios: primero la cuenta del período (lo
             que entró menos lo que salió da la diferencia, y la diferencia sumada
             al saldo con que se arrancó da el saldo final), después los gráficos y
             el detalle. -->

        <!-- ── RESUMEN ── -->
        <div class="card bloque resumen-caja">
          <div class="card-title" style="margin-top:0;">Resumen {{ esRango ? 'del período' : 'del mes' }}</div>
          <div class="ecuacion">
            <div class="eq-caja ing"><span class="eq-etq">Ingresos</span><strong>${{ fmt(ing.total) }}</strong><small>lo que entró</small></div>
            <span class="eq-op">−</span>
            <div class="eq-caja egr"><span class="eq-etq">Egresos</span><strong>${{ fmt(informe.salidas) }}</strong><small>lo que salió</small></div>
            <span class="eq-op">=</span>
            <div :class="['eq-caja', 'dif', informe.diferencia >= 0 ? 'pos' : 'neg']">
              <span class="eq-etq">Diferencia</span><strong>{{ informe.diferencia >= 0 ? '+' : '−' }}${{ fmt(Math.abs(informe.diferencia)) }}</strong><small>lo que cambió la caja</small>
            </div>
          </div>
          <div class="ecuacion">
            <div class="eq-caja"><span class="eq-etq">Saldo al {{ fechaCorta(diaAntes(informe.desde)) }}</span><strong>${{ fmt(informe.saldo_inicial) }}</strong>
              <small>saldo inicial: cierre de {{ nombreMes(mesAnterior(informe.periodo_desde)) }}</small></div>
            <span class="eq-op">{{ informe.diferencia >= 0 ? '+' : '−' }}</span>
            <div :class="['eq-caja', 'dif', informe.diferencia >= 0 ? 'pos' : 'neg']"><span class="eq-etq">Diferencia</span><strong>${{ fmt(Math.abs(informe.diferencia)) }}</strong>
              <small>{{ esRango ? 'del período' : 'del mes' }}</small></div>
            <span class="eq-op">=</span>
            <div class="eq-caja final"><span class="eq-etq">Saldo al {{ fechaCorta(informe.hasta) }}</span><strong>${{ fmt(informe.saldo_final) }}</strong><small>saldo final</small></div>
          </div>
          <p class="dif-nota">
            <template v-if="informe.saldo_inicial_origen === 'calculado'">El 1 de enero no tiene saldo cargado: el saldo inicial está calculado (se carga en el informe anual). </template>
            <template v-if="ing.prestamos_y_aportes || ing.rescates || salidaMovimiento || salidaInversion">
              De la diferencia, <strong>el resultado</strong> —lo cobrado de obras y los otros ingresos menos los costos— es
              <strong :class="resultadoMes >= 0 ? 'pos' : 'neg'">${{ fmt(resultadoMes) }}</strong>: los préstamos, aportes,
              inversiones y demás movimientos mueven la plata pero no son ganancia ni pérdida.
            </template>
          </p>
          <!-- La plata de la empresa que tiene cada socio en su caja (Dinero → Cajas de socios):
               lo que se le dio no salió, sale con cada gasto que paga. Lo que le queda es parte
               del saldo al cierre, y acá se dice cuánto tiene cada uno. -->
          <div v-if="(informe.cajas || []).length" class="cajas-socios">
            <div class="cs-titulo">De ese saldo, en poder de socios (sus cajas)</div>
            <div v-for="c in informe.cajas" :key="c.id" class="cs-fila">
              <span class="cs-nombre">{{ c.nombre }}</span>
              <span class="cs-cuenta">
                tenía ${{ fmt(c.al_inicio) }}<template v-if="c.entregado"> · se le dio ${{ fmt(c.entregado) }}</template><template v-if="c.pagado"> · pagó gastos por ${{ fmt(c.pagado) }}</template><template v-if="c.retiros_prestamos"> · retiros y préstamos ${{ fmt(c.retiros_prestamos) }}</template><template v-if="c.devuelto"> · devolvió ${{ fmt(c.devuelto) }}</template>
              </span>
              <strong :class="{ neg: c.al_cierre < -0.005 }">${{ fmt(c.al_cierre) }}</strong>
            </div>
            <div class="cs-fila cs-resto">
              <span class="cs-nombre">En los bancos y la caja de la empresa</span><span class="cs-cuenta">el resto del saldo</span>
              <strong>${{ fmt(informe.saldo_final - totalCajas) }}</strong>
            </div>
          </div>
        </div>

        <div class="card dos-tortas" v-if="tortaEgresos.length || tortaEntradas.length">
          <div class="torta-caja" v-if="tortaEgresos.length">
            <div class="card-title">En qué se fue la plata</div>
            <p class="ayuda chica">
              Todo lo que salió, por categoría: los costos y también lo que se movió sin ser costo
              (préstamos, inversiones, pagos a cuenta).
              <span class="no-imprimir">Pasá el mouse por una porción para ver de qué se compone; tocala para ir a sus gastos.</span>
            </p>
            <DonaInteractiva :items="tortaEgresos" :etiqueta-total="esRango ? 'Salió en el período' : 'Salió en el mes'"
                             :tamano="250" :cargando="cargando" clickable @elegir="irACategoria" />
          </div>

          <div class="torta-caja" v-if="tortaEntradas.length">
            <div class="card-title">De dónde entró la plata</div>
            <p class="ayuda chica">
              <strong>Solo los certificados, los anticipos y los otros ingresos son resultado</strong>:
              los préstamos y aportes hay que devolverlos, y lo que vuelve de una inversión ya era de la empresa.
              <span class="no-imprimir">Pasá el mouse por una porción para ver de qué se compone.</span>
            </p>
            <DonaInteractiva :items="tortaEntradas" etiqueta-total="Entró"
                             :tamano="250" :cargando="cargando" clickable @elegir="irAIngreso" />
          </div>
        </div>

        <!-- ── RANKING ── Lo que pidieron los socios: dónde se fue más plata. -->
        <div v-if="rankingRubros.length" class="card bloque">
          <div class="card-title" style="margin-top:0;">Los 5 rubros en que más se gastó</div>
          <p class="ayuda chica">Solo lo que es costo, de las obras y de la estructura: los préstamos, las inversiones y los pagos a cuenta no entran.</p>
          <ol class="rank">
            <li v-for="(r, i) in rankingRubros" :key="r.clave">
              <span class="rk-pos">{{ i + 1 }}</span>
              <span class="rk-nom">{{ r.rubro }}<small>{{ r.categoria }}</small></span>
              <span class="rk-barra" aria-hidden="true"><span :style="{ width: (r.total / rankingRubros[0].total) * 100 + '%', background: r.color }"></span></span>
              <strong class="rk-imp">${{ fmt(r.total) }}</strong>
              <span class="rk-pct">{{ pctDe(r.total, costoTotal) }} de los costos</span>
            </li>
          </ol>
        </div>

        <!-- ── INGRESOS ── -->
        <div class="card bloque">
          <div class="bloque-cab">
            <span class="card-title" style="margin:0;">Ingresos {{ esRango ? 'del período' : 'del mes' }}</span>
            <strong class="monto ing">${{ fmt(ing.total) }}</strong>
          </div>

          <!-- El concepto, lo que lo forma y, al hacer clic, de qué se compone
               (components/DetalleNiveles.vue, el mismo del detalle de gastos). -->
          <DetalleNiveles :grupos="conceptosIngreso" id-prefijo="ing-" :resaltada="resaltada" />

          <!-- Lo que la contadora buscaba y no encontraba: presentado, pero
               todavía sin cobrar. No suma, porque la plata no entró. -->
          <p v-if="(ing.presentados_sin_cobrar || []).length" class="nota-pend">
            Presentados {{ esRango ? 'en el período' : 'este mes' }} y <strong>todavía sin cobrar</strong> (no suman: la plata no entró):
            <span v-for="(c, i) in ing.presentados_sin_cobrar" :key="'s' + i">
              {{ c.obra }} {{ c.tipo === 'devolucion_fondo_reparo' ? (c.numero ? 'dev. fondo de reparo cert. ' + c.numero : 'dev. fondo de reparo') : 'N° ' + c.numero }} ${{ fmt(c.monto) }}<template v-if="i < ing.presentados_sin_cobrar.length - 1"> · </template>
            </span>.
            Cuando se cobren, se marcan con su fecha en los ingresos de la obra.
          </p>
        </div>

        <!-- ── GASTOS ── -->
        <div class="card bloque" id="bloque-gastos">
          <div class="bloque-cab">
            <span class="card-title" style="margin:0;">Gastos {{ esRango ? 'del período' : 'del mes' }}</span>
            <strong class="monto egr">${{ fmt(informe.salidas) }}</strong>
          </div>
          <!-- Lo que se pagó en dólares ya está en pesos en cada renglón; esto
               dice cuántos dólares salieron. La diferencia de cambio de las
               facturas en dólares va en su renglón, en administrativos y financieros. -->
          <p v-if="informe.dolares_salidos > 0" class="nota-pend" style="margin-top:0;">
            De lo que salió, <strong>US$ {{ fmt(informe.dolares_salidos) }}</strong> se pagaron en dólares
            (acá figuran en pesos, al cambio del día de cada pago).
          </p>
          <!-- Los recuadros se tocan: cada uno muestra abajo cómo se llega a su
               número, y "Total de egresos" muestra todo por categoría, como
               siempre (pedido de los socios, 07/10/2026). Lo que antes era "gasto
               de verdad" se abre en costos directos de obra y gastos de
               estructura: el nombre que pidieron no podía incluir la oficina. -->
          <div class="naturalezas" role="tablist">
            <button v-for="c in tarjetasGastos" :key="c.clave" type="button" role="tab" :aria-selected="vistaActiva === c.clave"
                    :class="['nat', c.clase, { activa: vistaActiva === c.clave }]" @click="vistaGastos = c.clave">
              <span class="et">{{ c.nombre }}</span>
              <strong>${{ fmt(c.total) }}</strong>
              <span class="pie">{{ c.pie }}</span>
              <span class="nat-ver">{{ vistaActiva === c.clave ? 'mostrando abajo ▾' : (c.clave === 'total' ? 'ver por categoría ▸' : 'ver cómo se llega ▸') }}</span>
            </button>
          </div>

          <div v-if="vistaActiva === 'total'">
            <p v-if="proporcionMovimiento > 20" class="nota-mov">
              <strong>{{ proporcionMovimiento }}%</strong> de lo que salió {{ esRango ? 'en el período' : 'este mes' }} no es gasto.
              Mirando solo el total parecería que la empresa gastó
              ${{ fmt(informe.salidas) }} cuando gastó ${{ fmt(informe.por_naturaleza.gasto) }}.
            </p>

            <!-- Las seis categorías, solo con lo que salió. Cada barra se parte:
                 el color de la categoría es lo que fue gasto de verdad y el gris lo
                 que salió sin ser costo. Antes era una barra lisa y "Administrativos
                 y financieros" parecía todo gasto ($80,8 M en septiembre de 2026,
                 cuando el gasto era $24,1 M). -->
            <p class="leyenda-barras no-imprimir">
              <span class="ley-k"><i class="k-color"></i> el color de la categoría: costo (de obra o de estructura)</span>
              <span class="ley-k"><i class="k-gris"></i> gris: salió sin ser costo (préstamos, inversiones, a cuenta)</span>
              <span class="ley-k">· pasá el mouse por cada tramo para ver cuánto es</span>
            </p>
            <div v-for="c in gastosPorCategoria" :key="c.categoria" :id="'cat-' + c.categoria"
                 :class="['categoria', { resaltada: resaltada === c.categoria }]">
              <div class="cat-cab" @click="abierta = abierta === c.categoria ? null : c.categoria">
                <div class="cat-barra">
                  <i class="cat-sw" :style="{ background: colorCategoria(c.categoria) }"></i>
                  <span class="cat-nombre">{{ c.nombre }}</span>
                  <span v-if="c.rubros.length" class="cat-flecha">{{ abierta === c.categoria ? '▾' : '▸' }}</span>
                </div>
                <div class="cat-der">
                  <strong>${{ fmt(c.total) }}</strong>
                  <span class="pct">{{ pctGasto(c.total) }}%</span>
                </div>
              </div>
              <div class="barra">
                <span v-for="p in partesCategoria(c)" :key="p.naturaleza" class="tramo" tabindex="0"
                      :style="{ width: p.pctSalidas + '%', background: p.color }"
                      :aria-label="`${c.nombre}, ${p.nombre}: $${fmt(p.total)}`"
                      @mousemove="mostrarTip($event, c, p)" @mouseleave="tip = null"
                      @focus="mostrarTip($event, c, p)" @blur="tip = null"></span>
              </div>
              <div v-if="abierta === c.categoria && c.rubros.length" class="rubros">
                <!-- Cuánto de la categoría fue a cada obra (pedido de un socio, 23/10/2026: del
                     total de materiales, cuánto se gastó en cada obra). -->
                <div class="vista-cat" role="group" aria-label="Ver la categoría">
                  <button type="button" :class="['vc-btn', { activo: !categoriaPorObra }]" @click="elegirVistaCategoria(false)">Por rubro</button>
                  <button type="button" :class="['vc-btn', { activo: categoriaPorObra }]" @click="elegirVistaCategoria(true)">Por obra</button>
                </div>
                <template v-if="categoriaPorObra">
                  <div v-for="o in obrasDeCategoria(c)" :key="o.obra" class="rubro-fila">
                    <span :class="['rubro-nom', { 'sin-obra': o.sinObra }]">{{ o.obra }}<span class="pct-obra">{{ pctDe(o.total, c.total) }}%</span></span>
                    <span class="rubro-barra" aria-hidden="true">
                      <span :style="{ width: (c.total ? Math.max(1, (o.total / c.total) * 100) : 0) + '%', background: colorCategoria(c.categoria) }"></span>
                    </span>
                    <strong>${{ fmt(o.total) }}</strong>
                  </div>
                </template>
                <template v-else>
                <div v-for="r in c.rubros" :key="r.rubro" class="rubro-fila">
                  <span :class="['rubro-nom', { 'sin-clasificar': !r.clasificado }]">
                    {{ r.rubro }}
                    <span v-if="r.naturaleza !== 'gasto'" class="marca-nat">{{ labelNat(r.naturaleza) }}</span>
                    <!-- Debitados antes de atarlos a su factura: desde Cheques se
                         atan con 🔗 (la contadora de MDF no sabía cómo, 30/11/2026). -->
                    <router-link v-if="r.rubro === 'Cheques sin gasto asignado'" class="atar-cheques"
                      :to="{ name: 'Cheques', query: { sin_gasto: '1', desde: informe.desde, hasta: informe.hasta } }">
                      atarlos a su gasto →
                    </router-link>
                  </span>
                  <span class="rubro-barra" aria-hidden="true">
                    <span :style="{ width: (c.total ? Math.max(1, (r.total / c.total) * 100) : 0) + '%', background: colorRubro(c, r) }"></span>
                  </span>
                  <strong>${{ fmt(r.total) }}</strong>
                </div>
                </template>
              </div>
            </div>
          </div>
          <div v-else class="detalle-vista">
            <p class="ayuda-vista">{{ explicacionVista }}</p>
            <DetalleNiveles :grupos="detalleVista" :min-partes="1" texto-ver="ver los pagos" />
            <div class="total-vista"><span>{{ tarjetaActiva?.nombre }}</span><strong>${{ fmt(tarjetaActiva?.total) }}</strong></div>
          </div>
        </div>

        <!-- ── MES A MES ── con más de un mes: el saldo va arrastrando. -->
        <div v-if="esRango" class="card bloque">
          <div class="card-title" style="margin-top:0;">Mes a mes</div>
          <div class="table-wrapper">
            <table class="mes-a-mes">
              <thead>
                <tr><th>Mes</th><th class="der">Saldo anterior</th><th class="der">Ingresos</th>
                    <th class="der">Gastos</th><th class="der">Diferencia</th><th class="der">Saldo al cierre</th></tr>
              </thead>
              <tbody>
                <tr v-for="m in informe.meses" :key="m.periodo">
                  <td>{{ nombreMes(m.periodo) }}</td>
                  <td class="der">${{ fmt(m.saldo_inicial) }}</td>
                  <td class="der entra">${{ fmt(m.ingresos) }}</td>
                  <td class="der sale">${{ fmt(m.salidas) }}</td>
                  <td :class="['der', m.diferencia >= 0 ? 'entra' : 'sale']">${{ fmt(m.diferencia) }}</td>
                  <td class="der"><strong>${{ fmt(m.saldo_final) }}</strong></td>
                </tr>
              </tbody>
              <tfoot>
                <tr>
                  <td><strong>Total</strong></td>
                  <td class="der">${{ fmt(informe.saldo_inicial) }}</td>
                  <td class="der entra"><strong>${{ fmt(ing.total) }}</strong></td>
                  <td class="der sale"><strong>${{ fmt(informe.salidas) }}</strong></td>
                  <td :class="['der', informe.diferencia >= 0 ? 'entra' : 'sale']"><strong>${{ fmt(informe.diferencia) }}</strong></td>
                  <td class="der"><strong>${{ fmt(informe.saldo_final) }}</strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <!-- El recuadro de las barras de gastos: sigue al mouse. -->
        <div v-if="tip" class="tip-flujo" :style="{ left: tip.x + 'px', top: tip.y + 'px' }" role="status">
          <div class="tip-valor">${{ fmt(tip.total) }}</div>
          <div class="tip-fila"><i class="tip-k" :style="{ background: tip.color }"></i>{{ tip.nombre }}</div>
          <div class="tip-sub">{{ tip.pctCategoria }}% de {{ tip.categoria }} · {{ tip.pctSalidas }}% de lo que salió</div>
        </div>

      </template>
    </template>

    <!-- ═══════════ MOVIMIENTOS ═══════════ -->
    <div v-if="solapa === 'movimientos'" class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div class="card-title" style="margin:0;">Movimientos de fondos</div>
        <button v-if="authStore.canModify" class="btn-action" @click="abrirMovimiento">
          <i class="fas fa-plus"></i> Registrar movimiento
        </button>
      </div>
      <p class="ayuda">
        Plata que sale o entra <strong>sin ser un gasto</strong>: préstamos, aportes a la UTE,
        reintegros de socio, depósitos. Va acá y no en Gastos porque
        <strong>no es costo de ninguna obra</strong> — si entrara como gasto administrativo se
        repartiría entre todas y arruinaría el margen de cada una.
      </p>
      <p class="ayuda">
        También va acá lo que <strong>entra y no hay que devolver</strong>: el banco que
        reintegra comisiones o el impuesto a los débitos que cobró de más. Esos
        sí <strong>mejoran el resultado del mes</strong>, a diferencia de un préstamo. Lo
        decide el rubro: los de naturaleza <em>Ingreso (recupero)</em> suman al resultado.
      </p>

      <div class="fila-form">
        <label>Mes <input type="month" v-model="periodo" @change="cargarMovimientos" /></label>
      </div>

      <div v-if="!movimientos.length" class="vacio">Sin movimientos en este mes.</div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr><th>Fecha</th><th>Rubro</th><th>Descripción</th><th>Contraparte</th>
                <th>Forma</th><th class="der">Importe</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="m in movimientos" :key="m.id">
              <td>{{ formatFecha(m.fecha) }}</td>
              <td>{{ m.rubro?.nombre || '—' }}</td>
              <td>{{ m.descripcion }}</td>
              <td>{{ m.contraparte || '—' }}</td>
              <td>{{ m.forma_pago }}</td>
              <td class="der" :class="m.sentido === 'entrada' ? 'entra' : 'sale'">
                {{ m.sentido === 'entrada' ? '+' : '−' }}${{ fmt(m.importe) }}
              </td>
              <td>
                <button v-if="authStore.isAdmin" class="btn-chico btn-anular" @click="borrarMovimiento(m)">
                  Eliminar
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <div class="totales">
          Salidas: <strong class="sale">${{ fmt(totalSalidas) }}</strong> ·
          Entradas: <strong class="entra">${{ fmt(totalEntradas) }}</strong>
        </div>
      </div>
    </div>

    <!-- ═══════════ RUBROS ═══════════ -->
    <div v-if="solapa === 'rubros'" class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div class="card-title" style="margin:0;">Catálogo de rubros</div>
        <button v-if="authStore.canModify" class="btn-action" @click="abrirRubro">
          <i class="fas fa-plus"></i> Nuevo rubro
        </button>
      </div>
      <p class="ayuda">
        Arranca con los rubros del informe que ya arman todos los meses.
        <strong>Verificá la naturaleza de cada uno</strong>: es lo que decide si suma al costo o si
        es solo plata que se movió, y la cargué yo leyendo el informe.
      </p>

      <div v-for="c in categorias" :key="c.id" class="grupo-rubros">
        <div class="grupo-titulo">{{ c.nombre }}</div>
        <div class="table-wrapper">
          <table>
            <tbody>
              <tr v-for="r in rubrosDe(c.id)" :key="r.id" :class="{ inactivo: !r.activo }">
                <td style="width:45%;"><strong>{{ r.nombre }}</strong></td>
                <td>
                  <select v-if="authStore.canModify" :value="r.naturaleza"
                          @change="cambiarNaturaleza(r, $event.target.value)" class="sel-nat">
                    <option v-for="n in naturalezas" :key="n.id" :value="n.id">{{ n.nombre }}</option>
                  </select>
                  <span v-else>{{ labelNat(r.naturaleza) }}</span>
                </td>
                <td class="obs">{{ r.observacion || '' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- Modal movimiento -->
    <div v-if="modalMov" class="modal-overlay" @click.self="modalMov = false">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Registrar movimiento de fondos</h3>
          <button @click="modalMov = false" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <div class="form-group">
            <label>Rubro *</label>
            <select v-model="formMov.rubro_id">
              <option value="">Elegí el rubro</option>
              <!-- Solo los que NO son gasto: un gasto va en Gastos. -->
              <option v-for="r in rubrosNoGasto" :key="r.id" :value="r.id">{{ r.nombre }}</option>
            </select>
            <small>Solo aparecen los rubros marcados como movimiento o inversión.</small>
          </div>
          <div class="fila">
            <div class="form-group">
              <label>Fecha *</label>
              <input type="date" v-model="formMov.fecha" />
            </div>
            <div class="form-group">
              <label>Importe *</label>
              <input type="number" v-model="formMov.importe" step="0.01" min="0" />
            </div>
          </div>
          <div class="fila">
            <div class="form-group">
              <label>¿Sale o entra? *</label>
              <select v-model="formMov.sentido">
                <option value="salida">Sale plata</option>
                <option value="entrada">Entra plata (devolución)</option>
              </select>
            </div>
            <div class="form-group">
              <label>Forma</label>
              <select v-model="formMov.forma_pago">
                <option value="transferencia">Transferencia</option>
                <option value="efectivo">Efectivo</option>
                <option value="cheque">Cheque</option>
                <option value="otro">Otro</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label>Descripción *</label>
            <input type="text" v-model="formMov.descripcion" placeholder="Ej: aporte a la UTE de agosto" />
          </div>
          <div class="form-group">
            <label>Contraparte</label>
            <input type="text" v-model="formMov.contraparte" placeholder="MDF SRL, el socio, el empleado..." />
          </div>
          <button class="btn-action" style="width:100%;" @click="guardarMovimiento" :disabled="cargando">
            <i class="fas fa-save"></i> Registrar
          </button>
        </div>
      </div>
    </div>

    <!-- Modal rubro -->
    <div v-if="modalRubro" class="modal-overlay" @click.self="modalRubro = false">
      <div class="modal-box" style="max-width:440px;">
        <div class="modal-header">
          <h3>Nuevo rubro</h3>
          <button @click="modalRubro = false" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <div class="form-group">
            <label>Nombre *</label>
            <input type="text" v-model="formRubro.nombre" placeholder="Ej: FLETES" />
          </div>
          <div class="form-group">
            <label>Categoría *</label>
            <select v-model="formRubro.categoria">
              <option value="">Elegí una</option>
              <option v-for="c in categorias" :key="c.id" :value="c.id">{{ c.nombre }}</option>
            </select>
          </div>
          <div class="form-group">
            <label>¿Qué es? *</label>
            <select v-model="formRubro.naturaleza">
              <option value="gasto">Gasto — es costo</option>
              <option value="movimiento">Movimiento de fondos — sale y vuelve, no es costo</option>
              <option value="inversion">Inversión — un bien de uso</option>
            </select>
          </div>
          <button class="btn-action" style="width:100%;" @click="guardarRubro" :disabled="cargando">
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
import { empresa } from "../config/empresa.js";
import { useToast } from "vue-toastification";
import { formatFecha, hoyArgentina } from "../utils/fechas.js";
import { numeroGasto } from "../utils/numeroGasto.js";
import DonaInteractiva from "../components/DonaInteractiva.vue";
import InformeFlujoImpreso from "../components/InformeFlujoImpreso.vue";
import DetalleNiveles from "../components/DetalleNiveles.vue";
import { COLOR_CATEGORIA, COLOR_ENTRADA, COLOR_NO_COSTO, NOMBRE_NATURALEZA } from "../utils/coloresGraficos.js";
import { descargarFlujoExcel } from "../utils/flujoExcel.js";

// Los colores de las porciones: la paleta del sistema, verificada para
// daltonismo. Los mismos que el informe anual, para que se lean igual.
// Los colores de los gráficos están en utils/coloresGraficos.js: por categoría, no por posición.

// Lo que vuelve de un cheque que tenía un socio para pagar gastos (una planilla
// de caja, como la 34 de un tercero en Falube): se carga en Ingresos con el rubro
// RENDICION DE CHEQUES. No es resultado ni se devuelve, así que no va con los
// préstamos (lo pidió la contadora de Falube, 23/10/2026: decía "Préstamo de
// un tercero" y él no prestó esa plata).
const ES_RENDICION = /^RENDICI[OÓ]N DE CHEQUES?\b/i;

// Lo que no es de una obra, en el desglose de una categoría por obra.
const SIN_OBRA = "Sin obra: oficina y movimientos";

// Preferencias de la pantalla en el navegador: si no se puede leer o escribir
// (ventana privada, sitio bloqueado), la pantalla funciona igual.
function leerPreferencia(clave) { try { return window.localStorage.getItem(clave); } catch { return null; } }
function guardarPreferencia(clave, valor) { try { window.localStorage.setItem(clave, valor); } catch { /* sin preferencias */ } }

export default {
  name: "FlujoCajaView",
  components: { DonaInteractiva, InformeFlujoImpreso, DetalleNiveles },
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      generandoExcel: false,
      solapa: "informe",
      solapas: [
        { id: "informe", texto: "📊 El informe" },
        { id: "movimientos", texto: "🔁 Movimientos de fondos" },
        { id: "rubros", texto: "🏷 Rubros" },
      ],
      periodo: hoyArgentina().slice(0, 7),
      // El informe: de un mes a otro (iguales = un mes solo).
      desdeMes: hoyArgentina().slice(0, 7),
      hastaMes: hoyArgentina().slice(0, 7),
      pedidoInforme: 0,
      informe: null,
      abierta: null,
      // Una categoría abierta se ve por rubro o por obra; se recuerda en el navegador.
      categoriaPorObra: leerPreferencia("flujo.categoriaPorObra") === "1",
      // El recuadro de las barras de gastos y lo que se resalta al venir de una torta.
      tip: null,
      resaltada: null,
      // Qué recuadro de gastos se está mirando: "total" muestra todo por categoría.
      vistaGastos: "total",
      movimientos: [],
      totalSalidas: 0,
      totalEntradas: 0,
      rubros: [],
      categorias: [],
      naturalezas: [],
      modalMov: false,
      modalRubro: false,
      formMov: {},
      formRubro: {},
      cargando: false,
    };
  },
  computed: {
    empresa: () => empresa,

    // "enero 2026" o "febrero a mayo 2026": el encabezado impreso y el nombre del PDF.
    periodoLargo() {
      const d = this.informe?.periodo_desde || this.desdeMes;
      const h = this.informe?.periodo_hasta || this.hastaMes;
      if (d === h) return this.nombreMes(d);
      return d.slice(0, 4) === h.slice(0, 4)
        ? `${this.nombreMes(d).split(" ")[0]} a ${this.nombreMes(h)}`
        : `${this.nombreMes(d)} a ${this.nombreMes(h)}`;
    },
    esRango() { return (this.informe?.meses || []).length > 1; },
    fechaHoy() { return new Date().toLocaleDateString("es-AR"); },


    // ── Las dos tortas del mes ───────────────────────────────────
    // Solo el gasto de verdad: un prestamo metido en la torta de gastos haria
    // parecer que la empresa gasto plata que en realidad va a devolver.
    // Todo lo que salió, por categoría: los socios esperan ver la plata que se
    // fue, no solo el gasto de verdad (un socio, 07/10/2026). Antes la torta dejaba
    // afuera préstamos, inversiones y pagos a cuenta, y no sumaba lo que salió.
    // Al pasar el mouse, cada porción se abre en sus rubros, marcando lo que no
    // es costo; las barras de abajo siguen separando gasto de lo que no lo es.
    tortaEgresos() {
      return this.gastosPorCategoria.map((c) => ({
        clave: c.categoria, nombre: c.nombre, color: this.colorCategoria(c.categoria), total: c.total,
        detalle: (c.rubros || []).map((r) => ({
          nombre: r.rubro, total: r.total, color: this.colorRubro(c, r),
          nota: r.naturaleza !== "gasto" ? `${this.labelNat(r.naturaleza)}: no es costo` : null,
        })),
      }));
    },

    tortaEntradas() {
      const i = this.informe?.ingresos;
      if (!i) return [];
      // Antes faltaban los anticipos: en septiembre de 2026 la torta decía que
      // el 97,6% vino de préstamos, cuando el 83% fue el anticipo del Jardín 12.
      // Lo que compone cada porción: los mismos ítems que la lista de ingresos.
      const totalDe = (clave) => this.conceptosIngreso.find((c) => c.clave === clave)?.total || 0;
      const detalle = (clave) => (this.conceptosIngreso.find((c) => c.clave === clave)?.items || [])
        .map((it) => ({
          nombre: it.texto, total: it.importe,
          // Un certificado cobrado junto con la devolución del fondo de reparo dice cómo se compone.
          nota: (it.partes || []).length > 1 ? it.partes.map((x) => `${x.texto.toLowerCase()} $${this.fmt(x.importe)}`).join(" · ") : null,
        }));
      return [
        { clave: "certificados", nombre: "Certificados de obra", total: totalDe("certificados"), color: COLOR_ENTRADA.certificados },
        { clave: "fondo_reparo", nombre: "Devolución de fondos de reparo", total: totalDe("fondo_reparo"), color: COLOR_ENTRADA.fondo_reparo },
        { clave: "anticipos", nombre: "Anticipos de obra", total: i.anticipos, color: COLOR_ENTRADA.anticipos },
        { clave: "otros", nombre: "Otros ingresos", total: i.recuperos, color: COLOR_ENTRADA.otros },
        { clave: "rescates", nombre: "Rescates de inversiones", nota: "no es resultado: ya era de la empresa", total: i.rescates, color: COLOR_ENTRADA.rescates },
        { clave: "rendiciones", nombre: "Rendición de cheques", nota: "no es resultado: era plata de la empresa", total: totalDe("rendiciones"), color: COLOR_ENTRADA.rendiciones },
        { clave: "prestamos", nombre: "Préstamos y aportes", nota: "no es resultado: se devuelven", total: totalDe("prestamos"), color: COLOR_ENTRADA.prestamos },
      ].filter((x) => Math.abs(Number(x.total) || 0) > 0.005).map((x) => ({ ...x, detalle: detalle(x.clave) }));
    },

    rubrosNoGasto() { return this.rubros.filter((r) => r.naturaleza !== "gasto" && r.activo); },
    ing() { return this.informe?.ingresos || {}; },
    // Los gastos solo con lo que salió (el servidor ya los manda aparte).
    gastosPorCategoria() { return this.informe?.gastos_por_categoria || this.informe?.categorias || []; },
    // Lo que salió como movimiento (sin contar las entradas, que están en ingresos).
    salidaMovimiento() {
      return this.gastosPorCategoria.flatMap((c) => c.rubros)
        .filter((r) => r.naturaleza === "movimiento").reduce((s, r) => s + Number(r.total || 0), 0);
    },
    // Lo que salió en inversiones. Antes el recuadro mostraba las compras menos
    // los rescates (que ya están en ingresos), y los recuadros no sumaban el total.
    salidaInversion() {
      return this.gastosPorCategoria.flatMap((c) => c.rubros)
        .filter((r) => r.naturaleza === "inversion").reduce((s, r) => s + Number(r.total || 0), 0);
    },
    // ── Los recuadros de gastos ──────────────────────────────────
    // Cada pago de lo que salió, con su categoría, su rubro y su naturaleza.
    pagosSalidas() {
      return this.gastosPorCategoria.flatMap((c) => (c.rubros || []).flatMap((r) => (r.items || []).map((p) => ({
        ...p, categoria: c.categoria, categoriaNombre: c.nombre, rubro: r.rubro, naturaleza: r.naturaleza,
      }))));
    },
    // Los costos se abren en los de las obras (directos) y los de la oficina
    // (estructura, que después se reparte entre las obras).
    costoObra() { return this.pagosSalidas.filter((p) => p.naturaleza === "gasto" && p.obra).reduce((s, p) => s + p.importe, 0); },
    costoEstructura() { return this.pagosSalidas.filter((p) => p.naturaleza === "gasto" && !p.obra).reduce((s, p) => s + p.importe, 0); },
    costoTotal() { return this.costoObra + this.costoEstructura; },
    salidaACuenta() { return this.pagosSalidas.filter((p) => p.naturaleza === "a_cuenta").reduce((s, p) => s + p.importe, 0); },
    tarjetasGastos() {
      if (!this.informe) return [];
      return [
        { clave: "total", nombre: "Total de egresos", total: this.informe.salidas, clase: "total", pie: "todo lo que salió, por categoría" },
        { clave: "obra", nombre: "Costos directos de obra", total: this.costoObra, clase: "gasto", pie: "mano de obra, materiales, equipos y gastos de las obras" },
        { clave: "estructura", nombre: "Gastos de estructura", total: this.costoEstructura, clase: "gasto", pie: "oficina y administración: se reparte entre las obras" },
        { clave: "movimiento", nombre: "Movimiento de fondos", total: this.salidaMovimiento, clase: "mov", pie: "préstamos, pagos por otra empresa, socios: sale y vuelve, no es costo" },
        { clave: "a_cuenta", nombre: "A cuenta de impuestos", total: this.salidaACuenta, clase: "mov", pie: "retenciones y percepciones: saldo a favor, no costo" },
        { clave: "inversion", nombre: "Inversiones", total: this.salidaInversion, clase: "inv", pie: "bienes de uso, fondos, bonos" },
      ].filter((c) => c.clave === "total" || c.total > 0.005);
    },
    vistaActiva() { return this.tarjetasGastos.some((c) => c.clave === this.vistaGastos) ? this.vistaGastos : "total"; },
    tarjetaActiva() { return this.tarjetasGastos.find((c) => c.clave === this.vistaActiva) || null; },
    // Cómo se llega al número del recuadro elegido. Costos directos de obra:
    // obra → rubro → cada pago. El resto: rubro → cada pago.
    detalleVista() {
      const v = this.vistaActiva;
      const textoPago = (p) => [this.fechaCorta(p.fecha), p.proveedor, p.detalle && p.detalle !== p.proveedor ? p.detalle : null].filter(Boolean).join(" · ");
      const color = (p) => (p.naturaleza === "gasto" ? this.colorCategoria(p.categoria) : (COLOR_NO_COSTO[p.naturaleza] || "#8a8fa8"));
      if (v === "obra") {
        const porObra = new Map();
        for (const p of this.pagosSalidas.filter((x) => x.naturaleza === "gasto" && x.obra)) {
          const rubros = porObra.get(p.obra) || new Map();
          const k = `${p.categoria}|${p.rubro}`;
          const r = rubros.get(k) || { texto: p.rubro, nota: p.categoriaNombre, importe: 0, partes: [] };
          r.importe += p.importe;
          r.partes.push({ texto: textoPago(p), importe: p.importe });
          rubros.set(k, r);
          porObra.set(p.obra, rubros);
        }
        return [...porObra.entries()].map(([obra, rubros]) => {
          const items = [...rubros.values()].sort((a, b) => b.importe - a.importe);
          return { clave: obra, texto: obra, total: items.reduce((s, x) => s + x.importe, 0), items };
        }).sort((a, b) => b.total - a.total);
      }
      const filtro = {
        estructura: (p) => p.naturaleza === "gasto" && !p.obra,
        movimiento: (p) => p.naturaleza === "movimiento",
        a_cuenta: (p) => p.naturaleza === "a_cuenta",
        inversion: (p) => p.naturaleza === "inversion",
      }[v];
      if (!filtro) return [];
      const porRubro = new Map();
      for (const p of this.pagosSalidas.filter(filtro)) {
        const k = `${p.categoria}|${p.rubro}`;
        const g = porRubro.get(k) || { clave: k, texto: p.rubro, nota: p.categoriaNombre, color: color(p), total: 0, items: [] };
        g.total += p.importe;
        g.items.push({ texto: textoPago(p), nota: p.obra || null, importe: p.importe, partes: [] });
        porRubro.set(k, g);
      }
      return [...porRubro.values()].sort((a, b) => b.total - a.total);
    },
    explicacionVista() {
      return {
        obra: "Lo que se pagó por las obras: cada obra con sus rubros. Tocá un rubro para ver los pagos que lo forman.",
        estructura: "Lo que se pagó por la oficina y la administración. No es de una obra en particular: en el costo de cada obra se reparte entre las activas.",
        movimiento: "Plata que salió sin ser costo: préstamos y pagos por cuenta de otras empresas, devoluciones y movimientos de socios. Se recupera o se debe.",
        a_cuenta: "Retenciones y percepciones: no son costo, quedan a favor en los impuestos.",
        inversion: "Lo que se invirtió: fondos, bonos y bienes de uso. La plata sigue siendo de la empresa, en otra forma.",
      }[this.vistaActiva] || "";
    },
    // Los cinco rubros en que más se gastó (solo costos, de obra y de estructura).
    rankingRubros() {
      const m = new Map();
      for (const p of this.pagosSalidas.filter((x) => x.naturaleza === "gasto")) {
        const k = `${p.categoria}|${p.rubro}`;
        const r = m.get(k) || { clave: k, rubro: p.rubro, categoria: p.categoriaNombre, color: this.colorCategoria(p.categoria), total: 0 };
        r.total += p.importe;
        m.set(k, r);
      }
      return [...m.values()].sort((a, b) => b.total - a.total).slice(0, 5);
    },

    // Los conceptos de ingreso, cada uno con lo que lo compone.
    conceptosIngreso() {
      const i = this.ing;
      if (!this.informe) return [];
      const porRubro = (lista) => (lista || []).map((o) => ({
        texto: o.rubro, importe: o.total,
        partes: (o.items || []).map((x) => ({ texto: [this.fechaCorta(x.fecha), x.detalle].filter(Boolean).join(" · "), importe: x.importe })),
      }));
      // La devolución del fondo de reparo va en su propio renglón, a la vista
      // (pedido de un socio, 08/10/2026): dentro del certificado quedaba detrás de
      // "ver detalle" y en el informe no se veía. Sale de la parte que el
      // certificado dice que fue devolución, o del certificado entero si es una
      // devolución que se cobró aparte. Los totales del servidor no cambian:
      // sigue siendo un ingreso; solo se muestra separado.
      const certificados = [];
      const fondoReparo = [];
      for (const c of i.detalle_certificados || []) {
        const cuando = this.fechaCorta(c.fecha);
        if (c.sin_imputar) {
          // Lo que entró sin saber todavía de qué obra es: se imputa en Ingresos.
          certificados.push({ texto: `Sin obra asignada · cobrado el ${cuando}${c.observaciones ? ` · ${c.observaciones}` : ""}`, importe: c.monto, partes: [] });
          continue;
        }
        if (c.tipo === "devolucion_fondo_reparo") {
          fondoReparo.push({ texto: `${c.obra}${c.numero ? ` · del certificado N° ${c.numero}` : ""} · cobrada el ${cuando}`, importe: c.monto, partes: [] });
          continue;
        }
        const fr = (c.partes || []).find((x) => /fondo de reparo/i.test(x.texto));
        if (fr && Number(fr.importe) > 0) {
          fondoReparo.push({ texto: `${c.obra} · del certificado N° ${c.numero} · cobrada el ${cuando}`, importe: Number(fr.importe), partes: [] });
        }
        certificados.push({
          texto: `${c.obra} · certificado N° ${c.numero} · cobrado el ${cuando}`,
          importe: Math.round((Number(c.monto) - (fr ? Number(fr.importe) : 0)) * 100) / 100, partes: [],
        });
      }
      const sumar = (lista) => Math.round(lista.reduce((t, x) => t + Number(x.importe || 0), 0) * 100) / 100;
      // El servidor las manda con los préstamos (son movimientos que entran): acá se separan.
      const rendiciones = (i.detalle_prestamos || []).filter((o) => ES_RENDICION.test(o.rubro || ""));
      const sumarRubros = (lista) => Math.round(lista.reduce((t, o) => t + Number(o.total || 0), 0) * 100) / 100;
      const conceptos = [
        { clave: "certificados", texto: "Certificados de obra cobrados", total: sumar(certificados), siempre: true, items: certificados },
        { clave: "fondo_reparo", texto: "Devolución de fondos de reparo", total: sumar(fondoReparo), items: fondoReparo },
        {
          clave: "anticipos", texto: "Anticipos cobrados", total: i.anticipos,
          items: (i.detalle_anticipos || []).map((a) => ({
            texto: `${a.obra} · cobrado el ${this.fechaCorta(a.fecha)}${a.observaciones ? ` · ${a.observaciones}` : ""}`,
            importe: a.monto, partes: [],
          })),
        },
        { clave: "otros", texto: "Otros ingresos", total: i.recuperos, items: porRubro(i.detalle_otros) },
        {
          clave: "rescates", texto: "Rescates de inversiones", nota: "plata propia que vuelve: no es resultado", clase: "mov",
          total: i.rescates, items: porRubro(i.detalle_rescates),
        },
        {
          clave: "rendiciones", texto: "Rendición de cheques", nota: "plata de la empresa que tenía un socio: no es resultado", clase: "mov",
          total: sumarRubros(rendiciones), items: porRubro(rendiciones),
        },
        {
          clave: "prestamos", texto: "Préstamos y aportes", nota: "se devuelven: no son resultado", clase: "mov",
          total: Math.round((Number(i.prestamos_y_aportes || 0) - sumarRubros(rendiciones)) * 100) / 100,
          items: porRubro((i.detalle_prestamos || []).filter((o) => !ES_RENDICION.test(o.rubro || ""))),
        },
      ];
      return conceptos.filter((c) => c.siempre || Number(c.total || 0) !== 0);
    },
    // Resultado: lo cobrado de obras y los otros ingresos, menos el gasto de verdad.
    // Lo que tienen los socios en sus cajas al cierre: es parte del saldo final.
    totalCajas() { return (this.informe?.cajas || []).reduce((s, c) => s + Number(c.al_cierre || 0), 0); },
    resultadoMes() {
      const i = this.ing;
      return Number(i.certificados || 0) + Number(i.anticipos || 0) + Number(i.recuperos || 0)
        - Number(this.informe?.por_naturaleza?.gasto || 0);
    },
    // Qué parte de lo que salió no es gasto. Antes dividía el neto de
    // movimientos por el neto del mes: en septiembre de 2026 decía 33% cuando
    // era el 73% (de $217 M que salieron, $59 M eran gasto).
    proporcionMovimiento() {
      const t = Number(this.informe?.salidas) || 0;
      if (!t) return 0;
      const g = Number(this.informe?.por_naturaleza?.gasto) || 0;
      return Math.round(((t - g) / t) * 100);
    },
  },
  methods: {
    // El navegador le pone al PDF el nombre del titulo de la pestana, asi que
    // se lo cambiamos un momento: si no, el archivo sale "costos-mdf".
    // El navegador le pone al PDF el nombre del título de la pestaña: se lo
    // cambiamos un momento para que el archivo diga qué es.
    // El mismo informe en Excel: los conceptos y recuadros de la pantalla, y cada pago.
    async descargarExcel() {
      if (!this.informe) return;
      this.generandoExcel = true;
      try {
        await descargarFlujoExcel({
          informe: this.informe, conceptos: this.conceptosIngreso, tarjetas: this.tarjetasGastos,
          pagos: this.pagosSalidas, categorias: this.gastosPorCategoria, periodo: this.periodoLargo,
          empresa: empresa.razonSocial || empresa.nombre, nombreNaturaleza: NOMBRE_NATURALEZA,
        });
      } catch (e) {
        console.error(e);
        this.toast.error("No se pudo armar el Excel.");
      } finally { this.generandoExcel = false; }
    },
    imprimir() {
      const antes = document.title;
      document.title = `Flujo de caja - ${this.periodoLargo}`;
      window.print();
      setTimeout(() => { document.title = antes; }, 1000);
    },
    pctDe(v, total) {
      const n = total ? (Number(v) / Number(total)) * 100 : 0;
      if (n > 0 && n < 0.1) return "<0,1%";
      return `${n.toLocaleString("es-AR", { maximumFractionDigits: 1 })}%`;
    },

    colorCategoria(cat) { return COLOR_CATEGORIA[cat] || "#8a8fa8"; },
    // Una categoría partida en lo que fue gasto y lo que salió sin ser costo,
    // cada parte con su ancho sobre todo lo que salió.
    partesCategoria(c) {
      const salidas = Number(this.informe?.salidas) || 0;
      const orden = ["gasto", "movimiento", "a_cuenta", "inversion"];
      const suma = {};
      for (const r of c.rubros || []) suma[r.naturaleza] = (suma[r.naturaleza] || 0) + Number(r.total || 0);
      return orden.filter((n) => suma[n] > 0.005).map((n) => ({
        naturaleza: n, nombre: NOMBRE_NATURALEZA[n] || n, total: suma[n],
        color: n === "gasto" ? this.colorCategoria(c.categoria) : (COLOR_NO_COSTO[n] || "#8a8fa8"),
        pctSalidas: salidas ? (suma[n] / salidas) * 100 : 0,
        pctCategoria: c.total ? (suma[n] / c.total) * 100 : 0,
      }));
    },
    colorRubro(c, r) { return r.naturaleza === "gasto" ? this.colorCategoria(c.categoria) : (COLOR_NO_COSTO[r.naturaleza] || "#8a8fa8"); },
    // El recuadro sigue al mouse y no se sale de la pantalla.
    mostrarTip(e, c, p) {
      const b = e.target.getBoundingClientRect();
      const x = e.clientX || (b.left + b.width / 2);
      const y = e.clientY || b.top;
      const uno = (v) => Number(v).toLocaleString("es-AR", { maximumFractionDigits: 1 });
      this.tip = {
        x: Math.min(Math.max(x, 130), window.innerWidth - 130), y: y + 18,
        total: p.total, nombre: p.nombre, color: p.color, categoria: c.nombre,
        pctCategoria: uno(p.pctCategoria), pctSalidas: uno(p.pctSalidas),
      };
    },
    // Desde la torta: abrir la categoría (o el ingreso) y llevar la vista hasta ahí.
    irACategoria(clave) {
      this.vistaGastos = "total";
      this.abierta = clave;
      this.resaltarYIr("cat-" + clave, clave);
    },
    irAIngreso(clave) { this.resaltarYIr("ing-" + clave, "ing-" + clave); },
    resaltarYIr(id, marca) {
      this.resaltada = marca;
      this.$nextTick(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "center" }));
      clearTimeout(this._resalte);
      this._resalte = setTimeout(() => { this.resaltada = null; }, 1600);
    },

    formatFecha, numeroGasto,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    labelNat(n) { return { gasto: "Gasto", movimiento: "Movimiento de fondos", inversion: "Inversión", a_cuenta: "A cuenta de impuestos" }[n] || n; },
    pctGasto(v) {
      const t = Number(this.informe?.salidas) || 0;
      return t ? Math.round((Number(v) / t) * 1000) / 10 : 0;
    },
    pctDe(v, total) { return Number(total) ? Math.round((Number(v) / Number(total)) * 1000) / 10 : 0; },
    // Lo que salió en una categoría, por obra: cada pago va a la obra de su porción
    // (un gasto repartido ya viene partido por obra). Lo que no es de una obra (la
    // oficina, los movimientos) va al final, en un solo renglón.
    obrasDeCategoria(c) {
      const m = new Map();
      for (const r of c.rubros || []) for (const p of r.items || []) {
        const k = p.obra || SIN_OBRA;
        m.set(k, (m.get(k) || 0) + Number(p.importe || 0));
      }
      return [...m.entries()].map(([obra, total]) => ({ obra, total: Math.round(total * 100) / 100, sinObra: obra === SIN_OBRA }))
        .sort((a, b) => (a.sinObra - b.sinObra) || (b.total - a.total));
    },
    elegirVistaCategoria(porObra) {
      this.categoriaPorObra = porObra;
      guardarPreferencia("flujo.categoriaPorObra", porObra ? "1" : "0");
    },
    fechaCorta(f) {
      const [a, m, d] = String(f || "").slice(0, 10).split("-");
      return d ? `${d}/${m}/${a}` : "—";
    },
    pct(v) {
      const t = Number(this.informe?.total) || 0;
      if (!t) return 0;
      return Math.round((Number(v) / t) * 1000) / 10;
    },
    rubrosDe(cat) { return this.rubros.filter((r) => r.categoria === cat); },

    // "2026-02" → "febrero 2026".
    nombreMes(p) {
      const [a, m] = String(p || "").split("-");
      const MES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
                   "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
      return MES[Number(m) - 1] ? `${MES[Number(m) - 1]} ${a}` : String(p || "");
    },
    mesAnterior(p) {
      const [a, m] = String(p || "").split("-").map(Number);
      return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
    },
    // El día anterior a AAAA-MM-DD (el cierre del mes anterior), sin pasar por la zona horaria.
    diaAntes(f) {
      const [a, m, d] = String(f || "").slice(0, 10).split("-").map(Number);
      return new Date(Date.UTC(a, m - 1, d - 1)).toISOString().slice(0, 10);
    },
    // Si el inicio queda después del fin, el fin lo sigue: un rango al revés no existe.
    alCambiarDesde() {
      if (!this.hastaMes || this.hastaMes < this.desdeMes) this.hastaMes = this.desdeMes;
      this.cargarInforme();
    },
    alCambiarHasta() {
      if (!this.hastaMes || this.hastaMes < this.desdeMes) this.hastaMes = this.desdeMes;
      this.cargarInforme();
    },
    soloUnMes() { this.hastaMes = this.desdeMes; this.cargarInforme(); },

    async cargarInforme() {
      if (!/^\d{4}-\d{2}$/.test(this.desdeMes || "") || !/^\d{4}-\d{2}$/.test(this.hastaMes || "")) return;
      // Cambiar "desde" y "hasta" seguido dispara dos pedidos: si el primero
      // contestaba último, la pantalla mostraba el período viejo. Vale solo la
      // respuesta del último pedido.
      const pedido = ++this.pedidoInforme;
      this.cargando = true;
      try {
        const datos = (await api.get(`/flujo-caja/informe?desde=${this.desdeMes}&hasta=${this.hastaMes}`)).data;
        if (pedido !== this.pedidoInforme) return;
        this.informe = datos;
      } catch (e) {
        if (pedido === this.pedidoInforme) this.toast.error(e.response?.data?.error || "No se pudo armar el informe");
      } finally { if (pedido === this.pedidoInforme) this.cargando = false; }
    },
    async cargarRubros() {
      try {
        const r = await api.get("/flujo-caja/rubros");
        this.rubros = r.data.rubros || [];
        this.categorias = r.data.categorias || [];
        this.naturalezas = r.data.naturalezas || [];
      } catch { this.rubros = []; }
    },
    async cargarMovimientos() {
      try {
        const r = await api.get(`/flujo-caja/movimientos?periodo=${this.periodo}`);
        this.movimientos = r.data.movimientos || [];
        this.totalSalidas = r.data.total_salidas || 0;
        this.totalEntradas = r.data.total_entradas || 0;
      } catch { this.movimientos = []; }
    },

    abrirMovimiento() {
      this.modalMov = true;
      this.formMov = {
        rubro_id: "", fecha: hoyArgentina(), importe: "", sentido: "salida",
        forma_pago: "transferencia", descripcion: "", contraparte: "",
      };
    },
    async guardarMovimiento() {
      this.cargando = true;
      try {
        await api.post("/flujo-caja/movimientos", this.formMov);
        this.toast.success("Movimiento registrado");
        this.modalMov = false;
        await Promise.all([this.cargarMovimientos(), this.cargarInforme()]);
      } catch (e) {
        this.toast.error(e.response?.data?.message || e.response?.data?.error || "No se pudo registrar");
      } finally { this.cargando = false; }
    },
    async borrarMovimiento(m) {
      if (!confirm(`¿Eliminar "${m.descripcion}"?`)) return;
      try {
        await api.delete(`/flujo-caja/movimientos/${m.id}`);
        this.toast.success("Eliminado");
        await Promise.all([this.cargarMovimientos(), this.cargarInforme()]);
      } catch (e) {
        this.toast.error(e.response?.data?.message || e.response?.data?.error || "No se pudo eliminar");
      }
    },

    abrirRubro() {
      this.modalRubro = true;
      this.formRubro = { nombre: "", categoria: "", naturaleza: "gasto" };
    },
    async guardarRubro() {
      this.cargando = true;
      try {
        await api.post("/flujo-caja/rubros", this.formRubro);
        this.toast.success("Rubro creado");
        this.modalRubro = false;
        await this.cargarRubros();
      } catch (e) {
        this.toast.error(e.response?.data?.message || e.response?.data?.error || "No se pudo crear");
      } finally { this.cargando = false; }
    },
    async cambiarNaturaleza(r, naturaleza) {
      try {
        await api.put(`/flujo-caja/rubros/${r.id}`, { naturaleza });
        r.naturaleza = naturaleza;
        this.toast.success(`"${r.nombre}" ahora es ${this.labelNat(naturaleza).toLowerCase()}`);
        if (this.informe) this.cargarInforme();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo cambiar");
      }
    },
  },
  mounted() {
    this.cargarRubros();
    this.cargarInforme();
    this.cargarMovimientos();
  },
};
</script>

<style scoped>
.ayuda { margin: 10px 0 0; font-size: 0.88rem; color: var(--color-text-muted); line-height: 1.55; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; margin-top: 12px; }
.der { text-align: right; }
.sale { color: #eb6834; }
.entra { color: #2a78d6; }

.solapas { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 14px; }
.solapa { border: none; background: #eef2f7; color: #334155; padding: 9px 16px; border-radius: 8px;
  font-weight: 600; font-size: 0.88rem; cursor: pointer; }
.solapa.activa { background: var(--color-accent); color: #fff; }

.fila-form { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; margin-top: 10px; }
.fila-form label { display: flex; flex-direction: column; gap: 4px; font-size: 0.82rem; color: var(--color-text-muted); }

.avisos { margin-bottom: 14px; border-left: 4px solid #b45309; }
.avisos ul { margin: 0; padding-left: 20px; font-size: 0.87rem; line-height: 1.7; color: #7c3d06; }

.naturalezas { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 10px; margin-top: 12px; }
.nat { border-radius: 10px; padding: 12px 14px; background: rgba(var(--accent-rgb),0.05); }
.nat.gasto { background: rgba(235,104,52,0.10); }
.nat.mov { background: rgba(90,96,128,0.10); }
.nat.ing { background: rgba(22,101,52,0.10); }
.nat.total { background: rgba(var(--accent-rgb),0.10); }
.nat .et { display: block; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.03em; color: var(--color-text-muted); }
.nat strong { display: block; font-size: 1.25rem; color: var(--color-accent); margin: 3px 0; }
.nat.gasto strong { color: #c2410c; }
/* Verde: es lo unico de esta tarjeta que entra en vez de salir. */
.nat.ing strong { color: #166534; }
.nat .pie { font-size: 0.71rem; color: var(--color-text-muted); line-height: 1.35; display: block; }
/* Los recuadros de gastos son botones: el elegido se marca y muestra abajo su detalle. */
button.nat { border: 2px solid transparent; text-align: left; cursor: pointer; font: inherit; color: inherit;
  transition: border-color .15s, box-shadow .15s, transform .15s; }
button.nat:hover { box-shadow: 0 4px 14px rgba(var(--accent-rgb), .12); transform: translateY(-1px); }
button.nat.activa { border-color: var(--color-accent); box-shadow: 0 4px 14px rgba(var(--accent-rgb), .16); }
.nat-ver { display: block; margin-top: 6px; font-size: .72rem; font-weight: 600; color: var(--color-accent); }
.nat.inv { background: rgba(0, 131, 0, 0.07); }
.detalle-vista { margin-top: 14px; padding-top: 12px; border-top: 1px solid #e2e8f0; }
.ayuda-vista { font-size: .84rem; color: var(--color-text-muted); margin: 0 0 10px; line-height: 1.5; }
.total-vista { display: flex; justify-content: space-between; margin-top: 10px; padding-top: 8px; border-top: 2px solid #cbd5e1;
  font-size: .95rem; font-weight: 700; }
.total-vista strong { font-variant-numeric: tabular-nums; }

/* ── El resumen: la cuenta del período en dos renglones ── */
.ecuacion { display: grid; grid-template-columns: 1fr auto 1fr auto 1fr; align-items: center; gap: 10px; margin-top: 10px; }
.eq-caja { border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 14px; background: #fff; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.eq-etq { font-size: .72rem; text-transform: uppercase; letter-spacing: .03em; color: var(--color-text-muted); }
.eq-caja strong { font-size: 1.2rem; font-weight: 800; color: var(--color-text); white-space: nowrap; }
.eq-caja small { font-size: .72rem; color: var(--color-text-muted); }
.eq-caja.ing strong { color: #166534; }
.eq-caja.egr strong { color: #c2410c; }
.eq-caja.dif.pos strong { color: #166534; } .eq-caja.dif.neg strong { color: #b91c1c; }
.eq-caja.final { border: 2px solid var(--color-accent); background: rgba(var(--accent-rgb), .05); }
.eq-caja.final strong { color: var(--color-accent); font-size: 1.35rem; }
.eq-op { font-size: 1.6rem; font-weight: 300; color: var(--color-text-muted); text-align: center; }
@media (max-width: 760px) {
  .ecuacion { grid-template-columns: 1fr; gap: 4px; }
  .eq-op { font-size: 1.2rem; line-height: 1; }
}

/* ── El ranking de rubros ── */
.rank { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.rank li { display: grid; grid-template-columns: 26px minmax(0, 1.4fr) minmax(80px, 1fr) auto auto; gap: 12px; align-items: center;
  padding: 6px 8px; border-radius: 8px; }
.rank li:nth-child(odd) { background: #f8fafc; }
.rk-pos { width: 24px; height: 24px; border-radius: 50%; background: var(--color-accent); color: #fff; font-size: .78rem; font-weight: 800;
  display: inline-flex; align-items: center; justify-content: center; }
.rk-nom { font-weight: 700; color: var(--color-text); font-size: .88rem; min-width: 0; }
.rk-nom small { display: block; font-weight: 400; font-size: .74rem; color: var(--color-text-muted); }
.rk-barra { height: 8px; background: #eef1f6; border-radius: 4px; overflow: hidden; }
.rk-barra span { display: block; height: 100%; border-radius: 0 4px 4px 0; }
.rk-imp { font-variant-numeric: tabular-nums; white-space: nowrap; }
.rk-pct { font-size: .76rem; color: var(--color-text-muted); white-space: nowrap; }
@media (max-width: 640px) {
  .rank li { grid-template-columns: 26px minmax(0, 1fr) auto; }
  .rk-barra, .rk-pct { display: none; }
}
/* ── Las tortas del mes ─────────────────────────────────── */
.bloque { margin-bottom: 14px; }
.bloque-cab { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; margin-bottom: 10px; }
.bloque .monto { font-size: 1.35rem; font-variant-numeric: tabular-nums; }
.bloque .monto.ing { color: #166534; }
.bloque .monto.egr { color: #c2410c; }

.nota-pend { margin: 10px 0 0; font-size: .82rem; color: #1e3a5f; background: #eef4fb; border: 1px solid #cddff0; border-radius: 8px; padding: 8px 11px; line-height: 1.5; }
.mes-a-mes { width: 100%; border-collapse: collapse; font-size: .86rem; font-variant-numeric: tabular-nums; }
.mes-a-mes th, .mes-a-mes td { padding: 7px 10px; border-bottom: 1px solid #edf1f6; white-space: nowrap; }
.mes-a-mes th { font-size: .76rem; color: #475569; background: #f8fafc; text-align: left; }
.mes-a-mes .der { text-align: right; }
.mes-a-mes tfoot td { border-top: 2px solid #cbd5e1; border-bottom: none; }
.mes-a-mes .entra { color: #166534; } .mes-a-mes .sale { color: #c2410c; }
.pos { color: #166534; }
.neg { color: #b91c1c; }
.dif-nota { margin: 10px 0 0; font-size: .84rem; color: var(--color-text-muted); line-height: 1.5; }
/* De qué está hecho el saldo al cierre: lo que tiene cada socio en su caja y el resto. */
.cajas-socios { margin-top: 12px; padding: 10px 14px; border-radius: 10px; background: var(--color-surface-2, #eef0f6); }
.cs-titulo { font-size: .8rem; font-weight: 700; color: var(--color-text-muted); text-transform: uppercase; letter-spacing: .03em; margin-bottom: 6px; }
.cs-fila { display: grid; grid-template-columns: minmax(150px, 1.2fr) 2fr auto; gap: 10px; align-items: baseline; padding: 4px 0; font-size: .88rem; }
.cs-fila + .cs-fila { border-top: 1px dotted #c3cad6; }
.cs-cuenta { color: var(--color-text-muted); font-size: .8rem; }
.cs-fila strong { font-variant-numeric: tabular-nums; text-align: right; }
.cs-fila strong.neg { color: #b91c1c; }
.cs-resto .cs-nombre { color: var(--color-text-muted); }
@media (max-width: 640px) { .cs-fila { grid-template-columns: 1fr auto; } .cs-cuenta { grid-column: 1 / -1; grid-row: 2; } }
.dos-tortas { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 28px; }
.torta-caja .ayuda.chica { margin-bottom: 14px; }
.ayuda.chica { font-size: .8rem; margin: 2px 0 0; }

/* Impreso o guardado como PDF: no sale la pantalla sino el informe armado
   para el papel (InformeFlujoImpreso). Antes se imprimía la pantalla y el PDF
   era una captura. En pantalla el informe no se ve. */
.informe-impreso { display: none; }
@media print {
  /* El pie con la empresa y el número de página lo pone config/empresa.js para todos los papeles. */
  @page { size: A4 portrait; margin: 14mm 12mm 16mm; }
  .flujo-root > :not(.informe-impreso) { display: none !important; }
  .informe-impreso { display: block !important; }
  body { background: #fff; }
}

.nota-mov { margin: 12px 0 0; font-size: 0.86rem; color: #7c3d06; background: rgba(180,83,9,0.09);
  padding: 10px 12px; border-radius: 8px; line-height: 1.5; }

.categoria { margin-bottom: 14px; }
.cat-cab { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; cursor: pointer; }
.cat-barra { display: flex; align-items: center; gap: 8px; }
.cat-nombre { font-weight: 700; color: var(--color-accent); font-size: 0.92rem; }
.cat-flecha { color: var(--color-text-muted); font-size: 0.75rem; }
.cat-der strong { font-size: 1rem; }
.pct { font-size: 0.78rem; color: var(--color-text-muted); margin-left: 8px; }
/* La barra de cada categoría: el ancho es su parte de lo que salió; los tramos
   van pegados con un hueco de 2px del color de la tarjeta, cuadrados en el
   arranque y redondeados en la punta. */
.barra { display: flex; gap: 2px; height: 10px; margin-top: 6px; background: #EEF0FB; border-radius: 3px; }
.tramo { height: 100%; min-width: 3px; cursor: default; transition: filter .15s, box-shadow .15s; outline: none; }
.tramo:last-child { border-radius: 0 4px 4px 0; }
.tramo:hover, .tramo:focus-visible { filter: brightness(1.08); box-shadow: 0 0 0 2px rgba(26, 26, 62, .28); }
.cat-sw { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.categoria { transition: background .3s; border-radius: 8px; }
.categoria.resaltada { background: rgba(var(--accent-rgb), .07); box-shadow: 0 0 0 6px rgba(var(--accent-rgb), .07); }
.leyenda-barras { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 4px 0 12px; font-size: .76rem; color: var(--color-text-muted); }
.ley-k { display: inline-flex; align-items: center; gap: 6px; }
.k-color { width: 22px; height: 8px; border-radius: 2px; background: linear-gradient(90deg, #2a78d6 0 25%, #eb6834 25% 50%, #1baf7a 50% 75%, #eda100 75%); }
.k-gris { width: 14px; height: 8px; border-radius: 2px; background: #8a8fa8; }
/* El recuadro: el importe primero, después qué es. */
.tip-flujo { position: fixed; z-index: 400; transform: translateX(-50%); pointer-events: none; background: #1f2937; color: #fff;
  border-radius: 8px; padding: 8px 11px; box-shadow: 0 8px 24px rgba(15, 23, 42, .25); font-size: .8rem; min-width: 190px; }
.tip-valor { font-size: 1rem; font-weight: 800; }
.tip-fila { display: flex; align-items: center; gap: 7px; margin-top: 2px; color: #e5e7eb; }
.tip-k { width: 14px; height: 3px; border-radius: 2px; flex: none; }
.tip-sub { margin-top: 3px; color: #9ca3af; font-size: .74rem; }

.rubros { margin-top: 8px; padding-left: 12px; border-left: 2px solid var(--color-surface-2); }
.rubro-fila { display: grid; grid-template-columns: minmax(0, 1fr) minmax(60px, 140px) auto; align-items: center; gap: 12px; padding: 4px 0; font-size: 0.85rem; }
.rubro-fila strong { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.rubro-barra { height: 6px; background: #EEF0FB; border-radius: 3px; overflow: hidden; }
.rubro-barra span { display: block; height: 100%; border-radius: 0 3px 3px 0; }
.sin-clasificar { color: #b45309; font-style: italic; }
.atar-cheques { margin-left: 6px; font-style: normal; font-weight: 700; font-size: 0.78rem; color: var(--color-accent, #1e3a5f); white-space: nowrap; }
/* Por rubro / por obra, dentro de una categoría abierta. */
.vista-cat { display: inline-flex; gap: 2px; padding: 2px; margin-bottom: 6px; border-radius: 8px; background: var(--color-surface-2, #eef0f6); }
.vc-btn { border: 0; background: transparent; padding: 3px 10px; border-radius: 6px; font-size: 0.75rem; font-weight: 600;
  color: var(--color-text-muted); cursor: pointer; }
.vc-btn.activo { background: #fff; color: var(--color-accent); box-shadow: 0 1px 2px rgba(15, 23, 42, .12); }
.pct-obra { margin-left: 8px; font-size: 0.72rem; color: var(--color-text-muted); font-variant-numeric: tabular-nums; }
.sin-obra { color: var(--color-text-muted); }
.marca-nat { font-size: 0.7rem; background: rgba(90,96,128,0.15); color: var(--color-text-muted);
  padding: 1px 6px; border-radius: 8px; margin-left: 6px; }

.total-general { display: flex; justify-content: space-between; align-items: baseline;
  border-top: 2px solid var(--color-accent); margin-top: 16px; padding-top: 12px; }
.total-general span { font-weight: 800; color: var(--color-accent); letter-spacing: 0.03em; }
.total-general strong { font-size: 1.35rem; color: var(--color-accent); }

.grupo-rubros { margin-bottom: 18px; }
.grupo-titulo { font-weight: 700; color: var(--color-accent); font-size: 0.9rem; margin-bottom: 6px;
  background: #EEF0FB; padding: 6px 10px; border-radius: 6px; }
.sel-nat { font-size: 0.82rem; padding: 3px 6px; }
.obs { font-size: 0.78rem; color: var(--color-text-muted); }
tr.inactivo td { opacity: 0.5; }

.totales { text-align: right; margin-top: 12px; font-size: 0.92rem; }
.fila { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.form-group { margin-bottom: 14px; }
.form-group small { display: block; margin-top: 4px; font-size: 0.78rem; color: var(--color-text-muted); }
.btn-chico { border: none; border-radius: 6px; padding: 5px 12px; font-size: 0.8rem; cursor: pointer;
  font-weight: 600; background: rgba(var(--accent-rgb),0.12); color: var(--color-accent); }
.btn-chico.btn-anular { background: rgba(180,83,9,0.12); color: #b45309; }
.btn-chico.btn-plano { background: #eef2f7; color: #334155; align-self: flex-end; }

.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb),0.3); backdrop-filter: blur(3px);
  z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 500px; max-height: 88vh;
  overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb),0.2); }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 18px 20px;
  border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
.entro-salio { margin: 12px 0 0; font-size: .9rem; color: var(--color-text); }
.sin-pago { margin-top: 8px; color: var(--color-text); }
.sin-pago summary { cursor: pointer; font-weight: 700; }
.sin-pago table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 0.88rem; }
.sin-pago th, .sin-pago td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--color-surface-2, #e2e8f0); }
.sin-pago .num { text-align: right; white-space: nowrap; }
</style>
