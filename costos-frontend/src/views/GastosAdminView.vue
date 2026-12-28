<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div class="card-title" style="margin:0;">🏢 Gastos de casa central <small style="font-weight:400; color:var(--color-text-muted);">(se prorratean entre obras)</small></div>
        <button v-if="authStore.canModify" @click="modalAgregar = true" class="btn-action btn-admin">
          <i class="fas fa-plus"></i> Nuevo Gasto Admin
        </button>
      </div>
    </div>

    <!-- Filtros -->
    <div class="card" style="margin-bottom:14px;">
      <div style="display:flex; gap:12px; flex-wrap:wrap; align-items:flex-end;">
        <div class="form-group" style="margin:0; flex:1; min-width:110px;">
          <label>N° de gasto</label>
          <input type="text" v-model="filtroNumero" placeholder="513" title="Busca ese gasto sin mirar los demás filtros" @keyup.enter="cargarGastos" />
        </div>
        <div class="form-group" style="margin:0; flex:1; min-width:130px;">
          <label>Desde</label>
          <input type="date" v-model="filtroDesde" />
        </div>
        <div class="form-group" style="margin:0; flex:1; min-width:130px;">
          <label>Hasta</label>
          <input type="date" v-model="filtroHasta" />
        </div>
        <div class="form-group" style="margin:0; flex:1; min-width:150px;">
          <label>Período (AAAA-MM)</label>
          <input type="month" v-model="filtroPeriodo" />
        </div>
        <div class="form-group" style="margin:0; flex:1; min-width:150px;">
          <label>{{ columnaProveedor }}</label>
          <input type="text" v-model="filtroProveedor" placeholder="EDESE, Telecom..." @keyup.enter="cargarGastos" />
        </div>
        <div class="form-group" style="margin:0; flex:1; min-width:150px;">
          <label>N° de comprobante</label>
          <input type="text" v-model="filtroComprobante" placeholder="0001-00001234" @keyup.enter="cargarGastos" />
        </div>
        <div class="form-group" style="margin:0; flex:1; min-width:150px;">
          <label>Categoría</label>
          <select v-model="filtroCategoria">
            <option value="">Todas</option>
            <option value="sueldo">Sueldos administrativos</option>
            <option value="servicios">Servicios</option>
            <option value="alquiler">Alquiler oficina</option>
            <option value="vehiculos">Mantenimiento vehículos</option>
            <option value="impuestos">Impuestos</option>
            <option value="otro">Otro</option>
          </select>
        </div>
        <div class="form-group" style="margin:0; flex:1; min-width:180px;">
          <label>Rubro</label>
          <select v-model="filtroRubro">
            <option value="">Todos</option>
            <option v-for="r in catalogo.filter((x) => x.destino === 'gasto' && categoriasCatalogo.includes(x.categoria))" :key="r.id" :value="r.id">{{ r.nombre }}</option>
          </select>
        </div>
        <button @click="cargarGastos" class="btn-action btn-info" style="height:42px;">
          <i class="fas fa-search"></i> Filtrar
        </button>
        <button @click="limpiar" class="btn-action" style="height:42px; background:#6b7280;">
          <i class="fas fa-times"></i> Limpiar
        </button>
      </div>
    </div>

    <!-- Listado -->
    <div class="card">
      <div v-if="gastos.length === 0" style="color:var(--color-text-muted); font-size:0.9rem;">
        Sin gastos administrativos registrados.
      </div>
      <div v-else>
        <div class="table-wrapper">
          <table>
            <thead>
              <tr><th>N° gasto</th><th>Fecha</th><th>Descripción</th><th>{{ columnaProveedor }}</th><th>N° Comprobante</th><th>Rubro / concepto</th><th>Período</th><th>Forma pago</th><th>Monto</th><th>Pago</th><th>Acciones</th></tr>
            </thead>
            <tbody>
              <tr v-for="g in gastos" :key="g.id">
                <td class="num-gasto">{{ numeroGasto('admin', g.id) }}</td>
                <td>{{ formatFecha(g.fecha) }}</td>
                <td>{{ g.descripcion }}</td>
                <td>{{ g.proveedor || '—' }}<span v-if="g.categoria === 'sueldo' && g.cuit" class="sub" style="display:block;">CUIT {{ g.cuit }}</span></td>
                <td>{{ g.nro_comprobante || '—' }}</td>
                <td>
                  <span class="badge badge-categoria">{{ g.rubroFlujo?.nombre || labelCategoria(g.categoria) }}</span>
                  <small v-if="g.concepto" style="display:block; color:var(--color-text-muted);">{{ g.concepto.nombre }}</small>
                </td>
                <td>{{ g.periodo || '—' }}</td>
                <td><span :class="['badge', `badge-${g.forma_pago}`]">{{ labelPago(g.forma_pago) }}</span></td>
                <td><strong>${{ formatMonto(valorEnListado(g)) }}</strong><span v-if="Number(g.saldo_a_favor) > 0" class="a-favor">Queda ${{ formatMonto(g.saldo_a_favor) }} a favor con el proveedor</span><span v-if="composicionDe(g.facturas).hayNotas" class="composicion">Factura ${{ formatMonto(composicionDe(g.facturas).facturas) }}<template v-if="composicionDe(g.facturas).notas_debito"> + ND ${{ formatMonto(composicionDe(g.facturas).notas_debito) }}</template><template v-if="composicionDe(g.facturas).notas_credito"> − NC ${{ formatMonto(composicionDe(g.facturas).notas_credito) }}</template></span><span v-if="g.moneda === 'USD'" style="display:block; font-size:0.74rem; color:#1e3a5f;">US$ {{ formatMonto(g.monto_moneda) }} a ${{ formatMonto(g.tipo_cambio) }}</span></td>
                <td>
                  <!-- El saldo lo calcula el backend con los pagos imputados. -->
                  <span v-if="!g.pago" class="sub">—</span>
                  <span v-else-if="g.pago.esta_pagado" class="badge badge-pagado">
                    <i class="fas fa-check"></i> Pagado
                  </span>
                  <span v-else-if="chequesAPagar(g) > 0" class="badge badge-parcial">
                    Cheques a pagar ${{ formatMonto(chequesAPagar(g)) }}
                  </span>
                  <span v-else-if="g.pago.cubierto > 0" class="badge badge-parcial">
                    Debe ${{ formatMonto(g.pago.saldo) }}
                  </span>
                  <span v-else class="badge badge-impago">Impago</span>
                </td>
                <td>
                  <a v-for="c in g.comprobantes || []" :key="c.id" :href="comprobanteHref(c.url)" target="_blank" rel="noopener"
                    class="btn-sm btn-comprobante" :title="`${labelTipo(c.tipo)}: ${c.nombre}`">
                    <i :class="iconoComprobante(c.nombre)"></i>
                  </a>
                  <button v-if="(g.comprobantes || []).some((c) => c.tipo === 'factura')" @click="detalleFactura = g"
                          class="btn-sm btn-comprobante" title="Ver detalle de factura">🧾</button>
                  <!-- También con el gasto pagado: ahí se ven y se borran los pagos. -->
                  <button v-if="authStore.canModify && g.pago"
                          @click="pagando = g" class="btn-sm btn-pagar" :class="{ 'btn-pagado-ver': g.pago.esta_pagado }"
                          :title="g.pago.esta_pagado ? 'Ver o corregir los pagos' : 'Registrar un pago'">
                    <i class="fas fa-hand-holding-dollar"></i>
                  </button>
                  <button v-if="authStore.canModify" @click="editarGasto(g)" class="btn-sm btn-edit"><i class="fas fa-edit"></i></button>
                  <button v-if="authStore.isAdmin" @click="eliminarGasto(g.id)" class="btn-sm btn-delete"><i class="fas fa-trash"></i></button>
                  <a :href="historialHref('gastos_administrativos', g.id)" target="_blank" rel="noopener" class="btn-sm btn-hist" title="Historial: quién lo cargó, lo corrigió o lo borró"><i class="fas fa-clock-rotate-left"></i></a>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div style="text-align:right; font-weight:800; color:var(--color-accent); margin-top:12px; font-size:1.1rem;">
          Total: ${{ formatMonto(totalGastos) }}
        </div>
      </div>
    </div>

    <!-- Modal agregar/editar -->
    <div v-if="modalAgregar" class="modal-overlay" @click.self="cerrarModal">
      <div class="modal-box">
        <div class="modal-header">
          <h3 v-if="form.caucion && !editando">Lote de facturas de pólizas de caución</h3>
          <h3 v-else>{{ editando ? 'Editar' : (form.reparto_pendiente ? 'Pago de seguro' : 'Nuevo') }} {{ form.reparto_pendiente && !editando ? '' : 'gasto de casa central' }}<template v-if="editando"> · {{ numeroGasto('admin', form._id) }}</template></h3>
          <button @click="cerrarModal" class="modal-close">✕</button>
        </div>
        <div style="padding:20px; display:flex; flex-direction:column; gap:14px;">
          <!-- Desde Gastos → Seguros: se paga todo junto y se reparte después. -->
          <p v-if="form.reparto_pendiente && !editando" class="aviso-seguro">
            Cargá el pago completo, tal como salió del banco. Después, en <b>Seguros</b>, lo repartís entre las obras;
            mientras tanto cuenta como gasto de oficina.
          </p>
          <!-- Desde Seguros y pólizas → Pólizas de caución (03/12/2026). -->
          <p v-if="esCaucion" class="aviso-seguro">
            Cargá <b>cada factura del lote</b> con su póliza. <b>Cada una elige su obra y su tipo de póliza</b>: en un mismo
            lote puede haber de varias obras y de los cuatro tipos. Al escribir una póliza que ya se facturó, se completa sola con lo de la vez anterior. El gasto vale
            la suma de las facturas; el pago se carga abajo, como siempre.
          </p>
          <!-- Rubro y concepto (la lista la editan las contadoras) -->
          <div class="form-group" style="margin:0;">
            <label>Rubro *</label>
            <select v-model="form.rubro_flujo_id" @change="form.concepto_id = ''">
              <option value="">Seleccioná el rubro</option>
              <optgroup v-for="g in rubrosAgrupados" :key="g.nombre" :label="g.nombre">
                <option v-for="r in g.rubros" :key="r.id" :value="r.id">{{ r.nombre }}</option>
              </optgroup>
            </select>
            <small v-if="editando && !form.rubro_flujo_id && form.categoria">Cargado antes del catálogo: {{ labelCategoria(form.categoria) }}.</small>
          </div>
          <div class="form-group" style="margin:0;" v-if="rubroElegido?.conceptos?.length">
            <label>Concepto *</label>
            <select v-model="form.concepto_id">
              <option value="">Seleccioná el concepto</option>
              <option v-for="c in rubroElegido.conceptos" :key="c.id" :value="c.id">{{ c.nombre }}</option>
            </select>
          </div>

          <div v-if="conceptoElegido?.a_cuenta_impuesto || rubroElegido?.a_cuenta_impuesto" class="aviso-destino">
            <strong>Pago a cuenta de impuestos:</strong> no suma al costo ni se reparte entre obras.
            Queda como saldo a favor contra el impuesto.
          </div>

          <!-- Deudas y préstamos con otras empresas: tienen su pantalla. -->
          <div v-if="rubroElegido?.destino === 'otras_empresas'" class="aviso-destino">
            <strong>{{ rubroElegido.nombre }}</strong> no es un gasto: se registra en
            <strong>Dinero → Deudas y créditos con otras empresas</strong>, donde se carga la deuda
            (o el crédito, si la plata la pusimos nosotros) y después su devolución o su cobro.
            <button type="button" class="btn-action btn-info" style="margin-top:8px;" @click="$router.push({ name: 'CuentasRelacionadas' })">
              Ir a Deudas y créditos con otras empresas
            </button>
          </div>

          <!-- Retiros, aportes y reintegros: van a la cuenta del socio. -->
          <template v-if="esSocio">
            <div class="aviso-destino">
              <strong>{{ textoSocio }}</strong>: no es un gasto ni se prorratea. Queda en la cuenta del socio (Dinero → Socios).
            </div>
            <div class="form-group" style="margin:0;">
              <label>Socio *</label>
              <select v-model="form.socio_id">
                <option value="">Seleccioná el socio</option>
                <option v-for="s in socios" :key="s.id" :value="s.id">{{ s.nombre }}</option>
              </select>
              <small v-if="!socios.length">No hay socios cargados: se agregan en Dinero → Socios.</small>
            </div>
            <!-- Un retiro también puede salir de la plata que tiene un socio en su caja. -->
            <div v-if="retiroConCaja" class="form-group" style="margin:0;">
              <label>¿De dónde salió la plata?</label>
              <select v-model="form.socio_caja_id">
                <option value="">Del banco o de la empresa</option>
                <option v-for="c in cajasParaElegir" :key="c.id" :value="c.id">👛 {{ textoCaja(c) }}</option>
              </select>
              <small v-if="form.socio_caja_id">La caja baja y queda en la cuenta del socio. Se corrige o se borra desde Dinero → Cajas de socios.</small>
            </div>
          </template>

          <!-- Fecha (hacia atrás libre; hacia adelante no: evita el dedazo 2062) -->
          <div class="form-group" style="margin:0;">
            <label>Fecha *</label>
            <input type="date" v-model="form.fecha" :max="hoyMax" required />
          </div>
          <!-- La moneda de la factura (utils/moneda.js en el servidor). -->
          <div v-if="!esSocio" class="form-group" style="margin:0;">
            <label>Moneda</label>
            <MonedaSelector v-model:moneda="form.moneda" v-model:tipo-cambio="form.tipo_cambio" :fecha="form.fecha" :total="enDolares ? montoFinal : 0" />
          </div>
          <div class="form-group" style="margin:0;">
            <label>Descripción {{ esSocio ? '' : '*' }}</label>
            <textarea v-model="form.descripcion" rows="2" placeholder="Detalle del gasto..."></textarea>
          </div>
          <div class="form-group" style="margin:0;" v-if="pide.bien && !esSocio">
            <label>Vehículo / máquina</label>
            <select v-model="form.bien_uso_id">
              <option value="">Sin especificar</option>
              <option v-for="b in bienes" :key="b.id" :value="b.id">{{ b.descripcion }}{{ b.identificacion ? ` (${b.identificacion})` : '' }}</option>
            </select>
          </div>
          <template v-if="!esSocio">
          <!-- Las contadoras necesitan saber de quién es el gasto y con qué
               comprobante se respalda, no solo cuánto salió. -->
          <!-- Sueldos y jornales: contratista o empleado y su CUIT. -->
          <template v-if="esPersonal">
            <EmpleadoSueldo v-model="form" />
          </template>
          <template v-else>
            <!-- El listado de proveedores es el mismo en MDF y Falube. -->
            <div class="form-group" style="margin:0;">
              <label>Proveedor</label>
              <input type="text" v-model="form.proveedor" list="lista-proveedores-oficina"
                     @change="completarDesdeNombre" placeholder="Ej: EDESE, Telecom, Municipalidad..." />
              <datalist id="lista-proveedores-oficina">
                <option v-for="p in proveedores" :key="p.id" :value="p.nombre">{{ formatoCuit(p.cuit) }}</option>
              </datalist>
            </div>
            <div class="form-group" style="margin:0;">
              <label>CUIT del proveedor</label>
              <input type="text" v-model="form.cuit" @change="completarDesdeCuit" placeholder="20-12345678-9 (opcional)" />
              <small v-if="proveedorNuevo" style="color: var(--color-text-muted);">
                No está en el listado: al guardar el gasto se suma solo.
              </small>
            </div>
            <div class="form-group" style="margin:0;" v-if="!form.facturas.length">
              <label>N° de comprobante</label>
              <input type="text" v-model="form.nro_comprobante" placeholder="0001-00001234" />
            </div>
          </template>
          <!-- IVA: el alquiler o el service con factura A también dan crédito.
               Con facturas cargadas, el tipo y la alícuota son los de cada una. -->
          <div class="form-group" style="margin:0;" v-if="!form.facturas.length">
            <label>Tipo de comprobante</label>
            <select v-model="form.tipo_comprobante">
              <option value="">Sin especificar</option>
              <option v-for="t in TIPOS_COMPROBANTE" :key="t.valor" :value="t.valor">{{ t.texto }}</option>
            </select>
          </div>
          <div class="form-group" style="margin:0;" v-if="!form.facturas.length && discriminaIva(form.tipo_comprobante)">
            <label>Alícuota de IVA</label>
            <select v-model.number="form.alicuota_iva">
              <option v-for="a in ALICUOTAS" :key="a" :value="a">{{ alicuotaTexto(a) }}%</option>
            </select>
          </div>
          <!-- Lo que la factura suma SIN IVA. Sin esto el sistema dividía el
               total entero por la alícuota y el crédito fiscal salía inflado. -->
          <div class="form-group" style="margin:0;" v-if="!form.facturas.length && discriminaIva(form.tipo_comprobante)">
            <label>Conceptos no gravados</label>
            <input type="number" step="0.01" min="0" v-model.number="form.no_gravado" placeholder="0,00" />
            <small>
              Lo que la factura suma <strong>sin IVA</strong>: impuestos al combustible (ICL e IDC),
              sellados, tasas, percepciones. Dejalo vacío si no hay.
            </small>
          </div>
          <small v-if="rubroElegido?.categoria === 'inversiones'">
            Bien de uso de la oficina: queda registrado, pero no se reparte entre las obras.
          </small>
          <div class="form-group" style="margin:0;" v-if="esPersonal">
            <label>Período de la liquidación</label>
            <PeriodoSueldo v-model="form" />
          </div>
          <div class="form-group" style="margin:0;" v-else>
            <label>Período{{ pide.periodo ? ' *' : ' (opcional)' }} — mes al que corresponde</label>
            <input type="month" v-model="form.periodo" />
          </div>

          <!-- Las facturas del gasto, igual que en la obra: el proveedor puede
               haberlo facturado en más de un comprobante, y la nota de crédito
               resta. Si hay facturas, el gasto vale lo que suman. -->
          <div v-if="!esPersonal" class="form-group" style="margin:0;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
              <label style="margin:0;">Facturas del gasto</label>
              <button type="button" @click="agregarFactura" class="btn-action btn-admin" style="padding:6px 12px; font-size:0.82rem;">
                <i class="fas fa-plus"></i> Agregar factura
              </button>
            </div>
            <!-- Una parte a obras: lo asignado va directo a cada obra y lo que
                 queda es gasto de estructura, que se prorratea como siempre
                 (utils/repartoGasto.js en el servidor). -->
            <!-- En caución cada factura va a la obra de su póliza: el reparto por factura va siempre. -->
            <label v-if="!esCaucion" class="tilde-reparto">
              <input type="checkbox" v-model="form.reparto_multiple" @change="alCambiarReparto" />
              <span>Las facturas van a distintos lugares (algunas a obras, otras a la oficina o a un socio)</span>
            </label>
            <small v-if="form.reparto_multiple && !esCaucion" style="color: var(--color-text-muted); display:block; margin-bottom:6px;">
              Cada factura dice si queda en casa central (se prorratea entre las obras activas), va a una obra,
              o es 👤 material que se llevó un socio (un retiro suyo, no costo de la empresa).
              Si una factura se parte, se escribe cuánto va a cada lado.
            </small>
            <small v-if="esCaucion" style="color: var(--color-text-muted);">
              Una factura por póliza. El total va con el IVA incluido; en "Impuestos, tasas y sellado" va lo que la factura
              suma sin IVA. Una póliza anulada o reducida se carga como nota de crédito.
            </small>
            <small v-else style="color: var(--color-text-muted);">
              Opcional. Si el gasto vino en más de una factura, cargalas todas: vale la suma.
              Las notas de débito suman y las de crédito restan. El importe va con el IVA incluido.
            </small>

            <div v-for="(f, i) in form.facturas" :key="i"
                 :class="['factura-row', { 'nota-credito': f.clase === 'nota_credito', 'nota-debito': f.clase === 'nota_debito' }]">
              <!-- En un lote de caución cada factura es de su obra y de su tipo: va
                   adelante y numerada, para que no parezca una sola obra por lote. -->
              <div v-if="esCaucion" class="lote-cab">
                <b>Factura {{ i + 1 }} de {{ form.facturas.length }}</b>
                <div class="form-group" style="margin:0; flex:1 0 220px;" v-if="!f.repartida">
                  <label>Obra de esta factura *</label>
                  <select v-model="f.destino" :class="{ 'falta-elegir': !f.destino }">
                    <option value="">Elegí la obra</option>
                    <option v-for="o in obrasParaPoliza" :key="o.id" :value="o.id">🧱 {{ o.nombre }}{{ o.activa === false ? ' (terminada)' : '' }}</option>
                    <option value="oficina">🏢 Oficina (oferta de una licitación sin obra cargada)</option>
                  </select>
                </div>
                <div class="form-group" style="margin:0; flex:1 0 210px;">
                  <label>Tipo de póliza *</label>
                  <select v-model="f.poliza_tipo" :class="{ 'falta-elegir': !f.poliza_tipo }">
                    <option value="">Elegí el tipo</option>
                    <option v-for="t in TIPOS_POLIZA" :key="t.valor" :value="t.valor">{{ t.texto }}</option>
                  </select>
                </div>
              </div>
              <div class="form-group" style="margin:0; flex:1 0 140px;">
                <label>Comprobante</label>
                <select v-model="f.clase">
                  <option value="factura">Factura</option>
                  <option value="nota_debito">Nota de débito (suma)</option>
                  <option value="nota_credito">Nota de crédito (resta)</option>
                </select>
              </div>
              <div class="form-group" style="margin:0; flex:1 0 140px;">
                <label>N° de {{ f.clase === 'nota_credito' ? 'nota de crédito' : f.clase === 'nota_debito' ? 'nota de débito' : 'factura' }}</label>
                <input type="text" v-model="f.nro_comprobante" placeholder="0001-00001234" />
              </div>
              <div class="form-group" style="margin:0; flex:1 0 130px;">
                <label>Fecha</label>
                <input type="date" v-model="f.fecha" :max="hoyMax" />
              </div>
              <div class="form-group" style="margin:0; flex:1 0 130px;">
                <label>Tipo</label>
                <select v-model="f.tipo_comprobante">
                  <option value="">Sin especificar</option>
                  <option v-for="t in TIPOS_COMPROBANTE" :key="t.valor" :value="t.valor">{{ t.texto }}</option>
                </select>
              </div>
              <div class="form-group" style="margin:0; flex:0 0 100px;" v-if="discriminaIva(f.tipo_comprobante)">
                <label>Alícuota</label>
                <select v-model.number="f.alicuota_iva">
                  <option v-for="a in ALICUOTAS" :key="a" :value="a">{{ alicuotaTexto(a) }}%</option>
                </select>
              </div>
              <div class="form-group" style="margin:0; flex:1 0 120px;">
                <label>{{ esCaucion ? 'Total de la factura *' : 'Importe *' }}</label>
                <input type="number" v-model="f.monto_total" step="0.01" min="0" placeholder="0.00" />
              </div>
              <!-- Lo que la factura suma SIN IVA: impuestos al combustible,
                   sellados, tasas. Ver utils/iva.js. -->
              <div class="form-group" style="margin:0; flex:1 0 120px;" v-if="discriminaIva(f.tipo_comprobante)">
                <label>{{ esCaucion ? 'Impuestos, tasas y sellado' : 'No gravado' }}</label>
                <input type="number" v-model="f.no_gravado" step="0.01" min="0" placeholder="0.00"
                       :title="esCaucion ? 'Lo que la factura suma sin IVA: impuestos y tasas, y el sellado de la provincia.' : 'Lo que la factura suma sin IVA: impuestos al combustible, sellados, tasas, percepciones.'" />
              </div>
              <button type="button" @click="quitarFactura(i)" class="btn-sm-delete" title="Quitar">✕</button>
              <!-- La póliza de caución que factura (03/12/2026): tipo, número,
                   endoso, vigencia y suma asegurada. Una póliza conocida se completa sola. -->
              <div v-if="esCaucion" class="poliza-box">
                <div class="form-group" style="margin:0; flex:1 0 140px;">
                  <label>Póliza N° *</label>
                  <input type="text" v-model="f.poliza_numero" list="polizas-conocidas" placeholder="971060" @change="completarPoliza(f)" />
                </div>
                <div class="form-group" style="margin:0; flex:0 0 90px;">
                  <label>Endoso</label>
                  <input type="text" v-model="f.poliza_endoso" placeholder="17" />
                </div>
                <div class="form-group" style="margin:0; flex:1 0 130px;">
                  <label>Vigencia desde</label>
                  <input type="date" v-model="f.poliza_desde" />
                </div>
                <div class="form-group" style="margin:0; flex:1 0 130px;">
                  <label>Vigencia hasta</label>
                  <input type="date" v-model="f.poliza_hasta" :min="f.poliza_desde || null" />
                </div>
                <div class="form-group" style="margin:0; flex:1 0 140px;">
                  <label>Suma asegurada</label>
                  <input type="number" v-model="f.poliza_suma_asegurada" step="0.01" min="0" placeholder="0.00" />
                </div>
                <small v-if="polizaConocida(f)" class="poliza-conocida">
                  Póliza conocida: {{ polizaConocida(f).tipo_nombre }} · {{ polizaConocida(f).obra || 'oficina' }} · último endoso
                  {{ polizaConocida(f).ultimo_endoso || '—' }}<template v-if="polizaConocida(f).hasta">, cubierta hasta {{ formatFecha(polizaConocida(f).hasta) }}</template>.
                </small>
              </div>
              <template v-if="form.reparto_multiple">
                <div class="form-group" style="margin:0; flex:1 0 220px;" v-if="!f.repartida && !esCaucion">
                  <label>¿A dónde va?</label>
                  <select v-model="f.destino">
                    <option value="">🏢 Casa central / oficina (se prorratea)</option>
                    <option v-for="o in obrasActivas" :key="o.id" :value="o.id">🧱 {{ o.nombre }}</option>
                    <optgroup v-if="socios.length" label="Retiro de un socio: se llevó el material (no es costo nuestro)">
                      <option v-for="s in socios" :key="`s${s.id}`" :value="`socio:${s.id}`">👤 Retiro de {{ s.nombre }}</option>
                    </optgroup>
                  </select>
                </div>
                <!-- Una póliza es de una obra: en caución no se parte (salvo una que ya venía partida). -->
                <label v-if="!esCaucion || f.repartida" class="tilde-parte" style="flex:1 0 100%;">
                  <input type="checkbox" v-model="f.repartida" @change="alRepartirFactura(f)" />
                  Esta factura se parte: una parte en casa central y el resto a obras
                </label>
                <div v-if="f.repartida" class="partes-box" style="flex:1 0 100%;">
                  <div v-for="(pt, j) in f.partes" :key="j" class="parte-fila">
                    <select v-model="pt.destino">
                      <option value="">🏢 Casa central (se prorratea)</option>
                      <option v-for="o in obrasActivas" :key="o.id" :value="o.id">🧱 {{ o.nombre }}</option>
                      <optgroup v-if="socios.length" label="Retiro de un socio (no es costo nuestro)">
                        <option v-for="s in socios" :key="`ps${s.id}`" :value="`socio:${s.id}`">👤 Retiro de {{ s.nombre }}</option>
                      </optgroup>
                    </select>
                    <input type="number" v-model="pt.importe" step="0.01" min="0" placeholder="Importe" />
                    <button type="button" @click="f.partes.splice(j, 1)" class="btn-sm-delete" title="Quitar">✕</button>
                  </div>
                  <button type="button" class="link-parte" @click="f.partes.push({ destino: '', importe: faltaEnFactura(f) || '' })">+ Agregar otra parte</button>
                  <small :style="{ color: Math.abs(faltaEnFactura(f)) > 0.009 ? '#b91c1c' : 'var(--color-text-muted)' }">
                    Las partes suman $ {{ fmtIva(sumaPartes(f)) }} de $ {{ fmtIva(f.monto_total) }}<template v-if="Math.abs(faltaEnFactura(f)) > 0.009">: {{ faltaEnFactura(f) > 0 ? 'faltan' : 'sobran' }} $ {{ fmtIva(Math.abs(faltaEnFactura(f))) }}</template>.
                  </small>
                </div>
              </template>
              <!-- Lo que esta factura deja en la oficina puede ir a otro rubro que el
                   del gasto: la del corralón para la oficina, a Gastos de oficina →
                   Mantenimiento y reparaciones, y no a los materiales de obra. -->
              <div v-if="facturaALaOficina(f)" class="rubro-factura">
                <div class="form-group" style="margin:0; flex:1 0 220px;">
                  <label>🏢 Rubro de lo que va a la oficina</label>
                  <select v-model="f.rubro_flujo_id" @change="f.concepto_id = ''">
                    <option value="">El del gasto{{ rubroElegido ? ` (${rubroElegido.nombre})` : '' }}</option>
                    <optgroup v-for="g in rubrosParaOficina" :key="g.nombre" :label="g.nombre">
                      <option v-for="r in g.rubros" :key="r.id" :value="r.id">{{ r.nombre }}</option>
                    </optgroup>
                  </select>
                </div>
                <div class="form-group" style="margin:0; flex:1 0 200px;" v-if="rubroDeFactura(f)?.conceptos?.length">
                  <label>Concepto</label>
                  <select v-model="f.concepto_id">
                    <option value="">Seleccioná el concepto</option>
                    <option v-for="c in rubroDeFactura(f).conceptos" :key="c.id" :value="c.id">{{ c.nombre }}</option>
                  </select>
                </div>
              </div>
              <div style="flex:1 0 100%; font-size:0.78rem; color:var(--color-text-muted);">
                <strong v-if="f.clase === 'nota_credito'" style="color:#b91c1c;">Resta $ {{ fmtIva(f.monto_total) }} al gasto · </strong>
                <strong v-else-if="f.clase === 'nota_debito'" style="color:#b45309;">Suma $ {{ fmtIva(f.monto_total) }} al gasto · </strong>
                <template v-if="discriminaIva(f.tipo_comprobante)">
                  Neto $ {{ fmtIva(desgloseDe(f).neto_gravado) }} · IVA {{ f.clase === 'nota_credito' ? 'que se descuenta del crédito' : 'crédito' }} $ {{ fmtIva(desgloseDe(f).iva) }}
                </template>
                <template v-else-if="f.tipo_comprobante">Sin crédito fiscal: el IVA es parte del costo.</template>
                <template v-else><strong style="color: var(--color-yellow);">Sin tipo de comprobante:</strong> su IVA no se cuenta en el IVA del mes.</template>
              </div>
            </div>

            <datalist id="polizas-conocidas">
              <option v-for="p in (esCaucion ? polizasConocidas || [] : [])" :key="p.numero" :value="p.numero">
                {{ p.tipo_nombre }} · {{ p.obra || 'oficina' }}
              </option>
            </datalist>
            <button v-if="esCaucion && form.facturas.length" type="button" @click="agregarFactura" class="btn-action btn-admin" style="padding:6px 12px; font-size:0.82rem; align-self:flex-start; margin-top:6px;">
              <i class="fas fa-plus"></i> Agregar otra factura del lote
            </button>
            <div v-if="esCaucion && form.facturas.length > 1" class="poliza-resumen">
              <b>Este lote:</b> {{ form.facturas.length }} facturas.
              <span v-for="r in resumenLote" :key="r.nombre" class="lote-obra">{{ r.nombre }} <b>${{ fmtIva(r.importe) }}</b> <small>{{ r.tipos.join(', ') }}</small></span>
            </div>
            <div v-if="form.facturas.length" style="text-align:right; font-weight:800; color:var(--color-accent); margin-top:8px;">
              <template v-if="composicion.hayNotas">
                Facturas ${{ fmtIva(composicion.facturas) }}
                <template v-if="composicion.notas_debito"> + notas de débito ${{ fmtIva(composicion.notas_debito) }}</template>
                <template v-if="composicion.notas_credito"> − notas de crédito ${{ fmtIva(composicion.notas_credito) }}</template>
                = <span style="font-size:1.05em;">Neto ${{ fmtIva(totalFacturas) }}</span> · IVA crédito ${{ fmtIva(ivaFacturas) }}
              </template>
              <template v-else>Total facturas: ${{ fmtIva(totalFacturas) }} · IVA crédito ${{ fmtIva(ivaFacturas) }}</template>
            </div>
            <!-- Una póliza anulada: la nota de crédito cubre toda la factura. -->
            <div v-if="form.facturas.length && totalFacturas <= 0.009"
                 style="margin-top:8px; padding:8px 12px; border-radius:8px; background:rgba(59,130,246,0.1); color:#1e40af; font-size:0.85rem;">
              <!-- Una nota de crédito sola (la factura está en otro gasto, o no se cargó):
                   no es un gasto. Antes la pantalla decía "lo pagado pasa el
                   comprobante" sin que se hubiera pagado nada, y no se cargaba. -->
              <template v-if="soloNotasCredito">
                Es una <strong>nota de crédito sola</strong> (por ejemplo, una póliza anulada o reducida): no es un gasto.
                El proveedor le queda debiendo <strong>${{ fmtIva(-totalFacturas) }}</strong> a la empresa: queda a favor con
                {{ form.proveedor || 'el proveedor' }} y se usa para pagar otra factura suya desde Registrar pago, o se
                registra cuando lo devuelva (Dinero → Saldos a favor). El IVA de la nota se descuenta del crédito fiscal.
              </template>
              <template v-else>
                Las notas de crédito cubren toda la factura<template v-if="totalFacturas < -0.009"> y la pasan por ${{ fmtIva(-totalFacturas) }}</template>:
                el gasto no suma costo. Si ya se había pagado, o si la nota pasa la factura, esa diferencia queda
                a favor de la empresa con el proveedor.
              </template>
            </div>
            <div v-else-if="saldoPendiente"
                 style="margin-top:8px; padding:8px 12px; border-radius:8px; background:rgba(245,158,11,0.12); color:#92400e; font-size:0.85rem;">
              Los cheques{{ contadoNum > 0 ? ' más lo pagado en el momento' : '' }} cubren
              ${{ fmtIva(totalChequesNum + contadoNum) }} de ${{ fmtIva(montoFinal) }}:
              quedan <strong>${{ fmtIva(saldoPendiente) }}</strong> a pagar al proveedor.
              Se guarda igual y esa diferencia queda como saldo del gasto, para pagarla después desde Registrar pago.
            </div>
          </div>
          </template>
          <div v-if="!(retiroConCaja && form.socio_caja_id)" class="form-group" style="margin:0;">
            <label>Forma de pago *</label>
            <select v-model="form.forma_pago">
              <option value="">Seleccioná forma de pago</option>
              <option value="efectivo">💵 Efectivo</option>
              <option value="transferencia">🏦 Transferencia</option>
              <option value="debito_automatico">🔁 Débito automático</option>
              <option value="echeq">📄 Echeq</option>
              <option value="cheque">🧾 Cheque (físico)</option>
            </select>
          </div>
          <div class="form-group" style="margin:0;">
            <label>{{ esSocio ? 'Importe' : 'Monto' }} *</label>
            <input v-if="!form.facturas.length" type="number" v-model="form.monto" step="0.01" min="0" placeholder="0.00" />
            <template v-else>
              <input type="number" :value="totalFacturas.toFixed(2)" disabled />
              <small style="color: var(--color-text-muted);">Lo dicen las facturas cargadas.</small>
            </template>
          </div>
          <div class="form-group" style="margin:0;" v-if="!esSocio">
            <label>¿Quién lo pagó?</label>
            <!-- También otra empresa (Falube, una UTE): queda pagado y le debemos. -->
            <select v-model="quienPago" :disabled="pagaConCheques(form.forma_pago) || socioTrabado">
              <option value="">La empresa</option>
              <optgroup v-if="socios.length" label="Un socio, de su bolsillo">
                <option v-for="s in socios" :key="s.id" :value="'s' + s.id">Un socio: {{ s.nombre }}</option>
              </optgroup>
              <!-- Con la plata de la empresa que tiene un socio en su caja (Dinero → Cajas de socios). -->
              <optgroup v-if="cajasParaElegir.length" label="La caja de un socio (plata de la empresa)">
                <option v-for="c in cajasParaElegir" :key="c.id" :value="'k' + c.id">Desde la {{ c.nombre }} (tiene ${{ Number(c.saldo).toLocaleString('es-AR', { minimumFractionDigits: 2 }) }})</option>
              </optgroup>
              <optgroup v-if="cuentasQuePagan.length" label="Otra empresa por nosotros">
                <option v-for="c in cuentasQuePagan" :key="c.id" :value="'c' + c.id">Otra empresa: {{ c.nombre }}</option>
              </optgroup>
            </select>
            <small v-if="form.pagado_por_socio_id && !pagaConCheques(form.forma_pago)">
              Queda pagado y en <strong>Socios</strong> figura a favor del socio, hasta que se le reintegre.
            </small>
            <small v-if="empresaQuePago && !pagaConCheques(form.forma_pago)">
              Queda pagado y en <strong>Deudas y créditos</strong> queda que le debemos a {{ empresaQuePago.nombre }}.
            </small>
            <small v-if="cajaQuePago && !pagaConCheques(form.forma_pago)">
              Sale de la {{ cajaQuePago.nombre }}: es gasto en su rubro y en esta fecha, y la caja baja. Si no le alcanzó y
              puso plata suya, esa parte va en <strong>Registrar pago</strong> como "lo pagó el socio".
            </small>
          </div>
          <ElegirRendicion
            v-if="!esSocio && pideRendicion"
            style="margin:0;"
            v-model="form.rendicion_id"
            :socio-id="form.pagado_por_socio_id"
            :actual="form.rendicion_actual"
            :requerida="rendicionRequerida"
            :fecha="form.fecha"
          />
          <ChequeSocio v-if="esSocio && pagaConCheques(form.forma_pago) && !(retiroConCaja && form.socio_caja_id)" v-model="form.chequeSocio" :tipo="rubroElegido?.movimiento_socio" />
          <div
            v-if="Number(form.monto) > 0 && !esSocio && !form.facturas.length"
            style="font-size: 0.86rem; line-height: 1.5; padding: 8px 12px; border-radius: 8px; background: var(--color-accent-dim); color: var(--color-text);"
          >
            <template v-if="!form.tipo_comprobante">
              <strong style="color: var(--color-yellow);">Sin tipo de comprobante:</strong>
              el IVA de este gasto no se va a contar en el IVA del mes.
            </template>
            <template v-else-if="discriminaIva(form.tipo_comprobante)">
              Neto <strong>$ {{ fmtIva(desgloseIva.neto_gravado) }}</strong>
              · IVA crédito <strong>$ {{ fmtIva(desgloseIva.iva) }}</strong>
              <template v-if="Number(form.no_gravado) > 0">
                · No gravado <strong>$ {{ fmtIva(form.no_gravado) }}</strong>
                <span style="color: var(--color-text-muted);">(no da crédito)</span>
              </template>
              <span style="color: var(--color-text-muted);">
                — estimado al {{ alicuotaTexto(desgloseIva.alicuota_iva) }}%
              </span>
            </template>
            <template v-else>Sin crédito fiscal: el IVA de este comprobante es costo.</template>
          </div>

          <!-- Sección cheques — visible cuando se paga con echeq o cheque físico -->
          <div v-if="pagaConCheques(form.forma_pago) && !esSocio" style="border:1.5px solid var(--color-surface-2); border-radius:10px; padding:14px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
              <span style="font-weight:700; color:var(--color-accent); font-size:0.92rem;">📄 Cheques</span>
              <button type="button" @click="agregarCheque" class="btn-action btn-admin" style="padding:4px 12px; font-size:0.82rem;">
                <i class="fas fa-plus"></i> Agregar
              </button>
            </div>
            <div v-if="form.cheques.length === 0" style="color:#888; font-size:0.85rem; margin-bottom:6px;">
              Sin cheques. Agregá al menos uno.
            </div>
            <!-- Un cheque que Compras entregó antes de que llegara esta factura. -->
          <div class="usar-emitido">
            <button type="button" class="link-contado" @click="buscarChequesSueltos">🔗 Usar un cheque ya emitido (sin gasto)</button>
            <template v-if="chequesSueltos !== null">
              <select v-if="chequesSueltos.length" @change="usarChequeSuelto($event.target.value); $event.target.value = ''">
                <option value="">Elegí el cheque…</option>
                <option v-for="c in chequesSueltos" :key="c.id" :value="c.id">
                  {{ c.tipo === 'echeq' ? 'Echeq' : 'Cheque' }} N° {{ c.numero }}{{ c.banco ? ` (${c.banco})` : '' }} · {{ c.beneficiario || 's/benef.' }} · ${{ Number(c.importe).toLocaleString('es-AR') }} · vence {{ String(c.fecha_vencimiento).slice(0, 10).split('-').reverse().join('/') }}{{ c.estado === 'pagado' ? ' · ya debitado' : '' }}
                </option>
              </select>
              <small v-else>No hay cheques ni echeqs emitidos sin gasto.</small>
            </template>
          </div>
            <div v-for="(ch, idx) in form.cheques" :key="idx" style="background:#EEF0FB; border-radius:8px; padding:10px; margin-bottom:8px; display:flex; flex-direction:column; gap:8px;">
              <div v-if="ch.vincular_cheque_id" class="ya-emitido">
                🔗 Cheque ya emitido (cargado antes de la factura): se vincula este cheque; sus datos son los del papel.
              </div>
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <span style="font-size:0.8rem; font-weight:700; color:var(--color-accent);">Cheque #{{ idx + 1 }}</span>
                <button type="button" @click="quitarCheque(idx)" style="background:rgba(220,38,38,0.12); color:#dc2626; border:none; border-radius:6px; padding:2px 8px; cursor:pointer; font-size:0.78rem;">
                  <i class="fas fa-times"></i>
                </button>
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                <div class="form-group" style="margin:0;">
                  <label style="font-size:0.78rem;">Cheque</label>
                  <select v-model="ch.origen">
                    <option value="propio">Propio</option>
                    <option value="tercero">De tercero</option>
                  </select>
                </div>
                <div class="form-group" style="margin:0;">
                  <label style="font-size:0.78rem;">N° Cheque *</label>
                  <input type="text" v-model="ch.numero" placeholder="12345678" />
                </div>
                <template v-if="ch.origen === 'tercero'">
                  <div class="form-group" style="margin:0;">
                    <label style="font-size:0.78rem;">¿A qué empresa se le debe? *</label>
                    <select v-model="ch.cuenta_relacionada_id">
                      <option :value="null">Elegí la empresa</option>
                      <option v-for="c in cuentasRelacionadas" :key="c.id" :value="c.id">{{ c.nombre }}</option>
                    </select>
                  </div>
                  <div class="form-group" style="margin:0;">
                    <label style="font-size:0.78rem;">Librador / CUIT</label>
                    <input type="text" v-model="ch.librador" placeholder="Quién lo firmó" />
                  </div>
                </template>
                <div v-else class="form-group" style="margin:0;">
                  <label style="font-size:0.78rem;">Cuenta emisora</label>
                  <select v-model="ch.cuenta_bancaria_id" @change="aplicarCuenta(ch, cuentas, form.forma_pago === 'cheque')">
                    <option :value="null">—</option>
                    <option v-for="c in cuentas.filter((x) => x.activa || x.id === ch.cuenta_bancaria_id)" :key="c.id" :value="c.id">{{ c.nombre }}</option>
                  </select>
                </div>
                <div class="form-group" style="margin:0;">
                  <label style="font-size:0.78rem;">Banco</label>
                  <input type="text" v-model="ch.banco" list="lista-bancos-oficina" placeholder="Nombre del banco" />
                  <datalist id="lista-bancos-oficina">
                    <option v-for="b in bancos" :key="b.id" :value="b.nombre" />
                  </datalist>
                </div>
                <div class="form-group" style="margin:0;">
                  <label style="font-size:0.78rem;">Beneficiario</label>
                  <input type="text" v-model="ch.beneficiario" placeholder="A nombre de quién" />
                </div>
                <div class="form-group" style="margin:0;">
                  <label style="font-size:0.78rem;">Emisión</label>
                  <input type="date" v-model="ch.fecha_emision" :max="hoyMax" />
                </div>
                <div class="form-group" style="margin:0;">
                  <label style="font-size:0.78rem;">Vencimiento *</label>
                  <input type="date" v-model="ch.fecha_vencimiento" />
                </div>
                <div class="form-group" style="margin:0;">
                  <label style="font-size:0.78rem;">{{ ch.paga_otros ? 'Parte de este gasto *' : 'Importe (en pesos) *' }}</label>
                  <input type="number" v-model="ch.importe" step="0.01" min="0" placeholder="0.00" />
                </div>
                <!-- Un cheque que paga este gasto y otros que llegan después: lleva
                     lo que dice el papel, y lo que no es de este gasto queda sin asignar
                     en el mismo cheque (Cheques → 🔗, o "Usar un cheque ya emitido"). -->
                <div v-if="ch.origen !== 'tercero' && !ch.vincular_cheque_id" class="paga-otros">
                  <label class="paga-otros-tilde">
                    <input type="checkbox" v-model="ch.paga_otros" @change="alMarcarPagaOtros(ch)" />
                    Este cheque paga también otros gastos
                  </label>
                  <template v-if="ch.paga_otros">
                    <div class="form-group" style="margin:0;">
                      <label>Importe del cheque (lo que dice el papel) *</label>
                      <input type="number" v-model="ch.importe_total" step="0.01" min="0" placeholder="0.00" />
                    </div>
                    <small v-if="Number(ch.importe_total) > 0">
                      De este gasto: $ {{ Number(ch.importe || 0).toLocaleString('es-AR', { minimumFractionDigits: 2 }) }} (el importe de arriba).
                      <template v-if="Number(ch.importe_total) - Number(ch.importe || 0) > 0.005">
                        Quedan <strong>$ {{ (Number(ch.importe_total) - Number(ch.importe || 0)).toLocaleString('es-AR', { minimumFractionDigits: 2 }) }}</strong> sin asignar:
                        los gastos que lleguen después los toman con "Usar un cheque ya emitido".
                      </template>
                      <strong v-else-if="Number(ch.importe || 0) - Number(ch.importe_total) > 0.005" style="color:#b91c1c;">La parte de este gasto no puede ser mayor que el cheque.</strong>
                    </small>
                  </template>
                </div>
                <small v-if="ch.vincular_cheque_id && ch.libre" class="paga-otros">
                  Al cheque le quedan $ {{ Number(ch.libre).toLocaleString('es-AR', { minimumFractionDigits: 2 }) }} sin asignar.
                  Si este gasto usa solo una parte, poné en el importe lo que le corresponde: el resto sigue disponible para otros gastos.
                </small>
                <div v-if="enDolares" class="form-group" style="margin:0;">
                  <label style="font-size:0.78rem;">Dólar al entregarlo</label>
                  <input type="number" v-model="ch.tipo_cambio" step="0.0001" min="0" :placeholder="String(form.tipo_cambio || '')" />
                  <small v-if="Number(ch.importe) > 0 && tcDe(ch)" style="font-size:0.74rem;">cancela US$ {{ fmtIva(Number(ch.importe) / tcDe(ch)) }}</small>
                </div>
              </div>
              <div class="form-group" style="margin:0;">
                <label style="font-size:0.78rem;">Observaciones</label>
                <input type="text" v-model="ch.observaciones" placeholder="Opcional..." />
              </div>
            </div>

          </div>

        <!-- "Ya está pagado": los pagos quedan registrados en la misma carga, sin
             ir después a Registrar pago. Pueden ser varios y mezclados: dos
             transferencias, transferencia y efectivo, varios cheques, o
             transferencias y cheques. Por dentro, lo que no es cheque son pagos
             hechos en el momento (origen "contado"); los cheques van en su
             sección y pagan el gasto cuando se debitan. -->
        <div v-if="muestraYaPagado" class="ya-pagado">
          <label class="contado-check">
            <input type="checkbox" v-model="form.ya_pagado" @change="alMarcarPagado" />
            ✔ Ya está pagado
          </label>
          <p v-if="pagadoAparte > 0.009" class="pago-aparte">
            💳 Ya tiene {{ enDolares ? 'US$ ' : '$' }}{{ fmtIva(pagadoAparte) }} pagados aparte: {{ textoAparte }}.
            No se vuelve a cargar acá: se ve y se borra en 💳 Pagos del gasto.
          </p>
          <template v-if="form.ya_pagado">
            <div v-for="(p, i) in form.pagos_contado" :key="i" class="pago-fila">
              <select :value="medioDeParte(p)" @change="ponerMedio(p, $event.target.value); p.auto = false">
                <option value="transferencia">🏦 Transferencia</option>
                <option value="efectivo">💵 Efectivo</option>
                <option value="debito_automatico">🔁 Débito automático</option>
                <option v-for="c in cajasDePartes(cajas, form.pagos_contado)" :key="c.id" :value="'caja:' + c.id">👛 {{ textoCaja(c) }}</option>
              </select>
              <input type="date" v-model="p.fecha" :max="hoyMax" title="Fecha del pago" />
              <input type="number" v-model="p.importe" step="0.01" min="0" placeholder="Importe" @input="p.auto = false" />
              <button type="button" @click="quitarPago(i)" class="btn-sm-delete" title="Quitar">✕</button>
            </div>
            <div v-if="pagaConCheques(form.forma_pago) && form.cheques.length" class="pago-cheques">
              🧾 {{ form.cheques.length }} {{ form.cheques.length === 1 ? 'cheque' : 'cheques' }} por
              {{ enDolares ? 'US$ ' : '$' }}{{ fmtIva(totalChequesNum) }} (se cargan en la sección Cheques) ·
              se dan por pagados cuando se debitan
            </div>
            <div class="pago-botones">
              <button type="button" class="link-contado" @click="agregarPago('transferencia')">+ Transferencia</button>
              <button type="button" class="link-contado" @click="agregarPago('efectivo')">+ Efectivo</button>
              <button type="button" class="link-contado" @click="agregarPago('debito_automatico')">+ Débito</button>
              <button v-if="cajaConPlata" type="button" class="link-contado" title="Con la plata de la empresa que tiene un socio en su caja" @click="agregarPago('caja:' + cajaConPlata.id)">+ Desde la caja de un socio</button>
              <button type="button" class="link-contado" @click="pagarConCheque('echeq')">+ Echeq</button>
              <button type="button" class="link-contado" @click="pagarConCheque('cheque')">+ Cheque físico</button>
            </div>
            <div class="pago-total">
              Pagado: {{ enDolares ? 'US$ ' : '$' }}{{ fmtIva(pagadoEnLaCarga + pagadoAparte) }}
              <template v-if="!pagaConCheques(form.forma_pago) || form.facturas.length"> de {{ enDolares ? 'US$ ' : '$' }}{{ fmtIva(montoFinal) }}</template>
              <template v-if="pagadoAparte > 0.009"> (con {{ enDolares ? 'US$ ' : '$' }}{{ fmtIva(pagadoAparte) }} pagados aparte)</template>
              <!-- Un centavo de diferencia es redondeo (un monto partido en
                   cheques): se acepta, ni a favor ni en contra. -->
              <span v-if="Math.round(Math.abs(faltaConAparte) * 100) === 1" class="sub"> · diferencia de redondeo de $0,01: se acepta así</span>
              <span v-else-if="faltaConAparte > 0.009" class="falta"> · falta {{ enDolares ? 'US$ ' : '$' }}{{ fmtIva(faltaConAparte) }}, que queda como deuda con el proveedor</span>
              <span v-else-if="pagaDosVeces" class="pasa"> · se pasa {{ enDolares ? 'US$ ' : '$' }}{{ fmtIva(-faltaConAparte) }}: sería pagarlo dos veces</span>
              <span v-else-if="faltaPagar < -0.009" class="pasa"> · se pasa {{ enDolares ? 'US$ ' : '$' }}{{ fmtIva(-faltaPagar) }}</span>
            </div>
          </template>
          <small v-else-if="pagadoAparte > 0.009 && faltaConAparte <= 0.009">Está pagado aparte: no hace falta marcar nada.</small>
          <small v-else>Si todavía no se pagó, queda como deuda con el proveedor y se paga después desde Registrar pago.</small>
        </div>
        <p v-else-if="sueldoPropio && form.forma_pago && !pagaConCheques(form.forma_pago)" class="ya-pagado-nota">
          Los sueldos y jornales del personal propio quedan pagados al registrarlos.
        </p>

          <!-- Pago mixto: el gasto se puede pagar con más de un medio, con o
               sin cheques (una parte por transferencia y el resto en efectivo). -->
          <div v-if="form.forma_pago && !esSocio && !muestraYaPagado"
               style="padding:10px 12px; border-radius:8px; background:rgba(21,128,61,0.08);">
            <label style="display:flex; align-items:center; gap:8px; font-weight:700; font-size:0.85rem; cursor:pointer;">
              <input type="checkbox" v-model="form.hay_contado" style="width:auto;" @change="onCambiaContado" />
              Se pagó con otro medio además de {{ labelPago(form.forma_pago) }}
            </label>
            <template v-if="form.hay_contado">
              <div v-for="(pc, i) in form.pagos_contado" :key="i"
                   style="display:grid; grid-template-columns:1fr 1fr 1fr auto; gap:8px; align-items:end; margin-top:8px;">
                <div class="form-group" style="margin:0;">
                  <label style="font-size:0.78rem;">Medio *</label>
                  <select :value="medioDeParte(pc)" @change="ponerMedio(pc, $event.target.value)">
                    <option value="transferencia">Transferencia</option>
                    <option value="efectivo">Efectivo</option>
                    <option value="debito_automatico">Débito automático</option>
                    <option v-for="c in cajasDePartes(cajas, form.pagos_contado)" :key="c.id" :value="'caja:' + c.id">👛 {{ textoCaja(c) }}</option>
                  </select>
                </div>
                <div class="form-group" style="margin:0;">
                  <label style="font-size:0.78rem;">Fecha</label>
                  <input type="date" v-model="pc.fecha" :max="hoyMax" />
                </div>
                <div class="form-group" style="margin:0;">
                  <label style="font-size:0.78rem;">Importe pagado *</label>
                  <input type="number" v-model="pc.importe" step="0.01" min="0" placeholder="0.00" />
                </div>
                <button type="button" @click="quitarContado(i)"
                        style="background:rgba(220,38,38,0.12); color:#dc2626; border:none; border-radius:6px; padding:6px 10px; cursor:pointer;">
                  <i class="fas fa-times"></i>
                </button>
              </div>
              <button type="button" @click="agregarContado"
                      style="margin-top:8px; background:none; border:none; padding:0; cursor:pointer; color:var(--color-accent); font-size:0.8rem; font-weight:700;">
                <i class="fas fa-plus"></i> Agregar otro pago (otra transferencia, efectivo...)
              </button>
              <small style="display:block; margin-top:6px; font-size:0.78rem; color:var(--color-text-muted);">
                Cada uno queda como pago confirmado en su fecha.
                <template v-if="pagaConCheques(form.forma_pago)">Los cheques quedan pendientes hasta su vencimiento.</template>
              </small>
            </template>
            <div v-if="contadoNum > 0" :style="{ marginTop: '8px', fontSize: '0.85rem', fontWeight: 700, color: difMixto ? '#b91c1c' : 'var(--color-accent)' }">
              <template v-if="totalChequesNum > 0">
                Cheques ${{ formatMonto(totalChequesNum) }} + en el momento ${{ formatMonto(contadoNum) }} = ${{ formatMonto(totalChequesNum + contadoNum) }}
                <span v-if="difMixto"> · pasa el monto del gasto (${{ formatMonto(montoFinal) }})</span>
              </template>
              <template v-else>
                Pagado en el momento ${{ formatMonto(contadoNum) }} de ${{ formatMonto(form.monto || 0) }}
                <span v-if="difMixto"> · pasa el monto del gasto</span>
              </template>
            </div>
          </div>

          <!-- Pagado de más: la diferencia queda a favor con el proveedor (utils/saldoAFavor.js del backend) -->
          <div v-if="pagadoDeMas > 0.009 && !soloNotasCredito" class="saldo-a-favor">
            <label>
              <input type="checkbox" v-model="form.saldo_a_favor" style="width:auto;" />
              {{ totalFacturas < -0.009 && form.facturas.length ? 'Las notas de crédito pasan la factura por' : 'Lo pagado pasa el gasto por' }} <strong>{{ enDolares ? 'US$ ' : '$' }}{{ fmtIva(pagadoDeMas) }}</strong>:
              esa diferencia queda <strong>a favor de la empresa con {{ form.proveedor || 'el proveedor' }}</strong>.
            </label>
            <small>
              El gasto vale lo que se pagó (el IVA sigue siendo el del comprobante). Ese saldo se usa para pagar otra
              factura suya desde Registrar pago, o se registra cuando lo devuelva (Dinero → Saldos a favor).
            </small>
          </div>

          <!-- Comprobantes: factura de luz, del alquiler, del impuesto... -->
          <ComprobantesInput
            v-show="!esSocio"
            ref="comprobantesInput"
            :existentes="comprobantesExistentes"
            ayuda="factura de luz, del alquiler, del impuesto..."
            tipo-por-defecto="factura"
            leer-con-ia
            @usar-lectura="usarLectura"
            @update:nuevos="(n) => (comprobantesNuevos = n)"
            @update:eliminar="(e) => (comprobantesEliminar = e)"
          />

          <button v-if="rubroElegido?.destino !== 'otras_empresas'" @click="guardar" class="btn-action btn-admin" :disabled="loading">
            <span v-if="loading"><i class="fas fa-spinner fa-spin"></i> Guardando...</span>
            <span v-else><i class="fas fa-save"></i> {{ editando ? 'Actualizar' : 'Guardar' }}</span>
          </button>
        </div>
      </div>
    </div>

    <RegistrarPago v-if="pagando" :gasto="pagando" tipo="gasto-admin" @cerrar="pagando = null" @guardado="pagoGuardado" />
    <DetalleFactura
      v-if="detalleFactura"
      :duenio="{ gasto_admin_id: detalleFactura.id }"
      :titulo="detalleFactura.descripcion"
      @cerrar="detalleFactura = null"
    />
  </div>
</template>

<script>
import { medioDeParte, ponerMedio, cajasDePartes, textoCaja } from "../utils/pagoDesdeCaja.js";
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { hoyArgentina } from "../utils/fechas.js";
import { numeroGasto, leerNumeroGasto } from "../utils/numeroGasto.js";
import { agregarComprobantesAFormData, comprobanteHref, iconoComprobante, labelTipo } from "../utils/comprobantes.js";
import ComprobantesInput from "../components/ComprobantesInput.vue";
import RegistrarPago from "../components/RegistrarPago.vue";

import { TIPOS_COMPROBANTE, ALICUOTAS, discriminaIva, desglosarIva, alicuotaTexto, composicionFacturas, valorEnListado } from "../utils/iva.js";
import { pagaConCheques, labelPago } from "../utils/formasPago.js";
import { guardarConConfirmaciones } from "../utils/chequeCompartido.js";
import { pagosAparteDe, sumaAparte, textoPagosAparte, mensajePagaDosVeces } from "../utils/pagosAparte.js";
import { cargarCatalogo, categoriaCatalogoDeAdmin, requisitos, TEXTO_MOVIMIENTO_SOCIO } from "../utils/catalogoGastos.js";
import ChequeSocio, { chequeVacio } from "../components/ChequeSocio.vue";
import PeriodoSueldo from "../components/PeriodoSueldo.vue";
import EmpleadoSueldo from "../components/EmpleadoSueldo.vue";
import ElegirRendicion from "../components/ElegirRendicion.vue";
import MonedaSelector from "../components/MonedaSelector.vue";
import DetalleFactura from "../components/DetalleFactura.vue";
import { aplicarLectura } from "../utils/lecturaFactura.js";
import { cargarCuentasBancarias, aplicarCuenta } from "../utils/cuentasBancarias.js";
import { cargarProveedores, porNombre, porCuit, formatoCuit } from "../utils/proveedores.js";
import { cargarBancos } from "../utils/bancos.js";
import { TIPOS_POLIZA, esRubroDeCaucion, normalizarNumeroPoliza, endosoSiguiente, vigenciaSiguiente, polizaVacia, nombreTipoPoliza } from "../utils/polizas.js";

const formVacio = () => ({
  fecha: "", descripcion: "", proveedor: "", nro_comprobante: "", categoria: "", periodo: "", forma_pago: "",
  monto: "", tipo_comprobante: "", alicuota_iva: 21, no_gravado: "", cheques: [],
  hay_contado: false, pagos_contado: [], facturas: [],
  // Al corregir: lo pagado aparte (Registrar pago) y lo que había pagado en el momento.
  pagos_aparte: [], contado_inicial: 0,
  rubro_flujo_id: "", concepto_id: "", bien_uso_id: "", socio_id: "", socio_caja_id: "", chequeSocio: chequeVacio(),
  pagado_por_socio_id: "", pagado_por_cuenta_id: "", pagado_por_caja_id: "", cuit: "", periodo_tipo: "mensual", quincena: null,
  rendicion_id: "", rendicion_actual: null, socio_original: "",
  moneda: "ARS", tipo_cambio: "",
  ya_pagado: false, fecha_pago: "",
  reparto_multiple: false,
  // Pago de seguro desde Gastos → Seguros: queda para repartir después.
  reparto_pendiente: false,
  // Lote de facturas de caución desde Seguros y pólizas: cada factura con su
  // póliza y su obra (también lo prende un rubro de caución).
  caucion: false,
  // Un lote ya cargado sigue siendo un lote en cualquier rubro: en Falube van
  // en GASTOS DE CERTIFICADO, no en el rubro de caución.
  con_polizas: false,
  // Pagado de más: la diferencia queda a favor con el proveedor.
  saldo_a_favor: false,
});
const NOMBRE_CATEGORIA_CATALOGO = {
  administrativos_financieros: "Gastos administrativos y financieros",
  mano_obra: "Mano de obra",
  materiales: "Materiales y suministros",
  gastos_generales: "Gastos generales",
  equipos: "Equipos y maquinarias",
  inversiones: "Inversiones y adquisiciones",
};

export default {
  name: "GastosAdminView",
  components: { ComprobantesInput, ChequeSocio, PeriodoSueldo, EmpleadoSueldo, RegistrarPago, ElegirRendicion, DetalleFactura, MonedaSelector },
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      // Cheques emitidos sin gasto, para vincular (null = todavía no se buscaron).
      chequesSueltos: null,
      proveedores: [],
      bancos: [],
      gastos: [],
      filtroNumero: "", filtroDesde: "", filtroHasta: "", filtroPeriodo: "",
      filtroProveedor: "", filtroComprobante: "", filtroCategoria: "",
      modalAgregar: false, editando: false, loading: false, detalleFactura: null,
      pagando: null,
      comprobantesExistentes: [],
      comprobantesNuevos: [],
      comprobantesEliminar: [],
      form: formVacio(),
      TIPOS_COMPROBANTE,
      ALICUOTAS,
      catalogo: [], bienes: [], socios: [], cajas: [], cuentas: [], cuentasRelacionadas: [], obras: [],
      filtroRubro: "",
      // Pólizas de caución ya facturadas (null = todavía no se pidieron): al
      // escribir el número en una factura del lote, se completa el resto.
      polizasConocidas: null,
      TIPOS_POLIZA,
    };
  },
  computed: {
    // Un lote de facturas de caución: cada factura dice su póliza y su obra.
    esCaucion() { return !!this.form.caucion || !!this.form.con_polizas || esRubroDeCaucion(this.rubroElegido); },
    // Un gasto que estaba en otro rubro (un seguro del personal) y se pasa a
    // póliza de caución: pide sus facturas, como un lote nuevo.
    pasaACaucion() {
      return this.editando && this.esCaucion && !this.form.con_polizas && !esRubroDeCaucion(this.catalogo.find((r) => r.id === Number(this.form.rubro_original)));
    },
    // La póliza puede ser de una obra terminada (el fondo de reparo sustituido
    // sigue facturándose hasta la recepción definitiva): todas, las activas primero.
    obrasParaPoliza() {
      return [...(this.obras || [])].sort((a, b) => (a.activa === false) - (b.activa === false) || String(a.nombre).localeCompare(String(b.nombre)));
    },
    polizasPorNumero() { return new Map((this.polizasConocidas || []).map((p) => [p.numero, p])); },
    // Cuánto del lote va a cada obra (y a la oficina), mientras se carga.
    resumenLote() {
      const m = new Map();
      const sumar = (destino, importe, tipo) => {
        const obra = destino && destino !== "oficina" ? this.obras.find((o) => o.id === Number(destino)) : null;
        const nombre = obra ? obra.nombre : destino === "oficina" ? "Oficina" : "Sin elegir la obra";
        const x = m.get(nombre) || { nombre, importe: 0, tipos: [] };
        x.importe += importe;
        const t = nombreTipoPoliza(tipo);
        if (t && !x.tipos.includes(t)) x.tipos.push(t);
        m.set(nombre, x);
      };
      for (const f of this.form.facturas || []) {
        if (f.repartida) for (const pt of f.partes || []) sumar(pt.destino || "oficina", this.signo(f) * Number(pt.importe || 0), f.poliza_tipo);
        else sumar(f.destino, this.signo(f) * Number(f.monto_total || 0), f.poliza_tipo);
      }
      return [...m.values()].sort((a, b) => b.importe - a.importe);
    },
    // Quién pagó el gasto: la empresa, un socio o una de las otras empresas.
    // Un solo desplegable para tres campos (pagado_por_socio_id / pagado_por_cuenta_id / pagado_por_caja_id).
    quienPago: {
      get() {
        if (this.form.pagado_por_caja_id) return "k" + this.form.pagado_por_caja_id;
        if (this.form.pagado_por_cuenta_id) return "c" + this.form.pagado_por_cuenta_id;
        return this.form.pagado_por_socio_id ? "s" + this.form.pagado_por_socio_id : "";
      },
      set(v) {
        this.form.pagado_por_socio_id = String(v).startsWith("s") ? Number(String(v).slice(1)) : "";
        this.form.pagado_por_cuenta_id = String(v).startsWith("c") ? Number(String(v).slice(1)) : "";
        this.form.pagado_por_caja_id = String(v).startsWith("k") ? Number(String(v).slice(1)) : "";
      },
    },
    // Las que pueden pagar por nosotros: las de Deudas y créditos (no las que solo tienen facturas de IVA).
    cuentasQuePagan() { return this.cuentasRelacionadas.filter((c) => !c.solo_facturas_iva); },
    empresaQuePago() { return this.cuentasQuePagan.find((c) => c.id === Number(this.form.pagado_por_cuenta_id)) || null; },
    // La que se propone para pagar una parte: la abierta que tiene más plata.
    cajaConPlata() { return this.cajas.filter((c) => c.activa).sort((a, b) => Number(b.saldo) - Number(a.saldo))[0] || null; },
    // Las cajas abiertas, y la del gasto aunque ya esté cerrada (para poder corregirlo).
    cajasParaElegir() { return this.cajas.filter((c) => c.activa || c.id === Number(this.form.pagado_por_caja_id)); },
    cajaQuePago() { return this.cajas.find((c) => c.id === Number(this.form.pagado_por_caja_id)) || null; },
    // La rendición de caja se pide cuando lo pagó un socio. Un gasto viejo,
    // cargado sin rendición, se puede seguir corrigiendo así.
    pideRendicion() { return !!this.form.pagado_por_socio_id && !pagaConCheques(this.form.forma_pago); },
    rendicionRequerida() {
      return !this.form.rendicion_actual && (!this.editando || String(this.form.pagado_por_socio_id) !== String(this.form.socio_original || ""));
    },
    // Con la rendición ya pagada, el socio no cambia: la rendición es de él.
    socioTrabado() { return !!this.form.rendicion_actual && this.form.rendicion_actual.estado !== "abierta"; },
    // Un CUIT completo que no está en el listado: se va a sumar al guardar.
    proveedorNuevo() {
      const d = String(this.form.cuit || "").replace(/\D/g, "");
      return !this.esPersonal && d.length === 11 && !!String(this.form.proveedor || "").trim()
        && !porCuit(this.proveedores, d);
    },
    // Las categorías del catálogo que corresponden a la opción del menú Gastos.
    categoriasCatalogo() {
      // Desde el menú Gastos llega la categoría de la opción elegida.
      if (NOMBRE_CATEGORIA_CATALOGO[this.$route.query.catalogo]) return [this.$route.query.catalogo];
      const permitidas = String(this.$route.query.categorias || "").split(",").filter(Boolean);
      if (!permitidas.length) return Object.keys(NOMBRE_CATEGORIA_CATALOGO);
      return [...new Set(permitidas.map(categoriaCatalogoDeAdmin))];
    },
    rubrosAgrupados() {
      const propias = this.categoriasCatalogo;
      const admin = propias.includes("administrativos_financieros");
      // Al editar, cualquier categoría: un gasto cargado en materiales que era
      // de la oficina no se podía pasar a administrativos (Falube, 07/12/2026).
      // Las de la sección desde donde se abrió van primero.
      const categorias = this.editando ? [...new Set([...propias, ...Object.keys(NOMBRE_CATEGORIA_CATALOGO)])] : propias;
      return categorias.map((cat) => ({
        nombre: NOMBRE_CATEGORIA_CATALOGO[cat],
        // Los de socios y otras empresas se muestran con los administrativos.
        rubros: this.catalogo.filter((r) => r.categoria === cat && (r.destino === "gasto" || (admin && cat === "administrativos_financieros"))),
      })).filter((g) => g.rubros.length);
    },
    todosLosRubros() { return this.catalogo; },
    rubroElegido() { return this.catalogo.find((r) => r.id === Number(this.form.rubro_flujo_id)) || null; },
    // Para lo que una factura deja en la oficina: cualquier rubro de gasto, menos bienes de uso.
    rubrosParaOficina() {
      const nombres = { administrativos_financieros: "Administrativos y financieros", gastos_generales: "Gastos generales",
        materiales: "Materiales", mano_obra: "Mano de obra", equipos: "Equipos y maquinarias" };
      return Object.entries(nombres)
        .map(([cat, nombre]) => ({ nombre, rubros: this.catalogo.filter((r) => r.categoria === cat && r.destino === "gasto" && r.activo !== false) }))
        .filter((g) => g.rubros.length);
    },
    conceptoElegido() { return this.rubroElegido?.conceptos?.find((c) => c.id === Number(this.form.concepto_id)) || null; },
    pide() { return requisitos(this.rubroElegido, this.conceptoElegido); },
    esSocio() { return this.rubroElegido?.destino === "socio"; },
    retiroConCaja() { return this.esSocio && this.rubroElegido?.movimiento_socio === "retiro" && this.cajasParaElegir.length > 0; },
    // Sueldos y jornales (mano de obra o sueldos de casa central).
    esPersonal() {
      const r = this.rubroElegido;
      return !!r && (r.categoria === "mano_obra" || r.categoria_admin === "sueldo");
    },
    // El encabezado y el filtro de la lista: si se está filtrando solo por
    // sueldos, o si entre lo cargado hay algún sueldo, dice "Empleado".
    columnaProveedor() {
      if (this.filtroCategoria === "sueldo") return "Empleado";
      if (this.filtroCategoria) return "Proveedor";
      return this.gastos.some((g) => g.categoria === "sueldo") ? "Proveedor / Empleado" : "Proveedor";
    },
    textoSocio() { return `${TEXTO_MOVIMIENTO_SOCIO[this.rubroElegido?.movimiento_socio] || "Movimiento"} de socio`; },
    totalGastos() { return this.gastos.reduce((s, g) => s + valorEnListado(g), 0); },
    // Todas las categorías, o solo las de la opción del menú Gastos desde la
    // que se llegó (por ejemplo, "Mano de obra directa" → sueldos).
    opcionesCategoria() {
      const todas = [
        { valor: "sueldo", texto: "💼 Sueldos administrativos" },
        { valor: "servicios", texto: "💡 Servicios (luz, gas, agua)" },
        { valor: "alquiler", texto: "🏠 Alquiler oficina" },
        { valor: "vehiculos", texto: "🚐 Mantenimiento vehículos" },
        { valor: "impuestos", texto: "📑 Impuestos" },
        { valor: "otro", texto: "📦 Otro" },
        { valor: "materiales", texto: "🧱 Materiales para la oficina o el depósito" },
        { valor: "equipos", texto: "🚜 Equipos para la oficina o el depósito" },
        { valor: "inversiones", texto: "🏗 Inversiones y adquisiciones (no se prorratean)" },
      ];
      const permitidas = String(this.$route.query.categorias || "").split(",").filter(Boolean);
      return permitidas.length ? todas.filter((c) => permitidas.includes(c.valor)) : todas;
    },
    // Pago mixto: lo pagado en el momento, que solo cuenta si se tildó.
    contadoNum() {
      if (!this.form.hay_contado) return 0;
      return (this.form.pagos_contado || []).reduce((s, p) => s + Number(p.importe || 0), 0);
    },
    totalChequesNum() {
      // En dólares, lo que cancela cada cheque a su cambio, en dólares.
      return (this.form.cheques || [])
        .filter((c) => c.estado !== "anulado" && !(c.estado === "rechazado" && c.reemplazado_por_id))
        .reduce((s, c) => s + (this.enDolares
          ? (this.tcDe(c) ? Number(c.importe || 0) / this.tcDe(c) : 0)
          : Number(c.importe || 0)), 0);
    },
    enDolares() { return this.form.moneda === "USD"; },
    // Las obras a las que se puede asignar directo: las que no están cerradas.
    obrasActivas() { return (this.obras || []).filter((o) => o.activa !== false); },
    sueldoPropio() { return this.esPersonal; },
    // Se ofrece "Ya está pagado" cuando el gasto se paga en el acto: no con
    // cheques (esos se pagan al debitarse), no si lo pagó un socio (ya queda
    // pagado) y no en sueldos propios (se pagan solos al registrarlos).
    // Lo que ya se pagó en la carga: lo pagado en el momento más lo que cancelan
    // los cheques (en la moneda del gasto).
    pagadoEnLaCarga() {
      const contado = (this.form.pagos_contado || []).reduce((s, p) => s + Number(p.importe || 0), 0);
      return contado + (pagaConCheques(this.form.forma_pago) ? this.totalChequesNum : 0);
    },
    faltaPagar() {
      // Con cheques y sin facturas, el gasto vale lo que se pagó: no falta nada.
      if (pagaConCheques(this.form.forma_pago) && !this.form.facturas.length) return 0;
      return Math.round((Number(this.montoFinal) - this.pagadoEnLaCarga) * 100) / 100;
    },
    // Lo pagado aparte de la carga (Registrar pago, la carga de una planilla):
    // «Ya está pagado» lo muestra y no lo vuelve a proponer (utils/pagosAparte.js).
    pagadoAparte() { return sumaAparte(this.form.pagos_aparte); },
    textoAparte() { return textoPagosAparte(this.form.pagos_aparte, this.fmtIva); },
    // Lo que falta contando lo pagado aparte: es lo que se propone pagar.
    faltaConAparte() {
      if (pagaConCheques(this.form.forma_pago) && !this.form.facturas.length) return 0;
      return Math.round((this.faltaPagar - this.pagadoAparte) * 100) / 100;
    },
    // Corregir el gasto agregando lo pagado en el momento cuando ya estaba
    // pagado aparte: sería pagarlo dos veces. Lo que ya estaba no lo frena.
    pagaDosVeces() {
      if (!(this.pagadoAparte > 0.009)) return false;
      const contado = (this.form.ya_pagado || this.form.hay_contado)
        ? (this.form.pagos_contado || []).reduce((s, p) => s + Number(p.importe || 0), 0) : 0;
      if (Math.round(contado * 100) <= Math.round(Number(this.form.contado_inicial || 0) * 100) + 1) return false;
      return Math.round(-this.faltaConAparte * 100) > 1;
    },
    muestraYaPagado() {
      return !!this.form.forma_pago && !this.soloNotasCredito
        && !this.form.pagado_por_socio_id && !this.form.pagado_por_cuenta_id && !this.form.pagado_por_caja_id && !this.sueldoPropio && !this.esSocio;
    },
    // Todos los comprobantes cargados son notas de crédito: una póliza anulada
    // cuya factura está en otro gasto. Lo que la nota dice queda a favor con el
    // proveedor (no hay nada que pagar ni nada "pagado de más").
    soloNotasCredito() {
      const f = this.form.facturas || [];
      return f.length > 0 && f.every((x) => x.clase === "nota_credito");
    },

    // La nota de débito suma y la de crédito resta, igual que en el servidor.
    // La cuenta completa: facturas − notas de crédito (+ débito) = neto.
    composicion() { return composicionFacturas(this.form.facturas); },
    totalFacturas() { return (this.form.facturas || []).reduce((s, f) => s + this.signo(f) * Number(f.monto_total || 0), 0); },
    ivaFacturas() {
      return (this.form.facturas || []).reduce(
        (s, f) => s + this.signo(f) * desglosarIva(f.monto_total, f.tipo_comprobante || null, f.alicuota_iva, f.no_gravado).iva, 0);
    },
    // Lo que vale el gasto: las facturas si las hay, o el monto que se escribió.
    montoFinal() {
      return this.form.facturas.length ? this.totalFacturas : Number(this.form.monto || 0);
    },
    // Entre todos los medios no se puede pasar lo que vale el gasto. Quedar
    // corto sí: esa diferencia se le sigue debiendo al proveedor.
    difMixto() {
      if (!(this.contadoNum > 0)) return false;
      return this.totalChequesNum + this.contadoNum > this.montoFinal + 0.01;
    },
    // Lo que los pagos pasan el gasto. Con la confirmación de la contadora
    // queda a favor de la empresa con el proveedor; sin ella, no se guarda.
    pagadoDeMas() {
      // "Ya está pagado" también tilda lo pagado en el momento.
      const pagado = (pagaConCheques(this.form.forma_pago) ? this.totalChequesNum : 0) + this.contadoNum;
      // Sin facturas y sin monto escrito todavía no hay contra qué comparar.
      if (!this.form.facturas.length && !(this.montoFinal > 0)) return 0;
      const de = Math.round((pagado - this.montoFinal) * 100) / 100;
      // Un centavo es redondeo (un monto partido en cheques), no un pago de más.
      return Math.round(de * 100) > 1 ? de : 0;
    },
    saldoPendiente() {
      if (!this.form.facturas.length || !pagaConCheques(this.form.forma_pago)) return 0;
      const falta = this.montoFinal - (this.totalChequesNum + this.contadoNum);
      return falta > 0.01 ? falta : 0;
    },
    // Tope del selector de fecha: hoy. Los cheques NO llevan tope (vencen después).
    hoyMax() { return hoyArgentina(); },
    // Lo que va a calcular el servidor, mostrado mientras se carga.
    desgloseIva() {
      return desglosarIva(this.form.monto, this.form.tipo_comprobante || null, this.form.alicuota_iva, this.form.no_gravado);
    },
  },
  watch: {
    // Una nota de crédito sola no se paga: queda a favor con el proveedor.
    soloNotasCredito(v) {
      if (v) { this.form.ya_pagado = false; this.form.hay_contado = false; this.form.pagos_contado = []; }
      this.form.saldo_a_favor = v;
    },
    montoFinal(v) { this.seguirAlTotal(v); },
    // Facturas de caución: cada una va a la obra de su póliza (reparto por
    // factura) y se traen las pólizas conocidas para completar el lote.
    esCaucion(v) {
      if (v) return this.prepararCaucion();
      // Se volvió a otro rubro: la factura vacía que se había agregado se va.
      if (this.editando && this.modalAgregar) {
        this.form.facturas = this.form.facturas.filter((f) => f.id || (Number(f.monto_total) > 0 && !f.propuesta));
        if (!this.form.facturas.length) this.form.reparto_multiple = false;
      }
    },
    modalAgregar(v) { if (v && this.esCaucion) this.prepararCaucion(); },
  },
  methods: {
    numeroGasto,
    // El historial del registro (Control y cierre → Registro de cambios), en otra pestaña.
    historialHref(tabla, id) {
      return this.$router.resolve({ name: "RegistroCambios", query: { tabla, registro_id: String(id) } }).href;
    },
    // Facturas, notas de crédito y de débito del gasto (utils/iva.js).
    composicionDe(facturas) { return composicionFacturas(facturas); },
    valorEnListado,
    formatoCuit,
    // Al elegir del listado, su CUIT; al escribir un CUIT conocido, su nombre.
    // Nunca se pisa lo que ya se escribió a mano.
    completarDesdeNombre() {
      const p = porNombre(this.proveedores, this.form.proveedor);
      if (p?.cuit && !String(this.form.cuit || "").trim()) this.form.cuit = formatoCuit(p.cuit);
    },
    completarDesdeCuit() {
      const p = porCuit(this.proveedores, this.form.cuit);
      if (p && !String(this.form.proveedor || "").trim()) this.form.proveedor = p.nombre;
    },
    discriminaIva,
    alicuotaTexto,
    fmtIva(v) {
      return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    },
    formatMonto(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    formatFecha(f) {
      if (!f) return "—";
      const d = new Date(f + "T00:00:00");
      return `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}/${d.getFullYear()}`;
    },
    labelCategoria(c) { return { sueldo: "Sueldos", servicios: "Servicios", alquiler: "Alquiler", vehiculos: "Vehículos", impuestos: "Impuestos", otro: "Otro" }[c] || c; },
    labelPago,
    pagaConCheques,
    aplicarCuenta,
    limpiar() {
      this.filtroNumero = "";
      this.filtroDesde = ""; this.filtroHasta = ""; this.filtroPeriodo = "";
      this.filtroProveedor = ""; this.filtroComprobante = ""; this.filtroCategoria = "";
      this.cargarGastos();
    },
    comprobanteHref, iconoComprobante, labelTipo,
    chequesAPagar(g) {
      return (g.cheques || []).filter((c) => c.estado === "pendiente").reduce((s, c) => s + Number(c.importe || 0), 0);
    },
    pagoGuardado() { this.pagando = null; this.cargarGastos(); },
    cerrarModal() {
      // Si se abrió desde el menú Gastos, al cerrar (guardado o cancelado) se vuelve ahí.
      if (this.$route.query.volver) return this.$router.push(this.$route.query.volver);
      this.modalAgregar = false; this.editando = false;
      this.form = formVacio();
      this.comprobantesExistentes = [];
      this.comprobantesNuevos = [];
      this.comprobantesEliminar = [];
      if (this.$refs.comprobantesInput) this.$refs.comprobantesInput.reset();
    },
    editarGasto(g) {
      this.form = {
        rubro_original: g.rubro_flujo_id || null,
        con_polizas: (g.facturas || []).some((f) => f.poliza_tipo || f.poliza_numero),
        fecha: g.fecha, descripcion: g.descripcion, categoria: g.categoria,
        proveedor: g.proveedor || "", nro_comprobante: g.nro_comprobante || "",
        // Lo que dice el comprobante: sin lo pagado de más que quedó a favor.
        periodo: g.periodo || "", forma_pago: g.forma_pago, monto: this.aMoneda(Number(g.monto) - Number(g.saldo_a_favor || 0), g),
        moneda: g.moneda || "ARS", tipo_cambio: g.tipo_cambio ? Number(g.tipo_cambio) : "",
        reparto_multiple: !!g.reparto_multiple,
        saldo_a_favor: Number(g.saldo_a_favor) > 0,
        tipo_comprobante: g.tipo_comprobante || "",
        alicuota_iva: g.alicuota_iva ? Number(g.alicuota_iva) : 21,
        no_gravado: Number(g.no_gravado) > 0 ? Number(g.no_gravado) : "",
        rubro_flujo_id: g.rubro_flujo_id || "", concepto_id: g.concepto_id || "",
        bien_uso_id: g.bien_uso_id || "", socio_id: "", pagado_por_socio_id: g.pagado_por_socio_id || "", pagado_por_cuenta_id: g.pagado_por_cuenta_id || "", pagado_por_caja_id: g.pagado_por_caja_id || "",
        rendicion_id: g.rendicion?.id || "", rendicion_actual: g.rendicion || null, socio_original: g.pagado_por_socio_id || "",
        cuit: g.cuit || "", periodo_tipo: g.periodo_tipo || "mensual", quincena: g.quincena || null,
        // El id de cada cheque viaja de ida y vuelta: así el backend sabe cuál
        // actualizar (conservando si ya estaba pagado), cuál crear y cuál borrar.
        cheques: (g.cheques || []).map((c) => ({
          id: c.id,
          numero: c.numero || "", banco: c.banco || "", cuenta_bancaria_id: c.cuenta_bancaria_id || null,
          origen: c.origen || "propio", librador: c.librador || "", librador_cuit: c.librador_cuit || "",
          cuenta_relacionada_id: c.cuenta_relacionada_id || null,
          estado: c.estado, reemplazado_por_id: c.reemplazado_por_id,
          fecha_vencimiento: c.fecha_vencimiento || "", importe: c.importe || "",
          // Lo que no se ve en el formulario también viaja: guardar sin
          // mandarlo dejaba el cheque sin fecha de débito (07/12/2026).
          fecha_emision: c.fecha_emision || null, fecha_pago: c.fecha_pago || null, beneficiario: c.beneficiario || null,
          tipo_cambio: c.tipo_cambio ? Number(c.tipo_cambio) : "",
          observaciones: c.observaciones || "",
          // Los que pagan además otros gastos traen lo que dice el papel.
          paga_otros: Number(c.importe_papel) > 0, importe_total: c.importe_papel ? Number(c.importe_papel) : "",
        })),
        hay_contado: Number(g.monto_contado) > 0,
        pagos_contado: (g.pagos_contado || []).map((p) => ({
          medio: p.medio, importe: this.aMoneda(p.importe, g), fecha: (p.fecha || "").slice(0, 10), caja_id: p.caja_id || null,
        })),
        pagos_aparte: pagosAparteDe(g, this.aMoneda),
        contado_inicial: sumaAparte((g.pagos_contado || []).map((p) => ({ importe: this.aMoneda(p.importe, g) }))),
        // El id de cada factura viaja de ida y vuelta, como el de los cheques:
        // así el backend sabe cuál actualizar, cuál crear y cuál borrar.
        facturas: (g.facturas || []).map((f) => ({
          id: f.id, clase: f.clase || "factura", nro_comprobante: f.nro_comprobante || "",
          fecha: (f.fecha || "").slice(0, 10), tipo_comprobante: f.tipo_comprobante || "",
          alicuota_iva: f.alicuota_iva ? Number(f.alicuota_iva) : 21, monto_total: f.monto_total ? this.aMoneda(f.monto_total, g) : "",
          no_gravado: Number(f.no_gravado) > 0 ? this.aMoneda(f.no_gravado, g) : "",
          ...this.repartoDeFactura(f, g),
          rubro_flujo_id: f.rubro_flujo_id || "", concepto_id: f.concepto_id || "",
          iva_origen: f.iva_origen || null,
          // La póliza de caución viaja de ida y vuelta (aunque no se muestre).
          poliza_tipo: f.poliza_tipo || "", poliza_numero: f.poliza_numero || "", poliza_endoso: f.poliza_endoso || "",
          poliza_desde: (f.poliza_desde || "").slice(0, 10), poliza_hasta: (f.poliza_hasta || "").slice(0, 10),
          poliza_suma_asegurada: f.poliza_suma_asegurada != null ? Number(f.poliza_suma_asegurada) : "",
        })),
        _id: g.id,
      };
      this.comprobantesExistentes = g.comprobantes || [];
      this.comprobantesNuevos = [];
      this.comprobantesEliminar = [];
      if (this.$refs.comprobantesInput) this.$refs.comprobantesInput.reset();
      this.reconocerYaPagado(this.montoFinal);
      this.editando = true; this.modalAgregar = true;
    },
    // Tildar "Ya está pagado": sin cheques, se propone un pago por el total en
    // la forma de pago elegida, que sigue al total mientras no se lo toque.
    alMarcarPagado() {
      if (!this.form.ya_pagado) {
        this.form.pagos_contado = [];
        this.form.hay_contado = false;
        return;
      }
      // Ya pagado aparte (Registrar pago): no hay nada que marcar. Antes se
      // proponía pagar el total otra vez y el gasto quedaba al doble.
      if (this.pagadoAparte > 0.009 && this.faltaConAparte <= 0.009 && !this.form.pagos_contado.length && !pagaConCheques(this.form.forma_pago)) {
        this.form.ya_pagado = false;
        this.toast.info(`Este gasto ya está pagado: tiene $${this.fmtIva(this.pagadoAparte)} pagados aparte: ${this.textoAparte}. ` +
          "Para cambiar cómo se pagó, borrá ese pago en 💳 Pagos del gasto y después marcá «Ya está pagado».", { timeout: 12000 });
        return;
      }
      this.form.hay_contado = true;
      if (!this.form.pagos_contado.length && !pagaConCheques(this.form.forma_pago)) {
        // Con algo pagado aparte se propone lo que falta, y no sigue al total.
        const propuesto = this.pagadoAparte > 0.009 ? this.faltaConAparte : this.montoFinal;
        this.form.pagos_contado.push({
          // Nunca un pago negativo: con una nota de crédito que pasa la factura no hay nada que pagar.
          medio: this.form.forma_pago, importe: propuesto > 0 ? propuesto : "", fecha: this.form.fecha || hoyArgentina(), auto: !(this.pagadoAparte > 0.009),
        });
      }
    },
    medioDeParte, ponerMedio, cajasDePartes, textoCaja,
    // Otro pago: por lo que falta.
    agregarPago(medio) {
      this.form.hay_contado = true;
      for (const p of this.form.pagos_contado) p.auto = false;
      const falta = this.faltaConAparte > 0 ? Math.round(this.faltaConAparte * 100) / 100 : "";
      const parte = { importe: falta, fecha: this.form.fecha || hoyArgentina(), auto: false };
      ponerMedio(parte, medio);
      this.form.pagos_contado.push(parte);
    },
    quitarPago(i) {
      this.form.pagos_contado.splice(i, 1);
      if (!this.form.pagos_contado.length && !pagaConCheques(this.form.forma_pago)) {
        this.form.ya_pagado = false;
        this.form.hay_contado = false;
      }
    },
    // Un cheque en el pago: el gasto pasa a pagarse con cheques (echeq o
    // físico) y el cheque se carga en su sección, por lo que falta. Lo pagado
    // en el momento se queda como parte del pago.
    pagarConCheque(tipo) {
      for (const p of this.form.pagos_contado) p.auto = false;
      const falta = this.faltaConAparte;
      if (!pagaConCheques(this.form.forma_pago)) this.form.forma_pago = tipo;
      else if (this.form.forma_pago !== tipo && this.form.cheques.length) {
        this.toast.info(`Los cheques de este gasto son ${this.form.forma_pago === "echeq" ? "echeqs" : "físicos"}: se agrega uno igual.`);
      } else this.form.forma_pago = tipo;
      this.form.hay_contado = this.form.pagos_contado.length > 0;
      this.agregarCheque();
      const nuevo = this.form.cheques[this.form.cheques.length - 1];
      if (falta > 0 && nuevo) {
        nuevo.importe = this.enDolares ? Math.round(falta * (Number(this.form.tipo_cambio) || 0) * 100) / 100 : Math.round(falta * 100) / 100;
      }
      this.toast.info("Completá el cheque en la sección Cheques (número, banco y vencimiento).");
    },
    // El pago propuesto sigue al total mientras nadie lo toque.
    seguirAlTotal(total) {
      if (!this.form.ya_pagado || pagaConCheques(this.form.forma_pago)) return;
      const pc = this.form.pagos_contado;
      if (pc.length === 1 && pc[0].auto) pc[0].importe = total > 0 ? total : "";
    },
    // Lo pagado en el momento que va al servidor (en pesos).
    contadoParaEnviar() {
      if (!(this.form.ya_pagado || this.form.hay_contado)) return [];
      if (this.form.pagado_por_caja_id) return [];
      return (this.form.pagos_contado || [])
        .filter((p) => Number(p.importe) > 0)
        .map((p) => ({ medio: p.medio, fecha: p.fecha || this.form.fecha, importe: this.aPesos(p.importe), caja_id: p.caja_id || null }));
    },
    // Al editar: si el gasto tiene pagos hechos en la carga, se muestra "Ya
    // está pagado" con ellos. Uno solo por el total, con la forma de pago del
    // gasto, vuelve a seguir al total.
    reconocerYaPagado(total) {
      const pc = this.form.pagos_contado || [];
      if (!pc.length || this.sueldoPropio) return;
      this.form.ya_pagado = true;
      this.form.hay_contado = true;
      if (pc.length === 1 && pc[0].medio === this.form.forma_pago && !pagaConCheques(this.form.forma_pago)
          && Math.abs(Number(pc[0].importe) - Number(total)) <= 0.01) pc[0].auto = true;
    },
    onCambiaContado() {
      if (!this.form.hay_contado) this.form.pagos_contado = [];
      else if (!this.form.pagos_contado.length) this.agregarContado();
    },
    agregarContado() {
      this.form.pagos_contado.push({ medio: "transferencia", importe: "", fecha: this.form.fecha || hoyArgentina() });
    },
    quitarContado(i) {
      this.form.pagos_contado.splice(i, 1);
      if (!this.form.pagos_contado.length) this.form.hay_contado = false;
    },
    // El neto y el IVA de una factura, como los va a calcular el servidor.
    desgloseDe(f) { return desglosarIva(f.monto_total, f.tipo_comprobante || null, f.alicuota_iva, f.no_gravado); },
    signo(f) { return f.clase === "nota_credito" ? -1 : 1; },
    // En casa central lo que no va a una obra queda en la oficina.
    facturaALaOficina(f) {
      if (!this.form.reparto_multiple) return false;
      if (this.esCaucion && !f.repartida) return f.destino === "oficina";
      return f.repartida ? (f.partes || []).some((pt) => !pt.destino) : !f.destino;
    },
    rubroDeFactura(f) { return this.catalogo.find((r) => r.id === Number(f.rubro_flujo_id)) || null; },
    agregarFactura() {
      if (this.esCaucion) return this.agregarFacturaDePoliza();
      this.form.facturas.push({
        clase: "factura", nro_comprobante: "", fecha: this.form.fecha || hoyArgentina(),
        tipo_comprobante: "", alicuota_iva: 21, no_gravado: "", monto_total: "",
        destino: "", repartida: false, partes: [], rubro_flujo_id: "", concepto_id: "",
      });
    },
    // Una factura más del lote de caución: la fecha, el tipo (A) y la alícuota
    // de la anterior, que en un lote son casi siempre los mismos.
    agregarFacturaDePoliza() {
      const ant = this.form.facturas[this.form.facturas.length - 1];
      this.form.facturas.push({
        clase: "factura", nro_comprobante: "", fecha: ant?.fecha || this.form.fecha || hoyArgentina(),
        tipo_comprobante: ant?.tipo_comprobante ?? "A", alicuota_iva: ant?.alicuota_iva || 21, no_gravado: "", monto_total: "",
        destino: "", repartida: false, partes: [], rubro_flujo_id: "", concepto_id: "",
        ...polizaVacia(),
      });
    },
    // El formulario en modo caución (se puede llamar más de una vez).
    prepararCaucion() {
      if (!this.modalAgregar) return;
      this.cargarPolizasConocidas();
      if (!this.form.reparto_multiple) this.form.reparto_multiple = true;
      for (const f of this.form.facturas) {
        for (const [k, val] of Object.entries(polizaVacia())) if (f[k] === undefined) f[k] = val;
        // Una ya guardada sin obra está en la oficina: se muestra así, no como "sin elegir".
        if (f.id && !f.destino && !f.repartida) f.destino = "oficina";
      }
      // Un lote nuevo, o un pago que vino de Seguros a que le carguen sus facturas.
      if ((!this.editando || this.form.caucion || this.pasaACaucion) && !this.form.facturas.length) {
        this.agregarFacturaDePoliza();
        // El pago ya tiene su importe: la primera factura arranca con él (si son varias, se corrige).
        const f = this.form.facturas[0];
        if (this.pasaACaucion && f && Number(this.form.monto) > 0) Object.assign(f, { monto_total: this.form.monto, propuesta: true });
      }
    },
    async cargarPolizasConocidas() {
      if (this.polizasConocidas) return;
      try {
        const { data } = await api.get("/seguros/polizas");
        this.polizasConocidas = data.polizas || [];
      } catch { this.polizasConocidas = []; }
    },
    polizaConocida(f) {
      const n = normalizarNumeroPoliza(f.poliza_numero);
      return n ? this.polizasPorNumero.get(n) || null : null;
    },
    // Al escribir el número de una póliza que ya se facturó: lo que falte se
    // completa con lo de la última factura (tipo, obra, suma asegurada), con el
    // endoso siguiente y la vigencia que sigue. Lo que ya se escribió no se pisa.
    completarPoliza(f) {
      const p = this.polizaConocida(f);
      if (!p) return;
      if (!f.poliza_tipo) f.poliza_tipo = p.tipo || "";
      if (!f.destino && !f.repartida) f.destino = p.obra_id || (p.en_oficina ? "oficina" : "");
      if (f.poliza_suma_asegurada === "" || f.poliza_suma_asegurada == null) f.poliza_suma_asegurada = p.suma_asegurada ?? "";
      if (!f.poliza_endoso) f.poliza_endoso = endosoSiguiente(p.ultimo_endoso);
      if (!f.poliza_desde && !f.poliza_hasta) {
        const v = vigenciaSiguiente(p.desde, p.hasta);
        f.poliza_desde = v.desde;
        f.poliza_hasta = v.hasta;
      }
    },
    // Antes de guardar un lote: cada factura con su tipo de póliza y su número.
    // Corregir un pago viejo de caución sin pólizas cargadas no lo exige.
    problemaDelLote() {
      if (!this.esCaucion) return null;
      const exige = this.form.caucion || this.pasaACaucion || !this.editando || this.form.facturas.some((f) => f.poliza_tipo || String(f.poliza_numero || "").trim());
      if (!exige) return null;
      if (!this.form.facturas.length) return "Cargá las facturas del lote: una por póliza.";
      for (const [i, f] of this.form.facturas.entries()) {
        const rotulo = f.nro_comprobante ? `La factura N° ${f.nro_comprobante}` : `La factura ${i + 1}`;
        if (!f.repartida && !f.destino) return `${rotulo}: elegí la obra (o la oficina, si es la oferta de una licitación sin obra).`;
        if (!f.poliza_tipo) return `${rotulo}: elegí el tipo de póliza.`;
        if (!String(f.poliza_numero || "").trim()) return `${rotulo}: falta el número de póliza.`;
        if (f.poliza_desde && f.poliza_hasta && f.poliza_hasta < f.poliza_desde) return `${rotulo}: la vigencia termina antes de empezar.`;
      }
      return null;
    },
    nombreTipoPoliza,
    // Al tildar "una parte va a obras" sin facturas cargadas, la primera se
    // arma con lo que ya se escribió arriba (número, monto, tipo).
    alCambiarReparto() {
      if (!this.form.reparto_multiple || this.form.facturas.length) return;
      this.form.facturas.push({
        clase: "factura", nro_comprobante: this.form.nro_comprobante || "", fecha: this.form.fecha || hoyArgentina(),
        tipo_comprobante: this.form.tipo_comprobante || "", alicuota_iva: this.form.alicuota_iva || 21,
        no_gravado: this.form.no_gravado || "", monto_total: this.form.monto || "",
        destino: "", repartida: false, partes: [],
      });
      this.form.nro_comprobante = "";
    },
    // Partir una factura: arranca con casa central por el total y una obra vacía.
    alRepartirFactura(f) {
      if (f.repartida && !f.partes.length) {
        f.partes = [{ destino: "", importe: f.monto_total || "" }, { destino: this.obrasActivas[0]?.id || "", importe: "" }];
      }
    },
    sumaPartes(f) { return (f.partes || []).reduce((s, p) => s + Number(p.importe || 0), 0); },
    faltaEnFactura(f) { return Math.round((Number(f.monto_total || 0) - this.sumaPartes(f)) * 100) / 100; },
    // El reparto, antes de mandarlo: las partes tienen que dar la factura.
    problemaDelReparto() {
      if (!this.form.reparto_multiple) return null;
      if (!this.form.facturas.length) return "Para asignar una parte a obras hay que cargar las facturas del gasto.";
      for (const [i, f] of this.form.facturas.entries()) {
        if (!f.repartida) continue;
        const rotulo = f.nro_comprobante ? `la factura N° ${f.nro_comprobante}` : `la factura ${i + 1}`;
        if ((f.partes || []).length < 2) return `${rotulo} está marcada como partida pero tiene una sola parte.`;
        if (Math.abs(this.faltaEnFactura(f)) > 0.009) return `En ${rotulo} las partes no dan el importe de la factura.`;
      }
      return null;
    },
    quitarFactura(i) { this.form.facturas.splice(i, 1); },
    // En dólares: el formulario muestra dólares y al servidor van pesos.
    aPesos(v) {
      if (!this.enDolares || v === "" || v === null || v === undefined) return v;
      return Math.round(Number(v) * Number(this.form.tipo_cambio || 0) * 100) / 100;
    },
    aMoneda(v, g) {
      if ((g?.moneda || "ARS") !== "USD" || !(Number(g.tipo_cambio) > 0) || v === null || v === undefined || v === "") return v;
      return Math.round((Number(v) / Number(g.tipo_cambio)) * 100) / 100;
    },
    // El destino de la pantalla (id de obra, "oficina", "socio:3" o vacío) → lo que espera el servidor.
    destinoAdminAlServidor(destino) {
      const d = String(destino ?? "");
      if (d.startsWith("socio:")) return { obra_id: null, socio_id: Number(d.slice(6)) };
      return { obra_id: d === "oficina" || !d ? null : destino };
    },
    repartoDeFactura(f, g) {
      const filas = (g.reparto || []).filter((x) => Number(x.factura_gasto_id) === Number(f.id));
      // Entera a un socio (el material que se llevó él).
      if (f.socio_id) return { destino: `socio:${f.socio_id}`, repartida: false, partes: [] };
      if (f.obra_id || !filas.length) return { destino: f.obra_id || "", repartida: false, partes: [] };
      // La nota de crédito se guarda en negativo (resta a la obra); en la
      // pantalla se muestra y se carga en positivo.
      const partes = filas.map((x) => ({ destino: x.socio_id ? `socio:${x.socio_id}` : x.obra_id, importe: this.aMoneda(Math.abs(Number(x.importe)), g) }));
      const estructura = Math.round((Number(f.monto_total) - filas.reduce((s, x) => s + Math.abs(Number(x.importe)), 0)) * 100) / 100;
      if (estructura > 0.009) partes.unshift({ destino: "", importe: this.aMoneda(estructura, g) });
      return { destino: "", repartida: true, partes };
    },
    tcDe(ch) { return Number(ch.tipo_cambio) > 0 ? Number(ch.tipo_cambio) : Number(this.form.tipo_cambio) || 0; },
    // Lo que la IA leyó de la factura, al formulario. Apenas se lee, completa
    // solo lo vacío; con "Volver a completar", todo. Ver utils/lecturaFactura.js.
    usarLectura(l, { automatico = false } = {}) {
      const { cambios, variasAlicuotas } = aplicarLectura(this.form, l, {
        automatico, campoMonto: "monto", agregarFactura: () => this.agregarFactura(), noGravadoEnFactura: false,
      });
      if (variasAlicuotas) this.toast.warning("La factura tiene IVA a más de una alícuota: el sistema usa una por factura. Revisá el IVA (o cargá una factura por alícuota).");
      else if (cambios) this.toast.success(`🤖 Se completaron ${cambios} dato(s) con la factura: revisalos antes de guardar.`);
      else if (!automatico) this.toast.info("El formulario ya tenía lo mismo que la factura.");
    },
    // Al marcar que el cheque paga otros gastos, el papel arranca en lo que ya
    // estaba escrito como importe: es lo más común (se tipeó el del papel).
    alMarcarPagaOtros(ch) {
      if (ch.paga_otros && !ch.importe_total) ch.importe_total = ch.importe;
    },
    agregarCheque() {
      this.form.cheques.push({ origen: "propio", librador: "", cuenta_relacionada_id: null, numero: "", banco: "", cuenta_bancaria_id: null, fecha_vencimiento: "", importe: "", observaciones: "", beneficiario: "", fecha_emision: "" });
    },
    quitarCheque(idx) {
      this.form.cheques.splice(idx, 1);
    },
    // Los cheques emitidos antes de que llegara la factura (sin gasto). Los
    // dos tipos: antes solo los de la forma de pago del gasto, y los echeqs no
    // aparecían en un gasto cargado "con cheque", que es como los carga la
    // contadora de MDF (30/11/2026).
    async buscarChequesSueltos() {
      try {
        const { data } = await api.get("/cheques", { params: { sin_gasto: true } });
        const usados = new Set(this.form.cheques.map((c) => Number(c.vincular_cheque_id)).filter(Boolean));
        this.chequesSueltos = (data.cheques || []).filter((c) => !usados.has(c.id) && !["anulado", "rechazado"].includes(c.estado));
      } catch { this.chequesSueltos = []; }
    },
    usarChequeSuelto(id) {
      const c = (this.chequesSueltos || []).find((x) => x.id === Number(id));
      if (!c) return;
      this.form.cheques.push({
        vincular_cheque_id: c.id, origen: "propio", numero: c.numero, banco: c.banco || "",
        cuenta_bancaria_id: c.cuenta_bancaria_id || null, importe: Number(c.importe), libre: Number(c.importe),
        fecha_emision: String(c.fecha_emision || "").slice(0, 10), fecha_vencimiento: String(c.fecha_vencimiento).slice(0, 10),
        beneficiario: c.beneficiario || "", librador: "", librador_cuit: "", cuenta_relacionada_id: null, reemplaza_a_id: null,
      });
      this.chequesSueltos = this.chequesSueltos.filter((x) => x.id !== c.id);
    },

    async cargarGastos() {
      try {
        const params = {};
        // Por número se busca ese gasto y nada más: con las fechas puestas no aparecería.
        const numero = leerNumeroGasto(this.filtroNumero);
        if (numero) {
          const { data } = numero.origen === "obra" ? { data: [] } : await api.get("/gastos-admin", { params: { id: numero.id } });
          this.gastos = data;
          return;
        }
        if (this.filtroDesde) params.fecha_desde = this.filtroDesde;
        if (this.filtroHasta) params.fecha_hasta = this.filtroHasta;
        if (this.filtroPeriodo) params.periodo = this.filtroPeriodo;
        if (this.filtroProveedor) params.proveedor = this.filtroProveedor;
        if (this.filtroComprobante) params.nro_comprobante = this.filtroComprobante;
        if (this.filtroCategoria) params.categoria = this.filtroCategoria;
        if (this.filtroRubro) params.rubro_flujo_id = this.filtroRubro;
        const r = await api.get("/gastos-admin", { params });
        this.gastos = r.data;
      } catch { this.gastos = []; }
    },
    // Va como FormData porque puede llevar comprobantes adjuntos.
    construirFormData(permitirDuplicado) {
      const fd = new FormData();
      fd.append("fecha", this.form.fecha);
      fd.append("descripcion", this.form.descripcion);
      fd.append("proveedor", this.form.proveedor || "");
      // El CUIT va siempre: en sueldos es el del empleado, en el resto el del proveedor.
      fd.append("cuit", this.form.cuit || "");
      fd.append("nro_comprobante", this.form.nro_comprobante || "");
      fd.append("categoria", this.form.categoria || "");
      fd.append("rubro_flujo_id", this.form.rubro_flujo_id || "");
      fd.append("concepto_id", this.rubroElegido?.conceptos?.length ? (this.form.concepto_id || "") : "");
      fd.append("bien_uso_id", this.pide.bien ? (this.form.bien_uso_id || "") : "");
      fd.append("pagado_por_socio_id", pagaConCheques(this.form.forma_pago) ? "" : (this.form.pagado_por_socio_id || ""));
      // Lo pagó otra empresa: el servidor deja el pago y la deuda con ella.
      fd.append("pagado_por_cuenta_id", pagaConCheques(this.form.forma_pago) ? "" : (this.form.pagado_por_cuenta_id || ""));
      // Se pagó desde la caja de un socio: el servidor deja el pago desde esa caja.
      fd.append("pagado_por_caja_id", pagaConCheques(this.form.forma_pago) ? "" : (this.form.pagado_por_caja_id || ""));
      fd.append("rendicion_id", this.pideRendicion ? (this.form.rendicion_id || "") : "");
      // En dólares, todo va en pesos al cambio del gasto (utils/moneda.js).
      fd.append("moneda", this.form.moneda || "ARS");
      fd.append("tipo_cambio", this.enDolares ? (this.form.tipo_cambio || "") : "");
      fd.append("monto", this.aPesos(this.montoFinal));
      // Las facturas van siempre (aunque sea una lista vacía) para que sacar la
      // última también se guarde.
      fd.append("reparto_multiple", this.form.reparto_multiple ? "true" : "false");
      if (!this.editando && this.form.reparto_pendiente) fd.append("reparto_pendiente", "true");
      fd.append("facturas", JSON.stringify((this.form.facturas || []).map((original) => {
        const f = this.enDolares
          ? { ...original, monto_total: this.aPesos(original.monto_total), no_gravado: original.no_gravado === "" ? "" : this.aPesos(original.no_gravado) }
          : original;
        const { destino, repartida, partes, ...resto } = f;
        if (!this.form.reparto_multiple) return resto;
        // Casa central es "sin obra": lo que no va a una obra se prorratea. Lo
        // que se llevó un socio ("socio:3") es un retiro suyo.
        return repartida
          ? { ...resto, partes: (partes || []).map((pt) => ({ ...this.destinoAdminAlServidor(pt.destino), importe: this.aPesos(pt.importe) })) }
          : { ...resto, ...this.destinoAdminAlServidor(destino) };
      })));
      fd.append("forma_pago", this.form.forma_pago);
      fd.append("periodo", this.form.periodo || "");
      fd.append("periodo_tipo", this.esPersonal ? (this.form.periodo_tipo || "") : "");
      fd.append("quincena", this.esPersonal && this.form.periodo_tipo === "quincenal" ? (this.form.quincena || "") : "");
      fd.append("tipo_comprobante", this.form.tipo_comprobante || "");
      fd.append("alicuota_iva", this.form.alicuota_iva || "");
      // Vacío = cero: el servidor lo toma como que todo lleva IVA.
      fd.append("no_gravado", this.form.no_gravado ? this.aPesos(this.form.no_gravado) : "");
      fd.append("cheques", JSON.stringify((this.form.cheques || []).map((ch) => ({ ...ch, importe_total: ch.paga_otros ? ch.importe_total : null, tipo_cambio: this.enDolares ? (this.tcDe(ch) || null) : null }))));
      // Lo pagado en el momento. Va siempre (aunque sea una lista vacía) para
      // que sacar la última parte también se guarde.
      fd.append("pagos_contado", JSON.stringify(this.contadoParaEnviar()));
      // Va aunque la pantalla no vea que se pasa: lo pagado desde Registrar
      // pago lo sabe el servidor (una póliza pagada y anulada después).
      fd.append("saldo_a_favor", this.form.saldo_a_favor ? "true" : "false");
      if (permitirDuplicado) fd.append("permitir_duplicado", "true");
      agregarComprobantesAFormData(fd, this.comprobantesNuevos, this.comprobantesEliminar);
      return fd;
    },

    async enviar(permitirDuplicado) {
      const fd = this.construirFormData(permitirDuplicado);
      const headers = { "Content-Type": "multipart/form-data" };
      if (this.editando) {
        const { data } = await api.put(`/gastos-admin/${this.form._id}`, fd, { headers });
        this.toast.success("Gasto actualizado");
        // Pasó a otra categoría: deja de verse en esta lista, y se avisa dónde está.
        const cat = this.rubroElegido?.categoria;
        if (cat && !this.categoriasCatalogo.includes(cat)) {
          this.toast.info(`Ahora está en ${NOMBRE_CATEGORIA_CATALOGO[cat] || cat}.`);
        }
        return data;
      }
      const { data } = await api.post("/gastos-admin", fd, { headers });
      this.toast.success(`Gasto registrado: ${numeroGasto("admin", data.id)}`);
      return data;
    },

    async guardarSocio(permitirDuplicado = false) {
      if (!this.form.socio_id) return this.toast.warning("Elegí el socio");
      this.loading = true;
      try {
        await api.post("/socios/movimientos", {
          socio_id: this.form.socio_id, fecha: this.form.fecha, importe: this.form.monto,
          forma: this.form.forma_pago || "transferencia", descripcion: this.form.descripcion || null,
          rubro_flujo_id: this.form.rubro_flujo_id, concepto_id: this.form.concepto_id || null,
          cheque: this.form.chequeSocio, permitir_duplicado: permitirDuplicado,
          caja_id: this.retiroConCaja ? (this.form.socio_caja_id || null) : null,
        });
        this.toast.success(`${this.textoSocio} registrado en la cuenta del socio`);
        this.cerrarModal();
      } catch (err) {
        if (err.response?.data?.codigo === "CHEQUE_DUPLICADO" && confirm(err.response.data.message)) {
          this.loading = false;
          return await this.guardarSocio(true);
        }
        this.toast.error(err.response?.data?.message || "Error al guardar");
      } finally { this.loading = false; }
    },
    async guardar() {
      if (this.esSocio) return this.guardarSocio();
      if (!this.form.rubro_flujo_id && this.catalogo.length) return this.toast.warning("Elegí el rubro");
      if (this.pideRendicion && this.rendicionRequerida && !this.form.rendicion_id) {
        return this.toast.warning("Elegí la rendición de caja del socio, o creá una nueva");
      }
      if (this.enDolares && !(Number(this.form.tipo_cambio) > 0)) {
        return this.toast.warning("Un gasto en dólares necesita el tipo de cambio");
      }
      const problemaReparto = this.problemaDelReparto();
      if (problemaReparto) return this.toast.warning(problemaReparto);
      const problemaLote = this.problemaDelLote();
      if (problemaLote) return this.toast.warning(problemaLote);
      if (pagaConCheques(this.form.forma_pago) && !this.editando && this.form.cheques.length === 0) {
        this.toast.warning(`Agregá al menos un cheque para pago con ${labelPago(this.form.forma_pago)}`);
        return;
      }
      if (this.form.hay_contado && (this.form.pagos_contado || []).some((p) => !(Number(p.importe) > 0))) {
        return this.toast.warning("Poné el importe de cada pago hecho en el momento, o sacá el que sobra");
      }
      if (this.pagaDosVeces) {
        this.toast.warning(mensajePagaDosVeces(this.form.pagos_aparte, this.fmtIva), { timeout: 15000 });
        return;
      }
      if (this.pagadoDeMas > 0.009 && !this.form.saldo_a_favor) {
        return this.toast.warning(
          `Lo pagado pasa el gasto por $${this.fmtIva(this.pagadoDeMas)}: marcá que la diferencia queda a favor ` +
          "con el proveedor, o corregí los importes."
        );
      }
      if (this.pagadoDeMas > 0.009 && !String(this.form.proveedor || "").trim() && !String(this.form.cuit || "").trim()) {
        return this.toast.warning("Para dejar la diferencia a favor hace falta el proveedor.");
      }
      this.loading = true;
      try {
        let data;
        const ok = await guardarConConfirmaciones({
          enviar: async (permitir) => { data = await this.enviar(permitir); },
          cheques: this.form.cheques,
          onPagaDeMas: () => { this.form.saldo_a_favor = true; },
        });
        if (!ok) return;
        // El backend avisa cuando el gasto no le cae a ninguna obra.
        if (data?.advertencia) this.toast.warning(data.advertencia, { timeout: 8000 });
        this.cerrarModal(); this.cargarGastos();
      } catch (err) { this.toast.error(err.response?.data?.message || "Error al guardar");
      } finally { this.loading = false; }
    },
    async eliminarGasto(id) {
      if (!confirm("¿Eliminar este gasto administrativo?")) return;
      try { await api.delete(`/gastos-admin/${id}`); this.toast.success("Eliminado"); this.cargarGastos(); }
      catch (e) { this.toast.error(e.response?.data?.message || "Error al eliminar"); }
    },
  },
  async mounted() {
    try { this.catalogo = await cargarCatalogo(); } catch { this.catalogo = []; }
    cargarCuentasBancarias().then((c) => { this.cuentas = c; }).catch(() => {});
    cargarProveedores().then((l) => { this.proveedores = l; }).catch(() => {});
    cargarBancos().then((l) => { this.bancos = l; }).catch(() => {});
    api.get("/cuentas-relacionadas").then(({ data }) => {
      this.cuentasRelacionadas = (data.cuentas || []).filter((c) => c.activo !== false);
    }).catch(() => {});
    api.get("/inversiones/bienes", { params: { estado: "activo" } }).then(({ data }) => { this.bienes = data.bienes || []; }).catch(() => {});
    api.get("/socios").then(({ data }) => { this.socios = (data.socios || []).filter((s) => s.activo); }).catch(() => {});
    api.get("/cajas").then(({ data }) => { this.cajas = data.cajas || []; }).catch(() => {});
    api.get("/obras").then(({ data }) => { this.obras = Array.isArray(data) ? data : (data.obras || []); }).catch(() => {});
    await this.cargarGastos();
    // Llegó desde el menú Gastos: abrir directamente el alta o el gasto a editar.
    const q = this.$route.query;
    if (q.editar) {
      const g = this.gastos.find((x) => x.id === Number(q.editar));
      if (g) {
        this.editarGasto(g);
        // Desde Pólizas de caución, "Cargar sus facturas": el pago se completa factura por factura.
        if (q.caucion) this.form.caucion = true;
      } else this.toast.error("No se encontró el gasto a editar");
    } else if (q.nuevo) {
      this.form.categoria = q.categoria || (this.opcionesCategoria.length === 1 ? this.opcionesCategoria[0].valor : "");
      // Desde la conciliación ("Cargar"): viene con lo que dice el banco. Salió
      // plata ese día, así que queda tildado "Ya está pagado" con esa fecha; la
      // contadora lo revisa y lo guarda.
      if (q.fecha) this.form.fecha = String(q.fecha).slice(0, 10);
      if (q.monto) this.form.monto = Number(q.monto);
      if (q.descripcion) this.form.descripcion = String(q.descripcion);
      if (q.proveedor) this.form.proveedor = String(q.proveedor);
      if (q.cuit) this.form.cuit = formatoCuit(String(q.cuit));
      if (q.forma_pago) this.form.forma_pago = String(q.forma_pago);
      if (q.rubro) {
        const r = this.catalogo.find((x) => String(x.nombre).trim().toLowerCase() === String(q.rubro).trim().toLowerCase());
        if (r) this.form.rubro_flujo_id = r.id;
      }
      if (q.rubro_id && this.catalogo.some((x) => x.id === Number(q.rubro_id))) this.form.rubro_flujo_id = Number(q.rubro_id);
      // Desde Gastos → Seguros: el pago se reparte entre las obras después.
      if (q.reparto_pendiente) this.form.reparto_pendiente = true;
      // Desde la nómina del mes de Seguros: el mes que cubre el pago.
      if (/^\d{4}-\d{2}$/.test(String(q.periodo || ""))) this.form.periodo = String(q.periodo);
      // Desde Pólizas de caución: un lote de facturas, cada una con su póliza y su obra.
      if (q.caucion) this.form.caucion = true;
      this.modalAgregar = true;
      if (q.fecha && q.monto) {
        await this.$nextTick();
        if (!this.sueldoPropio && !pagaConCheques(this.form.forma_pago)) { this.form.ya_pagado = true; this.alMarcarPagado(); }
      }
    }
  },
};
</script>

<style scoped>
/* La póliza de una factura de caución (03/12/2026). */
.poliza-box { flex: 1 0 100%; display: flex; flex-wrap: wrap; gap: 8px 10px; padding: 8px 10px; border-radius: 8px; background: rgba(124, 58, 237, 0.06); border: 1px dashed rgba(124, 58, 237, 0.35); }
.poliza-conocida { flex: 1 0 100%; font-size: 0.78rem; color: #6d28d9; }
.poliza-resumen { margin-top: 8px; font-size: 0.84rem; color: var(--color-text); }
.lote-cab { flex: 1 0 100%; display: flex; flex-wrap: wrap; gap: 8px 10px; align-items: flex-end; padding-bottom: 8px; border-bottom: 1px solid rgba(124, 58, 237, 0.25); }
.lote-cab > b { flex: 1 0 100%; color: #6d28d9; font-size: 0.92rem; }
.falta-elegir { border-color: #d97706 !important; }
.lote-obra { display: block; padding: 2px 0 0 10px; }
.lote-obra small { color: var(--color-text-muted); }
.a-favor { display: block; font-size: 0.74rem; color: #1d4ed8; font-weight: 600; }
.usar-emitido { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 4px 0 12px; font-size: 0.85rem; }
.usar-emitido select { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; max-width: 100%; }
.ya-emitido { flex: 1 0 100%; font-size: 0.8rem; font-weight: 700; color: #047857; background: rgba(16,185,129,0.1); border-radius: 6px; padding: 4px 8px; }
.composicion { display: block; font-size: 0.74rem; color: #b91c1c; font-weight: 600; }
.ya-pagado { margin-top: 14px; padding: 10px 12px; border-radius: 8px; background: rgba(42,120,214,0.08); }
.ya-pagado .contado-check { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 0.88rem; cursor: pointer; }
.ya-pagado .contado-check input { width: auto; }
.ya-pagado-fecha { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; font-size: 0.84rem; }
.ya-pagado-fecha input { max-width: 170px; }
.ya-pagado small, .ya-pagado-fecha small { display: block; flex-basis: 100%; font-size: 0.78rem; color: var(--color-text-muted); margin-top: 4px; }
.pago-fila { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 8px; }
.pago-fila select { flex: 1 1 150px; }
.pago-fila input[type="date"] { flex: 0 1 150px; }
.pago-fila input[type="number"] { flex: 1 1 120px; }
.pago-cheques { margin-top: 8px; font-size: 0.82rem; color: #1e3a5f; }
.pago-botones { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 8px; }
.pago-botones .link-contado { background: none; border: none; padding: 0; cursor: pointer; color: var(--color-accent); font-size: 0.8rem; font-weight: 700; }
.pago-total { margin-top: 8px; font-size: 0.85rem; font-weight: 700; color: var(--color-accent); }
.pago-total .falta { color: #92400e; font-weight: 600; }
.pago-total .pasa { color: #b91c1c; font-weight: 600; }
.saldo-a-favor { margin-top: 12px; padding: 10px 12px; border-radius: 8px; background: rgba(16,185,129,0.1); border: 1px solid rgba(16,185,129,0.35); font-size: 0.87rem; }
.saldo-a-favor label { display: flex; gap: 8px; align-items: flex-start; font-weight: 600; cursor: pointer; }
.saldo-a-favor small { display: block; margin-top: 4px; color: var(--color-text-muted, #64748b); }
.tilde-reparto { display: flex; align-items: center; gap: 8px; margin: 8px 0 4px; font-weight: 700; font-size: 0.85rem; cursor: pointer; }
.tilde-reparto input, .tilde-parte input { width: auto; }
.tilde-parte { display: flex; align-items: center; gap: 6px; font-size: 0.8rem; cursor: pointer; }
.partes-box { background: rgba(42,120,214,0.06); border-radius: 8px; padding: 8px 10px; }
.parte-fila { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; flex-wrap: wrap; }
.parte-fila select { flex: 2 1 200px; }
.parte-fila input { flex: 1 1 120px; }
.link-parte { background: none; border: none; padding: 0; cursor: pointer; color: var(--color-accent); font-size: 0.8rem; font-weight: 700; margin-right: 12px; }
.partes-box small { display: block; margin-top: 4px; font-size: 0.78rem; }
.pago-aparte { margin: 6px 0 0; font-size: 0.8rem; color: #1e3a5f; }
.ya-pagado-nota { margin: 12px 0 0; font-size: 0.8rem; color: var(--color-text-muted); }

.num-gasto { white-space: nowrap; font-weight: 700; }
.sub { font-size: 0.78rem; color: var(--color-text-muted); }
.factura-row {
  display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end;
  margin-top: 10px; padding: 10px; border-radius: 10px; background: var(--color-surface-2);
}
.factura-row.nota-credito { border-left: 4px solid #dc2626; }
.factura-row.nota-debito { border-left: 4px solid #d97706; }
.btn-sm-delete {
  padding: 8px 10px; background: rgba(220,38,38,0.12); color: #dc2626;
  border: none; border-radius: 8px; cursor: pointer; font-size: 0.85rem; height: 40px;
}
.btn-sm { padding: 5px 8px; border: none; border-radius: 6px; cursor: pointer; font-size: 0.8rem; margin-left: 4px; }
.btn-edit { background: rgba(var(--accent-rgb),0.12); color: var(--color-accent); }
.btn-delete { background: rgba(220,38,38,0.12); color: #dc2626; }
.btn-hist { background: var(--color-surface-2); color: var(--color-text-muted); }
.btn-comprobante { background: rgba(21,128,61,0.12); color: #15803d; text-decoration: none; display: inline-flex; align-items: center; }
.btn-pagar { background: rgba(21,128,61,0.12); color: #15803d; }
.btn-pagar.btn-pagado-ver { background: rgba(100,116,139,0.12); color: #64748b; }
.aviso-destino { font-size: 0.86rem; line-height: 1.5; padding: 10px 12px; border-radius: 8px; background: rgba(14,116,144,0.10); color: var(--color-text); }
.badge-categoria { background: rgba(var(--accent-rgb),0.10); color: var(--color-accent); }
.badge-pagado { background: rgba(21,128,61,0.14); color: #15803d; }
.badge-parcial { background: rgba(180,83,9,0.14); color: #b45309; }
.badge-impago { background: rgba(235,104,52,0.14); color: #c2410c; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb),0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 500px; max-height: 85vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb),0.2); }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 18px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.aviso-seguro { margin: 0; padding: 8px 12px; border-radius: 8px; background: rgba(42,120,214,0.08); font-size: 0.85rem; color: var(--color-text-muted); }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
.paga-otros { flex: 1 0 100%; display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border-radius: 8px; background: #fff7ed; border: 1px dashed #fdba74; font-size: 0.82rem; }
.paga-otros-tilde { display: flex; align-items: center; gap: 8px; font-weight: 600; cursor: pointer; }
.paga-otros-tilde input { width: auto; }
.rubro-factura { flex: 1 0 100%; display: flex; gap: 10px; flex-wrap: wrap; padding: 8px 10px; border-radius: 8px; background: #f0f6ff; border: 1px dashed #93c5fd; }
</style>