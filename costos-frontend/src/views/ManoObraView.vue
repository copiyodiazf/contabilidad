<template>
  <div>
    <!-- ── Encabezado: ¿se puede liquidar? ───────────────────────────── -->
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;">👷 Mano de obra</div>
      <p class="ayuda">
        La asistencia que se carga todos los días se trae acá y se valoriza con el jornal de cada
        categoría. En construcción la mano de obra es entre el 30% y el 50% del costo de una obra:
        mientras se cargue a mano, el margen que muestra el sistema es aproximado.
      </p>

      <div v-if="estado" :class="['estado', estado.puedeLiquidar ? 'estado-ok' : 'estado-falta']">
        <div v-if="estado.puedeLiquidar">
          <i class="fas fa-check-circle"></i>
          <strong>Todo listo para liquidar.</strong>
        </div>
        <div v-else>
          <div style="margin-bottom:6px;">
            <i class="fas fa-triangle-exclamation"></i>
            <strong>Falta configurar esto antes de poder liquidar:</strong>
          </div>
          <ul class="faltantes">
            <li v-for="(f, i) in estado.faltantes" :key="i">{{ f }}</li>
          </ul>
        </div>
      </div>

      <div v-if="estado" class="tarjetas">
        <div class="tarjeta">
          <span class="n">{{ estado.empleados }}</span>
          <span class="l">Empleados</span>
        </div>
        <div class="tarjeta">
          <span class="n">{{ estado.asistencias.toLocaleString('es-AR') }}</span>
          <span class="l">Asistencias importadas</span>
        </div>
        <div class="tarjeta">
          <span class="n">{{ estado.obrasMapeadas }}</span>
          <span class="l">Obras mapeadas</span>
        </div>
        <div class="tarjeta">
          <span class="n">{{ estado.ultimaFecha ? formatFecha(estado.ultimaFecha) : '—' }}</span>
          <span class="l">Última asistencia</span>
        </div>
      </div>
    </div>

    <!-- ── Solapas ───────────────────────────────────────────────────── -->
    <!-- Sin esto no se liquida nada, así que va antes que las solapas. -->
    <div v-if="sinClasificar > 0" class="aviso-clasificar">
      <div>
        <strong v-if="sinClasificar === 1">1 persona sin clasificar.</strong>
        <strong v-else>{{ sinClasificar }} personas sin clasificar.</strong>
        Hasta que no se diga de quién {{ sinClasificar === 1 ? 'depende' : 'dependen' }} y cómo
        {{ sinClasificar === 1 ? 'está registrada' : 'están registradas' }}, no se
        {{ sinClasificar === 1 ? 'la' : 'las' }} puede liquidar: el sistema no adivina si alguien está en blanco.
      </div>
      <button class="btn-action btn-chico" @click="solapa = 'empleados'">Ver quiénes son</button>
    </div>

    <div class="solapas">
      <button v-for="s in solapas" :key="s.id"
              :class="['solapa', { activa: solapa === s.id }]"
              @click="solapa = s.id">
        {{ s.texto }}
      </button>
    </div>

    <!-- ══════════════════════ MAPEO DE OBRAS ══════════════════════ -->
    <div v-if="solapa === 'mapeo'" class="card">
      <div class="card-title">🔗 Mapeo de obras</div>
      <p class="ayuda">
        Los números de obra de los dos sistemas no coinciden: hay que decir a mano cuál es cuál.
        <strong>Una obra sin mapear no se importa</strong> — preferimos que falte antes que su costo
        caiga en otra obra sin que nadie se entere.
      </p>

      <div v-if="mapeo && !mapeo.configurado" class="aviso">
        La conexión al sistema de asistencia no está configurada en el servidor.
      </div>

      <div v-else-if="mapeo" class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Obra en el sistema de asistencia</th>
              <th>Asistencias</th>
              <th>Última</th>
              <th>Obra en costos</th>
              <th v-if="authStore.canModify">Acciones</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="o in mapeo.origen" :key="o.id">
              <td>
                <strong>{{ o.nombre }}</strong>
                <div v-if="o.ubicacion" class="chico">{{ o.ubicacion }}</div>
              </td>
              <td>{{ o.asistencias.toLocaleString('es-AR') }}</td>
              <td>{{ o.ultima ? formatFecha(o.ultima) : '—' }}</td>
              <td>
                <select v-if="authStore.canModify" v-model="seleccion[o.id]" class="select-obra">
                  <option :value="null">— sin mapear —</option>
                  <option v-for="ob in mapeo.obras" :key="ob.id" :value="ob.id">{{ ob.nombre }}</option>
                </select>
                <span v-else>{{ o.mapeo?.obra?.nombre || '— sin mapear —' }}</span>
              </td>
              <td v-if="authStore.canModify">
                <button class="btn-action btn-chico"
                        :disabled="!seleccion[o.id] || seleccion[o.id] === o.mapeo?.obra_id"
                        @click="guardarMapeo(o)">
                  Guardar
                </button>
                <button v-if="o.mapeo" class="btn-action btn-plano btn-chico" @click="borrarMapeo(o)">
                  Quitar
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- ══════════════════════ IMPORTACIÓN ══════════════════════ -->
    <div v-if="solapa === 'importar'" class="card">
      <div class="card-title">⬇️ Traer la asistencia</div>
      <p class="ayuda">
        Trae empleados y asistencias del sistema donde se cargan todos los días. Se puede correr las
        veces que haga falta: <strong>actualiza, no duplica</strong>. Dejando las fechas vacías trae todo.
      </p>

      <div v-if="conexion" :class="['conexion', conexion.ok ? 'conexion-ok' : 'conexion-mal']">
        <span v-if="conexion.ok">
          <i class="fas fa-plug"></i> Conectado a <strong>{{ conexion.base }}</strong> —
          {{ conexion.empleados }} empleados, {{ conexion.asistencias.toLocaleString('es-AR') }} asistencias
          <template v-if="conexion.hasta">(hasta el {{ formatFecha(conexion.hasta) }})</template>
        </span>
        <span v-else>
          <i class="fas fa-plug-circle-xmark"></i>
          {{ conexion.mensaje || conexion.error || 'No se pudo conectar.' }}
        </span>
      </div>

      <div v-if="authStore.canModify" class="fila-form">
        <label>Desde <input type="date" v-model="importar.desde" /></label>
        <label>Hasta <input type="date" v-model="importar.hasta" /></label>
        <button class="btn-action" :disabled="importando || !conexion?.ok" @click="traer">
          <span v-if="importando"><i class="fas fa-spinner fa-spin"></i> Trayendo...</span>
          <span v-else><i class="fas fa-download"></i> Traer</span>
        </button>
      </div>

      <div v-if="resultado" class="resultado">
        <div>
          <strong>Empleados:</strong> {{ resultado.empleados.creados }} nuevos,
          {{ resultado.empleados.actualizados }} actualizados<template v-if="resultado.empleados.enganchados">,
          {{ resultado.empleados.enganchados }} reconocidos de los cargados a mano</template><template v-if="resultado.empleados.dadosDeBaja">,
          {{ resultado.empleados.dadosDeBaja }} dados de baja</template>.
        </div>
        <div>
          <strong>Asistencias:</strong> {{ resultado.asistencias.importadas }} nuevas,
          {{ resultado.asistencias.actualizadas }} actualizadas<template v-if="resultado.asistencias.omitidas">,
          {{ resultado.asistencias.omitidas }} omitidas</template>.
        </div>
        <ul v-if="resultado.asistencias.advertencias?.length" class="faltantes">
          <li v-for="(a, i) in resultado.asistencias.advertencias" :key="i">{{ a }}</li>
        </ul>
      </div>
    </div>

    <!-- ══════════════════════ JORNALES ══════════════════════ -->
    <div v-if="solapa === 'jornales'" class="card">
      <div class="card-title">💵 Jornales por categoría</div>
      <p class="ayuda">
        El valor del día de trabajo, en bruto y sin cargas. Va <strong>con fecha de vigencia</strong>:
        cuando la UOCRA actualiza se carga el valor nuevo y el anterior queda cerrado, así una quincena
        vieja se sigue liquidando con el jornal que regía entonces.
      </p>

      <div v-if="authStore.isAdmin" class="fila-form">
        <label>Categoría
          <select v-model="nuevoJornal.categoria">
            <option v-for="c in CATEGORIAS" :key="c" :value="c">{{ c }}</option>
          </select>
        </label>
        <label>Jornal <input type="number" step="0.01" min="0" v-model="nuevoJornal.monto" placeholder="0,00" /></label>
        <label>Vigente desde <input type="date" v-model="nuevoJornal.vigencia_desde" /></label>
        <button class="btn-action" :disabled="guardando" @click="crearJornal">
          <i class="fas fa-plus"></i> Cargar
        </button>
      </div>

      <div v-if="!jornales.length" class="vacio">Todavía no se cargó ningún jornal.</div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Categoría</th><th>Jornal</th><th>Desde</th><th>Hasta</th>
              <th>Cargado por</th><th v-if="authStore.isAdmin"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="j in jornales" :key="j.id" :class="{ 'fila-vieja': j.vigencia_hasta }">
              <td>{{ j.categoria }}</td>
              <td class="monto">$ {{ formatMonto(j.monto) }}</td>
              <td>{{ formatFecha(j.vigencia_desde) }}</td>
              <td>
                <span v-if="j.vigencia_hasta">{{ formatFecha(j.vigencia_hasta) }}</span>
                <span v-else class="badge badge-listo">vigente</span>
              </td>
              <td class="chico">{{ j.creadoPor?.nombre || '—' }}</td>
              <td v-if="authStore.isAdmin">
                <button class="btn-action btn-plano btn-chico" @click="borrarJornal(j)">Borrar</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- ══════════════════════ CARGAS SOCIALES ══════════════════════ -->
    <div v-if="solapa === 'parametros'" class="card">
      <div class="card-title">📐 Cargas sociales y horas extra</div>
      <p class="ayuda">
        Entre aportes, contribuciones, cuota UOCRA, seguro de vida y fondo de cese, el costo real de un
        jornal es bastante más alto que el jornal. <strong>Sin este porcentaje el costo de obra queda
        subestimado</strong> y el margen que muestra el sistema es optimista.
      </p>

      <div v-if="authStore.isAdmin" class="fila-form fila-form-ancha">
        <label>Cargas sociales %
          <input type="number" step="0.001" min="0" v-model="nuevoParam.cargas_sociales_pct" placeholder="0,000" />
        </label>
        <label>Jornada (horas)
          <input type="number" step="0.25" min="1" max="24" v-model="nuevoParam.jornada_horas" />
        </label>
        <label>Factor extra 50%
          <input type="number" step="0.01" min="1" v-model="nuevoParam.factor_extra_50" />
        </label>
        <label>Factor extra 100%
          <input type="number" step="0.01" min="1" v-model="nuevoParam.factor_extra_100" />
        </label>
        <label>Vigente desde
          <input type="date" v-model="nuevoParam.vigencia_desde" />
        </label>
        <label class="check">
          <input type="checkbox" v-model="nuevoParam.dia_sin_salida_paga_jornada" />
          Día sin hora de salida: pagar jornada normal
        </label>
        <button class="btn-action" :disabled="guardando" @click="crearParametros">
          <i class="fas fa-plus"></i> Cargar
        </button>
      </div>

      <p class="ayuda-chica">
        Si un día figura presente pero no tiene hora de salida no se pueden calcular las horas extra.
        Con la casilla tildada se paga la jornada normal y se avisa; sin tildar, el día queda a revisar
        y no se liquida hasta que alguien complete el horario.
      </p>

      <div v-if="!parametros.length" class="vacio">Todavía no se cargaron los parámetros.</div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Cargas</th><th>Jornada</th><th>Extra 50%</th><th>Extra 100%</th>
              <th>Sin salida</th><th>Desde</th><th>Hasta</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in parametros" :key="p.id" :class="{ 'fila-vieja': p.vigencia_hasta }">
              <td class="monto">{{ Number(p.cargas_sociales_pct).toFixed(2) }} %</td>
              <td>{{ Number(p.jornada_horas) }} h</td>
              <td>× {{ Number(p.factor_extra_50) }}</td>
              <td>× {{ Number(p.factor_extra_100) }}</td>
              <td>{{ p.dia_sin_salida_paga_jornada ? 'paga jornada' : 'a revisar' }}</td>
              <td>{{ formatFecha(p.vigencia_desde) }}</td>
              <td>
                <span v-if="p.vigencia_hasta">{{ formatFecha(p.vigencia_hasta) }}</span>
                <span v-else class="badge badge-listo">vigente</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- ══════════════════════ EMPLEADOS ══════════════════════ -->
    <div v-if="solapa === 'empleados'" class="card">
      <div class="card-title">🧑‍🔧 Empleados</div>
      <p class="ayuda">
        Se importan del sistema de asistencia: el alta de personal sigue haciéndose allá. Un empleado
        que se da de baja allá queda acá como inactivo, no se borra — las liquidaciones viejas tienen
        que seguir mostrando a quién se le pagó.
      </p>
      <p class="ayuda">
        Lo que SÍ se marca acá: <strong>de quién depende</strong> cada persona y <strong>cómo está
        registrada</strong>. Ese dato no viene de la asistencia y decide todo el cálculo:
      </p>
      <ul class="reglas">
        <li><strong>Propio en blanco</strong> → MDF paga sueldo y cargas. Genera recibo.</li>
        <li><strong>Propio en período de prueba</strong> → MDF paga el sueldo. Sin cargas ni recibo.</li>
        <li><strong>Del subcontratista, en blanco en MDF</strong> → el sueldo lo paga el subcontratista;
            MDF paga las cargas por las <em>horas pactadas</em> y emite el recibo. A la obra le entran
            solo las cargas: el sueldo ya viene adentro del certificado.</li>
        <li><strong>Del subcontratista, sin blanquear</strong> → no se liquida acá, va por el certificado.</li>
      </ul>

      <div class="fila-form">
        <label>Buscar <input type="text" v-model="filtroEmpleados.q" placeholder="nombre, apellido o DNI" @input="cargarEmpleados" /></label>
        <label>Categoría
          <select v-model="filtroEmpleados.categoria" @change="cargarEmpleados">
            <option value="">todas</option>
            <option v-for="c in CATEGORIAS" :key="c" :value="c">{{ c }}</option>
          </select>
        </label>
        <label>Estado
          <select v-model="filtroEmpleados.activo" @change="cargarEmpleados">
            <option value="">todos</option>
            <option value="true">activos</option>
            <option value="false">dados de baja</option>
          </select>
        </label>
      </div>

      <!-- Marcado en lote: la mayoría son propios, hacerlo de a uno serian
           cincuenta clicks para llegar al mismo lado. -->
      <div v-if="authStore.canModify && seleccionados.length" class="banda-lote">
        <span><strong>{{ seleccionados.length }}</strong> seleccionada(s)</span>
        <button class="btn-chico btn-ok" @click="marcarLote('propio', 'en_blanco')" :disabled="guardando">
          Marcar como propio en blanco
        </button>
        <button class="btn-chico" @click="marcarLote('propio', 'periodo_prueba')" :disabled="guardando">
          Marcar en período de prueba
        </button>
        <button class="btn-chico btn-plano" @click="seleccion_emp = {}">Deseleccionar</button>
      </div>

      <div v-if="!empleados.length" class="vacio">
        No hay empleados. Configurá el mapeo y traé la asistencia.
      </div>
      <div v-else class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th v-if="authStore.canModify" style="width:28px;">
                <input type="checkbox" :checked="todosSeleccionados" @change="alternarTodos" />
              </th>
              <th>Apellido y nombre</th><th>DNI</th><th>Categoría</th>
              <th>Depende de</th><th>Situación</th><th>Estado</th>
              <th v-if="authStore.canModify"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="e in empleados" :key="e.id"
                :class="{ 'fila-vieja': !e.activo, 'sin-clasificar': !e.relacion || !e.situacion }">
              <td v-if="authStore.canModify">
                <input type="checkbox" :value="e.id" v-model="seleccion_emp[e.id]" />
              </td>
              <td><strong>{{ e.apellido }}, {{ e.nombre }}</strong></td>
              <td>{{ e.dni || '—' }}</td>
              <td>{{ e.categoria }}</td>
              <td>
                <span v-if="!e.relacion" class="badge badge-falta">falta marcar</span>
                <template v-else-if="e.relacion === 'propio'">MDF</template>
                <template v-else>
                  {{ e.subcontratista || 'subcontratista' }}
                  <span v-if="e.horas_pactadas_quincena" class="sub">
                    {{ e.horas_pactadas_quincena }} hs pactadas
                  </span>
                </template>
              </td>
              <td>
                <span v-if="!e.situacion" class="badge badge-falta">falta marcar</span>
                <span v-else :class="['badge', e.situacion === 'en_blanco' ? 'badge-listo' : 'badge-aviso']">
                  {{ labelSituacion(e.situacion) }}
                </span>
                <span v-if="e.fecha_blanco" class="sub">desde {{ formatFecha(e.fecha_blanco) }}</span>
              </td>
              <td>
                <span :class="['badge', e.activo ? 'badge-listo' : 'badge-falta']">
                  {{ e.activo ? 'activo' : (e.baja ? 'de baja' : 'inactivo') }}
                </span>
                <span v-if="e.baja" class="sub">el {{ formatFecha(e.baja.fecha) }}</span>
              </td>
              <td v-if="authStore.canModify">
                <button class="btn-chico" @click="abrirClasificar(e)">Clasificar</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Clasificar a una persona -->
    <div v-if="clasificando" class="modal-overlay" @click.self="clasificando = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>{{ clasificando.apellido }}, {{ clasificando.nombre }}</h3>
          <button @click="clasificando = null" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <div class="form-group">
            <label>¿De quién depende? *</label>
            <select v-model="formEmp.relacion">
              <option value="">Elegí una opción</option>
              <option value="propio">Empleado propio de MDF</option>
              <option value="subcontratista">Depende de un subcontratista</option>
            </select>
          </div>

          <div class="form-group" v-if="formEmp.relacion === 'subcontratista'">
            <label>¿De cuál subcontratista? *</label>
            <input type="text" v-model="formEmp.subcontratista" placeholder="Ej: Gómez SRL" />
            <small>Sin esto no se sabe contra qué certificado va su sueldo.</small>
          </div>

          <div class="form-group">
            <label>¿Cómo está registrada en MDF? *</label>
            <select v-model="formEmp.situacion">
              <option value="">Elegí una opción</option>
              <option value="en_blanco">En blanco</option>
              <option value="periodo_prueba">En período de prueba</option>
              <option value="no_registrado">No registrada</option>
            </select>
          </div>

          <div class="form-group" v-if="formEmp.situacion === 'en_blanco'">
            <label>¿Desde cuándo está en blanco?</label>
            <input type="date" v-model="formEmp.fecha_blanco" />
            <small>
              Solo si blanqueó hace poco. Si se carga, los días anteriores a esa fecha se liquidan como
              período de prueba — sirve para el que blanquea en el medio de una quincena.
              Vacío = siempre estuvo en blanco.
            </small>
          </div>

          <div class="form-group"
               v-if="formEmp.relacion === 'subcontratista' && formEmp.situacion === 'en_blanco'">
            <label>Horas pactadas por quincena *</label>
            <input type="number" v-model="formEmp.horas_pactadas_quincena" min="0" step="0.5" />
            <small>
              Las horas por las que MDF lo tiene registrado. <strong>Las cargas sociales salen de
              acá</strong>, no de las horas que marque la asistencia.
            </small>
          </div>

          <div class="resumen-regla" v-if="reglaDe(formEmp)">
            <strong>Cómo se va a liquidar:</strong> {{ reglaDe(formEmp) }}
          </div>

          <button class="btn-action" style="width:100%;" @click="guardarClasificacion" :disabled="guardando">
            <i class="fas fa-save"></i> Guardar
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
import { formatFecha, hoyArgentina } from "../utils/fechas.js";

const CATEGORIAS = ["ayudante", "medio oficial", "oficial", "oficial especializado", "capataz"];

export default {
  name: "ManoObraView",
  setup() {
    return { authStore: useAuthStore(), toast: useToast() };
  },
  data() {
    return {
      CATEGORIAS,
      solapa: "mapeo",
      solapas: [
        { id: "mapeo", texto: "🔗 Mapeo de obras" },
        { id: "importar", texto: "⬇️ Traer asistencia" },
        { id: "jornales", texto: "💵 Jornales" },
        { id: "parametros", texto: "📐 Cargas sociales" },
        { id: "empleados", texto: "🧑‍🔧 Empleados" },
      ],
      estado: null,
      mapeo: null,
      conexion: null,
      seleccion: {},
      jornales: [],
      parametros: [],
      empleados: [],
      filtroEmpleados: { q: "", categoria: "", activo: "true" },
      seleccion_emp: {},
      clasificando: null,
      formEmp: {},
      sinClasificar: 0,
      importar: { desde: "", hasta: "" },
      importando: false,
      guardando: false,
      resultado: null,
      nuevoJornal: { categoria: "oficial", monto: "", vigencia_desde: hoyArgentina() },
      nuevoParam: {
        cargas_sociales_pct: "",
        jornada_horas: 8,
        factor_extra_50: 1.5,
        factor_extra_100: 2,
        dia_sin_salida_paga_jornada: true,
        vigencia_desde: hoyArgentina(),
      },
    };
  },
  computed: {
    seleccionados() {
      return Object.entries(this.seleccion_emp).filter(([, v]) => v).map(([k]) => Number(k));
    },
    todosSeleccionados() {
      return this.empleados.length > 0 && this.seleccionados.length === this.empleados.length;
    },
  },
  methods: {
    formatFecha,
    formatMonto(v) {
      return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 });
    },
    // El backend manda el motivo en `message`; si no, algo genérico.
    aviso(e, porDefecto) {
      this.toast.error(e?.response?.data?.message || e?.response?.data?.error || porDefecto);
    },

    async cargarEstado() {
      try {
        this.estado = (await api.get("/mano-obra/estado")).data;
      } catch {
        this.estado = null;
      }
    },
    async cargarMapeo() {
      try {
        this.mapeo = (await api.get("/mano-obra/mapeo")).data;
        this.seleccion = {};
        for (const o of this.mapeo.origen || []) {
          this.seleccion[o.id] = o.mapeo?.obra_id ?? null;
        }
      } catch (e) {
        this.mapeo = null;
        this.aviso(e, "No se pudo leer el mapeo de obras.");
      }
    },
    async cargarConexion() {
      try {
        this.conexion = (await api.get("/mano-obra/conexion")).data;
      } catch {
        this.conexion = { ok: false, error: "No se pudo consultar la conexión." };
      }
    },
    async cargarJornales() {
      try {
        this.jornales = (await api.get("/mano-obra/jornales")).data;
      } catch {
        this.jornales = [];
      }
    },
    async cargarParametros() {
      try {
        this.parametros = (await api.get("/mano-obra/parametros")).data;
      } catch {
        this.parametros = [];
      }
    },
    labelSituacion(x) {
      return { en_blanco: "en blanco", periodo_prueba: "período de prueba", no_registrado: "no registrada" }[x] || x;
    },
    // El texto que explica, antes de guardar, qué va a pasar con esa persona.
    // Es la parte del sistema donde equivocarse sale caro: un recibo mal
    // emitido o cargas sin pagar.
    reglaDe(f) {
      if (!f.relacion || !f.situacion) return null;
      if (f.relacion === "propio") {
        return f.situacion === "en_blanco"
          ? "MDF paga el sueldo y las cargas. Genera recibo. A la obra le entra todo."
          : "MDF paga el sueldo. Sin cargas ni recibo. A la obra le entra el sueldo.";
      }
      if (f.situacion === "en_blanco") {
        return "El sueldo lo paga el subcontratista. MDF paga las cargas por las horas pactadas y emite el recibo. " +
               "A la obra le entran SOLO las cargas: el sueldo ya viene adentro del certificado.";
      }
      return "No se liquida acá: todo su costo va por el certificado del subcontratista.";
    },
    abrirClasificar(e) {
      this.clasificando = e;
      this.formEmp = {
        relacion: e.relacion || "",
        subcontratista: e.subcontratista || "",
        situacion: e.situacion || "",
        fecha_blanco: e.fecha_blanco || "",
        horas_pactadas_quincena: e.horas_pactadas_quincena || "",
      };
    },
    async guardarClasificacion() {
      this.guardando = true;
      try {
        await api.put(`/mano-obra/empleados/${this.clasificando.id}`, this.formEmp);
        this.toast.success("Listo");
        this.clasificando = null;
        await Promise.all([this.cargarEmpleados(), this.cargarSinClasificar()]);
      } catch (e) {
        this.toast.error(e.response?.data?.message || e.response?.data?.error || "No se pudo guardar");
      } finally {
        this.guardando = false;
      }
    },
    alternarTodos(ev) {
      const marcar = ev.target.checked;
      const nuevo = {};
      if (marcar) for (const e of this.empleados) nuevo[e.id] = true;
      this.seleccion_emp = nuevo;
    },
    async marcarLote(relacion, situacion) {
      this.guardando = true;
      try {
        const r = await api.post("/mano-obra/empleados/marcar-lote", {
          ids: this.seleccionados, relacion, situacion,
        });
        this.toast.success(`${r.data.actualizados} persona(s) marcadas`);
        this.seleccion_emp = {};
        await Promise.all([this.cargarEmpleados(), this.cargarSinClasificar()]);
      } catch (e) {
        this.toast.error(e.response?.data?.message || e.response?.data?.error || "No se pudo marcar");
      } finally {
        this.guardando = false;
      }
    },
    async cargarSinClasificar() {
      try {
        this.sinClasificar = (await api.get("/mano-obra/empleados/sin-clasificar")).data.cantidad;
      } catch {
        this.sinClasificar = 0;
      }
    },
    async cargarEmpleados() {
      const p = new URLSearchParams();
      if (this.filtroEmpleados.q) p.set("q", this.filtroEmpleados.q);
      if (this.filtroEmpleados.categoria) p.set("categoria", this.filtroEmpleados.categoria);
      if (this.filtroEmpleados.activo) p.set("activo", this.filtroEmpleados.activo);
      try {
        this.empleados = (await api.get(`/mano-obra/empleados?${p}`)).data;
      } catch {
        this.empleados = [];
      }
    },

    async guardarMapeo(o) {
      try {
        await api.post("/mano-obra/mapeo", {
          obra_id: this.seleccion[o.id],
          origen_obra_id: o.id,
          origen_obra_nombre: o.nombre,
        });
        this.toast.success(`"${o.nombre}" quedó mapeada.`);
        await Promise.all([this.cargarMapeo(), this.cargarEstado()]);
      } catch (e) {
        this.aviso(e, "No se pudo guardar el mapeo.");
      }
    },
    async borrarMapeo(o) {
      if (!confirm(`¿Quitar el mapeo de "${o.nombre}"? Las asistencias ya importadas no se borran.`)) return;
      try {
        const r = await api.delete(`/mano-obra/mapeo/${o.mapeo.id}`);
        this.toast.success(r.data?.mensaje || "Mapeo quitado.");
        await Promise.all([this.cargarMapeo(), this.cargarEstado()]);
      } catch (e) {
        this.aviso(e, "No se pudo quitar el mapeo.");
      }
    },

    async traer() {
      this.importando = true;
      this.resultado = null;
      try {
        const r = await api.post("/mano-obra/importar", {
          desde: this.importar.desde || null,
          hasta: this.importar.hasta || null,
        });
        this.resultado = r.data;
        this.toast.success("Asistencia traída.");
        await Promise.all([this.cargarEstado(), this.cargarEmpleados(), this.cargarSinClasificar()]);
      } catch (e) {
        this.aviso(e, "No se pudo traer la asistencia.");
      } finally {
        this.importando = false;
      }
    },

    async crearJornal() {
      this.guardando = true;
      try {
        await api.post("/mano-obra/jornales", { ...this.nuevoJornal, monto: Number(this.nuevoJornal.monto) });
        this.toast.success("Jornal cargado.");
        this.nuevoJornal.monto = "";
        await Promise.all([this.cargarJornales(), this.cargarEstado()]);
      } catch (e) {
        this.aviso(e, "No se pudo cargar el jornal.");
      } finally {
        this.guardando = false;
      }
    },
    async borrarJornal(j) {
      if (!confirm(`¿Borrar el jornal de ${j.categoria} vigente desde el ${formatFecha(j.vigencia_desde)}?`)) return;
      try {
        await api.delete(`/mano-obra/jornales/${j.id}`);
        this.toast.success("Jornal borrado.");
        await Promise.all([this.cargarJornales(), this.cargarEstado()]);
      } catch (e) {
        this.aviso(e, "No se pudo borrar el jornal.");
      }
    },

    async crearParametros() {
      this.guardando = true;
      try {
        await api.post("/mano-obra/parametros", this.nuevoParam);
        this.toast.success("Parámetros cargados.");
        await Promise.all([this.cargarParametros(), this.cargarEstado()]);
      } catch (e) {
        this.aviso(e, "No se pudieron cargar los parámetros.");
      } finally {
        this.guardando = false;
      }
    },
  },
  async mounted() {
    await Promise.all([
      this.cargarEstado(),
      this.cargarMapeo(),
      this.cargarConexion(),
      this.cargarJornales(),
      this.cargarParametros(),
      this.cargarEmpleados(),
      this.cargarSinClasificar(),
    ]);
  },
};
</script>

<style scoped>
/* Clasificación de empleados */
.aviso-clasificar { display: flex; justify-content: space-between; align-items: center; gap: 14px;
  flex-wrap: wrap; background: rgba(180,83,9,0.10); border-left: 4px solid #b45309;
  border-radius: 10px; padding: 12px 16px; margin-bottom: 14px; font-size: 0.9rem; color: #7c3d06; }
.reglas { margin: 6px 0 14px; padding-left: 20px; font-size: 0.85rem; color: var(--color-text-muted); line-height: 1.7; }
.banda-lote { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; background: #EEF0FB;
  border-radius: 8px; padding: 10px 14px; margin-bottom: 12px; font-size: 0.88rem; }
.btn-chico { border: none; border-radius: 6px; padding: 5px 12px; font-size: 0.8rem; cursor: pointer;
  font-weight: 600; background: rgba(var(--accent-rgb),0.12); color: var(--color-accent); }
.btn-chico:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-chico.btn-ok { background: rgba(21,128,61,0.14); color: #15803d; }
.btn-chico.btn-plano { background: rgba(90,96,128,0.12); color: var(--color-text-muted); }
tr.sin-clasificar td { background: rgba(180,83,9,0.05); }
.sub { display: block; font-size: 0.72rem; color: var(--color-text-muted); }
.badge-aviso { background: rgba(180,83,9,0.14); color: #b45309; }
.resumen-regla { background: #EEF0FB; border-radius: 8px; padding: 10px 12px; margin-bottom: 14px;
  font-size: 0.83rem; line-height: 1.5; color: var(--color-accent); }
.form-group small { display: block; margin-top: 4px; font-size: 0.78rem; color: var(--color-text-muted); line-height: 1.45; }
.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb),0.3); backdrop-filter: blur(3px);
  z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 470px; max-height: 88vh;
  overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb),0.2); }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 18px 20px;
  border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }

.ayuda { color: var(--color-text-muted); font-size: 0.9rem; margin: 6px 0 10px; }
.ayuda-chica { color: var(--color-text-muted); font-size: 0.82rem; margin: 8px 0; }
.chico { font-size: 0.8rem; color: var(--color-text-muted); }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; padding: 10px 0; }

.estado { border-radius: 8px; padding: 10px 12px; margin: 10px 0; font-size: 0.9rem; }
.estado-ok { background: #e8f5ec; color: #1c6b3a; }
.estado-falta { background: #fdf3e3; color: #8a5a12; }
.faltantes { margin: 4px 0 0 18px; }
.faltantes li { margin-bottom: 3px; }

.tarjetas { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-top: 12px; }
.tarjeta { background: var(--color-bg, var(--color-surface)); border-radius: 8px; padding: 10px 12px; text-align: center; }
.tarjeta .n { display: block; font-size: 1.35rem; font-weight: 700; color: #2a78d6; }
.tarjeta .l { font-size: 0.76rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--color-text-muted); }

.solapas { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
.solapa { border: 1px solid var(--color-border, #d8dbe6); background: #fff; border-radius: 8px;
          padding: 7px 12px; cursor: pointer; font-size: 0.88rem; }
.solapa.activa { background: #2a78d6; color: #fff; border-color: #2a78d6; }

.fila-form { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; margin: 10px 0 14px; }
.fila-form label { display: flex; flex-direction: column; font-size: 0.82rem; color: var(--color-text-muted); gap: 3px; }
.fila-form input, .fila-form select { padding: 6px 8px; border: 1px solid var(--color-border, #d8dbe6); border-radius: 6px; }
.fila-form label.check { flex-direction: row; align-items: center; gap: 6px; }
.fila-form-ancha label { min-width: 120px; }
.select-obra { padding: 5px 8px; border: 1px solid var(--color-border, #d8dbe6); border-radius: 6px; min-width: 180px; }

.btn-chico { padding: 4px 10px; font-size: 0.8rem; margin-right: 4px; }
.btn-action:disabled { opacity: 0.45; cursor: not-allowed; }
.monto { text-align: right; font-variant-numeric: tabular-nums; }
.fila-vieja { opacity: 0.55; }

.aviso { background: #fdf3e3; color: #8a5a12; padding: 10px 12px; border-radius: 8px; font-size: 0.9rem; }
.conexion { padding: 8px 12px; border-radius: 8px; font-size: 0.88rem; margin-bottom: 10px; }
.conexion-ok { background: #e8f5ec; color: #1c6b3a; }
.conexion-mal { background: #fdecec; color: #8a1f1f; }
.resultado { background: var(--color-bg, var(--color-surface)); border-radius: 8px; padding: 10px 12px; font-size: 0.88rem; }
.resultado > div { margin-bottom: 4px; }
</style>
