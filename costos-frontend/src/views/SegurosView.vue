<template>
  <!-- Seguros: pagar y después repartir entre las obras (pedido de la
       contadora de Falube, 01/12/2026). El seguro del personal se le paga todo
       junto a la aseguradora; se registra el pago como salió del banco y
       después se dice cuánto es de cada obra. Ver routes/seguros.js. -->
  <div>
    <div class="seg-solapas">
      <button v-for="t in TIPOS" :key="t.id" :class="['seg-solapa', { activa: tipo === t.id }]" @click="cambiarTipo(t.id)">
        {{ t.titulo }}
        <span v-if="pendientesPorTipo[t.id]" class="seg-badge" title="Pagos que faltan repartir">{{ pendientesPorTipo[t.id] }}</span>
      </button>
    </div>
    <div class="card seg-cab">
      <div>
        <div class="card-title" style="margin:0;">{{ esCaucion ? '📜 Pólizas de caución' : '☂️ Seguros del personal' }}</div>
        <p v-if="esCaucion" class="ayuda">
          Las facturas de la aseguradora llegan en lote, una por póliza. Cargá el lote <strong>factura por factura</strong>:
          cada una con su póliza (mantenimiento de oferta, ejecución de contrato, anticipo financiero o sustitución de fondo
          de reparo), el endoso, la vigencia y la obra que garantiza. <strong>En un mismo lote puede haber facturas de varias
          obras y de distintos tipos.</strong> La caución es costo de su obra; la oferta de una licitación sin obra queda en la oficina.
        </p>
        <p v-else class="ayuda">
          El seguro del personal se paga todo junto a la aseguradora. Registrá el pago <strong>completo</strong>, tal
          como salió del banco, y después repartilo entre las obras: cada obra se lleva su parte y lo que no va a
          ninguna (oficina, galpón, supervisores) queda en la oficina. Mientras no se reparte, cuenta como gasto de oficina.
        </p>
      </div>
      <div v-if="authStore.canModify" class="seg-alta">
        <select v-if="rubros.length > 1" v-model="rubroAlta" title="Rubro del pago">
          <option v-for="r in rubros" :key="r.id" :value="r.id">{{ r.nombre }}</option>
        </select>
        <button v-if="esCaucion" class="btn-action" :disabled="!rubros.length" @click="cargarLote">
          <i class="fas fa-plus"></i> Cargar un lote de facturas
        </button>
        <button v-else class="btn-action" :disabled="!rubros.length" @click="registrar">
          <i class="fas fa-plus"></i> Registrar un pago de seguro
        </button>
      </div>
    </div>
    <p v-if="!cargando && !rubros.length" class="card seg-aviso">
      No hay ningún rubro de {{ esCaucion ? 'pólizas de caución' : 'seguros' }} en el catálogo. Creá uno en Gastos → Rubros y
      conceptos (por ejemplo "{{ esCaucion ? 'POLIZA DE CAUCION' : 'SEGURO OBREROS' }}").
    </p>

    <!-- Lo que falta repartir -->
    <div v-if="pendientes.length" class="card seg-pend">
      <div class="card-title" style="margin-top:0;">Para repartir entre las obras</div>
      <div v-for="p in pendientes" :key="p.id" class="seg-fila-pend">
        <div class="seg-quien">
          <span class="seg-fecha">{{ formatFecha(p.fecha) }}</span>
          <strong>{{ p.proveedor || 'Aseguradora' }}</strong>
          <small>{{ p.rubro || '' }}{{ p.periodo ? ' · ' + p.periodo : '' }}</small>
          <small class="seg-desc">{{ p.descripcion }}</small>
        </div>
        <b class="seg-num">${{ fmt(p.monto) }}</b>
        <template v-if="authStore.canModify">
          <!-- Caución: lo normal es cargarle las facturas, cada una a su obra. -->
          <button v-if="esCaucion" class="btn-action seg-btn" @click="cargarFacturasDe(p)">Cargar sus facturas</button>
          <button :class="['btn-action', 'seg-btn', { 'seg-btn-sec': esCaucion }]" @click="abrirReparto(p)">{{ esCaucion ? 'Repartir por importe' : 'Repartir' }}</button>
          <button v-if="esCaucion && authStore.isAdmin" class="btn-sm seg-borrar" title="Borrar el pago" :disabled="borrando === p.id" @click="borrarPago(p)">🗑 Borrar</button>
        </template>
      </div>
    </div>

    <!-- Las pólizas (03/12/2026): la última factura de cada una dice de qué
         obra es y hasta cuándo está cubierta. No vencen solas: se refacturan
         hasta que se devuelve el original. -->
    <div v-if="esCaucion && polizas.length" class="card">
      <div class="card-title" style="margin-top:0;">Pólizas <small class="seg-desc" style="display:inline;">({{ polizas.length }})</small></div>
      <p class="seg-nota" style="margin-top:0;">
        Cada póliza con su última factura. <b>Vencida</b> quiere decir que la cobertura facturada ya terminó: tiene que
        llegar (o cargarse) la factura siguiente, o la póliza se devolvió.
      </p>
      <div class="table-wrapper">
        <table>
          <thead>
            <tr><th>Póliza</th><th>Tipo</th><th>Obra</th><th>Último endoso</th><th>Cubierta hasta</th><th class="num">Suma asegurada</th><th class="num">Facturado</th></tr>
          </thead>
          <tbody>
            <tr v-for="p in polizas" :key="p.numero">
              <td><strong>{{ p.numero || 'Sin número' }}</strong><small class="seg-desc">{{ p.aseguradora || '' }}</small></td>
              <td>{{ p.tipo_nombre }}</td>
              <td>{{ p.obra || '🏢 Oficina' }}</td>
              <td>{{ p.ultimo_endoso || '—' }}<small class="seg-desc">{{ p.facturas }} factura{{ p.facturas === 1 ? '' : 's' }}</small></td>
              <td>
                <span :class="['chip', 'vig-' + p.estado]">{{ p.hasta ? formatFecha(p.hasta) : 'sin vigencia' }}</span>
                <small class="seg-desc">{{ TEXTO_ESTADO[p.estado] }}</small>
              </td>
              <td class="num">{{ p.suma_asegurada != null ? '$' + fmt(p.suma_asegurada) : '—' }}</td>
              <td class="num">${{ fmt(p.facturado) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Lo que lleva cada obra en el período -->
    <div class="card">
      <div class="seg-filtros">
        <div class="form-group"><label>Desde</label><input type="date" v-model="desde" @change="cargar" /></div>
        <div class="form-group"><label>Hasta</label><input type="date" v-model="hasta" @change="cargar" /></div>
        <template v-if="esCaucion">
          <div class="form-group">
            <label>Obra</label>
            <select v-model="filtroObra">
              <option value="">Todas</option>
              <option value="oficina">🏢 Oficina</option>
              <option v-for="o in obrasConFacturas" :key="o.id" :value="String(o.id)">{{ o.nombre }}</option>
            </select>
          </div>
          <div class="form-group">
            <label>Tipo de póliza</label>
            <select v-model="filtroTipo">
              <option value="">Todos</option>
              <option v-for="t in TIPOS_POLIZA" :key="t.valor" :value="t.valor">{{ t.texto }}</option>
            </select>
          </div>
        </template>
      </div>
      <div v-if="cargando" class="vacio">Cargando...</div>
      <template v-else>
        <div v-if="resumen.length" class="seg-resumen">
          <div v-for="x in resumen" :key="x.clave" :class="['seg-tarjeta', { ofi: x.clave === 'oficina' }]">
            <span class="n">${{ fmt(x.importe) }}</span>
            <span class="l">{{ x.nombre }}</span>
          </div>
        </div>

        <!-- Caución: las facturas del período, cada una con su póliza y su obra. -->
        <template v-if="esCaucion">
          <div class="card-title seg-sub">Facturas de pólizas <small class="seg-desc" style="display:inline;">({{ facturasFiltradas.length }})</small></div>
          <div v-if="!facturasFiltradas.length" class="vacio">
            No hay facturas de pólizas cargadas en estas fechas{{ filtroObra || filtroTipo ? ' con ese filtro' : '' }}.
          </div>
          <div v-else class="table-wrapper">
            <table>
              <thead>
                <tr><th>Fecha</th><th>Factura</th><th>Póliza / endoso</th><th>Tipo</th><th>Obra</th><th>Vigencia</th><th class="num">Suma asegurada</th><th class="num">Total</th><th></th></tr>
              </thead>
              <tbody>
                <tr v-for="f in facturasFiltradas" :key="f.id" :class="{ 'seg-nc': f.clase === 'nota_credito' }">
                  <td>{{ formatFecha(f.fecha) }}</td>
                  <td>{{ f.clase === 'nota_credito' ? 'NC ' : '' }}{{ f.nro_comprobante || '—' }}<small class="seg-desc">{{ f.proveedor || '' }}</small></td>
                  <td><strong>{{ f.numero || '—' }}</strong><small class="seg-desc">endoso {{ f.endoso || '—' }}</small></td>
                  <td>{{ f.tipo_nombre }}</td>
                  <td>
                    <template v-if="f.obras.length">{{ f.obras.map((o) => o.obra).join(', ') }}</template>
                    <template v-else>🏢 Oficina</template>
                  </td>
                  <td class="nowrap">{{ f.desde ? formatFecha(f.desde) : '—' }} al {{ f.hasta ? formatFecha(f.hasta) : '—' }}</td>
                  <td class="num">{{ f.suma_asegurada != null ? '$' + fmt(f.suma_asegurada) : '—' }}</td>
                  <td class="num">${{ fmt(f.monto_total) }}<small class="seg-desc">IVA ${{ fmt(f.iva) }}</small></td>
                  <td class="acc">
                    <router-link v-if="f.gasto_admin_id && authStore.canModify" :to="{ name: 'GastosAdmin', query: { editar: f.gasto_admin_id, volver: $route.fullPath } }" class="btn-sm" title="Ver o corregir el lote"><i class="fas fa-receipt"></i></router-link>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="card-title seg-sub">Pagos a la aseguradora</div>
          <p v-if="authStore.isAdmin && pagos.some((p) => !p.facturas_poliza)" class="seg-nota" style="margin-top:0;">
            Los que dicen <b>sin datos de póliza</b> se cargaron antes de los lotes. Para pasarlos: <b>🗑 Borrar</b> y cargar el lote de nuevo.
            El cheque no se pierde: queda sin gasto y en el lote nuevo se elige con "Usar un cheque ya emitido".
          </p>
        </template>

        <div v-if="!pagos.length" class="vacio">No hay pagos de {{ esCaucion ? 'pólizas' : 'seguros' }} en estas fechas.</div>
        <div v-else class="table-wrapper">
          <table>
            <thead>
              <tr><th>Fecha</th><th>Aseguradora</th><th>Rubro</th><th class="num">Pagado</th><th>Reparto</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="p in pagos" :key="p.id">
                <td>{{ formatFecha(p.fecha) }}</td>
                <td><strong>{{ p.proveedor || '—' }}</strong><small class="seg-desc">{{ p.descripcion }}</small></td>
                <td>{{ p.rubro || '—' }}<small v-if="p.periodo" class="seg-desc">{{ p.periodo }}</small></td>
                <td class="num">${{ fmt(p.monto) }}</td>
                <td>
                  <span v-if="p.reparto_pendiente" class="chip pend">Falta repartir</span>
                  <template v-else>
                    <template v-for="x in p.partes" :key="x.obra_id ? 'o' + x.obra_id : 'c' + x.cuenta_relacionada_id">
                      <span v-if="x.obra_id" class="chip">🏗 {{ x.obra }} <b>${{ fmt(x.importe) }}</b></span>
                      <span v-else class="chip emp" title="Pagado por cuenta de otra empresa: queda en Deudas y créditos">🤝 {{ x.empresa }} (nos debe) <b>${{ fmt(x.importe) }}</b></span>
                    </template>
                    <span v-if="p.en_oficina > 0.005" class="chip ofi">🏢 Oficina <b>${{ fmt(p.en_oficina) }}</b></span>
                  </template>
                  <small v-if="p.se_pasa" class="seg-alerta">El reparto suma más que el pago: corregilo.</small>
                  <small v-if="p.facturas_poliza" class="seg-desc">{{ p.facturas_poliza }} factura{{ p.facturas_poliza === 1 ? '' : 's' }} de pólizas: cada una va a su obra (se cambia desde el gasto).</small>
                  <small v-else-if="p.por_factura" class="seg-desc">Repartido por factura: se cambia desde el gasto.</small>
                  <small v-else-if="esCaucion" class="seg-desc">sin datos de póliza</small>
                  <small v-if="esCaucion && p.cheques?.length" class="seg-desc">Cheque N° {{ p.cheques.map((c) => c.numero).join(', ') }}</small>
                </td>
                <td class="acc">
                  <template v-if="authStore.canModify">
                    <button v-if="!p.por_factura" class="btn-sm" :title="p.reparto_pendiente ? 'Repartir' : 'Corregir el reparto'" @click="abrirReparto(p)">
                      {{ p.reparto_pendiente ? 'Repartir' : '✏️ Reparto' }}
                    </button>
                    <router-link :to="{ name: 'GastosAdmin', query: { editar: p.id, volver: $route.fullPath } }" class="btn-sm" title="Ver o corregir el pago"><i class="fas fa-receipt"></i></router-link>
                  </template>
                  <button v-if="esCaucion && authStore.isAdmin" class="btn-sm seg-borrar" title="Borrar el pago" :disabled="borrando === p.id" @click="borrarPago(p)">🗑 Borrar</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>

    <!-- Repartir -->
    <div v-if="repartiendo" class="modal-overlay" @click.self="repartiendo = null">
      <div class="modal-box seg-modal">
        <div class="modal-header">
          <h3>Repartir el pago del {{ formatFecha(repartiendo.fecha) }}</h3>
          <button class="modal-close" @click="repartiendo = null">✕</button>
        </div>
        <div class="modal-body">
          <p class="seg-nota" style="margin-top:0;">
            {{ repartiendo.proveedor || 'Aseguradora' }}: <b>${{ fmt(repartiendo.monto) }}</b>. Lo que no va a ninguna obra queda en la oficina.
            <template v-if="empresas.length"> Lo de un empleado de otra empresa va a esa empresa (🤝): no es costo nuestro, queda que nos lo debe.</template>
          </p>
          <!-- La caución es por póliza: va por importe. -->
          <div v-if="!esCaucion" class="seg-modo">
            <label><input type="radio" value="importe" v-model="modo" /> Por importe</label>
            <label><input type="radio" value="personas" v-model="modo" /> Por cantidad de personas</label>
          </div>
          <p v-else class="seg-nota">Poné lo que corresponde a la póliza de cada obra (está en el detalle de la factura de la aseguradora).</p>
          <p v-if="modo === 'personas'" class="seg-nota">
            Poné cuántas personas hay en cada obra y en la oficina: el pago se divide en partes iguales por persona
            <template v-if="porPersona"> (<b>${{ fmt(porPersona) }}</b> cada una)</template>.
          </p>

          <div class="seg-lista">
            <!-- Las obras y, al final, las otras empresas: en Falube el seguro de un
                 empleado de MDF va en el mismo pago (01/12/2026). Esa parte no es
                 costo: queda que esa empresa nos la debe (Deudas y créditos). -->
            <div v-for="d in destinosVisibles" :key="d.clave" :class="['seg-renglon', { emp: d.cuenta_relacionada_id }]">
              <span v-if="d.cuenta_relacionada_id">🤝 {{ d.nombre }} <small>(otra empresa: queda que nos lo debe)</small></span>
              <span v-else>🏗 {{ d.nombre }}<small v-if="!d.activa"> (terminada)</small></span>
              <input v-if="modo === 'personas'" type="number" min="0" step="1" v-model="personas[d.clave]" placeholder="0" class="seg-pers" />
              <input v-if="modo === 'importe'" type="number" min="0" step="0.01" v-model="importes[d.clave]" placeholder="0,00" />
              <b v-else class="seg-calc">${{ fmt(importeDe(d.clave)) }}</b>
            </div>
            <div class="seg-renglon ofi">
              <span>🏢 Oficina <small v-if="!esCaucion">(galpón, oficina, supervisores)</small></span>
              <input v-if="modo === 'personas'" type="number" min="0" step="1" v-model="personasOficina" placeholder="0" class="seg-pers" />
              <b :class="['seg-calc', { mal: oficina < -0.005 }]">${{ fmt(oficina) }}</b>
            </div>
          </div>
          <button v-if="hayOtrasObras" class="seg-ver-mas" @click="verTodas = !verTodas">
            {{ verTodas ? 'Ver solo las obras activas' : 'Ver también las obras terminadas' }}
          </button>

          <div :class="['seg-total', { mal: oficina < -0.005 }]">
            <span>A obras <b>${{ fmt(aObras) }}</b><template v-if="aEmpresas > 0"> · a otras empresas <b>${{ fmt(aEmpresas) }}</b></template> · en la oficina <b>${{ fmt(Math.max(0, oficina)) }}</b></span>
            <span v-if="oficina < -0.005">Se pasa por ${{ fmt(-oficina) }}: no puede ser más que el pago.</span>
          </div>
          <button class="btn-action" style="width:100%;" :disabled="guardando || oficina < -0.005" @click="guardarReparto">
            {{ guardando ? 'Guardando...' : 'Guardar el reparto' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import { formatFecha, hoyArgentina } from "../utils/fechas.js";
import { TIPOS_POLIZA } from "../utils/polizas.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
// Hasta cuándo está cubierta cada póliza (routes/seguros.js → polizasDe).
const TEXTO_ESTADO = {
  vencida: "Vencida: falta la factura siguiente (o se devolvió)",
  por_vencer: "Vence en menos de 30 días",
  al_dia: "Al día",
  sin_vigencia: "La factura no dice la vigencia",
};
// Las dos solapas: el seguro del personal y las pólizas de caución (las
// contadoras pidieron el mismo tratamiento para las dos, 01/12/2026).
const TIPOS = [{ id: "seguros", titulo: "☂️ Seguros del personal" }, { id: "caucion", titulo: "📜 Pólizas de caución" }];
const tipoValido = (t) => (TIPOS.some((x) => x.id === t) ? t : "seguros");
// Una parte va a una obra ("o12") o a otra empresa ("c3").
const claveDe = (x) => (x.cuenta_relacionada_id ? `c${x.cuenta_relacionada_id}` : `o${x.obra_id}`);

export default {
  name: "SegurosView",
  setup() { return { toast: useToast(), authStore: useAuthStore(), TIPOS, TIPOS_POLIZA, TEXTO_ESTADO }; },
  data() {
    const hoy = hoyArgentina();
    return {
      tipo: tipoValido(this.$route.query.tipo), pendientesPorTipo: {},
      rubros: [], pagos: [], obras: [], empresas: [], cargando: false, guardando: false,
      desde: `${hoy.slice(0, 4)}-01-01`, hasta: hoy, rubroAlta: "",
      repartiendo: null, modo: "importe", importes: {}, personas: {}, personasOficina: "", verTodas: false,
      // Caución (03/12/2026): las facturas del período y las pólizas.
      facturas: [], polizas: [], filtroObra: "", filtroTipo: "",
      borrando: null,
    };
  },
  computed: {
    esCaucion() { return this.tipo === "caucion"; },
    pendientes() { return this.pagos.filter((p) => p.reparto_pendiente); },
    facturasFiltradas() {
      return this.facturas.filter((f) => {
        if (this.filtroTipo && f.tipo !== this.filtroTipo) return false;
        if (this.filtroObra === "oficina") return !f.obras.length;
        if (this.filtroObra) return f.obras.some((o) => String(o.obra_id) === this.filtroObra);
        return true;
      });
    },
    obrasConFacturas() {
      const m = new Map();
      for (const f of this.facturas) for (const o of f.obras) m.set(o.obra_id, { id: o.obra_id, nombre: o.obra });
      return [...m.values()].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
    },
    // Lo que lleva cada obra (y la oficina) en el período.
    resumen() {
      const m = new Map();
      const sumar = (clave, nombre, importe) => {
        const x = m.get(clave) || { clave, nombre, importe: 0 };
        x.importe = r2(x.importe + importe);
        m.set(clave, x);
      };
      // Caución: lo dicen las facturas (con los filtros); los pagos sin
      // facturas de pólizas, por su reparto.
      if (this.esCaucion) {
        for (const f of this.facturasFiltradas) {
          for (const o of f.obras) sumar(`o${o.obra_id}`, o.obra, (f.clase === "nota_credito" ? -1 : 1) * o.importe);
          if (f.en_oficina > 0.005) sumar("oficina", "Oficina", (f.clase === "nota_credito" ? -1 : 1) * f.en_oficina);
        }
      }
      for (const p of this.pagos) {
        if (this.esCaucion && (p.facturas_poliza || this.filtroObra || this.filtroTipo)) continue;
        if (p.reparto_pendiente) { sumar("pendiente", "Falta repartir", p.monto); continue; }
        for (const x of p.partes) {
          if (x.obra_id) sumar(`o${x.obra_id}`, x.obra, x.importe);
          else sumar(`c${x.cuenta_relacionada_id}`, `${x.empresa} (nos debe)`, x.importe);
        }
        if (p.en_oficina > 0.005) sumar("oficina", "Oficina", p.en_oficina);
      }
      return [...m.values()].sort((a, b) => (a.clave === "pendiente") - (b.clave === "pendiente") || b.importe - a.importe);
    },
    // A dónde puede ir cada parte: las obras y las otras empresas.
    destinos() {
      return [
        ...this.obras.map((o) => ({ clave: `o${o.id}`, obra_id: o.id, nombre: o.nombre, activa: o.activa })),
        ...this.empresas.map((c) => ({ clave: `c${c.id}`, cuenta_relacionada_id: c.id, nombre: c.nombre, activa: true })),
      ];
    },
    // Las obras activas siempre; las terminadas si se piden o si ya tienen parte.
    destinosVisibles() {
      const conParte = new Set((this.repartiendo?.partes || []).map(claveDe));
      return this.destinos.filter((d) => d.activa || this.verTodas || conParte.has(d.clave));
    },
    hayOtrasObras() { return this.obras.some((o) => !o.activa); },
    totalPersonas() {
      return this.destinos.reduce((s, d) => s + (Number(this.personas[d.clave]) || 0), 0) + (Number(this.personasOficina) || 0);
    },
    porPersona() { return this.totalPersonas > 0 && this.repartiendo ? this.repartiendo.monto / this.totalPersonas : 0; },
    aObras() { return r2(this.destinos.filter((d) => d.obra_id).reduce((s, d) => s + this.importeDe(d.clave), 0)); },
    aEmpresas() { return r2(this.destinos.filter((d) => d.cuenta_relacionada_id).reduce((s, d) => s + this.importeDe(d.clave), 0)); },
    oficina() { return this.repartiendo ? r2(this.repartiendo.monto - this.aObras - this.aEmpresas) : 0; },
  },
  methods: {
    formatFecha,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    async cargar() {
      this.cargando = true;
      try {
        const { data } = await api.get("/seguros", { params: { tipo: this.tipo, desde: this.desde, hasta: this.hasta } });
        this.rubros = data.rubros || [];
        this.pagos = data.pagos || [];
        this.obras = data.obras || [];
        this.empresas = data.empresas || [];
        this.facturas = data.facturas || [];
        this.polizas = data.polizas || [];
        this.pendientesPorTipo = data.pendientes_por_tipo || {};
        // El rubro que más se usa, para el alta (el de esta solapa).
        if (!this.rubros.some((r) => r.id === this.rubroAlta)) {
          this.rubroAlta = this.rubros.length ? [...this.rubros].sort((a, b) => b.usos - a.usos)[0].id : "";
        }
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudieron traer los seguros");
      } finally { this.cargando = false; }
    },
    // El pago se carga con el formulario de la oficina (cheques, transferencia,
    // comprobantes) y vuelve acá, marcado para repartir.
    registrar() {
      // La aseguradora del último pago: casi siempre es la misma.
      const ultima = this.pagos.find((p) => p.proveedor)?.proveedor;
      this.$router.push({
        name: "GastosAdmin",
        query: {
          nuevo: 1, rubro_id: this.rubroAlta, forma_pago: "transferencia", reparto_pendiente: 1,
          descripcion: this.esCaucion ? "Pólizas de caución" : "Seguro del personal",
          ...(ultima ? { proveedor: ultima } : {}), volver: this.$route.fullPath,
        },
      });
    },
    // Un lote de facturas de caución (03/12/2026): se carga con el formulario de
    // la oficina, cada factura con su póliza y su obra, y vuelve acá.
    cargarLote() {
      const ultima = this.pagos.find((p) => p.proveedor)?.proveedor;
      this.$router.push({
        name: "GastosAdmin",
        query: {
          nuevo: 1, rubro_id: this.rubroAlta, forma_pago: "transferencia", caucion: 1,
          descripcion: "Pólizas de caución", ...(ultima ? { proveedor: ultima } : {}), volver: this.$route.fullPath,
        },
      });
    },
    // Borrar un pago para cargarlo de nuevo como lote (Falube, 04/12/2026). El
    // motivo lo pide el interceptor (utils/motivo.js). Un gasto de oficina no
    // vuelve de la papelera desde ninguna pantalla: se avisa antes.
    async borrarPago(p) {
      const sueltos = (p.cheques || []).filter((c) => c.queda_suelto);
      const n = sueltos.map((c) => c.numero).join(", ");
      const lineas = [
        `Vas a borrar el pago del ${formatFecha(p.fecha)} a ${p.proveedor || "la aseguradora"} por $${this.fmt(p.monto)}.`, "",
        ...(p.facturas_poliza ? [`• Se borran también sus ${p.facturas_poliza} factura(s) de pólizas.`] : []),
        sueltos.length
          ? `• ${sueltos.length === 1 ? `El cheque N° ${n} no se borra: queda` : `Los cheques N° ${n} no se borran: quedan`} sin gasto. En el lote nuevo elegí la forma de pago "Cheque" y "Usar un cheque ya emitido".`
          : "• El pago se borra con él: el mes baja ese importe hasta que cargues el lote nuevo con \"Ya está pagado\" y la fecha en que salió.",
        "• No se puede recuperar desde la pantalla.", "", "¿Seguir? Después te va a pedir el motivo.",
      ];
      if (!confirm(lineas.join("\n"))) return;
      this.borrando = p.id;
      try {
        const { data } = await api.delete(`/seguros/${p.id}`);
        this.toast.success(data.message || "Pago borrado", { timeout: 9000 });
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo borrar el pago");
      } finally { this.borrando = null; }
    },
    // Un pago que quedó para repartir: se le cargan las facturas, cada una a su obra.
    cargarFacturasDe(p) {
      this.$router.push({ name: "GastosAdmin", query: { editar: p.id, caucion: 1, volver: this.$route.fullPath } });
    },
    cambiarTipo(t) {
      if (t === this.tipo) return;
      this.$router.replace({ query: { ...this.$route.query, tipo: t } });
    },
    importeDe(clave) {
      if (this.modo === "personas") return r2((Number(this.personas[clave]) || 0) * this.porPersona);
      return r2(this.importes[clave]);
    },
    abrirReparto(p) {
      this.repartiendo = p;
      this.modo = "importe";
      this.importes = Object.fromEntries((p.partes || []).map((x) => [claveDe(x), x.importe]));
      this.personas = {};
      this.personasOficina = "";
      this.verTodas = false;
    },
    async guardarReparto() {
      const p = this.repartiendo;
      const partes = this.destinos
        .map((d) => ({ ...(d.obra_id ? { obra_id: d.obra_id } : { cuenta_relacionada_id: d.cuenta_relacionada_id }), importe: this.importeDe(d.clave) }))
        .filter((x) => x.importe > 0);
      if (!partes.length && !confirm("No va nada a ninguna obra: el pago queda entero en la oficina. ¿Seguro?")) return;
      this.guardando = true;
      try {
        if (p.reparto_pendiente) await api.post(`/seguros/${p.id}/repartir`, { partes });
        else await api.put(`/seguros/${p.id}/reparto`, { partes });
        this.toast.success("Reparto guardado: cada obra ya tiene su parte");
        this.repartiendo = null;
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo guardar el reparto");
      } finally { this.guardando = false; }
    },
  },
  watch: {
    // La solapa vive en la dirección: volver del formulario deja la misma.
    "$route.query.tipo"(t) {
      this.tipo = tipoValido(t);
      this.pagos = [];
      this.facturas = [];
      this.polizas = [];
      this.filtroObra = "";
      this.filtroTipo = "";
      this.repartiendo = null;
      this.cargar();
    },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.seg-solapas { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 0; }
.seg-solapa { padding: 9px 16px; border: none; border-radius: 10px 10px 0 0; background: #eef2f7; color: #334155; font-weight: 600; font-size: 0.9rem; cursor: pointer; display: inline-flex; gap: 6px; align-items: center; }
.seg-solapa.activa { background: var(--color-surface); color: var(--color-accent); box-shadow: 0 -2px 6px rgba(0,0,0,.06); }
.seg-badge { background: #f59e0b; color: #fff; border-radius: 10px; padding: 0 7px; font-size: 0.75rem; }
.seg-cab { border-top-left-radius: 0; }
.seg-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.ayuda { color: var(--color-text-muted); font-size: 0.9rem; margin: 6px 0 0; max-width: 760px; line-height: 1.5; }
.seg-alta { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.seg-alta select { padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; max-width: 260px; }
.seg-aviso { color: #92400e; background: rgba(180, 83, 9, 0.08); margin-bottom: 14px; }
.seg-pend { margin-bottom: 14px; border-left: 4px solid #f59e0b; }
.seg-fila-pend { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; padding: 10px 0; border-top: 1px solid var(--color-surface-2); }
.seg-quien { flex: 1 1 260px; min-width: 0; display: flex; flex-wrap: wrap; gap: 2px 10px; align-items: baseline; }
.seg-fecha { color: var(--color-text-muted); font-size: 0.85rem; font-variant-numeric: tabular-nums; }
.seg-quien small { color: var(--color-text-muted); font-size: 0.8rem; }
.seg-desc { display: block; color: var(--color-text-muted); font-size: 0.78rem; font-weight: 400; }
.seg-num { font-variant-numeric: tabular-nums; min-width: 120px; text-align: right; }
.seg-btn { padding: 6px 14px; font-size: 0.85rem; }
.seg-filtros { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; margin-bottom: 12px; }
.seg-filtros .form-group { margin: 0; min-width: 150px; }
.seg-resumen { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-bottom: 14px; }
.seg-tarjeta { background: var(--color-accent-dim); border-radius: 10px; padding: 10px 12px; }
.seg-tarjeta.ofi { background: rgba(107, 114, 128, 0.1); }
.seg-tarjeta .n { display: block; font-size: 1.1rem; font-weight: 800; color: var(--color-accent); font-variant-numeric: tabular-nums; }
.seg-tarjeta .l { font-size: 0.78rem; color: var(--color-text-muted); }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; padding: 10px 0; }
.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.chip { display: inline-flex; gap: 4px; align-items: center; padding: 2px 8px; margin: 2px 4px 2px 0; border-radius: 12px; background: rgba(21, 128, 61, 0.1); color: #166534; font-size: 0.78rem; }
.chip b { font-variant-numeric: tabular-nums; }
.chip.ofi { background: rgba(107, 114, 128, 0.12); color: #374151; }
.chip.emp { background: rgba(37, 99, 235, 0.1); color: #1d4ed8; }
.seg-renglon.emp { background: rgba(37, 99, 235, 0.05); }
.chip.pend { background: rgba(180, 83, 9, 0.12); color: #92400e; font-weight: 700; }
/* Hasta cuándo está cubierta cada póliza (03/12/2026). */
.chip.vig-vencida { background: rgba(220, 38, 38, 0.12); color: #b91c1c; font-weight: 700; }
.chip.vig-por_vencer { background: rgba(180, 83, 9, 0.14); color: #92400e; font-weight: 700; }
.chip.vig-al_dia { background: rgba(21, 128, 61, 0.1); color: #166534; }
.chip.vig-sin_vigencia { background: rgba(107, 114, 128, 0.12); color: #374151; }
.seg-sub { margin: 18px 0 8px; font-size: 0.95rem; }
.seg-btn-sec { background: #64748b; }
.seg-borrar { border: none; border-radius: 6px; padding: 4px 9px; cursor: pointer; font-size: 0.8rem; background: rgba(220, 38, 38, 0.1) !important; color: #b91c1c !important; }
.seg-borrar:disabled { opacity: 0.5; cursor: default; }
.seg-nc td { color: #b91c1c; }
.nowrap { white-space: nowrap; }
.seg-alerta { display: block; color: #b91c1c; font-size: 0.78rem; font-weight: 600; }
.acc { white-space: nowrap; }
.acc .btn-sm { border: none; background: #eef2f7; border-radius: 6px; padding: 4px 9px; cursor: pointer; margin-right: 4px; text-decoration: none; font-size: 0.8rem; color: #334155; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb), 0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-height: 88vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb), 0.2); }
.seg-modal { max-width: 560px; }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
.modal-body { padding: 18px 20px; }
.seg-nota { color: var(--color-text-muted); font-size: 0.84rem; margin: 6px 0 10px; }
.seg-modo { display: flex; gap: 16px; flex-wrap: wrap; font-size: 0.88rem; }
.seg-modo label { display: inline-flex; gap: 6px; align-items: center; cursor: pointer; }
.seg-modo input { width: auto; }
.seg-lista { margin-top: 10px; border: 1.5px solid var(--color-surface-2); border-radius: 10px; }
.seg-renglon { display: flex; gap: 10px; align-items: center; padding: 7px 12px; border-top: 1px solid var(--color-surface-2); }
.seg-renglon:first-child { border-top: none; }
.seg-renglon span { flex: 1; min-width: 0; font-size: 0.88rem; }
.seg-renglon small { color: var(--color-text-muted); font-size: 0.76rem; }
.seg-renglon input { width: 140px; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; text-align: right; }
.seg-renglon .seg-pers { width: 70px; }
.seg-renglon.ofi { background: rgba(107, 114, 128, 0.06); }
.seg-calc { min-width: 120px; text-align: right; font-variant-numeric: tabular-nums; }
.seg-calc.mal { color: #b91c1c; }
.seg-ver-mas { background: none; border: none; color: var(--color-accent); cursor: pointer; font-size: 0.82rem; padding: 6px 0; }
.seg-total { display: flex; flex-direction: column; gap: 2px; margin: 12px 0; padding: 8px 12px; border-radius: 8px; background: var(--color-accent-dim); font-size: 0.88rem; }
.seg-total.mal { background: rgba(220, 38, 38, 0.1); color: #b91c1c; }
@media (max-width: 560px) {
  .seg-renglon { flex-wrap: wrap; }
  .seg-renglon span { flex-basis: 100%; }
}
</style>
