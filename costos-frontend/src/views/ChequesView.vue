<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div class="card-title" style="margin:0;">📄 Gestión de Cheques</div>
        <div style="display:flex; gap:8px;">
          <button v-if="authStore.canModify" @click="modalCuentas = true" class="btn-action btn-plano">
            <i class="fas fa-building-columns"></i> Cuentas emisoras
          </button>
          <button v-if="authStore.canModify" @click="abrirChequeras" class="btn-action btn-plano">
            <i class="fas fa-book"></i> Chequeras
          </button>
          <button v-if="authStore.canModify" @click="modalAgregar = true" class="btn-action btn-cheques">
            <i class="fas fa-plus"></i> Agregar Cheque
          </button>
        </div>
      </div>
    </div>

    <!-- Cuánto vence y cuándo: un toque y el listado muestra esos cheques. -->
    <div class="vencimientos">
      <button v-for="p in vencimientos" :key="p.clave" type="button"
              :class="['venc', p.clave, { activo: periodoActivo === p.clave }]" @click="verPeriodo(p)">
        <span class="venc-nombre">{{ p.nombre }}</span>
        <strong>${{ formatMonto(p.total) }}</strong>
        <span class="venc-pie">{{ p.cantidad }} cheque{{ p.cantidad === 1 ? '' : 's' }}<template v-if="p.desde"> · {{ formatFecha(p.desde) }} al {{ formatFecha(p.hasta) }}</template></span>
      </button>
    </div>

    <!-- La 1Q (del 1 al 15) y la 2Q (del 16 a fin de mes) del mismo mes, como
         las cuenta la contadora; con las flechas se pasa de mes. -->
    <div v-if="quincenas" class="card quincenas">
      <div class="q-cabeza">
        <button type="button" class="q-flecha" title="Mes anterior" @click="moverMes(-1)">‹</button>
        <span class="q-mes">{{ quincenas.nombre }}</span>
        <button type="button" class="q-flecha" title="Mes siguiente" @click="moverMes(1)">›</button>
      </div>
      <div class="q-tarjetas">
        <button v-for="q in quincenas.periodos" :key="q.clave" type="button"
                :class="['venc', q.clave, { activo: periodoActivo === `${q.clave}@${q.mes}` }]" @click="verPeriodo(q)">
          <span class="venc-nombre">{{ q.nombre }} · del {{ Number(q.desde.slice(8)) }} al {{ Number(q.hasta.slice(8)) }}</span>
          <strong>${{ formatMonto(q.total) }}</strong>
          <span class="venc-pie">{{ q.cantidad }} cheque{{ q.cantidad === 1 ? '' : 's' }} · {{ formatFecha(q.desde) }} al {{ formatFecha(q.hasta) }}</span>
        </button>
      </div>
      <div class="q-total">
        Total del mes: {{ quincenas.cantidad }} cheque{{ quincenas.cantidad === 1 ? '' : 's' }} · <strong>${{ formatMonto(quincenas.total) }}</strong>
      </div>
    </div>

    <!-- Los cheques del recuadro elegido (sin elegir: esta semana), con lo que
         necesita quien tiene que tener la plata en el banco. Es la misma lista
         que va por correo los lunes a las 9 (utils/chequesAVencer.js). -->
    <div ref="panel" :class="['card', 'panel-periodo', panel.clave]">
      <div class="panel-cabeza">
        <div class="card-title" style="margin:0;">
          {{ panel.clave === 'vencidos' ? '⚠️' : '📅' }} {{ tituloPanel }}
          <span v-if="panel.hasta" class="panel-rango">{{ panel.desde ? `${formatFecha(panel.desde)} al ${formatFecha(panel.hasta)}` : `hasta el ${formatFecha(panel.hasta)}` }}</span>
        </div>
        <div class="panel-botones">
          <button type="button" class="btn-action btn-plano" :disabled="!!descargando || !panel.cheques.length" @click="descargar('xlsx')">
            <i :class="['fas', descargando === 'xlsx' ? 'fa-spinner fa-spin' : 'fa-file-excel']"></i> Excel
          </button>
          <button type="button" class="btn-action btn-plano" :disabled="!!descargando || !panel.cheques.length" @click="descargar('pdf')">
            <i :class="['fas', descargando === 'pdf' ? 'fa-spinner fa-spin' : 'fa-file-pdf']"></i> PDF
          </button>
          <button v-if="authStore.isAdmin" type="button" class="btn-action btn-plano" title="El correo de los lunes a las 9 con los cheques de la semana" @click="abrirAviso">
            <i class="fas fa-envelope"></i> Aviso de los lunes
          </button>
        </div>
      </div>
      <div v-if="!panel.cheques.length" class="sub" style="font-size:0.9rem; margin-top:8px;">
        {{ cargandoPanel ? 'Cargando…' : 'No hay cheques pendientes en este período.' }}
      </div>
      <div v-else class="table-wrapper" style="margin-top:10px;">
        <table>
          <thead>
            <tr><th>N° de cheque</th><th>Proveedor</th><th>Vencimiento</th><th>Obra</th><th style="text-align:right;">Importe</th><th v-if="authStore.canModify"></th></tr>
          </thead>
          <tbody>
            <tr v-for="ch in panel.cheques" :key="ch.id">
              <td>
                <strong>{{ ch.numero }}</strong>
                <span v-if="ch.facturas > 1" class="sub bloque">paga {{ ch.facturas }} facturas</span>
              </td>
              <td>{{ ch.proveedor }}</td>
              <td style="white-space:nowrap;">
                {{ formatFecha(ch.vencimiento) }}
                <span :class="['badge', diasRestantes(ch.vencimiento) <= 0 ? 'badge-red' : diasRestantes(ch.vencimiento) <= 3 ? 'badge-yellow' : 'badge-green']"
                  style="margin-left:6px; font-size:0.72rem;">
                  {{ diasRestantes(ch.vencimiento) <= 0 ? 'Vencido' : diasRestantes(ch.vencimiento) + 'd' }}
                </span>
              </td>
              <td>{{ ch.obra }}</td>
              <td style="text-align:right; white-space:nowrap;"><strong>${{ formatMonto(ch.importe) }}</strong></td>
              <!-- Se marca acá mismo: antes solo se podía en el listado de abajo, que
                   queda filtrado con estos cheques pero fuera de la vista, y una
                   contadora creyó que los vencidos no se podían marcar (27/10/2026). -->
              <td v-if="authStore.canModify" style="text-align:right;">
                <button type="button" class="btn-sm btn-ok" title="Marcar debitado (elegís la fecha)" @click="abrirDebito(chequeDelPanel(ch))">
                  <i class="fas fa-check"></i> Se debitó
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <div class="panel-total">
          Total: {{ panel.cantidad }} cheque{{ panel.cantidad === 1 ? '' : 's' }} · <strong>${{ formatMonto(panel.total) }}</strong>
        </div>
      </div>
    </div>

    <!-- Modal: el correo de los lunes -->
    <div v-if="aviso" class="modal-overlay" @click.self="aviso = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Aviso de cheques por correo</h3>
          <button @click="aviso = null" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <p style="margin-top:0;">
            Todos {{ aviso.horario }} sale un correo con los cheques que vencen esa semana (de sábado a viernes): número, proveedor,
            vencimiento, obra e importe, con el Excel y el PDF adjuntos.
          </p>
          <div class="form-group">
            <label>¿A qué correo se manda?</label>
            <input v-model="avisoTexto" type="text" placeholder="tesoreria@empresa.com, jose@empresa.com" @keyup.enter="guardarAviso" />
            <small class="sub">Uno o varios, separados por coma. Vacío, no se manda.</small>
          </div>
          <button class="btn-action btn-plano" style="width:100%;" :disabled="guardandoAviso || avisoTexto.trim() === aviso.destinatarios.join(', ')" @click="guardarAviso">
            <span v-if="guardandoAviso"><i class="fas fa-spinner fa-spin"></i> Guardando…</span>
            <span v-else><i class="fas fa-check"></i> Guardar</span>
          </button>
          <div class="aviso-dato" style="margin-top:12px;">
            <span>Se manda a</span>
            <strong v-if="aviso.destinatarios.length">{{ aviso.destinatarios.join(', ') }}<small v-if="aviso.origen === 'servidor'" class="sub"> (configurado en el servidor)</small></strong>
            <strong v-else class="aviso-falta">ninguna dirección todavía</strong>
          </div>
          <div class="aviso-dato">
            <span>Envío de correos del servidor</span>
            <strong v-if="aviso.correo_configurado">configurado</strong>
            <strong v-else class="aviso-falta">sin configurar</strong>
          </div>
          <p v-if="!aviso.correo_configurado" class="sub">
            Para que el servidor pueda mandar correos hace falta la cuenta desde la que salen: SMTP_HOST, SMTP_USER y SMTP_PASS en
            Render (por ejemplo, una cuenta de Gmail con una contraseña de aplicación). Hasta entonces no sale ningún correo.
          </p>
          <button class="btn-action" style="width:100%; margin-top:10px;" :disabled="enviandoAviso || !aviso.destinatarios.length || !aviso.correo_configurado" @click="enviarAvisoAhora">
            <span v-if="enviandoAviso"><i class="fas fa-spinner fa-spin"></i> Enviando…</span>
            <span v-else><i class="fas fa-paper-plane"></i> Mandarlo ahora (los de esta semana)</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Filtros -->
    <div class="card" style="margin-bottom:14px;">
      <div class="filtros">
        <div class="form-group">
          <label>N° de cheque</label>
          <input type="text" v-model="filtros.numero" inputmode="numeric" placeholder="16645464" @keyup.enter="cargarCheques" />
        </div>
        <div class="form-group">
          <label>Beneficiario</label>
          <input type="text" v-model="filtros.beneficiario" placeholder="A nombre de quién" @keyup.enter="cargarCheques" />
        </div>
        <div class="form-group">
          <label>Concepto</label>
          <input type="text" v-model="filtros.concepto" placeholder="Por qué se pagó" @keyup.enter="cargarCheques" />
        </div>
        <div class="form-group">
          <label>N° de factura</label>
          <input type="text" v-model="filtros.nro_comprobante" placeholder="0001-00001234" @keyup.enter="cargarCheques" />
        </div>
        <div class="form-group">
          <label>Banco</label>
          <input type="text" v-model="filtros.banco" placeholder="Banco" @keyup.enter="cargarCheques" />
        </div>
        <div class="form-group">
          <label>Cuenta emisora</label>
          <select v-model="filtros.cuenta_bancaria_id">
            <option value="">Todas</option>
            <option v-for="c in cuentas" :key="c.id" :value="c.id">{{ c.nombre }}</option>
          </select>
        </div>
        <div class="form-group">
          <label>Estado</label>
          <select v-model="filtros.estado">
            <option value="">Todos</option>
            <option value="pendiente">Pendiente (y rechazados sin reemplazo)</option>
            <option value="pagado">Pagado</option>
            <option value="rechazado">Rechazado</option>
            <option value="anulado">Anulado</option>
          </select>
        </div>
        <div class="form-group">
          <label>Filtrar por fecha de</label>
          <select v-model="filtros.campo_fecha">
            <option value="vencimiento">Vencimiento</option>
            <option value="emision">Emisión</option>
            <option value="pago">Pago</option>
          </select>
        </div>
        <div class="form-group">
          <label>Desde</label>
          <input type="date" v-model="filtros.fecha_desde" />
        </div>
        <div class="form-group">
          <label>Hasta</label>
          <input type="date" v-model="filtros.fecha_hasta" />
        </div>
        <!-- Los emitidos antes de la factura que todavía no están atados a
             ningún gasto (el flujo de caja los muestra como "Cheques sin gasto
             asignado" cuando se debitan). -->
        <label class="filtro-sin-gasto">
          <input type="checkbox" v-model="filtros.sin_gasto" @change="alFiltrarSinGasto" /> Solo los sin gasto
        </label>
        <div class="filtros-botones">
          <button @click="cargarCheques" class="btn-action btn-info" style="height:42px;">
            <i class="fas fa-search"></i> Filtrar
          </button>
          <button @click="limpiarFiltros" class="btn-action btn-plano" style="height:42px;">
            Limpiar
          </button>
        </div>
      </div>
    </div>

    <!-- Listado general -->
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div class="card-title" style="margin:0;">📋 Todos los cheques</div>
        <!-- Lo que se ve, con los filtros de arriba, en Excel o en PDF. -->
        <div class="panel-botones">
          <button type="button" class="btn-action btn-plano" :disabled="!!descargandoListado || !cheques.length" @click="descargarListado('xlsx')">
            <i :class="['fas', descargandoListado === 'xlsx' ? 'fa-spinner fa-spin' : 'fa-file-excel']"></i> Excel
          </button>
          <button type="button" class="btn-action btn-plano" :disabled="!!descargandoListado || !cheques.length" @click="descargarListado('pdf')">
            <i :class="['fas', descargandoListado === 'pdf' ? 'fa-spinner fa-spin' : 'fa-file-pdf']"></i> PDF
          </button>
        </div>
        <!-- Por número se ve cada chequera en orden (BSE, Galicia, echeqs) y
             se nota enseguida si falta alguno. -->
        <label class="orden-cheques">Ordenar por
          <select v-model="ordenCheques">
            <option value="numero">Número</option>
            <option value="vencimiento">Vencimiento</option>
            <option value="emision">Emisión</option>
          </select>
        </label>
      </div>
      <div v-if="cheques.length === 0" style="color:var(--color-text-muted); font-size:0.9rem;">Sin resultados.</div>
      <div v-else>
        <!-- Angosta a propósito (27/10/2026): con doce columnas los botones quedaban
             al final de la barra de desplazamiento. Concepto, origen y factura van
             juntos; la emisión, debajo del vencimiento; el débito, con el estado. Y
             si igual no entra, los botones quedan fijos a la derecha. -->
        <div class="table-wrapper">
          <table class="tabla-cheques">
            <thead>
              <tr>
                <th>N° Cheque</th><th>Cuenta / banco</th><th>Beneficiario</th><th>Qué paga</th>
                <th>Vencimiento</th><th class="importe">Importe</th><th>Estado</th><th class="acciones">Acciones</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="ch in chequesOrdenados" :key="ch.id" :class="{ anulado: !chequeCuenta(ch) }">
                <td>
                  <strong>{{ ch.numero }}</strong>
                  <span v-if="ch.compartido" class="compartido" :title="textoCompartido(ch.compartido)">
                    🔗 {{ textoCompartido(ch.compartido) }}
                  </span>
                  <span v-if="ch.reemplazaA" class="compartido">↩ reemplaza al N° {{ ch.reemplazaA.numero }} (rechazado)</span>
                </td>
                <td>
                  <template v-if="ch.origen === 'tercero'">
                    <span class="badge badge-tercero">De tercero</span>
                    <span class="sub bloque">{{ ch.librador || 'Librador sin cargar' }}</span>
                    <span v-if="ch.cuentaRelacionada" class="sub bloque">se le debe a {{ ch.cuentaRelacionada.nombre }}</span>
                  </template>
                  <strong v-if="ch.cuentaBancaria">{{ ch.cuentaBancaria.nombre }}</strong>
                  <span :class="{ sub: ch.cuentaBancaria }">{{ ch.banco || (ch.cuentaBancaria ? '' : '—') }}</span>
                </td>
                <td>{{ ch.beneficiario || '—' }}</td>
                <td class="que-paga">
                  {{ conceptoDe(ch) }}
                  <span class="sub bloque">{{ origenDe(ch) }}</span>
                  <span v-if="facturaDe(ch) !== '—'" class="sub bloque">Factura {{ facturaDe(ch) }}</span>
                </td>
                <td class="fecha">
                  {{ formatFecha(ch.fecha_vencimiento) }}
                  <span v-if="ch.fecha_emision" class="sub bloque">emitido {{ formatFecha(ch.fecha_emision) }}</span>
                </td>
                <td class="importe"><strong>${{ formatMonto(ch.importe) }}</strong></td>
                <td>
                  <span :class="['badge', `badge-${ch.estado}`]">{{ ch.estado }}</span>
                  <span v-if="ch.fecha_pago" class="sub bloque">debitado {{ formatFecha(ch.fecha_pago) }}</span>
                  <span v-if="ch.estado === 'pagado' && ch.fecha_rechazo" class="sub bloque">rechazado el {{ formatFecha(ch.fecha_rechazo) }}{{ ch.motivo_rechazo ? ` (${ch.motivo_rechazo})` : '' }} y debitado después</span>
                  <template v-if="ch.estado === 'rechazado'">
                    <span class="sub bloque">{{ formatFecha(ch.fecha_rechazo) }}{{ ch.motivo_rechazo ? ` · ${ch.motivo_rechazo}` : '' }}</span>
                    <span v-if="ch.reemplazadoPor" class="sub bloque">reemplazado por N° {{ ch.reemplazadoPor.numero }}</span>
                    <span v-else class="sub bloque" style="color:#dc2626;">sin reemplazo: la deuda sigue</span>
                  </template>
                </td>
                <td class="acciones">
                  <button v-if="ch.estado === 'pendiente' && authStore.canModify" @click="abrirDebito(ch)" class="btn-sm btn-ok" title="Marcar debitado (elegís la fecha)">
                    <i class="fas fa-check"></i>
                  </button>
                  <button v-if="ch.estado === 'pagado' && authStore.canModify" @click="abrirDebito(ch)" class="btn-sm btn-plano" title="Corregir la fecha de débito">
                    <i class="fas fa-calendar-day"></i> Fecha
                  </button>
                  <!-- Marcado debitado por error (la contadora de MDF no encontraba cómo, 22/12/2026). Con el nombre
                       escrito: la flecha sola se confunde con la del historial, que está al lado. -->
                  <button v-if="ch.estado === 'pagado' && authStore.canModify" @click="deshacerDebito(ch)" class="btn-sm btn-plano" title="Volver a pendiente: no se debitó">
                    <i class="fas fa-rotate-left"></i> A pendiente
                  </button>
                  <button v-if="['pendiente', 'pagado'].includes(ch.estado) && authStore.canModify" @click="abrirRechazo(ch)" class="btn-sm btn-rechazo" title="Rechazado por el banco">
                    <i class="fas fa-circle-exclamation"></i>
                  </button>
                  <button v-if="ch.estado === 'rechazado' && authStore.canModify" @click="deshacerRechazo(ch)" class="btn-sm btn-ok" title="Deshacer rechazo">
                    <i class="fas fa-rotate-left"></i>
                  </button>
                  <!-- Rebotó y después se cobró: el débito, con el rechazo en la historia. -->
                  <button v-if="ch.estado === 'rechazado' && !ch.reemplazadoPor && authStore.canModify" @click="abrirDebito(ch)" class="btn-sm btn-ok" title="Registrar débito (rebotó y después se cobró)">
                    <i class="fas fa-check"></i>
                  </button>
                  <button v-if="['pendiente', 'pagado'].includes(ch.estado) && authStore.canModify" @click="anularCheque(ch)" class="btn-sm btn-anular" title="Anular">
                    <i class="fas fa-ban"></i>
                  </button>
                  <button v-if="ch.estado === 'anulado' && authStore.canModify" @click="reactivarCheque(ch)" class="btn-sm btn-ok" title="Volver a pendiente">
                    <i class="fas fa-rotate-left"></i>
                  </button>
                  <button v-if="sinGasto(ch) && authStore.canModify && !['anulado', 'rechazado'].includes(ch.estado)" @click="vincularCheque(ch)" class="btn-sm btn-ok" title="Vincular al gasto (llegó la factura)">
                    🔗
                  </button>
                  <button v-if="authStore.isAdmin" @click="eliminarCheque(ch.id)" class="btn-sm btn-delete" title="Eliminar">
                    <i class="fas fa-trash"></i>
                  </button>
                  <a :href="historialHref('cheques', ch.id)" target="_blank" rel="noopener" class="btn-sm btn-hist" title="Historial: quién lo cargó, lo corrigió o lo borró"><i class="fas fa-clock-rotate-left"></i></a>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <!-- El total no incluye los anulados: es el mismo criterio con el que
             el sistema calcula el costo de la obra. -->
        <div class="totales">
          <div>Total (sin anulados ni rechazados reemplazados): <strong>${{ formatMonto(total) }}</strong></div>
          <div v-if="totalAnulado > 0" class="anulado-nota">
            Fuera del total: ${{ formatMonto(totalAnulado) }}
          </div>
        </div>
      </div>
    </div>

    <!-- Modal agregar cheque -->
    <div v-if="modalAgregar" class="modal-overlay" @click.self="cerrarModal">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Agregar cheque</h3>
          <button @click="cerrarModal" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <!-- Fuera de .form-group a propósito: sus estilos estiran todo input
               al 100% y los radios quedaban desparramados. -->
          <div class="destino">
            <div class="destino-titulo">¿A qué gasto va?</div>
            <div class="opciones-destino">
              <label :class="{ activa: nuevoCheque.destino === 'gasto' }">
                <input type="radio" value="gasto" v-model="nuevoCheque.destino" />
                <span><strong>A un gasto ya cargado</strong><small>Se pone el número del gasto</small></span>
              </label>
              <label :class="{ activa: nuevoCheque.destino === 'sin_gasto' }">
                <input type="radio" value="sin_gasto" v-model="nuevoCheque.destino" />
                <span><strong>Todavía sin gasto</strong><small>La factura llega después</small></span>
              </label>
            </div>
          </div>
          <div v-if="nuevoCheque.destino === 'gasto'" class="form-group">
            <label>ID del Gasto *</label>
            <input type="number" v-model="nuevoCheque.gasto_id" placeholder="ID del gasto al que pertenece" />
          </div>
          <template v-else>
            <div class="form-group">
              <label>Tipo *</label>
              <select v-model="nuevoCheque.tipo">
                <option value="cheque">Cheque físico</option>
                <option value="echeq">Echeq</option>
              </select>
            </div>
            <p class="sub" style="margin:-4px 0 10px;">
              Queda suelto hasta que llegue la factura. Al cargar el gasto, en Cheques elegís "Usar un cheque ya emitido",
              o lo vinculás desde acá con el botón 🔗.
            </p>
          </template>
          <div class="form-group">
            <label>N° de Cheque *</label>
            <input type="text" v-model="nuevoCheque.numero" placeholder="12345678" />
          </div>
          <div class="form-group">
            <label>Cuenta emisora</label>
            <select v-model="nuevoCheque.cuenta_bancaria_id" @change="aplicarCuenta(nuevoCheque, cuentas, nuevoCheque.destino === 'sin_gasto' && nuevoCheque.tipo === 'cheque')">
              <option value="">Sin especificar</option>
              <option v-for="c in cuentasActivas" :key="c.id" :value="c.id">{{ c.nombre }}</option>
            </select>
          </div>
          <div class="form-group">
            <label>Banco</label>
            <input type="text" v-model="nuevoCheque.banco" placeholder="Nombre del banco" />
          </div>
          <div class="form-group">
            <label>Beneficiario</label>
            <input type="text" v-model="nuevoCheque.beneficiario" placeholder="A nombre de quién sale el cheque" />
          </div>
          <div class="form-group">
            <label>Concepto</label>
            <input type="text" v-model="nuevoCheque.concepto" placeholder="Si se deja vacío, se toma el del gasto" />
          </div>
          <div class="form-group">
            <label>Fecha de emisión</label>
            <input type="date" v-model="nuevoCheque.fecha_emision" :max="hoy" />
          </div>
          <div class="form-group">
            <label>Fecha de vencimiento *</label>
            <input type="date" v-model="nuevoCheque.fecha_vencimiento" />
          </div>
          <div class="form-group">
            <label>Fecha de pago</label>
            <input type="date" v-model="nuevoCheque.fecha_pago" :max="hoy" />
            <small style="color:var(--color-text-muted);">Si la completás, el cheque queda como pagado.</small>
          </div>
          <div class="form-group">
            <label>Importe *</label>
            <input type="number" v-model="nuevoCheque.importe" step="0.01" min="0" placeholder="0.00" />
          </div>
          <div class="form-group">
            <label>Observaciones</label>
            <textarea v-model="nuevoCheque.observaciones" rows="2"></textarea>
          </div>
          <button @click="guardarCheque" class="btn-action" style="width:100%;" :disabled="loading">
            <span v-if="loading"><i class="fas fa-spinner fa-spin"></i> Guardando...</span>
            <span v-else><i class="fas fa-save"></i> Guardar Cheque</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Modal: en qué fecha se debitó. Antes el ✓ lo daba por debitado hoy, y
         un cheque debitado la semana pasada quedaba con la fecha equivocada
         (y su gasto, pagado en otro día y en otro mes del flujo). -->
    <div v-if="debitando" class="modal-overlay" @click.self="debitando = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>{{ debitando.estado === 'pagado' ? 'Fecha de débito' : debitando.estado === 'rechazado' ? 'Registrar débito' : 'Marcar debitado' }} · N° {{ debitando.numero }}</h3>
          <button @click="debitando = null" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <p class="sub" style="margin-top:0;">
            ${{ formatMonto(debitando.importe) }} · vence {{ formatFecha(debitando.fecha_vencimiento) }}
            <template v-if="debitando.beneficiario"> · {{ debitando.beneficiario }}</template>
          </p>
          <p v-if="debitando.estado === 'rechazado'" class="sub">
            Se rechazó el {{ formatFecha(debitando.fecha_rechazo) }}<template v-if="debitando.motivo_rechazo"> ({{ debitando.motivo_rechazo }})</template>.
            Si después se cobró, poné la fecha en que se debitó. El rechazo queda anotado en el cheque.
          </p>
          <div class="form-group">
            <label>Se debitó el *</label>
            <input type="date" v-model="fechaDebito" :max="hoy" :min="debitando.estado === 'rechazado' ? debitando.fecha_rechazo : null" />
            <small class="sub">El gasto queda pagado en esta fecha, y en esta fecha sale la plata en el flujo de caja.</small>
          </div>
          <p v-if="debitando.compartido" class="sub">Paga varias facturas: el cheque se debita entero.</p>
          <button class="btn-action" style="width:100%;" :disabled="loading || !fechaDebito" @click="confirmarDebito">
            <span v-if="loading"><i class="fas fa-spinner fa-spin"></i> Guardando…</span>
            <span v-else><i class="fas fa-check"></i> {{ debitando.estado === 'pagado' ? 'Guardar la fecha' : debitando.estado === 'rechazado' ? 'Registrar débito' : 'Marcar debitado' }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Modal: atar un cheque emitido sin gasto a su gasto. Antes el 🔗 pedía
         el número interno del gasto, que ninguna pantalla muestra, y la
         contadora de MDF no supo cómo atar los cheques sin gasto de octubre
         (30/11/2026). Ahora propone los gastos del mismo proveedor. -->
    <div v-if="vinculando" class="modal-overlay" @click.self="vinculando = null">
      <div class="modal-box vinc-box">
        <div class="modal-header">
          <h3>Atar el {{ vinculando.tipo === 'echeq' ? 'echeq' : 'cheque' }} N° {{ vinculando.numero }} a su gasto</h3>
          <button @click="vinculando = null" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <p class="sub" style="margin-top:0;">
            ${{ formatMonto(vinculando.importe) }}<template v-if="vinculando.beneficiario"> · {{ vinculando.beneficiario }}</template>
            <template v-if="vinculando.concepto"> · {{ vinculando.concepto }}</template>
            · emitido {{ formatFecha(vinculando.fecha_emision) }}
            <template v-if="vinculando.fecha_pago"> · debitado {{ formatFecha(vinculando.fecha_pago) }}</template>
          </p>
          <div class="vinc-buscar">
            <input type="text" v-model="vinc.q" placeholder="Proveedor (o palabras de la descripción)" @keyup.enter="buscarGastosPosibles" />
            <button type="button" class="btn-action btn-info" @click="buscarGastosPosibles" :disabled="vinc.buscando">
              <i :class="['fas', vinc.buscando ? 'fa-spinner fa-spin' : 'fa-search']"></i> Buscar
            </button>
          </div>
          <div v-if="vinc.gastos === null" class="sub">Buscando…</div>
          <div v-else-if="!vinc.gastos.length" class="vinc-vacio">
            No hay gastos pagados con cheque o echeq que digan "{{ vinc.q }}". Probá con otra palabra del proveedor.
          </div>
          <template v-else>
            <!-- La búsqueda es por el titular del cheque: con Lo Bruno salían sus
                 30 gastos y ninguno era, porque la factura de ese cheque no
                 estaba cargada (un socio, 30/11/2026). Arriba van los que coinciden
                 con el cheque, con el motivo; los demás, solo si se piden. -->
            <div v-if="!vincProbables.length" class="vinc-ninguno">
              <strong>Ningún gasto coincide con este cheque.</strong>
              Lo más probable es que su factura todavía no esté cargada: cargá el gasto (en la obra → Agregar gasto, o en
              Gastos de oficina) con forma de pago cheque o echeq, y en "🔗 Usar un cheque ya emitido" elegí el
              N° {{ vinculando.numero }}.
            </div>
            <div v-else class="vinc-titulo">Coinciden con este cheque</div>
            <div v-if="vincVisibles.length" class="vinc-lista">
              <template v-for="g in vincVisibles" :key="`${g.clase}${g.id}`">
                <div v-if="g === vincOtros[0]" class="vinc-separador">Otros gastos de este proveedor: no coinciden con el cheque</div>
                <label :class="['vinc-fila', { elegido: vinc.elegido === g, otro: !g.probable }]">
                  <input type="radio" :value="g" v-model="vinc.elegido" @change="alElegirGasto(g)" />
                  <span class="vinc-texto">
                    <strong>{{ formatFecha(g.fecha) }} · {{ g.proveedor || 'sin proveedor' }}</strong>
                    <span class="sub bloque">{{ g.obra }}{{ g.nro_comprobante ? ` · Fac ${g.nro_comprobante}` : '' }}{{ g.descripcion ? ` · ${g.descripcion}` : '' }}</span>
                    <span class="sub bloque">Vale ${{ formatMonto(g.monto) }} · {{ textoChequesDelGasto(g) }}</span>
                    <span v-if="(g.motivos || []).length" class="vinc-motivos">
                      <span v-for="m in g.motivos" :key="m" class="vinc-motivo">✓ {{ m }}</span>
                    </span>
                  </span>
                </label>
              </template>
            </div>
            <button v-if="vincOtros.length && !vinc.verOtros" type="button" class="vinc-ver-otros" @click="vinc.verOtros = true">
              Ver {{ vincProbables.length ? 'también ' : '' }}los otros {{ vincOtros.length }} gastos de este proveedor
            </button>
          </template>
          <div v-if="vinc.elegido" class="form-group" style="margin-top:12px;">
            <label>Cuánto de este cheque es de ese gasto</label>
            <input type="text" v-model="vinc.importe" inputmode="decimal" />
            <small class="sub">Si es todo el cheque, dejalo en ${{ formatMonto(vinculando.importe) }}. Si es una parte, lo que quede sigue sin gasto y se ata a otro.</small>
          </div>
          <button class="btn-action" style="width:100%; margin-top:10px;" :disabled="loading || !vinc.elegido" @click="confirmarVinculo">
            <span v-if="loading"><i class="fas fa-spinner fa-spin"></i> Guardando…</span>
            <span v-else>🔗 Atar al gasto elegido</span>
          </button>
          <p v-if="vincProbables.length" class="sub vinc-pie">
            ¿El gasto no está? Cargalo con la factura (en la obra → Agregar gasto, o en Gastos de oficina) con forma de pago
            cheque o echeq, y en "🔗 Usar un cheque ya emitido" elegí el N° {{ vinculando.numero }}. Así no se carga dos veces.
          </p>
        </div>
      </div>
    </div>

    <!-- Modal: cheque rechazado -->
    <div v-if="rechazando" class="modal-overlay" @click.self="rechazando = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Cheque N° {{ rechazando.numero }} rechazado</h3>
          <button @click="rechazando = null" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <p class="nota-rechazo">
            El pago del cheque se revierte y el gasto vuelve a quedar impago por ${{ formatMonto(rechazando.importe) }}.
            <template v-if="rechazando.compartido"> Paga varias facturas: se rechaza entero.</template>
          </p>
          <div class="fila2">
            <div class="form-group"><label>Fecha del rechazo *</label><input type="date" v-model="formRechazo.fecha" :max="hoy" /></div>
            <div class="form-group">
              <label>Motivo</label>
              <select v-model="formRechazo.motivo">
                <option>Sin fondos</option>
                <option>Firma no coincide</option>
                <option>Defectos formales</option>
                <option>Cuenta cerrada</option>
                <option>Otro</option>
              </select>
            </div>
          </div>
          <div class="fila2">
            <div class="form-group"><label>Comisión del banco ($)</label><input type="number" step="0.01" min="0" v-model="formRechazo.comision" /></div>
            <div class="form-group"><label>Multa BCRA ($)</label><input type="number" step="0.01" min="0" v-model="formRechazo.multa" /></div>
          </div>
          <small class="sub">La comisión y la multa quedan como gastos administrativos ya debitados (Impuestos y comisiones bancarias).</small>

          <label class="check"><input type="checkbox" v-model="formRechazo.conReemplazo" /> Se entrega otro cheque en su lugar</label>
          <template v-if="formRechazo.conReemplazo">
            <div class="fila2">
              <div class="form-group"><label>N° del nuevo cheque *</label><input v-model="formRechazo.reemplazo.numero" /></div>
              <div class="form-group">
                <label>Cuenta emisora</label>
                <select v-model="formRechazo.reemplazo.cuenta_bancaria_id" @change="aplicarCuenta(formRechazo.reemplazo, cuentas)">
                  <option value="">Sin especificar</option>
                  <option v-for="c in cuentasActivas" :key="c.id" :value="c.id">{{ c.nombre }}</option>
                </select>
              </div>
            </div>
            <div class="fila2">
              <div class="form-group"><label>Banco</label><input v-model="formRechazo.reemplazo.banco" /></div>
              <div class="form-group"><label>Vencimiento *</label><input type="date" v-model="formRechazo.reemplazo.fecha_vencimiento" /></div>
            </div>
            <small class="sub">Queda en el mismo gasto y por el mismo importe; el rechazado deja de contar.</small>
          </template>
          <p v-else class="sub">Sin reemplazo, el gasto queda debiendo: después se carga el nuevo cheque o el pago.</p>

          <button @click="confirmarRechazo(false)" class="btn-action btn-rechazo-grande" style="width:100%; margin-top:12px;" :disabled="loading">
            Registrar rechazo
          </button>
        </div>
      </div>
    </div>

    <!-- Modal: cuentas emisoras -->
    <!-- Chequeras físicas: solo sus números se aceptan para cheques de esa cuenta. -->
    <div v-if="modalChequeras" class="modal-overlay" @click.self="modalChequeras = false">
      <div class="modal-box" style="max-width:760px;">
        <div class="modal-header">
          <h3>Chequeras físicas</h3>
          <button @click="modalChequeras = false" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <p class="sub">
            Cada chequera retirada del banco, con su numeración. Una cuenta que tiene chequeras cargadas solo acepta
            cheques físicos con esos números; al cargar uno se propone el próximo libre. Los echeqs no se controlan.
          </p>
          <div v-if="!chequeras.length" class="sub" style="margin:10px 0;">Todavía no hay chequeras cargadas.</div>
          <div v-for="c in chequeras" :key="c.id" :class="['chequera', { inactiva: !c.activa }]">
            <div>
              <strong>{{ c.cuenta }}</strong> · del <strong>{{ c.desde }}</strong> al <strong>{{ c.hasta }}</strong>
              <span class="sub"> · retirada {{ c.fecha_retiro ? formatFecha(c.fecha_retiro) : '—' }}<template v-if="c.observaciones"> · {{ c.observaciones }}</template></span>
              <div class="sub">
                Usados {{ c.usados }} de {{ c.total }} · quedan {{ c.disponibles }}
                <template v-if="c.activa && c.proximo"> · próximo libre <strong>{{ c.proximo }}</strong></template>
                <template v-if="!c.activa"> · desactivada</template>
              </div>
              <div class="barra-chequera"><div :style="{ width: Math.round((c.usados / c.total) * 100) + '%' }"></div></div>
            </div>
            <div style="white-space:nowrap;">
              <button class="btn-sm btn-plano" :title="c.activa ? 'Desactivar (terminada o perdida)' : 'Activar'" @click="alternarChequera(c)">
                <i :class="['fas', c.activa ? 'fa-eye-slash' : 'fa-eye']"></i>
              </button>
              <button v-if="authStore.isAdmin && !c.usados" class="btn-sm btn-delete" title="Borrar" @click="borrarChequera(c)">🗑</button>
            </div>
          </div>
          <div class="chequera-form">
            <div class="cf-titulo">Cargar una chequera nueva</div>
            <div class="cf-grilla">
              <div class="form-group">
                <label>Cuenta emisora *</label>
                <select v-model="nuevaChequera.cuenta_bancaria_id">
                  <option value="">Elegí la cuenta</option>
                  <option v-for="c in cuentas.filter((x) => x.activa)" :key="c.id" :value="c.id">{{ c.nombre }}</option>
                  <!-- Un banco de la lista que todavía no tiene cuenta emisora: se crea al guardar. -->
                  <option v-for="b in bancosSinCuenta" :key="'b' + b" :value="'banco:' + b">{{ b }} {{ empresaCorto }} (se crea la cuenta)</option>
                </select>
                <small v-if="!cuentas.length && !bancosSinCuenta.length">Cargá el banco en Dinero → Bancos o la cuenta en "Cuentas emisoras".</small>
              </div>
              <div class="form-group"><label>Desde el N° *</label><input v-model="nuevaChequera.desde" inputmode="numeric" placeholder="15465325" /></div>
              <div class="form-group"><label>Hasta el N° *</label><input v-model="nuevaChequera.hasta" inputmode="numeric" placeholder="15465400" /></div>
              <div class="form-group"><label>Fecha de retiro</label><input type="date" v-model="nuevaChequera.fecha_retiro" /></div>
              <div class="form-group cf-ancho"><label>Observaciones</label><input v-model="nuevaChequera.observaciones" placeholder="Ej.: retirada por la contadora" /></div>
            </div>
            <button type="button" class="btn-action" style="width:100%; margin-top:8px;" :disabled="guardandoChequera" @click="guardarChequera">
              <i class="fas fa-check"></i> Guardar chequera
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="modalCuentas" class="modal-overlay" @click.self="modalCuentas = false">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Cuentas emisoras de cheques</h3>
          <button @click="modalCuentas = false" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <p class="sub">Las cuentas desde las que se libran cheques (por ejemplo BSE MDF, BSE Falube, Galicia MDF).</p>
          <div v-for="c in cuentas" :key="c.id" :class="['cuenta', { inactiva: !c.activa }]">
            <template v-if="editandoCuenta?.id === c.id">
              <input v-model="editandoCuenta.nombre" placeholder="Nombre" />
              <input v-model="editandoCuenta.banco" placeholder="Banco" />
              <input v-model="editandoCuenta.titular" placeholder="Titular" />
              <button class="btn-sm btn-ok" @click="guardarCuenta(editandoCuenta)"><i class="fas fa-check"></i></button>
            </template>
            <template v-else>
              <div><strong>{{ c.nombre }}</strong> <span class="sub">{{ [c.banco, c.titular].filter(Boolean).join(' · ') }}</span></div>
              <div style="white-space:nowrap;">
                <button class="btn-sm btn-plano" title="Editar" @click="editandoCuenta = { ...c }"><i class="fas fa-edit"></i></button>
                <button class="btn-sm btn-plano" :title="c.activa ? 'Desactivar' : 'Activar'" @click="guardarCuenta({ id: c.id, activa: !c.activa })">
                  <i :class="['fas', c.activa ? 'fa-eye-slash' : 'fa-eye']"></i>
                </button>
              </div>
            </template>
          </div>
          <div class="cuenta nueva">
            <input v-model="nuevaCuenta.nombre" placeholder="Nombre (ej.: BSE MDF)" />
            <input v-model="nuevaCuenta.banco" placeholder="Banco" />
            <input v-model="nuevaCuenta.titular" placeholder="Titular (MDF, Falube...)" />
            <button class="btn-sm btn-ok" :disabled="!nuevaCuenta.nombre.trim()" @click="guardarCuenta(nuevaCuenta)"><i class="fas fa-plus"></i></button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { textoCompartido } from "../utils/chequeCompartido.js";
import { cargarCuentasBancarias, olvidarCuentasBancarias, aplicarCuenta, chequeCuenta } from "../utils/cuentasBancarias.js";
import { cargarBancos } from "../utils/bancos.js";
import { empresa } from "../config/empresa.js";
import { hoyArgentina } from "../utils/fechas.js";
import { leerImporte, importeParaEditar } from "../utils/importes.js";

const chequeVacio = () => ({
  destino: "gasto", tipo: "cheque",
  gasto_id: "", numero: "", banco: "", cuenta_bancaria_id: "", beneficiario: "", concepto: "",
  fecha_emision: "", fecha_vencimiento: "", fecha_pago: "", importe: "", observaciones: "",
});

const filtrosVacios = () => ({
  numero: "", beneficiario: "", concepto: "", nro_comprobante: "", banco: "", cuenta_bancaria_id: "",
  estado: "", campo_fecha: "vencimiento", fecha_desde: "", fecha_hasta: "", sin_gasto: false,
});

export default {
  name: "ChequesView",
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      // Cómo se ordena el listado general (se recuerda en este navegador).
      ordenCheques: (() => { try { return localStorage.getItem("ordenCheques") || "numero"; } catch { return "numero"; } })(),
      // Las chequeras físicas (routes/chequeras.js).
      // La lista de bancos (Dinero → Bancos): de ahí se puede crear la cuenta emisora.
      bancos: [], empresaCorto: empresa.corto,
      guardandoChequera: false,
      modalChequeras: false, chequeras: [],
      nuevaChequera: { cuenta_bancaria_id: "", desde: "", hasta: "", fecha_retiro: "", observaciones: "" },
      // Los totales por período (esta semana, la que viene, el mes...).
      vencimientos: [],
      // La 1Q y la 2Q de un mes (routes/cheques.js → /quincenas); arranca en el de hoy.
      quincenas: null,
      mesQuincenas: hoyArgentina().slice(0, 7),
      periodoActivo: null,
      cheques: [],
      total: 0,
      totalAnulado: 0,
      // Los cheques del recuadro elegido (routes/cheques.js → /a-vencer).
      panel: { clave: "esta_semana", nombre: "Esta semana", desde: "", hasta: "", cheques: [], cantidad: 0, total: 0 },
      cargandoPanel: false, descargando: null, pedidoPanel: 0, descargandoListado: null,
      aviso: null, avisoTexto: "", enviandoAviso: false, guardandoAviso: false,
      filtros: { ...filtrosVacios(), estado: "pendiente" },
      modalAgregar: false,
      loading: false,
      nuevoCheque: { ...chequeVacio(), gasto_id: this.$route.query.gasto_id || "" },
      cuentas: [], modalCuentas: false, editandoCuenta: null,
      nuevaCuenta: { nombre: "", banco: "", titular: "" },
      rechazando: null, formRechazo: {},
      debitando: null, fechaDebito: "",
      // El cheque sin gasto que se está atando a su gasto, y la búsqueda.
      vinculando: null, vinc: { q: "", gastos: null, elegido: null, importe: "", buscando: false, verOtros: false },
    };
  },
  computed: {
    // Por número: banco por banco y, dentro de cada uno, en orden numérico
    // (el 99 antes que el 100). Por fecha: la más próxima primero.
    chequesOrdenados() {
      const lista = [...(this.cheques || [])];
      const banco = (c) => String(c.banco || "").trim().toLowerCase();
      const num = (c) => { const d = String(c.numero || "").replace(/\D/g, ""); return d ? Number(d) : Infinity; };
      const fecha = (c, k) => String(c[k] || "9999-12-31").slice(0, 10);
      if (this.ordenCheques === "vencimiento") return lista.sort((a, b) => fecha(a, "fecha_vencimiento").localeCompare(fecha(b, "fecha_vencimiento")) || num(a) - num(b));
      if (this.ordenCheques === "emision") return lista.sort((a, b) => fecha(a, "fecha_emision").localeCompare(fecha(b, "fecha_emision")) || num(a) - num(b));
      return lista.sort((a, b) => banco(a).localeCompare(banco(b)) || num(a) - num(b) || a.id - b.id);
    },
    bancosSinCuenta() {
      const n = (s) => String(s || "").trim().toLowerCase();
      const conCuenta = new Set((this.cuentas || []).map((c) => n(c.banco)));
      return (this.bancos || []).map((b) => b.nombre).filter((b) => b && !conCuenta.has(n(b)));
    },
    cuentasActivas() { return this.cuentas.filter((c) => c.activa); },
    // El mismo título que el PDF y el Excel (utils/chequesAVencer.js → tituloDe):
    // la quincena trae su frase, "la 2ª quincena de octubre de 2026 (2Q)".
    tituloPanel() {
      if (this.panel.clave === "vencidos") return "Cheques vencidos sin debitar";
      return `Cheques que vencen ${this.panel.frase || String(this.panel.nombre || "").toLowerCase()}`;
    },
    // Hoy en Argentina: con la hora UTC, después de las 21 ya era mañana.
    hoy() { return hoyArgentina(); },
    // Atar un cheque sin gasto: los gastos que coinciden con el cheque (le
    // falta lo del cheque, o ya tiene otro de la misma tanda) y los demás del
    // mismo proveedor, que se ven solo si se piden.
    vincProbables() { return (this.vinc.gastos || []).filter((g) => g.probable); },
    vincOtros() { return (this.vinc.gastos || []).filter((g) => !g.probable); },
    vincVisibles() { return this.vinc.verOtros ? [...this.vincProbables, ...this.vincOtros] : this.vincProbables; },
  },
  watch: {
    ordenCheques(v) { try { localStorage.setItem("ordenCheques", v); } catch { /* sin almacenamiento: no pasa nada */ } },
  },
  methods: {
    // El historial del registro (Control y cierre → Registro de cambios), en otra pestaña.
    historialHref(tabla, id) {
      return this.$router.resolve({ name: "RegistroCambios", query: { tabla, registro_id: String(id) } }).href;
    },
    formatMonto(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    textoCompartido, aplicarCuenta, chequeCuenta,
    async cargarCuentas(forzar = false) {
      try { this.cuentas = await cargarCuentasBancarias({ forzar }); } catch { this.cuentas = []; }
    },
    async guardarCuenta(c) {
      try {
        if (c.id) await api.put(`/cuentas-bancarias/${c.id}`, c);
        else await api.post("/cuentas-bancarias", c);
        this.editandoCuenta = null;
        this.nuevaCuenta = { nombre: "", banco: "", titular: "" };
        olvidarCuentasBancarias();
        await this.cargarCuentas(true);
      } catch (err) { this.toast.error(err.response?.data?.message || "No se pudo guardar la cuenta"); }
    },
    abrirRechazo(ch) {
      this.rechazando = ch;
      this.formRechazo = {
        fecha: this.hoy, motivo: "Sin fondos", comision: "", multa: "", conReemplazo: false,
        reemplazo: { numero: "", banco: ch.banco || "", cuenta_bancaria_id: ch.cuenta_bancaria_id || "", fecha_vencimiento: "" },
      };
    },
    async confirmarRechazo(permitirDuplicado) {
      const f = this.formRechazo;
      if (f.conReemplazo && (!f.reemplazo.numero || !f.reemplazo.fecha_vencimiento)) {
        return this.toast.warning("El nuevo cheque necesita número y vencimiento");
      }
      this.loading = true;
      try {
        const { data } = await api.post(`/cheques/${this.rechazando.id}/rechazar`, {
          fecha: f.fecha, motivo: f.motivo, comision: f.comision || 0, multa: f.multa || 0,
          reemplazo: f.conReemplazo ? f.reemplazo : null, permitir_duplicado: permitirDuplicado,
        });
        this.toast.success(data.message, { timeout: 8000 });
        this.rechazando = null;
        this.cargarCheques();
        this.cargarChequesSemana();
      } catch (err) {
        if (err.response?.data?.codigo === "CHEQUE_DUPLICADO" && confirm(`${err.response.data.message} ¿Cargarlo igual?`)) {
          this.loading = false;
          return await this.confirmarRechazo(true);
        }
        this.toast.error(err.response?.data?.message || "No se pudo registrar el rechazo");
      } finally { this.loading = false; }
    },
    async deshacerRechazo(ch) {
      if (!confirm(`¿Deshacer el rechazo del cheque N° ${ch.numero}? Vuelve a pendiente y se borran su reemplazo, la comisión y la multa.`)) return;
      try {
        const { data } = await api.post(`/cheques/${ch.id}/deshacer-rechazo`);
        this.toast.success(data.message);
        this.cargarCheques();
        this.cargarChequesSemana();
      } catch (err) { this.toast.error(err.response?.data?.message || "No se pudo deshacer"); }
    },
    diasRestantes(fecha) {
      if (!fecha) return 0;
      const hoy = new Date(); hoy.setHours(0,0,0,0);
      const venc = new Date(fecha + "T00:00:00");
      return Math.ceil((venc - hoy) / (1000 * 60 * 60 * 24));
    },
    formatFecha(f) {
      if (!f) return "—";
      const d = new Date(f + "T00:00:00");
      return `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}/${d.getFullYear()}`;
    },
    sinGasto(ch) { return !ch.gasto_id && !ch.gasto_admin_id && !ch.cancelacion_id && !ch.movimiento_socio_id && !ch.caja_id && ch.origen !== "tercero"; },
    // Un cheque emitido antes de la factura: se engancha al gasto cuando llega.
    // El modal propone los gastos del mismo proveedor (routes/cheques.js →
    // /:id/gastos-posibles); antes había que escribir el número interno del gasto.
    vincularCheque(ch) {
      this.vinculando = ch;
      this.vinc = { q: ch.beneficiario || "", gastos: null, elegido: null, importe: importeParaEditar(ch.importe), buscando: false, verOtros: false };
      this.buscarGastosPosibles();
    },
    async buscarGastosPosibles() {
      if (!this.vinculando) return;
      const pedido = this.vinculando.id;
      this.vinc.buscando = true;
      try {
        const { data } = await api.get(`/cheques/${pedido}/gastos-posibles`, { params: { q: this.vinc.q || undefined } });
        if (this.vinculando?.id !== pedido) return;
        this.vinc.gastos = data.gastos || [];
        this.vinc.elegido = null;
        this.vinc.verOtros = false;
      } catch (e) {
        this.vinc.gastos = [];
        this.toast.error(e.response?.data?.message || "No se pudieron buscar los gastos");
      } finally { this.vinc.buscando = false; }
    },
    // Los cheques que ya tiene el gasto, cada uno con su importe. Antes decía
    // "2 cheques por $4.000.000" (la suma) y se leía como dos de cuatro
    // millones cuando eran dos de dos (un socio, 30/11/2026).
    textoChequesDelGasto(g) {
      const lista = g.cheques || [];
      if (!lista.length) return g.cantidad_cheques ? `${g.cantidad_cheques} cheque(s) que suman $${this.formatMonto(g.con_cheques)}` : "sin cheques";
      const numeros = lista.map((c) => c.numero).join(", ");
      if (lista.length === 1) return `1 cheque de $${this.formatMonto(lista[0].importe)} (N° ${numeros})`;
      const iguales = lista.every((c) => Math.abs(c.importe - lista[0].importe) < 0.02);
      if (iguales) return `${lista.length} cheques de $${this.formatMonto(lista[0].importe)} c/u (N° ${numeros})`;
      const partes = lista.slice(0, 4).map((c) => `$${this.formatMonto(c.importe)}`).join(" + ");
      return `${lista.length} cheques: ${partes}${lista.length > 4 ? ` y ${lista.length - 4} más` : ""} = $${this.formatMonto(g.con_cheques)} (N° ${numeros})`;
    },
    // Si al gasto le falta menos que el cheque, se propone esa parte: lo que
    // sobra sigue sin gasto para el próximo.
    alElegirGasto(g) {
      const importe = Number(this.vinculando.importe);
      this.vinc.importe = importeParaEditar(g.falta > 0.5 && g.falta < importe - 0.005 ? g.falta : importe);
    },
    async confirmarVinculo() {
      const ch = this.vinculando;
      const g = this.vinc.elegido;
      if (!ch || !g) return;
      // Un texto que no se entiende no se manda como "todo": antes "1.500.000"
      // sin coma daba NaN y se asignaba el cheque entero, y "150.000" se leía como 150.
      const txt = String(this.vinc.importe || "").trim();
      const importe = txt ? leerImporte(txt) : null;
      if (txt && !(importe > 0)) return this.toast.warning(`No se entiende el importe "${txt}". Escribilo como 150.000 o 150000,50.`);
      const todo = !importe || Math.abs(importe - Number(ch.importe)) < 0.005;
      this.loading = true;
      try {
        await api.post(`/cheques/${ch.id}/vincular`, {
          ...(g.clase === "oficina" ? { gasto_admin_id: g.id } : { gasto_id: g.id }),
          importe: todo ? null : importe,
        });
        this.toast.success(`${ch.tipo === "echeq" ? "Echeq" : "Cheque"} N° ${ch.numero} atado al gasto de ${g.proveedor || g.obra} del ${this.formatFecha(g.fecha)}`);
        this.vinculando = null;
        this.cargarCheques();
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo vincular el cheque", { timeout: 10000 }); }
      finally { this.loading = false; }
    },
    origenDe(ch) {
      // Se le dio a un socio para su caja: no es gasto, se gasta desde la caja (Dinero → Cajas de socios).
      if (ch.caja_id) return `Para la ${ch.caja?.nombre || "caja de un socio"}: no es gasto, se paga desde la caja`;
      if (this.sinGasto(ch) && Number(ch.importe_papel) > 0) {
        return `Sin asignar todavía: parte de un cheque de $${this.formatMonto(ch.importe_papel)} que paga varios gastos`;
      }
      if (this.sinGasto(ch)) return `Sin gasto todavía (${ch.tipo === "echeq" ? "echeq" : "cheque físico"})`;
      if (ch.cancelacion) return `Devolución a ${ch.beneficiario || "otra empresa"}`;
      if (ch.movimientoSocio) {
        const t = ch.movimientoSocio.tipo === "reintegro" ? "Reintegro" : "Retiro";
        return `${t} de socio — ${ch.movimientoSocio.socio?.nombre || ch.beneficiario || ""}`;
      }
      return ch.gastoAdmin ? "Gasto Admin" : (ch.gasto?.obra?.nombre || "—");
    },
    // El concepto se guarda en el cheque; si es viejo y no lo tiene, se muestra
    // la descripción del gasto para no dejar la columna vacía.
    conceptoDe(ch) { return ch.concepto || ch.gastoAdmin?.descripcion || ch.gasto?.descripcion || "—"; },
    facturaDe(ch) { return ch.gasto?.nro_comprobante || ch.gastoAdmin?.nro_comprobante || "—"; },
    async abrirChequeras() {
      this.modalChequeras = true;
      this.bancos = await cargarBancos();
      await this.cargarChequeras();
    },
    async cargarChequeras() {
      try { this.chequeras = (await api.get("/chequeras")).data.chequeras || []; } catch { this.chequeras = []; }
    },
    async guardarChequera() {
      const c = this.nuevaChequera;
      if (!c.cuenta_bancaria_id) return this.toast.warning("Elegí la cuenta emisora de la chequera.");
      if (!String(c.desde).trim() || !String(c.hasta).trim()) return this.toast.warning("Poné el primer y el último número de la chequera.");
      this.guardandoChequera = true;
      try {
        let cuentaId = c.cuenta_bancaria_id;
        // Elegido un banco sin cuenta emisora: se crea la cuenta (ej.: "BSE MDF").
        if (String(cuentaId).startsWith("banco:")) {
          const banco = String(cuentaId).slice(6);
          const { data } = await api.post("/cuentas-bancarias", { nombre: `${banco} ${this.empresaCorto}`, banco, titular: this.empresaCorto });
          cuentaId = data.id;
          olvidarCuentasBancarias();
          await this.cargarCuentas(true);
        }
        await api.post("/chequeras", { ...this.nuevaChequera, cuenta_bancaria_id: cuentaId });
        this.toast.success("Chequera cargada");
        this.nuevaChequera = { cuenta_bancaria_id: "", desde: "", hasta: "", fecha_retiro: "", observaciones: "" };
        await this.cargarChequeras();
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo guardar la chequera"); }
      finally { this.guardandoChequera = false; }
    },
    async alternarChequera(c) {
      try {
        await api.put(`/chequeras/${c.id}`, { activa: !c.activa });
        await this.cargarChequeras();
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo cambiar la chequera"); }
    },
    async borrarChequera(c) {
      if (!confirm(`¿Borrar la chequera del ${c.desde} al ${c.hasta}?`)) return;
      try {
        await api.delete(`/chequeras/${c.id}`);
        await this.cargarChequeras();
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo borrar la chequera"); }
    },
    limpiarFiltros() { this.filtros = filtrosVacios(); this.periodoActivo = null; this.cargarCheques(); },
    // Los sin gasto que importan suelen estar ya debitados: con "Pendiente"
    // elegido (lo que trae la pantalla) no se verían.
    alFiltrarSinGasto() {
      if (this.filtros.sin_gasto && this.filtros.estado === "pendiente") this.filtros.estado = "";
      this.cargarCheques();
    },
    async cargarVencimientos() {
      try {
        const r = await api.get("/cheques/vencimientos");
        this.vencimientos = r.data.periodos || [];
        // Desde el panel se llega con el período elegido.
        const pedido = this.$route.query.periodo;
        if (pedido && !this.periodoActivo) {
          const p = this.vencimientos.find((x) => x.clave === pedido);
          if (p) this.verPeriodo(p);
        }
      } catch { this.vencimientos = []; }
    },
    async cargarQuincenas() {
      try {
        const { data } = await api.get("/cheques/quincenas", { params: { mes: this.mesQuincenas } });
        this.quincenas = data;
      } catch { this.quincenas = null; }
    },
    // Las flechas: el mes anterior o el siguiente.
    moverMes(paso) {
      const [a, m] = this.mesQuincenas.split("-").map(Number);
      const d = new Date(a, m - 1 + paso, 1);
      this.mesQuincenas = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      this.cargarQuincenas();
    },
    // Un período: sus cheques se ven arriba (para bajarlos en Excel o PDF) y el
    // listado general queda filtrado con ellos, para marcarlos o corregirlos.
    // Una quincena va con su mes: la 1Q de octubre no es la de noviembre.
    verPeriodo(p) {
      this.periodoActivo = p.mes ? `${p.clave}@${p.mes}` : p.clave;
      this.cargarPanel(p.clave, p.mes || null);
      this.$nextTick(() => this.$refs.panel?.scrollIntoView({ behavior: "smooth", block: "start" }));
      this.filtros = { ...filtrosVacios(), estado: "pendiente", campo_fecha: "vencimiento",
        fecha_desde: p.desde || "", fecha_hasta: p.hasta || "" };
      this.cargarCheques();
    },
    cerrarModal() { this.modalAgregar = false; this.nuevoCheque = chequeVacio(); },
    async cargarCheques() {
      try {
        const params = {};
        for (const [k, v] of Object.entries(this.filtros)) if (v) params[k] = v;
        const r = await api.get("/cheques", { params });
        this.cheques = r.data.cheques || [];
        this.total = r.data.total || 0;
        this.totalAnulado = r.data.total_anulado || 0;
      } catch { this.cheques = []; this.total = 0; this.totalAnulado = 0; }
    },
    // Después de marcar, anular o cargar un cheque se vuelve a leer el recuadro
    // que se está mirando, y los totales de todos.
    cargarChequesSemana() { this.cargarPanel(); this.cargarVencimientos(); this.cargarQuincenas(); },
    async cargarPanel(clave = this.panel.clave, mes = this.panel.mes) {
      // Tocando dos recuadros seguidos, la respuesta del primero no pisa al segundo.
      const pedido = (this.pedidoPanel = (this.pedidoPanel || 0) + 1);
      this.cargandoPanel = true;
      try {
        const { data } = await api.get("/cheques/a-vencer", { params: { periodo: clave, mes } });
        if (pedido === this.pedidoPanel) this.panel = data;
      } catch { if (pedido === this.pedidoPanel) this.panel = { ...this.panel, clave, cheques: [], cantidad: 0, total: 0 }; }
      finally { this.cargandoPanel = false; }
    },
    async descargar(formato) {
      this.descargando = formato;
      try {
        const { data } = await api.get("/cheques/a-vencer", { params: { periodo: this.panel.clave, mes: this.panel.mes, formato }, responseType: "blob" });
        const f = (x) => this.formatFecha(x).split("/").join("-");
        const rango = this.panel.desde ? `${f(this.panel.desde)} al ${f(this.panel.hasta)}` : `al ${f(this.panel.hasta)}`;
        const url = URL.createObjectURL(data);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${this.tituloPanel} ${rango}.${formato}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch { this.toast.error(`No se pudo bajar el ${formato === "pdf" ? "PDF" : "Excel"}`); }
      finally { this.descargando = null; }
    },
    // El listado de abajo, con sus filtros, en Excel o en PDF (lo arma el servidor).
    async descargarListado(formato) {
      this.descargandoListado = formato;
      try {
        const params = { formato };
        for (const [k, v] of Object.entries(this.filtros)) if (v) params[k] = v;
        const { data } = await api.get("/cheques", { params, responseType: "blob" });
        const url = URL.createObjectURL(data);
        const a = document.createElement("a");
        a.href = url;
        a.download = `Cheques ${this.formatFecha(this.hoy).split("/").join("-")}.${formato}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch { this.toast.error(`No se pudo bajar el ${formato === "pdf" ? "PDF" : "Excel"}`); }
      finally { this.descargandoListado = null; }
    },
    async abrirAviso() {
      try {
        this.aviso = (await api.get("/cheques/aviso-semanal")).data;
        this.avisoTexto = this.aviso.destinatarios.join(", ");
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo leer la configuración del aviso"); }
    },
    async guardarAviso() {
      this.guardandoAviso = true;
      try {
        this.aviso = (await api.put("/cheques/aviso-semanal", { destinatarios: this.avisoTexto })).data;
        this.avisoTexto = this.aviso.destinatarios.join(", ");
        this.toast.success(this.aviso.destinatarios.length ? `El aviso de los lunes va a ${this.avisoTexto}` : "El aviso de los lunes no se manda a nadie");
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo guardar"); }
      finally { this.guardandoAviso = false; }
    },
    async enviarAvisoAhora() {
      this.enviandoAviso = true;
      try {
        const { data } = await api.post("/cheques/aviso-semanal/enviar");
        this.toast.success(data.message, { timeout: 8000 });
      } catch (e) { this.toast.error(e.response?.data?.message || "No se pudo mandar el aviso", { timeout: 10000 }); }
      finally { this.enviandoAviso = false; }
    },
    async cambiarEstado(ch, estado, mensaje) {
      try {
        await api.put(`/cheques/${ch.id}`, { estado });
        this.toast.success(mensaje);
        this.cargarCheques();
        this.cargarChequesSemana();
      } catch (err) { this.toast.error(err.response?.data?.message || "Error al actualizar"); }
    },
    // Un renglón del recuadro, como lo espera "Marcar debitado". Un cheque que paga
    // varias facturas sale una vez: el servidor debita todas sus partes.
    chequeDelPanel(ch) {
      return { id: ch.id, numero: ch.numero, importe: ch.importe, fecha_vencimiento: ch.vencimiento,
        beneficiario: ch.proveedor, estado: "pendiente", compartido: ch.facturas > 1 };
    },
    // La fecha que se propone: la del vencimiento si ya pasó, si no hoy (lo
    // mismo que "Se debitó" en Registrar pago). La de un debitado, la suya.
    abrirDebito(ch) {
      this.debitando = ch;
      const venc = String(ch.fecha_vencimiento || "").slice(0, 10);
      // Un rechazado que después se cobró: la fecha la elige ella (es otra que el vencimiento).
      this.fechaDebito = ch.estado === "rechazado" ? ""
        : ch.estado === "pagado" && ch.fecha_pago ? String(ch.fecha_pago).slice(0, 10) : (venc && venc <= this.hoy ? venc : this.hoy);
    },
    async confirmarDebito() {
      const ch = this.debitando;
      if (!this.fechaDebito) return this.toast.warning("Elegí la fecha en que se debitó.");
      if (this.fechaDebito > this.hoy) return this.toast.warning("La fecha de débito no puede ser posterior a hoy.");
      if (ch.estado === "rechazado" && ch.fecha_rechazo && this.fechaDebito < String(ch.fecha_rechazo).slice(0, 10)) {
        return this.toast.warning("El débito no puede ser anterior al rechazo.");
      }
      this.loading = true;
      try {
        if (ch.estado === "rechazado") {
          const { data } = await api.post(`/cheques/${ch.id}/redepositar`, { fecha: this.fechaDebito });
          this.toast.success(data.message);
        } else {
          await api.put(`/cheques/${ch.id}`, { estado: "pagado", fecha_pago: this.fechaDebito });
          this.toast.success(`Cheque N° ${ch.numero} debitado el ${this.formatFecha(this.fechaDebito)}`);
        }
        this.debitando = null;
        this.cargarCheques();
        this.cargarChequesSemana();
      } catch (err) { this.toast.error(err.response?.data?.message || "No se pudo guardar"); }
      finally { this.loading = false; }
    },
    anularCheque(ch) {
      if (!confirm(`¿Anular el cheque N° ${ch.numero}? Va a seguir en el listado pero deja de sumar a los totales.`)) return;
      this.cambiarEstado(ch, "anulado", "Cheque anulado: ya no suma a los totales");
    },
    reactivarCheque(ch) {
      // Vuelve a contar en el costo y en lo que se le debe al proveedor.
      if (!confirm(`¿Volver a pendiente el cheque N° ${ch.numero} de $${this.formatMonto(ch.importe)}? Vuelve a contar como pago del gasto.`)) return;
      this.cambiarEstado(ch, "pendiente", "Cheque de vuelta como pendiente");
    },
    deshacerDebito(ch) {
      if (!confirm(`¿Volver a pendiente el cheque N° ${ch.numero} de $${this.formatMonto(ch.importe)}?\n\n` +
        `Se saca el débito del ${this.formatFecha(ch.fecha_pago)}: la plata deja de figurar como salida ese día y sale cuando lo marques debitado.`)) return;
      this.cambiarEstado(ch, "pendiente", "Cheque de vuelta como pendiente");
    },
    async eliminarCheque(id) {
      if (!confirm("¿Eliminar este cheque?")) return;
      try {
        await api.delete(`/cheques/${id}`);
        this.toast.success("Cheque eliminado");
        this.cargarCheques();
        this.cargarChequesSemana();
      } catch (e) { this.toast.error(e.response?.data?.message || "Error al eliminar"); }
    },
    async guardarCheque() {
      this.loading = true;
      try {
        const { destino, ...datos } = this.nuevoCheque;
        if (destino === "sin_gasto") {
          if (!String(datos.beneficiario || "").trim()) { this.toast.warning("Poné a nombre de quién sale el cheque (el proveedor)."); return; }
          await api.post("/cheques", { ...datos, gasto_id: undefined, sin_gasto: true });
        } else {
          await api.post("/cheques", { ...datos, tipo: undefined });
        }
        this.toast.success("Cheque agregado");
        this.cerrarModal();
        this.cargarCheques();
        this.cargarChequesSemana();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al guardar");
      } finally { this.loading = false; }
    },
  },
  mounted() {
    this.cargarCuentas();
    // Desde el flujo de caja ("Cheques sin gasto asignado" → atarlos): los
    // debitados sin gasto de ese mes.
    const q = this.$route.query;
    if (q.sin_gasto) {
      this.filtros = { ...filtrosVacios(), sin_gasto: true, estado: q.estado || "",
        campo_fecha: q.desde || q.hasta ? "pago" : "vencimiento", fecha_desde: q.desde || "", fecha_hasta: q.hasta || "" };
    }
    this.cargarCheques();
    // Desde el panel de inicio se llega con un recuadro elegido (?periodo=):
    // lo abre cargarVencimientos. Sin elegir, se ve esta semana.
    if (!this.$route.query.periodo) this.cargarPanel("esta_semana");
    this.cargarVencimientos();
    this.cargarQuincenas();
    if (this.$route.query.gasto_id) this.modalAgregar = true;
  },
};
</script>

<style scoped>
.filtro-sin-gasto { display: flex; align-items: center; gap: 6px; height: 42px; font-size: 0.88rem; font-weight: 600; white-space: nowrap; cursor: pointer; }
.vinc-box { max-width: 680px; width: 100%; }
.vinc-buscar { display: flex; gap: 8px; margin-bottom: 10px; }
.vinc-buscar input { flex: 1; min-width: 0; }
.vinc-vacio { padding: 12px; border-radius: 8px; background: #fef9c3; color: #713f12; font-size: 0.88rem; }
.vinc-lista { max-height: 340px; overflow-y: auto; border: 1px solid #e2e8f0; border-radius: 10px; }
.vinc-fila { display: flex; gap: 10px; align-items: flex-start; padding: 9px 12px; border-bottom: 1px solid #f1f5f9; cursor: pointer; font-size: 0.88rem; }
.vinc-fila:last-child { border-bottom: none; }
.vinc-fila:hover { background: #f8fafc; }
.vinc-fila.elegido { background: #eef2ff; }
.vinc-fila input { margin-top: 3px; }
.vinc-texto { min-width: 0; }
.vinc-titulo { font-size: 0.8rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: #15803d; margin: 2px 0 6px; }
.vinc-ninguno { padding: 12px; border-radius: 10px; background: #fef9c3; color: #713f12; font-size: 0.86rem; line-height: 1.45; margin-bottom: 8px; }
.vinc-separador { padding: 7px 12px; background: #f1f5f9; color: #64748b; font-size: 0.76rem; font-weight: 700; border-bottom: 1px solid #e2e8f0; }
.vinc-fila.otro { opacity: 0.85; }
.vinc-motivos { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.vinc-motivo { font-size: 0.74rem; font-weight: 700; color: #166534; background: #dcfce7; border-radius: 999px; padding: 2px 8px; }
.vinc-ver-otros { margin-top: 8px; background: none; border: none; padding: 0; color: var(--color-accent, #1e3a5f); font-weight: 700; font-size: 0.84rem; text-decoration: underline; cursor: pointer; }
.vinc-pie { margin: 12px 0 0; font-size: 0.8rem; }
.chequera-form { margin-top: 14px; padding: 12px; border-radius: 10px; background: #f8fafc; border: 1px solid #e2e8f0; }
.cf-titulo { font-weight: 800; color: var(--color-accent, #1e3a5f); margin-bottom: 8px; }
.cf-grilla { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
.cf-grilla .form-group { margin: 0; }
.cf-ancho { grid-column: 1 / -1; }
.destino { margin-bottom: 16px; }
.destino-titulo { font-weight: 700; margin-bottom: 6px; font-size: 0.9rem; color: var(--color-text); }
.opciones-destino { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.opciones-destino label { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; margin: 0;
  border: 1.5px solid var(--color-surface-2, #e2e8f0); border-radius: 10px; background: #fff; cursor: pointer; }
.opciones-destino label.activa { border-color: var(--color-accent, #2a78d6); background: #f0f6ff; }
.opciones-destino input[type="radio"] { width: auto; margin: 3px 0 0; flex-shrink: 0; accent-color: var(--color-accent, #2a78d6); }
.opciones-destino span { display: flex; flex-direction: column; gap: 2px; line-height: 1.25; }
.opciones-destino strong { font-size: 0.9rem; }
.opciones-destino small { font-size: 0.78rem; color: var(--color-text-muted, #64748b); font-weight: 400; }
@media (max-width: 480px) { .opciones-destino { grid-template-columns: 1fr; } }
.chequera { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid #eef2f7; font-size: 0.88rem; }
.chequera.inactiva { opacity: 0.55; }
.chequera.nueva { display: grid; grid-template-columns: 1.4fr 1fr 1fr 1fr 1.4fr auto; gap: 6px; border-bottom: none; padding-top: 14px; }
.chequera.nueva input, .chequera.nueva select { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; min-width: 0; }
.barra-chequera { height: 5px; background: #e2e8f0; border-radius: 3px; margin-top: 4px; max-width: 320px; }
.barra-chequera div { height: 100%; background: var(--color-accent, #2a78d6); border-radius: 3px; }
@media (max-width: 720px) { .chequera.nueva { grid-template-columns: 1fr 1fr; } }
.vencimientos { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-bottom: 14px; }
/* La 1Q y la 2Q del mes elegido, con las flechas para cambiar de mes. */
.quincenas { margin-bottom: 14px; padding: 12px 16px; }
.q-cabeza { display: flex; align-items: center; justify-content: center; gap: 14px; margin-bottom: 10px; }
.q-mes { font-weight: 700; font-size: 0.95rem; text-transform: uppercase; letter-spacing: .03em; color: var(--color-accent, #1e3a5f);
  min-width: 190px; text-align: center; }
.q-flecha { border: 1px solid var(--color-surface-2, #e2e8f0); background: #fff; border-radius: 8px; width: 34px; height: 30px;
  font-size: 1.15rem; line-height: 1; cursor: pointer; color: var(--color-accent, #1e3a5f); }
.q-flecha:hover { background: #f8fafc; }
.q-tarjetas { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.q-total { text-align: right; margin-top: 10px; font-size: 0.92rem; }
.q-total strong { font-size: 1.05rem; }
.venc { display: flex; flex-direction: column; gap: 2px; text-align: left; padding: 10px 12px; border-radius: 10px;
  border: 1px solid var(--color-surface-2, #e2e8f0); background: #fff; cursor: pointer; }
.venc:hover { background: #f8fafc; }
.venc.activo { outline: 2px solid var(--color-accent, #2a78d6); }
.venc strong { font-size: 1.05rem; color: var(--color-accent, #1e3a5f); }
.venc-nombre { font-size: 0.78rem; font-weight: 700; color: var(--color-text-muted, #64748b); text-transform: uppercase; letter-spacing: .02em; }
.venc-pie { font-size: 0.75rem; color: var(--color-text-muted, #64748b); }
.venc.vencidos strong { color: #b91c1c; }
.venc.esta_semana strong { color: #b45309; }
.filtros { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; }
.filtros .form-group { margin: 0; flex: 1; min-width: 140px; }
.filtros-botones { display: flex; gap: 8px; }
.btn-plano { background: rgba(90,96,128,0.12); color: var(--color-text-muted); }
.totales { display: flex; justify-content: flex-end; align-items: baseline; gap: 16px; margin-top: 10px; flex-wrap: wrap; }
.totales strong { font-size: 1.05rem; }
.anulado-nota { color: var(--color-text-muted); font-size: 0.85rem; }
/* Un cheque que paga varias facturas: se dice cuáles y el total. */
.compartido { display: block; margin-top: 3px; font-size: 0.74rem; font-weight: 600; color: #b45309; white-space: normal; max-width: 260px; }
/* Un cheque anulado sigue a la vista, pero se lee como lo que es: no cuenta. */
tr.anulado td { opacity: 0.55; text-decoration: line-through; }
tr.anulado td:last-child { opacity: 1; text-decoration: none; }
.badge-anulado { background: rgba(90,96,128,0.15); color: var(--color-text-muted); }
.btn-sm { padding: 5px 8px; border: none; border-radius: 6px; cursor: pointer; font-size: 0.8rem; margin-left: 4px; }
.btn-ok { background: rgba(21,128,61,0.12); color: #15803d; }
.btn-anular { background: rgba(180,83,9,0.12); color: #b45309; }
.btn-delete { background: rgba(220,38,38,0.12); color: #dc2626; }
.btn-hist { background: var(--color-surface-2); color: var(--color-text-muted); }
.btn-rechazo { background: rgba(220,38,38,0.08); color: #b91c1c; }
.btn-rechazo-grande { background: #b91c1c; }
.badge-tercero { background: rgba(14,116,144,0.12); color: #0e7490; }
.badge-rechazado { background: rgba(220,38,38,0.14); color: #b91c1c; }
.sub { color: var(--color-text-muted); font-size: 0.78rem; }
.bloque { display: block; }
.nota-rechazo { font-size: 0.86rem; background: rgba(220,38,38,0.08); padding: 8px 12px; border-radius: 8px; margin-top: 0; }
.fila2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.check { display: flex; align-items: center; gap: 8px; margin: 12px 0 6px; font-weight: 600; }
.check input { width: auto; }
.cuenta { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--color-surface-2); }
.cuenta input { flex: 1; min-width: 0; padding: 5px 8px; }
.cuenta.inactiva { opacity: 0.55; }
.cuenta.nueva { border-bottom: none; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb),0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 500px; max-height: 80vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb),0.2); }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 18px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
.panel-periodo { margin-bottom: 14px; border-left: 4px solid var(--color-accent, #2a78d6); }
.panel-periodo.esta_semana { border-left-color: #b45309; }
.panel-periodo.vencidos { border-left-color: #b91c1c; }
.panel-cabeza { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
.panel-rango { font-size: 0.82rem; font-weight: 600; color: var(--color-text-muted, #64748b); margin-left: 6px; }
.panel-botones { display: flex; gap: 8px; flex-wrap: wrap; }
.panel-botones .btn-action { padding: 7px 12px; font-size: 0.85rem; }
.panel-total { text-align: right; margin-top: 10px; font-size: 0.92rem; }
.panel-total strong { font-size: 1.05rem; }
.aviso-dato { display: flex; justify-content: space-between; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--color-surface-2, #e2e8f0); font-size: 0.9rem; }
.aviso-dato span { color: var(--color-text-muted, #64748b); }
.aviso-falta { color: #b91c1c; }
.orden-cheques { display: flex; align-items: center; gap: 6px; font-size: 0.85rem; color: var(--color-text-muted); }
.orden-cheques select { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; }
/* Todos los cheques, en menos ancho: celdas más justas y lo largo (el concepto) en
   varias líneas en vez de estirar la tabla. */
.tabla-cheques th, .tabla-cheques td { padding: 8px 8px; }
.tabla-cheques td { font-size: 0.86rem; vertical-align: top; }
.tabla-cheques .que-paga { min-width: 180px; max-width: 300px; }
.tabla-cheques .fecha, .tabla-cheques .importe { white-space: nowrap; }
.tabla-cheques .importe { text-align: right; }
/* Los botones quedan siempre a la vista, fijos a la derecha, aunque la tabla
   no entre en la pantalla. Llevan fondo para no dejar ver lo que pasa por debajo. */
.tabla-cheques .acciones { position: sticky; right: 0; white-space: nowrap; background: var(--color-surface);
  box-shadow: -8px 0 8px -8px rgba(15, 23, 42, 0.25); }
.tabla-cheques thead th.acciones { z-index: 3; background: var(--color-surface-2); }
.tabla-cheques tbody tr:hover td.acciones { background: var(--color-surface-2); }
.tabla-cheques .btn-sm { margin-left: 2px; }
</style>
