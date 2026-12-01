<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;"><i class="fas fa-truck-ramp-box"></i> Inversiones y adquisiciones</div>
      <p class="ayuda">Plazos fijos, fondos, títulos y moneda extranjera; y los bienes de uso con su depreciación.</p>
      <div class="solapas">
        <button v-for="s in SOLAPAS" :key="s.id" :class="['solapa', { activa: solapa === s.id }]" @click="cambiarSolapa(s.id)">
          <i :class="['fas', s.icono]"></i> {{ s.texto }}
        </button>
      </div>
    </div>

    <!-- ═════════════════════ Inversiones financieras ═════════════════════ -->
    <template v-if="solapa === 'financieras'">
      <div class="resumen">
        <template v-for="m in monedasResumen" :key="m">
          <div class="dato"><span>Invertido vigente ({{ m }})</span><strong>{{ simbolo(m) }} {{ fmt(resumen[m].invertido_vigente) }}</strong></div>
          <div class="dato"><span>Valor actual ({{ m }})</span><strong>{{ simbolo(m) }} {{ fmt(resumen[m].valor_actual_vigente) }}</strong></div>
          <div class="dato ok"><span>Intereses ganados</span><strong>{{ simbolo(m) }} {{ fmt(resumen[m].intereses_ganados) }}</strong></div>
          <div class="dato mal"><span>Intereses perdidos</span><strong>{{ simbolo(m) }} {{ fmt(resumen[m].intereses_perdidos) }}</strong></div>
          <div class="dato"><span>Intereses a devengar</span><strong>{{ simbolo(m) }} {{ fmt(resumen[m].a_devengar) }}</strong></div>
        </template>
      </div>

      <div class="card" style="margin-bottom:14px;">
        <div class="filtros">
          <div class="form-group">
            <label>Tipo</label>
            <select v-model="filtroFin.tipo" @change="cargarFinancieras">
              <option value="">Todos</option>
              <option v-for="(t, k) in NOMBRE_TIPO" :key="k" :value="k">{{ t }}</option>
            </select>
          </div>
          <div class="form-group">
            <label>Estado</label>
            <select v-model="filtroFin.estado" @change="cargarFinancieras">
              <option value="">Todas</option>
              <option value="vigente">Vigentes</option>
              <option value="cancelada">Cobradas / vendidas</option>
            </select>
          </div>
          <div class="botones">
            <button v-if="authStore.canModify" class="btn-action" @click="nuevaInversion">
              <i class="fas fa-plus"></i> Nueva inversión
            </button>
          </div>
        </div>
      </div>

      <div class="card">
        <div v-if="cargando" class="vacio">Cargando...</div>
        <div v-else-if="!inversiones.length" class="vacio">No hay inversiones cargadas.</div>
        <div v-else class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Tipo</th><th>Descripción</th><th>Confección</th><th>Vencimiento</th>
                <th class="num">Capital</th><th class="num">Interés pactado / última valuación</th>
                <th class="num">Ganados</th><th class="num">Perdidos</th><th class="num">A devengar</th>
                <th class="num">Valor actual</th><th>Estado</th><th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="i in inversiones" :key="i.id">
                <td><span class="etiqueta">{{ i.nombre_tipo }}</span></td>
                <td>
                  {{ i.descripcion }}
                  <span v-if="i.entidad" class="sub bloque">{{ i.entidad }}</span>
                  <span v-if="i.tipo === 'moneda_extranjera'" class="sub bloque">{{ fmtCant(i.cantidad) }} a $ {{ fmt(i.precio_compra) }}</span>
                  <span v-if="i.tna" class="sub bloque">TNA {{ Number(i.tna) }}%</span>
                </td>
                <td>{{ formatFecha(i.fecha_confeccion) }}</td>
                <td>
                  {{ i.fecha_vencimiento ? formatFecha(i.fecha_vencimiento) : '—' }}
                  <span v-if="i.calculo.dias_totales" class="sub bloque">
                    {{ i.estado === 'vigente' ? `${i.calculo.dias_transcurridos} de ${i.calculo.dias_totales} días` : `${i.calculo.dias_totales} días` }}
                  </span>
                </td>
                <td class="num">
                  {{ simbolo(i.moneda) }} {{ fmt(i.capital) }}
                  <span v-if="i.estado === 'vigente' && i.rescates.length" class="sub bloque">queda {{ fmt(i.calculo.capital_vigente) }}</span>
                </td>
                <td class="num">
                  <template v-if="i.calculo.interes_pactado !== null">{{ simbolo(i.moneda) }} {{ fmt(i.calculo.interes_pactado) }}</template>
                  <template v-else-if="i.calculo.ultima_valuacion">
                    {{ simbolo(i.moneda) }} {{ fmt(i.calculo.ultima_valuacion.valor_total) }}
                    <span class="sub bloque">al {{ formatFecha(i.calculo.ultima_valuacion.fecha) }}</span>
                  </template>
                  <span v-else class="sub">sin valuar</span>
                </td>
                <td class="num ok">{{ i.calculo.intereses_ganados ? fmt(i.calculo.intereses_ganados) : '—' }}</td>
                <td class="num mal">{{ i.calculo.intereses_perdidos ? fmt(i.calculo.intereses_perdidos) : '—' }}</td>
                <td class="num">{{ i.calculo.a_devengar ? fmt(i.calculo.a_devengar) : '—' }}</td>
                <td class="num"><strong>{{ simbolo(i.moneda) }} {{ fmt(i.calculo.valor_actual) }}</strong></td>
                <td>
                  <span v-if="i.estado === 'cancelada'" class="badge b-ok">Cobrada {{ formatFecha(i.fecha_cancelacion) }}</span>
                  <span v-else-if="i.calculo.vencida" class="badge b-alerta">Vencida: cobrar</span>
                  <span v-else class="badge b-vig">Vigente</span>
                  <span v-if="sinCapital(i)" class="badge b-alerta bloque-badge" title="Ya volvió todo el capital: falta marcar el último rescate">Sin capital: ¿cerrar?</span>
                  <span v-if="i.rescates.length > (i.estado === 'cancelada' ? 1 : 0)" class="sub bloque">
                    {{ i.rescates.length }} {{ i.rescates.length === 1 ? 'rescate' : 'rescates' }} · cobrado {{ fmt(i.calculo.cobrado) }}
                  </span>
                </td>
                <td class="acciones">
                  <template v-if="authStore.canModify">
                    <button v-if="i.estado === 'vigente' && i.calculo.interes_pactado === null" class="btn-sm b-info" title="Cargar valuación" @click="abrirValuaciones(i)">
                      <i class="fas fa-chart-line"></i>
                    </button>
                    <button v-if="i.estado === 'vigente'" class="btn-sm b-ok" :title="i.admite_parciales ? 'Rescatar (en partes o todo) / vender' : 'Cobrar'" @click="abrirCancelar(i)">
                      <i class="fas fa-hand-holding-dollar"></i>
                    </button>
                    <template v-else>
                      <button v-if="i.rescates.length > 1" class="btn-sm b-info" title="Ver los rescates" @click="abrirCancelar(i)"><i class="fas fa-list"></i></button>
                      <button class="btn-sm b-info" title="Reabrir (borra el último rescate)" @click="reabrir(i)"><i class="fas fa-rotate-left"></i></button>
                    </template>
                    <button class="btn-sm b-edit" title="Editar" @click="editarInversion(i)"><i class="fas fa-edit"></i></button>
                  </template>
                  <button v-else-if="i.valuaciones.length" class="btn-sm b-info" title="Ver valuaciones" @click="abrirValuaciones(i)">
                    <i class="fas fa-chart-line"></i>
                  </button>
                  <button v-if="authStore.isAdmin" class="btn-sm b-delete" title="Eliminar" @click="eliminarInversion(i)"><i class="fas fa-trash"></i></button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="sub" style="margin-top:10px;">
          Plazo fijo: el interés se devenga por día (capital × TNA × días / 365); al cobrarlo manda lo cobrado.
          Fondos, títulos y moneda extranjera: el resultado sale de la última valuación cargada. Se pueden
          rescatar en partes: lo primero que vuelve es capital, y los intereses se ven en el último rescate.
        </p>
      </div>
    </template>

    <!-- ═══════════════════════════ Bienes de uso ═══════════════════════════ -->
    <template v-if="solapa === 'bienes'">
      <div class="card" style="margin-bottom:14px;">
        <div class="table-wrapper">
          <table>
            <thead>
              <tr><th>Clase</th><th class="num">Vida útil</th><th class="num">Bienes</th><th class="num">Valor de origen</th>
                <th class="num">Depreciación {{ anio }}</th><th class="num">Depreciación acumulada</th><th class="num">Valor residual</th></tr>
            </thead>
            <tbody>
              <tr v-for="c in resumenBienes" :key="c.clase">
                <td>{{ c.nombre }}</td>
                <td class="num">{{ vidas[c.clase]?.vida }} años</td>
                <td class="num">{{ c.cantidad }}</td>
                <td class="num">$ {{ fmt(c.valor_origen) }}</td>
                <td class="num">$ {{ fmt(c.depreciacion_ejercicio) }}</td>
                <td class="num">$ {{ fmt(c.depreciacion_acumulada) }}</td>
                <td class="num"><strong>$ {{ fmt(c.valor_residual_contable) }}</strong></td>
              </tr>
              <tr class="fila-total">
                <td>Total</td><td></td>
                <td class="num">{{ sumaBienes('cantidad') }}</td>
                <td class="num">$ {{ fmt(sumaBienes('valor_origen')) }}</td>
                <td class="num">$ {{ fmt(sumaBienes('depreciacion_ejercicio')) }}</td>
                <td class="num">$ {{ fmt(sumaBienes('depreciacion_acumulada')) }}</td>
                <td class="num">$ {{ fmt(sumaBienes('valor_residual_contable')) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="sub" style="margin-top:10px;">
          Depreciación lineal: el año de alta se deprecia completo y el de baja no. La de un bien asignado a una obra
          suma a su costo real; la de los bienes de la oficina entra en el prorrateo entre obras.
        </p>
      </div>

      <div class="card" style="margin-bottom:14px;">
        <div class="filtros">
          <div class="form-group">
            <label>Clase</label>
            <select v-model="filtroBien.clase" @change="cargarBienes">
              <option value="">Todas</option>
              <option v-for="(v, k) in vidas" :key="k" :value="k">{{ v.texto }}</option>
            </select>
          </div>
          <div class="form-group">
            <label>Destino</label>
            <select v-model="filtroBien.obra_id" @change="cargarBienes">
              <option value="">Todos</option>
              <option value="oficina">Oficina</option>
              <option v-for="o in obras" :key="o.id" :value="String(o.id)">{{ o.nombre }}</option>
            </select>
          </div>
          <div class="form-group">
            <label>Estado</label>
            <select v-model="filtroBien.estado" @change="cargarBienes">
              <option value="">Todos</option>
              <option value="activo">En uso</option>
              <option value="baja">Dados de baja</option>
            </select>
          </div>
          <div class="botones">
            <button v-if="authStore.canModify" class="btn-action" @click="nuevoBien">
              <i class="fas fa-plus"></i> Alta de bien
            </button>
          </div>
        </div>
      </div>

      <div class="card">
        <div v-if="cargando" class="vacio">Cargando...</div>
        <div v-else-if="!bienes.length" class="vacio">No hay bienes de uso cargados.</div>
        <div v-else class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Clase</th><th>Descripción</th><th>Destino</th><th>Alta</th><th class="num">Valor de origen</th>
                <th class="num">Vida</th><th class="num">Dep. {{ anio }}</th><th class="num">Dep. acumulada</th>
                <th class="num">Valor residual</th><th>Estado</th><th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="b in bienes" :key="b.id">
                <td><span class="etiqueta">{{ b.nombre_clase }}</span></td>
                <td>{{ b.descripcion }}<span v-if="b.identificacion" class="sub bloque">{{ b.identificacion }}</span></td>
                <td><span :class="['destino', b.obra_id ? 'd-obra' : 'd-admin']">{{ b.destino }}</span></td>
                <td>{{ formatFecha(b.fecha_alta) }}</td>
                <td class="num">$ {{ fmt(b.valor_origen) }}</td>
                <td class="num">{{ b.vida_util_anios }} años</td>
                <td class="num">$ {{ fmt(b.calculo.depreciacion_ejercicio) }}</td>
                <td class="num">$ {{ fmt(b.calculo.depreciacion_acumulada) }}</td>
                <td class="num"><strong>$ {{ fmt(b.calculo.valor_residual_contable) }}</strong></td>
                <td>
                  <template v-if="b.fecha_baja">
                    <span class="badge b-baja">Baja {{ formatFecha(b.fecha_baja) }}</span>
                    <span class="sub bloque">{{ b.motivo_baja }}</span>
                    <span v-if="b.calculo.resultado_baja !== null" :class="['sub', 'bloque', b.calculo.resultado_baja >= 0 ? 'ok' : 'mal']">
                      {{ b.calculo.resultado_baja >= 0 ? 'Ganancia' : 'Pérdida' }} $ {{ fmt(Math.abs(b.calculo.resultado_baja)) }}
                    </span>
                  </template>
                  <span v-else-if="b.calculo.totalmente_depreciado" class="badge b-alerta">Totalmente depreciado</span>
                  <span v-else class="badge b-vig">En uso</span>
                </td>
                <td class="acciones">
                  <button class="btn-sm b-info" title="Cuadro de depreciación" @click="cuadro = b"><i class="fas fa-table"></i></button>
                  <template v-if="authStore.canModify">
                    <button class="btn-sm b-edit" title="Editar" @click="editarBien(b)"><i class="fas fa-edit"></i></button>
                    <button v-if="!b.fecha_baja" class="btn-sm b-delete" title="Dar de baja" @click="abrirBaja(b)"><i class="fas fa-arrow-down"></i></button>
                    <button v-else class="btn-sm b-info" title="Reactivar" @click="reactivar(b)"><i class="fas fa-rotate-left"></i></button>
                  </template>
                  <button v-if="authStore.isAdmin" class="btn-sm b-delete" title="Eliminar" @click="eliminarBien(b)"><i class="fas fa-trash"></i></button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- ═════════════════════════ Facturas de compra ═════════════════════════ -->
    <GastosCategoriaView v-if="solapa === 'facturas'" categoria="inversiones" />

    <!-- ── Modal: inversión ── -->
    <div v-if="formInv" class="modal-overlay" @click.self="formInv = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>{{ formInv.id ? 'Editar inversión' : 'Nueva inversión' }}</h3>
          <button class="modal-close" @click="formInv = null">✕</button>
        </div>
        <div class="modal-body">
          <div class="form-group">
            <label>Tipo</label>
            <select v-model="formInv.tipo" :disabled="!!formInv.id">
              <option v-for="(t, k) in NOMBRE_TIPO" :key="k" :value="k">{{ t }}</option>
            </select>
          </div>
          <div class="form-group"><label>Descripción</label><input v-model="formInv.descripcion" :placeholder="placeholderInv" /></div>
          <div class="fila2">
            <div class="form-group"><label>Entidad / banco / sociedad de bolsa</label><input v-model="formInv.entidad" /></div>
            <div v-if="formInv.tipo !== 'moneda_extranjera'" class="form-group">
              <label>Moneda</label>
              <select v-model="formInv.moneda"><option value="ARS">Pesos</option><option value="USD">Dólares</option></select>
            </div>
          </div>
          <div class="fila2">
            <div class="form-group"><label>Fecha de confección</label><input type="date" v-model="formInv.fecha_confeccion" :max="hoy" /></div>
            <div class="form-group">
              <label>Fecha de vencimiento {{ formInv.tipo === 'plazo_fijo' ? '' : '(opcional)' }}</label>
              <input type="date" v-model="formInv.fecha_vencimiento" />
            </div>
          </div>
          <div v-if="formInv.tipo === 'moneda_extranjera'" class="fila2">
            <div class="form-group"><label>Cantidad comprada (USD)</label><input type="number" step="0.01" v-model="formInv.cantidad" /></div>
            <div class="form-group"><label>Tipo de cambio de compra ($)</label><input type="number" step="0.01" v-model="formInv.precio_compra" /></div>
          </div>
          <template v-else>
            <div class="fila2">
              <div class="form-group"><label>{{ formInv.tipo === 'plazo_fijo' ? 'Capital' : 'Monto invertido' }}</label><input type="number" step="0.01" v-model="formInv.capital" /></div>
              <div v-if="formInv.tipo === 'plazo_fijo' || formInv.tipo === 'titulos'" class="form-group">
                <label>TNA % {{ formInv.tipo === 'plazo_fijo' ? '' : '(si paga interés fijo)' }}</label>
                <input type="number" step="0.01" v-model="formInv.tna" />
              </div>
            </div>
            <div v-if="formInv.tipo === 'fci' || formInv.tipo === 'titulos'" class="fila2">
              <div class="form-group"><label>{{ formInv.tipo === 'fci' ? 'Cuotapartes' : 'Cantidad de títulos' }} (opcional)</label><input type="number" step="0.000001" v-model="formInv.cantidad" /></div>
              <div class="form-group"><label>Precio de compra unitario (opcional)</label><input type="number" step="0.000001" v-model="formInv.precio_compra" /></div>
            </div>
          </template>
          <p v-if="formInv.tipo === 'moneda_extranjera' && Number(formInv.cantidad) && Number(formInv.precio_compra)" class="sub">
            Se invierten $ {{ fmt(Number(formInv.cantidad) * Number(formInv.precio_compra)) }}
          </p>
          <p v-if="interesPrevisto !== null" class="sub">Interés pactado: $ {{ fmt(interesPrevisto) }}</p>
          <div class="form-group"><label>N° de certificado / operación</label><input v-model="formInv.referencia" /></div>
          <div class="form-group"><label>Observaciones</label><textarea v-model="formInv.observaciones" rows="2"></textarea></div>
          <button class="btn-action ancho-total" :disabled="guardando" @click="guardarInversion">Guardar</button>
        </div>
      </div>
    </div>

    <!-- ── Modal: valuaciones ── -->
    <div v-if="valuando" class="modal-overlay" @click.self="valuando = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Valuaciones — {{ valuando.descripcion }}</h3>
          <button class="modal-close" @click="valuando = null">✕</button>
        </div>
        <div class="modal-body">
          <p class="sub">Invertido: {{ simbolo(valuando.moneda) }} {{ fmt(valuando.capital) }}</p>
          <table v-if="valuando.valuaciones.length" style="margin-bottom:12px;">
            <thead><tr><th>Fecha</th><th class="num">Unitario</th><th class="num">Total</th><th class="num">Resultado</th><th></th></tr></thead>
            <tbody>
              <tr v-for="v in valuando.valuaciones" :key="v.id">
                <td>{{ formatFecha(v.fecha) }}</td>
                <td class="num">{{ v.valor_unitario ? fmt(v.valor_unitario) : '—' }}</td>
                <td class="num">{{ fmt(v.valor_total) }}</td>
                <td :class="['num', v.valor_total - valuando.capital >= 0 ? 'ok' : 'mal']">{{ fmt(v.valor_total - valuando.capital) }}</td>
                <td><button v-if="authStore.canModify" class="btn-sm b-delete" @click="borrarValuacion(v)"><i class="fas fa-trash"></i></button></td>
              </tr>
            </tbody>
          </table>
          <template v-if="authStore.canModify && valuando.estado === 'vigente'">
            <div class="fila2">
              <div class="form-group"><label>Fecha</label><input type="date" v-model="formVal.fecha" :max="hoy" /></div>
              <div v-if="valuando.cantidad" class="form-group">
                <label>{{ valuando.tipo === 'moneda_extranjera' ? 'Tipo de cambio' : 'Valor unitario' }}</label>
                <input type="number" step="0.000001" v-model="formVal.valor_unitario" />
              </div>
            </div>
            <div class="form-group">
              <label>Valor total {{ valuando.cantidad ? '(o dejalo vacío y se calcula)' : '' }}</label>
              <input type="number" step="0.01" v-model="formVal.valor_total" />
            </div>
            <button class="btn-action ancho-total" :disabled="guardando" @click="guardarValuacion">Agregar valuación</button>
          </template>
        </div>
      </div>
    </div>

    <!-- ── Modal: rescates (cobrar / rescatar / vender, en partes o de una vez) ── -->
    <div v-if="cancelando" class="modal-overlay" @click.self="cancelando = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>{{ textoCancelar(cancelando) }} — {{ cancelando.descripcion }}</h3>
          <button class="modal-close" @click="cancelando = null">✕</button>
        </div>
        <div class="modal-body">
          <p class="sub">
            Invertido: {{ simbolo(cancelando.moneda) }} {{ fmt(cancelando.capital) }}
            <template v-if="cancelando.estado === 'vigente' && cancelando.rescates.length">
              · sigue invertido {{ simbolo(cancelando.moneda) }} {{ fmt(cancelando.calculo.capital_vigente) }}
            </template>
          </p>
          <p v-if="sinCapital(cancelando)" class="aviso">
            Ya volvió todo el capital y la inversión sigue abierta. Si no queda nada invertido, marcá el último rescate con
            <i class="fas fa-flag-checkered"></i>.
          </p>
          <table v-if="cancelando.rescates.length" style="margin-bottom:12px;">
            <thead><tr><th>Fecha</th><th class="num">Cobrado</th><th class="num">Capital</th><th class="num">Resultado</th><th></th><th></th></tr></thead>
            <tbody>
              <tr v-for="x in cancelando.rescates" :key="x.id">
                <td>{{ formatFecha(x.fecha) }}</td>
                <td class="num">{{ fmt(x.monto) }}</td>
                <td class="num">{{ fmt(x.capital) }}</td>
                <td :class="['num', x.resultado > 0 ? 'ok' : x.resultado < 0 ? 'mal' : '']">{{ x.resultado ? fmt(x.resultado) : '—' }}</td>
                <td><span :class="['badge', x.final ? 'b-ok' : 'b-vig']">{{ x.final ? 'Último' : 'Parcial' }}</span></td>
                <td class="acciones">
                  <template v-if="authStore.canModify">
                    <button v-if="!x.final && cancelando.estado === 'vigente' && x.id === ultimoRescate?.id" class="btn-sm b-ok" title="Marcar como el último rescate (cierra la inversión)" @click="marcarFinal(x, true)">
                      <i class="fas fa-flag-checkered"></i>
                    </button>
                    <button v-if="x.final && cancelando.admite_parciales" class="btn-sm b-info" title="No es el último (la inversión vuelve a quedar abierta)" @click="marcarFinal(x, false)">
                      <i class="fas fa-rotate-left"></i>
                    </button>
                    <button class="btn-sm b-delete" title="Borrar este rescate" @click="borrarRescate(x)">
                      <i class="fas fa-trash"></i>
                    </button>
                  </template>
                </td>
              </tr>
            </tbody>
          </table>
          <template v-if="authStore.canModify && cancelando.estado === 'vigente'">
            <div class="fila2">
              <div class="form-group"><label>Fecha</label><input type="date" v-model="formCancel.fecha" :max="hoy" /></div>
              <div class="form-group">
                <label>{{ formCancel.final ? 'Monto cobrado' : 'Monto rescatado' }} ({{ simbolo(cancelando.moneda) }})</label>
                <input type="number" step="0.01" v-model="formCancel.monto" />
              </div>
            </div>
            <!-- Dólares: cuántos salen, para Dinero → Dólares (25/11/2026). -->
            <div v-if="cancelando.tipo === 'moneda_extranjera'" class="form-group" style="max-width:260px;">
              <label>Dólares que se venden (US$)</label>
              <input type="number" step="0.01" min="0" v-model="formCancel.cantidad" />
            </div>
            <label v-if="cancelando.admite_parciales" class="tilde">
              <input type="checkbox" v-model="formCancel.final" @change="proponerMontoRescate" />
              Es el último rescate: con él se termina la inversión
            </label>
            <p class="sub">
              <template v-if="formCancel.final">
                Resultado: <strong :class="resultadoCancel >= 0 ? 'ok' : 'mal'">{{ resultadoCancel >= 0 ? 'ganancia' : 'pérdida' }} {{ fmt(Math.abs(resultadoCancel)) }}</strong>
                <template v-if="cancelando.calculo.interes_pactado !== null"> · pactado {{ fmt(cancelando.calculo.interes_pactado) }}</template>
              </template>
              <template v-else>
                Vuelve como capital: {{ fmt(capitalDelRescate) }}<template v-if="resultadoCancel > 0">, y {{ fmt(resultadoCancel) }} de ganancia (ya volvió todo el capital)</template>.
                Los intereses se ven en el último rescate.
              </template>
            </p>
            <button class="btn-action ancho-total" :disabled="guardando" @click="guardarCancelar">
              {{ formCancel.final ? 'Registrar el último rescate' : 'Registrar rescate parcial' }}
            </button>
          </template>
        </div>
      </div>
    </div>

    <!-- ── Modal: bien de uso ── -->
    <div v-if="formBien" class="modal-overlay" @click.self="formBien = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>{{ formBien.id ? 'Editar bien de uso' : 'Alta de bien de uso' }}</h3>
          <button class="modal-close" @click="formBien = null">✕</button>
        </div>
        <div class="modal-body">
          <div class="fila2">
            <div class="form-group">
              <label>Clase</label>
              <select v-model="formBien.clase" @change="formBien.vida_util_anios = vidas[formBien.clase]?.vida">
                <option v-for="(v, k) in vidas" :key="k" :value="k">{{ v.texto }}</option>
              </select>
            </div>
            <div class="form-group"><label>Patente / N° de serie</label><input v-model="formBien.identificacion" /></div>
          </div>
          <div class="form-group"><label>Descripción</label><input v-model="formBien.descripcion" placeholder="Camioneta Hilux 2024, hormigonera 350 L..." /></div>
          <div class="form-group">
            <label>Dónde trabaja</label>
            <select v-model="formBien.obra_id">
              <option value="">Oficina (su depreciación se prorratea)</option>
              <option v-for="o in obras" :key="o.id" :value="String(o.id)">{{ o.nombre }} (su depreciación es costo de la obra)</option>
            </select>
          </div>
          <div class="fila2">
            <div class="form-group"><label>Fecha de alta</label><input type="date" v-model="formBien.fecha_alta" :max="hoy" /></div>
            <div class="form-group"><label>Valor de origen ($)</label><input type="number" step="0.01" v-model="formBien.valor_origen" /></div>
          </div>
          <div class="fila2">
            <div class="form-group"><label>Vida útil (años)</label><input type="number" min="1" max="50" v-model="formBien.vida_util_anios" /></div>
            <div class="form-group"><label>Valor residual ($)</label><input type="number" step="0.01" v-model="formBien.valor_residual" /></div>
          </div>
          <p v-if="cuotaPrevista" class="sub">Depreciación anual: $ {{ fmt(cuotaPrevista) }}</p>
          <div class="form-group"><label>Observaciones</label><textarea v-model="formBien.observaciones" rows="2"></textarea></div>
          <button class="btn-action ancho-total" :disabled="guardando" @click="guardarBien">Guardar</button>
        </div>
      </div>
    </div>

    <!-- ── Modal: baja ── -->
    <div v-if="dandoBaja" class="modal-overlay" @click.self="dandoBaja = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Baja — {{ dandoBaja.descripcion }}</h3>
          <button class="modal-close" @click="dandoBaja = null">✕</button>
        </div>
        <div class="modal-body">
          <div class="form-group"><label>Fecha de baja</label><input type="date" v-model="formBaja.fecha_baja" :max="hoy" /></div>
          <div class="form-group"><label>Motivo</label><input v-model="formBaja.motivo_baja" placeholder="Venta, rotura, robo, desuso..." /></div>
          <div class="form-group"><label>Valor de venta ($, si se vendió)</label><input type="number" step="0.01" v-model="formBaja.valor_venta" /></div>
          <p class="sub">El año de la baja no se deprecia.</p>
          <button class="btn-action ancho-total" :disabled="guardando" @click="guardarBaja">Dar de baja</button>
        </div>
      </div>
    </div>

    <!-- ── Modal: cuadro de depreciación ── -->
    <div v-if="cuadro" class="modal-overlay" @click.self="cuadro = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Cuadro de depreciación — {{ cuadro.descripcion }}</h3>
          <button class="modal-close" @click="cuadro = null">✕</button>
        </div>
        <div class="modal-body">
          <p class="sub">
            Valor de origen $ {{ fmt(cuadro.valor_origen) }} · residual $ {{ fmt(cuadro.valor_residual) }} ·
            {{ cuadro.vida_util_anios }} años · cuota $ {{ fmt(cuadro.calculo.cuota_anual) }}
          </p>
          <div v-if="!cuadro.calculo.cuadro.length" class="vacio">Todavía no se depreció.</div>
          <table v-else>
            <thead><tr><th>Año</th><th class="num">Depreciación</th><th class="num">Acumulada</th><th class="num">Valor residual</th></tr></thead>
            <tbody>
              <tr v-for="f in cuadro.calculo.cuadro" :key="f.anio">
                <td>{{ f.anio }}</td><td class="num">$ {{ fmt(f.cuota) }}</td>
                <td class="num">$ {{ fmt(f.acumulada) }}</td><td class="num">$ {{ fmt(f.valor_residual_contable) }}</td>
              </tr>
            </tbody>
          </table>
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
import GastosCategoriaView from "./GastosCategoriaView.vue";

const SOLAPAS = [
  { id: "financieras", texto: "Inversiones financieras", icono: "fa-piggy-bank" },
  { id: "bienes", texto: "Bienes de uso", icono: "fa-truck-pickup" },
  { id: "facturas", texto: "Facturas de compra", icono: "fa-file-invoice" },
];
const NOMBRE_TIPO = {
  plazo_fijo: "Plazo fijo", fci: "Fondo común de inversión",
  titulos: "Títulos valores", moneda_extranjera: "Moneda extranjera",
};
// Vida útil habitual de cada clase; el servidor manda la vigente al listar.
const VIDAS_UTILES = {
  rodados: { texto: "Rodados", vida: 5 },
  maquinarias: { texto: "Maquinarias", vida: 10 },
  muebles_utiles: { texto: "Muebles y útiles", vida: 10 },
  computacion: { texto: "Equipos de computación", vida: 3 },
};
const vacio = (v) => (v === "" || v === undefined ? null : v);

export default {
  name: "InversionesView",
  components: { GastosCategoriaView },
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      SOLAPAS, NOMBRE_TIPO,
      solapa: SOLAPAS.some((s) => s.id === this.$route.query.solapa) ? this.$route.query.solapa : "financieras",
      cargando: false, guardando: false,
      obras: [],
      inversiones: [], resumen: { ARS: {}, USD: {} },
      filtroFin: { tipo: "", estado: "" },
      formInv: null, valuando: null, formVal: {}, cancelando: null, formCancel: {},
      bienes: [], resumenBienes: [], vidas: VIDAS_UTILES,
      filtroBien: { clase: "", obra_id: "", estado: "" },
      formBien: null, dandoBaja: null, formBaja: {}, cuadro: null,
    };
  },
  computed: {
    hoy() { return hoyArgentina(); },
    anio() { return this.hoy.slice(0, 4); },
    // Los dólares se muestran solo si hay algo en dólares.
    monedasResumen() {
      const usd = this.inversiones.some((i) => i.moneda === "USD");
      return usd ? ["ARS", "USD"] : ["ARS"];
    },
    placeholderInv() {
      return {
        plazo_fijo: "Plazo fijo 30 días", fci: "FCI Money Market", titulos: "Bonos AL30", moneda_extranjera: "Compra de dólares",
      }[this.formInv?.tipo] || "";
    },
    interesPrevisto() {
      const f = this.formInv;
      if (!f || !Number(f.tna) || !Number(f.capital) || !f.fecha_vencimiento || !f.fecha_confeccion) return null;
      const dias = Math.round((new Date(f.fecha_vencimiento) - new Date(f.fecha_confeccion)) / 864e5);
      return dias > 0 ? Number(f.capital) * (Number(f.tna) / 100) * dias / 365 : null;
    },
    // Lo que todavía está invertido: lo primero que vuelve en cada rescate es capital.
    capitalPorVolver() {
      return this.cancelando ? Number(this.cancelando.calculo.capital_vigente ?? this.cancelando.capital) : 0;
    },
    capitalDelRescate() {
      const monto = Number(this.formCancel.monto || 0);
      return this.formCancel.final ? this.capitalPorVolver : Math.min(monto, this.capitalPorVolver);
    },
    resultadoCancel() {
      return this.cancelando ? Number(this.formCancel.monto || 0) - this.capitalDelRescate : 0;
    },
    // El rescate más reciente: el único que se puede marcar como el último.
    ultimoRescate() {
      const l = this.cancelando?.rescates || [];
      return l.length ? l[l.length - 1] : null;
    },
    cuotaPrevista() {
      const f = this.formBien;
      if (!f || !Number(f.valor_origen) || !Number(f.vida_util_anios)) return 0;
      return (Number(f.valor_origen) - Number(f.valor_residual || 0)) / Number(f.vida_util_anios);
    },
  },
  methods: {
    formatFecha,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    fmtCant(v) { return Number(v || 0).toLocaleString("es-AR", { maximumFractionDigits: 6 }); },
    simbolo(m) { return m === "USD" ? "US$" : "$"; },
    error(err, texto) { this.toast.error(err.response?.data?.message || texto); },
    cambiarSolapa(id) {
      this.solapa = id;
      this.$router.replace({ query: { ...this.$route.query, solapa: id } });
      this.cargarSolapa();
    },
    cargarSolapa() {
      if (this.solapa === "financieras") this.cargarFinancieras();
      if (this.solapa === "bienes") this.cargarBienes();
    },

    // ── Financieras ─────────────────────────────────────────────────────
    async cargarFinancieras() {
      this.cargando = true;
      try {
        const params = {};
        if (this.filtroFin.tipo) params.tipo = this.filtroFin.tipo;
        if (this.filtroFin.estado) params.estado = this.filtroFin.estado;
        const { data } = await api.get("/inversiones/financieras", { params });
        this.inversiones = data.inversiones || [];
        this.resumen = data.resumen || { ARS: {}, USD: {} };
      } catch (err) { this.error(err, "No se pudieron cargar las inversiones"); }
      finally { this.cargando = false; }
    },
    nuevaInversion() {
      this.formInv = {
        tipo: "plazo_fijo", descripcion: "", entidad: "", moneda: "ARS", fecha_confeccion: this.hoy, fecha_vencimiento: "",
        capital: "", cantidad: "", precio_compra: "", tna: "", referencia: "", observaciones: "",
      };
    },
    editarInversion(i) {
      this.formInv = {
        id: i.id, tipo: i.tipo, descripcion: i.descripcion, entidad: i.entidad || "", moneda: i.moneda,
        fecha_confeccion: i.fecha_confeccion, fecha_vencimiento: i.fecha_vencimiento || "",
        capital: i.capital, cantidad: i.cantidad ?? "", precio_compra: i.precio_compra ?? "", tna: i.tna ?? "",
        referencia: i.referencia || "", observaciones: i.observaciones || "",
      };
    },
    async guardarInversion() {
      const f = this.formInv;
      const body = {
        tipo: f.tipo, descripcion: f.descripcion, entidad: vacio(f.entidad), moneda: f.moneda,
        fecha_confeccion: f.fecha_confeccion, fecha_vencimiento: vacio(f.fecha_vencimiento),
        capital: vacio(f.capital), cantidad: vacio(f.cantidad), precio_compra: vacio(f.precio_compra), tna: vacio(f.tna),
        referencia: vacio(f.referencia), observaciones: vacio(f.observaciones),
      };
      this.guardando = true;
      try {
        if (f.id) await api.put(`/inversiones/financieras/${f.id}`, body);
        else await api.post("/inversiones/financieras", body);
        this.toast.success("Inversión guardada");
        this.formInv = null;
        this.cargarFinancieras();
      } catch (err) { this.error(err, "No se pudo guardar"); }
      finally { this.guardando = false; }
    },
    abrirValuaciones(i) {
      this.valuando = i;
      this.formVal = { fecha: this.hoy, valor_unitario: "", valor_total: "" };
    },
    async guardarValuacion() {
      this.guardando = true;
      try {
        await api.post(`/inversiones/financieras/${this.valuando.id}/valuaciones`, {
          fecha: this.formVal.fecha, valor_unitario: vacio(this.formVal.valor_unitario), valor_total: vacio(this.formVal.valor_total),
        });
        this.toast.success("Valuación cargada");
        await this.refrescarValuando();
      } catch (err) { this.error(err, "No se pudo cargar la valuación"); }
      finally { this.guardando = false; }
    },
    async borrarValuacion(v) {
      if (!confirm("¿Eliminar esta valuación?")) return;
      try {
        await api.delete(`/inversiones/financieras/valuaciones/${v.id}`);
        await this.refrescarValuando();
      } catch (err) { this.error(err, "No se pudo eliminar"); }
    },
    async refrescarValuando() {
      const id = this.valuando.id;
      await this.cargarFinancieras();
      const actual = this.inversiones.find((x) => x.id === id);
      this.valuando = actual || null;
      this.formVal = { fecha: this.hoy, valor_unitario: "", valor_total: "" };
    },
    textoCancelar(i) {
      return { plazo_fijo: "Cobrar", fci: "Rescatar", titulos: "Vender", moneda_extranjera: "Vender" }[i.tipo] || "Cancelar";
    },
    abrirCancelar(i) {
      this.cancelando = i;
      // Un plazo fijo se cobra de una vez. Un fondo, títulos o dólares se
      // rescatan en partes: el formulario arranca en un parcial vacío.
      this.formCancel = {
        fecha: i.fecha_vencimiento && i.fecha_vencimiento <= this.hoy ? i.fecha_vencimiento : this.hoy,
        final: !i.admite_parciales, monto: "",
      };
      this.proponerMontoRescate();
    },
    // El último rescate propone lo que vale hoy (un plazo fijo, lo pactado).
    proponerMontoRescate() {
      const i = this.cancelando;
      if (!i) return;
      if (!this.formCancel.final) { this.formCancel.monto = ""; return; }
      const sugerido = i.calculo.interes_pactado !== null ? Number(i.capital) + i.calculo.interes_pactado : i.calculo.valor_actual;
      this.formCancel.monto = Number(sugerido).toFixed(2);
    },
    async refrescarCancelando(id) {
      await this.cargarFinancieras();
      this.cancelando = this.inversiones.find((x) => x.id === id) || null;
      if (this.cancelando) this.abrirCancelar(this.cancelando);
    },
    // Abierta, con rescates y sin nada invertido: casi seguro falta marcar el último.
    sinCapital(i) {
      return i && i.estado === "vigente" && i.rescates.length > 0 && Number(i.calculo.capital_vigente) < 0.005;
    },
    async guardarCancelar() {
      const f = this.formCancel;
      if (!(Number(f.monto) > 0) && !(f.final && f.monto !== "" && Number(f.monto) === 0)) {
        this.toast.error(f.final ? "Falta el monto cobrado" : "Falta el monto rescatado");
        return;
      }
      // Un parcial que devuelve todo lo que quedaba invertido suele ser el último:
      // así quedó abierto el FIMA MIX I de MDF, con $0 invertido.
      if (!f.final && this.cancelando.admite_parciales && Number(f.monto) >= this.capitalPorVolver - 0.005) {
        f.final = confirm(
          `Este rescate devuelve todo lo que quedaba invertido ($ ${this.fmt(this.capitalPorVolver)}). ` +
          "¿Es el último?\n\nAceptar: lo marco como el último y la inversión se cierra.\nCancelar: queda como parcial (todavía queda algo en el fondo)."
        );
      }
      if (f.final && this.cancelando.rescates.length && !confirm("Con este rescate se termina la inversión y se ve su resultado. ¿Seguimos?")) return;
      this.guardando = true;
      const id = this.cancelando.id;
      try {
        await api.post(`/inversiones/financieras/${id}/rescates`, {
          fecha: f.fecha, monto: Number(f.monto), final: !!f.final,
          ...(Number(f.cantidad) > 0 ? { cantidad: Number(f.cantidad) } : {}),
        });
        this.toast.success(f.final ? "Inversión cobrada" : "Rescate registrado");
        // Un parcial deja la ventana abierta, por si hay otro.
        if (f.final) { this.cancelando = null; this.cargarFinancieras(); }
        else await this.refrescarCancelando(id);
      } catch (err) { this.error(err, "No se pudo registrar"); }
      finally { this.guardando = false; }
    },
    async marcarFinal(x, final) {
      const texto = final
        ? `¿Marcar el rescate del ${formatFecha(x.fecha)} como el último? La inversión se cierra y se ve su resultado.`
        : "¿Este no es el último rescate? La inversión vuelve a quedar abierta.";
      if (!confirm(texto)) return;
      const id = this.cancelando.id;
      try {
        await api.put(`/inversiones/financieras/rescates/${x.id}`, { final });
        this.toast.success(final ? "Inversión cerrada" : "La inversión vuelve a quedar abierta");
        if (final) { this.cancelando = null; this.cargarFinancieras(); }
        else await this.refrescarCancelando(id);
      } catch (err) { this.error(err, "No se pudo cambiar el rescate"); }
    },
    async borrarRescate(x) {
      const texto = x.final ? "¿Borrar el último rescate? La inversión vuelve a quedar vigente." : "¿Borrar este rescate parcial?";
      if (!confirm(texto)) return;
      const id = this.cancelando.id;
      try {
        await api.delete(`/inversiones/financieras/rescates/${x.id}`);
        this.toast.success("Rescate borrado");
        await this.refrescarCancelando(id);
      } catch (err) { this.error(err, "No se pudo borrar"); }
    },
    async reabrir(i) {
      if (!confirm(`¿Reabrir "${i.descripcion}"? Se borra su último rescate y vuelve a quedar vigente.`)) return;
      try { await api.post(`/inversiones/financieras/${i.id}/reabrir`); this.cargarFinancieras(); }
      catch (err) { this.error(err, "No se pudo reabrir"); }
    },
    async eliminarInversion(i) {
      if (!confirm(`¿Eliminar "${i.descripcion}" y sus valuaciones?`)) return;
      try { await api.delete(`/inversiones/financieras/${i.id}`); this.toast.success("Eliminada"); this.cargarFinancieras(); }
      catch (err) { this.error(err, "No se pudo eliminar"); }
    },

    // ── Bienes de uso ───────────────────────────────────────────────────
    async cargarObras() {
      try { this.obras = (await api.get("/obras")).data || []; } catch { this.obras = []; }
    },
    async cargarBienes() {
      this.cargando = true;
      try {
        const params = {};
        for (const [k, v] of Object.entries(this.filtroBien)) if (v) params[k] = v;
        const { data } = await api.get("/inversiones/bienes", { params });
        this.bienes = data.bienes || [];
        this.resumenBienes = data.resumen || [];
        this.vidas = data.vidas_utiles || VIDAS_UTILES;
      } catch (err) { this.error(err, "No se pudieron cargar los bienes de uso"); }
      finally { this.cargando = false; }
    },
    sumaBienes(campo) { return this.resumenBienes.reduce((s, c) => s + Number(c[campo] || 0), 0); },
    nuevoBien() {
      this.formBien = {
        clase: "rodados", descripcion: "", identificacion: "", obra_id: "", fecha_alta: this.hoy,
        valor_origen: "", vida_util_anios: this.vidas.rodados?.vida || 5, valor_residual: 0, observaciones: "",
      };
    },
    editarBien(b) {
      this.formBien = {
        id: b.id, clase: b.clase, descripcion: b.descripcion, identificacion: b.identificacion || "",
        obra_id: b.obra_id ? String(b.obra_id) : "", fecha_alta: b.fecha_alta, valor_origen: b.valor_origen,
        vida_util_anios: b.vida_util_anios, valor_residual: b.valor_residual, observaciones: b.observaciones || "",
      };
    },
    async guardarBien() {
      const f = this.formBien;
      const body = {
        clase: f.clase, descripcion: f.descripcion, identificacion: vacio(f.identificacion),
        obra_id: f.obra_id ? Number(f.obra_id) : null, fecha_alta: f.fecha_alta, valor_origen: f.valor_origen,
        vida_util_anios: Number(f.vida_util_anios), valor_residual: f.valor_residual || 0, observaciones: vacio(f.observaciones),
      };
      this.guardando = true;
      try {
        if (f.id) await api.put(`/inversiones/bienes/${f.id}`, body);
        else await api.post("/inversiones/bienes", body);
        this.toast.success("Bien guardado");
        this.formBien = null;
        this.cargarBienes();
      } catch (err) { this.error(err, "No se pudo guardar"); }
      finally { this.guardando = false; }
    },
    abrirBaja(b) {
      this.dandoBaja = b;
      this.formBaja = { fecha_baja: this.hoy, motivo_baja: "", valor_venta: "" };
    },
    async guardarBaja() {
      this.guardando = true;
      try {
        await api.post(`/inversiones/bienes/${this.dandoBaja.id}/baja`, { ...this.formBaja, valor_venta: vacio(this.formBaja.valor_venta) });
        this.toast.success("Bien dado de baja");
        this.dandoBaja = null;
        this.cargarBienes();
      } catch (err) { this.error(err, "No se pudo dar de baja"); }
      finally { this.guardando = false; }
    },
    async reactivar(b) {
      if (!confirm(`¿Reactivar "${b.descripcion}"? Se borra la baja.`)) return;
      try { await api.post(`/inversiones/bienes/${b.id}/reactivar`); this.cargarBienes(); }
      catch (err) { this.error(err, "No se pudo reactivar"); }
    },
    async eliminarBien(b) {
      if (!confirm(`¿Eliminar "${b.descripcion}"? Deja de depreciarse en todos los informes.`)) return;
      try { await api.delete(`/inversiones/bienes/${b.id}`); this.toast.success("Eliminado"); this.cargarBienes(); }
      catch (err) { this.error(err, "No se pudo eliminar"); }
    },
  },
  async mounted() {
    await this.cargarObras();
    this.cargarSolapa();
  },
};
</script>

<style scoped>
.ayuda { margin: 4px 0 0; font-size: 0.85rem; color: var(--color-text-muted); }
.solapas { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 12px; }
.solapa { padding: 8px 14px; border-radius: 8px; border: 1.5px solid var(--color-surface-2); background: transparent; cursor: pointer; font-weight: 600; color: var(--color-text-muted); }
.solapa.activa { border-color: var(--color-accent); background: var(--color-accent-dim); color: var(--color-accent); }
.resumen { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-bottom: 14px; }
.dato { background: var(--color-surface); border-radius: 10px; padding: 10px 14px; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.06); }
.dato span { display: block; font-size: 0.75rem; color: var(--color-text-muted); }
.dato strong { font-size: 1.05rem; }
.ok { color: #15803d; }
.mal { color: #dc2626; }
.filtros { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; }
.filtros .form-group { margin: 0; flex: 1; min-width: 140px; }
.botones { display: flex; gap: 8px; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; }
.sub { color: var(--color-text-muted); font-size: 0.8rem; }
.sub.ok { color: #15803d; }
.sub.mal { color: #dc2626; }
.bloque { display: block; }
.num { text-align: right; white-space: nowrap; }
.fila-total td { font-weight: 800; border-top: 2px solid var(--color-surface-2); }
.etiqueta { font-size: 0.78rem; font-weight: 700; white-space: nowrap; }
.destino { font-size: 0.78rem; font-weight: 700; padding: 2px 8px; border-radius: 10px; white-space: nowrap; }
.d-obra { background: rgba(180, 83, 9, 0.12); color: #b45309; }
.d-admin { background: rgba(51, 65, 85, 0.12); color: #334155; }
.badge { padding: 2px 8px; border-radius: 10px; font-size: 0.75rem; font-weight: 700; white-space: nowrap; }
.b-ok { background: rgba(21, 128, 61, 0.14); color: #15803d; }
.b-vig { background: rgba(14, 116, 144, 0.12); color: #0e7490; }
.b-alerta { background: rgba(180, 83, 9, 0.14); color: #b45309; }
.b-baja { background: rgba(107, 114, 128, 0.16); color: #4b5563; }
.acciones { white-space: nowrap; }
.btn-sm { padding: 5px 8px; border: none; border-radius: 6px; cursor: pointer; font-size: 0.8rem; margin-left: 4px; }
.btn-sm.b-ok { background: rgba(21, 128, 61, 0.12); }
.b-edit { background: rgba(var(--accent-rgb), 0.12); color: var(--color-accent); }
.b-delete { background: rgba(220, 38, 38, 0.12); color: #dc2626; }
.b-info { background: rgba(14, 116, 144, 0.12); color: #0e7490; }
.fila2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.tilde { display: flex; align-items: center; gap: 8px; font-size: 0.9rem; margin: 2px 0 8px; cursor: pointer; }
.aviso { background: rgba(180, 83, 9, 0.1); color: #b45309; border-radius: 8px; padding: 8px 10px; font-size: 0.85rem; margin: 0 0 10px; }
.bloque-badge { display: inline-block; margin-top: 4px; }
.ancho-total { width: 100%; margin-top: 8px; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb), 0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 560px; max-height: 88vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb), 0.2); }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
.modal-body { padding: 18px 20px; }
@media (max-width: 600px) { .fila2 { grid-template-columns: 1fr; } }
</style>
