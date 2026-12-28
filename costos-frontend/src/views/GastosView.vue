<template>
  <div>
    <!-- Solapas dentro de la obra -->
    <div style="display:flex; gap:6px; margin-bottom:14px;">
      <router-link :to="{ name: 'Gastos', params: { obraId } }" style="padding:8px 16px;border-radius:8px 8px 0 0;background:#fff;color:#b45309;font-weight:600;font-size:.9rem;text-decoration:none;box-shadow:0 -2px 6px rgba(0,0,0,.06);">🧱 Gastos de obra</router-link>
      <router-link :to="{ name: 'GastosAdminObra', params: { obraId } }" style="padding:8px 16px;border-radius:8px 8px 0 0;background:#eef2f7;color:#334155;font-weight:600;font-size:.9rem;text-decoration:none;">🏢 Gastos administrativos</router-link>
      <router-link :to="{ name: 'CostoRealObra', params: { obraId } }" style="padding:8px 16px;border-radius:8px 8px 0 0;background:#eef2f7;color:#334155;font-weight:600;font-size:.9rem;text-decoration:none;">💰 Costo real</router-link>
      <router-link :to="{ name: 'IngresosObra', params: { obraId } }" style="padding:8px 16px;border-radius:8px 8px 0 0;background:#eef2f7;color:#334155;font-weight:600;font-size:.9rem;text-decoration:none;">💵 Ingresos</router-link>
      <router-link :to="{ name: 'ComparativaObra', params: { obraId } }" style="padding:8px 16px;border-radius:8px 8px 0 0;background:#eef2f7;color:#334155;font-weight:600;font-size:.9rem;text-decoration:none;">📊 Comparativa</router-link>
    </div>

    <!-- Encabezado con nombre de la obra -->
    <div class="card" style="margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <h2 style="margin:0; color:var(--color-accent); font-size:1.2rem;">
          🏗 {{ obra?.nombre || 'Cargando...' }}
        </h2>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <!-- Botón "Notas de Pedido" sacado a pedido: las notas son del circuito
               de compras, no del registro de gastos. La ruta sigue existiendo
               (NotasPedidoObra) y control de gestión y jefe de obra la siguen
               teniendo desde el encabezado y el panel lateral. Para volver a
               ponerlo, restaurar el botón con v-if="authStore.canAccessNotas". -->
          <!-- La obra es de consulta: los gastos se registran, corrigen y pagan
               desde el menú superior "Gastos", eligiendo el destino. -->
          <span style="font-size:0.85rem; color:var(--color-text-muted);">
            Para registrar o corregir un gasto: menú <strong>Gastos</strong>.
          </span>
        </div>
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
        <div class="form-group" style="margin:0; flex:1; min-width:130px;">
          <label>Tipo</label>
          <select v-model="filtroTipo">
            <option value="">Todos</option>
            <option value="mano_obra">Mano de obra</option>
            <option value="materiales">Materiales</option>
            <option value="equipos">Equipos</option>
            <option value="gastos_generales">Gastos generales de obra</option>
            <option value="administrativos">Gastos administrativos de la obra</option>
            <option value="inversiones">Inversiones y adquisiciones</option>
          </select>
        </div>
        <div class="form-group" style="margin:0; flex:1; min-width:150px;">
          <label>Proveedor</label>
          <input type="text" v-model="filtroProveedor" placeholder="Nombre del proveedor" @keyup.enter="cargarGastos" />
        </div>
        <div class="form-group" style="margin:0; flex:1; min-width:150px;">
          <label>N° de comprobante</label>
          <input type="text" v-model="filtroComprobante" placeholder="0001-00001234" @keyup.enter="cargarGastos" />
        </div>
        <div class="form-group" style="margin:0; flex:1; min-width:130px;">
          <label>Forma de pago</label>
          <select v-model="filtroFormaPago">
            <option value="">Todas</option>
            <option value="efectivo">Efectivo</option>
            <option value="transferencia">Transferencia</option>
            <option value="debito_automatico">Débito automático</option>
            <option value="echeq">Echeq</option>
            <option value="cheque">Cheque (físico)</option>
          </select>
        </div>
        <button @click="cargarGastos" class="btn-action btn-info" style="height:42px;">
          <i class="fas fa-search"></i> Filtrar
        </button>
        <button @click="limpiarFiltros" class="btn-action" style="height:42px; background:#6b7280;">
          <i class="fas fa-times"></i> Limpiar
        </button>
      </div>
    </div>

    <!-- Gastos del día -->
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title">📋 Gastos del día ({{ hoy }})</div>
      <div v-if="gastosHoy.length === 0" style="color:var(--color-text-muted); font-size:0.9rem;">
        Sin gastos registrados hoy.
      </div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>N° gasto</th><th>Tipo</th><th>Rubro / concepto</th><th>Descripción</th><th>{{ gastosHoy.some((g) => esPersonalGasto(g)) ? 'Proveedor / Empleado' : 'Proveedor' }}</th><th>N° Comprobante</th><th>Forma de pago</th><th>Monto</th><th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="g in gastosHoy" :key="g.id">
              <td class="num-gasto">{{ numeroGasto('obra', g.id) }}</td>
              <td><span :class="['badge', `badge-${g.tipo}`]">{{ labelTipo(g.tipo) }}</span></td>
              <td>{{ rubroTexto(g) }}</td>
              <td>{{ g.descripcion }}</td>
              <td>{{ g.proveedor || '—' }}<span v-if="esPersonalGasto(g) && g.cuit" class="sub" style="display:block;">CUIT {{ g.cuit }}</span></td>
              <td>{{ g.nro_comprobante || '—' }}</td>
              <td><span :class="['badge', `badge-${g.forma_pago}`]">{{ labelPago(g.forma_pago) }}</span></td>
              <td><strong>${{ formatMonto(g.monto_total) }}</strong><span v-if="composicionDe(g.facturas).hayNotas" class="composicion">Factura ${{ formatMonto(composicionDe(g.facturas).facturas) }}<template v-if="composicionDe(g.facturas).notas_debito"> + ND ${{ formatMonto(composicionDe(g.facturas).notas_debito) }}</template><template v-if="composicionDe(g.facturas).notas_credito"> − NC ${{ formatMonto(composicionDe(g.facturas).notas_credito) }}</template></span><span v-if="g.moneda === 'USD'" style="display:block; font-size:0.74rem; color:#1e3a5f;">US$ {{ formatMonto(g.monto_moneda) }} a ${{ formatMonto(g.tipo_cambio) }}</span></td>
              <td>
                <button v-if="g.comprobantes?.length" @click="verComprobantes(g)" class="btn-sm btn-comprobante" :title="tituloComprobantes(g)">
                  <i class="fas fa-paperclip"></i><span v-if="g.comprobantes.length > 1" class="cant">{{ g.comprobantes.length }}</span>
                </button>
                <button v-if="tieneFactura(g)" @click="detalleFactura = g" class="btn-sm btn-comprobante" title="Ver detalle de factura">🧾</button>
                <a :href="historialHref('gastos', g.id)" target="_blank" rel="noopener" class="btn-sm btn-hist" title="Historial: quién lo cargó, lo corrigió o lo borró"><i class="fas fa-clock-rotate-left"></i></a>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Gastos por tipo (filtrados) -->
    <template v-for="tipo in tiposActivos" :key="tipo.key">
      <div class="card" style="margin-bottom:14px;">
        <div class="card-title">{{ tipo.icon }} {{ tipo.label }}</div>
        <div v-if="gastosPorTipo(tipo.key).length === 0" style="color:var(--color-text-muted); font-size:0.9rem;">
          Sin gastos para este tipo en el período seleccionado.
        </div>
        <div v-else>
          <div class="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>N° gasto</th><th>Fecha</th><th>Rubro / concepto</th><th>Descripción</th><th>{{ columnaProveedor(tipo.key) }}</th><th>N° Comprobante</th><th>Forma pago</th><th>Monto</th><th>Pago</th><th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(g, i) in gastosPorTipo(tipo.key)" :key="`${g.id}-${i}`" :class="{ anulado: g._anulado }">
                  <td class="num-gasto">{{ numeroGasto('obra', g.id) }}</td>
                  <td>{{ formatFecha(g._fecha_display) }}</td>
                  <td>{{ rubroTexto(g) }}</td>
                  <td>
                    {{ g.descripcion }}
                    <span v-if="g._cheque_num" style="font-size:0.78rem; color:var(--color-text-muted); display:block;">
                      Cheque N° {{ g._cheque_num }}
                      <span v-if="g._cheque_beneficiario"> · a {{ g._cheque_beneficiario }}</span>
                      <span v-if="g._anulado" class="marca-anulado">NO CUENTA</span>
                    </span>
                    <span v-if="g._esContado" style="font-size:0.78rem; color:var(--color-text-muted); display:block;">
                      Pagado en el momento ({{ g._contado ? labelPago(g._contado) : 'varios medios' }})
                    </span>
                  </td>
                  <td>{{ g.proveedor || '—' }}<span v-if="esPersonalGasto(g) && g.cuit" class="sub" style="display:block;">CUIT {{ g.cuit }}</span></td>
                  <td>{{ g.nro_comprobante || '—' }}</td>
                  <td><span :class="['badge', `badge-${g.forma_pago}`]">{{ labelPago(g.forma_pago) }}</span></td>
                  <td><strong>${{ formatMonto(g._monto_display) }}</strong><template v-if="g._completo || Number(g._monto_display) === Number(g.monto_total)"><span v-if="Number(g.saldo_a_favor) > 0" class="a-favor">Queda ${{ formatMonto(g.saldo_a_favor) }} a favor con el proveedor</span><span v-if="composicionDe(g.facturas).hayNotas" class="composicion">Factura ${{ formatMonto(composicionDe(g.facturas).facturas) }}<template v-if="composicionDe(g.facturas).notas_debito"> + ND ${{ formatMonto(composicionDe(g.facturas).notas_debito) }}</template><template v-if="composicionDe(g.facturas).notas_credito"> − NC ${{ formatMonto(composicionDe(g.facturas).notas_credito) }}</template></span></template><span v-if="g.moneda === 'USD' && (g._completo || Number(g._monto_display) === Number(g.monto_total))" style="display:block; font-size:0.74rem; color:#1e3a5f;">US$ {{ formatMonto(g.monto_moneda) }} a ${{ formatMonto(g.tipo_cambio) }}</span></td>
                  <td>
                    <!-- El saldo lo calcula el backend con los pagos imputados:
                         no es lo mismo "la factura está cargada" que "está pagada". -->
                    <span v-if="!g.pago" class="sub">—</span>
                    <span v-else-if="g.pago.esta_pagado" class="badge badge-pagado">
                      <i class="fas fa-check"></i> Pagado
                    </span>
                    <!-- Entregar un cheque no paga el gasto: lo paga cuando se debita. -->
                    <span v-else-if="chequesAPagar(g) > 0" class="badge badge-parcial"
                          :title="`Pagado $${formatMonto(g.pago.salido)} de $${formatMonto(g.pago.total)}`">
                      Cheques a pagar ${{ formatMonto(chequesAPagar(g)) }}
                    </span>
                    <span v-else-if="g.pago.cubierto > 0" class="badge badge-parcial" :title="`Pagado $${formatMonto(g.pago.cubierto)} de $${formatMonto(g.pago.total)}`">
                      Debe ${{ formatMonto(g.pago.saldo) }}
                    </span>
                    <span v-else class="badge badge-impago">Impago</span>
                  </td>
                  <td>
                    <!-- Solo consulta: los comprobantes se pueden ver. Registrar
                         pagos, ver cheques, editar y borrar: menú Gastos. -->
                    <button v-if="g.comprobantes?.length" @click="verComprobantes(g)" class="btn-sm btn-comprobante" :title="tituloComprobantes(g)">
                      <i class="fas fa-paperclip"></i><span v-if="g.comprobantes.length > 1" class="cant">{{ g.comprobantes.length }}</span>
                    </button>
                    <button v-if="tieneFactura(g)" @click="detalleFactura = g" class="btn-sm btn-comprobante" title="Ver detalle de factura">🧾</button>
                <a :href="historialHref('gastos', g.id)" target="_blank" rel="noopener" class="btn-sm btn-hist" title="Historial: quién lo cargó, lo corrigió o lo borró"><i class="fas fa-clock-rotate-left"></i></a>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div style="text-align:right; margin-top:10px; font-weight:800; color:var(--color-accent);">
            Subtotal: ${{ formatMonto(totalPorTipo(tipo.key)) }}
          </div>
        </div>
      </div>
    </template>

    <!-- Total general -->
    <div v-if="gastosExpandidos.length > 0" class="card" style="background:var(--color-accent); color:#fff;">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <span style="font-size:1.1rem; font-weight:800;">💰 TOTAL GASTOS</span>
        <span style="font-size:1.4rem; font-weight:900;">${{ formatMonto(totalGeneral) }}</span>
      </div>
    </div>

    <!-- Modal comprobantes -->
    <div v-if="modalComprobantes" class="modal-overlay" @click.self="modalComprobantes = false">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Comprobantes — {{ gastoSeleccionado?.descripcion }}</h3>
          <button @click="modalComprobantes = false" class="modal-close">✕</button>
        </div>
        <div style="padding:16px;">
          <div v-for="c in gastoSeleccionado?.comprobantes || []" :key="c.id" class="comp-fila">
            <i :class="iconoComprobante(c.nombre)"></i>
            <span class="comp-nombre" :title="c.nombre">{{ c.nombre }}</span>
            <span class="comp-tipo">{{ labelTipoComprobante(c.tipo) }}</span>
            <a :href="comprobanteHref(c.url)" target="_blank" rel="noopener" class="btn-sm btn-comprobante">
              <i class="fas fa-eye"></i> Ver
            </a>
          </div>
        </div>
      </div>
    </div>

    <!-- El detalle de la factura, leído con IA, y la comparación con lo cargado -->
    <DetalleFactura
      v-if="detalleFactura"
      :duenio="{ gasto_id: detalleFactura.id }"
      :titulo="detalleFactura.descripcion"
      @cerrar="detalleFactura = null"
    />

    <!-- Registrar un pago contra este comprobante -->
    <RegistrarPago
      v-if="pagando"
      :gasto="pagando"
      @cerrar="pagando = null"
      @guardado="pagoGuardado"
    />

    <!-- Modal cheques -->
    <div v-if="modalCheques" class="modal-overlay" @click.self="modalCheques = false">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Cheques — {{ gastoSeleccionado?.descripcion }}</h3>
          <button @click="modalCheques = false" class="modal-close">✕</button>
        </div>
        <div v-if="gastoSeleccionado?.cheques?.length === 0" style="color:var(--color-text-muted); padding:16px 0;">
          Sin cheques registrados.
        </div>
        <div v-else class="table-wrapper">
          <table>
            <thead>
              <tr><th>N° Cheque</th><th>Banco</th><th>Beneficiario</th><th>Concepto</th><th>Emisión</th><th>Vencimiento</th><th>Pago</th><th>Importe</th><th>Estado</th></tr>
            </thead>
            <tbody>
              <tr v-for="ch in gastoSeleccionado?.cheques" :key="ch.id" :class="{ anulado: ch.estado === 'anulado' }">
                <td>
                  {{ ch.numero }}
                  <!-- Mismo cheque en otra factura: se dice cuáles paga y el total. -->
                  <span v-if="ch.grupo_id && compartidos[ch.grupo_id]"
                        style="display:block; font-size:0.76rem; color:#b45309; margin-top:2px; white-space:normal;">
                    🔗 {{ textoCompartido(compartidos[ch.grupo_id]) }}
                  </span>
                </td>
                <td>{{ ch.banco || '—' }}</td>
                <td>{{ ch.beneficiario || '—' }}</td>
                <td>{{ ch.concepto || '—' }}</td>
                <td>{{ formatFecha(ch.fecha_emision) }}</td>
                <td>{{ formatFecha(ch.fecha_vencimiento) }}</td>
                <td>{{ formatFecha(ch.fecha_pago) }}</td>
                <td><strong>${{ formatMonto(ch.importe) }}</strong></td>
                <td><span :class="['badge', `badge-${ch.estado}`]">{{ ch.estado }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="authStore.canModify" style="margin-top:14px;">
          <button @click="irAgregarCheque(gastoSeleccionado)" class="btn-action btn-cheques" style="width:100%;">
            <i class="fas fa-plus"></i> Agregar Cheque
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import { composicionFacturas, valorEnListado } from "../utils/iva.js";
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { hoyArgentina, formatFecha } from "../utils/fechas.js";
import { numeroGasto, leerNumeroGasto } from "../utils/numeroGasto.js";
// labelTipo ya existe acá para el tipo de gasto: el de comprobantes va aparte.
import { comprobanteHref, iconoComprobante, labelTipo as labelTipoComprobante } from "../utils/comprobantes.js";
import RegistrarPago from "../components/RegistrarPago.vue";
import DetalleFactura from "../components/DetalleFactura.vue";
import { pagaConCheques, labelPago } from "../utils/formasPago.js";
import { textoPeriodoSueldo } from "../components/PeriodoSueldo.vue";
import { textoCompartido } from "../utils/chequeCompartido.js";

export default {
  name: "GastosView",
  components: { RegistrarPago, DetalleFactura },
  props: ["obraId"],
  setup() {
    return { authStore: useAuthStore(), toast: useToast() };
  },
  data() {
    return {
      obra: null,
      gastos: [],
      gastosHoy: [],
      filtroNumero: "",
      filtroDesde: "",
      filtroHasta: "",
      filtroTipo: "",
      filtroProveedor: "",
      filtroComprobante: "",
      filtroFormaPago: "",
      modalCheques: false,
      modalComprobantes: false,
      detalleFactura: null,
      pagando: null,
      gastoSeleccionado: null,
      // grupo_id → qué facturas paga ese cheque (solo los compartidos).
      compartidos: {},
      tiposActivos: [
        { key: "mano_obra", label: "Mano de Obra", icon: "👷" },
        { key: "materiales", label: "Materiales", icon: "🧱" },
        { key: "equipos", label: "Equipos", icon: "🚜" },
        { key: "gastos_generales", label: "Gastos generales de obra", icon: "📋" },
        { key: "administrativos", label: "Gastos administrativos de la obra", icon: "🏢" },
        { key: "inversiones", label: "Inversiones y adquisiciones (no suman al costo)", icon: "🏗" },
      ],
    };
  },
  computed: {
    // El backend arma "los gastos de hoy" con la fecha de Argentina: el título
    // tiene que decir ese mismo día, no el del reloj del navegador.
    hoy() {
      return formatFecha(hoyArgentina());
    },
    // Expande los gastos con cheques (echeq o físico): una fila por cheque con su fecha_vencimiento e importe.
    // Con filtro de fechas activo, solo cuenta los cheques que vencen DENTRO del rango,
    // así el total de un período no arrastra cheques que vencen en otros meses (devengamiento correcto).
    gastosExpandidos() {
      // Buscando por número se ve el gasto entero, sin recortarlo por fecha.
      const porNumero = !!leerNumeroGasto(this.filtroNumero);
      const desde = (!porNumero && this.filtroDesde) || null;
      const hasta = (!porNumero && this.filtroHasta) || null;
      const hayFiltro = !!(desde || hasta);
      const enRango = (f) => (!desde || f >= desde) && (!hasta || f <= hasta);
      const rows = [];
      for (const g of this.gastos) {
        if (pagaConCheques(g.forma_pago) && g.cheques && g.cheques.length > 0) {
          for (const ch of g.cheques) {
            if (hayFiltro && !enRango(ch.fecha_vencimiento)) continue; // solo cheques del período
            // Un cheque anulado queda a la vista (tachado), pero con monto 0:
            // así el subtotal del tipo y el total general dicen lo mismo que
            // el costo de la obra, que tampoco lo cuenta.
            // Un rechazado ya reemplazado tampoco cuenta: cuenta el nuevo.
            const anulado = ch.estado === "anulado" || (ch.estado === "rechazado" && !!ch.reemplazado_por_id);
            rows.push({
              ...g,
              _fecha_display: ch.fecha_vencimiento,
              _monto_display: anulado ? 0 : ch.importe,
              _cheque_num: ch.numero,
              _cheque_beneficiario: ch.beneficiario || null,
              _anulado: anulado,
            });
          }
          // Pago mixto: la parte que se pagó en el momento, en la fecha del gasto.
          if (Number(g.monto_contado) > 0 && (!hayFiltro || enRango(g.fecha))) {
            rows.push({
              ...g, _fecha_display: g.fecha, _monto_display: g.monto_contado,
              _cheque_num: null, _esContado: true, _contado: g.medio_contado,
            });
          }
        } else {
          rows.push({ ...g, _fecha_display: g.fecha, _monto_display: valorEnListado(g, g.monto_total), _cheque_num: null, _completo: true });
        }
      }
      return rows.sort((a, b) => new Date(b._fecha_display) - new Date(a._fecha_display));
    },
    // Las inversiones (bienes de uso) se listan aparte y no suman al total de gastos.
    totalGeneral() {
      return this.gastosExpandidos.filter((g) => g.tipo !== "inversiones").reduce((s, g) => s + Number(g._monto_display), 0);
    },
  },
  methods: {
    numeroGasto,
    // El historial del registro (Control y cierre → Registro de cambios), en otra pestaña.
    historialHref(tabla, id) {
      return this.$router.resolve({ name: "RegistroCambios", query: { tabla, registro_id: String(id) } }).href;
    },
    // Facturas, notas de crédito y de débito del gasto (utils/iva.js).
    composicionDe(facturas) { return composicionFacturas(facturas); },
    formatMonto(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    comprobanteHref, iconoComprobante, labelTipoComprobante,
    formatFecha,
    tieneFactura(g) { return (g.comprobantes || []).some((c) => c.tipo === "factura"); },
    verComprobantes(g) { this.gastoSeleccionado = g; this.modalComprobantes = true; },
    tituloComprobantes(g) {
      const n = g.comprobantes?.length || 0;
      return n === 1 ? g.comprobantes[0].nombre : `Ver ${n} comprobantes`;
    },
    labelTipo(t) {
      return { mano_obra: "Mano de obra", materiales: "Materiales", equipos: "Equipos",
               gastos_generales: "Gastos generales", administrativos: "Administrativos" }[t] || t;
    },
    // Mano de obra siempre es personal (empleado o contratista). "Administrativos"
    // (gasto de certificado de una obra) puede ser un sueldo cargado directo a
    // esa obra, según el rubro elegido.
    esPersonalGasto(g) { return g.tipo === "mano_obra" || g.rubroFlujo?.categoria_admin === "sueldo"; },
    columnaProveedor(tipoKey) {
      if (tipoKey === "mano_obra") return "Empleado";
      if (tipoKey === "administrativos" && this.gastosPorTipo(tipoKey).some((g) => this.esPersonalGasto(g))) return "Proveedor / Empleado";
      return "Proveedor";
    },
    // Rubro · concepto (período, vehículo); los cargados antes del catálogo, su subtipo.
    rubroTexto(g) {
      if (!g.rubroFlujo) return g.subtipo ? this.labelSubtipo(g.subtipo) : "—";
      let t = g.rubroFlujo.nombre;
      if (g.concepto) t += ` · ${g.concepto.nombre}`;
      if (g.periodo) t += ` (${textoPeriodoSueldo(g)})`;
      if (g.bienUso) t += ` · ${g.bienUso.identificacion || g.bienUso.descripcion}`;
      return t;
    },
    labelSubtipo(s) {
      return {
        propio: "Personal propio", subcontratista: "Subcontratista",
        compra: "Compra", alquiler: "Alquiler", mantenimiento: "Mantenimiento",
        sellado: "Sellado y escribano", seguros: "Seguros del personal",
        caucion: "Póliza de caución", combustible: "Combustible",
        libreria: "Librería y pañol", otros: "Otros",
      }[s] || s;
    },
    labelPago,
    pagaConCheques,
    // Lo que falta debitarse de los cheques del gasto (los pendientes).
    chequesAPagar(g) {
      return (g.cheques || []).filter((c) => c.estado === "pendiente").reduce((s, c) => s + Number(c.importe || 0), 0);
    },
    gastosPorTipo(tipo) { return this.gastosExpandidos.filter((g) => g.tipo === tipo); },
    totalPorTipo(tipo) { return this.gastosPorTipo(tipo).reduce((s, g) => s + Number(g._monto_display), 0); },
    limpiarFiltros() {
      this.filtroNumero = "";
      this.filtroDesde = ""; this.filtroHasta = ""; this.filtroTipo = "";
      this.filtroProveedor = ""; this.filtroComprobante = ""; this.filtroFormaPago = "";
      this.cargarGastos();
    },
    async cargarObra() {
      try { const r = await api.get(`/obras/${this.obraId}`); this.obra = r.data; } catch {}
    },
    async cargarGastos() {
      try {
        const params = { obra_id: this.obraId };
        // Por número se busca ese gasto y nada más: con las fechas puestas no aparecería.
        const numero = leerNumeroGasto(this.filtroNumero);
        if (numero) {
          const { data } = numero.origen === "admin" ? { data: [] } : await api.get("/gastos", { params: { ...params, id: numero.id } });
          this.gastos = data;
          return;
        }
        if (this.filtroDesde) params.fecha_desde = this.filtroDesde;
        if (this.filtroHasta) params.fecha_hasta = this.filtroHasta;
        if (this.filtroTipo) params.tipo = this.filtroTipo;
        if (this.filtroProveedor) params.proveedor = this.filtroProveedor;
        if (this.filtroComprobante) params.nro_comprobante = this.filtroComprobante;
        if (this.filtroFormaPago) params.forma_pago = this.filtroFormaPago;
        const r = await api.get("/gastos", { params });
        this.gastos = r.data;
      } catch { this.gastos = []; }
    },
    async cargarGastosHoy() {
      try {
        const r = await api.get("/gastos/hoy", { params: { obra_id: this.obraId } });
        this.gastosHoy = r.data;
      } catch { this.gastosHoy = []; }
    },
    irAgregarGasto() { this.$router.push({ name: "AgregarGasto", params: { obraId: this.obraId } }); },
    editarGasto(g) { this.$router.push({ name: "EditarGasto", params: { obraId: this.obraId, gastoId: g.id } }); },
    // Si alguno de sus cheques también paga otras facturas, se trae el detalle.
    async verCheques(g) {
      this.gastoSeleccionado = g;
      this.compartidos = {};
      this.modalCheques = true;
      const grupos = [...new Set((g.cheques || []).map((c) => c.grupo_id).filter(Boolean))];
      for (const id of grupos) {
        try {
          const { data } = await api.get(`/cheques/grupo/${id}`);
          if (data) this.compartidos = { ...this.compartidos, [id]: data };
        } catch { /* sin detalle: el cheque se muestra igual */ }
      }
    },
    textoCompartido,
    abrirPago(g) { this.pagando = g; },
    pagoGuardado() { this.pagando = null; this.cargarGastos(); this.cargarGastosHoy(); },
    irAgregarCheque(g) { this.modalCheques = false; this.$router.push({ name: "Cheques", query: { gasto_id: g.id } }); },
    async eliminarGasto(id) {
      if (!confirm("¿Eliminar este gasto?")) return;
      try {
        await api.delete(`/gastos/${id}`);
        this.toast.success("Gasto eliminado");
        this.cargarGastos();
        this.cargarGastosHoy();
      } catch (e) { this.toast.error(e.response?.data?.message || "Error al eliminar"); }
    },
  },
  mounted() {
    this.cargarObra();
    this.cargarGastos();
    this.cargarGastosHoy();
  },
  watch: {
    obraId() { this.cargarObra(); this.cargarGastos(); this.cargarGastosHoy(); },
  },
};
</script>

<style scoped>
.a-favor { display: block; font-size: 0.74rem; color: #1d4ed8; font-weight: 600; }
.composicion { display: block; font-size: 0.74rem; color: #b91c1c; font-weight: 600; }
/* Un cheque anulado sigue a la vista, pero se lee como lo que es: no cuenta. */
tr.anulado td { opacity: 0.55; }
.num-gasto { white-space: nowrap; font-weight: 700; }
.sub { font-size: 0.78rem; color: var(--color-text-muted); }
tr.anulado td:last-child { opacity: 1; }
.marca-anulado { font-size: 0.68rem; font-weight: 800; letter-spacing: 0.04em; background: rgba(90,96,128,0.15); color: var(--color-text-muted); padding: 1px 6px; border-radius: 8px; margin-left: 6px; }
.btn-sm { padding: 5px 8px; border: none; border-radius: 6px; cursor: pointer; font-size: 0.8rem; margin-left: 4px; text-decoration: none; display: inline-flex; align-items: center; }
.btn-edit { background: rgba(var(--accent-rgb),0.12); color: var(--color-accent); }
.btn-delete { background: rgba(220,38,38,0.12); color: #dc2626; }
.btn-hist { background: var(--color-surface-2); color: var(--color-text-muted); }
.btn-cheques-sm { background: rgba(14,116,144,0.12); color: #0e7490; }
.btn-pagar { background: rgba(21,128,61,0.12); color: #15803d; }
.badge-pagado { background: rgba(21,128,61,0.14); color: #15803d; }
.badge-parcial { background: rgba(180,83,9,0.14); color: #b45309; }
.badge-impago { background: rgba(235,104,52,0.14); color: #c2410c; }
.btn-comprobante { background: rgba(21,128,61,0.12); color: #15803d; }
.cant { font-size: 0.7rem; font-weight: 800; margin-left: 3px; }
.comp-fila { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-bottom: 1px solid #e2e8f0; font-size: 0.88rem; flex-wrap: wrap; }
.comp-fila > i { font-size: 1.2rem; color: var(--color-accent); }
.comp-nombre { flex: 1; min-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.comp-tipo { font-size: 0.72rem; background: rgba(var(--accent-rgb),0.1); color: var(--color-accent); padding: 2px 8px; border-radius: 10px; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb),0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 600px; max-height: 80vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb),0.2); }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 18px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
</style>