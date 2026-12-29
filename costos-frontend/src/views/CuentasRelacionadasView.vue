<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div class="card-title" style="margin:0;">🤝 Cuentas con otras empresas</div>
        <!-- Registrar no puede depender de haber hecho clic en una empresa: los
             botones van acá arriba, a la vista, y la empresa se elige adentro. -->
        <div v-if="authStore.canModify" style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn-action" @click="abrirObligacion()">
            <i class="fas fa-plus"></i> Registrar deuda o crédito
          </button>
          <button class="btn-action btn-plano" @click="empezarCancelacion()">
            Registrar devolución o cobro
          </button>
          <button class="btn-action btn-plano" @click="abrirNuevaCuenta">
            <i class="fas fa-building"></i> Nueva empresa
          </button>
        </div>
      </div>
      <p class="ayuda">
        Lo que nos debemos con otras empresas, UTE y socios: en pesos, en dólares o en materiales
        (los materiales van aparte, por cantidad: no suman a la plata ni al flujo de caja).
        Va en los dos sentidos: <strong>lo que le debemos</strong> a la otra empresa y
        <strong>lo que nos debe</strong> a nosotros (cuando pagamos algo suyo o le prestamos).
        Se registra a mano: el importe lo decide la contadora.
        <template v-if="authStore.canModify">
          Con <strong>Registrar deuda o crédito</strong> se carga el movimiento —hay que elegir la empresa
          adentro—, y con <strong>Registrar devolución o cobro</strong> se cancela lo que ya se devolvió o se cobró.
        </template>
      </p>
    </div>

    <!-- Recordatorio: pagos de otras empresas sin deuda registrada -->
    <div class="card aviso" v-if="pendientes.length">
      <div class="card-title">⏳ Pagos que hizo otra empresa y todavía no tienen su deuda registrada</div>
      <div class="table-wrapper">
        <table>
          <thead>
            <tr><th>Fecha</th><th>Lo pagó</th><th>Gasto</th><th>Factura</th><th>Obra</th><th class="num">Importe</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="p in pendientes" :key="p.pago_id">
              <td>{{ formatFecha(p.fecha) }}</td>
              <td><strong>{{ p.tercero }}</strong></td>
              <td>{{ p.descripcion || '—' }}<span v-if="p.proveedor" class="sub"> · {{ p.proveedor }}</span></td>
              <td>{{ p.nro_comprobante || '—' }}</td>
              <td>{{ p.obra || '—' }}</td>
              <td class="num">$ {{ fmt(p.importe) }}</td>
              <td><button v-if="authStore.canModify" class="btn-sm btn-ok" @click="registrarDesdePago(p)">Registrar deuda</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Los préstamos con interés mensual: cada mes cumplido queda acá hasta
         que se registra. Registrarlo suma la deuda o el crédito de intereses,
         aparte del capital; no mueve plata (eso pasa al pagarlo o cobrarlo). -->
    <div class="card aviso" v-if="intereses.length">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div class="card-title" style="margin:0;">📈 Intereses de préstamos a registrar</div>
        <button v-if="authStore.canModify && intereses.length > 1" class="btn-sm btn-ok" :disabled="guardando" @click="registrarIntereses(intereses)">
          Registrar todos ({{ intereses.length }})
        </button>
      </div>
      <p class="ayuda" style="margin-top:6px;">
        Se cumplió un mes más de estos préstamos. El interés se calcula sobre el capital que se seguía debiendo ese día.
      </p>
      <div class="table-wrapper">
        <table>
          <thead>
            <tr><th>Se cumplió</th><th>Empresa</th><th></th><th>Préstamo</th><th class="num">Capital</th><th class="num">Tasa</th><th class="num">Interés</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="x in intereses" :key="`${x.obligacion_id}-${x.mes}`">
              <td>{{ formatFecha(x.fecha) }}<span class="sub bloque">mes {{ x.mes }}</span></td>
              <td><strong>{{ x.cuenta }}</strong></td>
              <td><span :class="['badge', x.sentido === 'debemos' ? 'b-deuda' : 'b-credito']">{{ x.sentido === 'debemos' ? 'Le debemos' : 'Nos debe' }}</span></td>
              <td>{{ x.concepto }}</td>
              <td class="num">{{ simbolo(x.moneda) }} {{ fmt(x.capital) }}</td>
              <td class="num">{{ fmtCant(x.tasa) }}%</td>
              <td class="num"><strong>{{ simbolo(x.moneda) }} {{ fmt(x.interes) }}</strong></td>
              <td><button v-if="authStore.canModify" class="btn-sm btn-ok" :disabled="guardando" @click="registrarIntereses([x])">Registrar</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Las cuentas y su saldo -->
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title">Saldos</div>
      <p v-if="cuentas.length" class="ayuda" style="margin-top:0;">
        Tocá una empresa para ver sus movimientos y su detalle.
      </p>
      <div v-if="!cuentas.length" class="vacio">Todavía no hay empresas cargadas. Empezá con "Nueva empresa".</div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr><th>Empresa</th><th>Tipo</th><th>En pesos</th><th>En dólares</th><th>Materiales</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="f in filasSaldos" :key="f.c.id" class="clic" :class="{ sel: detalle?.cuenta?.id === f.c.id }" @click="verDetalle(f.c.id)">
              <td><strong>{{ f.c.nombre }}</strong></td>
              <td>{{ labelTipoCuenta(f.c.tipo) }}</td>
              <!-- Los dos sentidos, no solo el neto: con Falube la lista de MDF decía
                   solo "Nos debe" y no se veía lo que Falube nos había prestado.
                   Cuenta solo lo vencido; lo de cheques que no vencieron va aparte. -->
              <td v-for="m in ['ARS', 'USD']" :key="m">
                <template v-if="f.por[m].vacio">
                  <span class="sub">Sin saldo</span>
                </template>
                <template v-else>
                  <span v-if="f.por[m].debemos >= 0.01" class="neg bloque">Le debemos {{ simbolo(m) }} {{ fmt(f.por[m].debemos) }}</span>
                  <span v-if="f.por[m].nos_deben >= 0.01" class="pos bloque">Nos debe {{ simbolo(m) }} {{ fmt(f.por[m].nos_deben) }}</span>
                  <span v-if="f.por[m].debemos >= 0.01 && f.por[m].nos_deben >= 0.01" class="sub bloque">
                    Neto: {{ f.por[m].neto >= 0 ? 'nos debe' : 'le debemos' }} {{ simbolo(m) }} {{ fmt(Math.abs(f.por[m].neto)) }}
                  </span>
                  <span v-if="f.por[m].av_debemos >= 0.01" class="a-vencer-txt bloque">A vencer, le vamos a deber {{ simbolo(m) }} {{ fmt(f.por[m].av_debemos) }}</span>
                  <span v-if="f.por[m].av_nos_deben >= 0.01" class="a-vencer-txt bloque">A vencer, nos va a deber {{ simbolo(m) }} {{ fmt(f.por[m].av_nos_deben) }}</span>
                </template>
              </td>
              <td>
                <template v-for="s in ['debemos', 'nos_deben']" :key="s">
                  <span v-if="materialesPendientes(f.c, s).length" :class="[s === 'debemos' ? 'neg' : 'pos', 'bloque']">
                    {{ s === 'debemos' ? 'Le debemos' : 'Nos debe' }}
                    {{ materialesPendientes(f.c, s).slice(0, 2).map((x) => textoMaterial(x, s)).join(', ') }}<template v-if="materialesPendientes(f.c, s).length > 2"> y {{ materialesPendientes(f.c, s).length - 2 }} más</template>
                  </span>
                </template>
                <span v-if="!f.c.saldos.materiales_pendientes" class="sub">—</span>
              </td>
              <td><button class="btn-sm" @click.stop="verDetalle(f.c.id)">Ver movimientos</button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="cuentasSoloIva.length" class="sub" style="margin:8px 0 0;">
        {{ cuentasSoloIva.map((x) => x.nombre).join(', ') }}: solo tienen facturas por cuenta de otra empresa (solo IVA),
        no deudas ni créditos. Están en
        <router-link :to="{ name: 'FacturasOtraEmpresa' }">Control y cierre → Facturas por cuenta de otra empresa</router-link>.
      </p>
    </div>

    <!-- Detalle de una cuenta -->
    <div class="card" v-if="detalle">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div class="card-title" style="margin:0;">{{ detalle.cuenta.nombre }}</div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <!-- El estado de cuenta para bajar y mandar: cómo se compone la deuda y
               cómo se fue pagando (pedido de la contadora de MDF, 02/12/2026). -->
          <button class="btn-action btn-plano" @click="descargarPdf" :disabled="descargandoPdf" title="Cómo se compone la deuda y cómo se fue pagando">
            <i class="fas fa-file-pdf"></i> {{ descargandoPdf ? 'Armando el PDF…' : 'Descargar PDF' }}
          </button>
          <template v-if="authStore.canModify">
          <button class="btn-action" @click="abrirObligacion()">Registrar deuda o crédito</button>
          <button class="btn-action btn-plano" @click="abrirCancelacion()" :disabled="!conSaldo.length">Registrar devolución o cobro</button>
          <button class="btn-action btn-plano" @click="abrirCompensacion()" :disabled="!puedeCompensar"
            :title="puedeCompensar ? 'Cancelar lo que le debemos contra lo que nos debe, sin plata' : 'Hace falta que le debamos algo y que nos deba algo, en pesos'">
            Compensar
          </button>
          </template>
        </div>
      </div>

      <!-- La cuenta de la empresa de un vistazo: lo que nos prestó, lo que le
           fuimos devolviendo y lo que queda; y lo mismo al revés. Es desde el
           principio, no del mes que se esté mirando. Cuenta solo lo vencido: lo
           que es por cheques que todavía no vencieron va en su renglón y no suma
           (un socio, 16/11/2026). -->
      <div class="cuenta-resumen">
        <template v-for="m in ['ARS', 'USD']" :key="m">
          <div v-if="detalle.saldos.por_moneda[m].debemos > 0" class="cr-bloque debemos">
            <div class="cr-titulo">Nos prestó<template v-if="m === 'USD'"> (en dólares)</template></div>
            <div class="cr-fila"><span>Total que nos prestó</span><strong>{{ simbolo(m) }} {{ fmt(resumenVencido[m].debemos) }}</strong></div>
            <div class="cr-fila"><span>Le devolvimos</span><strong>{{ simbolo(m) }} {{ fmt(detalle.saldos.por_moneda[m].pagado) }}</strong></div>
            <div v-if="m === 'ARS' && compensadoTotal > 0" class="cr-fila sub"><span>· de eso, compensado sin plata</span><span>$ {{ fmt(compensadoTotal) }}</span></div>
            <div class="cr-fila saldo"><span>Le seguimos debiendo</span><strong>{{ simbolo(m) }} {{ fmt(resumenVencido[m].saldo_debemos) }}</strong></div>
            <template v-if="detalle.saldos_intereses?.por_moneda[m].debemos > 0">
              <div class="cr-fila sub"><span>· de capital</span><span>{{ simbolo(m) }} {{ fmt(resumenVencido[m].capital_debemos) }}</span></div>
              <div class="cr-fila sub"><span>· de intereses (generados {{ simbolo(m) }} {{ fmt(detalle.saldos_intereses.por_moneda[m].debemos) }}, pagados {{ simbolo(m) }} {{ fmt(detalle.saldos_intereses.por_moneda[m].pagado) }})</span><span>{{ simbolo(m) }} {{ fmt(detalle.saldos_intereses.por_moneda[m].saldo_debemos) }}</span></div>
            </template>
            <DetalleAVencer v-if="resumenVencido[m].av_debemos > 0" titulo="Deuda a vencer" :moneda="m"
              :total="resumenVencido[m].av_debemos" :obligaciones="obligacionesAVencer('debemos', m)" usar-saldo />
            <div class="cr-barra"><div :style="{ width: pctDevuelto(detalle.saldos.por_moneda[m].pagado, resumenVencido[m].debemos) + '%' }"></div></div>
          </div>
          <div v-if="detalle.saldos.por_moneda[m].nos_deben > 0" class="cr-bloque nos-deben">
            <div class="cr-titulo">Le prestamos<template v-if="m === 'USD'"> (en dólares)</template></div>
            <div class="cr-fila"><span>Total que le prestamos</span><strong>{{ simbolo(m) }} {{ fmt(resumenVencido[m].nos_deben) }}</strong></div>
            <div class="cr-fila"><span>Nos devolvió</span><strong>{{ simbolo(m) }} {{ fmt(detalle.saldos.por_moneda[m].cobrado) }}</strong></div>
            <div v-if="m === 'ARS' && compensadoTotal > 0" class="cr-fila sub"><span>· de eso, compensado sin plata</span><span>$ {{ fmt(compensadoTotal) }}</span></div>
            <div class="cr-fila saldo"><span>Nos sigue debiendo</span><strong>{{ simbolo(m) }} {{ fmt(resumenVencido[m].saldo_nos_deben) }}</strong></div>
            <template v-if="detalle.saldos_intereses?.por_moneda[m].nos_deben > 0">
              <div class="cr-fila sub"><span>· de capital</span><span>{{ simbolo(m) }} {{ fmt(resumenVencido[m].capital_nos_deben) }}</span></div>
              <div class="cr-fila sub"><span>· de intereses (generados {{ simbolo(m) }} {{ fmt(detalle.saldos_intereses.por_moneda[m].nos_deben) }}, cobrados {{ simbolo(m) }} {{ fmt(detalle.saldos_intereses.por_moneda[m].cobrado) }})</span><span>{{ simbolo(m) }} {{ fmt(detalle.saldos_intereses.por_moneda[m].saldo_nos_deben) }}</span></div>
            </template>
            <DetalleAVencer v-if="resumenVencido[m].av_nos_deben > 0" titulo="Crédito a vencer" :moneda="m"
              :total="resumenVencido[m].av_nos_deben" :obligaciones="obligacionesAVencer('nos_deben', m)" usar-saldo />
            <div class="cr-barra"><div :style="{ width: pctDevuelto(detalle.saldos.por_moneda[m].cobrado, resumenVencido[m].nos_deben) + '%' }"></div></div>
          </div>
          <!-- La deuda general: lo que le debemos menos lo que nos debe. Es el
               saldo del último mes de "Mes a mes" (pedido de la contadora de MDF, 27/11/2026). -->
          <div v-if="cuentaCorriente[m].length" class="cr-bloque neto">
            <div class="cr-titulo">Saldo de la cuenta<template v-if="m === 'USD'"> (en dólares)</template></div>
            <div class="cr-fila saldo">
              <span>{{ textoSaldo(netoVencido(m), 'En total le debemos', 'En total nos debe') }}</span>
              <strong>{{ simbolo(m) }} {{ fmt(Math.abs(netoVencido(m))) }}</strong>
            </div>
            <div class="cr-fila sub"><span>Lo que le seguimos debiendo menos lo que nos sigue debiendo</span></div>
            <div v-if="Math.abs(netoAVencer(m)) > 0.005" class="cr-fila sub a-vencer-txt">
              <span>Con lo a vencer, {{ textoSaldo(netoVencido(m) + netoAVencer(m), 'le vamos a deber', 'nos va a deber') }}</span>
              <span>{{ simbolo(m) }} {{ fmt(Math.abs(netoVencido(m) + netoAVencer(m))) }}</span>
            </div>
          </div>
        </template>
        <p v-if="!tieneMovimientos" class="sub">Todavía no tiene deudas ni créditos cargados.</p>
      </div>

      <div class="resumen" v-if="hayDiferencias">
        Diferencias de cotización y de cambio acumuladas:
        <strong v-for="(v, m) in detalle.saldos.diferencias" :key="m" v-show="v">
          {{ simbolo(m) }} {{ fmt(v) }}
        </strong>
      </div>

      <!-- Mes a mes, como una cuenta corriente: con qué saldo empezó y terminó
           cada mes (utils/cuentaCorriente.js). Lo pidió la contadora de MDF el
           27/11/2026: "que tome los saldos de cada mes". -->
      <details v-if="!mes && filasCC.length" class="cc" open>
        <summary>Mes a mes: con qué saldo empezó y terminó cada mes</summary>
        <div class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Mes</th><th class="num">Al empezar</th><th class="num">+ Nos prestó</th><th class="num">− Le devolvimos</th>
                <th class="num">− Le prestamos</th><th class="num">+ Nos devolvió</th><th class="num">Al terminar</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="f in filasCC" :key="f.moneda + f.mes" class="clic" title="Ver el mes" @click="mes = f.mes">
                <td>{{ nombreMes(f.mes) }}<span v-if="f.moneda === 'USD'" class="sub"> (US$)</span></td>
                <td class="num"><span :class="claseSaldo(f.inicial)">{{ fmt(Math.abs(f.inicial)) }}</span><span class="sub bloque">{{ textoSaldo(f.inicial) }}</span></td>
                <td class="num">{{ f.nos_presto ? fmt(f.nos_presto) : '—' }}</td>
                <td class="num">
                  {{ f.le_devolvimos ? fmt(f.le_devolvimos) : '—' }}
                  <span v-if="f.compensado" class="sub bloque">compensado {{ fmt(f.compensado) }}</span>
                </td>
                <td class="num">{{ f.le_prestamos ? fmt(f.le_prestamos) : '—' }}</td>
                <td class="num">
                  {{ f.nos_devolvio ? fmt(f.nos_devolvio) : '—' }}
                  <span v-if="f.compensado" class="sub bloque">compensado {{ fmt(f.compensado) }}</span>
                </td>
                <td class="num"><strong :class="claseSaldo(f.final)">{{ fmt(Math.abs(f.final)) }}</strong><span class="sub bloque">{{ textoSaldo(f.final) }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="sub" style="margin:6px 0 0;">
          Cada devolución o cobro cuenta en el mes en que se hizo, aunque pague deudas de meses anteriores. Lo compensado
          baja los dos lados por lo mismo y no cambia el saldo. Lo que es por cheques que todavía no vencieron no suma.
          Tocá un mes para ver su detalle.
        </p>
      </details>

      <!-- Por mes: con el tiempo la lista se hace larga y se mezcla todo. El
           saldo de arriba sigue siendo el de siempre, el de todos los meses. -->
      <div class="filtro-mes">
        <button class="btn-sm" @click="moverMes(-1)" :disabled="!mes" title="Mes anterior">◀</button>
        <input type="month" v-model="mes" />
        <button class="btn-sm" @click="moverMes(1)" :disabled="!mes" title="Mes siguiente">▶</button>
        <button class="btn-sm" :class="{ activo: !mes }" @click="mes = ''">Todos los meses</button>
        <span v-if="mes" class="sub">
          {{ obligacionesDelMes.length }} deuda(s) o crédito(s) y {{ cancelacionesDelMes.length }} devolución(es) o cobro(s) en {{ mesLargo }}.
          El saldo de arriba es el de todos los meses.
        </span>
      </div>

      <!-- Los totales del período que se está mirando: lo que se prestó y se
           devolvió en el mes, y cómo quedó la cuenta con lo que pasó en él. -->
      <div v-if="mes && totalesDelMes.length" class="cuenta-resumen mes">
        <div v-for="t in totalesDelMes" :key="t.moneda" class="cr-bloque">
          <div class="cr-titulo">Totales de {{ mesLargo }}<template v-if="t.moneda === 'USD'"> (en dólares)</template></div>
          <!-- Cuenta solo lo vencido. Lo que es por cheques que todavía no
               vencieron va abajo, aparte y sin sumar: hasta que se paguen, esa
               plata no salió (un socio, 13 y 16/11/2026). -->
          <!-- Como una cuenta corriente: el saldo con que empezó, lo del mes y el
               saldo con que terminó (antes restaba las devoluciones del mes como
               si fueran solo de él, y julio de MDF daba "nos quedó debiendo 151 M"). -->
          <div class="cr-fila"><span>Al empezar el mes: {{ textoSaldo(t.inicial) }}</span><strong>{{ simbolo(t.moneda) }} {{ fmt(Math.abs(t.inicial)) }}</strong></div>
          <div class="cr-fila" v-if="t.nos_presto"><span>+ Nos prestó</span><strong>{{ simbolo(t.moneda) }} {{ fmt(t.nos_presto) }}</strong></div>
          <div class="cr-fila" v-if="t.le_devolvimos"><span>− Le devolvimos</span><strong>{{ simbolo(t.moneda) }} {{ fmt(t.le_devolvimos) }}</strong></div>
          <div class="cr-fila" v-if="t.le_prestamos"><span>− Le prestamos</span><strong>{{ simbolo(t.moneda) }} {{ fmt(t.le_prestamos) }}</strong></div>
          <div class="cr-fila" v-if="t.nos_devolvio"><span>+ Nos devolvió</span><strong>{{ simbolo(t.moneda) }} {{ fmt(t.nos_devolvio) }}</strong></div>
          <div class="cr-fila sub" v-if="t.compensado"><span>Compensado, sin plata (no cambia el saldo)</span><span>{{ simbolo(t.moneda) }} {{ fmt(t.compensado) }}</span></div>
          <div class="cr-fila saldo">
            <span>Al terminar el mes: {{ textoSaldo(t.final) }}</span>
            <strong>{{ simbolo(t.moneda) }} {{ fmt(Math.abs(t.final)) }}</strong>
          </div>
          <DetalleAVencer v-if="t.deuda_a_vencer" titulo="Deuda a vencer" :moneda="t.moneda"
            :total="t.deuda_a_vencer" :obligaciones="obligacionesAVencer('debemos', t.moneda, true)" />
          <DetalleAVencer v-if="t.credito_a_vencer" titulo="Crédito a vencer" :moneda="t.moneda"
            :total="t.credito_a_vencer" :obligaciones="obligacionesAVencer('nos_deben', t.moneda, true)" />
        </div>
      </div>

      <!-- Los materiales, aparte de la plata: qué y cuánto debe cada uno (un socio, 22/12/2026). -->
      <section v-if="detalle.materiales?.length" class="materiales">
        <h4>🧱 Materiales prestados</h4>
        <p class="sub">Van por cantidad y aparte: no suman al saldo en plata ni entran al flujo de caja. Es lo de todos los meses.</p>
        <div class="table-wrapper">
          <table>
            <thead><tr><th>Material</th><th>Unidad</th><th class="num">Le debemos</th><th class="num">Nos debe</th></tr></thead>
            <tbody>
              <tr v-for="x in detalle.materiales" :key="x.clave">
                <td><strong>{{ x.material }}</strong></td>
                <td>{{ x.unidad || '—' }}</td>
                <td v-for="s in ['debemos', 'nos_deben']" :key="s" class="num">
                  <strong v-if="x[s].pendiente > 0" :class="s === 'debemos' ? 'neg' : 'pos'">{{ fmtCant(x[s].pendiente) }}</strong>
                  <span v-else class="sub">{{ x[s].prestado ? 'todo devuelto' : '—' }}</span>
                  <span v-if="x[s].devuelto > 0" class="sub bloque">prestado {{ fmtCant(x[s].prestado) }} · devuelto {{ fmtCant(x[s].devuelto) }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <details class="cc" :open="!!mes">
          <summary>Cada préstamo de materiales{{ mes ? ` de ${mesLargo}` : '' }} ({{ materialesDelMes.length }})</summary>
          <div v-if="materialesDelMes.length" class="table-wrapper">
            <table>
              <thead><tr><th>Fecha</th><th></th><th>Material</th><th class="num">Cantidad</th><th class="num">Devuelto</th><th class="num">Falta</th><th>Cotización</th><th></th></tr></thead>
              <tbody>
                <tr v-for="o in materialesDelMes" :key="o.id">
                  <td>{{ formatFecha(o.fecha) }}</td>
                  <td><span :class="['badge', o.sentido === 'debemos' ? 'b-deuda' : 'b-credito']">{{ o.sentido === 'debemos' ? 'Nos prestó' : 'Le prestamos' }}</span></td>
                  <td><strong>{{ o.material_descripcion }}</strong>
                    <span v-if="o.concepto && o.concepto !== o.material_descripcion" class="sub bloque">{{ o.concepto }}</span>
                    <span v-if="o.observaciones" class="sub bloque">{{ o.observaciones }}</span></td>
                  <td class="num">{{ fmtCant(o.cantidad) }} {{ o.material_unidad || '' }}</td>
                  <td class="num">{{ o.cantidad_devuelta ? fmtCant(o.cantidad_devuelta) : '—' }}</td>
                  <td class="num"><strong>{{ fmtCant(o.cantidad_pendiente) }}</strong></td>
                  <td class="sub">{{ o.cotizacion_recepcion ? `${simbolo(o.moneda)} ${fmt(o.cotizacion_recepcion)} c/u` : '—' }}</td>
                  <td class="acciones">
                    <button v-if="authStore.canModify" class="btn-sm btn-edit" title="Editar" @click="abrirEdicion(o)">✏️</button>
                    <button v-if="authStore.isAdmin" class="btn-sm btn-delete" title="Eliminar" @click="borrarObligacion(o)">🗑</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="vacio">Sin materiales prestados en {{ mesLargo }}.</div>
        </details>
      </section>

      <h4>Deudas y créditos en plata</h4>
      <div v-if="!obligacionesDelMes.length" class="vacio">{{ mes ? `Sin movimientos en ${mesLargo}.` : 'Sin movimientos.' }}</div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr><th>Fecha</th><th></th><th>Qué</th><th>Origen</th><th class="num">Valor</th><th class="num">Pendiente</th><th>Diferencia</th><th>Estado</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="o in obligacionesDelMes" :key="o.id">
              <td>{{ formatFecha(o.fecha) }}</td>
              <td><span :class="['badge', o.sentido === 'debemos' ? 'b-deuda' : 'b-credito']">{{ o.sentido === 'debemos' ? 'Le debemos' : 'Nos debe' }}</span></td>
              <td>
                <strong>{{ o.concepto }}</strong>
                <span v-if="o.moneda === 'USD'" class="sub bloque">💵 En dólares · TC al recibir $ {{ fmt(o.tipo_cambio) }}</span>
                <span v-if="o.interes_de_id" class="badge b-interes">Interés · mes {{ o.interes_mes }}</span>
                <span v-else class="sub bloque">
                  <template v-if="o.tasa_interes_mensual">📈 {{ fmtCant(o.tasa_interes_mensual) }}% de interés mensual</template>
                  <a v-if="authStore.canModify" href="#" class="link-interes" @click.prevent="cambiarTasa(o)">
                    {{ o.tasa_interes_mensual ? 'cambiar' : '+ interés mensual' }}
                  </a>
                </span>
              </td>
              <td>
                <span v-if="o.origen">{{ o.origen.descripcion }}<span class="sub"> · {{ o.origen.nro_comprobante ? `Fac ${o.origen.nro_comprobante}` : '' }} {{ o.origen.obra || '' }}</span></span>
                <span v-else class="sub">—</span>
                <!-- El rubro es el del gasto: con él cuenta en el flujo de caja. -->
                <span v-if="o.origen && o.sentido === 'debemos'" class="sub bloque">
                  Rubro: <strong>{{ o.origen.rubro || 'sin rubro' }}</strong><template v-if="o.origen.concepto"> · {{ o.origen.concepto }}</template>
                </span>
              </td>
              <td class="num">{{ simbolo(o.moneda) }} {{ fmt(o.importe) }}</td>
              <td class="num">
                <strong>{{ simbolo(o.moneda) }} {{ fmt(o.saldo) }}</strong>
              </td>
              <td>
                <span v-for="(v, m) in o.diferencias" :key="m" :class="claseDiferencia(o.sentido, v)">{{ simbolo(m) }} {{ fmt(v) }}</span>
                <span v-if="!Object.keys(o.diferencias || {}).length" class="sub">—</span>
              </td>
              <td>
                <span :class="['badge', `e-${o.estado}`]">{{ labelEstado(o.estado) }}</span>
                <span v-if="o.a_vencer" class="badge b-a-vencer" :title="`Cheque N° ${o.cheque.numero}: todavía no venció`">A vencer · {{ formatFecha(o.cheque.fecha_vencimiento) }}</span>
              </td>
              <td class="acciones">
                <button v-if="authStore.canModify" class="btn-sm btn-edit" title="Editar" @click="abrirEdicion(o)">✏️</button>
                <button v-if="authStore.isAdmin" class="btn-sm btn-delete" title="Eliminar" @click="borrarObligacion(o)">🗑</button>
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr v-for="t in pieObligaciones" :key="t.clave" :class="['total', { 'a-vencer-txt': t.clave.endsWith('-av') }]">
              <td colspan="4">{{ t.texto }}</td>
              <td class="num">{{ simbolo(t.moneda) }} {{ fmt(t.valor) }}</td>
              <td class="num">{{ simbolo(t.moneda) }} {{ fmt(t.pendiente) }}</td>
              <td colspan="3"></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <h4>Devoluciones y cobros</h4>
      <div v-if="!cancelacionesDelMes.length" class="vacio">{{ mes ? `Sin movimientos en ${mesLargo}.` : 'Sin movimientos.' }}</div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr><th>Fecha</th><th></th><th>Cómo</th><th>Qué cancela</th><th class="num">Entregado</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="c in cancelacionesDelMes" :key="c.id">
              <td>{{ formatFecha(c.fecha) }}</td>
              <td>
                <span v-if="c.compensa_con_id" class="badge b-comp">{{ c.sentido === 'pagamos' ? 'Compensado · le debíamos' : 'Compensado · nos debía' }}</span>
                <span v-else :class="['badge', c.sentido === 'pagamos' ? 'b-deuda' : 'b-credito']">{{ c.sentido === 'pagamos' ? 'Le devolvimos' : 'Nos pagó' }}</span>
              </td>
              <td>
                <template v-if="c.compensa_con_id">
                  Compensación, sin plata
                  <span class="sub bloque">Va junto con la otra mitad, por lo mismo: no entra al flujo de caja</span>
                </template>
                <template v-else>{{ labelMedio(c.medio) }}</template><span v-if="c.moneda === 'USD'"> en dólares</span>
                <span v-if="c.tipo_cambio" class="sub bloque">TC $ {{ fmt(c.tipo_cambio) }}</span>
                <span v-if="c.cheque" class="sub bloque">
                  N° {{ c.cheque.numero }}{{ c.cheque.banco ? ` · ${c.cheque.banco}` : '' }}<br />
                  Emisión {{ formatFecha(c.cheque.fecha_emision) }} · Vto {{ formatFecha(c.cheque.fecha_vencimiento) }}<br />
                  <template v-if="c.cheque.fecha_cobro">Cobrado el {{ formatFecha(c.cheque.fecha_cobro) }}</template>
                  <template v-else>Sin cobrar</template>
                </span>
                <span v-else-if="c.banco || c.referencia" class="sub bloque">{{ [c.banco, c.referencia].filter(Boolean).join(' · ') }}</span>
                <span v-if="c.compensa_con_id && c.observaciones" class="sub bloque">{{ c.observaciones }}</span>
              </td>
              <td>
                <div v-for="i in c.imputaciones" :key="i.obligacion_id" class="sub">
                  {{ i.material || i.concepto }}:
                  <template v-if="i.cantidad">{{ fmtCant(i.cantidad) }} {{ i.unidad || '' }}<template v-if="i.cotizacion_devolucion"> a {{ fmt(i.cotizacion_devolucion) }} c/u</template></template>
                  <template v-else>{{ fmt(i.importe) }}</template>
                  <span v-if="i.diferencia" :class="claseDiferencia(c.sentido === 'pagamos' ? 'debemos' : 'nos_deben', i.diferencia)">
                    · dif. {{ simbolo(i.moneda_diferencia) }} {{ fmt(i.diferencia) }}
                  </span>
                </div>
              </td>
              <td class="num"><span v-if="c.forma === 'materiales'" class="sub">en material</span><strong v-else>{{ simbolo(c.moneda) }} {{ fmt(c.importe) }}</strong></td>
              <td class="acciones-canc">
                <button v-if="authStore.isAdmin && c.forma !== 'materiales'" class="btn-sm btn-edit" title="Cambiar a qué deudas va"
                  @click="abrirReimputar(c)">✏️</button>
                <button v-if="authStore.isAdmin" class="btn-sm btn-delete" title="Eliminar" @click="borrarCancelacion(c)">🗑</button>
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr v-for="t in pieCancelaciones" :key="t.clave" class="total">
              <td colspan="4">{{ t.texto }}</td>
              <td class="num">{{ simbolo(t.moneda) }} {{ fmt(t.valor) }}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>

    <!-- Modal: nueva empresa -->
    <div v-if="modal === 'cuenta'" class="modal-overlay" @click.self="modal = null">
      <div class="modal-box">
        <div class="modal-header"><h3>Nueva empresa</h3><button class="modal-close" @click="modal = null">✕</button></div>
        <div class="modal-body">
          <div class="form-group"><label>Nombre *</label><input v-model="formCuenta.nombre" placeholder="Ej: Falube SA" /></div>
          <div class="form-group">
            <label>Tipo</label>
            <select v-model="formCuenta.tipo">
              <option value="empresa">Empresa</option><option value="ute">UTE</option>
              <option value="socio">Socio</option><option value="otro">Otro</option>
            </select>
          </div>
          <div class="form-group"><label>CUIT</label><input v-model="formCuenta.cuit" /></div>
          <button class="btn-action" style="width:100%;" :disabled="guardando || !formCuenta.nombre" @click="guardarCuenta">Guardar</button>
        </div>
      </div>
    </div>

    <!-- Modal: elegir la empresa antes de registrar una devolución o un cobro -->
    <div v-if="modal === 'elegir-cuenta'" class="modal-overlay" @click.self="modal = null">
      <div class="modal-box">
        <div class="modal-header"><h3>¿De qué empresa?</h3><button class="modal-close" @click="modal = null">✕</button></div>
        <div class="modal-body">
          <p class="ayuda">Elegí la empresa y se abre la devolución o el cobro con sus deudas y créditos pendientes.</p>
          <div class="form-group">
            <label>Empresa *</label>
            <select @change="elegirCuentaYCancelar(Number($event.target.value))">
              <option :value="null">Elegí la empresa</option>
              <option v-for="c in cuentas" :key="c.id" :value="c.id">{{ c.nombre }}</option>
            </select>
          </div>
        </div>
      </div>
    </div>

    <!-- Modal: deuda o crédito -->
    <div v-if="modal === 'obligacion'" class="modal-overlay" @click.self="modal = null">
      <div class="modal-box">
        <div class="modal-header"><h3>Registrar deuda o crédito</h3><button class="modal-close" @click="modal = null">✕</button></div>
        <div class="modal-body">
          <div class="form-group">
            <label>Empresa *</label>
            <select v-model.number="formOblig.cuenta_id">
              <option :value="null">Elegí la empresa</option>
              <option v-for="c in cuentas" :key="c.id" :value="c.id">{{ c.nombre }}</option>
            </select>
          </div>

          <div class="opciones">
            <label :class="{ activa: formOblig.sentido === 'debemos' }">
              <input type="radio" value="debemos" v-model="formOblig.sentido" /> Le debemos
            </label>
            <label :class="{ activa: formOblig.sentido === 'nos_deben' }">
              <input type="radio" value="nos_deben" v-model="formOblig.sentido" /> Nos debe
            </label>
          </div>

          <div class="opciones">
            <label :class="{ activa: formOblig.tipo === 'dinero' }">
              <input type="radio" value="dinero" v-model="formOblig.tipo" /> 💵 Dinero
            </label>
            <label :class="{ activa: formOblig.tipo === 'materiales' }">
              <input type="radio" value="materiales" v-model="formOblig.tipo" /> 🧱 Materiales
            </label>
          </div>

          <div class="fila">
            <div class="form-group"><label>Fecha *</label><input type="date" v-model="formOblig.fecha" :max="hoy" /></div>
            <div v-if="formOblig.tipo === 'dinero' || Number(formOblig.cotizacion_recepcion) > 0" class="form-group">
              <label>{{ formOblig.tipo === 'materiales' ? 'Moneda de la cotización' : 'Moneda' }}</label>
              <select v-model="formOblig.moneda">
                <option value="ARS">Pesos</option><option value="USD">Dólares</option>
              </select>
            </div>
          </div>

          <template v-if="formOblig.tipo === 'dinero'">
            <div class="fila">
              <div class="form-group">
                <label>Importe *</label>
                <input type="number" step="0.01" min="0" v-model="formOblig.importe" />
              </div>
              <div class="form-group" v-if="formOblig.moneda === 'USD'">
                <label>Tipo de cambio del día *</label>
                <input type="number" step="0.01" min="0" v-model="formOblig.tipo_cambio" placeholder="Pesos por dólar" />
              </div>
            </div>
            <small v-if="formOblig.moneda === 'USD'" class="nota">
              Si después se devuelve en pesos, la diferencia de cambio se calcula contra este tipo de cambio.
            </small>
            <div class="form-group" style="max-width:260px;">
              <label>Interés mensual % (opcional)</label>
              <input type="number" step="0.01" min="0" max="100" v-model="formOblig.tasa_interes_mensual" placeholder="Ej: 3 para un 3% por mes" />
            </div>
            <small v-if="Number(formOblig.tasa_interes_mensual) > 0" class="nota">
              Cada mes que se cumpla desde la fecha, el interés aparece arriba en "Intereses de préstamos a registrar",
              calculado sobre lo que se siga debiendo de capital
              <template v-if="Number(formOblig.importe) > 0">(el primer mes: {{ simbolo(formOblig.moneda) }} {{ fmt(Number(formOblig.importe) * Number(formOblig.tasa_interes_mensual) / 100) }})</template>.
            </small>
            <small v-if="formOblig.pago_id" class="nota">
              El importe arranca con lo que pagó la otra empresa. Si acordaron devolver otro importe (por ejemplo el neto), cambialo.
            </small>
          </template>

          <template v-else>
            <div class="form-group"><label>Material *</label><input v-model="formOblig.material_descripcion" list="materiales-cargados" placeholder="Ej: Cemento Loma Negra 50 kg" /></div>
            <datalist id="materiales-cargados"><option v-for="x in materialesDe(formOblig.cuenta_id)" :key="x.clave" :value="x.material" /></datalist>
            <div class="fila tres">
              <div class="form-group"><label>Cantidad *</label><input type="number" step="0.001" min="0" v-model="formOblig.cantidad" /></div>
              <div class="form-group"><label>Unidad</label><input v-model="formOblig.material_unidad" placeholder="bolsas, m³, kg" /></div>
              <div class="form-group"><label>Cotización c/u (opcional)</label><input type="number" step="0.01" min="0" v-model="formOblig.cotizacion_recepcion" /></div>
            </div>
            <div class="total" v-if="Number(formOblig.cantidad) > 0 && Number(formOblig.cotizacion_recepcion) > 0">
              Valor al recibir: {{ simbolo(formOblig.moneda) }} {{ fmt(Number(formOblig.cantidad) * Number(formOblig.cotizacion_recepcion)) }}
            </div>
            <small class="nota">
              Va aparte, por cantidad: no suma a la plata que se deben ni entra al flujo de caja.
              Escribí el material igual que las otras veces, así se suma todo junto.
            </small>
          </template>

          <div class="form-group"><label>{{ formOblig.tipo === 'materiales' ? 'Concepto (opcional: para qué obra, quién lo retiró)' : 'Concepto *' }}</label><input v-model="formOblig.concepto" /></div>
          <div class="form-group"><label>Observaciones</label><textarea rows="2" v-model="formOblig.observaciones"></textarea></div>
          <button class="btn-action" style="width:100%;" :disabled="guardando || !obligValida" @click="guardarObligacion">Registrar</button>
        </div>
      </div>
    </div>

    <!-- Modal: editar una deuda o crédito. El rubro es el del gasto que la
         originó y se guarda en él (pedido de la contadora de MDF, 24/11/2026). -->
    <div v-if="modal === 'editar-oblig' && formEdit" class="modal-overlay" @click.self="modal = null">
      <div class="modal-box">
        <div class="modal-header"><h3>Editar {{ formEdit.o.sentido === 'debemos' ? 'deuda' : 'crédito' }}</h3><button class="modal-close" @click="modal = null">✕</button></div>
        <div class="modal-body">
          <div class="form-group"><label>Concepto *</label><input v-model="formEdit.concepto" /></div>

          <template v-if="!formEdit.o.atada">
            <div class="fila">
              <div class="form-group"><label>Fecha *</label><input type="date" v-model="formEdit.fecha" :max="hoy" /></div>
              <div class="form-group" v-if="formEdit.o.tipo === 'dinero'">
                <label>Importe *</label>
                <input type="number" step="0.01" min="0" v-model="formEdit.importe" />
              </div>
            </div>
            <template v-if="formEdit.o.tipo === 'materiales'">
              <div class="form-group"><label>Material *</label><input v-model="formEdit.material_descripcion" list="materiales-editar" /></div>
              <datalist id="materiales-editar"><option v-for="x in detalle?.materiales || []" :key="x.clave" :value="x.material" /></datalist>
              <div class="fila tres">
                <div class="form-group"><label>Cantidad *</label><input type="number" step="0.001" min="0" v-model="formEdit.cantidad" /></div>
                <div class="form-group"><label>Unidad</label><input v-model="formEdit.material_unidad" /></div>
                <div class="form-group"><label>Cotización c/u (opcional)</label><input type="number" step="0.01" min="0" v-model="formEdit.cotizacion_recepcion" :disabled="formEdit.o.cantidad_devuelta > 0" /></div>
              </div>
              <small v-if="formEdit.o.cantidad_devuelta > 0" class="nota">Ya se devolvieron {{ fmtCant(formEdit.o.cantidad_devuelta) }}: la cantidad no puede quedar por debajo.</small>
            </template>
            <small v-else-if="formEdit.o.cancelado > 0" class="nota">
              Ya se devolvieron {{ simbolo(formEdit.o.moneda) }} {{ fmt(formEdit.o.cancelado) }}: el importe no puede quedar por debajo.
            </small>
          </template>
          <small v-else class="nota">
            {{ formatFecha(formEdit.o.fecha) }} · {{ simbolo(formEdit.o.moneda) }} {{ fmt(formEdit.o.importe) }}.
            La fecha y el importe {{ formEdit.o.atada }}.
          </small>

          <!-- El rubro: solo una deuda que viene de un gasto tiene. -->
          <template v-if="puedeElegirRubro">
            <div class="form-group">
              <label>Rubro *</label>
              <select v-model.number="formEdit.rubro_flujo_id" @change="formEdit.concepto_id = null">
                <option :value="null">Elegí el rubro</option>
                <optgroup v-for="grupo in rubrosPorCategoria" :key="grupo.categoria" :label="grupo.nombre">
                  <option v-for="r in grupo.rubros" :key="r.id" :value="r.id">{{ r.nombre }}</option>
                </optgroup>
              </select>
            </div>
            <div class="form-group" v-if="conceptosDelRubro.length">
              <label>Concepto del rubro *</label>
              <select v-model.number="formEdit.concepto_id">
                <option :value="null">Elegí el concepto</option>
                <option v-for="c in conceptosDelRubro" :key="c.id" :value="c.id">{{ c.nombre }}</option>
              </select>
            </div>
            <small class="nota">
              Es el rubro del gasto «{{ formEdit.o.origen.descripcion }}»{{ formEdit.o.origen.obra ? ` (${formEdit.o.origen.obra})` : '' }}:
              se cambia también en el gasto.
              <template v-if="entraAlFlujo">
                Con él cuenta en el flujo de caja del {{ formatFecha(formEdit.o.fecha) }},
                aunque lo haya pagado {{ detalle?.cuenta?.nombre || 'la otra empresa' }}; del otro lado entra la plata de esa empresa.
              </template>
              <template v-else-if="formEdit.o.pago_id">
                Es de antes del {{ formatFecha(detalle?.flujo_otra_empresa_desde) }}: va al costo de la obra, pero no al flujo de caja
                (esos meses quedaron como estaban).
              </template>
            </small>
          </template>
          <small v-else-if="formEdit.o.origen && formEdit.o.sentido === 'debemos'" class="nota">
            Rubro: {{ formEdit.o.origen.rubro || 'sin rubro' }}.
            {{ formEdit.o.origen.borrado ? 'El gasto está en la papelera.' : 'Este rubro se cambia desde el gasto (pide datos que acá no están).' }}
          </small>
          <small v-else-if="formEdit.o.sentido === 'debemos' && formEdit.o.tipo !== 'materiales'" class="nota">
            No viene de un gasto: es plata prestada, y en el flujo va como préstamo, sin rubro.
            Si la otra empresa le pagó a un proveedor por nosotros, cargá el gasto en la obra con «¿Quién lo pagó?» → esa empresa:
            así va a su rubro y la deuda nace sola.
          </small>

          <div class="form-group"><label>Observaciones</label><textarea rows="2" v-model="formEdit.observaciones"></textarea></div>
          <button class="btn-action" style="width:100%;" :disabled="guardando || !edicionValida" @click="guardarEdicion">Guardar</button>
        </div>
      </div>
    </div>

    <!-- Modal: devolución o cobro -->
    <div v-if="modal === 'cancelacion'" class="modal-overlay" @click.self="modal = null">
      <div class="modal-box ancho">
        <div class="modal-header"><h3>Registrar devolución o cobro — {{ detalle?.cuenta?.nombre }}</h3><button class="modal-close" @click="modal = null">✕</button></div>
        <div class="modal-body">
          <div class="opciones">
            <label :class="{ activa: formCanc.sentido === 'pagamos' }">
              <input type="radio" value="pagamos" v-model="formCanc.sentido" @change="limpiarImputaciones" /> Le devolvimos
            </label>
            <label :class="{ activa: formCanc.sentido === 'cobramos' }">
              <input type="radio" value="cobramos" v-model="formCanc.sentido" @change="limpiarImputaciones" /> Nos pagó
            </label>
          </div>

          <div class="opciones">
            <label :class="{ activa: formCanc.forma === 'dinero' }">
              <input type="radio" value="dinero" v-model="formCanc.forma" @change="limpiarImputaciones" /> 💵 En dinero
            </label>
            <label :class="{ activa: formCanc.forma === 'materiales' }">
              <input type="radio" value="materiales" v-model="formCanc.forma" @change="limpiarImputaciones" /> 🧱 Devolviendo material
            </label>
          </div>

          <div class="fila">
            <div class="form-group"><label>Fecha *</label><input type="date" v-model="formCanc.fecha" :max="hoy" /></div>
            <div class="form-group" v-if="formCanc.forma === 'dinero'">
              <label>Moneda</label>
              <select v-model="formCanc.moneda">
                <option value="ARS">Pesos</option><option value="USD">Dólares</option>
              </select>
            </div>
          </div>

          <template v-if="formCanc.forma === 'dinero'">
            <div class="fila">
              <div class="form-group">
                <label>Medio *</label>
                <select v-model="formCanc.medio">
                  <option value="efectivo">Efectivo</option>
                  <option value="transferencia">Transferencia</option>
                  <option value="echeq">Echeq</option>
                  <option value="cheque">Cheque físico</option>
                  <option value="compensacion">Compensación</option>
                  <option value="otro">Otro</option>
                </select>
              </div>
              <div class="form-group" v-if="necesitaTipoCambio">
                <label>Tipo de cambio del día *</label>
                <input type="number" step="0.01" min="0" v-model="formCanc.tipo_cambio" placeholder="Pesos por dólar" />
              </div>
            </div>

            <small v-if="formCanc.medio === 'compensacion'" class="nota aviso-sobra">
              Así cuenta como plata que salió (o entró) en el flujo de caja. Para cancelar lo que le debemos contra lo que
              nos debe, sin plata, cerrá esto y usá <strong>Compensar</strong>.
            </small>

            <div v-if="esCheque" class="cheque-box">
              <div class="fila">
                <div class="form-group"><label>N° de cheque *</label><input v-model="formCanc.cheque.numero" /></div>
                <div class="form-group" v-if="formCanc.sentido === 'pagamos'">
                  <label>Cuenta emisora</label>
                  <select v-model="formCanc.cheque.cuenta_bancaria_id" @change="aplicarCuenta(formCanc.cheque, cuentasBancarias, formCanc.medio === 'cheque')">
                    <option value="">—</option>
                    <option v-for="c in cuentasBancarias.filter((x) => x.activa)" :key="c.id" :value="c.id">{{ c.nombre }}</option>
                  </select>
                </div>
                <div class="form-group"><label>Banco</label><input v-model="formCanc.cheque.banco" /></div>
              </div>
              <div class="fila tres">
                <div class="form-group"><label>Emisión *</label><input type="date" v-model="formCanc.cheque.fecha_emision" /></div>
                <div class="form-group"><label>Vencimiento *</label><input type="date" v-model="formCanc.cheque.fecha_vencimiento" /></div>
                <div class="form-group"><label>Cobro</label><input type="date" v-model="formCanc.cheque.fecha_cobro" :max="hoy" /></div>
              </div>
              <small class="nota" v-if="formCanc.sentido === 'pagamos'">
                Lo emitimos nosotros: va a aparecer en Cheques, en el aviso de vencimientos y en la conciliación.
              </small>
              <small class="nota" v-else>Lo recibimos: queda registrado acá con sus fechas.</small>
            </div>
            <div class="fila" v-else>
              <div class="form-group"><label>Banco</label><input v-model="formCanc.banco" /></div>
              <div class="form-group"><label>Referencia</label><input v-model="formCanc.referencia" placeholder="N° de operación" /></div>
            </div>
          </template>

          <!-- En dinero: lo que importa es el total. Se escribe cuánto se devuelve
               (o cuánto nos pagaron) y el sistema propone ir de la deuda más vieja a
               la más nueva. A qué deuda va se elige abajo, a la vista: estaba
               plegado y las contadoras creían que no se podía elegir. -->
          <template v-if="formCanc.forma === 'dinero' && deudasDinero.length">
            <div class="deuda-total">
              <span>{{ formCanc.sentido === 'pagamos' ? 'Le debemos en total' : 'Nos debe en total' }}</span>
              <strong>
                <template v-if="adeudado.ARS">$ {{ fmt(adeudado.ARS) }}</template>
                <template v-if="adeudado.ARS && adeudado.USD"> · </template>
                <template v-if="adeudado.USD">US$ {{ fmt(adeudado.USD) }}</template>
              </strong>
              <small>{{ deudasDinero.length }} {{ deudasDinero.length === 1 ? 'movimiento' : 'movimientos' }}, el más viejo del {{ formatFecha(deudasDinero[0].fecha) }}</small>
            </div>
            <div class="form-group">
              <label>{{ formCanc.sentido === 'pagamos' ? 'Cuánto se devuelve' : 'Cuánto nos pagó' }} ({{ simbolo(formCanc.moneda) }}) *</label>
              <div class="fila-total">
                <input type="number" step="0.01" min="0" v-model="formCanc.total" @input="formCanc.manual = false" placeholder="0,00" />
                <button type="button" class="link" @click="cancelarTodo">todo</button>
              </div>
              <small class="nota" v-if="aCancelar.length > 1">Se propone empezar por {{ formCanc.sentido === 'pagamos' ? 'la deuda más vieja' : 'el crédito más viejo' }}. Abajo podés elegir {{ formCanc.sentido === 'pagamos' ? 'otra' : 'otro' }}.</small>
              <small class="nota aviso-sobra" v-if="sobra > 0.009">
                Sobran {{ simbolo(formCanc.moneda) }} {{ fmt(sobra) }}: no hay más {{ formCanc.sentido === 'pagamos' ? 'deudas' : 'créditos' }} para cancelar.
              </small>
              <small class="nota aviso-sobra" v-if="faltaCambio">
                Hay deudas en dólares: para cancelarlas con pesos, poné el tipo de cambio.
              </small>
            </div>
          </template>

          <label v-if="formCanc.forma !== 'dinero'">¿Qué cancela? *</label>
          <div v-if="!aCancelar.length" class="vacio">
            No hay {{ formCanc.sentido === 'pagamos' ? 'deudas' : 'créditos' }} con saldo
            {{ formCanc.forma === 'materiales' ? 'en materiales' : '' }}.
          </div>
          <component :is="formCanc.forma === 'dinero' ? 'details' : 'div'" v-if="aCancelar.length" class="detalle-imp" :open="formCanc.forma === 'dinero' && aCancelar.length > 1 ? true : null">
          <summary v-if="formCanc.forma === 'dinero'">
            <strong>{{ formCanc.sentido === 'pagamos' ? '¿A qué deuda va?' : '¿Qué crédito nos pagó?' }}</strong>
            <span class="sub">&nbsp; {{ conImporte }} de {{ aCancelar.length }} con importe</span>
            <button v-if="formCanc.manual || formCanc.primero" type="button" class="link" @click.prevent="repartirDeNuevo">volver a empezar por {{ formCanc.sentido === 'pagamos' ? 'la más vieja' : 'el más viejo' }}</button>
          </summary>
          <div :class="{ 'lista-imp': formCanc.forma === 'dinero' }">
          <div v-for="o in aCancelar" :key="o.id" :class="['imp', { elegida: previa(o).pagado > 0 }]">
            <div class="imp-desc">
              <strong>{{ formatFecha(o.fecha) }} · {{ o.tipo === 'materiales' ? o.material_descripcion : o.concepto }}</strong>
              <span class="sub bloque" v-if="o.tipo === 'materiales'">
                Quedan {{ fmtCant(o.cantidad_pendiente) }} {{ o.material_unidad || '' }}<template v-if="o.cotizacion_recepcion"> · recibido a {{ simbolo(o.moneda) }} {{ fmt(o.cotizacion_recepcion) }} c/u</template>
              </span>
              <span class="sub bloque" v-else>
                Saldo {{ simbolo(o.moneda) }} {{ fmt(o.saldo) }}<template v-if="o.moneda === 'USD'"> · TC al recibir $ {{ fmt(o.tipo_cambio) }}</template>
              </span>
            </div>

            <template v-if="o.tipo === 'materiales'">
              <div class="imp-campos">
                <div class="form-group"><label>Cantidad</label>
                  <input type="number" step="0.001" min="0" :max="o.cantidad_pendiente" v-model="imp(o).cantidad" />
                </div>
                <div v-if="formCanc.forma === 'dinero'" class="form-group"><label>Cotización c/u hoy *</label>
                  <input type="number" step="0.01" min="0" v-model="imp(o).cotizacion_devolucion" :placeholder="fmt(o.cotizacion_recepcion)" />
                </div>
                <button type="button" class="link" @click="imp(o).cantidad = o.cantidad_pendiente">todo</button>
              </div>
              <div class="sub" v-if="formCanc.forma === 'dinero' && Number(imp(o).cantidad) > 0">
                Se paga: {{ simbolo(o.moneda) }} {{ fmt(previa(o).pagado) }}
                <span v-if="o.cotizacion_recepcion" :class="claseDiferencia(o.sentido, previa(o).diferencia)">diferencia de cotización {{ simbolo(o.moneda) }} {{ fmt(previa(o).diferencia) }}</span>
              </div>
            </template>

            <template v-else>
              <div class="imp-campos">
                <div class="form-group"><label>Cancela ({{ simbolo(o.moneda) }})</label>
                  <input type="number" step="0.01" min="0" :max="o.saldo" v-model="imp(o).importe" @input="alEditarLinea" />
                </div>
                <button type="button" class="link" @click="imp(o).importe = o.saldo; alEditarLinea()">todo</button>
                <button v-if="aCancelar.length > 1 && Number(formCanc.total) > 0 && formCanc.primero !== o.id" type="button" class="link" @click="empezarPor(o)">empezar por {{ formCanc.sentido === 'pagamos' ? 'esta' : 'este' }}</button>
              </div>
              <div class="sub" v-if="o.moneda === 'USD' && formCanc.moneda === 'ARS' && Number(imp(o).importe) > 0 && Number(formCanc.tipo_cambio) > 0">
                Se pagan $ {{ fmt(previa(o).pagado) }}
                · <span :class="claseDiferencia(o.sentido, previa(o).diferencia)">diferencia de cambio $ {{ fmt(previa(o).diferencia) }}</span>
              </div>
            </template>
          </div>
          </div>
          </component>

          <small v-if="formCanc.forma === 'materiales'" class="nota">Se devuelve material: no mueve plata ni entra al flujo de caja.</small>
          <div v-else class="total">Total entregado: {{ simbolo(formCanc.moneda) }} {{ fmt(totalCanc) }}</div>
          <div class="form-group"><label>Observaciones</label><textarea rows="2" v-model="formCanc.observaciones"></textarea></div>
          <button class="btn-action" style="width:100%;" :disabled="guardando || (formCanc.forma === 'materiales' ? cantidadDevuelta <= 0 : totalCanc <= 0)" @click="guardarCancelacion">Registrar</button>
        </div>
      </div>
    </div>

    <!-- Modal: compensar. Lo pidió la contadora de MDF (27/11/2026): deudas con
         Falube que ya estaban pagas por la cuenta entre las dos empresas no se
         podían dar por canceladas sin cargar plata otra vez. -->
    <div v-if="modal === 'compensar' && formComp" class="modal-overlay" @click.self="modal = null">
      <div class="modal-box ancho">
        <div class="modal-header"><h3>Compensar — {{ detalle?.cuenta?.nombre }}</h3><button class="modal-close" @click="modal = null">✕</button></div>
        <div class="modal-body">
          <p class="ayuda" style="margin-top:0;">
            Cancela lo que le debemos contra lo que nos debe, por el mismo importe, <strong>sin plata</strong>: no entra al
            flujo de caja ni a la conciliación. Elegí de los dos lados; los dos tienen que sumar lo mismo.
          </p>
          <div class="fila">
            <div class="form-group">
              <label>Fecha *</label>
              <input type="date" v-model="formComp.fecha" :max="hoy" :min="compFechaMin || undefined" />
            </div>
            <div class="form-group">
              <label>Mostrar</label>
              <input type="month" v-model="formComp.mes" />
              <button type="button" class="link" v-if="formComp.mes" @click="formComp.mes = ''">todos los meses</button>
            </div>
          </div>
          <small class="nota aviso-sobra" v-if="compFechaMin && formComp.fecha < compFechaMin">
            Lo elegido llega hasta el {{ formatFecha(compFechaMin) }}: la compensación no puede ser de antes.
            <button type="button" class="link" @click="formComp.fecha = compFechaMin">usar esa fecha</button>
          </small>

          <div v-for="lado in ladosComp" :key="lado.sentido" class="comp-lado">
            <div class="comp-titulo">
              <span>{{ lado.titulo }}</span>
              <strong>$ {{ fmt(lado.total) }}</strong>
            </div>
            <div v-if="!lado.lista.length" class="vacio">Nada pendiente{{ formComp.mes ? ` en ${mesComp}` : '' }}.</div>
            <label v-for="o in lado.lista" :key="o.id" :class="['comp-item', { elegido: formComp.imp[o.id].sel }]">
              <input type="checkbox" v-model="formComp.imp[o.id].sel" @change="alElegirComp(o)" />
              <span class="comp-desc">
                <strong>{{ formatFecha(o.fecha) }}</strong> · {{ o.concepto }}
                <span class="sub bloque">Pendiente $ {{ fmt(o.saldo) }}</span>
              </span>
              <input v-if="formComp.imp[o.id].sel" type="number" step="0.01" min="0" :max="o.saldo"
                v-model="formComp.imp[o.id].importe" class="comp-importe" @click.stop />
            </label>
            <button type="button" class="link" v-if="lado.elegidos > 0 && Math.abs(compDiferencia) > 0.005"
              @click="ajustarLadoComp(lado.sentido)">
              llevar este lado a $ {{ fmt(lado.sentido === 'debemos' ? totalCompCreditos : totalCompDeudas) }} (desde lo más viejo)
            </button>
          </div>

          <div class="total">
            Se compensa: $ {{ fmt(Math.min(totalCompDeudas, totalCompCreditos)) }}
            <span v-if="Math.abs(compDiferencia) > 0.005" class="sub bloque aviso-sobra">
              Falta igualar: lo que le debemos suma $ {{ fmt(totalCompDeudas) }} y lo que nos debe $ {{ fmt(totalCompCreditos) }}.
            </span>
          </div>
          <div class="form-group"><label>Observaciones</label><textarea rows="2" v-model="formComp.observaciones" placeholder="Ej: deudas de julio canceladas en la cuenta entre las dos empresas"></textarea></div>
          <button class="btn-action" style="width:100%;" :disabled="guardando || !compValida" @click="guardarCompensacion">Compensar</button>
        </div>
      </div>
    </div>

    <!-- Modal: cambiar a qué deudas va una devolución, un cobro o una compensación,
         sin borrarla. Lo pidió un socio (18/12/2026): la contadora de MDF concilió con
         Falube a qué deuda fue cada transferencia de julio, julio estaba cerrado y
         borrarlas las desenganchaba del banco. -->
    <div v-if="modal === 'reimputar' && formReimp" class="modal-overlay" @click.self="modal = null">
      <div class="modal-box ancho">
        <div class="modal-header">
          <h3>A qué deudas va — {{ formatFecha(formReimp.c.fecha) }}</h3>
          <button class="modal-close" @click="modal = null">✕</button>
        </div>
        <div class="modal-body">
          <p class="ayuda" style="margin-top:0;">
            <template v-if="formReimp.comp">
              Es una <strong>compensación</strong>, sin plata. Elegí de los dos lados: tienen que sumar lo mismo, y el total puede cambiar.
            </template>
            <template v-else>
              {{ formReimp.c.sentido === 'pagamos' ? 'Le devolvimos' : 'Nos pagó' }}
              <strong>{{ simbolo(formReimp.c.moneda) }} {{ fmt(formReimp.c.importe) }}</strong> ({{ labelMedio(formReimp.c.medio) }}).
              Queda el mismo movimiento, con su fecha, su importe y su enganche con el banco: <strong>el flujo de caja no cambia</strong>.
              Elegí a qué {{ formReimp.c.sentido === 'pagamos' ? 'deudas' : 'créditos' }} va; tiene que sumar lo mismo.
            </template>
          </p>
          <small v-if="reimpPerdidas.length" class="nota aviso-sobra">
            Tenía {{ simbolo(formReimp.c.moneda) }} {{ fmt(reimpPerdidas.reduce((s, i) => s + Number(i.importe), 0)) }}
            en algo que ya no está ({{ reimpPerdidas.map((i) => i.concepto || `#${i.obligacion_id}`).join(', ') }}): elegí a dónde va.
          </small>
          <div class="fila">
            <div class="form-group">
              <label>Mostrar</label>
              <input type="month" v-model="formReimp.mes" />
              <button type="button" class="link" v-if="formReimp.mes" @click="formReimp.mes = ''">todos los meses</button>
            </div>
          </div>

          <div v-for="lado in reimpLados" :key="lado.sentido" class="comp-lado">
            <div class="comp-titulo">
              <span>{{ lado.titulo }}</span>
              <strong>{{ simbolo(formReimp.c.moneda) }} {{ fmt(lado.total) }}</strong>
            </div>
            <div v-if="!lado.lista.length" class="vacio">Nada para elegir{{ formReimp.mes ? ' en ese mes' : '' }}.</div>
            <label v-for="o in lado.lista" :key="o.id" :class="['comp-item', { elegido: formReimp.imp[o.id].sel }]">
              <input type="checkbox" v-model="formReimp.imp[o.id].sel" @change="alElegirReimp(o)" />
              <span class="comp-desc">
                <strong>{{ formatFecha(o.fecha) }}</strong> · {{ o.concepto }}
                <span class="sub bloque">
                  Puede tomar {{ simbolo(o.moneda) }} {{ fmt(o.disponible) }}
                  <template v-if="formReimp.imp[o.id].actual"> · hoy le imputa {{ fmt(formReimp.imp[o.id].actual) }}</template>
                </span>
              </span>
              <input v-if="formReimp.imp[o.id].sel" type="number" step="0.01" min="0" :max="o.disponible"
                v-model="formReimp.imp[o.id].importe" class="comp-importe" @click.stop />
            </label>
            <button type="button" class="link" v-if="reimpMetaDe(lado.sentido) > 0" @click="repartirReimp(lado.sentido)">
              repartir {{ simbolo(formReimp.c.moneda) }} {{ fmt(reimpMetaDe(lado.sentido)) }} desde lo más viejo
            </button>
          </div>

          <div class="total">
            <template v-if="formReimp.comp">Se compensa: $ {{ fmt(Math.min(...reimpLados.map((l) => l.total))) }}</template>
            <template v-else>Elegido: {{ simbolo(formReimp.c.moneda) }} {{ fmt(reimpLados[0]?.total || 0) }} de {{ fmt(formReimp.c.importe) }}</template>
            <span v-if="reimpAviso" class="sub bloque aviso-sobra">{{ reimpAviso }}</span>
          </div>
          <button class="btn-action" style="width:100%;" :disabled="guardando || !!reimpAviso" @click="guardarReimputar">Guardar</button>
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
import { cargarCuentasBancarias, aplicarCuenta } from "../utils/cuentasBancarias.js";
import DetalleAVencer from "../components/DetalleAVencer.vue";
import { cargarCatalogo } from "../utils/catalogoGastos.js";
import { cuentaCorrienteMensual, saldoAlEmpezar } from "../utils/cuentaCorriente.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
// Los rubros que se pueden elegir desde una deuda (los mismos que acepta el
// servidor, routes/cuentasRelacionadas.js): mano de obra pide el período del
// sueldo y un bien de uso tiene su circuito, y eso se elige desde el gasto.
const CATEGORIAS_DESDE_DEUDA = [
  ["materiales", "Materiales y suministros de obra"],
  ["equipos", "Equipos y maquinarias"],
  ["gastos_generales", "Gastos generales de obra"],
  ["administrativos_financieros", "Administrativos y financieros"],
];

export default {
  name: "CuentasRelacionadasView",
  components: { DetalleAVencer },
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      cuentas: [], cuentasSoloIva: [], pendientes: [], intereses: [], detalle: null, descargandoPdf: false,
      // El mes que se mira; vacío, todos. Arranca en el actual.
      // Arranca en todos los meses: arrancar en el mes de hoy escondía los
      // préstamos de los meses anteriores y parecía que no estaban.
      mes: "",
      modal: null, guardando: false,
      formCuenta: { nombre: "", tipo: "empresa", cuit: "" },
      formOblig: {},
      formCanc: { imputaciones: {}, cheque: {} },
      formComp: null,
      formReimp: null,
      formEdit: null, catalogo: [],
      cuentasBancarias: [],
    };
  },
  computed: {
    hoy() { return hoyArgentina(); },
    // ── Editar una deuda ──
    puedeElegirRubro() {
      const o = this.formEdit?.o;
      if (!o?.origen || o.sentido !== "debemos" || o.origen.borrado) return false;
      return !o.origen.categoria || CATEGORIAS_DESDE_DEUDA.some(([c]) => c === o.origen.categoria);
    },
    rubrosPorCategoria() {
      const vale = (r) => !["socio", "otras_empresas", "ingreso"].includes(r.destino) && r.naturaleza !== "ingreso";
      return CATEGORIAS_DESDE_DEUDA
        .map(([categoria, nombre]) => ({ categoria, nombre, rubros: this.catalogo.filter((r) => r.categoria === categoria && vale(r)) }))
        .filter((g) => g.rubros.length);
    },
    // Lo que pagó otra empresa entra al flujo en su rubro desde una fecha (la da el servidor).
    entraAlFlujo() {
      const o = this.formEdit?.o;
      const desde = this.detalle?.flujo_otra_empresa_desde;
      return !!(o?.pago_id && desde && String(o.fecha).slice(0, 10) >= desde);
    },
    conceptosDelRubro() {
      const r = this.catalogo.find((x) => x.id === this.formEdit?.rubro_flujo_id);
      return (r?.conceptos || []).filter((c) => c.activo !== false);
    },
    edicionValida() {
      const f = this.formEdit;
      if (!f || !String(f.concepto || "").trim()) return false;
      if (!f.o.atada) {
        if (!f.fecha) return false;
        if (f.o.tipo === "dinero" && !(Number(f.importe) > 0)) return false;
        if (f.o.tipo === "materiales" && !(String(f.material_descripcion || "").trim() && Number(f.cantidad) > 0)) return false;
      }
      if (this.puedeElegirRubro && f.rubro_flujo_id && this.conceptosDelRubro.length && !f.concepto_id) return false;
      return true;
    },
    obligValida() {
      const f = this.formOblig;
      if (!f.cuenta_id || !f.sentido || !f.fecha) return false;
      if (f.tipo === "materiales") return !!String(f.material_descripcion || "").trim() && Number(f.cantidad) > 0;
      if (!String(f.concepto || "").trim()) return false;
      if (!(Number(f.importe) > 0)) return false;
      return f.moneda !== "USD" || Number(f.tipo_cambio) > 0;
    },
    tieneMovimientos() {
      if (this.detalle?.materiales?.length) return true;
      const pm = this.detalle?.saldos?.por_moneda || {};
      return Object.values(pm).some((t) => t.debemos > 0 || t.nos_deben > 0);
    },
    hayDiferencias() { return Object.values(this.detalle?.saldos?.diferencias || {}).some((v) => Math.abs(v) > 0.005); },
    conSaldo() { return (this.detalle?.obligaciones || []).filter((o) => o.estado !== "saldada"); },
    // Los materiales tienen su propio bloque: en la tabla de abajo, solo la plata.
    materialesDelMes() { return (this.detalle?.obligaciones || []).filter((o) => o.tipo === "materiales" && (!this.mes || String(o.fecha).startsWith(this.mes))); },
    obligacionesDelMes() { return (this.detalle?.obligaciones || []).filter((o) => o.tipo !== "materiales").filter((o) => !this.mes || String(o.fecha).startsWith(this.mes)); },
    cancelacionesDelMes() { return (this.detalle?.cancelaciones || []).filter((c) => !this.mes || String(c.fecha).startsWith(this.mes)); },
    // La cuenta mes a mes, como una cuenta corriente (utils/cuentaCorriente.js).
    cuentaCorriente() { return cuentaCorrienteMensual(this.detalle); },
    filasCC() {
      return ["ARS", "USD"].flatMap((m) => this.cuentaCorriente[m].map((f) => ({ ...f, moneda: m })));
    },
    // Lo del mes que se mira, por moneda: el saldo con que empezó, lo que se
    // movió y el saldo con que terminó. Solo lo vencido: lo que es por un cheque
    // que todavía no venció va en deuda_a_vencer / credito_a_vencer y no suma.
    totalesDelMes() {
      if (!this.mes) return [];
      const out = [];
      for (const m of ["ARS", "USD"]) {
        const filas = this.cuentaCorriente[m];
        const f = filas.find((x) => x.mes === this.mes);
        let deudaAV = 0, creditoAV = 0;
        for (const o of this.obligacionesDelMes) {
          if (!o.a_vencer || (o.moneda || "ARS") !== m) continue;
          if (o.sentido === "debemos") deudaAV += Number(o.importe) || 0; else creditoAV += Number(o.importe) || 0;
        }
        if (!f && !deudaAV && !creditoAV) continue;
        const inicial = f ? f.inicial : saldoAlEmpezar(filas, this.mes);
        out.push({
          moneda: m, inicial, final: f ? f.final : inicial,
          nos_presto: f?.nos_presto || 0, le_devolvimos: f?.le_devolvimos || 0,
          le_prestamos: f?.le_prestamos || 0, nos_devolvio: f?.nos_devolvio || 0, compensado: f?.compensado || 0,
          deuda_a_vencer: r2(deudaAV), credito_a_vencer: r2(creditoAV),
        });
      }
      return out;
    },
    // El saldo de arriba sin lo que es por cheques que todavía no vencieron
    // (eso va en su renglón, aparte). Lo a vencer ya está dentro de `saldos`.
    resumenVencido() {
      const d = this.detalle;
      const out = {};
      for (const m of ["ARS", "USD"]) {
        const s = d?.saldos?.por_moneda?.[m] || {};
        const cap = d?.saldos_capital?.por_moneda?.[m] || {};
        const av = d?.a_vencer?.por_moneda?.[m] || { debemos: 0, nos_deben: 0 };
        out[m] = {
          debemos: r2((s.debemos || 0) - av.debemos), saldo_debemos: r2((s.saldo_debemos || 0) - av.debemos),
          capital_debemos: r2((cap.saldo_debemos || 0) - av.debemos),
          nos_deben: r2((s.nos_deben || 0) - av.nos_deben), saldo_nos_deben: r2((s.saldo_nos_deben || 0) - av.nos_deben),
          capital_nos_deben: r2((cap.saldo_nos_deben || 0) - av.nos_deben),
          av_debemos: av.debemos, av_nos_deben: av.nos_deben,
        };
      }
      return out;
    },
    // La lista de empresas, con el saldo vencido y lo a vencer aparte.
    filasSaldos() {
      return this.cuentas.map((c) => {
        const por = {};
        for (const m of ["ARS", "USD"]) {
          const s = c.saldos.por_moneda[m];
          const av = c.a_vencer?.por_moneda?.[m] || { debemos: 0, nos_deben: 0 };
          const debemos = r2(s.saldo_debemos - av.debemos);
          const nosDeben = r2(s.saldo_nos_deben - av.nos_deben);
          por[m] = {
            debemos, nos_deben: nosDeben, neto: r2(nosDeben - debemos),
            av_debemos: av.debemos, av_nos_deben: av.nos_deben,
            vacio: [debemos, nosDeben, av.debemos, av.nos_deben].every((v) => v < 0.01),
          };
        }
        return { c, por };
      });
    },
    // El pie de cada tabla: un total por sentido y por moneda.
    pieObligaciones() {
      // Lo de cheques que todavía no vencieron, en su propio renglón: no suma.
      const por = new Map();
      for (const o of this.obligacionesDelMes) {
        const av = o.a_vencer ? "av" : "";
        const clave = `${o.sentido}-${o.moneda || "ARS"}-${av}`;
        const texto = av
          ? (o.sentido === "debemos" ? "A vencer, le vamos a deber (no suma)" : "A vencer, nos va a deber (no suma)")
          : (o.sentido === "debemos" ? "Total que le debemos" : "Total que nos debe");
        const t = por.get(clave) || { clave, moneda: o.moneda || "ARS", valor: 0, pendiente: 0, texto };
        t.valor += Number(o.importe) || 0;
        t.pendiente += Number(o.saldo) || 0;
        por.set(clave, t);
      }
      return [...por.values()].sort((a, b) => a.clave.localeCompare(b.clave));
    },
    pieCancelaciones() {
      const por = new Map();
      for (const c of this.cancelacionesDelMes) {
        // Lo compensado, una vez (las dos mitades son iguales) y en su renglón.
        if (c.compensa_con_id && c.sentido !== "pagamos") continue;
        if (c.forma === "materiales") continue; // se devolvió material, no plata
        const clave = c.compensa_con_id ? `x-compensado-${c.moneda || "ARS"}` : `${c.sentido}-${c.moneda || "ARS"}`;
        const t = por.get(clave) || { clave, moneda: c.moneda || "ARS", valor: 0,
          texto: c.compensa_con_id ? "Total compensado, sin plata (cada lado)"
            : c.sentido === "pagamos" ? "Total que le devolvimos" : "Total que nos pagó" };
        t.valor += Number(c.importe) || 0;
        por.set(clave, t);
      }
      return [...por.values()];
    },
    mesLargo() {
      if (!this.mes) return "";
      const [a, m] = this.mes.split("-").map(Number);
      return new Date(a, m - 1, 1).toLocaleDateString("es-AR", { month: "long", year: "numeric" });
    },
    // Lo que se puede cancelar con esta devolución: del sentido que corresponde
    // y, si se devuelve material, solo las deudas en materiales.
    aCancelar() {
      const sentido = this.formCanc.sentido === "pagamos" ? "debemos" : "nos_deben";
      // De la más vieja a la más nueva: es el orden en que se cancelan.
      return this.conSaldo
        .filter((o) => o.sentido === sentido && (this.formCanc.forma !== "materiales" || o.tipo === "materiales"))
        .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || a.id - b.id);
    },
    // Las deudas en dinero: las que se cancelan solas con el total.
    deudasDinero() { return this.aCancelar.filter((o) => o.tipo !== "materiales"); },
    adeudado() {
      const t = { ARS: 0, USD: 0 };
      for (const o of this.deudasDinero) t[o.moneda === "USD" ? "USD" : "ARS"] += Number(o.saldo) || 0;
      return { ARS: r2(t.ARS), USD: r2(t.USD) };
    },
    faltaCambio() {
      return this.formCanc.forma === "dinero" && this.formCanc.moneda === "ARS" && this.adeudado.USD > 0 && !(Number(this.formCanc.tipo_cambio) > 0);
    },
    // Lo que se escribió y no alcanzó a ir a ninguna deuda.
    sobra() {
      if (this.formCanc.forma !== "dinero" || this.formCanc.manual) return 0;
      return r2((Number(this.formCanc.total) || 0) - this.totalCanc);
    },
    conImporte() { return this.aCancelar.filter((o) => this.previa(o).pagado > 0).length; },
    esCheque() { return ["echeq", "cheque"].includes(this.formCanc.medio); },
    necesitaTipoCambio() {
      return this.formCanc.moneda === "ARS" && this.aCancelar.some((o) => o.tipo === "dinero" && o.moneda === "USD");
    },
    cantidadDevuelta() { return this.aCancelar.reduce((s, o) => s + (Number(this.imp(o)?.cantidad) || 0), 0); },
    totalCanc() { return this.aCancelar.reduce((s, o) => s + this.previa(o).pagado, 0); },

    // ── Compensar ──
    // Lo que se puede compensar: en pesos, en dinero y que no sea interés (eso
    // es gasto o ingreso financiero y se paga con plata). Lo mismo que acepta el servidor.
    compensables() {
      return this.conSaldo
        .filter((o) => o.tipo !== "materiales" && (o.moneda || "ARS") === "ARS" && !o.interes_de_id && Number(o.saldo) > 0.005)
        .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || a.id - b.id);
    },
    puedeCompensar() {
      return this.compensables.some((o) => o.sentido === "debemos") && this.compensables.some((o) => o.sentido === "nos_deben");
    },
    compElegidas() {
      if (!this.formComp) return [];
      return this.compensables.filter((o) => this.formComp.imp[o.id]?.sel && Number(this.formComp.imp[o.id].importe) > 0);
    },
    totalCompDeudas() { return r2(this.compElegidas.filter((o) => o.sentido === "debemos").reduce((s, o) => s + Number(this.formComp.imp[o.id].importe), 0)); },
    totalCompCreditos() { return r2(this.compElegidas.filter((o) => o.sentido === "nos_deben").reduce((s, o) => s + Number(this.formComp.imp[o.id].importe), 0)); },
    compDiferencia() { return r2(this.totalCompDeudas - this.totalCompCreditos); },
    // No se compensa antes de que exista lo que se compensa.
    compFechaMin() {
      return this.compElegidas.reduce((m, o) => (String(o.fecha).slice(0, 10) > m ? String(o.fecha).slice(0, 10) : m), "");
    },
    compValida() {
      const f = this.formComp;
      if (!f?.fecha || f.fecha > this.hoy || (this.compFechaMin && f.fecha < this.compFechaMin)) return false;
      const sobrepasa = this.compElegidas.some((o) => Number(f.imp[o.id].importe) > Number(o.saldo) + 0.005);
      return this.totalCompDeudas > 0 && this.totalCompCreditos > 0 && Math.abs(this.compDiferencia) <= 0.005 && !sobrepasa;
    },
    // Los dos lados, con lo del mes que se muestra (y lo ya elegido, aunque sea de otro mes).
    ladosComp() {
      const f = this.formComp;
      if (!f) return [];
      const ve = (o) => !f.mes || String(o.fecha).startsWith(f.mes) || f.imp[o.id]?.sel;
      return [
        { sentido: "debemos", titulo: "Lo que le debemos", total: this.totalCompDeudas },
        { sentido: "nos_deben", titulo: "Lo que nos debe", total: this.totalCompCreditos },
      ].map((l) => ({
        ...l,
        lista: this.compensables.filter((o) => o.sentido === l.sentido && ve(o)),
        elegidos: this.compElegidas.filter((o) => o.sentido === l.sentido).length,
      }));
    },
    mesComp() {
      if (!this.formComp?.mes) return "";
      const [a, m] = this.formComp.mes.split("-").map(Number);
      return new Date(a, m - 1, 1).toLocaleDateString("es-AR", { month: "long", year: "numeric" });
    },
    // ── Cambiar a qué deudas va ──
    // Lo que puede tomar cada deuda: lo pendiente más lo que ya le imputa este
    // mismo movimiento (las dos mitades, si es una compensación). Las reglas del
    // servidor: en dinero y en su moneda; en una compensación, pesos, sin
    // intereses y nada de después de la compensación.
    reimpCandidatas() {
      const f = this.formReimp;
      if (!f) return [];
      const c = f.c;
      const fechaC = String(c.fecha).slice(0, 10);
      const lado = c.sentido === "pagamos" ? "debemos" : "nos_deben";
      return (this.detalle?.obligaciones || [])
        .filter((o) => o.tipo !== "materiales" && (f.comp
          ? (o.moneda || "ARS") === "ARS" && !o.interes_de_id && String(o.fecha).slice(0, 10) <= fechaC
          : o.sentido === lado && (o.moneda || "ARS") === (c.moneda || "ARS")))
        .map((o) => ({ ...o, disponible: r2(Number(o.saldo || 0) + (f.imp[o.id]?.actual || 0)) }))
        .filter((o) => o.disponible > 0.005)
        .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || a.id - b.id);
    },
    reimpLados() {
      const f = this.formReimp;
      if (!f) return [];
      const ve = (o) => !f.mes || String(o.fecha).startsWith(f.mes) || f.imp[o.id]?.sel;
      const sentidos = f.comp ? ["debemos", "nos_deben"] : [f.c.sentido === "pagamos" ? "debemos" : "nos_deben"];
      return sentidos.map((s) => {
        const del = this.reimpCandidatas.filter((o) => o.sentido === s);
        return {
          sentido: s, titulo: s === "debemos" ? "Lo que le debemos" : "Lo que nos debe",
          lista: del.filter(ve),
          total: r2(del.filter((o) => f.imp[o.id]?.sel).reduce((t, o) => t + (Number(f.imp[o.id].importe) || 0), 0)),
        };
      });
    },
    // Lo que tenía en deudas que ya no están (se borraron): hay que ponerlo en otra.
    reimpPerdidas() {
      const f = this.formReimp;
      if (!f) return [];
      const vivas = new Set((this.detalle?.obligaciones || []).map((o) => o.id));
      return f.mitades.flatMap((m) => m.imputaciones || []).filter((i) => !vivas.has(i.obligacion_id));
    },
    // Por qué todavía no se puede guardar; vacío si se puede.
    reimpAviso() {
      const f = this.formReimp;
      if (!f) return "";
      const elegidas = this.reimpCandidatas.filter((o) => f.imp[o.id]?.sel && Number(f.imp[o.id].importe) > 0);
      if (!elegidas.length) return "Elegí a qué deudas va.";
      const pasada = elegidas.find((o) => Number(f.imp[o.id].importe) > o.disponible + 0.005);
      if (pasada) return `"${pasada.concepto}" puede tomar hasta ${this.fmt(pasada.disponible)}.`;
      const [a, b] = this.reimpLados.map((l) => l.total);
      if (f.comp) {
        if (!(a > 0) || !(b > 0)) return "Hace falta algo de cada lado.";
        if (Math.abs(a - b) > 0.005) return `Falta igualar: lo que le debemos suma ${this.fmt(a)} y lo que nos debe ${this.fmt(b)}.`;
        return "";
      }
      const dif = r2(Number(f.c.importe) - a);
      if (Math.abs(dif) > 0.005) return dif > 0 ? `Falta elegir ${this.fmt(dif)}.` : `Sobran ${this.fmt(-dif)}: tiene que dar ${this.fmt(f.c.importe)}.`;
      return "";
    },
    // Lo compensado en toda la cuenta (una mitad): ya está dentro de lo devuelto y lo cobrado.
    compensadoTotal() {
      return r2((this.detalle?.cancelaciones || [])
        .filter((c) => c.compensa_con_id && c.sentido === "pagamos" && (c.moneda || "ARS") === "ARS")
        .reduce((s, c) => s + Number(c.importe || 0), 0));
    },
  },
  watch: {
    "$route.query.alta"() { this.abrirSegunLaDireccion(); },
    "formCanc.total"() { this.repartir(); },
    "formCanc.moneda"() { this.repartir(); },
    "formCanc.tipo_cambio"() { this.repartir(); },
    "formCanc.sentido"() { this.repartir(); },
  },
  methods: {
    formatFecha,
    aplicarCuenta,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    fmtCant(v) { return Number(v || 0).toLocaleString("es-AR", { maximumFractionDigits: 3 }); },
    simbolo(m) { return m === "USD" ? "US$" : "$"; },
    // Las deudas (o créditos) por cheques que todavía no vencieron, de toda la
    // cuenta o del mes que se mira: lo que abre "ver detalle" de lo a vencer.
    obligacionesAVencer(sentido, moneda, delMes = false) {
      return (delMes ? this.obligacionesDelMes : this.detalle?.obligaciones || [])
        .filter((o) => o.a_vencer && o.sentido === sentido && (o.moneda || "ARS") === moneda);
    },
    // Positivo = le debemos; negativo = nos debe.
    textoSaldo(v, debemos = "le debemos", nosDebe = "nos debe") {
      return v > 0.005 ? debemos : v < -0.005 ? nosDebe : "en cero";
    },
    claseSaldo(v) { return v > 0.005 ? "neg" : v < -0.005 ? "pos" : "sub"; },
    // La deuda general: lo vencido que le debemos menos lo vencido que nos debe.
    netoVencido(m) { const r = this.resumenVencido[m]; return r2(r.saldo_debemos - r.saldo_nos_deben); },
    netoAVencer(m) { const r = this.resumenVencido[m]; return r2(r.av_debemos - r.av_nos_deben); },
    nombreMes(mes) {
      const [a, m] = mes.split("-").map(Number);
      const t = new Date(a, m - 1, 1).toLocaleDateString("es-AR", { month: "long", year: "numeric" });
      return t.charAt(0).toUpperCase() + t.slice(1);
    },
    labelTipoCuenta(t) { return { empresa: "Empresa", ute: "UTE", socio: "Socio", otro: "Otro" }[t] || t; },
    labelEstado(e) { return { pendiente: "Pendiente", parcial: "Pagada en parte", saldada: "Saldada" }[e] || e; },
    labelMedio(m) {
      return { efectivo: "Efectivo", transferencia: "Transferencia", echeq: "Echeq", cheque: "Cheque físico",
               compensacion: "Compensación", otro: "Otro", materiales: "Devolución de material" }[m] || m;
    },
    // Para quien debe, devolver más caro es una pérdida; para quien cobra, una ganancia.
    claseDiferencia(sentido, v) {
      if (!v) return "sub";
      const aFavor = sentido === "nos_deben" ? v > 0 : v < 0;
      return aFavor ? "pos" : "neg";
    },
    error(err, def) { this.toast.error(err.response?.data?.message || def); },
    // El estado de cuenta en PDF lo arma el servidor (utils/estadoCuentaPdf.js),
    // con las mismas cuentas que esta pantalla.
    async descargarPdf() {
      if (!this.detalle?.cuenta) return;
      this.descargandoPdf = true;
      try {
        const { data } = await api.get(`/cuentas-relacionadas/${this.detalle.cuenta.id}/pdf`, { responseType: "blob" });
        const hoy = new Date().toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" }).split("/").join("-");
        const url = URL.createObjectURL(data);
        const a = document.createElement("a");
        a.href = url;
        a.download = `Cuenta con ${this.detalle.cuenta.nombre} al ${hoy}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch { this.toast.error("No se pudo armar el PDF de la cuenta"); }
      finally { this.descargandoPdf = false; }
    },

    async cargar() {
      try {
        const [c, p] = await Promise.all([api.get("/cuentas-relacionadas"), api.get("/cuentas-relacionadas/pendientes")]);
        const todas = c.data.cuentas || [];
        this.cuentas = todas.filter((x) => !x.solo_facturas_iva);
        this.cuentasSoloIva = todas.filter((x) => x.solo_facturas_iva);
        this.intereses = c.data.intereses_pendientes || [];
        this.pendientes = p.data.pendientes || [];
      } catch (err) { this.error(err, "No se pudieron cargar las cuentas"); }
    },
    // Qué parte ya se devolvió (para la barrita).
    pctDevuelto(devuelto, total) {
      return Number(total) > 0 ? Math.min(100, Math.round((Number(devuelto) / Number(total)) * 100)) : 0;
    },
    moverMes(delta) {
      const [a, m] = this.mes.split("-").map(Number);
      const d = new Date(a, m - 1 + delta, 1);
      this.mes = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    },
    async verDetalle(id) {
      try { this.detalle = (await api.get(`/cuentas-relacionadas/${id}`)).data; }
      catch (err) { this.error(err, "No se pudo abrir la cuenta"); }
    },
    async refrescar() {
      await this.cargar();
      if (this.detalle) await this.verDetalle(this.detalle.cuenta.id);
    },

    abrirNuevaCuenta() { this.formCuenta = { nombre: "", tipo: "empresa", cuit: "" }; this.modal = "cuenta"; },
    async guardarCuenta() {
      this.guardando = true;
      try {
        await api.post("/cuentas-relacionadas", this.formCuenta);
        this.toast.success("Empresa agregada");
        this.modal = null;
        await this.cargar();
      } catch (err) { this.error(err, "No se pudo guardar"); }
      finally { this.guardando = false; }
    },

    // Desde el menú Ingresos → Préstamos: se abre directo el alta de un
    // préstamo recibido (una deuda en dinero), para elegir la empresa y cargar.
    abrirSegunLaDireccion() {
      if (this.$route.query.alta === "prestamo") {
        this.abrirObligacion({ sentido: "debemos", tipo: "dinero", concepto: "Préstamo recibido" });
      }
    },
    // Lo que falta devolver en materiales, para la lista de empresas.
    materialesDe(cuentaId) { return this.cuentas.find((c) => c.id === Number(cuentaId))?.materiales || []; },
    materialesPendientes(c, sentido) { return (c.materiales || []).filter((x) => x[sentido].pendiente > 0); },
    textoMaterial(x, sentido) { return `${this.fmtCant(x[sentido].pendiente)} ${x.unidad ? `${x.unidad} de ` : ""}${x.material}`; },
    abrirObligacion(pre = {}) {
      this.formOblig = {
        cuenta_id: this.detalle?.cuenta?.id || null, sentido: "debemos", tipo: "dinero", moneda: "ARS",
        fecha: this.hoy, importe: "", tipo_cambio: "",
        material_descripcion: "", material_unidad: "", cantidad: "", cotizacion_recepcion: "",
        concepto: "", observaciones: "", tasa_interes_mensual: "", ...pre,
      };
      this.modal = "obligacion";
    },
    // Desde el recordatorio: se precarga con el pago, pero lo confirma la contadora.
    async registrarDesdePago(p) {
      let cuentaId = p.cuenta_sugerida_id;
      if (!cuentaId && p.tercero) {
        if (confirm(`"${p.tercero}" no está en la lista de empresas. ¿Agregarla?`)) {
          try {
            const { data } = await api.post("/cuentas-relacionadas", { nombre: p.tercero, tipo: "empresa" });
            cuentaId = data.id;
            await this.cargar();
          } catch (err) {
            cuentaId = err.response?.data?.cuenta?.id || null;
            if (!cuentaId) return this.error(err, "No se pudo agregar la empresa");
          }
        }
      }
      const fac = p.nro_comprobante ? ` Fac ${p.nro_comprobante}` : "";
      this.abrirObligacion({
        cuenta_id: cuentaId, sentido: "debemos", tipo: "dinero", moneda: "ARS", fecha: p.fecha, importe: p.importe,
        concepto: `Pagó por nosotros: ${p.descripcion || "gasto"}${p.proveedor ? ` (${p.proveedor})` : ""}${fac}`.slice(0, 500),
        pago_id: p.pago_id, gasto_id: p.gasto_id, gasto_admin_id: p.gasto_admin_id,
      });
    },
    async guardarObligacion() {
      this.guardando = true;
      try {
        const f = this.formOblig;
        await api.post(`/cuentas-relacionadas/${f.cuenta_id}/obligaciones`, f);
        this.toast.success(f.sentido === "debemos" ? "Deuda registrada" : "Crédito registrado");
        this.modal = null;
        const id = f.cuenta_id;
        await this.cargar();
        await this.verDetalle(id);
      } catch (err) { this.error(err, "No se pudo registrar"); }
      finally { this.guardando = false; }
    },
    async registrarIntereses(lista) {
      const total = lista.reduce((s, x) => s + Number(x.interes || 0), 0);
      const texto = lista.length === 1
        ? `¿Registrar el interés del mes ${lista[0].mes} de "${lista[0].concepto}" (${lista[0].cuenta}) por ${this.simbolo(lista[0].moneda)} ${this.fmt(total)}?`
        : `¿Registrar ${lista.length} meses de intereses por $ ${this.fmt(total)}?`;
      if (!confirm(texto)) return;
      this.guardando = true;
      try {
        await api.post("/cuentas-relacionadas/intereses", { items: lista.map((x) => ({ obligacion_id: x.obligacion_id, mes: x.mes })) });
        this.toast.success(lista.length === 1 ? "Interés registrado" : "Intereses registrados");
        await this.refrescar();
      } catch (err) { this.error(err, "No se pudieron registrar los intereses"); }
      finally { this.guardando = false; }
    },
    async cambiarTasa(o) {
      const v = prompt(
        `Interés mensual en % de "${o.concepto}" (vacío o 0: sin interés).\nLos meses ya registrados no cambian.`,
        o.tasa_interes_mensual ?? ""
      );
      if (v === null) return;
      try {
        await api.put(`/cuentas-relacionadas/obligaciones/${o.id}/interes`, { tasa_interes_mensual: String(v).replace(",", ".").trim() });
        this.toast.success("Interés guardado");
        await this.refrescar();
      } catch (err) { this.error(err, "No se pudo guardar el interés"); }
    },
    // Lo que no se puede borrar se explica antes de pedir el motivo.
    async borrarObligacion(o) {
      if (o.cancelado > 0 || o.cantidad_devuelta > 0) {
        return this.toast.info(
          `"${o.concepto}" tiene devoluciones o cobros imputados: para borrarla, primero borrá ese movimiento en "Devoluciones y cobros". ` +
          "Si solo hay que corregirla, usá ✏️.", { timeout: 9000 });
      }
      // La deuda de un gasto que pagó otra empresa se va con el gasto: desde acá
      // se borra el gasto (a la papelera, con su pago y su deuda). Lo pidió un socio
      // el 27/11/2026: la contadora no encontraba los jornales de la UTE en Gastos.
      if (o.pago_id && o.origen) {
        if (o.origen.borrado) return this.toast.info("El gasto de esta deuda ya está en la papelera.");
        const obra = o.origen.obra ? ` (${o.origen.obra})` : "";
        const quien = this.detalle?.cuenta?.nombre || "la otra empresa";
        if (!confirm(
          `Esta deuda es del gasto «${o.origen.descripcion}»${obra} por $ ${this.fmt(o.importe)}, que pagó ${quien}.\n\n` +
          "¿Borrar el gasto? Va a la papelera junto con esta deuda (se puede recuperar)."
        )) return;
        const ruta = o.origen.tipo === "gasto_admin" ? `/gastos-admin/${o.origen.id}` : `/gastos/${o.origen.id}`;
        try { await api.delete(ruta); this.toast.success("Gasto enviado a la papelera, con su deuda"); await this.refrescar(); }
        catch (err) { this.error(err, "No se pudo borrar el gasto"); }
        return;
      }
      if (o.caja_id) return this.toast.info("Se prestó con la plata de la caja de un socio: se borra desde Dinero → Cajas de socios.");
      if (!confirm(`¿Eliminar "${o.concepto}"?`)) return;
      try { await api.delete(`/cuentas-relacionadas/obligaciones/${o.id}`); this.toast.success("Eliminada"); await this.refrescar(); }
      catch (err) { this.error(err, "No se pudo eliminar"); }
    },
    async abrirEdicion(o) {
      this.formEdit = {
        o,
        concepto: o.concepto || "", observaciones: o.observaciones || "",
        fecha: String(o.fecha || "").slice(0, 10), importe: o.importe,
        rubro_flujo_id: o.origen?.rubro_flujo_id || null, concepto_id: o.origen?.concepto_id || null,
        material_descripcion: o.material_descripcion || "", material_unidad: o.material_unidad || "",
        cantidad: o.cantidad, cotizacion_recepcion: o.cotizacion_recepcion || "",
      };
      this.modal = "editar-oblig";
      if (o.origen && !this.catalogo.length) {
        try { this.catalogo = await cargarCatalogo(); } catch { this.toast.error("No se pudieron cargar los rubros"); }
      }
    },
    async guardarEdicion() {
      const f = this.formEdit;
      const datos = { concepto: String(f.concepto).trim(), observaciones: f.observaciones || null };
      if (!f.o.atada) {
        datos.fecha = f.fecha;
        if (f.o.tipo === "dinero") datos.importe = Number(f.importe);
        else {
          Object.assign(datos, { material_descripcion: f.material_descripcion, material_unidad: f.material_unidad, cantidad: f.cantidad });
          if (!(f.o.cantidad_devuelta > 0)) datos.cotizacion_recepcion = f.cotizacion_recepcion;
        }
      }
      if (this.puedeElegirRubro && f.rubro_flujo_id) Object.assign(datos, { rubro_flujo_id: f.rubro_flujo_id, concepto_id: f.concepto_id || null });
      this.guardando = true;
      try {
        await api.put(`/cuentas-relacionadas/obligaciones/${f.o.id}`, datos);
        this.toast.success("Guardado");
        this.modal = null;
        await this.refrescar();
      } catch (err) { this.error(err, "No se pudo guardar"); }
      finally { this.guardando = false; }
    },

    // Desde arriba todavía no hay empresa elegida: primero se elige, y después
    // se abre la pantalla de devolución con sus deudas y créditos a la vista.
    async empezarCancelacion() {
      if (this.detalle) return this.abrirCancelacion();
      if (!this.cuentas.length) return this.toast.warning("Primero cargá la empresa con \"Nueva empresa\"");
      this.modal = "elegir-cuenta";
    },
    async elegirCuentaYCancelar(id) {
      await this.verDetalle(id);
      if (!this.conSaldo.length) {
        this.modal = null;
        return this.toast.warning("Esa empresa no tiene deudas ni créditos pendientes que cancelar");
      }
      this.abrirCancelacion();
    },
    abrirCancelacion() {
      const hayDeudas = this.conSaldo.some((o) => o.sentido === "debemos");
      this.formCanc = {
        sentido: hayDeudas ? "pagamos" : "cobramos", forma: "dinero", moneda: "ARS", tipo_cambio: "",
        fecha: this.hoy, medio: "transferencia", banco: "", referencia: "", observaciones: "",
        cheque: { numero: "", banco: "", cuenta_bancaria_id: "", fecha_emision: this.hoy, fecha_vencimiento: "", fecha_cobro: "" },
        imputaciones: this.imputacionesVacias(),
        // El total de la operación; si se toca una línea a mano, manda el detalle.
        // "primero": la deuda por la que se eligió empezar a repartir el total.
        total: "", manual: false, primero: null,
      };
      this.modal = "cancelacion";
    },
    // Un renglón vacío por cada deuda con saldo. Se arma al abrir y no mientras
    // se dibuja la pantalla: crearlos ahí dispara un redibujado tras otro.
    imputacionesVacias() {
      const r = {};
      for (const o of this.conSaldo) r[o.id] = { importe: "", cantidad: "", cotizacion_devolucion: "" };
      return r;
    },
    limpiarImputaciones() { this.formCanc.imputaciones = this.imputacionesVacias(); this.formCanc.manual = false; this.formCanc.primero = null; this.repartir(); },
    // El total se reparte de la deuda más vieja a la más nueva, salvo que se haya
    // elegido empezar por otra: lo que sobra de esa sigue el orden. En pesos, una
    // deuda en dólares se cancela al tipo de cambio que se puso (si no hay,
    // se saltea); en dólares, solo las deudas en dólares.
    repartir() {
      const f = this.formCanc;
      if (f.forma !== "dinero" || f.manual || !f.imputaciones) return;
      let resto = Number(f.total) || 0;
      const tc = Number(f.tipo_cambio) || 0;
      const orden = [...this.aCancelar].sort((a, b) => (b.id === f.primero) - (a.id === f.primero));
      for (const o of orden) {
        const i = f.imputaciones[o.id];
        if (!i || o.tipo === "materiales") continue;
        let importe = 0;
        if (resto > 0.004) {
          if (f.moneda === "USD") {
            if (o.moneda === "USD") importe = Math.min(resto, Number(o.saldo));
            resto = r2(resto - importe);
          } else if (o.moneda === "USD") {
            if (tc > 0) { importe = r2(Math.min(resto / tc, Number(o.saldo))); resto = r2(resto - importe * tc); }
          } else {
            importe = Math.min(resto, Number(o.saldo));
            resto = r2(resto - importe);
          }
        }
        i.importe = importe > 0 ? r2(importe) : "";
      }
    },
    repartirDeNuevo() { this.empezarPor(null); },
    // El mismo total, pero primero a la deuda elegida.
    empezarPor(o) {
      this.formCanc.primero = o ? o.id : null;
      this.formCanc.manual = false;
      this.repartir();
    },
    // Tocar una línea a mano: el total pasa a ser la suma de las líneas.
    alEditarLinea() {
      this.formCanc.manual = true;
      this.formCanc.total = r2(this.totalCanc);
    },
    cancelarTodo() {
      const f = this.formCanc;
      const tc = Number(f.tipo_cambio) || 0;
      f.manual = false;
      f.total = f.moneda === "USD" ? this.adeudado.USD : r2(this.adeudado.ARS + (tc > 0 ? this.adeudado.USD * tc : 0));
    },
    // Los datos que se cargan para una deuda en esta devolución.
    imp(o) { return this.formCanc.imputaciones[o.id]; },
    // Lo mismo que va a calcular el servidor, para verlo antes de guardar.
    previa(o) {
      const i = this.formCanc.imputaciones[o.id] || {};
      if (o.tipo === "materiales") {
        const cant = Number(i.cantidad) || 0;
        const cot = Number(i.cotizacion_devolucion) || Number(o.cotizacion_recepcion) || 0;
        const pagado = r2(cant * cot);
        return { pagado, diferencia: o.cotizacion_recepcion ? r2(pagado - cant * Number(o.cotizacion_recepcion)) : 0 };
      }
      const importe = Number(i.importe) || 0;
      if (o.moneda === "USD" && this.formCanc.moneda === "ARS") {
        const tc = Number(this.formCanc.tipo_cambio) || 0;
        return { pagado: r2(importe * tc), diferencia: o.tipo_cambio ? r2(importe * (tc - Number(o.tipo_cambio))) : 0 };
      }
      return { pagado: importe, diferencia: 0 };
    },
    async guardarCancelacion(permitirDuplicado = false) {
      this.guardando = true;
      try {
        const f = this.formCanc;
        const imputaciones = Object.entries(f.imputaciones)
          .map(([obligacion_id, v]) => ({
            obligacion_id: Number(obligacion_id),
            importe: Number(v.importe) || undefined,
            cantidad: Number(v.cantidad) || undefined,
            cotizacion_devolucion: Number(v.cotizacion_devolucion) || undefined,
          }))
          .filter((i) => i.importe || i.cantidad);
        await api.post(`/cuentas-relacionadas/${this.detalle.cuenta.id}/cancelaciones`, {
          sentido: f.sentido, forma: f.forma, moneda: f.forma === "materiales" ? "ARS" : f.moneda,
          tipo_cambio: Number(f.tipo_cambio) || undefined, fecha: f.fecha,
          medio: f.forma === "materiales" ? "materiales" : f.medio,
          banco: f.banco || undefined, referencia: f.referencia || undefined, observaciones: f.observaciones || undefined,
          cheque: this.esCheque ? { ...f.cheque, fecha_cobro: f.cheque.fecha_cobro || undefined } : undefined,
          imputaciones, permitir_duplicado: permitirDuplicado || undefined,
        });
        this.toast.success("Registrado");
        this.modal = null;
        await this.refrescar();
      } catch (err) {
        if (err.response?.status === 409 && err.response?.data?.codigo === "CHEQUE_DUPLICADO" && !permitirDuplicado) {
          this.guardando = false;
          if (confirm(err.response.data.message + "\n\n¿Guardar igual?")) return this.guardarCancelacion(true);
          return;
        }
        this.error(err, "No se pudo registrar");
      } finally { this.guardando = false; }
    },
    // ── Compensar ──
    abrirCompensacion() {
      const imp = {};
      for (const o of this.compensables) imp[o.id] = { sel: false, importe: "" };
      // Arranca en el mes que se está mirando, si se mira uno, con su último día.
      let fecha = this.hoy;
      if (this.mes) {
        const [a, m] = this.mes.split("-").map(Number);
        const fin = `${this.mes}-${String(new Date(a, m, 0).getDate()).padStart(2, "0")}`;
        if (fin < fecha) fecha = fin;
      }
      this.formComp = { fecha, mes: this.mes || "", observaciones: "", imp };
      this.modal = "compensar";
    },
    // Al elegir, va todo lo pendiente; después se puede bajar a mano o con "llevar este lado a".
    alElegirComp(o) {
      const i = this.formComp.imp[o.id];
      i.importe = i.sel ? Number(o.saldo) : "";
    },
    // Un lado se reparte, desde lo más viejo, hasta lo que suma el otro.
    ajustarLadoComp(sentido) {
      let resto = sentido === "debemos" ? this.totalCompCreditos : this.totalCompDeudas;
      for (const o of this.compensables.filter((x) => x.sentido === sentido && this.formComp.imp[x.id].sel)) {
        const importe = r2(Math.min(resto, Number(o.saldo)));
        this.formComp.imp[o.id].importe = importe > 0 ? importe : "";
        if (!(importe > 0)) this.formComp.imp[o.id].sel = false;
        resto = r2(resto - importe);
      }
    },
    async guardarCompensacion() {
      const f = this.formComp;
      const total = this.totalCompDeudas;
      if (!confirm(`¿Compensar $ ${this.fmt(total)} con ${this.detalle.cuenta.nombre} al ${formatFecha(f.fecha)}?\n\n` +
        `Baja lo mismo de lo que le debemos y de lo que nos debe. No mueve plata ni entra al flujo de caja.`)) return;
      this.guardando = true;
      try {
        await api.post(`/cuentas-relacionadas/${this.detalle.cuenta.id}/compensaciones`, {
          fecha: f.fecha, observaciones: f.observaciones || undefined,
          imputaciones: this.compElegidas.map((o) => ({ obligacion_id: o.id, importe: r2(f.imp[o.id].importe) })),
        });
        this.toast.success("Compensado");
        this.modal = null;
        await this.refrescar();
      } catch (err) { this.error(err, "No se pudo compensar"); }
      finally { this.guardando = false; }
    },
    // ── Cambiar a qué deudas va (18/12/2026) ──
    abrirReimputar(c) {
      const mitades = c.compensa_con_id
        ? (this.detalle?.cancelaciones || []).filter((x) => x.id === c.id || x.id === c.compensa_con_id)
        : [c];
      const actual = {};
      for (const m of mitades) {
        for (const i of m.imputaciones || []) actual[i.obligacion_id] = r2((actual[i.obligacion_id] || 0) + Number(i.importe || 0));
      }
      const imp = {};
      for (const o of this.detalle?.obligaciones || []) imp[o.id] = { sel: !!actual[o.id], importe: actual[o.id] || "", actual: actual[o.id] || 0 };
      this.formReimp = { c, mitades, comp: !!c.compensa_con_id, mes: "", imp };
      this.modal = "reimputar";
    },
    // Hasta dónde llegar: en una devolución, su importe; en una compensación, lo que suma el otro lado.
    reimpMetaDe(sentido) {
      const f = this.formReimp;
      if (!f) return 0;
      if (!f.comp) return Number(f.c.importe);
      return this.reimpLados.find((l) => l.sentido !== sentido)?.total || 0;
    },
    alElegirReimp(o) {
      const i = this.formReimp.imp[o.id];
      if (!i.sel) { i.importe = ""; return; }
      const lado = this.reimpLados.find((l) => l.sentido === o.sentido);
      const falta = r2(this.reimpMetaDe(o.sentido) - (lado?.total || 0));
      i.importe = falta > 0.005 ? r2(Math.min(o.disponible, falta)) : o.disponible;
    },
    // Las deudas siguientes: desde la más vieja hasta llegar (lo decidió un socio, 18/12/2026).
    repartirReimp(sentido) {
      const f = this.formReimp;
      let resto = r2(this.reimpMetaDe(sentido));
      for (const o of this.reimpCandidatas.filter((x) => x.sentido === sentido)) {
        const importe = r2(Math.min(resto, o.disponible));
        f.imp[o.id].sel = importe > 0;
        f.imp[o.id].importe = importe > 0 ? importe : "";
        resto = r2(resto - Math.max(importe, 0));
      }
    },
    async guardarReimputar() {
      const f = this.formReimp;
      const imputaciones = this.reimpCandidatas
        .filter((o) => f.imp[o.id]?.sel && Number(f.imp[o.id].importe) > 0)
        .map((o) => ({ obligacion_id: o.id, importe: r2(f.imp[o.id].importe) }));
      this.guardando = true;
      try {
        await api.put(`/cuentas-relacionadas/cancelaciones/${f.c.id}/imputaciones`, { imputaciones });
        this.toast.success("Listo: cambió a qué deudas va");
        this.modal = null;
        await this.refrescar();
      } catch (err) { this.error(err, "No se pudo cambiar"); }
      finally { this.guardando = false; }
    },
    async borrarCancelacion(c) {
      const extra = c.cheque?.id ? " También se borra su cheque de la pantalla de Cheques." : "";
      if (c.compensa_con_id) {
        if (!confirm("¿Eliminar esta compensación? Se borran sus dos mitades: lo que le debíamos y lo que nos debía vuelven a tener saldo.")) return;
      } else if (!confirm(`¿Eliminar este movimiento? Las deudas que cancelaba vuelven a tener saldo.${extra}`)) return;
      try { await api.delete(`/cuentas-relacionadas/cancelaciones/${c.id}`); await this.refrescar(); }
      catch (err) { this.error(err, "No se pudo eliminar"); }
    },
  },
  async mounted() {
    cargarCuentasBancarias().then((c) => { this.cuentasBancarias = c; }).catch(() => {});
    await this.cargar();
    // Llegó desde "Registrar pago": abrir la deuda de ese pago, precargada.
    this.abrirSegunLaDireccion();
    const pagoId = Number(this.$route.query.pago_id);
    if (pagoId) {
      const p = this.pendientes.find((x) => x.pago_id === pagoId);
      if (p) await this.registrarDesdePago(p);
    }
  },
};
</script>

<style scoped>
.cuenta-resumen { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; margin: 12px 0 6px; }
td.acciones { white-space: nowrap; }
td.acciones .btn-sm + .btn-sm { margin-left: 4px; }
.cr-bloque { border-radius: 10px; padding: 10px 12px; }
.cr-bloque.debemos { background: #fff7ed; }
.cr-bloque.nos-deben { background: #eef4fb; }
.cr-titulo { font-weight: 700; font-size: .88rem; margin-bottom: 6px; }
.cr-fila { display: flex; justify-content: space-between; gap: 10px; font-size: .86rem; padding: 2px 0; font-variant-numeric: tabular-nums; }
.cr-fila.saldo { border-top: 1px solid rgba(0,0,0,.08); margin-top: 4px; padding-top: 5px; font-size: .92rem; }
.cr-bloque.debemos .cr-fila.saldo strong { color: #b91c1c; }
.cr-bloque.nos-deben .cr-fila.saldo strong { color: #166534; }
.cr-barra { height: 6px; background: rgba(0,0,0,.08); border-radius: 3px; margin-top: 8px; overflow: hidden; }
.cr-barra div { height: 100%; background: #2a78d6; border-radius: 3px; }
.deuda-total { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; margin: 6px 0 12px; padding: 10px 12px;
  border-radius: 8px; background: #fff7ed; }
.deuda-total strong { font-size: 1.15rem; }
.deuda-total small { flex-basis: 100%; font-size: .78rem; color: var(--color-text-muted); }
.fila-total { display: flex; gap: 8px; align-items: center; }
.fila-total input { max-width: 220px; }
.aviso-sobra { color: #9a3412 !important; }
details.detalle-imp { margin: 6px 0 10px; }
details.detalle-imp summary { cursor: pointer; font-size: .92rem; margin-bottom: 6px; }
/* Con muchas deudas, la lista se recorre sola y el botón Registrar queda cerca. */
.lista-imp { max-height: 340px; overflow-y: auto; padding-right: 4px; }
.imp.elegida { border-color: var(--color-accent); background: var(--color-accent-dim); }
.filtro-mes { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 12px 0 4px; }
.cuenta-resumen.mes .cr-bloque { background: rgba(42,120,214,0.06); }
tfoot tr.total td { font-weight: 800; border-top: 2px solid #cbd5e1; background: rgba(100,116,139,0.06); }
.filtro-mes input { padding: 5px 8px; border: 1px solid #cbd5e1; border-radius: 6px; }
.filtro-mes .activo { background: var(--color-accent, #2a78d6); color: #fff; }
.filtro-mes .sub { margin-left: 6px; }
.ayuda { margin: 8px 0 0; font-size: 0.86rem; color: var(--color-text-muted); line-height: 1.5; }
.aviso { border-left: 4px solid #b45309; margin-bottom: 14px; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; padding: 6px 0; }
.sub { color: var(--color-text-muted); font-size: 0.8rem; }
.bloque { display: block; margin-top: 2px; }
.num { text-align: right; white-space: nowrap; }
.pos { color: #15803d; font-weight: 700; }
.neg { color: #b91c1c; font-weight: 700; }
.clic { cursor: pointer; }
.sel { background: var(--color-accent-dim); }
.resumen { margin: 10px 0 0; font-size: 0.86rem; }
.resumen strong { margin-left: 8px; }
h4 { margin: 18px 0 8px; color: var(--color-accent); font-size: 0.95rem; }
.badge { padding: 2px 8px; border-radius: 10px; font-size: 0.75rem; font-weight: 700; white-space: nowrap; }
.b-deuda { background: rgba(185, 28, 28, 0.1); color: #b91c1c; }
.b-credito { background: rgba(21, 128, 61, 0.1); color: #15803d; }
.e-pendiente { background: rgba(180, 83, 9, 0.12); color: #b45309; }
.e-parcial { background: rgba(42, 120, 214, 0.12); color: #2a78d6; }
.e-saldada { background: rgba(21, 128, 61, 0.12); color: #15803d; }
.btn-plano { background: #6b7280; }
.btn-sm { border: none; border-radius: 6px; padding: 4px 10px; cursor: pointer; font-size: 0.8rem; }
.btn-ok { background: #15803d; color: #fff; }
.btn-delete { background: rgba(220, 38, 38, 0.12); color: #dc2626; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb), 0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 560px; max-height: 90vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb), 0.2); }
.modal-box.ancho { max-width: 680px; }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
.modal-body { padding: 18px 20px; }
.fila { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.fila.tres { grid-template-columns: 1fr 1fr 1fr; }
@media (max-width: 560px) { .fila, .fila.tres { grid-template-columns: 1fr; } }
.form-group { margin-bottom: 12px; }
.opciones { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.opciones label { flex: 1; display: flex; align-items: center; gap: 6px; padding: 8px 12px; border: 1.5px solid var(--color-surface-2); border-radius: 10px; cursor: pointer; font-size: 0.9rem; min-width: 140px; }
.opciones label.activa { border-color: var(--color-accent); background: var(--color-accent-dim); font-weight: 700; }
.opciones input { width: auto; }
.cheque-box { padding: 12px; border-radius: 10px; background: var(--color-surface-2); margin-bottom: 12px; }
.nota { display: block; margin: -4px 0 12px; font-size: 0.78rem; color: var(--color-text-muted); line-height: 1.4; }
.imp { padding: 10px; border: 1.5px solid var(--color-surface-2); border-radius: 10px; margin: 8px 0; }
.imp-desc { font-size: 0.88rem; margin-bottom: 6px; }
.imp-campos { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; }
.imp-campos .form-group { margin: 0; flex: 1; min-width: 130px; }
.link { background: none; border: none; color: #2a78d6; font-size: 0.78rem; cursor: pointer; text-decoration: underline; padding-bottom: 8px; }
.total { text-align: right; font-weight: 800; color: var(--color-accent); margin: 10px 0 12px; }
.b-interes { background: #fff4e0; color: #9a5b00; margin-left: 6px; }
.link-interes { margin-left: 6px; font-size: 0.85em; }
.cr-fila.sub { font-size: 0.85em; }
/* Lo que es por cheques que todavía no vencieron: se distingue de lo vencido. */
.a-vencer-txt, .a-vencer-txt td { color: #1d4ed8; }
.b-a-vencer { background: #e0ecff; color: #1d4ed8; margin-left: 6px; white-space: nowrap; }
/* Saldo de la cuenta y mes a mes */
.cr-bloque.neto { background: rgba(100, 116, 139, 0.08); }
.materiales { margin: 14px 0; padding: 4px 14px 10px; border: 1px solid var(--color-surface-2, #e2e8f0); border-radius: 10px; }
details.cc { margin: 10px 0 4px; }
details.cc summary { cursor: pointer; font-weight: 700; font-size: .9rem; color: var(--color-accent, #2a78d6); margin-bottom: 6px; }
details.cc td, details.cc th { font-size: .84rem; }
/* Compensar */
.b-comp { background: rgba(100, 116, 139, 0.14); color: #475569; }
.comp-lado { margin: 12px 0; }
.comp-titulo { display: flex; justify-content: space-between; gap: 10px; font-weight: 700; font-size: .9rem; padding: 6px 0; border-bottom: 1.5px solid var(--color-surface-2); }
.comp-item { display: flex; align-items: center; gap: 10px; padding: 7px 8px; border-radius: 8px; cursor: pointer; font-size: .86rem; }
.comp-item:hover { background: var(--color-surface-2); }
.comp-item.elegido { background: var(--color-accent-dim); }
.comp-item input[type="checkbox"] { width: auto; flex: none; }
.comp-desc { flex: 1; min-width: 0; }
.comp-importe { width: 140px; flex: none; }
.acciones-canc { white-space: nowrap; }
.acciones-canc .btn-sm + .btn-sm { margin-left: 4px; }
@media (max-width: 560px) { .comp-item { flex-wrap: wrap; } .comp-importe { width: 100%; } }
</style>
