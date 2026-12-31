<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div class="card-title" style="margin:0;">🏦 Conciliación bancaria</div>
        <button v-if="detalle" @click="volverAlListado" class="btn-action btn-plano">
          <i class="fas fa-arrow-left"></i> Ver todos los resúmenes
        </button>
      </div>
      <p class="ayuda">
        Subí el resumen del banco y el sistema propone con qué va cada movimiento: un cheque, uno o varios gastos,
        un socio, una inversión, un cobro. <strong>Nada se aplica solo</strong>: cada propuesta dice por qué la hizo
        y vos confirmás. Al confirmar un cheque, se le carga la fecha en que lo debitó el banco.
        Con todo enganchado, el resumen se lee clasificado, como la hoja de conciliación.
      </p>
    </div>

    <!-- ── Subir ─────────────────────────────────────────────────────── -->
    <div v-if="!detalle" class="card" style="margin-bottom:14px;">
      <div class="card-title">Subir un resumen</div>
      <div class="subir">
        <input ref="archivo" type="file" multiple accept=".pdf,.xlsx,.xls,.xltx,.xltm,.xlsm,.csv,.jpg,.jpeg,.png,.webp" @change="elegirArchivo" />
        <input v-if="archivosElegidos.length <= 1" type="text" v-model="banco" placeholder="Banco (opcional)" class="campo-banco" />
        <button @click="subir" class="btn-action" :disabled="!archivosElegidos.length || subiendo">
          <span v-if="subiendo"><i class="fas fa-spinner fa-spin"></i> Leyendo el resumen... (un PDF puede tardar un par de minutos)</span>
          <span v-else><i class="fas fa-upload"></i> Subir y analizar{{ archivosElegidos.length > 1 ? ` (${archivosElegidos.length} archivos)` : '' }}</span>
        </button>
      </div>
      <p class="ayuda-chica">
        <strong>Conviene subir los archivos tal como los baja el banco</strong>, los dos juntos: el PDF (o el CSV) del BSE y el Excel del Galicia.
        Traen el CUIT de a quién se le pagó y todos los renglones, así el saldo cierra y casi todo sale verificado solo.
        Cada uno arma su resumen y quedan como solapas, uno por banco. Una planilla armada a mano también se lee, y una foto o un PDF escaneado los lee la IA.
      </p>
    </div>

    <!-- ── Listado de resúmenes ──────────────────────────────────────── -->
    <div v-if="!detalle" class="card">
      <div class="card-title">📋 Resúmenes cargados</div>
      <div v-if="extractos.length === 0" style="color:var(--color-text-muted); font-size:0.9rem;">
        Todavía no se cargó ningún resumen.
      </div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr><th>Banco</th><th>Período</th><th>Archivo</th><th>Leído</th><th class="der">Saldo al cierre</th><th>Movimientos</th><th>Falta conciliar</th><th>Acciones</th></tr>
          </thead>
          <tbody>
            <tr v-for="e in extractos" :key="e.id">
              <td><strong>{{ e.banco || '—' }}</strong></td>
              <td>{{ formatFecha(e.periodo_desde) }} → {{ formatFecha(e.periodo_hasta) }}</td>
              <td class="truncar" :title="e.archivo_nombre">{{ e.archivo_nombre || '—' }}</td>
              <td>
                <span :class="['badge', e.origen_parseo === 'claude' ? 'badge-ia' : 'badge-directo']">
                  {{ { claude: 'por la IA', pdf: 'del PDF', planilla: 'de la planilla' }[e.origen_parseo] || e.origen_parseo }}
                </span>
              </td>
              <td class="der">{{ e.saldo_final !== null && e.saldo_final !== undefined ? '$ ' + formatMonto(e.saldo_final) : '—' }}</td>
              <td>{{ e.conteo.total }}</td>
              <td>
                <span v-if="e.conteo.pendientes === 0" class="badge badge-listo">
                  <i class="fas fa-check"></i> Todo conciliado
                </span>
                <span v-else class="badge badge-falta">
                  <i class="fas fa-clock"></i> {{ e.conteo.pendientes }} pendiente(s)
                </span>
              </td>
              <td style="white-space:nowrap;">
                <button @click="abrir(e.id)" class="btn-sm btn-ver" title="Abrir"><i class="fas fa-eye"></i></button>
                <a v-if="e.archivo_url" :href="e.archivo_url" target="_blank" rel="noopener" class="btn-sm btn-ver" title="Ver el archivo original">
                  <i class="fas fa-paperclip"></i>
                </a>
                <button v-if="authStore.isAdmin" @click="borrar(e)" class="btn-sm btn-delete" title="Eliminar"><i class="fas fa-trash"></i></button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- ── Detalle ───────────────────────────────────────────────────── -->
    <template v-if="detalle">
      <!-- Los otros bancos del mismo período: el Excel de la contadora trae el
           BSE y el Galicia juntos, y se arma un resumen de cada uno. -->
      <div v-if="hermanos.length > 1" class="bancos">
        <span class="bancos-l">Bancos de este período:</span>
        <button v-for="h in hermanos" :key="h.id" :class="['banco-tab', { activa: h.id === detalle.extracto.id }]" @click="h.id !== detalle.extracto.id && abrir(h.id)">
          <i class="fas fa-building-columns"></i> <strong>{{ h.banco || 'Sin banco' }}</strong>
          <span class="banco-sub">{{ h.pendientes ? `${h.pendientes} de ${h.total} pendientes` : `${h.total} · todo conciliado` }}</span>
        </button>
      </div>

      <div class="card" style="margin-bottom:14px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:12px;">
          <div>
            <div class="titulo-banco">
              <i class="fas fa-building-columns"></i> {{ detalle.extracto.banco || 'Banco sin nombre' }}
              <span v-if="detalle.extracto.cuenta" class="titulo-cuenta">cuenta {{ detalle.extracto.cuenta }}</span>
            </div>
            <div style="font-size:0.88rem; color:var(--color-text-muted);">
              Del {{ formatFecha(detalle.extracto.periodo_desde) }} al {{ formatFecha(detalle.extracto.periodo_hasta) }}
              · {{ detalle.resumen.total }} movimientos · {{ detalle.extracto.archivo_nombre }}
            </div>
            <div :class="['control-lectura', controlLectura.ok ? 'cl-ok' : 'cl-mal']">
              <i :class="controlLectura.ok ? 'fas fa-circle-check' : 'fas fa-triangle-exclamation'"></i> {{ controlLectura.texto }}
              <button v-if="saldo?.signos_al_reves" class="btn-sm btn-ok" :disabled="guardando" @click="corregirSignos">
                <i class="fas fa-plus-minus"></i> Corregir los signos
              </button>
            </div>
            <div v-if="detalle.extracto.observaciones" class="aviso">
              <i class="fas fa-triangle-exclamation"></i> {{ detalle.extracto.observaciones }}
            </div>
          </div>
          <div class="marcadores">
            <div class="marcador ok"><span class="n">{{ pctTexto(cuenta('hecho'), detalle.resumen.total) }}</span><span class="l">resuelto</span></div>
            <div class="marcador"><span class="n">{{ detalle.resumen.pendientes }}</span><span class="l">pendientes</span></div>
          </div>
        </div>

        <!-- La cuenta del banco: si cierra, y si empalma con el resumen anterior. -->
        <div v-if="saldo" class="cuenta-banco">
          <div class="cb-paso"><span class="l">Saldo al inicio</span><span class="v">$ {{ formatMonto(saldo.saldo_inicial) }}</span></div>
          <div class="cb-op">+</div>
          <div class="cb-paso"><span class="l">Entró</span><span class="v entra">$ {{ formatMonto(saldo.creditos) }}</span></div>
          <div class="cb-op">−</div>
          <div class="cb-paso"><span class="l">Salió</span><span class="v sale">$ {{ formatMonto(saldo.debitos) }}</span></div>
          <div class="cb-op">=</div>
          <div class="cb-paso"><span class="l">Saldo al cierre</span><span class="v">$ {{ formatMonto(saldo.saldo_calculado ?? saldo.saldo_final) }}</span></div>
          <div class="cb-estado">
            <span v-if="saldo.cierra === true && !saldo.renglones_que_no_cierran" class="badge badge-listo"><i class="fas fa-check"></i> Cierra con el banco</span>
            <span v-else-if="saldo.cierra === false" class="badge badge-falta">
              No cierra: el banco dice $ {{ formatMonto(saldo.saldo_final) }}
            </span>
            <span v-if="saldo.renglones_que_no_cierran" class="badge badge-falta">
              {{ saldo.renglones_que_no_cierran }} renglón(es) no cierran con el saldo del banco
            </span>
          </div>
        </div>
        <div v-if="saldo?.continuidad" class="sub" style="margin-top:6px;">
          <template v-if="saldo.continuidad.coincide === true">
            <i class="fas fa-link" style="color:#15803d;"></i> Empalma con el resumen anterior (al {{ formatFecha(saldo.continuidad.anterior_hasta) }}).
          </template>
          <template v-else-if="saldo.continuidad.coincide === false">
            <i class="fas fa-triangle-exclamation" style="color:#b45309;"></i>
            El resumen anterior (al {{ formatFecha(saldo.continuidad.anterior_hasta) }}) cerró en $ {{ formatMonto(saldo.continuidad.saldo_final_anterior) }}
            y este arranca en $ {{ formatMonto(saldo.saldo_inicial) }}: $ {{ formatMonto(saldo.continuidad.diferencia) }} de diferencia.
          </template>
          <template v-if="saldo.continuidad.falta_un_resumen"> Falta un resumen entre los dos.</template>
        </div>
        <div class="avance">
          <div class="av-linea">
            <span class="av-t">Salió</span>
            <div class="av-barra"><div class="av-ok" :style="{ width: pct(detalle.resumen.debitos_conciliados, -detalle.resumen.debitos) }"></div></div>
            <span class="av-n"><strong>{{ pctTexto(detalle.resumen.debitos_conciliados, -detalle.resumen.debitos) }}</strong> conciliado · $ {{ formatMonto(detalle.resumen.debitos_conciliados) }} de $ {{ formatMonto(-detalle.resumen.debitos) }}</span>
          </div>
          <div class="av-linea">
            <span class="av-t">Entró</span>
            <div class="av-barra"><div class="av-ok entra-fondo" :style="{ width: pct(detalle.resumen.creditos_conciliados, detalle.resumen.creditos) }"></div></div>
            <span class="av-n"><strong>{{ pctTexto(detalle.resumen.creditos_conciliados, detalle.resumen.creditos) }}</strong> conciliado · $ {{ formatMonto(detalle.resumen.creditos_conciliados) }} de $ {{ formatMonto(detalle.resumen.creditos) }}</span>
          </div>
        </div>
      </div>

      <div class="solapas">
        <button :class="['solapa', { activa: vista === 'conciliar' }]" @click="vista = 'conciliar'"><i class="fas fa-link"></i> Conciliar</button>
        <button :class="['solapa', { activa: vista === 'hoja' }]" @click="abrirHoja"><i class="fas fa-table-list"></i> Extracto clasificado</button>
      </div>

      <!-- ── Conciliar ─────────────────────────────────────────────────────
           En el orden en que se trabaja (lo pidió un socio, 18/11/2026): primero lo
           que el banco confirma, después lo que hay que cargar desde el resumen,
           aparte lo que hay que verificar (con sus opciones y su porcentaje de
           coincidencia) y al final lo que no tiene propuesta. -->
      <template v-if="vista === 'conciliar'">
        <div v-if="repetidos.length" class="card aviso-fuerte">
          <i class="fas fa-triangle-exclamation"></i>
          Hay otro resumen del {{ nombreBanco }} para estas mismas fechas: {{ repetidos.map((r) => `«${r.archivo_nombre || 'sin nombre'}»`).join(', ') }}.
          Es el mismo mes subido dos veces. Conciliá uno solo y borrá el otro desde la lista de resúmenes.
        </div>

        <!-- Conciliados con algo que después se borró (pedido de un socio, 21/12/2026): el
             renglón seguía «conciliado» y solo al desplegarlo decía «(ya no existe)». -->
        <div v-if="conBorrado.length" class="card aviso-fuerte">
          <div><i class="fas fa-triangle-exclamation"></i>
            <strong>{{ conBorrado.length === 1 ? 'Un movimiento está conciliado' : `${conBorrado.length} movimientos están conciliados` }} con algo que se borró.</strong>
            Para el banco cuentan como conciliados, pero en el sistema ya no hay nada que los respalde: hay que engancharlos de nuevo.</div>
          <div v-for="m in conBorrado" :key="m.id" class="borrado-fila">
            <div class="borrado-mov">
              <span class="nw">{{ formatFecha(m.fecha) }}</span>
              <span class="desc">{{ m.descripcion || '—' }}</span>
              <strong :class="Number(m.importe) < 0 ? 'sale' : 'entra'">{{ signo(m) }}$ {{ formatMonto(Math.abs(m.importe)) }}</strong>
            </div>
            <div v-for="(d, i) in m.destinos.filter((x) => x.borrado)" :key="i" class="borrado-det">
              Estaba enganchado a <strong>{{ d.etiqueta }}</strong>, que se borró{{ d.borrado_el ? ` el ${formatFecha(d.borrado_el)}` : '' }}.
              <template v-if="d.reemplazo"> Lo reemplaza <strong>{{ d.reemplazo.etiqueta }}</strong><span v-if="d.reemplazo.detalle"> ({{ d.reemplazo.detalle }})</span>.</template>
              <span v-if="authStore.canModify" class="borrado-acc">
                <button v-if="d.reemplazo" class="btn-sm btn-ok" :disabled="guardando" @click="reenganchar(m, d)"><i class="fas fa-link"></i> Enganchar a ese</button>
                <button class="btn-sm btn-plano-sm" :disabled="guardando" @click="soltar(m)"><i class="fas fa-rotate-left"></i> Soltar</button>
              </span>
            </div>
          </div>
        </div>

        <div class="card" style="margin-bottom:14px;">
          <div class="mov-cab">
            <div class="card-title" style="margin:0;">El {{ nombreBanco }} contra lo cargado en el sistema</div>
            <div class="cab-der">
              <input type="text" v-model="busqueda" class="buscar" placeholder="Buscar: descripción, CUIT, importe…" />
              <button class="btn-sm btn-plano-sm" @click="ayuda = !ayuda"><i class="fas fa-circle-question"></i> {{ ayuda ? 'Ocultar' : 'Cómo se lee' }}</button>
            </div>
          </div>
          <div v-if="ayuda" class="ayuda-pasos">
            Para cada renglón del banco el sistema busca lo cargado por el <strong>mismo importe</strong> (un cheque, un gasto, un retiro, un cobro…)
            y mira qué más coincide. La <strong>coincidencia</strong> lo dice en porcentaje: solo el importe es 40 %; importe y fecha del mismo día,
            63 %; además el nombre, 85 %; además el CUIT o el número de cheque, 100 %. Si lo cargado está a más
            de 10 días del banco y no coincide un número, queda para verificar: puede ser el del mes anterior o el siguiente. Si hay dos igual de parecidos, se reparte entre los dos.
            Nada se aplica solo.
            <ol>
              <li><strong>Verificado</strong> (85 % o más): coincide con el banco. Se confirma todo junto.</li>
              <li><strong>Falta en el sistema</strong>: los impuestos y comisiones que cobró el banco. Se cargan desde acá, uno por concepto con el total del mes.</li>
              <li><strong>Necesita verificación</strong>: hay algo cargado por ese importe, pero no alcanza para estar seguros. Elegí entre las opciones.</li>
              <li><strong>Sin propuesta</strong>: no hay nada cargado por ese importe. Cargalo y volvé (aparece solo), o buscalo si está con otro importe.</li>
            </ol>
          </div>
          <div class="barra-pasos">
            <div v-for="s in SECCIONES" :key="s.id" v-show="cuenta(s.id)" :class="['bp', 'g-' + s.id]" :style="{ width: pct(cuenta(s.id), detalle.resumen.total) }" :title="`${s.titulo}: ${cuenta(s.id)}`"></div>
          </div>
          <div class="pasos">
            <button v-for="s in SECCIONES" :key="s.id" :class="['paso', 'g-' + s.id, { vacio: !cuenta(s.id) }]" @click="irA(s.id)">
              <div class="paso-cab">
                <span v-if="s.n" class="paso-n">{{ s.n }}</span><i v-else :class="s.icono"></i>
                <span class="paso-t">{{ s.titulo }}</span>
              </div>
              <div class="paso-num">{{ cuenta(s.id) }} <span class="paso-pct">{{ pctTexto(cuenta(s.id), detalle.resumen.total) }}</span></div>
              <div class="paso-imp">$ {{ formatMonto(suma(s.id)) }}</div>
              <div class="paso-d">{{ s.que }}</div>
              <div v-if="conteos[s.id].banco && conteos[s.id].banco < cuenta(s.id)" class="paso-d paso-nota">{{ conteos[s.id].banco }} son renglones de impuestos y comisiones, que van juntos por concepto.</div>
            </button>
          </div>
        </div>

        <!-- 1 · Verificado -->
        <div ref="sec-verificado" class="card seccion-card g-verificado">
          <div class="sec-cab">
            <div>
              <div class="sec-tit"><span class="paso-n">1</span> Verificado: está en el sistema y coincide con el banco</div>
              <div class="sub">Coinciden el importe y además el número de cheque, el CUIT o el nombre (85 % o más). No hace falta revisarlos de a uno.</div>
            </div>
            <button v-if="authStore.canModify && (aConfirmar.length || loteBanco.ya_registrados.length)" @click="confirmarVerificado" class="btn-action" :disabled="guardando">
              <i class="fas fa-check-double"></i> Confirmar todo lo verificado ({{ aConfirmar.length + renglones(loteBanco.ya_registrados) }})
            </button>
          </div>
          <div v-if="!movs.verificado.length && !loteBanco.ya_registrados.length" class="vacio-sec">Nada por ahora.</div>
          <div v-if="movs.verificado.length" class="table-wrapper lista-larga">
            <table class="tabla-mov">
              <thead><tr><th>Fecha</th><th>Lo que dice el banco</th><th class="der">Importe</th><th>Va con</th><th>Coincidencia</th><th></th></tr></thead>
              <tbody>
                <tr v-for="m in movs.verificado" :key="m.id">
                  <td class="nw">{{ formatFecha(m.fecha) }}</td>
                  <td><div class="desc">{{ m.descripcion || '—' }}</div><div v-if="m.referencia" class="sub">Ref. {{ m.referencia }}</div></td>
                  <td class="der" :class="Number(m.importe) < 0 ? 'sale' : 'entra'">{{ signo(m) }}$ {{ formatMonto(Math.abs(m.importe)) }}</td>
                  <td v-if="m.nota"><span class="sub"><i class="fas fa-circle-info"></i> No se carga: {{ m.nota }}</span></td>
                  <td v-else>
                    <span class="etiqueta">{{ m.propuesta.etiqueta }}</span>
                    <div v-if="m.propuesta.donde" class="sub donde">{{ m.propuesta.donde }}</div>
                    <div v-if="m.propuesta.detalle" class="sub">{{ m.propuesta.detalle }}</div>
                    <div class="razones"><span v-for="(r, i) in razones(m.propuesta)" :key="i" :class="['razon', r.aviso ? 'razon-aviso' : 'razon-ok']">{{ r.texto }}</span></div>
                  </td>
                  <td><span v-if="!m.nota" :class="['coinc', nivel(coinc(m.propuesta))]"><span class="coinc-barra"><span :style="{ width: coinc(m.propuesta) + '%' }"></span></span>{{ coinc(m.propuesta) }} %</span></td>
                  <td class="acciones">
                    <template v-if="authStore.canModify">
                      <button v-if="m.nota" @click="ignorar(m)" class="btn-sm btn-plano-sm"><i class="fas fa-ban"></i> No va</button>
                      <button v-else @click="confirmar(m)" class="btn-sm btn-ok"><i class="fas fa-check"></i> Confirmar</button>
                    </template>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="loteBanco.ya_registrados.length" class="sub-bloque">
            <div class="sub-tit">Impuestos y comisiones del banco que ya estaban cargados por el mismo total</div>
            <table class="tabla-mov">
              <tbody>
                <tr v-for="x in loteBanco.ya_registrados" :key="'y' + x.clave">
                  <td>{{ x.etiqueta }}<div class="sub">{{ x.cantidad }} renglón(es) del {{ formatFecha(x.desde) }} al {{ formatFecha(x.hasta) }}</div></td>
                  <td class="der sale">$ {{ formatMonto(x.importe) }}</td>
                  <td v-if="x.tramos">= {{ x.gasto }}<div class="sub">{{ x.nota }}</div></td>
                  <td v-else>= "{{ x.gasto }}" del {{ formatFecha(x.fecha_gasto) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- 2 · Falta en el sistema: se carga desde el resumen -->
        <div ref="sec-cargar" class="card seccion-card g-cargar">
          <div class="sec-cab">
            <div>
              <div class="sec-tit"><span class="paso-n">2</span> Está en el banco y falta en el sistema: se carga desde acá</div>
              <div class="sub">Los impuestos y comisiones que cobró el {{ nombreBanco }}. Se carga un gasto de casa central por concepto, con el total del mes, pagado por débito.
                Si ya había uno por otro importe, se corrige con lo que dice el banco.</div>
            </div>
            <button v-if="authStore.canModify && aCargar.length" @click="cargarDelBanco" class="btn-action" :disabled="guardando">
              <i class="fas fa-file-circle-plus"></i> Cargar {{ aCargar.length === 1 ? 'este concepto' : `estos ${aCargar.length} conceptos` }} ($ {{ formatMonto(aCargar.reduce((s, x) => s + x.importe, 0)) }})
            </button>
          </div>
          <div v-if="!loteBanco.a_corregir.length && !loteBanco.a_registrar.length" class="vacio-sec">Nada para cargar.</div>
          <div v-else class="table-wrapper">
            <table class="tabla-mov">
              <thead><tr><th>Concepto</th><th class="der">Renglones</th><th class="der">Banco</th><th class="der">Sistema</th><th>Qué se hace</th></tr></thead>
              <tbody>
                <template v-for="x in loteBanco.a_corregir" :key="'c' + x.clave">
                <tr>
                  <td>{{ x.etiqueta }}<div class="sub">{{ formatFecha(x.desde) }} al {{ formatFecha(x.hasta) }}</div>
                    <button class="link" @click="alternarRenglones(x)">{{ abierto(x) ? 'ocultar' : 'ver' }} los renglones</button></td>
                  <td class="der">{{ x.cantidad }}</td><td class="der">$ {{ formatMonto(x.importe) }}</td><td class="der">$ {{ formatMonto(x.importe_sistema) }}</td>
                  <td><span class="badge badge-corregir">Se corrige</span> "{{ x.gasto }}" de $ {{ formatMonto(x.importe_sistema) }} a $ {{ formatMonto(x.importe) }}
                    <span class="sub">({{ x.diferencia > 0 ? 'faltaban' : 'sobraban' }} $ {{ formatMonto(Math.abs(x.diferencia)) }})</span>
                    <div v-if="x.nota" class="sub">{{ x.nota }}</div></td>
                </tr>
                <tr v-if="abierto(x)" class="renglones-fila"><td colspan="5">
                  <div v-for="m in renglonesDe(x)" :key="m.id" class="renglon-lote">
                    <span class="nw">{{ formatFecha(m.fecha) }}</span><span class="desc">{{ m.descripcion }}</span>
                    <span class="sale">$ {{ formatMonto(Math.abs(m.importe)) }}</span>
                    <button v-if="authStore.canModify" class="btn-sm btn-ver" @click="abrirBuscador(m)"><i class="fas fa-magnifying-glass"></i> Buscar</button>
                  </div></td></tr>
                </template>
                <template v-for="x in loteBanco.a_registrar" :key="'r' + x.clave">
                <tr>
                  <td>{{ x.etiqueta }}<div class="sub">{{ formatFecha(x.desde) }} al {{ formatFecha(x.hasta) }}</div>
                    <button class="link" @click="alternarRenglones(x)">{{ abierto(x) ? 'ocultar' : 'ver' }} los renglones</button></td>
                  <td class="der">{{ x.cantidad }}</td><td class="der">$ {{ formatMonto(x.importe) }}</td><td class="der">—</td>
                  <td v-if="x.ya_cargados?.length">
                    <span class="badge badge-falta">No se carga</span> Ya está cargado en el sistema, en otro rubro:
                    <div v-for="(y, i) in x.ya_cargados" :key="i" class="sub">· {{ y.etiqueta }}</div>
                    <div class="sub">Enganchá cada renglón con «Buscar» a ese gasto. Cargarlo de nuevo lo contaría dos veces.</div></td>
                  <td v-else><span class="badge badge-directo">Se carga</span> {{ x.rubro }}{{ x.concepto ? ` → ${x.concepto}` : '' }}, el {{ formatFecha(x.fecha) }}
                    <div v-if="x.nota" class="sub">{{ x.nota }}</div></td>
                </tr>
                <tr v-if="abierto(x)" class="renglones-fila"><td colspan="5">
                  <div v-for="m in renglonesDe(x)" :key="m.id" class="renglon-lote">
                    <span class="nw">{{ formatFecha(m.fecha) }}</span><span class="desc">{{ m.descripcion }}</span>
                    <span class="sale">$ {{ formatMonto(Math.abs(m.importe)) }}</span>
                    <span v-if="yaCargadoDe(x, m)" class="sub">→ {{ yaCargadoDe(x, m) }}</span>
                    <button v-if="authStore.canModify" class="btn-sm btn-ver" @click="abrirBuscador(m)"><i class="fas fa-magnifying-glass"></i> Buscar</button>
                  </div></td></tr>
                </template>
              </tbody>
            </table>
          </div>
        </div>

        <!-- 3 · Necesita verificación -->
        <div ref="sec-verificar" class="card seccion-card g-verificar">
          <div class="sec-tit"><span class="paso-n">3</span> Necesita verificación</div>
          <div class="sub" style="margin-bottom:10px;">Hay algo cargado por el mismo importe, pero no alcanza para estar seguros. Cada movimiento trae sus opciones con el porcentaje de coincidencia: elegí la que corresponde.</div>
          <div v-if="!movs.verificar.length && !loteBanco.a_revisar.length" class="vacio-sec">Nada para verificar.</div>
          <div v-for="m in movs.verificar" :key="m.id" class="verif">
            <div class="verif-mov">
              <span class="nw">{{ formatFecha(m.fecha) }}</span>
              <span class="desc">{{ m.descripcion || '—' }}</span>
              <strong :class="Number(m.importe) < 0 ? 'sale' : 'entra'">{{ signo(m) }}$ {{ formatMonto(Math.abs(m.importe)) }}</strong>
            </div>
            <div v-if="m.aviso_cheque" class="aviso-cheque"><i class="fas fa-triangle-exclamation"></i> {{ m.aviso_cheque }}</div>
            <div v-if="m.nota" class="opcion"><div class="op-izq"><div class="razones"><span class="razon razon-aviso">{{ m.nota }}</span></div>
              <div v-for="(p, j) in m.pistas || []" :key="j" class="pista"><i class="fas fa-lightbulb"></i> {{ p.texto }}</div>
              <div v-if="m.analisis_ia" :class="['ia', 'ia-' + m.analisis_ia.confianza]">
                <div><i class="fas fa-robot"></i> <strong>{{ mayuscula(m.analisis_ia.que_es) }}.</strong> {{ textoDonde(m) }}</div>
                <div class="sub">{{ m.analisis_ia.explicacion }}</div>
              </div></div></div>
            <div class="opciones">
              <div v-for="(o, i) in opcionesDe(m)" :key="i" class="opcion">
                <div class="op-izq">
                  <div class="op-tit"><span class="op-letra">{{ 'ABCDEF'[i] }}</span> {{ o.etiqueta }}</div>
                  <div v-if="o.donde" class="sub donde">{{ o.donde }}</div>
                  <ul v-if="o.tipo === 'varios'" class="partes">
                    <li v-for="(p, j) in o.partes" :key="j">{{ p.etiqueta }}{{ p.detalle ? ` · ${p.detalle}` : '' }}{{ p.donde ? ` · ${p.donde}` : '' }} — $ {{ formatMonto(p.importe) }}</li>
                  </ul>
                  <div v-else class="sub">{{ [o.detalle, o.fecha ? `del ${formatFecha(o.fecha)}` : ''].filter(Boolean).join(' · ') }}</div>
                  <div class="razones"><span v-for="(r, j) in razones(o)" :key="j" :class="['razon', r.aviso ? 'razon-aviso' : 'razon-ok']">{{ r.texto }}</span></div>
                </div>
                <div class="op-der">
                  <span :class="['coinc', 'grande', nivel(coinc(o))]"><span class="coinc-barra"><span :style="{ width: coinc(o) + '%' }"></span></span>{{ coinc(o) }} %</span>
                  <button v-if="authStore.canModify" class="btn-sm btn-ok" @click="usarOpcion(m, o, i)"><i class="fas fa-check"></i> Usar esta</button>
                </div>
              </div>
            </div>
            <div v-if="authStore.canModify" class="verif-pie">
              <button class="btn-sm btn-ver" @click="abrirBuscador(m)"><i class="fas fa-magnifying-glass"></i> Ninguna: buscar otra</button>
              <button class="btn-sm btn-plano-sm" @click="ignorar(m)"><i class="fas fa-ban"></i> No va con nada</button>
            </div>
          </div>
          <div v-for="x in loteBanco.a_revisar" :key="'v' + x.clave" class="verif">
            <div class="verif-mov">
              <span class="nw">{{ formatFecha(x.desde) }} al {{ formatFecha(x.hasta) }}</span>
              <span class="desc">{{ x.etiqueta }} · {{ x.cantidad }} renglón(es) del banco</span>
              <strong class="sale">−$ {{ formatMonto(x.importe) }}</strong>
            </div>
            <div class="opcion">
              <div class="op-izq">
                <div class="op-tit"><i class="fas fa-building-columns"></i> En el sistema: {{ x.importe_sistema !== undefined ? '$ ' + formatMonto(x.importe_sistema) : 'nada que se pueda comparar' }}</div>
                <div v-for="gs in x.gastos || []" :key="gs.id" class="sub">· "{{ gs.descripcion }}" del {{ formatFecha(gs.fecha) }}: $ {{ formatMonto(gs.libre) }}</div>
                <div class="razones"><span class="razon razon-aviso">{{ mayuscula(x.motivo) }}</span></div>
                <div v-if="x.nota" class="sub">{{ x.nota }}</div>
                <button class="link" @click="alternarRenglones(x)">{{ abierto(x) ? 'ocultar' : 'ver' }} los {{ x.cantidad }} renglones, para engancharlos de a uno</button>
                <div v-if="abierto(x)">
                  <div v-for="m in renglonesDe(x)" :key="m.id" class="renglon-lote">
                    <span class="nw">{{ formatFecha(m.fecha) }}</span><span class="desc">{{ m.descripcion }}</span>
                    <span class="sale">$ {{ formatMonto(Math.abs(m.importe)) }}</span>
                    <button v-if="authStore.canModify" class="btn-sm btn-ver" @click="abrirBuscador(m)"><i class="fas fa-magnifying-glass"></i> Buscar</button>
                  </div>
                </div>
              </div>
              <div class="op-der"><span class="sub">Se corrige el gasto desde Gastos de oficina y se vuelve a abrir el resumen, o se engancha cada renglón con «Buscar».</span></div>
            </div>
          </div>
        </div>

        <!-- 4 · Sin propuesta -->
        <div ref="sec-sin" class="card seccion-card g-sin">
          <div class="sec-cab" style="margin-bottom:0;">
            <div class="sec-tit"><span class="paso-n">4</span> Sin propuesta: no hay nada cargado por ese importe</div>
            <button v-if="authStore.canModify && paraIA.length" class="btn-action btn-ia" :disabled="revisandoIA" @click="revisarConIA">
              <span v-if="revisandoIA"><i class="fas fa-spinner fa-spin"></i> La IA está mirando…</span>
              <span v-else><i class="fas fa-robot"></i> Que la IA revise {{ paraIA.length === 1 ? 'este' : `estos ${paraIA.length}` }}</span>
            </button>
          </div>
          <div class="sub" style="margin-bottom:8px;">Si falta cargarlo, cargalo desde su pantalla y volvé: aparece solo, arriba. Si está cargado con otro importe o en otra fecha, buscalo.
            <template v-if="conPistas"> En {{ conPistas }} el sistema encontró pistas de dónde puede estar (💡): no se enganchan solas, dicen dónde mirar.</template></div>
          <div v-if="!movs.sin.length" class="vacio-sec">Nada sin propuesta.</div>
          <div v-else class="table-wrapper">
            <table class="tabla-mov">
              <thead><tr><th>Fecha</th><th>Lo que dice el banco</th><th class="der">Importe</th><th></th></tr></thead>
              <tbody>
                <tr v-for="m in movs.sin" :key="m.id">
                  <td class="nw">{{ formatFecha(m.fecha) }}</td>
                  <td><div class="desc">{{ m.descripcion || '—' }}</div>
                    <div v-if="m.referencia" class="sub">Ref. {{ m.referencia }}</div>
                    <div v-if="m.aviso_cheque" class="aviso-cheque"><i class="fas fa-triangle-exclamation"></i> {{ m.aviso_cheque }}</div>
                    <div v-if="m.contraparte?.cuit" class="sub"><i class="fas fa-user"></i> CUIT {{ m.contraparte.cuit }}</div>
                    <div v-for="(p, j) in m.pistas || []" :key="j" class="pista"><i class="fas fa-lightbulb"></i> {{ p.texto }}</div>
                    <div v-if="m.analisis_ia" :class="['ia', 'ia-' + m.analisis_ia.confianza]">
                      <div><i class="fas fa-robot"></i> <strong>{{ mayuscula(m.analisis_ia.que_es) }}.</strong> {{ textoDonde(m) }}</div>
                      <div class="sub">{{ m.analisis_ia.explicacion }}</div>
                    </div></td>
                  <td class="der" :class="Number(m.importe) < 0 ? 'sale' : 'entra'">{{ signo(m) }}$ {{ formatMonto(Math.abs(m.importe)) }}</td>
                  <td class="acciones">
                    <template v-if="authStore.canModify">
                      <button v-if="destinoCargar(m)" class="btn-sm btn-ok" @click="cargar(m)" :title="`Abre ${textoDonde(m)} en otra pestaña`"><i class="fas fa-file-circle-plus"></i> Cargar</button>
                      <button class="btn-sm btn-ver" @click="abrirBuscador(m)"><i class="fas fa-magnifying-glass"></i> Buscar</button>
                      <button class="btn-sm btn-plano-sm" @click="ignorar(m)"><i class="fas fa-ban"></i> No va</button>
                    </template>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Ya conciliados -->
        <div v-if="movs.hecho.length" ref="sec-hecho" class="card seccion-card g-hecho">
          <details>
            <summary class="sec-tit"><i class="fas fa-check"></i> Ya conciliados: {{ movs.hecho.length }} movimiento(s) por $ {{ formatMonto(movs.hecho.reduce((s, m) => s + Math.abs(Number(m.importe)), 0)) }} <span class="sub">(tocá para verlos)</span></summary>
            <div class="table-wrapper" style="margin-top:8px;">
              <table class="tabla-mov">
                <thead><tr><th>Fecha</th><th>Lo que dice el banco</th><th class="der">Importe</th><th>Con qué quedó</th><th></th></tr></thead>
                <tbody>
                  <tr v-for="m in movs.hecho" :key="m.id">
                    <td class="nw">{{ formatFecha(m.fecha) }}</td>
                    <td><div class="desc">{{ m.descripcion || '—' }}</div></td>
                    <td class="der" :class="Number(m.importe) < 0 ? 'sale' : 'entra'">{{ signo(m) }}$ {{ formatMonto(Math.abs(m.importe)) }}</td>
                    <td v-if="m.estado === 'ignorado'"><span class="sub">Marcado como que no va con nada del sistema.</span></td>
                    <td v-else>
                      <div v-for="(d, i) in m.destinos" :key="i" class="enganchado">
                        <i class="fas fa-link"></i> {{ d.etiqueta }}<span v-if="m.destinos.length > 1" class="sub"> · $ {{ formatMonto(d.importe) }}</span>
                        <span v-if="d.es_diferencia" class="badge badge-dif">diferencia con el banco</span>
                        <span v-if="d.borrado" class="badge badge-falta">se borró{{ d.borrado_el ? ` el ${formatFecha(d.borrado_el)}` : '' }}</span>
                        <div v-if="d.donde" class="sub donde">{{ d.donde }}</div>
                        <div v-if="d.detalle" class="sub">{{ d.detalle }}</div>
                      </div>
                      <div v-if="!m.destinos.length" class="enganchado">{{ textoDestinoViejo(m) }}</div>
                      <div v-if="m.conciliadoPor" class="sub">confirmó {{ m.conciliadoPor.nombre }}</div>
                    </td>
                    <td class="acciones"><button v-if="authStore.canModify" @click="soltar(m)" class="btn-sm btn-plano-sm"><i class="fas fa-rotate-left"></i> Soltar</button></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </details>
        </div>

        <div class="totales">
          <div>Salió: <strong class="sale">$ {{ formatMonto(Math.abs(detalle.resumen.debitos)) }}</strong></div>
          <div>Entró: <strong class="entra">$ {{ formatMonto(detalle.resumen.creditos) }}</strong></div>
        </div>
      </template>

      <!-- ── El extracto clasificado ─────────────────────────────────── -->
      <div v-else class="card">
        <div class="mov-cab">
          <div>
            <div class="card-title" style="margin:0;">Extracto clasificado</div>
            <div class="sub">Cada movimiento del banco en la sección de lo que es en el sistema; lo que falta enganchar, en "Movimientos pendientes".</div>
          </div>
          <button class="btn-action" :disabled="!hoja" @click="descargarHoja"><i class="fas fa-file-excel"></i> Descargar Excel</button>
        </div>
        <div v-if="!hoja" class="sub" style="margin-top:10px;"><i class="fas fa-spinner fa-spin"></i> Armando la hoja…</div>
        <template v-else>
          <div v-for="s in hoja.secciones" :key="s.sentido + s.nombre" class="seccion">
            <details :open="s.renglones.length <= 12">
              <summary>
                <span class="sec-nombre">{{ s.nombre }}</span>
                <span :class="['sec-sentido', s.sentido === 'credito' ? 'entra' : 'sale']">{{ s.sentido === 'credito' ? 'entró' : 'salió' }}</span>
                <span class="sec-cant">{{ s.renglones.length }} renglón(es)</span>
                <span :class="['sec-total', s.sentido === 'credito' ? 'entra' : 'sale']">$ {{ formatMonto(s.total) }}</span>
              </summary>
              <div class="table-wrapper">
                <table class="tabla-mov">
                  <thead><tr><th>Fecha</th><th>Lo que dice el banco</th><th>Lo que es en el sistema</th><th>Obra</th><th class="der">Importe</th></tr></thead>
                  <tbody>
                    <tr v-for="(r, i) in s.renglones" :key="i">
                      <td style="white-space:nowrap;">{{ formatFecha(r.fecha) }}<template v-if="r.hasta && r.hasta !== r.fecha"> al {{ formatFecha(r.hasta) }}</template></td>
                      <td><div class="desc">{{ r.descripcion }}</div><div v-if="r.movimientos > 1" class="sub">{{ r.movimientos }} renglones del banco</div></td>
                      <td>{{ r.detalle || '—' }}</td>
                      <td>{{ r.obra || '' }}</td>
                      <td class="der">$ {{ formatMonto(r.importe) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </details>
          </div>
        </template>
      </div>
    </template>

    <!-- ── Enganchar a mano ──────────────────────────────────────────────
         Cuando el sistema no propone nada, o propone otra cosa: se busca el
         registro y se eligen uno o varios. Pasa por las mismas reglas que una
         propuesta (no más de lo que vale cada uno, el mismo sentido). -->
    <div v-if="buscador" class="modal-backdrop" @click.self="buscador = null">
      <div class="modal-box buscador">
        <div class="bus-cab">
          <div>
            <div class="card-title" style="margin:0;">¿Con qué va este movimiento?</div>
            <div class="sub">
              {{ formatFecha(buscador.mov.fecha) }} · {{ buscador.mov.descripcion }} ·
              <strong :class="Number(buscador.mov.importe) < 0 ? 'sale' : 'entra'">{{ Number(buscador.mov.importe) < 0 ? '−' : '+' }}$ {{ formatMonto(Math.abs(buscador.mov.importe)) }}</strong>
            </div>
          </div>
          <button class="btn-sm btn-plano-sm" @click="buscador = null" title="Cerrar"><i class="fas fa-xmark"></i></button>
        </div>
        <div class="filtros" style="margin-top:10px;">
          <input type="text" v-model="buscador.q" @input="buscarConPausa" placeholder="Proveedor, socio, CUIT, número o importe…" />
          <select v-model="buscador.tipo" @change="buscar">
            <option value="">Todo</option>
            <option v-for="(t, k) in TIPOS_BUSQUEDA" :key="k" :value="k">{{ t }}</option>
          </select>
          <select v-model.number="buscador.dias" @change="buscar">
            <option :value="30">± 30 días</option>
            <option :value="60">± 60 días</option>
            <option :value="120">± 4 meses</option>
            <option :value="365">± 1 año</option>
          </select>
        </div>
        <div class="sub" style="margin:6px 0;">
          <template v-if="buscador.cargando"><i class="fas fa-spinner fa-spin"></i> Buscando…</template>
          <template v-else>{{ buscador.total }} resultado(s){{ buscador.total > buscador.resultados.length ? `, se muestran ${buscador.resultados.length}: escribí algo para achicar` : '' }}.
            Elegí uno, o varios si el movimiento paga más de una cosa.</template>
        </div>
        <div class="table-wrapper bus-lista">
          <table class="tabla-mov">
            <thead><tr><th></th><th>Qué es</th><th>Fecha</th><th class="der">Libre para enganchar</th></tr></thead>
            <tbody>
              <tr v-for="r in buscador.resultados" :key="r.tipo + r.destino_id" :class="{ 'fila-ok': elegido(r) }" @click="alternar(r)" style="cursor:pointer;">
                <td><input type="checkbox" :checked="elegido(r)" @click.stop="alternar(r)" /></td>
                <td>
                  <div class="desc"><span class="badge badge-directo">{{ TIPOS_BUSQUEDA[r.tipo] || r.tipo }}</span> {{ r.etiqueta }}</div>
                  <div v-if="r.donde" class="sub donde">{{ r.donde }}</div>
                  <div v-if="r.detalle" class="sub">{{ r.detalle }}</div>
                </td>
                <td style="white-space:nowrap;">{{ formatFecha(r.fecha) }}<div class="sub" v-if="r.dias !== null">{{ r.dias === 0 ? 'el mismo día' : `${r.dias} día(s)` }}</div></td>
                <td class="der">$ {{ formatMonto(r.libre) }}<div v-if="r.exacto" class="sub" style="color:#15803d;">mismo importe</div>
                  <div v-else-if="r.libre !== r.importe" class="sub">de $ {{ formatMonto(r.importe) }}</div></td>
              </tr>
              <tr v-if="!buscador.cargando && !buscador.resultados.length"><td colspan="4" class="sub">No hay nada que coincida. Si falta cargarlo, cargalo desde su pantalla y volvé: el resumen lo va a encontrar.</td></tr>
            </tbody>
          </table>
        </div>
        <div v-if="buscador.elegidos.length" class="bus-elegidos">
          <div v-for="(e, i) in buscador.elegidos" :key="e.tipo + e.destino_id" class="bus-elegido">
            <span class="desc">{{ e.etiqueta }}</span>
            <input v-if="buscador.elegidos.length > 1" type="number" step="0.01" min="0.01" v-model.number="e.parte" class="bus-importe" />
            <span v-else class="der">$ {{ formatMonto(difManual ? e.libre : Math.min(e.libre, totalBuscador)) }}</span>
            <button class="btn-sm btn-plano-sm" @click="buscador.elegidos.splice(i, 1)"><i class="fas fa-xmark"></i></button>
          </div>
          <div class="bus-pie">
            <span :class="['sub', { 'bus-mal': !puedeEngancharManual }]">{{ textoDiferenciaManual }}</span>
            <button class="btn-action" :disabled="!puedeEngancharManual || guardando" @click="confirmarManual">
              <i class="fas fa-link"></i> Enganchar
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ── La diferencia con el extracto ─────────────────────────────────
         Lo que el banco movió de más o de menos que lo cargado: se registra
         como gasto o ingreso, para que el saldo dé igual al del banco. -->
    <div v-if="dif" class="modal-backdrop" @click.self="responderDif(null)">
      <div class="modal-box dif-caja">
        <div class="card-title" style="margin:0 0 6px;">{{ dif.lista.length === 1 ? 'El banco dice otro importe' : `${dif.lista.length} movimientos con otro importe en el banco` }}</div>
        <div class="dif-lista">
          <div v-for="x in dif.lista" :key="x.id" class="dif-fila">
            <div class="desc">{{ formatFecha(x.fecha) }} · {{ x.etiqueta }}</div>
            <div>El banco dice <strong>$ {{ formatMonto(x.banco) }}</strong> y está cargado <strong>$ {{ formatMonto(x.cargado) }}</strong>:
              {{ x.gasto ? 'un gasto' : 'un ingreso' }} de <strong :class="x.gasto ? 'sale' : 'entra'">$ {{ formatMonto(Math.abs(x.dif)) }}</strong>.</div>
          </div>
        </div>
        <p class="sub">Si la registrás, se carga sola como «Diferencia con el extracto», con la fecha del banco. Lo que ya estaba cargado no cambia. Si después soltás el movimiento, se borra.</p>
        <p v-if="difPasa" class="dif-mal"><i class="fas fa-triangle-exclamation"></i> No se puede registrar: con esto {{ difMes }} llega a $ {{ formatMonto(difLlevado + difTotal) }} en diferencias, y el tope es $ {{ formatMonto(topeDif) }} por mes. Corregí el importe de lo cargado.</p>
        <p v-else class="sub">En {{ difMes }} ya hay $ {{ formatMonto(difLlevado) }} registrados en diferencias; el tope es $ {{ formatMonto(topeDif) }} por mes.</p>
        <div class="dif-pie">
          <button class="btn-sm btn-plano-sm" @click="responderDif(null)">Cancelar</button>
          <button v-if="dif.sinRegistrar" class="btn-sm btn-ver" @click="responderDif(false)">{{ dif.sinRegistrar }}</button>
          <button class="btn-action" :disabled="difPasa" @click="responderDif(true)"><i class="fas fa-check"></i> Registrar la diferencia y enganchar</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { formatFecha } from "../utils/fechas.js";
import { descargarHojaExtracto } from "../utils/extractoExcel.js";

// El resumen en el orden en que se trabaja (lo pidió un socio, 18/11/2026, después
// de ver a la contadora con octubre): primero lo que el banco confirma, después
// lo que hay que cargar desde el resumen, aparte lo que hay que verificar (con
// sus opciones y su porcentaje de coincidencia) y al final lo que no tiene
// propuesta. Antes era una sola tabla con "alta/media/baja" y un desplegable de
// filtros, y no se entendía qué era seguro, qué revisar ni qué faltaba.
const SECCIONES = [
  { id: "verificado", n: 1, titulo: "Verificado", que: "Está en el sistema y coincide con el banco. Se confirma todo junto." },
  { id: "cargar", n: 2, titulo: "Falta en el sistema", que: "Impuestos y comisiones del banco: se cargan desde acá." },
  { id: "verificar", n: 3, titulo: "Necesita verificación", que: "Hay algo por ese importe, pero no es seguro: elegí entre las opciones." },
  { id: "sin", n: 4, titulo: "Sin propuesta", que: "No hay nada cargado por ese importe: cargalo, o buscalo." },
  { id: "hecho", n: 0, icono: "fas fa-check", titulo: "Ya conciliados", que: "Conciliados, o marcados como que no van con nada." },
];
// El motivo del motor, en etiquetas que se leen solas.
const TEXTO_RAZON = [
  [/^importe exacto$/, "mismo importe"],
  [/^la fecha coincide exactamente$/, "misma fecha"],
  [/^es el único registro de ese importe en esas fechas$/, "es lo único cargado por ese importe"],
  [/^ojo: hay (\d+) candidatos igual de parecidos$/, "hay $1 iguales: elegí el que corresponde"],
];

// Lo que se puede buscar a mano, como lo nombra la pantalla.
const TIPOS_BUSQUEDA = {
  cheque: "Cheque", gasto: "Gasto de obra", gasto_admin: "Gasto de oficina", socio: "Socio", inversion: "Inversión",
  rescate: "Rescate", cobro: "Cobro sin obra", certificado: "Certificado", anticipo: "Anticipo", fondos: "Movimiento de fondos",
  obligacion: "Deuda o crédito", cancelacion: "Devolución", caja: "Caja de un socio",
};

// Un mes entero puede tardar más del minuto que espera la pantalla por defecto.
// Si cortara antes, diría que falló algo que el servidor sí terminó.
const ESPERA_LOTE = { timeout: 300000 };

export default {
  name: "ConciliacionView",
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      extractos: [],
      detalle: null,
      hoja: null,
      // Los conceptos del lote del banco abiertos para ver sus renglones.
      renglonesAbiertos: {},
      vista: "conciliar",
      busqueda: "",
      archivosElegidos: [],
      banco: "",
      subiendo: false,
      guardando: false,
      buscador: null,
      // La pregunta por la diferencia con el banco: { lista, sinRegistrar, responder }.
      dif: null,
      ayuda: false,
      revisandoIA: false,
      TIPOS_BUSQUEDA, SECCIONES,
    };
  },
  computed: {
    hermanos() { return this.detalle?.hermanos || []; },
    nombreBanco() { return this.detalle?.extracto?.banco || "banco"; },
    // Lo que la IA puede mirar: sin propuesta (o con una nota para revisar) y que todavía no miró.
    paraIA() {
      return (this.detalle?.movimientos || []).filter((m) => m.estado === "pendiente" && !m.propuesta && !m.gasto_bancario
        && (!m.nota || m.nota_revisar) && !m.analisis_ia);
    },
    conPistas() { return (this.detalle?.movimientos || []).filter((m) => m.pistas?.length).length; },
    // Que no falte ningún renglón del banco: cada uno tiene que dar el saldo que trae el banco,
    // así que si falta uno el saldo se rompe justo ahí (lo pidió un socio, 18/11/2026).
    controlLectura() {
      const movs = this.detalle?.movimientos || [];
      const deb = movs.filter((m) => Number(m.importe) < 0).length;
      const s = this.saldo || {};
      const base = `Se leyeron ${movs.length} movimientos (${deb} débitos y ${movs.length - deb} créditos).`;
      if (s.signos_al_reves) {
        const uno = s.signos_al_reves === 1;
        return { ok: false, texto: `${base} ${s.signos_al_reves} ${uno ? "renglón está" : "renglones están"} con el signo al revés: el archivo ${uno ? "lo" : "los"} trae como si fuera plata para el otro lado, y el saldo del banco muestra lo contrario.` };
      }
      if (s.renglones_que_no_cierran) return { ok: false, texto: `${base} ${s.renglones_que_no_cierran} renglón(es) no cierran con el saldo del banco: al archivo le falta algún movimiento o tiene uno de más (el primero, el ${(s.primero_que_no_cierra?.fecha || "").split("-").reverse().join("/")}).` };
      if (s.cierra === false) return { ok: false, texto: `${base} El saldo calculado no llega al que dice el banco: revisá que el archivo tenga el mes entero.` };
      const empalme = s.continuidad?.coincide === true ? " Empalma con el resumen anterior." : "";
      return { ok: true, texto: `${base} Cada renglón cierra con el saldo del banco: no falta ninguno.${empalme}` };
    },
    // Otro resumen del mismo banco en las mismas fechas: el mismo mes subido dos veces.
    // Conciliados con algo que se borró: arriba de todo, para engancharlos de nuevo.
    conBorrado() {
      return (this.detalle?.movimientos || []).filter((m) => m.estado === "conciliado" && m.con_destino_borrado);
    },
    repetidos() {
      const yo = this.hermanos.find((h) => h.id === this.detalle?.extracto?.id);
      if (!yo?.repetido) return [];
      const clave = (b) => String(b || "").toLowerCase().replace(/^banco\s+/, "").trim();
      return this.hermanos.filter((h) => h.id !== yo.id && clave(h.banco) === clave(yo.banco));
    },
    // En qué estado del lote del banco está cada renglón de impuestos y comisiones.
    loteDe() {
      const m = new Map();
      for (const [k, estado] of [["ya_registrados", "ya"], ["a_registrar", "cargar"], ["a_corregir", "cargar"], ["a_revisar", "revisar"]]) {
        for (const x of this.loteBanco[k] || []) for (const id of x.movimiento_ids || []) m.set(id, estado);
      }
      return m;
    },
    // Cuántos movimientos y cuánta plata hay en cada sección (sin la búsqueda).
    conteos() {
      const c = Object.fromEntries(SECCIONES.map((s) => [s.id, { n: 0, importe: 0, banco: 0 }]));
      for (const m of this.detalle?.movimientos || []) {
        const x = c[this.seccionDe(m)];
        x.n++; x.importe += Math.abs(Number(m.importe) || 0);
        if (m.estado === "pendiente" && m.gasto_bancario) x.banco++;
      }
      return c;
    },
    // Los movimientos de cada sección, con la búsqueda. Los del banco se muestran por concepto, en el lote.
    movs() {
      const t = this.busqueda.trim().toLowerCase();
      const numero = t.replace(/[.$\s]/g, "").replace(",", ".");
      const s = Object.fromEntries(SECCIONES.map((x) => [x.id, []]));
      for (const m of this.detalle?.movimientos || []) {
        if (m.estado === "pendiente" && m.gasto_bancario) continue;
        if (t) {
          const texto = `${m.descripcion || ""} ${m.referencia || ""} ${m.contraparte?.cuit || ""} ${m.propuesta?.etiqueta || ""} ${(m.destinos || []).map((d) => d.etiqueta).join(" ")}`.toLowerCase();
          if (!texto.includes(t) && !(numero && /^\d+(\.\d+)?$/.test(numero) && String(Math.abs(Number(m.importe))).includes(numero))) continue;
        }
        s[this.seccionDe(m)].push(m);
      }
      return s;
    },
    // Lo que "Confirmar todo lo verificado" manda, sin importar la búsqueda.
    aConfirmar() {
      return (this.detalle?.movimientos || []).filter((m) => m.estado === "pendiente" && !m.gasto_bancario && this.seccionDe(m) === "verificado");
    },
    // Lo que ya está cargado en otro rubro no se carga de nuevo: se engancha a mano.
    aCargar() { return [...this.loteBanco.a_corregir, ...this.loteBanco.a_registrar.filter((x) => !x.ya_cargados?.length)]; },
    loteBanco() { return { a_registrar: [], ya_registrados: [], a_corregir: [], a_revisar: [], ...(this.detalle?.bancarios || {}) }; },
    hayLoteBanco() { const l = this.loteBanco; return !!(l.a_registrar.length || l.ya_registrados.length || l.a_corregir.length || l.a_revisar.length); },
    saldo() { return this.detalle?.saldo || null; },
    totalBuscador() { return Math.round(Math.abs(Number(this.buscador?.mov?.importe || 0)) * 100) / 100; },
    sumaElegidos() { return Math.round((this.buscador?.elegidos || []).reduce((s, e) => s + (Number(e.parte) || 0), 0) * 100) / 100; },
    // Uno solo: tiene que alcanzar (si tiene más libre, el resto queda para otro
    // movimiento). Varios: tienen que sumar lo del banco, con hasta $1 de redondeo.
    puedeEngancharManual() {
      const el = this.buscador?.elegidos || [];
      if (!el.length) return false;
      if (this.difManual && Math.abs(this.difManual) <= this.topeDif && !el.some((e) => Number(e.parte) > e.libre + 0.009)) return true;
      if (el.length === 1) return el[0].libre + 0.009 >= this.totalBuscador;
      if (el.some((e) => !(Number(e.parte) > 0) || Number(e.parte) > e.libre + 0.009)) return false;
      return Math.abs(this.totalBuscador - this.sumaElegidos) <= 1;
    },
    topeDif() { return Number(this.detalle?.diferencias?.tope) || 0; },
    difLlevado() { return Number(this.detalle?.diferencias?.registrado) || 0; },
    difTotal() { return Math.round((this.dif?.lista || []).reduce((s, x) => s + Math.abs(x.dif), 0) * 100) / 100; },
    difPasa() { return this.difLlevado + this.difTotal > this.topeDif + 0.001; },
    difMes() {
      const m = Number(String(this.detalle?.diferencias?.mes || "").slice(5));
      return ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"][m - 1] || "el mes";
    },
    // Lo que dice el banco menos lo elegido: uno solo, por lo que tiene libre; varios, por sus partes.
    difManual() {
      const el = this.buscador?.elegidos || [];
      if (!el.length) return 0;
      const d = Math.round((this.totalBuscador - (el.length === 1 ? el[0].libre : this.sumaElegidos)) * 100) / 100;
      return Math.abs(d) < 0.01 ? 0 : d;
    },
    textoDiferenciaManual() {
      const el = this.buscador?.elegidos || [];
      const t = this.totalBuscador;
      if (this.difManual && Math.abs(this.difManual) <= this.topeDif && !el.some((e) => Number(e.parte) > e.libre + 0.009)) {
        return `El banco dice $ ${this.formatMonto(Math.abs(this.difManual))} de ${this.difManual > 0 ? "más" : "menos"}: al enganchar te pregunta qué hacer con la diferencia.`;
      }
      if (el.length === 1) {
        const l = el[0].libre;
        if (Math.abs(l - t) < 0.01) return "Mismo importe que el banco.";
        if (l > t) return `Se enganchan $ ${this.formatMonto(t)} de los $ ${this.formatMonto(l)} que tiene libres: el resto queda para otro movimiento.`;
        return `Le faltan $ ${this.formatMonto(t - l)}: elegí otro más para completar.`;
      }
      if (el.some((e) => Number(e.parte) > e.libre + 0.009)) return "Una de las partes es más de lo que le queda libre.";
      const d = Math.round((t - this.sumaElegidos) * 100) / 100;
      if (Math.abs(d) < 0.01) return `Suman $ ${this.formatMonto(this.sumaElegidos)}: lo mismo que el banco.`;
      if (Math.abs(d) <= 1) return `Difieren $ ${this.formatMonto(Math.abs(d))}: se acepta como redondeo.`;
      return `${d > 0 ? "Faltan" : "Sobran"} $ ${this.formatMonto(Math.abs(d))} para llegar a lo del banco.`;
    },
  },
  methods: {
    formatFecha,
    formatMonto(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    pct(parte, total) { const t = Math.abs(Number(total) || 0); return t ? `${Math.min(100, (Math.abs(Number(parte) || 0) / t) * 100).toFixed(1)}%` : "0%"; },
    // "39 %", sin decimales salvo que sea menos de 1.
    pctTexto(parte, total) {
      const t = Math.abs(Number(total) || 0), p = Math.abs(Number(parte) || 0);
      if (!t) return "0 %";
      const v = (p / t) * 100;
      return `${v > 0 && v < 1 ? v.toFixed(1).replace(".", ",") : Math.round(v)} %`;
    },
    // ── Las secciones ──
    seccionDe(m) {
      if (m.estado !== "pendiente") return "hecho";
      if (m.gasto_bancario) return { ya: "verificado", cargar: "cargar" }[this.loteDe.get(m.id)] || "verificar";
      // Entre cuentas propias, o un rechazo que se anula: no se carga. Salvo que haya que mirarlo
      // (plata al mismo CUIT de una empresa que usa el CUIL del dueño, como Falube).
      if (m.nota) return m.nota_revisar ? "verificar" : "verificado";
      if (m.propuesta) return m.propuesta.confianza === "alta" && !m.propuesta.ambiguo ? "verificado" : "verificar";
      return "sin";
    },
    cuenta(id) { return this.conteos[id]?.n || 0; },
    suma(id) { return this.conteos[id]?.importe || 0; },
    renglones(lista) { return (lista || []).reduce((s, x) => s + (x.cantidad || 0), 0); },
    irA(id) { this.$refs["sec-" + id]?.scrollIntoView({ behavior: "smooth", block: "start" }); },
    signo(m) { return Number(m.importe) < 0 ? "−" : "+"; },
    mayuscula(t) { const s = String(t || ""); return s.charAt(0).toUpperCase() + s.slice(1); },
    // La coincidencia la calcula el servidor; si no vino (un servidor viejo), la misma cuenta acá.
    coinc(p) { return p?.coincidencia ?? Math.max(5, Math.min(100, Math.round(40 + 0.75 * (Number(p?.puntos) || 0)))); },
    nivel(v) { return v >= 85 ? "c-alta" : v >= 60 ? "c-media" : "c-baja"; },
    opcionesDe(m) { return [m.propuesta, ...(m.alternativas || [])].filter(Boolean); },
    // Por qué propone lo que propone, de a una razón. Lo que pide mirar, en ámbar.
    razones(p) {
      const lista = String(p?.motivo || "").split("; ").filter(Boolean).map((t) => {
        let texto = t;
        for (const [re, por] of TEXTO_RAZON) texto = texto.replace(re, por);
        texto = texto.replace(/^ojo: /, "");
        return { texto: texto.charAt(0).toUpperCase() + texto.slice(1), aviso: /^ojo|^difieren|\(mucho\)/.test(t) };
      });
      // Una propuesta que no es segura y no tiene más que el importe y la fecha: que se note.
      if (p && p.confianza !== "alta" && !/CUIT|N° |nombre|beneficiario|factura|único|gastos que suman/.test(p.motivo || "")) {
        lista.push({ texto: /fecha coincide exactamente/.test(p.motivo || "") ? "Solo coinciden el importe y la fecha: fijate que sea este" : "Solo coincide el importe: fijate que sea este", aviso: true });
      }
      return lista;
    },
    // Lo conciliado antes de los enganches nuevos.
    textoDestinoViejo(m) {
      if (m.cheque) return `Cheque N° ${m.cheque.numero}${m.cheque.banco ? ` — ${m.cheque.banco}` : ""}`;
      if (m.gasto) return `${m.gasto.descripcion}${m.gasto.obra ? ` (${m.gasto.obra.nombre})` : ""}`;
      if (m.gastoAdmin) return `Administrativo: ${m.gastoAdmin.descripcion}`;
      return "—";
    },
    elegirArchivo(e) { this.archivosElegidos = [...(e.target.files || [])]; },

    // ── Enganchar a mano ──
    abrirBuscador(m) {
      this.buscador = { mov: m, q: "", tipo: "", dias: 60, resultados: [], total: 0, cargando: false, elegidos: [], pausa: null };
      this.buscar();
    },
    buscarConPausa() {
      clearTimeout(this.buscador.pausa);
      this.buscador.pausa = setTimeout(() => this.buscar(), 350);
    },
    async buscar() {
      const b = this.buscador;
      if (!b) return;
      b.cargando = true;
      try {
        const { data } = await api.get(`/extractos/${this.detalle.extracto.id}/buscar`, {
          params: { movimiento_id: b.mov.id, q: b.q || undefined, tipo: b.tipo || undefined, dias: b.dias },
        });
        if (this.buscador !== b) return;
        b.resultados = data.resultados;
        b.total = data.total;
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo buscar");
      } finally { b.cargando = false; }
    },
    elegido(r) { return this.buscador.elegidos.some((e) => e.tipo === r.tipo && e.destino_id === r.destino_id); },
    alternar(r) {
      const el = this.buscador.elegidos;
      const i = el.findIndex((e) => e.tipo === r.tipo && e.destino_id === r.destino_id);
      if (i >= 0) { el.splice(i, 1); return; }
      // La parte que se propone: lo que le queda libre, sin pasar lo que falta para llegar al banco.
      const falta = Math.round((this.totalBuscador - this.sumaElegidos) * 100) / 100;
      el.push({ ...r, parte: falta > 0.009 ? Math.min(r.libre, falta) : r.libre });
    },
    async confirmarManual() {
      const b = this.buscador;
      const el = b.elegidos;
      const sugerencia = { motivo: `Enganchado a mano por ${this.authStore.user?.nombre || "un usuario"}` };
      const enganche = el.length === 1
        ? { movimiento_id: b.mov.id, tipo: el[0].tipo, destino_id: el[0].destino_id, sugerencia: { ...sugerencia, tipo: el[0].tipo, destino_id: el[0].destino_id, etiqueta: el[0].etiqueta } }
        : { movimiento_id: b.mov.id, tipo: "varios", partes: el.map((e) => ({ tipo: e.tipo, destino_id: e.destino_id, importe: Number(e.parte) })), sugerencia: { ...sugerencia, tipo: "varios", etiqueta: `${el.length} registros` } };
      const d = this.difManual;
      if (d) {
        // Sin registrar solo se puede si son centavos, o si a un registro más grande le queda resto para otro movimiento.
        const resto = el.length === 1 && d < 0 && Math.abs(d) >= 1 && el[0].tipo !== "cheque";
        const r = await this.preguntarDif([this.filaDif(b.mov, d, el.length === 1 ? el[0].etiqueta : `${el.length} registros`)],
          resto ? "Enganchar solo esa parte (el resto, para otro movimiento)" : Math.abs(d) < 1 ? "Enganchar sin registrarla" : "");
        if (r === null) return;
        enganche.registrar_diferencia = r;
      }
      this.buscador = null;
      this.enviar([enganche], "Movimiento conciliado");
    },

    async cargarExtractos() {
      try { this.extractos = (await api.get("/extractos")).data; }
      catch { this.extractos = []; }
    },
    async abrir(id) {
      try {
        this.detalle = (await api.get(`/extractos/${id}`)).data;
        this.hoja = null; this.vista = "conciliar"; this.busqueda = "";
      } catch { this.toast.error("No se pudo abrir el resumen"); }
    },
    volverAlListado() { this.detalle = null; this.hoja = null; this.cargarExtractos(); },
    async abrirHoja() {
      this.vista = "hoja";
      this.hoja = null;
      try { this.hoja = (await api.get(`/extractos/${this.detalle.extracto.id}/hoja`)).data; }
      catch (err) { this.toast.error(err.response?.data?.message || "No se pudo armar la hoja"); this.vista = "conciliar"; }
    },
    async descargarHoja() {
      try { await descargarHojaExtracto(this.hoja); }
      catch { this.toast.error("No se pudo armar el Excel"); }
    },

    // Se pueden elegir varios archivos juntos (el PDF del BSE y el Excel del
    // Galicia): se suben de a uno, cada uno arma su resumen, y se abre el primero.
    // El banco escrito a mano vale solo si se sube uno.
    async subir() {
      const archivos = this.archivosElegidos;
      if (!archivos.length) return;
      this.subiendo = true;
      const leidos = [], fallas = [], repetidos = [], afuera = [];
      let primero = null;
      for (const a of archivos) {
        try {
          const fd = new FormData();
          fd.append("archivo", a);
          if (this.banco && archivos.length === 1) fd.append("banco", this.banco);
          // Un PDF que no es del formato del banco lo lee la IA, y tarda un par de
          // minutos: la pantalla espera hasta 5 (antes cortaba al minuto y la
          // contadora veía un error mientras el servidor seguía leyendo; 16/12/2026).
          const r = await api.post("/extractos", fd, { timeout: 300000 });
          if (!primero) primero = r.data;
          const nombre = (banco, hoja) => banco || (hoja ? `la pestaña «${hoja}»` : a.name);
          leidos.push(`${nombre(r.data.extracto.banco, r.data.hoja)} (${r.data.resumen.total} movimientos)`);
          for (const o of r.data.otros || []) leidos.push(`${nombre(o.banco, o.hoja)} (${o.movimientos} movimientos)`);
          repetidos.push(...(r.data.superpuestos || []));
          for (const f of r.data.fuera_del_mes || []) afuera.push(`${f.banco || a.name}: ${f.aviso}`);
        } catch (err) {
          fallas.push(`${a.name}: ${err.response?.data?.message || (err.code === "ECONNABORTED" ? "tardó demasiado en leerse. Probá con el CSV o el Excel del banco." : "no se pudo leer")}`);
        }
      }
      this.subiendo = false;
      this.archivosElegidos = [];
      if (this.$refs.archivo) this.$refs.archivo.value = "";
      if (leidos.length) this.toast.success(`Se armó ${leidos.length === 1 ? "el resumen" : `un resumen por banco`}: ${leidos.join(" y ")}.`, { timeout: 8000 });
      for (const f of fallas) this.toast.error(f, { timeout: 10000 });
      // Un resumen es un mes: lo de otros meses que traía el archivo no se cargó.
      for (const f of afuera) this.toast.info(f, { timeout: 15000 });
      if (repetidos.length) {
        this.toast.warning(`Ojo: ya había un resumen del ${repetidos.map((r) => `${r.banco} («${r.archivo_nombre}»)`).join(" y del ")} para esas fechas. Conciliá uno solo y borrá el que sobra.`, { timeout: 15000 });
      }
      await this.cargarExtractos();
      if (primero) await this.abrir(primero.extracto.id);
    },

    // Al confirmar se manda también la propuesta que se estaba viendo: queda
    // guardada como el motivo por el que se enganchó.
    async enviar(enganches, mensaje) {
      this.guardando = true;
      try {
        const r = await api.post(`/extractos/${this.detalle.extracto.id}/conciliar`, { enganches }, ESPERA_LOTE);
        this.detalle = r.data;
        this.hoja = null;
        this.toast.success(mensaje);
      } catch (err) {
        const errores = err.response?.data?.errores;
        if (errores?.length) this.toast.error(errores.join(" · "));
        else this.toast.error(err.response?.data?.message || "No se pudo conciliar");
      } finally { this.guardando = false; }
    },
    // Los renglones de un concepto del lote, para engancharlos de a uno con «Buscar».
    // Antes, al soltarlos, desaparecían dentro del concepto y la contadora de MDF
    // no los encontraba (21/12/2026).
    renglonesDe(x) {
      const ids = new Set(x.movimiento_ids || []);
      return (this.detalle?.movimientos || []).filter((m) => ids.has(m.id) && m.estado === "pendiente");
    },
    abierto(x) { return this.renglonesAbiertos[x.clave] ?? !!x.ya_cargados?.length; },
    alternarRenglones(x) { this.renglonesAbiertos = { ...this.renglonesAbiertos, [x.clave]: !this.abierto(x) }; },
    yaCargadoDe(x, m) { return (x.ya_cargados || []).find((y) => y.movimiento_ids.includes(m.id))?.etiqueta || ""; },
    // Pasa el enganche de lo que se borró a lo que lo reemplaza (el mismo cheque
    // cargado de nuevo, el mismo gasto). No toca el cheque ni el pago.
    async corregirSignos() {
      this.guardando = true;
      try {
        const r = await api.post(`/extractos/${this.detalle.extracto.id}/corregir-signos`);
        this.detalle = r.data;
        this.hoja = null;
        this.toast.success(`Listo: ${r.data.corregidos} renglón(es) corregidos con el saldo del banco`);
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudieron corregir los signos");
      } finally { this.guardando = false; }
    },
    async reenganchar(m, d) {
      this.guardando = true;
      try {
        const r = await api.post(`/extractos/${this.detalle.extracto.id}/reenganchar`, {
          movimiento_id: m.id, tipo: d.tipo, destino_id: d.destino_id, nuevo_id: d.reemplazo.destino_id,
        });
        this.detalle = r.data;
        this.hoja = null;
        this.toast.success("Listo: quedó enganchado al que lo reemplaza");
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo enganchar");
      } finally { this.guardando = false; }
    },
    enganche(m, p) {
      return { movimiento_id: m.id, tipo: p.tipo, destino_id: p.destino_id, partes: p.tipo === "varios" ? p.partes : undefined, sugerencia: p };
    },
    // ── La diferencia con el extracto ──
    filaDif(m, dif, etiqueta) {
      const banco = Math.round(Math.abs(Number(m.importe)) * 100) / 100;
      // Un débito más grande, o un crédito más chico: quedó menos plata que la cargada.
      return { id: m.id, fecha: m.fecha, etiqueta, banco, cargado: Math.round((banco - dif) * 100) / 100, dif, gasto: (Number(m.importe) < 0) === (dif > 0) };
    },
    // Muestra la pregunta y espera: true (registrarla), false (enganchar sin registrarla) o null (cancelar).
    preguntarDif(lista, sinRegistrar) {
      return new Promise((responder) => { this.dif = { lista, sinRegistrar, responder }; });
    },
    responderDif(r) { const d = this.dif; this.dif = null; d?.responder(r); },
    // Los enganches de una o varias propuestas, con la pregunta si alguna trae diferencia. Null: se canceló.
    async conDiferencias(pares) {
      const difDe = (p) => Math.round((Number(p.diferencia) || 0) * 100) / 100;
      const enganches = pares.map(([m, p]) => this.enganche(m, p));
      const con = pares.filter(([, p]) => Math.abs(difDe(p)) >= 0.01);
      if (!con.length) return enganches;
      const r = await this.preguntarDif(con.map(([m, p]) => this.filaDif(m, difDe(p), p.etiqueta)), con.length === 1 ? "Enganchar sin registrarla" : "Enganchar sin registrarlas");
      if (r === null) return null;
      if (r) pares.forEach(([, p], i) => { if (Math.abs(difDe(p)) >= 0.01) enganches[i].registrar_diferencia = true; });
      return enganches;
    },
    async confirmar(m) {
      const enganches = await this.conDiferencias([[m, m.propuesta]]);
      if (enganches) this.enviar(enganches, "Movimiento conciliado");
    },
    // Todo lo verificado de una vez: lo que coincide se engancha, los impuestos
    // del banco que ya estaban cargados se enganchan con su gasto, y lo que no se
    // carga (entre cuentas propias, rechazos) se marca como que no va.
    async confirmarVerificado() {
      const movs = this.aConfirmar;
      const conPropuesta = movs.filter((m) => !m.nota && m.propuesta);
      const noVan = movs.filter((m) => m.nota);
      const ya = this.loteBanco.ya_registrados;
      const partes = [];
      if (conPropuesta.length) partes.push(`conciliar ${conPropuesta.length} movimiento(s) que coinciden con lo cargado (los cheques quedan pagados con la fecha del banco)`);
      if (ya.length) partes.push(`enganchar ${this.renglones(ya)} renglón(es) de impuestos y comisiones con su gasto ya cargado`);
      if (noVan.length) partes.push(`marcar ${noVan.length} que no se cargan (entre cuentas propias o rechazos)`);
      if (!partes.length || !confirm(`En el ${this.nombreBanco} se va a:\n\n• ${partes.join("\n• ")}\n\n¿Seguimos?`)) return;
      const propuestas = await this.conDiferencias(conPropuesta.map((m) => [m, m.propuesta]));
      if (!propuestas) return;
      this.guardando = true;
      const id = this.detalle.extracto.id;
      try {
        const enganches = [...propuestas, ...noVan.map((m) => ({ movimiento_id: m.id, tipo: "ignorar" }))];
        if (enganches.length) this.detalle = (await api.post(`/extractos/${id}/conciliar`, { enganches }, ESPERA_LOTE)).data;
        if (ya.length) this.detalle = (await api.post(`/extractos/${id}/registrar-bancarios`, { movimiento_ids: ya.flatMap((x) => x.movimiento_ids) }, ESPERA_LOTE)).data;
        this.hoja = null;
        this.toast.success(`Listo: ${enganches.length + this.renglones(ya)} movimiento(s) conciliados`);
      } catch (err) {
        const errores = err.response?.data?.errores;
        this.toast.error(errores?.length ? errores.join(" · ") : err.response?.data?.message || "No se pudo conciliar");
        await this.abrir(id);
      } finally { this.guardando = false; }
    },
    // Los impuestos y comisiones que faltan: se cargan (o se corrige el que ya
    // estaba) y quedan enganchados. Se manda lo que se mostró; si cambió, el servidor lo frena.
    async cargarDelBanco() {
      const l = this.loteBanco;
      const ids = this.aCargar.flatMap((x) => x.movimiento_ids);
      if (!ids.length) return;
      const partes = [];
      if (l.a_registrar.length) partes.push(`cargar ${l.a_registrar.length} gasto(s) del banco por $ ${this.formatMonto(l.total_a_registrar)} (casa central, pagados por débito)`);
      if (l.a_corregir.length) partes.push(`corregir ${l.a_corregir.length} gasto(s) con el total del banco (${l.a_corregir.map((x) => `"${x.gasto}": de $ ${this.formatMonto(x.importe_sistema)} a $ ${this.formatMonto(x.importe)}`).join("; ")})`);
      if (!confirm(`En el ${this.nombreBanco} se va a:\n\n• ${partes.join("\n• ")}\n\n¿Seguimos?`)) return;
      this.guardando = true;
      try {
        const r = await api.post(`/extractos/${this.detalle.extracto.id}/registrar-bancarios`, { movimiento_ids: ids }, ESPERA_LOTE);
        this.detalle = r.data;
        this.hoja = null;
        const hecho = [];
        if (r.data.registrados) hecho.push(`${r.data.registrados} cargado(s)`);
        if (r.data.corregidos) hecho.push(`${r.data.corregidos} corregido(s)`);
        this.toast.success(`Listo: ${hecho.join(", ")} (${r.data.enganchados} renglones del banco)`);
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudieron cargar los gastos del banco");
      } finally { this.guardando = false; }
    },
    // ── La IA ──
    async revisarConIA() {
      const n = this.paraIA.length;
      if (!confirm(`La IA va a leer ${n} movimiento(s) que quedaron sin propuesta y decir qué es cada uno y dónde se carga. No engancha nada.\n\nCuesta unos centavos de dólar por resumen. ¿Seguimos?`)) return;
      this.revisandoIA = true;
      try {
        const { data } = await api.post(`/extractos/${this.detalle.extracto.id}/revisar-con-ia`, {}, { timeout: 300000 });
        this.detalle = data;
        this.toast.success(`La IA revisó ${data.analizados} movimiento(s) (US$ ${Number(data.costo_usd || 0).toFixed(2)})`);
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo revisar con la IA", { timeout: 9000 });
      } finally { this.revisandoIA = false; }
    },
    textoDonde(m) {
      const a = m.analisis_ia;
      if (!a) return "";
      const rubro = a.rubro ? ` (${a.rubro})` : "";
      return {
        gasto_obra: `Se carga como gasto de la obra que corresponda${rubro}.`,
        gasto_oficina: `Se carga como gasto de casa central${rubro}.`,
        cobro_sin_obra: "Se carga como cobro sin obra asignada (Ingresos).",
        socio: "Se carga en Socios.",
        otra_empresa: "Se carga en Deudas y créditos con otras empresas.",
        otros_ingresos: "Se carga en Otros ingresos.",
        inversion: "Se carga en Inversiones.",
        entre_cuentas: "Es plata entre cuentas de la empresa: no se carga (No va).",
        corregir: "Ya está cargado de otra forma: hay que corregirlo.",
        no_se: "Con lo que dice el banco no se puede saber.",
      }[a.donde] || "";
    },
    // A qué pantalla lleva "Cargar", con lo que dice el banco ya puesto cuando la pantalla lo acepta.
    destinoCargar(m) {
      const a = m.analisis_ia;
      if (!a) return null;
      const importe = Math.abs(Number(m.importe));
      const debito = /DEBITO DIRECTO|PAGO DE IMPUESTO|\bVEP\b|DEB\.? AUTOM/i.test(m.descripcion || "");
      switch (a.donde) {
        case "gasto_oficina":
          return { name: "GastosAdmin", query: { nuevo: 1, fecha: String(m.fecha).slice(0, 10), monto: importe, descripcion: this.mayuscula(a.que_es).slice(0, 200),
            proveedor: m.contraparte?.nombre || "", cuit: m.contraparte?.cuit || "", forma_pago: debito ? "debito_automatico" : "transferencia", rubro: a.rubro || "" } };
        case "cobro_sin_obra": return { name: "Ingresos", query: { alta: "cobro" } };
        case "socio": return { name: "Socios", query: { alta: Number(m.importe) > 0 ? "aporte" : "retiro" } };
        case "otra_empresa": return { name: "CuentasRelacionadas", query: { alta: "prestamo" } };
        case "otros_ingresos": return { name: "OtrosIngresos" };
        case "inversion": return { name: "Inversiones" };
        default: return null;
      }
    },
    cargar(m) {
      const destino = this.destinoCargar(m);
      if (destino) window.open(this.$router.resolve(destino).href, "_blank");
    },
    // Una de las opciones de un movimiento a verificar.
    async usarOpcion(m, o, i) {
      if (i > 0 && !confirm(`¿Enganchar este movimiento con "${o.etiqueta}"?`)) return;
      const enganches = await this.conDiferencias([[m, o]]);
      if (enganches) this.enviar(enganches, "Movimiento conciliado");
    },
    ignorar(m) {
      if (!confirm("Marcar este movimiento como que no corresponde a nada del sistema.\n\nUsalo, por ejemplo, para un movimiento entre cuentas propias.")) return;
      this.enviar([{ movimiento_id: m.id, tipo: "ignorar" }], "Movimiento marcado como ignorado");
    },
    soltar(m) {
      const conCheque = m.cheque_id || (m.destinos || []).some((d) => d.tipo === "cheque");
      const aviso = conCheque
        ? "El cheque va a volver a pendiente y se le va a borrar la fecha de pago. ¿Seguimos?"
        : "¿Soltar este movimiento y dejarlo pendiente?";
      const conDif = (m.destinos || []).some((d) => d.es_diferencia) ? "Se borra también la diferencia con el extracto que se había registrado.\n\n" : "";
      if (!confirm(conDif + aviso)) return;
      this.enviar([{ movimiento_id: m.id, tipo: "desconciliar" }], "Movimiento suelto");
    },

    async borrar(e) {
      if (!confirm(`¿Eliminar el resumen "${e.archivo_nombre}"?`)) return;
      try {
        await api.delete(`/extractos/${e.id}`);
        this.toast.success("Resumen eliminado");
        this.cargarExtractos();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo eliminar");
      }
    },
  },
  mounted() { this.cargarExtractos(); },
};
</script>

<style scoped>
.ayuda { margin: 10px 0 0; font-size: 0.88rem; color: var(--color-text-muted); line-height: 1.5; }
.ayuda-chica { margin: 10px 0 0; font-size: 0.82rem; color: var(--color-text-muted); line-height: 1.45; }

.subir { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.subir input[type="file"] { flex: 1; min-width: 220px; font-size: 0.88rem; }
.campo-banco { max-width: 200px; }

.aviso { margin-top: 8px; font-size: 0.84rem; color: #b45309; background: rgba(180,83,9,0.09); padding: 6px 10px; border-radius: 8px; }

.marcadores { display: flex; gap: 10px; }
.marcador { background: rgba(var(--accent-rgb),0.07); border-radius: 10px; padding: 8px 14px; text-align: center; min-width: 84px; }
.marcador.ok { background: rgba(21,128,61,0.10); }
.marcador .n { display: block; font-size: 1.35rem; font-weight: 900; color: var(--color-accent); }
.marcador.ok .n { color: #15803d; }
.marcador .l { font-size: 0.72rem; color: var(--color-text-muted); text-transform: uppercase; letter-spacing: 0.03em; }

/* La cuenta del banco, paso a paso */
.cuenta-banco { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; margin-top: 14px; padding: 10px 12px; border-radius: 10px; background: rgba(var(--accent-rgb),0.05); }
.cb-paso { display: flex; flex-direction: column; }
.cb-paso .l { font-size: 0.7rem; color: var(--color-text-muted); text-transform: uppercase; letter-spacing: 0.03em; }
.cb-paso .v { font-size: 1rem; font-weight: 800; }
.cb-op { font-size: 1.1rem; color: var(--color-text-muted); font-weight: 700; }
.cb-estado { margin-left: auto; display: flex; gap: 6px; flex-wrap: wrap; }

.avance { margin-top: 12px; display: grid; gap: 6px; }
.av-linea { display: grid; grid-template-columns: 52px minmax(120px, 1fr) auto; align-items: center; gap: 10px; font-size: 0.82rem; }
.av-t { color: var(--color-text-muted); }
.av-barra { height: 8px; border-radius: 6px; background: rgba(90,96,128,0.15); overflow: hidden; }
.av-ok { height: 100%; background: #15803d; border-radius: 6px; }
.av-ok.entra-fondo { background: #2a78d6; }
.av-n { color: var(--color-text-muted); white-space: nowrap; }

.solapas { display: flex; gap: 6px; margin-bottom: 10px; }
.solapa { border: none; padding: 8px 14px; border-radius: 8px 8px 0 0; cursor: pointer; font-weight: 600; background: rgba(90,96,128,0.12); color: var(--color-text-muted); }
.solapa.activa { background: var(--color-accent); color: #fff; }

.banda-alta { display: flex; justify-content: space-between; align-items: center; gap: 14px; flex-wrap: wrap; margin-top: 14px; padding: 10px 12px; border-radius: 10px; border-left: 4px solid #15803d; background: rgba(21,128,61,0.07); font-size: 0.9rem; }

/* El color de cada sección: el mismo en el recuadro de arriba, la barra y la sección. */
.g-verificado { --g: #15803d; }
.g-cargar { --g: #0e7490; }
.g-verificar { --g: #b45309; }
.g-sin { --g: #dc2626; }
.g-hecho { --g: #2563eb; }

.aviso-fuerte { margin-bottom: 14px; border-left: 4px solid #b45309; background: rgba(180,83,9,0.08); color: #92400e; font-size: 0.9rem; line-height: 1.5; }
.borrado-fila { margin-top: 10px; padding-top: 8px; border-top: 1px dashed rgba(180,83,9,0.35); }
.borrado-mov { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
.borrado-mov .desc { flex: 1; min-width: 200px; }
.borrado-det { margin-top: 4px; font-size: 0.86rem; }
.borrado-acc { display: inline-flex; gap: 6px; margin-left: 8px; }
.link { background: none; border: none; color: #2a78d6; font-size: 0.78rem; cursor: pointer; text-decoration: underline; padding: 2px 0; }
.renglon-lote { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 4px 0; font-size: 0.85rem; border-bottom: 1px dotted var(--color-surface-2); }
.renglon-lote .desc { flex: 1; min-width: 180px; }
.renglones-fila td { background: var(--color-surface-2); }
.aviso-cheque { margin: 4px 0; padding: 4px 8px; border-radius: 6px; background: rgba(180,83,9,0.10); color: #92400e; font-size: 0.84rem; }
.cab-der { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.nw { white-space: nowrap; }

/* Cada sección */
.seccion-card { margin-bottom: 14px; border-left: 5px solid var(--g); }
.sec-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
.sec-tit { display: flex; align-items: center; gap: 8px; font-weight: 900; font-size: 1.02rem; color: var(--g); margin-bottom: 3px; }
.seccion-card summary.sec-tit { cursor: pointer; list-style: none; }
.seccion-card summary.sec-tit::-webkit-details-marker { display: none; }
.vacio-sec { font-size: 0.86rem; color: var(--color-text-muted); padding: 6px 0; }
.lista-larga { max-height: 460px; overflow-y: auto; }
.sub-bloque { margin-top: 12px; padding-top: 10px; border-top: 1px dashed rgba(90,96,128,0.25); }
.sub-tit { font-size: 0.85rem; font-weight: 700; margin-bottom: 6px; }

/* La coincidencia, en porcentaje */
.coinc { display: inline-flex; align-items: center; gap: 6px; font-weight: 800; font-size: 0.82rem; white-space: nowrap; }
.coinc-barra { width: 54px; height: 7px; border-radius: 4px; background: rgba(90,96,128,0.15); overflow: hidden; display: inline-block; }
.coinc-barra > span { display: block; height: 100%; border-radius: 4px; background: currentColor; }
.coinc.grande { font-size: 1rem; }
.coinc.grande .coinc-barra { width: 80px; height: 9px; }
.c-alta { color: #15803d; }
.c-media { color: #b45309; }
.c-baja { color: #b91c1c; }

/* Lo que hay que verificar: el movimiento y sus opciones */
.verif { border: 1px solid rgba(90,96,128,0.18); border-radius: 10px; padding: 10px 12px; margin-bottom: 10px; }
.verif-mov { display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; margin-bottom: 8px; }
.verif-mov .desc { flex: 1; font-weight: 700; min-width: 0; }
.opciones { display: grid; gap: 6px; }
.opcion { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; padding: 8px 10px; border-radius: 8px; background: rgba(var(--accent-rgb),0.04); }
.op-izq { flex: 1; min-width: 0; }
.op-tit { font-weight: 700; font-size: 0.9rem; display: flex; align-items: baseline; gap: 6px; }
.op-letra { display: inline-flex; align-items: center; justify-content: center; width: 19px; height: 19px; border-radius: 5px; background: rgba(90,96,128,0.18); font-size: 0.72rem; flex-shrink: 0; }
.op-der { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; max-width: 260px; text-align: right; }
.verif-pie { display: flex; gap: 6px; justify-content: flex-end; margin-top: 8px; }
.btn-ia { background: #4f46e5; }
.ia { font-size: 0.82rem; line-height: 1.4; margin-top: 5px; padding: 6px 9px; border-radius: 7px; border-left: 3px solid #4f46e5; background: rgba(79,70,229,0.07); }
.ia i { color: #4f46e5; }
.ia-baja { opacity: 0.85; border-left-color: #94a3b8; }
.pista { font-size: 0.8rem; line-height: 1.4; margin-top: 4px; padding: 4px 8px; border-radius: 6px; background: rgba(37,99,235,0.07); color: #1e40af; }
.pista i { color: #ca8a04; margin-right: 3px; }
.control-lectura { margin-top: 6px; font-size: 0.84rem; padding: 5px 10px; border-radius: 8px; display: inline-block; }
.cl-ok { color: #15803d; background: rgba(21,128,61,0.08); }
.cl-mal { color: #b45309; background: rgba(180,83,9,0.10); }

/* Los bancos del mismo período */
.bancos { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.bancos-l { font-size: 0.82rem; color: var(--color-text-muted); }
.banco-tab { display: inline-flex; align-items: baseline; gap: 6px; border: 2px solid rgba(90,96,128,0.25); background: transparent; color: inherit;
  padding: 7px 14px; border-radius: 10px; cursor: pointer; font-size: 0.95rem; }
.banco-tab.activa { border-color: var(--color-accent); background: rgba(var(--accent-rgb),0.10); }
.banco-sub { font-size: 0.78rem; color: var(--color-text-muted); }
.titulo-banco { font-size: 1.35rem; font-weight: 900; margin-bottom: 4px; display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.titulo-banco > i { color: var(--color-accent); font-size: 1.1rem; }
.titulo-cuenta { font-size: 0.9rem; font-weight: 400; color: var(--color-text-muted); }

/* Los pasos */
.ayuda-pasos { margin: 10px 0 4px; font-size: 0.86rem; line-height: 1.5; color: var(--color-text-muted); background: rgba(var(--accent-rgb),0.05); padding: 10px 14px; border-radius: 10px; }
.ayuda-pasos ol { margin: 6px 0 0; padding-left: 20px; }
.barra-pasos { display: flex; height: 12px; border-radius: 7px; overflow: hidden; margin: 12px 0; background: rgba(90,96,128,0.12); gap: 2px; }
.bp { height: 100%; background: var(--g); }
.pasos { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.paso { text-align: left; border: 1px solid rgba(90,96,128,0.18); border-top: 4px solid var(--g); border-radius: 10px; padding: 10px 12px;
  background: transparent; color: inherit; cursor: pointer; display: flex; flex-direction: column; gap: 3px; }
.paso:hover { background: color-mix(in srgb, var(--g) 6%, transparent); }
.paso.activo { background: color-mix(in srgb, var(--g) 10%, transparent); box-shadow: 0 0 0 2px var(--g) inset; }
.paso.vacio { opacity: 0.55; }
.paso-cab { display: flex; align-items: center; gap: 6px; font-weight: 800; font-size: 0.88rem; color: var(--g); }
.paso-n { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; background: var(--g, var(--color-accent)); color: #fff; font-size: 0.75rem; font-weight: 800; flex-shrink: 0; }
.paso-n.chico { width: 17px; height: 17px; font-size: 0.68rem; }
.paso-num { font-size: 1.5rem; font-weight: 900; line-height: 1.1; }
.paso-pct { font-size: 0.85rem; font-weight: 700; color: var(--g); }
.paso-imp { font-size: 0.82rem; font-weight: 700; color: var(--color-text-muted); }
.paso-d { font-size: 0.75rem; color: var(--color-text-muted); line-height: 1.35; }
.paso-nota { font-style: italic; }

/* Los filtros y las filas */
.buscar { min-width: 240px; font-size: 0.85rem; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.chip { display: inline-flex; align-items: center; gap: 5px; border: 1px solid color-mix(in srgb, var(--g) 40%, transparent); background: transparent; color: inherit;
  border-radius: 999px; padding: 4px 11px; cursor: pointer; font-size: 0.82rem; }
.chip .paso-n { background: var(--g); }
.chip.activo { background: var(--g); color: #fff; border-color: var(--g); }
.chip.activo .paso-n { background: #fff; color: var(--g); }
.chip-n { font-weight: 800; }
.pill { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; font-size: 0.78rem; font-weight: 700; padding: 3px 9px 3px 4px; border-radius: 999px;
  color: var(--g); background: color-mix(in srgb, var(--g) 13%, transparent); }
.pill-n { display: inline-flex; align-items: center; justify-content: center; width: 17px; height: 17px; border-radius: 50%; background: var(--g); color: #fff; font-size: 0.68rem; }
.fila-segura td:first-child { box-shadow: 3px 0 0 #15803d inset; }
.fila-revisar td:first-child { box-shadow: 3px 0 0 #b45309 inset; }
.fila-sin td:first-child { box-shadow: 3px 0 0 #dc2626 inset; }
.fila-hecho td { background: rgba(37,99,235,0.04); }
.va-con { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--color-text-muted); }
.razones { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
.razon { font-size: 0.74rem; padding: 2px 7px; border-radius: 6px; line-height: 1.35; }
.razon-ok { background: rgba(21,128,61,0.09); color: #15803d; }
.razon-aviso { background: rgba(180,83,9,0.12); color: #b45309; }
.sin-prop { font-size: 0.82rem; line-height: 1.45; color: #b91c1c; }
.acciones { white-space: nowrap; }
.acciones .btn-sm { margin: 2px 0 2px 4px; }

.mov-cab { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.filtros { display: flex; gap: 8px; flex-wrap: wrap; }
.filtros select, .filtros input { font-size: 0.85rem; }
.filtros input { min-width: 240px; }

.tabla-mov td { vertical-align: top; }
.desc { font-size: 0.9rem; min-width: 170px; }
.sub { font-size: 0.78rem; color: var(--color-text-muted); margin-top: 2px; line-height: 1.4; }
.motivo { font-style: italic; }
.etiqueta-banco { color: #0e7490; }
.der { text-align: right; white-space: nowrap; }
.sale { color: #eb6834; font-weight: 700; }
.entra { color: #2a78d6; font-weight: 700; }
.enganchado { font-size: 0.88rem; font-weight: 600; color: #15803d; }
.propuesta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.sub.donde { color: #334155; font-weight: 600; }
.propuesta .etiqueta { font-size: 0.88rem; font-weight: 600; }
.partes { margin: 4px 0 0 16px; padding: 0; font-size: 0.8rem; }
.alternativas { margin-top: 6px; font-size: 0.8rem; max-width: 320px; }

.fila-ok td { background: rgba(21,128,61,0.045); }
.fila-ignorada td { opacity: 0.5; }

.badge-conf-alta { background: rgba(21,128,61,0.14); color: #15803d; }
.badge-conf-media { background: rgba(180,83,9,0.14); color: #b45309; }
.badge-conf-baja { background: rgba(90,96,128,0.15); color: var(--color-text-muted); }
.badge-mov-pendiente { background: rgba(180,83,9,0.12); color: #b45309; }
.badge-mov-conciliado { background: rgba(21,128,61,0.14); color: #15803d; }
.badge-mov-ignorado { background: rgba(90,96,128,0.15); color: var(--color-text-muted); }
.badge-ia { background: rgba(var(--accent-rgb),0.12); color: var(--color-accent); }
.badge-directo { background: rgba(90,96,128,0.12); color: var(--color-text-muted); }
.badge-listo { background: rgba(21,128,61,0.14); color: #15803d; }
.badge-falta { background: rgba(180,83,9,0.14); color: #b45309; }
.badge-corregir { background: rgba(14,116,144,0.14); color: #0e7490; }

.totales { display: flex; justify-content: flex-end; gap: 20px; margin-top: 12px; font-size: 0.95rem; }
.truncar { max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.btn-sm { padding: 5px 8px; border: none; border-radius: 6px; cursor: pointer; font-size: 0.8rem; margin-left: 4px; text-decoration: none; display: inline-flex; align-items: center; }
.btn-ok { background: rgba(21,128,61,0.12); color: #15803d; }
.btn-ver { background: rgba(var(--accent-rgb),0.12); color: var(--color-accent); }
.btn-plano-sm { background: rgba(90,96,128,0.12); color: var(--color-text-muted); }
.btn-delete { background: rgba(220,38,38,0.12); color: #dc2626; }
.btn-plano { background: rgba(90,96,128,0.14); color: var(--color-text-muted); }
.banda-banco { margin-bottom: 14px; border-left: 4px solid #0e7490; }
.bb-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.bb-linea { font-size: 0.88rem; margin-top: 4px; }
.bb-revisar { color: #b45309; }
.bb-corregir { color: #0e7490; }

/* La hoja clasificada */
.seccion { border-top: 1px solid rgba(90,96,128,0.15); padding: 6px 0; }
.seccion summary { cursor: pointer; display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; padding: 6px 2px; list-style: none; }
.seccion summary::-webkit-details-marker { display: none; }
.sec-nombre { font-weight: 800; font-size: 0.92rem; }
.sec-sentido { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.03em; }
.sec-cant { font-size: 0.78rem; color: var(--color-text-muted); }
.sec-total { margin-left: auto; font-size: 0.95rem; }

/* Enganchar a mano */
.buscador { width: min(860px, 96vw); max-height: 90vh; display: flex; flex-direction: column; }
.bus-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
.bus-lista { flex: 1; overflow-y: auto; min-height: 120px; max-height: 46vh; }
.bus-elegidos { border-top: 1px solid rgba(90,96,128,0.2); margin-top: 8px; padding-top: 8px; display: grid; gap: 6px; }
.bus-elegido { display: flex; align-items: center; gap: 8px; }
.bus-elegido .desc { flex: 1; }
.bus-importe { width: 150px; text-align: right; }
.bus-pie { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 4px; }
.bus-mal { color: #b45309; }
.badge-dif { background: rgba(37,99,235,0.12); color: #1d4ed8; }
.dif-caja { width: min(620px, 96vw); max-width: 620px; padding: 20px 22px; max-height: 90vh; display: flex; flex-direction: column; }
.dif-lista { overflow: auto; max-height: 45vh; margin-bottom: 8px; }
.dif-fila { padding: 8px 0; border-bottom: 1px solid rgba(100,116,139,0.2); }
.dif-mal { color: #b45309; margin: 6px 0; }
.dif-pie { display: flex; justify-content: flex-end; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
</style>
