<template>
  <div v-if="cat">
    <div class="card" style="margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div>
          <div class="card-title" style="margin:0;"><i :class="['fas', cat.icono]"></i> {{ cat.texto }}</div>
          <p class="ayuda">{{ cat.ayuda }}</p>
        </div>
        <button v-if="authStore.canModify && !cat.todos" class="btn-action" @click="registrar">
          <i class="fas fa-plus"></i> Registrar gasto de {{ cat.corto }}
        </button>
      </div>
      <p v-if="cat.nota" class="nota-cat">ℹ️ {{ cat.nota }}</p>
    </div>

    <!-- Filtros -->
    <div class="card" style="margin-bottom:14px;">
      <div class="filtros">
        <div class="form-group">
          <label>N° de gasto</label>
          <input type="text" v-model="filtros.numero" placeholder="513" title="Busca ese gasto sin mirar los demás filtros" @keyup.enter="cargar" />
        </div>
        <div class="form-group">
          <label>Destino</label>
          <select v-model="filtros.destino">
            <option value="">Todos</option>
            <option value="admin">{{ DESTINO_CENTRAL }} (se prorratea)</option>
            <option v-for="o in obrasOrdenadas" :key="o.id" :value="String(o.id)">{{ o.nombre }}{{ o.estado === 'cerrada' ? ' (cerrada)' : '' }}</option>
          </select>
        </div>
        <!-- Rubros y conceptos: se pueden tildar varios (por ejemplo Jornales,
             Jornales herrería y Pañolero) y el pie muestra cuánto suma cada uno.
             Filtran al instante, sin volver a buscar. -->
        <div class="form-group">
          <label>Rubros</label>
          <details class="multi">
            <summary>{{ textoRubros }}</summary>
            <div class="multi-panel">
              <template v-for="g in rubrosAgrupados" :key="g.nombre">
                <div v-if="rubrosAgrupados.length > 1" class="multi-grupo">{{ g.nombre }}</div>
                <label v-for="r in g.rubros" :key="r.id" class="multi-op">
                  <input type="checkbox" :value="String(r.id)" v-model="filtros.rubros" /> {{ r.nombre }}
                </label>
              </template>
              <button v-if="filtros.rubros.length" type="button" class="link-limpiar" @click="filtros.rubros = []; filtros.conceptos = []">Todos los rubros</button>
            </div>
          </details>
        </div>
        <div class="form-group" v-if="conceptosDeLosRubros.length">
          <label>Conceptos</label>
          <details class="multi">
            <summary>{{ textoConceptos }}</summary>
            <div class="multi-panel">
              <template v-for="g in conceptosDeLosRubros" :key="g.rubro.id">
                <div class="multi-grupo">{{ g.rubro.nombre }}</div>
                <label v-for="c in g.conceptos" :key="c.id" class="multi-op">
                  <input type="checkbox" :value="String(c.id)" v-model="filtros.conceptos" /> {{ c.nombre }}
                </label>
              </template>
              <button v-if="filtros.conceptos.length" type="button" class="link-limpiar" @click="filtros.conceptos = []">Todos los conceptos</button>
            </div>
          </details>
        </div>
        <div class="form-group"><label>Desde</label><input type="date" v-model="filtros.desde" /></div>
        <div class="form-group"><label>Hasta</label><input type="date" v-model="filtros.hasta" /></div>
        <div class="form-group">
          <label>Proveedor</label>
          <input type="text" v-model="filtros.proveedor" placeholder="Nombre del proveedor" @keyup.enter="cargar" />
        </div>
        <div class="form-group">
          <label>N° de factura</label>
          <input type="text" v-model="filtros.comprobante" placeholder="0001-00001234" @keyup.enter="cargar" />
        </div>
        <div class="form-group">
          <label>Forma de pago</label>
          <select v-model="filtros.formaPago">
            <option value="">Todas</option>
            <option v-for="f in FORMAS_PAGO" :key="f.valor" :value="f.valor">{{ f.texto }}</option>
          </select>
        </div>
        <div class="botones">
          <button class="btn-action btn-info" @click="cargar"><i class="fas fa-search"></i> Filtrar</button>
          <button class="btn-action btn-plano" @click="limpiar">Limpiar</button>
        </div>
      </div>
    </div>

    <!-- Listado -->
    <div class="card">
      <div v-if="cargando" class="vacio">Cargando...</div>
      <div v-else-if="!filas.length" class="vacio">{{ buscado ? "No hay un gasto con ese número." : "No hay gastos con esos filtros." }}</div>
      <template v-else>
        <p v-if="segunCaja" class="nota-caja">
          Con fechas, cada gasto aparece en la fecha en que salió la plata, como en el flujo de caja:
          lo pagado por transferencia o en efectivo en su día y cada cheque cuando se debitó.
          Los de una rendición de caja, cuando la empresa le pagó la rendición al socio.
          Un gasto que todavía no se pagó no aparece.
        </p>
        <div class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>N° gasto</th><th>Fecha</th><th>Destino</th><th>Rubro / concepto</th><th>Descripción</th><th>{{ columnaProveedor }}</th>
                <th>N° factura</th><th>Forma de pago</th><th class="num">Monto</th><th>Pago</th><th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="f in filas" :key="f.clave">
                <td class="num-gasto">{{ f.id }}</td>
                <td>{{ formatFecha(f.fecha) }}</td>
                <td><span :class="['destino', f.origen === 'admin' ? 'd-admin' : 'd-obra']">{{ f.destino }}</span></td>
                <td>{{ f.detalle || '—' }}<span v-if="buscado && !cat.todos && categoriaDeFila(f) !== cat.texto" class="sub bloque">Está en {{ categoriaDeFila(f) }}</span></td>
                <td>{{ f.descripcion }}</td>
                <td>{{ f.proveedor || '—' }}<span v-if="f.raw.cuit" class="sub bloque">CUIT {{ f.raw.cuit }}</span></td>
                <td>{{ f.nro_comprobante || '—' }}</td>
                <td>{{ labelPago(f.forma_pago) }}<span v-if="f.pagoEnRango" class="sub bloque"><template v-if="f.pagoEnRango.rendicion">Rendición de caja N° {{ f.pagoEnRango.rendicion }} · </template>{{ f.pagoEnRango.pagado_por ? `Lo pagó ${f.pagoEnRango.pagado_por} (le debemos)` : f.pagoEnRango.cheque_numero ? `Cheque N° ${f.pagoEnRango.cheque_numero}, debitado` : `Pagado por ${labelPago(f.pagoEnRango.medio).toLowerCase()}` }}</span></td>
                <td class="num"><strong>$ {{ fmt(f.monto) }}</strong><span v-if="(f.pagoEnRango || f.parte) && Math.abs(Number(f.monto) - Number(f.origen === 'obra' ? f.raw.monto_total : f.raw.monto)) > 0.01" class="sub bloque">de un gasto de $ {{ fmt(f.origen === 'obra' ? f.raw.monto_total : f.raw.monto) }} del {{ formatFecha(f.raw.fecha) }}</span><span v-if="Number(f.raw.saldo_a_favor) > 0" class="a-favor">Queda ${{ fmt(f.raw.saldo_a_favor) }} a favor con el proveedor</span><span v-if="composicionDe(f.raw.facturas).hayNotas" class="composicion">Factura ${{ fmt(composicionDe(f.raw.facturas).facturas) }}<template v-if="composicionDe(f.raw.facturas).notas_debito"> + ND ${{ fmt(composicionDe(f.raw.facturas).notas_debito) }}</template><template v-if="composicionDe(f.raw.facturas).notas_credito"> − NC ${{ fmt(composicionDe(f.raw.facturas).notas_credito) }}</template></span></td>
                <td>
                  <span v-if="!f.pago" class="sub">—</span>
                  <span v-else-if="f.pago.esta_pagado" class="badge b-pagado"><i class="fas fa-check"></i> Pagado</span>
                  <span v-else-if="chequesAPagar(f) > 0" class="badge b-parcial">Cheques a pagar $ {{ fmt(chequesAPagar(f)) }}</span>
                  <span v-else-if="f.pago.salido > 0" class="badge b-parcial">Debe $ {{ fmt(f.pago.saldo) }}</span>
                  <span v-else class="badge b-impago">Impago</span>
                </td>
                <td class="acciones">
                  <a v-for="c in f.comprobantes" :key="c.id" :href="comprobanteHref(c.url)" target="_blank" rel="noopener"
                     class="btn-sm b-comp" :title="`${labelTipoComprobante(c.tipo)}: ${c.nombre}`">
                    <i :class="iconoComprobante(c.nombre)"></i>
                  </a>
                  <button v-if="f.cheques?.length" class="btn-sm b-cheques" title="Ver cheques" @click="verCheques(f)">
                    <i class="fas fa-file-invoice-dollar"></i>
                  </button>
                  <!-- También con el gasto pagado: es donde se ven y se borran los
                       pagos. Un pago de más dejaba el gasto "pagado" y sin forma
                       de corregirlo desde la pantalla (MDF, 09/12/2026). -->
                  <button v-if="authStore.canModify && f.pago"
                          class="btn-sm b-pagar" :class="{ 'b-pagado-ver': f.pago.esta_pagado }"
                          :title="f.pago.esta_pagado ? 'Ver o corregir los pagos' : 'Registrar un pago'" @click="pagar(f)">
                    <i class="fas fa-hand-holding-dollar"></i>
                  </button>
                  <button v-if="authStore.canModify" class="btn-sm b-edit" title="Editar" @click="editar(f)">
                    <i class="fas fa-edit"></i>
                  </button>
                  <button v-if="authStore.isAdmin" class="btn-sm b-delete" title="Eliminar" @click="eliminar(f)">
                    <i class="fas fa-trash"></i>
                  </button>
                  <a :href="historialHref(f.origen === 'admin' ? 'gastos_administrativos' : 'gastos', f.id)" target="_blank" rel="noopener" class="btn-sm b-hist" title="Historial: quién lo cargó, lo corrigió o lo borró"><i class="fas fa-clock-rotate-left"></i></a>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="total">
          <template v-if="segunCaja">{{ filas.length }} pago(s) · Lo que salió en esas fechas: $ {{ fmt(total) }}</template>
          <template v-else>{{ filas.length }} gasto(s) · Total: $ {{ fmt(total) }}</template>
          <span v-if="cat.id === 'inversiones'" class="sub"> (no suma al costo del mes)</span>
        </div>
        <!-- Con más de un rubro elegido: cuánto es cada uno (y, mirando todas
             las categorías, cuánto es cada categoría). -->
        <div v-if="subtotalesCategoria.length > 1" class="subtotales">
          <span v-for="s in subtotalesCategoria" :key="s.nombre">{{ s.nombre }}: <strong>$ {{ fmt(s.total) }}</strong> <small>({{ s.cantidad }})</small></span>
        </div>
        <div v-if="subtotales.length > 1" class="subtotales">
          <span v-for="s in subtotales" :key="s.nombre">{{ s.nombre }}: <strong>$ {{ fmt(s.total) }}</strong> <small>({{ s.cantidad }})</small></span>
        </div>
        <p v-if="cat.todos && filas.some((f) => esInversion(f))" class="sub" style="text-align:right; margin:4px 0 0;">
          Las inversiones (bienes de uso) entran en el total, pero no son costo del mes: lo que suma es su depreciación.
        </p>
      </template>
    </div>

    <!-- ¿A dónde va el gasto? -->
    <div v-if="modalDestino" class="modal-overlay" @click.self="modalDestino = false">
      <div class="modal-box">
        <div class="modal-header">
          <h3>¿A dónde va este gasto de {{ cat.corto }}?</h3>
          <button class="modal-close" @click="modalDestino = false">✕</button>
        </div>
        <div class="modal-body">
          <label :class="['destino-op', { activa: destino === 'admin' }]">
            <input type="radio" value="admin" v-model="destino" />
            <span><strong>🏢 {{ DESTINO_CENTRAL }}</strong>
              <small>{{ cat.id === 'inversiones' ? 'Bien de uso de la oficina: suma su depreciación, repartida entre obras.' : 'Gasto administrativo de la oficina: se reparte entre las obras en el prorrateo.' }}</small>
              <small v-if="cat.id !== 'inversiones'">También para una compra con facturas de varias obras y de la oficina: cada factura elige su obra, y lo de la oficina su rubro.</small>
            </span>
          </label>
          <p class="sub" style="margin:10px 0 4px;">O entero a una obra</p>
          <label v-for="o in obrasOrdenadas" :key="o.id" :class="['destino-op', { activa: destino === String(o.id), cerrada: o.estado === 'cerrada' }]">
            <input type="radio" :value="String(o.id)" v-model="destino" />
            <span><strong>🏗 {{ o.nombre }}</strong>
              <small v-if="o.estado === 'en_gestion'">En gestión (todavía sin fecha de activación)</small>
              <small v-else-if="o.estado === 'cerrada'">Cerrada</small>
            </span>
          </label>
          <p v-if="!obrasOrdenadas.length" class="vacio">No hay obras cargadas.</p>
          <button class="btn-action" style="width:100%; margin-top:12px;" :disabled="!destino" @click="continuar">
            Continuar
          </button>
        </div>
      </div>
    </div>

    <!-- Cheques del gasto -->
    <div v-if="modalCheques" class="modal-overlay" @click.self="modalCheques = false">
      <div class="modal-box ancho">
        <div class="modal-header">
          <h3>Cheques — {{ seleccionado?.descripcion }}</h3>
          <button class="modal-close" @click="modalCheques = false">✕</button>
        </div>
        <div class="modal-body table-wrapper">
          <table>
            <thead><tr><th>N°</th><th>Banco</th><th>Emisión</th><th>Vencimiento</th><th>Pago</th><th class="num">Importe</th><th>Estado</th></tr></thead>
            <tbody>
              <tr v-for="ch in seleccionado?.cheques || []" :key="ch.id">
                <td>
                  {{ ch.numero }}
                  <span v-if="ch.grupo_id && compartidos[ch.grupo_id]" class="sub bloque">🔗 {{ textoCompartido(compartidos[ch.grupo_id]) }}</span>
                </td>
                <td>{{ ch.banco || '—' }}</td>
                <td>{{ formatFecha(ch.fecha_emision) }}</td>
                <td>{{ formatFecha(ch.fecha_vencimiento) }}</td>
                <td>{{ formatFecha(ch.fecha_pago) }}</td>
                <td class="num">$ {{ fmt(ch.importe) }}</td>
                <td>{{ ch.estado }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <RegistrarPago v-if="pagando" :gasto="pagando" :tipo="pagandoTipo" @cerrar="pagando = null" @guardado="pagoGuardado" />
  </div>
  <div v-else class="card">Categoría desconocida.</div>
</template>

<script>
import { composicionFacturas, valorEnListado } from "../utils/iva.js";
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { hoyArgentina, formatFecha } from "../utils/fechas.js";
import { comprobanteHref, iconoComprobante, labelTipo as labelTipoComprobante } from "../utils/comprobantes.js";
import { leerNumeroGasto } from "../utils/numeroGasto.js";
import { FORMAS_PAGO, labelPago } from "../utils/formasPago.js";
import { textoCompartido } from "../utils/chequeCompartido.js";
import { categoriaPorId, CATEGORIAS_GASTO, LABEL_CATEGORIA_ADMIN, LABEL_SUBTIPO, estadoObra, gastoCentralEsDe, DESTINO_CENTRAL } from "../utils/categoriasGasto.js";

// Todas las categorías juntas: para ver y sumar un conjunto de gastos que
// está repartido entre administrativos, mano de obra, materiales... (pedido
// de las contadoras). Solo consulta: para cargar, cada categoría tiene la suya.
const CATEGORIA_TODOS = {
  id: "todos", todos: true, texto: "Buscar y sumar gastos", corto: "gasto", icono: "fa-layer-group",
  ayuda: "Todas las categorías juntas: tildá los rubros (de cualquier categoría) y ves el total, lo que suma cada rubro y cada categoría.",
  tipoObra: null, catalogo: null, admin: [],
};
import RegistrarPago from "../components/RegistrarPago.vue";
import { cargarCatalogo } from "../utils/catalogoGastos.js";
import { textoPeriodoSueldo } from "../components/PeriodoSueldo.vue";

const redondear = (n) => Math.round((Number(n) || 0) * 100) / 100;
const filtrosVacios = () => ({ numero: "", destino: "", desde: "", hasta: "", proveedor: "", comprobante: "", formaPago: "", rubros: [], conceptos: [] });

export default {
  name: "GastosCategoriaView",
  components: { RegistrarPago },
  props: ["categoria"],
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      FORMAS_PAGO,
      DESTINO_CENTRAL,
      catalogo: [],
      obras: [],
      gastosObra: [],
      gastosAdmin: [],
      filtros: filtrosVacios(),
      cargando: false,
      modalDestino: false,
      destino: "",
      modalCheques: false,
      seleccionado: null,
      compartidos: {},
      pagando: null,
      pagandoTipo: "gasto",
      // Con fechas, la lista sigue al flujo de caja: una fila por pago.
      segunCaja: false,
      // Se buscó por número: los demás filtros no cuentan.
      buscado: false,
    };
  },
  computed: {
    cat() { return this.categoria === "todos" ? CATEGORIA_TODOS : categoriaPorId(this.categoria); },
    rubrosDeLaCategoria() {
      return this.catalogo.filter((r) => (this.cat?.todos || r.categoria === this.cat?.catalogo) && r.destino === "gasto");
    },
    // En "todos los gastos", los rubros van agrupados por categoría.
    rubrosAgrupados() {
      if (!this.cat?.todos) return [{ nombre: this.cat?.texto || "", rubros: this.rubrosDeLaCategoria }];
      return CATEGORIAS_GASTO
        .map((c) => ({ nombre: c.texto, rubros: this.rubrosDeLaCategoria.filter((r) => r.categoria === c.catalogo) }))
        .filter((g) => g.rubros.length);
    },
    // Cuánto es cada categoría, mirando todas juntas.
    subtotalesCategoria() {
      if (!this.cat?.todos) return [];
      const m = new Map();
      for (const f of this.filas) {
        const nombre = this.categoriaDeFila(f);
        const x = m.get(nombre) || { nombre, total: 0, cantidad: 0 };
        x.total += Number(f.monto) || 0;
        x.cantidad++;
        m.set(nombre, x);
      }
      return [...m.values()].sort((a, b) => b.total - a.total);
    },
    // Los conceptos de los rubros tildados, agrupados por rubro.
    conceptosDeLosRubros() {
      return this.filtros.rubros
        .map((id) => this.catalogo.find((r) => String(r.id) === id))
        .filter((r) => r?.conceptos?.length)
        .map((r) => ({ rubro: r, conceptos: r.conceptos }));
    },
    textoRubros() {
      const n = this.filtros.rubros.length;
      if (!n) return "Todos";
      if (n === 1) return this.catalogo.find((r) => String(r.id) === this.filtros.rubros[0])?.nombre || "1 rubro";
      return `${n} rubros`;
    },
    textoConceptos() {
      const n = this.filtros.conceptos.length;
      return n ? `${n} concepto${n > 1 ? "s" : ""}` : "Todos";
    },
    hoy() { return hoyArgentina(); },
    // Activas y en gestión primero; las cerradas al final.
    obrasOrdenadas() {
      const orden = { activa: 0, en_gestion: 1, cerrada: 2 };
      return this.obras
        .map((o) => ({ ...o, estado: estadoObra(o, this.hoy) }))
        .sort((a, b) => orden[a.estado] - orden[b.estado] || a.nombre.localeCompare(b.nombre));
    },
    nombreObra() {
      const m = new Map(this.obras.map((o) => [o.id, o.nombre]));
      return (id) => m.get(Number(id)) || `Obra ${id}`;
    },
    // Los gastos de obra y los de la oficina de esta categoría, en una sola lista.
    filas() {
      const deObra = this.gastosObra.map((g) => ({
        origen: "obra", id: g.id, fecha: g.fecha, destino: this.nombreObra(g.obra_id),
        detalle: g.rubroFlujo
          ? `${g.rubroFlujo.nombre}${g.concepto ? ` · ${g.concepto.nombre}` : ""}${g.periodo ? ` (${textoPeriodoSueldo(g)})` : ""}${g.bienUso ? ` · ${g.bienUso.identificacion || g.bienUso.descripcion}` : ""}`
          : (g.subtipo ? (LABEL_SUBTIPO[g.subtipo] || g.subtipo) : null),
        descripcion: g.descripcion, proveedor: g.proveedor, nro_comprobante: g.nro_comprobante,
        forma_pago: g.forma_pago, monto: valorEnListado(g, g.monto_total), pago: g.pago || null,
        cheques: g.cheques || [], comprobantes: g.comprobantes || [], raw: g,
      }));
      const deOficina = this.gastosAdmin.map((g) => ({
        origen: "admin", id: g.id, fecha: g.fecha, destino: DESTINO_CENTRAL,
        detalle: g.rubroFlujo
          ? `${g.rubroFlujo.nombre}${g.concepto ? ` · ${g.concepto.nombre}` : ""}${g.periodo ? ` (${textoPeriodoSueldo(g)})` : ""}`
          : (LABEL_CATEGORIA_ADMIN[g.categoria] || g.categoria),
        descripcion: g.descripcion, proveedor: g.proveedor, nro_comprobante: g.nro_comprobante,
        forma_pago: g.forma_pago, monto: valorEnListado(g, g.monto), pago: g.pago || null,
        cheques: g.cheques || [], comprobantes: g.comprobantes || [], raw: g,
      }));
      // Con fechas, cada gasto va en la fecha en que salió la plata, como en el
      // flujo de caja: una fila por pago del rango (el cheque, cuando se debitó).
      // Antes un gasto de julio con un cheque que vencía en septiembre salía en
      // septiembre con su fecha de julio y el monto entero.
      const abrir = (f) => Array.isArray(f.raw.pagos_en_rango)
        ? f.raw.pagos_en_rango.map((p) => ({ ...f, fecha: p.fecha, monto: f.parte ? redondear(p.importe * f.parte.porcion) : p.importe, pagoEnRango: p, clave: `${f.origen}-${f.id}-${p.pago_id}${f.claveParte || ""}` }))
        : [{ ...f, clave: `${f.origen}-${f.id}${f.claveParte || ""}` }];
      return [...deObra, ...deOficina]
        .flatMap(this.partesElegidas)
        .flatMap(abrir)
        .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || b.id - a.id);
    },
    // Lo que suma cada rubro de los elegidos (o de los que aparecen).
    subtotales() {
      if (this.filtros.rubros.length < 2) return [];
      const m = new Map();
      for (const f of this.filas) {
        const nombre = (f.parte ? this.rubroPorId(f.parte.rubro_flujo_id)?.nombre : null) || f.raw.rubroFlujo?.nombre || "Sin rubro";
        const x = m.get(nombre) || { nombre, total: 0, cantidad: 0 };
        x.total += Number(f.monto) || 0;
        x.cantidad++;
        m.set(nombre, x);
      }
      return [...m.values()].sort((a, b) => b.total - a.total);
    },
    total() { return this.filas.reduce((s, f) => s + (Number(f.monto) || 0), 0); },
    // Mano de obra siempre es personal (empleado o contratista). "Administrativos"
    // mezcla sueldos con otros gastos de oficina: si hay alguno cargado como
    // sueldo, el encabezado lo avisa.
    columnaProveedor() {
      if (this.cat?.id === "mano_obra") return "Empleado";
      if (this.cat?.todos) return "Proveedor / Empleado";
      if (this.filas.some((f) => this.esPersonalFila(f))) return "Proveedor / Empleado";
      return "Proveedor";
    },
  },
  methods: {
    // El historial del registro (Control y cierre → Registro de cambios), en otra pestaña.
    historialHref(tabla, id) {
      return this.$router.resolve({ name: "RegistroCambios", query: { tabla, registro_id: String(id) } }).href;
    },
    // Facturas, notas de crédito y de débito del gasto (utils/iva.js).
    composicionDe(facturas) { return composicionFacturas(facturas); },
    formatFecha, comprobanteHref, iconoComprobante, labelTipoComprobante, labelPago, textoCompartido,
    // Un gasto pasa si su rubro está entre los tildados (o no se tildó
    // ninguno) y, si de ESE rubro se tildaron conceptos, su concepto es uno de
    // ellos: así se puede pedir "Jornales entero + Pañolero solo horas extra".
    pasaRubroYConcepto(g) {
      const rubros = this.filtros.rubros;
      if (!rubros.length) return true;
      const rubro = String(g.rubro_flujo_id || "");
      if (!rubros.includes(rubro)) return false;
      const deEseRubro = (this.catalogo.find((r) => String(r.id) === rubro)?.conceptos || []).map((c) => String(c.id));
      const elegidos = this.filtros.conceptos.filter((c) => deEseRubro.includes(c));
      return !elegidos.length || elegidos.includes(String(g.concepto_id || ""));
    },
    rubroPorId(id) { return this.catalogo.find((r) => Number(r.id) === Number(id)) || null; },
    // Con rubros tildados, un gasto con facturas de rubro propio aporta solo la
    // parte de esos rubros, por el mismo importe que el flujo de caja. Antes se
    // miraba solo el rubro del gasto: las "Pólizas de obras terminadas" que
    // están dentro de un lote de Alba salían en el flujo y acá no (28/12/2026).
    partesElegidas(f) {
      if (this.buscado) return [f];
      const deLaCategoria = f.origen === "obra" || this.cat.todos || gastoCentralEsDe(this.cat, f.raw);
      const partes = f.raw.partes_rubro;
      if (!partes?.length || !this.filtros.rubros.length) return deLaCategoria && this.pasaRubroYConcepto(f.raw) ? [f] : [];
      return partes.filter((p) => this.pasaRubroYConcepto(p)).map((p) => {
        const rubro = this.rubroPorId(p.rubro_flujo_id);
        const concepto = rubro?.conceptos?.find((c) => Number(c.id) === Number(p.concepto_id));
        return {
          ...f, parte: p, claveParte: `-r${p.rubro_flujo_id}-${p.concepto_id || 0}`,
          detalle: rubro ? `${rubro.nombre}${concepto ? ` · ${concepto.nombre}` : ""}` : f.detalle,
          nro_comprobante: p.facturas.length ? p.facturas.join(", ") : f.nro_comprobante,
          monto: redondear(f.monto * p.porcion),
        };
      });
    },
    // La categoría de un gasto, para los subtotales de "todos los gastos".
    categoriaDeFila(f) {
      const g = f.raw;
      const clave = (f.parte && this.rubroPorId(f.parte.rubro_flujo_id)?.categoria) || g.rubroFlujo?.categoria
        || (f.origen === "obra" ? CATEGORIAS_GASTO.find((c) => c.tipoObra === g.tipo)?.catalogo : CATEGORIAS_GASTO.find((c) => (c.admin || []).includes(g.categoria))?.catalogo);
      return CATEGORIAS_GASTO.find((c) => c.catalogo === clave)?.texto || "Sin categoría";
    },
    esInversion(f) { return f.raw.tipo === "inversiones" || f.raw.categoria === "inversiones" || f.raw.rubroFlujo?.categoria === "inversiones"; },
    esPersonalFila(f) { return f.raw.tipo === "mano_obra" || f.raw.rubroFlujo?.categoria_admin === "sueldo"; },
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
    chequesAPagar(f) {
      return (f.cheques || []).filter((c) => c.estado === "pendiente").reduce((s, c) => s + Number(c.importe || 0), 0);
    },

    async cargarObras() {
      try { this.obras = (await api.get("/obras")).data || []; } catch { this.obras = []; }
    },
    async cargar() {
      if (!this.cat) return;
      this.cargando = true;
      const numero = leerNumeroGasto(this.filtros.numero);
      this.buscado = !!numero;
      // Por número se busca ese gasto y nada más: con las fechas puestas, uno
      // sin pagar o pagado otro mes no aparecería. Tampoco cuenta la categoría:
      // la contadora buscó el 351 fuera de Equipos y maquinarias, donde está, y no salía
      // nada (29/12/2026). Se muestra igual, y la fila dice en cuál está.
      const f = numero ? filtrosVacios() : this.filtros;
      this.segunCaja = !!(f.desde || f.hasta);
      try {
        // De obra: si el filtro no pide solo casa central.
        if (f.destino !== "admin" && numero?.origen !== "admin") {
          const params = this.cat.tipoObra && !numero ? { tipo: this.cat.tipoObra } : {};
          if (numero) params.id = numero.id;
          if (f.destino) params.obra_id = f.destino;
          if (f.desde) params.fecha_desde = f.desde;
          if (f.hasta) params.fecha_hasta = f.hasta;
          if (f.desde || f.hasta) params.segun = "caja";
          if (f.proveedor) params.proveedor = f.proveedor;
          if (f.comprobante) params.nro_comprobante = f.comprobante;
          if (f.formaPago) params.forma_pago = f.formaPago;
          // Rubros y conceptos se filtran en la pantalla: pueden ser varios.
          this.gastosObra = (await api.get("/gastos", { params })).data || [];
        } else {
          this.gastosObra = [];
        }
        // De casa central: si no se filtró una obra.
        if ((!f.destino || f.destino === "admin") && numero?.origen !== "obra") {
          const params = {};
          if (numero) params.id = numero.id;
          if (f.desde) params.fecha_desde = f.desde;
          if (f.hasta) params.fecha_hasta = f.hasta;
          if (f.desde || f.hasta) params.segun = "caja";
          if (f.proveedor) params.proveedor = f.proveedor;
          if (f.comprobante) params.nro_comprobante = f.comprobante;
          const lista = (await api.get("/gastos-admin", { params })).data || [];
          // Uno de otra categoría queda si tiene facturas con rubro propio: se
          // muestra solo si se tilda ese rubro (partesElegidas).
          this.gastosAdmin = lista.filter((g) =>
            (numero || this.cat.todos || gastoCentralEsDe(this.cat, g) || g.partes_rubro) && (!f.formaPago || g.forma_pago === f.formaPago));
        } else {
          this.gastosAdmin = [];
        }
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudieron cargar los gastos");
      } finally {
        this.cargando = false;
      }
    },
    limpiar() { this.filtros = filtrosVacios(); this.cargar(); },

    // ── Registrar ──────────────────────────────────────────────────────
    // Cualquier gasto: a una obra o a casa central.
    registrar() {
      this.destino = "";
      this.modalDestino = true;
    },
    continuar() {
      if (this.destino === "admin") return this.irAOficina();
      const obra = this.obrasOrdenadas.find((o) => String(o.id) === this.destino);
      if (obra?.estado === "cerrada" && !confirm(`La obra "${obra.nombre}" está cerrada. ¿Registrar el gasto igual?`)) return;
      this.modalDestino = false;
      this.$router.push({
        name: "AgregarGasto", params: { obraId: this.destino },
        query: { tipo: this.cat.tipoObra, volver: this.$route.fullPath },
      });
    },
    irAOficina() {
      this.modalDestino = false;
      this.$router.push({
        name: "GastosAdmin",
        query: { nuevo: "1", catalogo: this.cat.catalogo, volver: this.$route.fullPath },
      });
    },

    // ── Corregir ───────────────────────────────────────────────────────
    editar(f) {
      if (f.origen === "obra") {
        this.$router.push({ name: "EditarGasto", params: { obraId: f.raw.obra_id, gastoId: f.id }, query: { volver: this.$route.fullPath } });
      } else {
        // Buscado por número puede ser de otra categoría: se abre en la suya.
        const catalogo = (this.buscado && f.raw.rubroFlujo?.categoria) || this.cat.catalogo || f.raw.rubroFlujo?.categoria || undefined;
        this.$router.push({ name: "GastosAdmin", query: { editar: String(f.id), catalogo, volver: this.$route.fullPath } });
      }
    },
    async eliminar(f) {
      if (!confirm(`¿Eliminar "${f.descripcion}"? Va a la papelera.`)) return;
      try {
        await api.delete(f.origen === "obra" ? `/gastos/${f.id}` : `/gastos-admin/${f.id}`);
        this.toast.success("Gasto eliminado");
        this.cargar();
      } catch (err) { this.toast.error(err.response?.data?.message || "No se pudo eliminar"); }
    },

    // ── Pagos y cheques ────────────────────────────────────────────────
    pagar(f) { this.pagando = f.raw; this.pagandoTipo = f.origen === "admin" ? "gasto-admin" : "gasto"; },
    pagoGuardado() { this.pagando = null; this.cargar(); },
    async verCheques(f) {
      this.seleccionado = f;
      this.compartidos = {};
      this.modalCheques = true;
      const grupos = [...new Set((f.cheques || []).map((c) => c.grupo_id).filter(Boolean))];
      for (const id of grupos) {
        try {
          const { data } = await api.get(`/cheques/grupo/${id}`);
          if (data) this.compartidos = { ...this.compartidos, [id]: data };
        } catch { /* el cheque se muestra igual */ }
      }
    },
  },
  watch: {
    categoria() { this.filtros = filtrosVacios(); this.cargar(); },
  },
  // Las listas de rubros y conceptos se cierran al tocar afuera.
  created() {
    this.cerrarListas = (e) => {
      for (const d of document.querySelectorAll("details.multi[open]")) if (!d.contains(e.target)) d.removeAttribute("open");
    };
    document.addEventListener("click", this.cerrarListas);
  },
  beforeUnmount() { document.removeEventListener("click", this.cerrarListas); },
  async mounted() {
    cargarCatalogo().then((c) => { this.catalogo = c; }).catch(() => {});
    await this.cargarObras();
    this.cargar();
  },
};
</script>

<style scoped>
.nota-caja { margin: 0 0 8px; padding: 6px 10px; border-left: 3px solid #5b8def; background: rgba(91, 141, 239, 0.08); font-size: 0.85rem; color: var(--texto-secundario, #555); }
.a-favor { display: block; font-size: 0.74rem; color: #1d4ed8; font-weight: 600; }
.composicion { display: block; font-size: 0.74rem; color: #b91c1c; font-weight: 600; }
.ayuda { margin: 4px 0 0; font-size: 0.85rem; color: var(--color-text-muted); }
.nota-cat { margin: 10px 0 0; padding: 8px 12px; border-radius: 8px; background: var(--color-accent-dim); font-size: 0.85rem; }
.num-gasto { white-space: nowrap; font-weight: 700; }
.filtros { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; }
.filtros .form-group { margin: 0; flex: 1; min-width: 140px; }
.botones { display: flex; gap: 8px; }
.btn-plano { background: #6b7280; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; }
.sub { color: var(--color-text-muted); font-size: 0.8rem; }
.bloque { display: block; }
.num { text-align: right; white-space: nowrap; }
.total { text-align: right; font-weight: 800; color: var(--color-accent); margin-top: 12px; font-size: 1.05rem; }
.destino { font-size: 0.78rem; font-weight: 700; padding: 2px 8px; border-radius: 10px; white-space: nowrap; }
.d-obra { background: rgba(180, 83, 9, 0.12); color: #b45309; }
.d-admin { background: rgba(51, 65, 85, 0.12); color: #334155; }
.badge { padding: 2px 8px; border-radius: 10px; font-size: 0.75rem; font-weight: 700; white-space: nowrap; }
.b-pagado { background: rgba(21, 128, 61, 0.14); color: #15803d; }
.b-parcial { background: rgba(180, 83, 9, 0.14); color: #b45309; }
.b-impago { background: rgba(235, 104, 52, 0.14); color: #c2410c; }
.acciones { white-space: nowrap; }
.btn-sm { padding: 5px 8px; border: none; border-radius: 6px; cursor: pointer; font-size: 0.8rem; margin-left: 4px; text-decoration: none; display: inline-flex; align-items: center; }
.b-edit { background: rgba(var(--accent-rgb), 0.12); color: var(--color-accent); }
.b-hist { background: var(--color-surface-2); color: var(--color-text-muted); }
.b-delete { background: rgba(220, 38, 38, 0.12); color: #dc2626; }
.b-cheques { background: rgba(14, 116, 144, 0.12); color: #0e7490; }
.b-pagar { background: rgba(21, 128, 61, 0.12); color: #15803d; }
/* Ya pagado: el mismo botón, apagado, para ver o corregir los pagos. */
.b-pagar.b-pagado-ver { background: rgba(100, 116, 139, 0.12); color: #64748b; }
.b-comp { background: rgba(21, 128, 61, 0.12); color: #15803d; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb), 0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 520px; max-height: 88vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb), 0.2); }
.modal-box.ancho { max-width: 760px; }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
.modal-body { padding: 18px 20px; }
.destino-op { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border: 1.5px solid var(--color-surface-2); border-radius: 10px; margin: 6px 0; cursor: pointer; }
.destino-op input { width: auto; margin-top: 3px; }
.destino-op small { display: block; color: var(--color-text-muted); font-size: 0.78rem; margin-top: 2px; }
.destino-op.activa { border-color: var(--color-accent); background: var(--color-accent-dim); }
.destino-op.cerrada { opacity: 0.7; }
.multi { position: relative; }
.multi summary { list-style: none; cursor: pointer; padding: 10px 12px; border: 1.5px solid var(--color-surface-2); border-radius: var(--radius-md); background: #fff; font-size: 0.95rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.multi summary::after { content: " ▾"; color: var(--color-text-muted); }
.multi[open] summary { border-color: var(--color-accent); }
.multi-panel { position: absolute; z-index: 30; top: calc(100% + 4px); left: 0; min-width: 240px; max-height: 320px; overflow-y: auto; background: #fff; border: 1px solid var(--color-surface-2); border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,0.12); padding: 8px; display: flex; flex-direction: column; gap: 2px; }
.multi-op { display: flex; align-items: center; gap: 8px; padding: 5px 6px; border-radius: 6px; font-weight: 500; font-size: 0.88rem; cursor: pointer; margin: 0; }
.multi-op:hover { background: #f1f5f9; }
.multi-op input { width: auto; margin: 0; }
.multi-grupo { font-size: 0.72rem; font-weight: 800; text-transform: uppercase; color: var(--color-text-muted); margin: 6px 6px 2px; }
.link-limpiar { margin-top: 6px; background: none; border: none; color: var(--color-accent); cursor: pointer; text-align: left; padding: 4px 6px; font-size: 0.82rem; }
.subtotales { display: flex; flex-wrap: wrap; gap: 8px 18px; justify-content: flex-end; margin-top: 6px; font-size: 0.86rem; color: var(--color-text-muted); }
.subtotales strong { color: var(--color-text); }
</style>
