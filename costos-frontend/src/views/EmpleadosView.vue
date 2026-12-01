<template>
  <div>
    <div class="card">
      <div class="encabezado">
        <div>
          <div class="card-title" style="margin:0;">🪪 Empleados</div>
          <p class="ayuda">
            El legajo del personal en blanco: nombre, CUIT, categoría, sueldo y la <strong>obra donde trabaja</strong>.
            Al registrar un gasto de <strong>sueldos y jornales</strong> se elige de esta lista y el CUIT se completa solo.
          </p>
        </div>
        <div v-if="authStore.canModify" class="botones">
          <label class="btn-action btn-archivo">
            <i class="fas fa-file-excel"></i> Importar nómina
            <input type="file" accept=".xlsx,.xls" @change="leerNomina" hidden />
          </label>
          <button class="btn-action" @click="abrir(null)">
            <i class="fas fa-plus"></i> Nuevo empleado
          </button>
        </div>
      </div>

      <ul class="reglas">
        <li><strong>De obra (UOCRA, CCT 76/75)</strong>: ayudante, medio oficial, oficial, oficial especializado
          y capataz cobran jornal; el sereno, mensual. Vienen del sistema de asistencia; mientras no estén ahí
          se cargan acá, y cuando la asistencia los traiga se reconocen por DNI y no se duplican.</li>
        <li><strong>Administrativos (UECARA, CCT 660/13)</strong>: personal mensualizado de oficina, técnicos,
          sistemas, maestranza y capataces. Se cargan acá.</li>
        <li><strong>La obra</strong> dice dónde está trabajando hoy. Al pasarlo a otra se pone desde qué día, y en
          su ficha queda por qué obras pasó. Para mover a varios juntos, tildalos y elegí la obra.</li>
        <li><strong>La baja</strong> se registra con el último día que trabajó y el motivo (a varios juntos, tildándolos).
          No se borra: sus sueldos siguen a su nombre y su liquidación final se carga eligiéndolo entre los dados de
          baja. Si vuelve a trabajar, en su ficha se le da el alta de nuevo.</li>
      </ul>

      <div class="fila-form">
        <label>Buscar <input type="text" v-model="filtro.q" placeholder="nombre, DNI o CUIT" @input="cargar" /></label>
        <label>Tipo
          <select v-model="filtro.tipo" @change="cargar">
            <option value="">todos</option>
            <option value="administrativo">administrativos</option>
            <option value="obra">de obra</option>
          </select>
        </label>
        <label>Estado
          <select v-model="filtro.activo" @change="cargar">
            <option value="">todos</option>
            <option value="true">activos</option>
            <option value="false">dados de baja</option>
          </select>
        </label>
        <label>Obra
          <select v-model="filtroObra">
            <option value="">todas</option>
            <option value="sin">sin obra</option>
            <option v-for="o in obrasConGente" :key="o.id" :value="String(o.id)">{{ o.nombre }}</option>
          </select>
        </label>
      </div>

      <!-- Cuántos tiene cada obra, con los filtros de arriba. Tocar una muestra solo a los suyos. -->
      <div v-if="empleados.length" class="por-obra">
        <span class="por-obra-titulo">Por obra:</span>
        <button v-for="g in resumenPorObra" :key="g.clave" type="button"
                :class="['chip-obra', { activa: filtroObra === g.clave, 'sin-obra': g.clave === 'sin' }]"
                @click="filtroObra = filtroObra === g.clave ? '' : g.clave">
          {{ g.nombre }} <strong>{{ g.cantidad }}</strong>
        </button>
      </div>

      <div v-if="authStore.canModify && seleccionados.length" class="banda-lote">
        <span><strong>{{ seleccionados.length }}</strong> seleccionado(s)</span>
        <label>Pasar a
          <select v-model="lote.obra_id">
            <option value="">— elegí la obra —</option>
            <option v-for="o in obrasActivas" :key="o.id" :value="String(o.id)">{{ o.nombre }}</option>
            <option value="sin">Sacarlos de la obra (sin obra)</option>
          </select>
        </label>
        <label>desde el <input type="date" v-model="lote.desde" :max="hoy" /></label>
        <button class="btn-chico" @click="pasarDeObra" :disabled="guardando || !lote.obra_id || !lote.desde">
          <i class="fas fa-right-left"></i> Cambiar de obra
        </button>
        <button class="btn-chico btn-baja" @click="abrirBaja(visibles.filter((e) => seleccion[e.id]))"
                :disabled="visibles.some((e) => seleccion[e.id] && !e.activo)"
                :title="visibles.some((e) => seleccion[e.id] && !e.activo) ? 'Hay alguno que ya está dado de baja' : ''">
          <i class="fas fa-user-minus"></i> Dar de baja
        </button>
        <button class="btn-chico btn-plano" @click="seleccion = {}">Deseleccionar</button>
      </div>

      <div v-if="!visibles.length" class="vacio">No hay empleados con ese filtro.</div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th v-if="authStore.canModify" class="col-check">
                <input type="checkbox" :checked="todosSeleccionados" @change="alternarTodos"
                       title="Elegir a todos los de la lista, para pasarlos juntos de obra" />
              </th>
              <th>Apellido y nombre</th><th>CUIT</th><th>Tipo</th><th>Categoría</th><th>Obra</th>
              <th class="monto">Sueldo mensual</th><th>Situación</th><th>Estado</th>
              <th v-if="authStore.canModify"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="e in visibles" :key="e.id" :class="{ 'fila-vieja': !e.activo }">
              <td v-if="authStore.canModify" class="col-check">
                <input type="checkbox" v-model="seleccion[e.id]" :disabled="e.origen === 'asistencia'"
                       :title="e.origen === 'asistencia' ? 'Su obra viene del sistema de asistencia' : ''" />
              </td>
              <td>
                <strong>{{ e.apellido }}, {{ e.nombre }}</strong>
                <span v-if="e.origen === 'asistencia'" class="sub">de la asistencia</span>
              </td>
              <td>
                <span v-if="e.cuit">{{ formatoCuit(e.cuit) }}</span>
                <span v-else class="badge badge-falta">falta</span>
              </td>
              <td>{{ e.tipo === 'administrativo' ? 'Administrativo' : 'De obra' }}</td>
              <td>{{ e.categoria }}</td>
              <td>
                <template v-if="e.obra">
                  {{ e.obra.nombre }}
                  <span v-if="e.obra_desde" class="sub">desde el {{ formatFecha(e.obra_desde) }}</span>
                </template>
                <span v-else class="sin-dato">sin obra</span>
              </td>
              <td class="monto">{{ e.sueldo_mensual ? '$ ' + formatMonto(e.sueldo_mensual) : '—' }}</td>
              <td>{{ labelSituacion(e.situacion) }}</td>
              <td>
                <span v-if="e.activo" class="badge badge-listo">activo</span>
                <template v-else-if="e.baja">
                  <span class="badge badge-falta">de baja</span>
                  <span class="sub" :title="e.baja.observaciones || ''">el {{ formatFecha(e.baja.fecha) }} · {{ e.baja.motivo_texto }}</span>
                </template>
                <span v-else class="badge badge-falta">inactivo</span>
              </td>
              <td v-if="authStore.canModify" class="acciones">
                <button class="btn-chico" @click="abrir(e)">Editar</button>
                <button v-if="e.origen === 'manual' && e.activo" class="btn-chico btn-baja" @click="abrirBaja([e])">Dar de baja</button>
                <button v-if="e.origen === 'manual'" class="btn-chico btn-plano" @click="borrar(e)"
                        title="Para un empleado cargado por error. Si dejó de trabajar, va la baja.">Borrar</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Nómina en Excel: se revisa antes de cargar. -->
    <div v-if="nomina" class="modal-overlay">
      <div class="modal-box modal-ancho">
        <div class="modal-header">
          <h3>Importar nómina — revisar antes de cargar</h3>
          <button @click="nomina = null" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <p class="ayuda">
            El nombre viene en una sola celda: revisá que el <strong>apellido</strong> y el <strong>nombre</strong>
            hayan quedado bien separados. Solo se cargan las filas tildadas.
          </p>
          <div class="table-wrapper">
            <table>
              <thead>
                <tr><th></th><th>En la planilla</th><th>Apellido</th><th>Nombre</th><th>CUIT</th><th>Categoría</th><th></th></tr>
              </thead>
              <tbody>
                <tr v-for="f in nomina" :key="f.hoja + f.fila" :class="{ 'fila-vieja': f.estado !== 'nuevo' }">
                  <td><input type="checkbox" v-model="f.incluir" :disabled="f.estado !== 'nuevo'" /></td>
                  <td class="chico">{{ f.nombre_completo }}<span class="sub">{{ f.sector }}</span></td>
                  <td><input type="text" v-model="f.apellido" :disabled="f.estado !== 'nuevo'" /></td>
                  <td><input type="text" v-model="f.nombre" :disabled="f.estado !== 'nuevo'" /></td>
                  <td class="chico">{{ formatoCuit(f.cuit) }}</td>
                  <td class="chico">{{ f.categoria || '—' }}<span v-if="f.tipo" class="sub">{{ f.tipo === 'obra' ? 'de obra' : 'administrativo' }}</span></td>
                  <td>
                    <span v-if="f.estado === 'nuevo'" class="badge badge-listo">nuevo</span>
                    <span v-else class="badge badge-falta">{{ f.mensaje }}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <button class="btn-action" style="width:100%; margin-top:12px;" @click="confirmarNomina"
                  :disabled="guardando || !nomina.some((f) => f.incluir)">
            <i class="fas fa-check"></i> Cargar {{ nomina.filter((f) => f.incluir).length }} empleado(s)
          </button>
        </div>
      </div>
    </div>

    <div v-if="editando" class="modal-overlay" @click.self="editando = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>{{ editando.id ? `${editando.apellido}, ${editando.nombre}` : 'Nuevo empleado' }}</h3>
          <button @click="editando = null" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <p v-if="importado" class="aviso">
            Viene del sistema de asistencia: nombre, DNI y categoría se cambian allá. Acá se completa el CUIT y el sueldo.
          </p>
          <div class="dos">
            <div class="form-group">
              <label>Apellido *</label>
              <input type="text" v-model="form.apellido" :disabled="importado" />
            </div>
            <div class="form-group">
              <label>Nombre *</label>
              <input type="text" v-model="form.nombre" :disabled="importado" />
            </div>
            <div class="form-group">
              <label>CUIT</label>
              <input type="text" v-model="form.cuit" placeholder="20-12345678-9" />
            </div>
            <div class="form-group">
              <label>DNI</label>
              <input type="text" v-model="form.dni" :disabled="importado" />
            </div>
            <div class="form-group">
              <label>Tipo *</label>
              <select v-model="form.tipo" :disabled="importado" @change="form.categoria = ''">
                <option value="administrativo">Administrativo (UECARA)</option>
                <option value="obra">De obra (UOCRA)</option>
              </select>
            </div>
            <div class="form-group">
              <label>Categoría *</label>
              <select v-model="form.categoria" :disabled="importado">
                <option value="">Elegí una categoría</option>
                <template v-if="form.tipo === 'administrativo'">
                  <optgroup v-for="g in GRUPOS_UECARA" :key="g.texto" :label="g.texto">
                    <option v-for="c in g.categorias" :key="c" :value="c">{{ c }}</option>
                  </optgroup>
                </template>
                <template v-else>
                  <option v-for="c in categorias.obra" :key="c" :value="c">{{ c }}</option>
                </template>
              </select>
            </div>
            <div class="form-group">
              <label>Sueldo bruto mensual</label>
              <input type="number" min="0" step="0.01" v-model="form.sueldo_mensual" placeholder="0,00" />
              <small v-if="form.tipo === 'obra' && form.categoria !== 'sereno'">Los de jornal se liquidan con el jornal de la categoría.</small>
            </div>
            <div class="form-group">
              <label>Fecha de ingreso</label>
              <input type="date" v-model="form.fecha_ingreso" :disabled="importado" />
            </div>
            <div class="form-group">
              <label>Obra donde trabaja</label>
              <select v-model="form.obra_id" :disabled="importado || deBaja">
                <option value="">Sin obra</option>
                <option v-for="o in obrasParaElegir" :key="o.id" :value="String(o.id)">
                  {{ o.nombre }}{{ o.activa === false ? ' (inactiva)' : '' }}
                </option>
              </select>
              <small v-if="importado">La obra la trae la asistencia.</small>
              <small v-else-if="deBaja">Está dado de baja: la obra se elige al darle el alta.</small>
            </div>
            <div v-if="cambiaDeObra" class="form-group">
              <label>{{ form.obra_id ? 'Está en esa obra desde el' : 'Sin obra desde el' }}</label>
              <input type="date" v-model="form.obra_desde" :max="hoy" />
              <small v-if="editando.id && editando.obra">Hasta el día anterior queda en {{ editando.obra.nombre }}.</small>
            </div>
          </div>
          <!-- Dado de baja: cuándo y por qué, y desde acá vuelve (o se anula, si fue un error). -->
          <div v-if="deBaja" class="caja-baja">
            <div class="caja-baja-titulo">
              <template v-if="editando.baja">
                Dado de baja: trabajó hasta el {{ formatFecha(editando.baja.fecha) }} · {{ editando.baja.motivo_texto }}
              </template>
              <template v-else>Está inactivo (de antes de que se registrara la fecha de las bajas)</template>
            </div>
            <p v-if="editando.baja?.observaciones" class="caja-baja-obs">{{ editando.baja.observaciones }}</p>
            <template v-if="!importado && authStore.canModify">
              <div class="dos" style="margin-top:8px;">
                <div class="form-group">
                  <label>Vuelve a trabajar desde el</label>
                  <input type="date" v-model="alta.fecha" :min="altaMinima" :max="hoy" />
                </div>
                <div class="form-group">
                  <label>En la obra</label>
                  <select v-model="alta.obra_id">
                    <option value="">Sin obra</option>
                    <option v-for="o in obrasActivas" :key="o.id" :value="String(o.id)">{{ o.nombre }}</option>
                  </select>
                </div>
              </div>
              <div class="botones">
                <button class="btn-chico" @click="volverADarDeAlta" :disabled="guardando || !alta.fecha">
                  <i class="fas fa-user-check"></i> Volver a darle el alta
                </button>
                <button v-if="editando.baja" class="btn-chico btn-plano" @click="anularBaja" :disabled="guardando"
                        title="La baja se cargó por error: se borra y vuelve a la obra en que estaba">
                  Anular la baja (fue un error)
                </button>
              </div>
            </template>
            <small v-else-if="importado">Viene del sistema de asistencia: el alta se da allá.</small>
          </div>

          <div v-if="historialBajas.length" class="historial">
            <div class="historial-titulo">{{ deBaja ? 'Bajas' : 'Bajas anteriores' }}</div>
            <ul>
              <li v-for="b in historialBajas" :key="b.id">
                <strong>{{ formatFecha(b.fecha) }}</strong>
                <span>
                  {{ b.motivo_texto }}{{ b.obra ? ' · estaba en ' + b.obra : '' }}{{ b.reingreso ? ' · volvió el ' + formatFecha(b.reingreso) : '' }}
                </span>
              </li>
            </ul>
          </div>

          <div v-if="historial.length" class="historial">
            <div class="historial-titulo">Por dónde pasó</div>
            <ul>
              <li v-for="h in historial" :key="h.id">
                <strong>{{ h.obra }}</strong>
                <span>
                  {{ h.desde ? 'desde el ' + formatFecha(h.desde) : 'desde antes' }}
                  {{ h.hasta ? 'hasta el ' + formatFecha(h.hasta) : '— sigue ahí' }}
                </span>
              </li>
            </ul>
          </div>

          <button class="btn-action" style="width:100%; margin-top:12px;" @click="guardar" :disabled="guardando">
            <i class="fas fa-save"></i> Guardar
          </button>
          <button v-if="editando.id && editando.activo && !importado" class="btn-chico btn-baja boton-baja"
                  @click="abrirBaja([editando])">
            <i class="fas fa-user-minus"></i> Dar de baja
          </button>
        </div>
      </div>
    </div>

    <!-- La baja: de uno, o de varios juntos (la cuadrilla de una obra que termina). -->
    <div v-if="baja" class="modal-overlay" @click.self="baja = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>{{ baja.empleados.length === 1 ? `Dar de baja a ${baja.empleados[0].apellido}, ${baja.empleados[0].nombre}` : `Dar de baja a ${baja.empleados.length} empleados` }}</h3>
          <button @click="baja = null" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <p v-if="baja.empleados.length > 1" class="ayuda">
            {{ baja.empleados.map((e) => `${e.apellido}, ${e.nombre}`).join(' · ') }}
          </p>
          <div class="dos">
            <div class="form-group">
              <label>Último día que trabajó *</label>
              <input type="date" v-model="baja.fecha" :max="hoy" />
            </div>
            <div class="form-group">
              <label>Motivo *</label>
              <select v-model="baja.motivo">
                <option value="">Elegí el motivo</option>
                <option v-for="m in motivosBaja" :key="m.valor" :value="m.valor">{{ m.texto }}</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label>Observaciones</label>
            <textarea v-model="baja.observaciones" rows="2" maxlength="1000"
                      placeholder="Telegrama, preaviso, lo que haga falta recordar"></textarea>
          </div>
          <p class="ayuda">
            No se borra: queda entre los dados de baja, con sus sueldos a su nombre.
            <template v-if="baja.empleados.some((e) => e.obra_id)">Si estaba en una obra, ese día es su último día ahí.</template>
          </p>
          <button class="btn-action" style="width:100%;" @click="darDeBaja" :disabled="guardando || !baja.fecha || !baja.motivo">
            <i class="fas fa-user-minus"></i> Dar de baja
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { formatoCuit } from "../components/EmpleadoSueldo.vue";
import { formatFecha, hoyArgentina } from "../utils/fechas.js";

// UECARA CCT 660/13, agrupado como en el convenio. Los valores tienen que
// coincidir con los del backend (models/Empleado.js).
const GRUPOS_UECARA = [
  { texto: "Capataces de obra", categorias: ["capataz de obra", "capataz de tarea, fase o especialidad", "capataz de segunda"] },
  { texto: "Administrativos", categorias: ["analista administrativo", "auxiliar administrativo", "ayudante administrativo", "ayudante administrativo de segunda"] },
  { texto: "Técnicos", categorias: ["analista técnico", "auxiliar técnico", "ayudante técnico", "ayudante técnico de segunda"] },
  { texto: "Sistemas", categorias: ["analista de sistemas", "técnico de sistemas de primera", "técnico de sistemas de segunda"] },
  { texto: "Maestranza", categorias: ["maestranza de primera", "maestranza de segunda"] },
  { texto: "Sectores de la nómina", categorias: ["técnico", "contable", "administrativa", "logística", "compras", "recursos humanos"] },
  { texto: "Fuera de convenio", categorias: ["socio gerente"] },
];

export default {
  name: "EmpleadosView",
  setup() {
    return { authStore: useAuthStore(), toast: useToast() };
  },
  data() {
    return {
      GRUPOS_UECARA,
      empleados: [],
      categorias: { obra: [], administrativo: [] },
      filtro: { q: "", tipo: "", activo: "true" },
      editando: null,
      nomina: null,
      form: {},
      guardando: false,
      obras: [],
      filtroObra: "",
      seleccion: {},
      lote: { obra_id: "", desde: hoyArgentina() },
      historial: [],
      hoy: hoyArgentina(),
      motivosBaja: [],
      baja: null,
      alta: { fecha: "", obra_id: "" },
      historialBajas: [],
    };
  },
  computed: {
    importado() {
      return this.editando?.origen === "asistencia";
    },
    deBaja() {
      return Boolean(this.editando?.id) && this.editando.activo === false;
    },
    // Vuelve desde el día siguiente a su último día de trabajo.
    altaMinima() {
      const f = this.editando?.baja?.fecha;
      if (!f) return "";
      const d = new Date(f + "T00:00:00Z");
      d.setUTCDate(d.getUTCDate() + 1);
      return d.toISOString().slice(0, 10);
    },
    visibles() {
      if (!this.filtroObra) return this.empleados;
      if (this.filtroObra === "sin") return this.empleados.filter((e) => !e.obra_id);
      return this.empleados.filter((e) => String(e.obra_id) === this.filtroObra);
    },
    // Las obras con gente en la lista, las activas primero y "sin obra" al final.
    resumenPorObra() {
      const grupos = new Map();
      for (const e of this.empleados) {
        const clave = e.obra_id ? String(e.obra_id) : "sin";
        const g = grupos.get(clave) || { clave, nombre: e.obra?.nombre || "Sin obra", cantidad: 0 };
        g.cantidad++;
        grupos.set(clave, g);
      }
      return [...grupos.values()].sort((a, b) =>
        (a.clave === "sin") - (b.clave === "sin") || b.cantidad - a.cantidad || a.nombre.localeCompare(b.nombre));
    },
    obrasConGente() {
      const ids = new Set(this.empleados.map((e) => e.obra_id).filter(Boolean));
      return this.obras.filter((o) => ids.has(o.id));
    },
    obrasActivas() {
      return this.obras.filter((o) => o.activa !== false);
    },
    // En el formulario, las activas más la que ya tiene (aunque esté inactiva).
    obrasParaElegir() {
      const actual = this.editando?.obra_id;
      return this.obras.filter((o) => o.activa !== false || o.id === actual);
    },
    cambiaDeObra() {
      return String(this.form.obra_id || "") !== String(this.editando?.obra_id || "");
    },
    seleccionados() {
      return this.visibles.filter((e) => this.seleccion[e.id]).map((e) => e.id);
    },
    todosSeleccionados() {
      const elegibles = this.visibles.filter((e) => e.origen !== "asistencia");
      return elegibles.length > 0 && elegibles.every((e) => this.seleccion[e.id]);
    },
  },
  methods: {
    formatoCuit,
    formatFecha,
    alternarTodos(ev) {
      const nuevo = { ...this.seleccion };
      for (const e of this.visibles) if (e.origen !== "asistencia") nuevo[e.id] = ev.target.checked;
      this.seleccion = nuevo;
    },
    async pasarDeObra() {
      const destino = this.lote.obra_id === "sin" ? null : Number(this.lote.obra_id);
      const nombre = destino ? this.obras.find((o) => o.id === destino)?.nombre : "sin obra";
      const n = this.seleccionados.length;
      if (!confirm(`¿Pasar ${n === 1 ? "a 1 empleado" : `a ${n} empleados`} a ${nombre} desde el ${formatFecha(this.lote.desde)}?`)) return;
      this.guardando = true;
      try {
        const r = await api.post("/mano-obra/empleados/cambiar-obra", {
          ids: this.seleccionados, obra_id: destino, desde: this.lote.desde,
        });
        this.toast.success(
          `${r.data.cambiados} cambiado(s) de obra` + (r.data.sin_cambio ? `, ${r.data.sin_cambio} ya estaban ahí` : "")
        );
        this.seleccion = {};
        this.lote.obra_id = "";
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo cambiar de obra");
      } finally {
        this.guardando = false;
      }
    },
    formatMonto(v) {
      return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 });
    },
    labelSituacion(x) {
      return { en_blanco: "en blanco", periodo_prueba: "período de prueba", no_registrado: "no registrada" }[x] || "sin marcar";
    },
    async cargar() {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(this.filtro)) if (v) p.set(k, v);
      try {
        this.empleados = (await api.get(`/mano-obra/empleados?${p}`)).data;
      } catch {
        this.empleados = [];
      }
    },
    async abrir(e) {
      this.editando = e || {};
      this.historial = [];
      this.historialBajas = [];
      this.alta = { fecha: hoyArgentina(), obra_id: "" };
      this.form = e
        ? {
            apellido: e.apellido, nombre: e.nombre, cuit: formatoCuit(e.cuit), dni: e.dni || "",
            tipo: e.tipo || "obra", categoria: e.categoria, sueldo_mensual: e.sueldo_mensual || "",
            fecha_ingreso: e.fecha_ingreso || "",
            obra_id: e.obra_id ? String(e.obra_id) : "", obra_desde: hoyArgentina(),
          }
        : {
            apellido: "", nombre: "", cuit: "", dni: "", tipo: "administrativo", categoria: "", sueldo_mensual: "",
            fecha_ingreso: "", obra_id: this.filtroObra && this.filtroObra !== "sin" ? this.filtroObra : "",
            obra_desde: hoyArgentina(),
          };
      if (e?.id) {
        try {
          const [obras, bajas] = await Promise.all([
            api.get(`/mano-obra/empleados/${e.id}/obras`),
            api.get(`/mano-obra/empleados/${e.id}/bajas`),
          ]);
          this.historial = obras.data;
          this.historialBajas = bajas.data;
        } catch { /* sin historia se edita igual */ }
      }
    },
    abrirBaja(lista) {
      if (!lista.length) return;
      this.baja = { empleados: lista, fecha: hoyArgentina(), motivo: "", observaciones: "" };
    },
    async darDeBaja() {
      const n = this.baja.empleados.length;
      this.guardando = true;
      try {
        await api.post("/mano-obra/empleados/baja", {
          ids: this.baja.empleados.map((e) => e.id), fecha: this.baja.fecha,
          motivo: this.baja.motivo, observaciones: this.baja.observaciones,
        });
        this.toast.success(n === 1 ? "Baja registrada" : `${n} empleados dados de baja`);
        this.baja = null;
        this.editando = null;
        this.seleccion = {};
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo registrar la baja");
      } finally {
        this.guardando = false;
      }
    },
    async volverADarDeAlta() {
      this.guardando = true;
      try {
        await api.post(`/mano-obra/empleados/${this.editando.id}/alta`, {
          fecha: this.alta.fecha, obra_id: this.alta.obra_id ? Number(this.alta.obra_id) : null,
        });
        this.toast.success("Volvió a quedar activo");
        this.editando = null;
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo dar el alta");
      } finally {
        this.guardando = false;
      }
    },
    async anularBaja() {
      const e = this.editando;
      if (!confirm(`¿Anular la baja de ${e.apellido}, ${e.nombre}? Se borra como si no se hubiera cargado, y vuelve a la obra en que estaba.`)) return;
      this.guardando = true;
      try {
        await api.delete(`/mano-obra/empleados/${e.id}/baja`);
        this.toast.success("Baja anulada");
        this.editando = null;
        await this.cargar();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo anular la baja");
      } finally {
        this.guardando = false;
      }
    },
    async guardar() {
      this.guardando = true;
      try {
        const { obra_id, obra_desde, ...legajo } = this.form;
        // La obra va solo si cambió: así no se pisa la fecha desde la que ya estaba.
        const obra = this.cambiaDeObra ? { obra_id: obra_id ? Number(obra_id) : null, obra_desde } : {};
        const datos = this.importado
          ? { cuit: this.form.cuit, sueldo_mensual: this.form.sueldo_mensual }
          : { ...legajo, ...obra };
        if (this.editando.id) await api.put(`/mano-obra/empleados/${this.editando.id}`, datos);
        else await api.post("/mano-obra/empleados", datos);
        this.toast.success("Empleado guardado");
        this.editando = null;
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || e.response?.data?.error || "No se pudo guardar");
      } finally {
        this.guardando = false;
      }
    },
    async leerNomina(ev) {
      const archivo = ev.target.files?.[0];
      ev.target.value = "";
      if (!archivo) return;
      const fd = new FormData();
      fd.append("archivo", archivo);
      try {
        const r = await api.post("/mano-obra/empleados/nomina/leer", fd, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        this.nomina = r.data.filas.map((f) => ({ ...f, incluir: f.estado === "nuevo" }));
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo leer la planilla");
      }
    },
    async confirmarNomina() {
      this.guardando = true;
      try {
        const empleados = this.nomina.filter((f) => f.incluir).map((f) => ({
          apellido: f.apellido, nombre: f.nombre, cuit: f.cuit, categoria: f.categoria, tipo: f.tipo,
        }));
        const r = await api.post("/mano-obra/empleados/nomina/confirmar", { empleados });
        this.toast.success(`${r.data.creados} empleado(s) cargados` + (r.data.omitidos.length ? `, ${r.data.omitidos.length} ya estaban` : ""));
        this.nomina = null;
        await this.cargar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo cargar la nómina");
      } finally {
        this.guardando = false;
      }
    },
    async borrar(e) {
      if (!confirm(`¿Borrar a ${e.apellido}, ${e.nombre}? Es para un empleado cargado por error. Si dejó de trabajar, no lo borres: registrá la baja, así quedan su fecha y su motivo.`)) return;
      try {
        await api.delete(`/mano-obra/empleados/${e.id}`);
        this.toast.success("Empleado borrado");
        await this.cargar();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo borrar");
      }
    },
  },
  async mounted() {
    try {
      this.categorias = (await api.get("/mano-obra/empleados/categorias")).data;
    } catch { /* el formulario de obra queda sin opciones */ }
    try {
      this.obras = (await api.get("/obras")).data;
    } catch { /* sin obras para elegir, la lista se ve igual */ }
    try {
      this.motivosBaja = (await api.get("/mano-obra/empleados/motivos-baja")).data;
    } catch { /* sin motivos no se da de baja: el servidor lo pide */ }
    await this.cargar();
  },
};
</script>

<style scoped>
.encabezado { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.ayuda { color: var(--color-text-muted); font-size: 0.9rem; margin: 6px 0 10px; }
.reglas { margin: 6px 0 14px; padding-left: 20px; font-size: 0.85rem; color: var(--color-text-muted); line-height: 1.7; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; padding: 10px 0; }
.fila-form { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; margin: 10px 0 14px; }
.fila-form label { display: flex; flex-direction: column; font-size: 0.82rem; color: var(--color-text-muted); gap: 3px; }
.fila-form input, .fila-form select { padding: 6px 8px; border: 1px solid var(--color-border, #d8dbe6); border-radius: 6px; }
.monto { text-align: right; font-variant-numeric: tabular-nums; }
.fila-vieja { opacity: 0.55; }
.sub { display: block; font-size: 0.72rem; color: var(--color-text-muted); }
.acciones { white-space: nowrap; }
.botones { display: flex; gap: 8px; flex-wrap: wrap; }
.btn-archivo { cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.modal-box.modal-ancho { max-width: 980px; }
.modal-ancho td input[type="text"] { width: 100%; min-width: 110px; padding: 4px 6px; border: 1px solid var(--color-border, #d8dbe6); border-radius: 6px; }
.chico { font-size: 0.8rem; }
.col-check { width: 28px; }
.sin-dato { color: var(--color-text-muted); font-size: 0.85rem; }
.por-obra { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 0 0 12px; }
.por-obra-titulo { font-size: 0.82rem; color: var(--color-text-muted); margin-right: 2px; }
.chip-obra { border: 1px solid var(--color-border, #d8dbe6); background: var(--color-surface); color: var(--color-text);
  border-radius: 999px; padding: 4px 12px; font-size: 0.82rem; cursor: pointer; }
.chip-obra strong { margin-left: 4px; color: var(--color-accent); }
.chip-obra.sin-obra { border-style: dashed; }
.chip-obra.activa { background: rgba(var(--accent-rgb),0.12); border-color: var(--color-accent); }
.banda-lote { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; padding: 10px 12px; margin: 0 0 12px;
  border-radius: 10px; background: rgba(var(--accent-rgb),0.07); font-size: 0.88rem; }
.banda-lote label { display: flex; flex-direction: column; gap: 3px; font-size: 0.8rem; color: var(--color-text-muted); }
.banda-lote select, .banda-lote input { padding: 5px 8px; border: 1px solid var(--color-border, #d8dbe6); border-radius: 6px; }
.banda-lote > span { align-self: center; }
.historial { margin-top: 14px; padding: 10px 12px; border-radius: 10px; background: var(--color-surface-2); }
.historial-titulo { font-size: 0.8rem; font-weight: 700; color: var(--color-text-muted); margin-bottom: 4px; }
.historial ul { margin: 0; padding-left: 18px; font-size: 0.85rem; line-height: 1.7; }
.historial li span { color: var(--color-text-muted); margin-left: 6px; }
.btn-chico { border: none; border-radius: 6px; padding: 5px 12px; font-size: 0.8rem; cursor: pointer; margin-right: 4px;
  font-weight: 600; background: rgba(var(--accent-rgb),0.12); color: var(--color-accent); }
.btn-chico.btn-plano { background: rgba(90,96,128,0.12); color: var(--color-text-muted); }
.btn-chico.btn-baja { background: rgba(185,28,28,0.1); color: #b91c1c; }
.btn-chico:disabled { opacity: 0.5; cursor: default; }
.boton-baja { display: block; margin: 10px auto 0; }
.caja-baja { margin-top: 14px; padding: 10px 12px; border-radius: 10px; background: rgba(185,28,28,0.07); }
.caja-baja-titulo { font-weight: 700; font-size: 0.9rem; color: #b91c1c; }
.caja-baja-obs { margin: 4px 0 0; font-size: 0.85rem; color: var(--color-text-muted); }
.caja-baja .botones { margin-top: 4px; }
.dos { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 0 12px; }
.form-group small { display: block; margin-top: 4px; font-size: 0.78rem; color: var(--color-text-muted); }
.check { display: flex; align-items: center; gap: 6px; font-size: 0.88rem; }
.aviso { background: #fdf3e3; color: #8a5a12; padding: 10px 12px; border-radius: 8px; font-size: 0.85rem; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb),0.3); backdrop-filter: blur(3px);
  z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 560px; max-height: 88vh;
  overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb),0.2); }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 18px 20px;
  border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
</style>
