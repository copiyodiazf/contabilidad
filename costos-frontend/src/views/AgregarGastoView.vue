<template>
  <div>
    <div class="card">
      <div class="card-title">
        {{ esEdicion ? `✏️ Editar Gasto · ${numeroGasto('obra', gastoId)}` : '➕ Registrar Gasto' }}
      </div>

      <form @submit.prevent="guardar" enctype="multipart/form-data">
        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:16px;">
          <!-- Tipo de gasto -->
          <div class="form-group">
            <label>Tipo de gasto *</label>
            <!-- Si se llegó desde el menú Gastos, la categoría ya está elegida. -->
            <select v-model="form.tipo" required @change="onCambiaTipo" :disabled="tipoFijo">
              <option value="">Seleccioná un tipo</option>
              <option value="mano_obra">👷 Mano de obra directa</option>
              <option value="materiales">🧱 Materiales y suministros de obra</option>
              <option value="equipos">🚜 Equipos y maquinarias</option>
              <option value="gastos_generales">📋 Gastos generales de obra</option>
              <option value="administrativos">🏢 Gastos administrativos y financieros de la obra</option>
              <option value="inversiones">🏗 Inversiones y adquisiciones</option>
            </select>
            <small v-if="form.tipo === 'inversiones'">
              Bien de uso: queda registrado en la obra, pero <strong>no suma a su costo del mes</strong>.
            </small>
            <small v-if="form.tipo === 'administrativos'">
              Gasto administrativo de <strong>esta</strong> obra (gasto de certificado, sellados): va entero a ella, no se prorratea.
            </small>
            <small v-if="form.tipo === 'gastos_generales'">
              Administrativos, pero de <strong>esta</strong> obra: no se reparten entre las demás.
            </small>
          </div>

          <!-- Rubro (la lista la editan las contadoras en Gastos → Rubros y conceptos) -->
          <div class="form-group">
            <label>Rubro{{ rubrosDelTipo.length ? ' *' : '' }}</label>
            <select v-model="form.rubro_flujo_id" :required="rubrosDelTipo.length > 0" :disabled="!form.tipo" @change="onCambiaRubro">
              <option value="">{{ form.tipo ? 'Seleccioná el rubro' : 'Primero elegí el tipo' }}</option>
              <option v-for="r in rubrosDelTipo" :key="r.id" :value="r.id">{{ r.nombre }}</option>
            </select>
            <small v-if="esEdicion && !form.rubro_flujo_id && form.subtipo">Cargado antes del catálogo: "{{ form.subtipo }}".</small>
          </div>

          <!-- Concepto, si el rubro los tiene -->
          <div class="form-group" v-if="rubroElegido?.conceptos?.length" style="grid-column: 1 / -1;">
            <label>Concepto *</label>
            <select v-model="form.concepto_id" required>
              <option value="">Seleccioná el concepto</option>
              <option v-for="c in rubroElegido.conceptos" :key="c.id" :value="c.id">{{ c.nombre }}</option>
            </select>
          </div>

          <!-- Sueldos y jornales: mensual o quincenal, y el mes o la quincena -->
          <div class="form-group" v-if="esPersonal" style="grid-column: 1 / -1;">
            <label>Período de la liquidación</label>
            <PeriodoSueldo v-model="form" />
          </div>

          <!-- Período: el impuesto o el servicio de qué mes -->
          <div class="form-group" v-else-if="pide.periodo">
            <label>Período (mes al que corresponde) *</label>
            <input type="month" v-model="form.periodo" required />
          </div>

          <!-- El vehículo o la máquina -->
          <div class="form-group" v-if="pide.bien">
            <label>Vehículo / máquina</label>
            <select v-model="form.bien_uso_id">
              <option value="">Sin especificar</option>
              <option v-for="b in bienes" :key="b.id" :value="b.id">
                {{ b.descripcion }}{{ b.identificacion ? ` (${b.identificacion})` : '' }}
              </option>
            </select>
            <small v-if="!bienes.length">No hay bienes cargados: se dan de alta en Inversiones → Bienes de uso.</small>
          </div>

          <!-- Fecha (hacia atrás libre; hacia adelante no: evita el dedazo 2062) -->
          <div class="form-group">
            <label>Fecha *</label>
            <input type="date" v-model="form.fecha" :max="hoyMax" required />
          </div>

          <!-- La moneda de la factura: en dólares, los importes se escriben en
               dólares y se guardan en pesos al cambio (utils/moneda.js). -->
          <div class="form-group">
            <label>Moneda</label>
            <MonedaSelector v-model:moneda="form.moneda" v-model:tipo-cambio="form.tipo_cambio" :fecha="form.fecha" :total="enDolares ? totalDelGasto : 0" />
          </div>

          <!-- Forma de pago -->
          <div class="form-group">
            <label>Forma de pago *</label>
            <select v-model="form.forma_pago" required @change="onCambiaPago">
              <option value="">Seleccioná forma de pago</option>
              <option value="efectivo">💵 Efectivo</option>
              <option value="transferencia">🏦 Transferencia bancaria</option>
              <option value="debito_automatico">🔁 Débito automático</option>
              <option value="echeq">📄 Echeq</option>
              <option value="cheque">🧾 Cheque (físico)</option>
            </select>
          </div>

          <!-- Quién lo pagó: si fue un socio de su bolsillo, la empresa le queda debiendo. -->
          <div class="form-group">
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
            <small v-if="pagaConCheques(form.forma_pago)">Con cheques, lo paga la empresa (o un tercero, en cada cheque).</small>
            <small v-else-if="form.pagado_por_socio_id">
              El gasto queda pagado y en <strong>Socios</strong> figura a favor del socio, hasta que se le reintegre.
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
            v-if="pideRendicion"
            v-model="form.rendicion_id"
            :socio-id="form.pagado_por_socio_id"
            :actual="form.rendicion_actual"
            :requerida="rendicionRequerida"
            :fecha="form.fecha"
          />

          <!-- Descripción -->
          <div class="form-group" style="grid-column: 1 / -1;">
            <label>Descripción *</label>
            <textarea v-model="form.descripcion" rows="2" required placeholder="Detalle del gasto..."></textarea>
          </div>

          <!-- Se decide ANTES de cargar la primera factura: si el gasto va a más
               de una obra, cada factura tiene que poder elegir la suya desde
               el primer momento. Estaba debajo del comprobante y la primera
               factura quedaba sin selector. -->
          <div class="form-group" style="grid-column: 1 / -1;" v-if="!esPersonal">
            <label class="tilde-reparto">
              <input type="checkbox" v-model="form.reparto_multiple" @change="alCambiarReparto" />
              <span>Las facturas van a distintos lugares (otras obras, la oficina, otra empresa o un socio)</span>
            </label>
            <small v-if="form.reparto_multiple" style="color: var(--color-text-muted); display:block;">
              Cada factura dice a dónde va: una obra, 🏢 la oficina (se reparte entre las obras, con su propio rubro),
              otra empresa, o 👤 un socio que se llevó ese material (es un retiro suyo, no costo de la empresa).
              Los cheques y el pago no cambian: el costo se reparte, el cheque queda entero.
            </small>
          </div>

          <datalist id="lista-bancos">
            <option v-for="b in bancos" :key="b.id" :value="b.nombre" />
          </datalist>

          <!-- Proveedor -->
          <!-- En sueldos y jornales no hay proveedor ni factura: hay un
               contratista o empleado y su CUIT. -->
          <template v-if="esPersonal">
            <EmpleadoSueldo v-model="form" />
          </template>
          <template v-else>
            <!-- El listado de proveedores es el mismo en MDF y Falube. Al elegir
                 uno se completa el CUIT; uno nuevo con CUIT válido se suma
                 solo al listado cuando se guarda el gasto. -->
            <div class="form-group">
              <label>Proveedor / Empresa</label>
              <input type="text" v-model="form.proveedor" list="lista-proveedores"
                     @change="completarDesdeNombre" placeholder="Escribí o elegí del listado (opcional)" />
              <datalist id="lista-proveedores">
                <option v-for="p in proveedores" :key="p.id" :value="p.nombre">{{ formatoCuit(p.cuit) }}</option>
              </datalist>
            </div>
            <div class="form-group">
              <label>CUIT del proveedor</label>
              <input type="text" v-model="form.cuit" @change="completarDesdeCuit" placeholder="20-12345678-9 (opcional)" />
              <small v-if="proveedorNuevo" style="color: var(--color-text-muted);">
                No está en el listado: al guardar el gasto se suma solo.
              </small>
            </div>

            <!-- Numero de factura: es la llave para cruzar el cheque contra la
                 factura que paga, y lo que despues va a pedir el libro IVA. -->
            <!-- Con el gasto repartido, cada factura lleva su número en su fila:
                 un número suelto no tendría a qué obra ir. -->
            <div class="form-group" v-if="!form.reparto_multiple">
              <label>N° de comprobante</label>
              <input type="text" v-model="form.nro_comprobante" placeholder="0001-00001234 (opcional)" />
            </div>
          </template>

          <!-- Las facturas de la compra. El proveedor puede haberla facturado
               en varios comprobantes: el gasto vale la suma y el IVA sale de
               cada factura, que puede ser A, B o C. -->
          <div class="form-group" style="grid-column: 1 / -1;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
              <label style="margin:0;">Facturas del gasto</label>
              <button type="button" @click="agregarFactura" class="btn-action" style="padding:6px 12px; font-size:0.82rem;">
                <i class="fas fa-plus"></i> Agregar factura
              </button>
            </div>
            <small style="color: var(--color-text-muted);">
              Si la compra vino en más de una factura, cargalas todas: el gasto vale la suma.
              Las notas de débito suman y las de crédito restan.
              El importe de cada una va con el IVA incluido.
            </small>

            <div v-for="(f, i) in form.facturas" :key="i" :class="['factura-row', { 'nota-credito': f.clase === 'nota_credito', 'nota-debito': f.clase === 'nota_debito' }]">
              <div class="form-group" style="margin:0; flex:0 0 160px;">
                <label>Comprobante</label>
                <select v-model="f.clase">
                  <option value="factura">Factura</option>
                  <option value="nota_debito">Nota de débito (suma)</option>
                  <option value="nota_credito">Nota de crédito (resta)</option>
                </select>
              </div>
              <div class="form-group" style="margin:0; flex:1; min-width:150px;">
                <label>N° de {{ f.clase === 'nota_credito' ? 'nota de crédito' : f.clase === 'nota_debito' ? 'nota de débito' : 'factura' }}</label>
                <input type="text" v-model="f.nro_comprobante" placeholder="0001-00001234" />
              </div>
              <div class="form-group" style="margin:0; flex:0 0 150px;">
                <label>Fecha</label>
                <input type="date" v-model="f.fecha" :max="hoyMax" />
              </div>
              <div class="form-group" style="margin:0; flex:1; min-width:160px;">
                <label>Tipo</label>
                <select v-model="f.tipo_comprobante">
                  <option value="">Sin especificar</option>
                  <option v-for="t in TIPOS_COMPROBANTE" :key="t.valor" :value="t.valor">{{ t.texto }}</option>
                </select>
              </div>
              <div class="form-group" style="margin:0; flex:0 0 110px;" v-if="discriminaIva(f.tipo_comprobante)">
                <label>Alícuota</label>
                <select v-model.number="f.alicuota_iva">
                  <option v-for="a in ALICUOTAS" :key="a" :value="a">{{ alicuotaTexto(a) }}%</option>
                </select>
              </div>
              <div class="form-group" style="margin:0; flex:0 0 130px;">
                <label>Importe *</label>
                <input type="number" v-model="f.monto_total" step="0.01" min="0" placeholder="0.00" />
              </div>
              <!-- Lo que la factura suma SIN IVA: impuestos al combustible,
                   sellados, tasas. Si no se descuenta antes de dividir, el
                   crédito fiscal sale inflado. -->
              <div class="form-group" style="margin:0; flex:0 0 140px;" v-if="discriminaIva(f.tipo_comprobante)">
                <label>No gravado</label>
                <input type="number" v-model="f.no_gravado" step="0.01" min="0" placeholder="0.00"
                       title="Lo que la factura suma sin IVA: impuestos al combustible, sellados, tasas, percepciones." />
              </div>
              <div class="form-group" style="margin:0; flex:1 0 220px;" v-if="form.reparto_multiple && !f.repartida">
                <label>A dónde va</label>
                <select v-model="f.destino">
                  <option value="">Elegí…</option>
                  <option v-if="puedeIrALaOficina" value="oficina">🏢 Oficina (se reparte entre las obras)</option>
                  <optgroup label="Obras">
                    <option v-for="o in obras" :key="`o${o.id}`" :value="`obra:${o.id}`">{{ o.nombre }}</option>
                  </optgroup>
                  <optgroup label="Otras empresas y UTE (no es costo nuestro)">
                    <option v-for="c in cuentasRelacionadas" :key="`c${c.id}`" :value="`cuenta:${c.id}`">{{ c.nombre }}</option>
                  </optgroup>
                  <optgroup v-if="socios.length" label="Retiro de un socio: se llevó el material (no es costo nuestro)">
                    <option v-for="s in socios" :key="`s${s.id}`" :value="`socio:${s.id}`">👤 Retiro de {{ s.nombre }}</option>
                  </optgroup>
                </select>
              </div>
              <button type="button" @click="quitarFactura(i)" class="btn-sm-delete" title="Quitar">✕</button>
              <div style="flex:1 0 100%; font-size:0.8rem; color:var(--color-text-muted);">
                <strong v-if="f.clase === 'nota_credito'" style="color:#b91c1c;">Resta $ {{ fmtIva(f.monto_total) }} al gasto · </strong>
                <strong v-else-if="f.clase === 'nota_debito'" style="color:#b45309;">Suma $ {{ fmtIva(f.monto_total) }} al gasto · </strong>
                <template v-if="discriminaIva(f.tipo_comprobante)">
                  Neto $ {{ fmtIva(desgloseDe(f).neto_gravado) }} · IVA {{ f.clase === 'nota_credito' ? 'que se descuenta del crédito' : 'crédito' }} $ {{ fmtIva(desgloseDe(f).iva) }}
                  — estimado; al cruzar con ARCA se reemplaza por el de la factura.
                </template>
                <template v-else-if="f.tipo_comprobante">Sin crédito fiscal: el IVA es parte del costo.</template>
                <template v-else><strong style="color: var(--color-yellow);">Sin tipo de comprobante:</strong> su IVA no se cuenta en el IVA del mes.</template>
              </div>

              <div v-if="form.reparto_multiple" class="partes-box">
                <label class="tilde-factura">
                  <input type="checkbox" v-model="f.repartida" @change="alRepartirFactura(f)" />
                  <span>Esta factura se parte entre varios destinos</span>
                </label>

                <template v-if="f.repartida">
                  <div v-for="(pt, j) in f.partes" :key="j" class="parte-row">
                    <select v-model="pt.destino">
                      <option value="">Elegi a donde va...</option>
                      <option v-if="puedeIrALaOficina" value="oficina">🏢 Oficina (se reparte entre las obras)</option>
                      <optgroup label="Obras">
                        <option v-for="o in obras" :key="`po${o.id}`" :value="`obra:${o.id}`">{{ o.nombre }}</option>
                      </optgroup>
                      <optgroup label="Otras empresas y UTE (no es costo nuestro)">
                        <option v-for="c in cuentasRelacionadas" :key="`pc${c.id}`" :value="`cuenta:${c.id}`">{{ c.nombre }}</option>
                      </optgroup>
                      <optgroup v-if="socios.length" label="Retiro de un socio: se llevó el material (no es costo nuestro)">
                        <option v-for="s in socios" :key="`ps${s.id}`" :value="`socio:${s.id}`">👤 Retiro de {{ s.nombre }}</option>
                      </optgroup>
                    </select>
                    <input type="number" v-model.number="pt.importe" step="0.01" min="0" placeholder="0.00" class="der" />
                    <button type="button" class="btn-sm-delete" @click="f.partes.splice(j, 1)" v-if="f.partes.length > 2">&#10005;</button>
                    <span v-else class="hueco"></span>
                  </div>
                  <div class="partes-pie">
                    <button type="button" class="btn-link" @click="f.partes.push({ destino: '', importe: null })">+ Agregar obra</button>
                    <span>
                      Repartido <strong>${{ fmtIva(sumaPartes(f)) }}</strong>
                      <span v-if="partesCierran(f)" class="ok"> &#10003; igual que la factura</span>
                      <span v-else class="mal"> &mdash; la factura dice ${{ fmtIva(f.monto_total) }}, faltan ${{ fmtIva(Number(f.monto_total || 0) - sumaPartes(f)) }}</span>
                    </span>
                  </div>
                </template>
              </div>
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
            <div v-if="chequesSePasan"
                 style="margin-top:8px; padding:8px 12px; border-radius:8px; background:rgba(245,158,11,0.12); color:#92400e; font-size:0.85rem;">
              Las facturas suman ${{ fmtIva(totalFacturas) }} y los cheques{{ contadoNum > 0 ? ' más lo pagado en el momento' : '' }}
              ${{ fmtIva(totalChequesNum + contadoNum) }}: se pasan <strong>${{ fmtIva(pagadoDeMas) }}</strong>.
              Más abajo podés dejar esa diferencia a favor de la empresa con el proveedor.
            </div>
            <div v-else-if="saldoPendiente"
                 style="margin-top:8px; padding:8px 12px; border-radius:8px; background:rgba(245,158,11,0.12); color:#92400e; font-size:0.85rem;">
              Los cheques{{ contadoNum > 0 ? ' más lo pagado en el momento' : '' }} cubren
              ${{ fmtIva(totalChequesNum + contadoNum) }} de ${{ fmtIva(totalFacturas) }}:
              quedan <strong>${{ fmtIva(saldoPendiente) }}</strong> a pagar al proveedor.
              Se guarda igual y esa diferencia queda como saldo del gasto, para pagarla después desde Registrar pago.
            </div>
          </div>

          <!-- Monto: solo si no hay facturas ni cheques que lo definan -->
          <div class="form-group" v-if="form.forma_pago && !pagaConCheques(form.forma_pago) && !form.facturas.length">
            <label>Monto *</label>
            <input type="number" v-model="form.monto_total" step="0.01" min="0" required placeholder="0.00" />
          </div>
        </div>

        <!-- Sección de cheques (echeq o cheque físico) -->
        <div v-if="pagaConCheques(form.forma_pago)" class="cheques-section">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
            <h3 style="margin:0; color:var(--color-accent); font-size:1rem;">📄 Cheques</h3>
            <button type="button" @click="agregarCheque" class="btn-action btn-cheques" style="padding:8px 14px; font-size:0.85rem;">
              <i class="fas fa-plus"></i> Agregar cheque
            </button>
          </div>
          <p style="color:var(--color-text-muted); font-size:0.85rem; margin-bottom:14px;">
            Podés agregar los cheques ahora o después. El monto total se calculará automáticamente.
          </p>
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
          <div v-for="(ch, i) in form.cheques" :key="i" class="cheque-row">
            <div v-if="ch.vincular_cheque_id" class="ya-emitido">
              🔗 Cheque ya emitido (cargado antes de la factura): se vincula este cheque; sus datos son los del papel.
            </div>
            <div v-if="ch.estado === 'rechazado'" style="flex:1 0 100%; font-size:0.8rem; color:#b91c1c; font-weight:700;">
              Rechazado{{ ch.reemplazado_por_id ? ' y reemplazado: no suma' : ': la deuda sigue' }} — se maneja desde Cheques.
            </div>
            <!-- Si el gasto tiene un cheque rechazado sin reemplazar, este
                 puede ser el que lo viene a reemplazar. Sin decirlo, los dos
                 suman y el gasto queda valiendo el doble. -->
            <div v-if="!ch.id && rechazadosSinReemplazo.length" class="form-group reemplazo-box">
              <label>¿Reemplaza a un cheque rechazado?</label>
              <select v-model="ch.reemplaza_a_id">
                <option :value="null">No, es un cheque más</option>
                <option v-for="r in rechazadosSinReemplazo" :key="r.id" :value="r.id">
                  Sí, reemplaza al N° {{ r.numero }} (${{ formatMonto(r.importe) }})
                </option>
              </select>
              <small v-if="ch.reemplaza_a_id">
                El rechazado deja de sumar: el gasto sigue valiendo lo mismo.
              </small>
            </div>
            <div class="form-group" style="margin:0; flex:0 0 120px;">
              <label>Cheque</label>
              <select v-model="ch.origen">
                <option value="propio">Propio</option>
                <option value="tercero">De tercero</option>
              </select>
            </div>
            <div class="form-group" style="margin:0; flex:1; min-width:120px;">
              <label>N° Cheque *</label>
              <input type="text" v-model="ch.numero" placeholder="12345678" />
            </div>
            <div v-if="ch.origen === 'tercero'" class="tercero-box">
              <div class="form-group" style="margin:0; flex:1; min-width:160px;">
                <label>¿A qué empresa se le debe? *</label>
                <select v-model="ch.cuenta_relacionada_id">
                  <option :value="null">Elegí la empresa</option>
                  <option v-for="c in cuentasRelacionadas" :key="c.id" :value="c.id">{{ c.nombre }}</option>
                </select>
              </div>
              <div class="form-group" style="margin:0; flex:1; min-width:150px;">
                <label>Librador (quién lo firmó)</label>
                <input type="text" v-model="ch.librador" placeholder="Falube SA" />
              </div>
              <div class="form-group" style="margin:0; flex:0 0 140px;">
                <label>CUIT del librador</label>
                <input type="text" v-model="ch.librador_cuit" />
              </div>
              <small style="flex:1 0 100%;">No sale de nuestra cuenta: la deuda con esa empresa queda sola en <strong>Cuentas con otras empresas</strong>.</small>
            </div>
            <div v-else class="form-group" style="margin:0; flex:1; min-width:130px;">
              <label>Cuenta emisora</label>
              <select v-model="ch.cuenta_bancaria_id" @change="aplicarCuenta(ch, cuentas, form.forma_pago === 'cheque')">
                <option :value="null">—</option>
                <option v-for="c in cuentas.filter((x) => x.activa || x.id === ch.cuenta_bancaria_id)" :key="c.id" :value="c.id">{{ c.nombre }}</option>
              </select>
            </div>
            <div class="form-group" style="margin:0; flex:1; min-width:120px;">
              <label>Banco</label>
              <input type="text" v-model="ch.banco" list="lista-bancos" placeholder="Banco" />
            </div>
            <div class="form-group" style="margin:0; flex:1; min-width:150px;">
              <label>Beneficiario</label>
              <input type="text" v-model="ch.beneficiario" placeholder="A nombre de quién" />
            </div>
            <div class="form-group" style="margin:0; flex:1; min-width:130px;">
              <label>Emisión</label>
              <input type="date" v-model="ch.fecha_emision" :max="hoyMax" />
            </div>
            <div class="form-group" style="margin:0; flex:1; min-width:130px;">
              <label>Vencimiento *</label>
              <input type="date" v-model="ch.fecha_vencimiento" />
            </div>
            <div class="form-group" style="margin:0; flex:1; min-width:110px;">
              <label>{{ ch.paga_otros ? 'Parte de este gasto *' : 'Importe (en pesos) *' }}</label>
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
            <div v-if="enDolares" class="form-group" style="margin:0; flex:1; min-width:120px;">
              <label>Dólar al entregarlo</label>
              <input type="number" v-model="ch.tipo_cambio" step="0.0001" min="0" :placeholder="String(form.tipo_cambio || '')" />
              <small v-if="Number(ch.importe) > 0 && tcDe(ch)">cancela US$ {{ fmtIva(Number(ch.importe) / tcDe(ch)) }}</small>
            </div>
            <button type="button" @click="quitarCheque(i)" class="btn-sm-delete" title="Quitar">✕</button>
          </div>
          <div v-if="form.cheques.length > 0" style="text-align:right; font-weight:800; color:var(--color-accent); margin-top:10px;">
            Total cheques: ${{ totalCheques }}<template v-if="enDolares"> · cancelan US$ {{ fmtIva(totalChequesNum) }}</template>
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
              <template v-if="!pagaConCheques(form.forma_pago) || form.facturas.length"> de {{ enDolares ? 'US$ ' : '$' }}{{ fmtIva(totalDelGasto) }}</template>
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

        <!-- Pago mixto: un gasto se puede pagar con más de un medio, con o sin
             cheques (30% por transferencia y el resto en efectivo, por ejemplo). -->
        <div v-if="form.forma_pago && !muestraYaPagado" class="contado-box">
          <label class="contado-check">
            <input type="checkbox" v-model="form.hay_contado" @change="onCambiaContado" />
            Se pagó con otro medio además de {{ labelPago(form.forma_pago) }}
          </label>
          <template v-if="form.hay_contado">
            <div v-for="(pc, i) in form.pagos_contado" :key="i" class="contado-campos">
              <div class="form-group" style="margin:0; flex:1; min-width:150px;">
                <label>Medio *</label>
                <select :value="medioDeParte(pc)" @change="ponerMedio(pc, $event.target.value)">
                  <option value="transferencia">Transferencia</option>
                  <option value="efectivo">Efectivo</option>
                  <option value="debito_automatico">Débito automático</option>
                    <option v-for="c in cajasDePartes(cajas, form.pagos_contado)" :key="c.id" :value="'caja:' + c.id">👛 {{ textoCaja(c) }}</option>
                </select>
              </div>
              <div class="form-group" style="margin:0; flex:1; min-width:130px;">
                <label>Fecha</label>
                <input type="date" v-model="pc.fecha" :max="hoyMax" />
              </div>
              <div class="form-group" style="margin:0; flex:1; min-width:130px;">
                <label>Importe pagado *</label>
                <input type="number" v-model="pc.importe" step="0.01" min="0" placeholder="0.00" />
              </div>
              <button type="button" @click="quitarContado(i)" class="btn-sm-delete" title="Quitar">✕</button>
            </div>
            <button type="button" @click="agregarContado" class="link-contado">
              <i class="fas fa-plus"></i> Agregar otro pago (otra transferencia, efectivo...)
            </button>
            <small style="display:block; margin-top:6px;">
              Cada uno queda como pago confirmado en su fecha.
              <template v-if="pagaConCheques(form.forma_pago)">Los cheques quedan pendientes hasta su vencimiento.</template>
            </small>
          </template>
          <div v-if="contadoNum > 0" style="text-align:right; font-weight:800; color:var(--color-accent); margin-top:8px;">
            <template v-if="pagaConCheques(form.forma_pago)">
              Pagado en el momento: ${{ fmtIva(contadoNum) }} · Total del gasto: ${{ fmtIva(totalChequesNum + contadoNum) }}
            </template>
            <template v-else>
              Pagado en el momento: ${{ fmtIva(contadoNum) }} de ${{ fmtIva(totalDelGasto) }}
            </template>
          </div>
          <div v-if="contadoSePasa"
               style="margin-top:8px; padding:8px 12px; border-radius:8px; background:rgba(245,158,11,0.12); color:#92400e; font-size:0.85rem;">
            Lo pagado en el momento (${{ fmtIva(contadoNum) }}) es más que el gasto (${{ fmtIva(totalDelGasto) }}).
          </div>
        </div>

        <!-- Pagado de más: la diferencia queda a favor con el proveedor (utils/saldoAFavor.js del backend) -->
        <div v-if="pagadoDeMas > 0.009 && !soloNotasCredito" class="saldo-a-favor">
          <label>
            <input type="checkbox" v-model="form.saldo_a_favor" />
            {{ totalFacturas < -0.009 ? 'Las notas de crédito pasan la factura por' : 'Lo pagado pasa el comprobante por' }} <strong>{{ enDolares ? 'US$ ' : '$' }}{{ fmtIva(pagadoDeMas) }}</strong>:
            esa diferencia queda <strong>a favor de la empresa con {{ form.proveedor || 'el proveedor' }}</strong>.
          </label>
          <small>
            El gasto vale lo que se pagó (el IVA sigue siendo el de la factura). Ese saldo se usa para pagar otra
            factura suya desde Registrar pago, o se registra cuando lo devuelva (Dinero → Saldos a favor).
          </small>
        </div>

        <!-- Comprobantes: factura del corralón, certificado del subcontratista... -->
        <ComprobantesInput
          :existentes="comprobantes"
          :ayuda="ayudaComprobantes"
          tipo-por-defecto="factura"
          leer-con-ia
          @usar-lectura="usarLectura"
          @update:nuevos="(n) => (comprobantesNuevos = n)"
          @update:eliminar="(e) => (comprobantesEliminar = e)"
        />

        <div style="display:flex; gap:12px; margin-top:20px;">
          <button type="submit" class="btn-action" :disabled="loading" style="flex:1;">
            <span v-if="loading"><i class="fas fa-spinner fa-spin"></i> Guardando...</span>
            <span v-else><i class="fas fa-save"></i> {{ esEdicion ? 'Actualizar' : 'Guardar Gasto' }}</span>
          </button>
          <button type="button" @click="cancelar" class="btn-action" style="background:#6b7280; flex:0 0 auto; padding:10px 20px;">
            Cancelar
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<script>
import { medioDeParte, ponerMedio, cajasDePartes, textoCaja } from "../utils/pagoDesdeCaja.js";
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { hoyArgentina } from "../utils/fechas.js";
import { numeroGasto } from "../utils/numeroGasto.js";
import { agregarComprobantesAFormData } from "../utils/comprobantes.js";
import ComprobantesInput from "../components/ComprobantesInput.vue";
import PeriodoSueldo from "../components/PeriodoSueldo.vue";
import EmpleadoSueldo from "../components/EmpleadoSueldo.vue";
import ElegirRendicion from "../components/ElegirRendicion.vue";
import MonedaSelector from "../components/MonedaSelector.vue";
import { aplicarLectura } from "../utils/lecturaFactura.js";
import { TIPOS_COMPROBANTE, ALICUOTAS, discriminaIva, desglosarIva, alicuotaTexto, composicionFacturas } from "../utils/iva.js";
import { pagaConCheques, labelPago } from "../utils/formasPago.js";
import { guardarConConfirmaciones } from "../utils/chequeCompartido.js";
import { pagosAparteDe, sumaAparte, textoPagosAparte, mensajePagaDosVeces } from "../utils/pagosAparte.js";
import { cargarCatalogo, CATEGORIA_DE_TIPO, requisitos } from "../utils/catalogoGastos.js";
import { cargarCuentasBancarias, aplicarCuenta, chequeCuenta } from "../utils/cuentasBancarias.js";
import { cargarProveedores, porNombre, porCuit, formatoCuit } from "../utils/proveedores.js";
import { cargarBancos } from "../utils/bancos.js";

export default {
  name: "AgregarGastoView",
  components: { ComprobantesInput, PeriodoSueldo, EmpleadoSueldo, ElegirRendicion, MonedaSelector },
  props: ["obraId", "gastoId"],
  setup() { return { toast: useToast() }; },
  data() {
    return {
      // Cheques emitidos sin gasto, para vincular (null = todavía no se buscaron).
      chequesSueltos: null,
      TIPOS_COMPROBANTE,
      ALICUOTAS,
      proveedores: [],
      bancos: [],
      loading: false,
      comprobantes: [],          // los ya guardados (en edición)
      comprobantesNuevos: [],    // archivos elegidos, todavía sin subir
      comprobantesEliminar: [],  // ids que el usuario sacó
      catalogo: [],
      bienes: [],
      cuentas: [],
      socios: [],
      cajas: [],
      cuentasRelacionadas: [],
      obras: [],
      form: {
        tipo: "",
        subtipo: "",
        rubro_flujo_id: "",
        concepto_id: "",
        periodo: "",
        bien_uso_id: "",
        pagado_por_socio_id: "",
        pagado_por_cuenta_id: "",
        pagado_por_caja_id: "",
        rendicion_id: "", rendicion_actual: null, socio_original: "",
        moneda: "ARS", tipo_cambio: "",
        ya_pagado: false, fecha_pago: "",
        cuit: "",
        periodo_tipo: "mensual",
        quincena: null,
        fecha: hoyArgentina(),
        descripcion: "",
        forma_pago: "",
        monto_total: "",
        proveedor: "",
        nro_comprobante: "",
        tipo_comprobante: "",
        alicuota_iva: 21,
        cheques: [],
        // Pago mixto: lo que se pagó en el momento; el resto va en cheque.
        hay_contado: false,
        // Pago mixto: puede ser más de uno (dos transferencias, por ejemplo).
        pagos_contado: [],
        // Al corregir: lo pagado aparte (Registrar pago) y lo que había pagado en el momento.
        pagos_aparte: [], contado_inicial: 0,
        // Los comprobantes con que el proveedor facturó esta compra.
        facturas: [],
        // "Este gasto va a más de una obra": cada factura dice a cuál.
        reparto_multiple: false,
        // Pagado de más: la diferencia queda a favor con el proveedor.
        saldo_a_favor: false,
      },
    };
  },
  computed: {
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
    // Un CUIT completo que no está en el listado: se va a sumar al guardar.
    proveedorNuevo() {
      const d = String(this.form.cuit || "").replace(/\D/g, "");
      return !this.esPersonal && d.length === 11 && !!String(this.form.proveedor || "").trim()
        && !porCuit(this.proveedores, d);
    },
    esEdicion() { return !!this.gastoId; },
    // La rendición de caja se pide cuando lo pagó un socio. Un gasto viejo,
    // cargado sin rendición, se puede seguir corrigiendo así.
    pideRendicion() { return !!this.form.pagado_por_socio_id && !pagaConCheques(this.form.forma_pago); },
    rendicionRequerida() {
      return !this.form.rendicion_actual && (!this.esEdicion || String(this.form.pagado_por_socio_id) !== String(this.form.socio_original || ""));
    },
    // Con la rendición ya pagada, el socio no cambia: la rendición es de él.
    socioTrabado() { return !!this.form.rendicion_actual && this.form.rendicion_actual.estado !== "abierta"; },
    // Se llegó desde una categoría del menú Gastos: el tipo ya está decidido.
    tipoFijo() { return !!this.$route.query.tipo; },
    // A dónde volver al guardar o cancelar.
    volver() { return this.$route.query.volver || null; },
    // La nota de débito suma y la de crédito resta, igual que en el servidor.
    // La cuenta completa: facturas − notas de crédito (+ débito) = neto.
    composicion() { return composicionFacturas(this.form.facturas); },
    totalFacturas() { return this.form.facturas.reduce((s, f) => s + this.signo(f) * Number(f.monto_total || 0), 0); },
    ivaFacturas() {
      return this.form.facturas.reduce((s, f) => s + this.signo(f) * desglosarIva(f.monto_total, f.tipo_comprobante || null, f.alicuota_iva, f.no_gravado).iva, 0);
    },
    // Sin los anulados ni los rechazados ya reemplazados, como el servidor.
    totalChequesNum() {
      if (this.enDolares) return this.form.cheques.filter(chequeCuenta).reduce((s, ch) => s + (this.tcDe(ch) ? Number(ch.importe || 0) / this.tcDe(ch) : 0), 0);
      return this.form.cheques.filter(chequeCuenta).reduce((s, ch) => s + Number(ch.importe || 0), 0);
    },
    enDolares() { return this.form.moneda === "USD"; },
    sueldoPropio() { return this.esPersonal && this.form.subtipo !== "subcontratista"; },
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
      return Math.round((Number(this.totalDelGasto) - this.pagadoEnLaCarga) * 100) / 100;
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
        && !this.form.pagado_por_socio_id && !this.form.pagado_por_cuenta_id && !this.form.pagado_por_caja_id && !this.sueldoPropio;
    },
    // Todos los comprobantes cargados son notas de crédito: una póliza anulada
    // cuya factura está en otro gasto. Lo que la nota dice queda a favor con el
    // proveedor (no hay nada que pagar ni nada "pagado de más").
    soloNotasCredito() {
      const f = this.form.facturas || [];
      return f.length > 0 && f.every((x) => x.clase === "nota_credito");
    },

    // Lo pagado en el momento (pago mixto): solo cuenta si se tildó.
    contadoNum() {
      if (!this.form.hay_contado) return 0;
      return this.form.pagos_contado.reduce((s, p) => s + Number(p.importe || 0), 0);
    },
    // Lo que vale el gasto: con cheques, lo que suman; si no, las facturas o
    // el monto cargado.
    totalDelGasto() {
      // Las facturas mandan: el gasto vale lo que dice el comprobante, aunque
      // los cheques cubran menos (el resto queda debiéndose al proveedor).
      if (this.form.facturas.length) return this.totalFacturas;
      if (pagaConCheques(this.form.forma_pago)) return this.totalChequesNum + this.contadoNum;
      return Number(this.form.monto_total || 0);
    },
    // Sin cheques, lo pagado en el momento cancela el gasto: no puede pasarlo.
    contadoSePasa() {
      if (pagaConCheques(this.form.forma_pago) || !(this.contadoNum > 0)) return false;
      // En centavos enteros: un centavo de redondeo no es pasarse.
      return Math.round(this.contadoNum * 100) > Math.round(this.totalDelGasto * 100) + 1;
    },
    // Los cheques más lo pagado en el momento no pueden pasar lo que dicen los
    // comprobantes: eso el backend no lo deja guardar.
    chequesSePasan() {
      if (!this.form.facturas.length || !pagaConCheques(this.form.forma_pago)) return false;
      return Math.round((this.totalChequesNum + this.contadoNum) * 100) - Math.round(this.totalFacturas * 100) > 1;
    },
    // Lo que los pagos pasan el comprobante. Con la confirmación de la
    // contadora queda a favor de la empresa con el proveedor; sin ella, el
    // servidor no deja guardar (casi siempre es un error de tipeo).
    pagadoDeMas() {
      let de = 0;
      if (this.chequesSePasan) de = this.totalChequesNum + this.contadoNum - this.totalFacturas;
      else if (this.contadoSePasa) de = this.contadoNum - this.totalDelGasto;
      if (Math.round(-this.faltaPagar * 100) > 1) de = Math.max(de, -this.faltaPagar);
      // Un centavo es redondeo, no un pago de más: no pide el saldo a favor.
      return Math.round(de * 100) > 1 ? Math.round(de * 100) / 100 : 0;
    },
    // Que queden cortos sí se puede: esa diferencia es lo que le queda
    // debiéndose al proveedor, y se paga después desde Registrar pago.
    saldoPendiente() {
      if (!this.form.facturas.length || !pagaConCheques(this.form.forma_pago)) return 0;
      const falta = this.totalFacturas - (this.totalChequesNum + this.contadoNum);
      return falta > 0.01 ? falta : 0;
    },
    // El desglose que va a calcular el servidor, mostrado antes de guardar.
    // Con cheques (echeq o físico) el total es la suma de los cheques.
    desgloseIva() {
      const total = pagaConCheques(this.form.forma_pago)
        ? this.totalChequesNum + this.contadoNum
        : Number(this.form.monto_total || 0);
      return desglosarIva(total, this.form.tipo_comprobante || null, this.form.alicuota_iva);
    },
    // Tope del selector de fecha: hoy. Los cheques NO llevan tope (vencen después).
    hoyMax() { return hoyArgentina(); },
    totalCheques() {
      // Lo que dicen los cheques, en pesos (en dólares, cada uno cancela a su cambio).
      const t = this.form.cheques.filter(chequeCuenta).reduce((s, ch) => s + Number(ch.importe || 0), 0);
      return t.toLocaleString("es-AR", { minimumFractionDigits: 2 });
    },
    // El texto de ayuda cambia según qué se está cargando.
    ayudaComprobantes() {
      if (this.form.tipo === "materiales") return "factura y remito del proveedor";
      if (this.form.tipo === "mano_obra") {
        return this.form.subtipo === "subcontratista"
          ? "certificado y factura del subcontratista"
          : "planilla de jornales, recibos de sueldo";
      }
      if (this.form.tipo === "equipos") return "factura de compra, alquiler o service";
      if (this.form.tipo === "gastos_generales") {
        const porSubtipo = {
          sellado: "boleta de sellado, factura del escribano",
          seguros: "póliza y comprobante de pago",
          caucion: "póliza de caución y su factura",
          combustible: "tickets o factura de la estación",
          libreria: "factura o ticket de la compra",
        };
        return porSubtipo[this.form.subtipo] || "factura, boleta o recibo";
      }
      return "factura, remito, certificado, recibo";
    },
    // Los rubros del tipo elegido; al editar, también el que ya tenía aunque esté desactivado.
    rubrosDelTipo() {
      const cat = CATEGORIA_DE_TIPO[this.form.tipo];
      return this.catalogo.filter((r) => r.categoria === cat && r.destino === "gasto");
    },
    rubroElegido() { return this.catalogo.find((r) => r.id === Number(this.form.rubro_flujo_id)) || null; },
    // Una factura de la compra puede ir a la oficina (es estructura y se
    // reparte entre las obras), salvo los jornales del personal propio, que
    // se pagan al registrarlos. El subcontratista sí: es como un proveedor.
    puedeIrALaOficina() { return !this.sueldoPropio; },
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
    // Sueldos y jornales: contratista o empleado y CUIT, no proveedor y factura.
    esPersonal() { return this.form.tipo === "mano_obra" || this.rubroElegido?.categoria_admin === "sueldo"; },
    // Los cheques de este gasto que el banco rechazó y todavía nadie reemplazó.
    // Mientras no se los reemplace siguen contando, que es lo correcto —la
    // deuda sigue viva—, pero si se carga el cheque nuevo sin decir que viene a
    // reemplazarlo, el gasto termina valiendo los dos.
    rechazadosSinReemplazo() {
      return (this.form.cheques || []).filter((c) => c.id && c.estado === "rechazado" && !c.reemplazado_por_id);
    },
  },
  watch: {
    // Una nota de crédito sola no se paga: queda a favor con el proveedor.
    soloNotasCredito(v) {
      if (v) { this.form.ya_pagado = false; this.form.hay_contado = false; this.form.pagos_contado = []; }
      this.form.saldo_a_favor = v;
    },
    totalDelGasto(v) { this.seguirAlTotal(v); },
  },
  methods: {
    formatoCuit,
    // Al elegir el proveedor del listado, su CUIT; al escribir un CUIT
    // conocido, su nombre. Nunca se pisa lo que ya se escribió a mano.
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
    pagaConCheques,
    labelPago,
    aplicarCuenta,
    onCambiaTipo() { this.form.subtipo = ""; this.form.rubro_flujo_id = ""; this.onCambiaRubro(); },
    onCambiaRubro() { this.form.concepto_id = ""; },
    // Pasar de echeq a cheque físico (o al revés) conserva los cheques cargados.
    onCambiaPago() {
      // Los pagos hechos en el momento valen con cualquier forma de pago: solo
      // los cheques dejan de tener sentido.
      if (!pagaConCheques(this.form.forma_pago)) this.form.cheques = [];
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
        const propuesto = this.pagadoAparte > 0.009 ? this.faltaConAparte : this.totalDelGasto;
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
    agregarFactura() {
      this.form.facturas.push({
        destino: "", repartida: false, partes: [], rubro_flujo_id: "", concepto_id: "",
        clase: "factura", nro_comprobante: "", fecha: this.form.fecha || hoyArgentina(),
        tipo_comprobante: "", alicuota_iva: 21, no_gravado: "", monto_total: "",
      });
    },
    quitarFactura(i) { this.form.facturas.splice(i, 1); },
    // Lo que la IA leyó de la factura, al formulario. Apenas se lee, completa
    // solo lo vacío; con "Volver a completar", todo. Ver utils/lecturaFactura.js.
    usarLectura(l, { automatico = false } = {}) {
      const { cambios, variasAlicuotas } = aplicarLectura(this.form, l, {
        automatico, campoMonto: "monto_total", agregarFactura: () => this.agregarFactura(), noGravadoEnFactura: true,
      });
      if (variasAlicuotas) this.toast.warning("La factura tiene IVA a más de una alícuota: el sistema usa una por factura. Revisá el IVA (o cargá una factura por alícuota).");
      else if (cambios) this.toast.success(`🤖 Se completaron ${cambios} dato(s) con la factura: revisalos antes de guardar.`);
      else if (!automatico) this.toast.info("El formulario ya tenía lo mismo que la factura.");
    },

    // Al tildar "va a más de una obra": si todavía no hay facturas, la primera
    // se arma sola con lo que ya se hubiera escrito arriba (número, monto,
    // tipo), así aparece con su selector de obra y no se pierde nada.
    alCambiarReparto() {
      if (!this.form.reparto_multiple || this.form.facturas.length) return;
      this.form.facturas.push({
        // La obra desde la que se carga es la más probable: queda elegida y se
        // cambia con un click. Sin obra, el selector arranca vacío.
        destino: this.obraId ? `obra:${this.obraId}` : "", repartida: false, partes: [],
        clase: "factura",
        nro_comprobante: this.form.nro_comprobante || "",
        fecha: this.form.fecha || hoyArgentina(),
        tipo_comprobante: this.form.tipo_comprobante || "",
        alicuota_iva: this.form.alicuota_iva || 21,
        no_gravado: "",
        monto_total: this.form.monto_total || "",
      });
      // Ya está en la fila: dejarlo también arriba lo mandaría dos veces.
      this.form.nro_comprobante = "";
    },

    // ── El reparto entre obras ───────────────────────────────────────────
    // Cuando una factura va a mas de una obra, se escribe cuanto va a cada
    // una y nada mas. El detalle renglon por renglon esta en el papel: al
    // sistema solo le hace falta el monto.
    alRepartirFactura(f) {
      if (f.repartida && f.partes.length === 0) {
        f.partes = [{ destino: f.destino || "", importe: null }, { destino: "", importe: null }];
      }
      if (f.repartida) f.destino = "";
    },
    sumaPartes(f) { return (f.partes || []).reduce((s, pt) => s + Number(pt.importe || 0), 0); },
    partesCierran(f) { return Math.abs(this.sumaPartes(f) - Number(f.monto_total || 0)) < 0.01; },
    // "obra:3" / "cuenta:2" → lo que espera el servidor.
    facturaALaOficina(f) {
      if (!this.form.reparto_multiple) return false;
      return f.repartida ? (f.partes || []).some((pt) => pt.destino === "oficina") : f.destino === "oficina";
    },
    rubroDeFactura(f) { return this.catalogo.find((r) => r.id === Number(f.rubro_flujo_id)) || null; },
    destinoAlServidor(x) {
      if (x.destino === "oficina") return { oficina: true };
      const [tipo, id] = String(x.destino || "").split(":");
      if (tipo === "obra" && id) return { obra_id: Number(id) };
      if (tipo === "cuenta" && id) return { cuenta_relacionada_id: Number(id) };
      // El material que se llevó un socio: un retiro suyo (utils/repartoGasto.js).
      if (tipo === "socio" && id) return { socio_id: Number(id) };
      return {};
    },
    // Y al revés, para la edición.
    destinoDesdeServidor(x) {
      if (x.oficina) return "oficina";
      if (x.obra_id) return `obra:${x.obra_id}`;
      if (x.cuenta_relacionada_id) return `cuenta:${x.cuenta_relacionada_id}`;
      if (x.socio_id) return `socio:${x.socio_id}`;
      return "";
    },
    // El primer problema del reparto, con las mismas palabras que el servidor.
    problemaDelReparto() {
      if (!this.form.reparto_multiple) return null;
      if (!this.form.facturas.length) {
        return "Para repartir el gasto entre varias obras hay que cargar sus facturas: cada una dice a que obra va.";
      }
      for (const [i, f] of this.form.facturas.entries()) {
        const rotulo = f.nro_comprobante ? `la factura N° ${f.nro_comprobante}` : `la factura ${i + 1}`;
        if (!f.repartida) {
          if (!f.destino) return `Deci a que obra va ${rotulo}.`;
          continue;
        }
        const partes = f.partes || [];
        if (partes.length < 2) return `${rotulo} esta marcada como repartida pero tiene un solo destino.`;
        const vistos = new Set();
        for (const [j, pt] of partes.entries()) {
          if (!pt.destino) return `En ${rotulo}, deci a que obra va el renglon ${j + 1}.`;
          if (!(Number(pt.importe) > 0)) return `En ${rotulo}, el renglon ${j + 1} necesita un importe mayor a 0.`;
          if (vistos.has(pt.destino)) return `En ${rotulo} hay dos renglones para el mismo destino: sumalos en uno solo.`;
          vistos.add(pt.destino);
        }
        if (!this.partesCierran(f)) return `En ${rotulo} el reparto no suma lo que dice la factura.`;
      }
      return null;
    },
    agregarCheque() {
      this.form.cheques.push({
        origen: "propio", numero: "", banco: "", cuenta_bancaria_id: null, fecha_vencimiento: "", importe: "",
        beneficiario: "", fecha_emision: "", librador: "", librador_cuit: "", cuenta_relacionada_id: null,
        reemplaza_a_id: null,
      });
    },
    // Al marcar que el cheque paga otros gastos, el papel arranca en lo que ya
    // estaba escrito como importe: es lo más común (se tipeó el del papel).
    alMarcarPagaOtros(ch) {
      if (ch.paga_otros && !ch.importe_total) ch.importe_total = ch.importe;
    },
    quitarCheque(i) { this.form.cheques.splice(i, 1); },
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

    cancelar() { this.$router.push(this.volver || { name: "Gastos", params: { obraId: this.obraId } }); },

    async cargarGasto() {
      try {
        const r = await api.get(`/gastos/${this.gastoId}`);
        const g = r.data;
        // Las partes de cada factura salen del reparto guardado.
        const partesDe = (facturaId) => (g.reparto || []).filter((x) => Number(x.factura_gasto_id) === Number(facturaId));
        this.form = {
          tipo: g.tipo,
          subtipo: g.subtipo || "",
          rubro_flujo_id: g.rubro_flujo_id || "",
          concepto_id: g.concepto_id || "",
          periodo: g.periodo || "",
          bien_uso_id: g.bien_uso_id || "",
          pagado_por_socio_id: g.pagado_por_socio_id || "",
          pagado_por_cuenta_id: g.pagado_por_cuenta_id || "",
          pagado_por_caja_id: g.pagado_por_caja_id || "",
          rendicion_id: g.rendicion?.id || "", rendicion_actual: g.rendicion || null,
          socio_original: g.pagado_por_socio_id || "",
          cuit: g.cuit || "",
          periodo_tipo: g.periodo_tipo || "mensual",
          quincena: g.quincena || null,
          fecha: g.fecha,
          descripcion: g.descripcion,
          forma_pago: g.forma_pago,
          moneda: g.moneda || "ARS",
          tipo_cambio: g.tipo_cambio ? Number(g.tipo_cambio) : "",
          // Lo que dice el comprobante: sin lo pagado de más que quedó a favor.
          monto_total: this.aMoneda(Number(g.monto_total) - Number(g.saldo_a_favor || 0), g),
          proveedor: g.proveedor || "",
          nro_comprobante: g.nro_comprobante || "",
          tipo_comprobante: g.tipo_comprobante || "",
          alicuota_iva: g.alicuota_iva ? Number(g.alicuota_iva) : 21,
          // Los que pagan además otros gastos traen lo que dice el papel.
          cheques: (g.cheques || []).map((c) => ({ ...c, paga_otros: Number(c.importe_papel) > 0, importe_total: c.importe_papel ? Number(c.importe_papel) : "" })),
          hay_contado: Number(g.monto_contado) > 0,
          pagos_contado: (g.pagos_contado || []).map((p) => ({
            medio: p.medio, importe: this.aMoneda(p.importe, g), fecha: (p.fecha || "").slice(0, 10), caja_id: p.caja_id || null,
          })),
          pagos_aparte: pagosAparteDe(g, this.aMoneda),
          contado_inicial: sumaAparte((g.pagos_contado || []).map((p) => ({ importe: this.aMoneda(p.importe, g) }))),
          // Las facturas viajan con su id: el backend actualiza las que ya
          // estaban (conservando el IVA que trajo ARCA) y borra las que se sacan.
          facturas: (g.facturas || []).map((f) => ({
            id: f.id,
            clase: f.clase || "factura",
            nro_comprobante: f.nro_comprobante || "",
            fecha: (f.fecha || "").slice(0, 10),
            tipo_comprobante: f.tipo_comprobante || "",
            alicuota_iva: f.alicuota_iva ? Number(f.alicuota_iva) : 21,
            no_gravado: Number(f.no_gravado) > 0 ? this.aMoneda(f.no_gravado, g) : "",
            monto_total: this.aMoneda(f.monto_total, g),
            // El reparto: el destino de la factura, o sus partes si se reparte.
            destino: this.destinoDesdeServidor(f),
            rubro_flujo_id: f.rubro_flujo_id || "", concepto_id: f.concepto_id || "",
            repartida: partesDe(f.id).length > 1,
            partes: partesDe(f.id).length > 1
              ? partesDe(f.id).map((x) => ({ destino: this.destinoDesdeServidor(x), importe: Math.abs(Number(x.importe)) }))
              : [],
          })),
          reparto_multiple: !!g.reparto_multiple,
          saldo_a_favor: Number(g.saldo_a_favor) > 0,
        };
        this.comprobantes = g.comprobantes || [];
        this.reconocerYaPagado(this.totalDelGasto);
      } catch { this.toast.error("Error al cargar gasto"); }
    },

    // En dólares: los importes del formulario son dólares; al servidor van en
    // pesos al cambio del gasto, y al editar vuelven a dólares.
    aPesos(v) {
      if (!this.enDolares || v === "" || v === null || v === undefined) return v;
      return Math.round(Number(v) * Number(this.form.tipo_cambio || 0) * 100) / 100;
    },
    aMoneda(v, g) {
      if ((g?.moneda || "ARS") !== "USD" || !(Number(g.tipo_cambio) > 0) || v === null || v === undefined || v === "") return v;
      return Math.round((Number(v) / Number(g.tipo_cambio)) * 100) / 100;
    },
    // El cambio al que se entregó un cheque (si no se dijo, el del gasto).
    tcDe(ch) { return Number(ch.tipo_cambio) > 0 ? Number(ch.tipo_cambio) : Number(this.form.tipo_cambio) || 0; },

    // Arma el FormData del gasto (hace falta armarlo de nuevo para reintentar).
    construirFormData(permitirDuplicado) {
      const fd = new FormData();
      fd.append("obra_id", this.obraId);
      fd.append("tipo", this.form.tipo);
      fd.append("subtipo", this.form.subtipo || "");
      fd.append("rubro_flujo_id", this.form.rubro_flujo_id || "");
      fd.append("concepto_id", this.rubroElegido?.conceptos?.length ? (this.form.concepto_id || "") : "");
      fd.append("periodo", (this.pide.periodo || this.esPersonal) ? (this.form.periodo || "") : "");
      fd.append("periodo_tipo", this.esPersonal ? (this.form.periodo_tipo || "") : "");
      fd.append("quincena", this.esPersonal && this.form.periodo_tipo === "quincenal" ? (this.form.quincena || "") : "");
      fd.append("bien_uso_id", this.pide.bien ? (this.form.bien_uso_id || "") : "");
      fd.append("pagado_por_socio_id", pagaConCheques(this.form.forma_pago) ? "" : (this.form.pagado_por_socio_id || ""));
      // Lo pagó otra empresa: el servidor deja el pago y la deuda con ella.
      fd.append("pagado_por_cuenta_id", pagaConCheques(this.form.forma_pago) ? "" : (this.form.pagado_por_cuenta_id || ""));
      // Se pagó desde la caja de un socio: el servidor deja el pago desde esa caja.
      fd.append("pagado_por_caja_id", pagaConCheques(this.form.forma_pago) ? "" : (this.form.pagado_por_caja_id || ""));
      fd.append("rendicion_id", this.pideRendicion ? (this.form.rendicion_id || "") : "");
      fd.append("fecha", this.form.fecha);
      fd.append("descripcion", this.form.descripcion);
      fd.append("forma_pago", this.form.forma_pago);
      fd.append("proveedor", this.form.proveedor || "");
      // El CUIT va siempre: en sueldos es el del empleado, en el resto el del
      // proveedor, que es el que permite cruzar contra ARCA.
      fd.append("cuit", this.form.cuit || "");
      fd.append("nro_comprobante", this.form.nro_comprobante || "");
      fd.append("tipo_comprobante", this.form.tipo_comprobante || "");
      fd.append("alicuota_iva", this.form.alicuota_iva || "");
      // Las facturas de la compra. Van siempre (aunque sea una lista vacía) para
      // que sacar la última también se guarde.
      // Las facturas, con el destino traducido a lo que espera el servidor. La
      // que se reparte manda sus partes (cuanto va a cada obra); si no, su destino.
      fd.append("moneda", this.form.moneda || "ARS");
      fd.append("tipo_cambio", this.enDolares ? (this.form.tipo_cambio || "") : "");
      fd.append("facturas", JSON.stringify((this.form.facturas || []).map((fOriginal) => {
        // En dólares, cada factura va en pesos al cambio del gasto.
        const f = this.enDolares
          ? { ...fOriginal, monto_total: this.aPesos(fOriginal.monto_total), no_gravado: fOriginal.no_gravado === "" ? "" : this.aPesos(fOriginal.no_gravado),
              partes: (fOriginal.partes || []).map((pt) => ({ ...pt, importe: this.aPesos(pt.importe) })) }
          : fOriginal;
        const { destino, repartida, partes, ...resto } = f;
        if (!this.form.reparto_multiple) return resto;
        return repartida
          ? { ...resto, partes: (partes || []).map((pt) => ({ importe: pt.importe, ...this.destinoAlServidor(pt) })) }
          : { ...resto, ...this.destinoAlServidor(f) };
      })));
      fd.append("reparto_multiple", this.form.reparto_multiple ? "true" : "false");

      if (pagaConCheques(this.form.forma_pago)) {
        // El monto lo recalcula el backend (con las facturas si las hay, y si
        // no con los cheques que queden guardados); se manda igual para que la
        // pantalla y la base digan lo mismo.
        fd.append("monto_total", this.aPesos(this.totalDelGasto));
        // Los cheques van con su id: el backend actualiza los que ya existían
        // (conservando si estaban pagados), crea los nuevos y borra los que sacaste.
        // En dólares, cada uno con el cambio al que se entregó.
        fd.append("cheques", JSON.stringify(this.enDolares
          ? this.form.cheques.map((ch) => ({ ...ch, importe_total: ch.paga_otros ? ch.importe_total : null, tipo_cambio: this.tcDe(ch) || null }))
          : this.form.cheques.map((ch) => ({ ...ch, importe_total: ch.paga_otros ? ch.importe_total : null, tipo_cambio: null }))));
      } else {
        fd.append("monto_total", this.aPesos(this.form.monto_total || 0));
      }

      // Lo pagado en el momento, para cualquier forma de pago. Va siempre
      // (aunque sea una lista vacía) para que sacar la última parte se guarde.
      fd.append("pagos_contado", JSON.stringify(this.contadoParaEnviar()));
      // Va aunque la pantalla no vea que se pasa: lo pagado desde Registrar
      // pago lo sabe el servidor (una póliza pagada y anulada después).
      fd.append("saldo_a_favor", this.form.saldo_a_favor ? "true" : "false");

      if (permitirDuplicado) fd.append("permitir_duplicado", "true");
      agregarComprobantesAFormData(fd, this.comprobantesNuevos, this.comprobantesEliminar);
      return fd;
    },

    numeroGasto,
    async enviar(permitirDuplicado = false) {
      const fd = this.construirFormData(permitirDuplicado);
      const headers = { "Content-Type": "multipart/form-data" };
      if (this.esEdicion) {
        await api.put(`/gastos/${this.gastoId}`, fd, { headers });
        this.toast.success("Gasto actualizado");
      } else {
        const { data } = await api.post("/gastos", fd, { headers });
        this.toast.success(`Gasto registrado: ${numeroGasto("obra", data.id)}`);
      }
    },

    async guardar() {
      // El reparto entre obras, antes que nada: es el error más facil de
      // cometer y el más molesto de descubrir después de guardar.
      const problemaReparto = this.problemaDelReparto();
      if (problemaReparto) { this.toast.warning(problemaReparto); return; }
      if (this.pideRendicion && this.rendicionRequerida && !this.form.rendicion_id) {
        this.toast.warning("Elegí la rendición de caja del socio, o creá una nueva");
        return;
      }
      if (this.enDolares && !(Number(this.form.tipo_cambio) > 0)) {
        this.toast.warning("Un gasto en dólares necesita el tipo de cambio");
        return;
      }
      if (pagaConCheques(this.form.forma_pago) && this.form.cheques.some((ch) => ch.origen === "tercero" && !ch.cuenta_relacionada_id)) {
        this.toast.warning("En cada cheque de tercero elegí a qué empresa se le debe");
        return;
      }
      if (this.form.hay_contado && this.form.pagos_contado.some((p) => !(Number(p.importe) > 0))) {
        this.toast.warning("Poné el importe de cada pago hecho en el momento, o sacá el que sobra");
        return;
      }
      if (this.pagaDosVeces) {
        this.toast.warning(mensajePagaDosVeces(this.form.pagos_aparte, this.fmtIva), { timeout: 15000 });
        return;
      }
      if (this.pagadoDeMas > 0.009 && !this.form.saldo_a_favor) {
        this.toast.warning(
          `Lo pagado pasa el comprobante por $${this.fmtIva(this.pagadoDeMas)}: marcá que la diferencia queda a favor ` +
          "con el proveedor, o corregí los importes."
        );
        return;
      }
      if (this.pagadoDeMas > 0.009 && !String(this.form.proveedor || "").trim() && !String(this.form.cuit || "").trim()) {
        this.toast.warning("Para dejar la diferencia a favor hace falta el proveedor.");
        return;
      }
      this.loading = true;
      try {
        const ok = await guardarConConfirmaciones({
          enviar: (permitir) => this.enviar(permitir),
          cheques: this.form.cheques,
          onPagaDeMas: () => { this.form.saldo_a_favor = true; },
        });
        if (!ok) return;
        this.$router.push(this.volver || { name: "Gastos", params: { obraId: this.obraId } });
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al guardar");
      } finally {
        this.loading = false;
      }
    },
  },
  async mounted() {
    try { this.catalogo = await cargarCatalogo(); } catch { this.catalogo = []; }
    cargarCuentasBancarias().then((c) => { this.cuentas = c; }).catch(() => {});
    cargarProveedores().then((l) => { this.proveedores = l; }).catch(() => {});
    cargarBancos().then((l) => { this.bancos = l; }).catch(() => {});
    api.get("/socios").then(({ data }) => { this.socios = (data.socios || []).filter((s) => s.activo); }).catch(() => {});
    api.get("/cajas").then(({ data }) => { this.cajas = data.cajas || []; }).catch(() => {});
    api.get("/obras").then(({ data }) => {
      this.obras = (data || []).filter((o) => o.activa !== false);
    }).catch(() => {});
    api.get("/cuentas-relacionadas").then(({ data }) => {
      this.cuentasRelacionadas = (data.cuentas || []).filter((c) => c.activo !== false);
    }).catch(() => {});
    api.get("/inversiones/bienes", { params: { estado: "activo" } })
      .then(({ data }) => { this.bienes = data.bienes || []; }).catch(() => {});
    if (this.esEdicion) this.cargarGasto();
    // Desde el menú Gastos: la categoría viene elegida.
    else if (this.$route.query.tipo) this.form.tipo = this.$route.query.tipo;
  },
};
</script>

<style scoped>
.usar-emitido { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 4px 0 12px; font-size: 0.85rem; }
.usar-emitido select { padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; max-width: 100%; }
.ya-emitido { flex: 1 0 100%; font-size: 0.8rem; font-weight: 700; color: #047857; background: rgba(16,185,129,0.1); border-radius: 6px; padding: 4px 8px; }
/* El reparto entre obras: cuanto va a cada una dentro de la misma factura. */
.tilde-reparto, .tilde-factura {
  display: inline-flex; align-items: center; gap: 8px; cursor: pointer;
  font-size: .88rem; font-weight: 600; color: var(--color-text); margin: 10px 0 6px;
}
.tilde-factura { font-weight: 500; font-size: .84rem; margin: 0; }
.partes-box {
  flex: 1 0 100%; margin-top: 8px; padding: 8px 10px;
  background: rgba(180, 83, 9, .05); border-radius: 8px; border: 1px dashed var(--color-accent-dim);
}
.parte-row { display: flex; gap: 8px; align-items: center; margin-top: 6px; }
.parte-row select { flex: 1; min-width: 160px; }
.parte-row input { flex: 0 0 130px; }
.parte-row select, .parte-row input {
  padding: 5px 8px; font-size: .84rem;
  border: 1px solid var(--color-accent-dim); border-radius: 5px;
}
.parte-row .der { text-align: right; }
.parte-row .hueco { display: inline-block; width: 26px; }
.partes-pie {
  display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap;
  gap: 8px; margin-top: 8px; font-size: .82rem; color: var(--color-text-muted);
}
.partes-pie .ok { color: #0ca30c; font-weight: 600; }
.partes-pie .mal { color: #d03b3b; font-weight: 600; }
.btn-link {
  background: none; border: none; color: var(--color-accent);
  cursor: pointer; font-size: .82rem; font-weight: 600; padding: 2px 0;
}

.reemplazo-box { margin: 0; flex: 1 0 100%; background: rgba(180,83,9,0.07); border-radius: 8px; padding: 8px 10px; }
.reemplazo-box small { color: #b45309; }
.cheques-section {
  margin-top: 20px;
  padding: 16px;
  background: var(--color-surface-2);
  border-radius: var(--radius-md);
  border: 1.5px solid var(--color-accent-dim);
}
/* Una factura de la compra: en pantalla chica cada campo baja solo. */
.factura-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: flex-end;
  margin-top: 10px;
  padding: 10px;
  border-radius: 10px;
  background: var(--color-surface-2);
}
.tercero-box { flex: 1 0 100%; display: flex; flex-wrap: wrap; gap: 10px; padding: 8px 10px; border-radius: 8px; background: rgba(14,116,144,0.08); order: 10; }
.tercero-box small { font-size: 0.78rem; color: var(--color-text-muted); }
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
.pago-aparte { margin: 6px 0 0; font-size: 0.8rem; color: #1e3a5f; }
.ya-pagado-nota { margin: 12px 0 0; font-size: 0.8rem; color: var(--color-text-muted); }
.contado-box { margin-top: 14px; padding: 10px 12px; border-radius: 8px; background: rgba(21,128,61,0.08); }
.contado-check { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 0.88rem; cursor: pointer; }
.contado-check input { width: auto; }
.contado-campos { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px; }
.contado-campos small { font-size: 0.78rem; color: var(--color-text-muted); }
.contado-box small { font-size: 0.78rem; color: var(--color-text-muted); }
.link-contado {
  margin-top: 8px; background: none; border: none; padding: 0; cursor: pointer;
  color: var(--color-accent); font-size: 0.82rem; font-weight: 700;
}
.factura-row.nota-credito { border-left: 4px solid #dc2626; }
.factura-row.nota-debito { border-left: 4px solid #d97706; }
.cheque-row {
  display: flex;
  gap: 10px;
  align-items: flex-end;
  margin-bottom: 12px;
  flex-wrap: wrap;
}
.btn-sm-delete {
  padding: 8px 10px;
  background: rgba(220,38,38,0.12);
  color: #dc2626;
  border: none;
  border-radius: 8px;
  cursor: pointer;
  font-size: 0.85rem;
  height: 40px;
}
/* Los estilos de comprobantes viven en ComprobantesInput.vue */
.paga-otros { flex: 1 0 100%; display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border-radius: 8px; background: #fff7ed; border: 1px dashed #fdba74; font-size: 0.82rem; }
.paga-otros-tilde { display: flex; align-items: center; gap: 8px; font-weight: 600; cursor: pointer; }
.paga-otros-tilde input { width: auto; }
.rubro-factura { flex: 1 0 100%; display: flex; gap: 10px; flex-wrap: wrap; padding: 8px 10px; border-radius: 8px; background: #f0f6ff; border: 1px dashed #93c5fd; }
</style>