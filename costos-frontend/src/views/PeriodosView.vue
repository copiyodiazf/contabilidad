<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;">🔒 Cierre de períodos</div>
      <p class="ayuda">
        Cerrar un mes <strong>congela sus números</strong>: una vez cerrado, nadie puede cargar,
        editar ni borrar un gasto de ese mes. Se cierra cuando el mes ya se informó, para que el
        informe presentado y el sistema no dejen de coincidir.
        Reabrir se puede, pero queda registrado quién y por qué.
      </p>
      <p v-if="!authStore.isAdmin" class="aviso">
        <i class="fas fa-circle-info"></i>
        Solo un administrador puede cerrar o reabrir períodos. Podés ver el estado.
      </p>
    </div>

    <div class="card">
      <div class="card-title">Últimos 24 meses</div>
      <div v-if="cargando" style="color:var(--color-text-muted);">Cargando...</div>
      <div v-else class="grilla">
        <div v-for="m in meses" :key="`${m.anio}-${m.mes}`" :class="['mes', m.estado, { curso: m.es_mes_en_curso }]">
          <div class="mes-nombre">{{ m.nombre }}</div>

          <div v-if="m.estado === 'cerrado'" class="mes-estado cerrado">
            <i class="fas fa-lock"></i> Cerrado
          </div>
          <div v-else-if="m.es_mes_en_curso" class="mes-estado curso-txt">
            <i class="fas fa-hourglass-half"></i> En curso
          </div>
          <div v-else class="mes-estado abierto">
            <i class="fas fa-lock-open"></i> Abierto
          </div>

          <div v-if="m.cierre?.cerradoPor && m.estado === 'cerrado'" class="mes-quien">
            cerró {{ m.cierre.cerradoPor.nombre }}
          </div>
          <div v-if="m.cierre?.estado === 'abierto' && m.cierre?.reabiertoPor" class="mes-quien reabierto">
            reabierto por {{ m.cierre.reabiertoPor.nombre }}
          </div>

          <div v-if="authStore.isAdmin" class="mes-acciones">
            <button
              v-if="m.estado === 'abierto' && !m.es_mes_en_curso"
              @click="abrirCierre(m)"
              class="btn-mini btn-cerrar"
              :disabled="guardando"
            >Cerrar</button>
            <button
              v-if="m.estado === 'cerrado'"
              @click="abrirReapertura(m)"
              class="btn-mini btn-reabrir"
              :disabled="guardando"
            >Reabrir</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Confirmar cierre: primero se muestra QUÉ hay cargado en el mes -->
    <div v-if="cerrando" class="modal-overlay" @click.self="cerrando = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Cerrar {{ cerrando.nombre }}</h3>
          <button @click="cerrando = null" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <!-- Un mes vacío casi siempre significa que falta cargar algo, no que
               no hubo movimiento. Conviene verlo ANTES de congelarlo. -->
          <div v-if="contenido" class="contenido">
            <div class="contenido-titulo">Lo que hay cargado en este mes:</div>
            <ul>
              <li>{{ contenido.gastos }} gasto(s) de obra</li>
              <li>{{ contenido.gastos_administrativos }} gasto(s) administrativo(s)</li>
              <li>{{ contenido.certificados }} certificado(s)</li>
            </ul>
            <div v-if="contenido.total === 0" class="alerta-vacio">
              <i class="fas fa-triangle-exclamation"></i>
              Este mes no tiene <strong>nada</strong> cargado. Si hubo movimiento, cargalo antes de cerrar.
            </div>
          </div>

          <div class="form-group">
            <label>Observaciones (opcional)</label>
            <textarea v-model="observaciones" rows="2" placeholder="Ej: presentado el 12/09 junto con la DDJJ"></textarea>
          </div>

          <p class="ayuda-chica">
            Después de cerrar, nadie va a poder tocar los gastos de {{ cerrando.nombre }} hasta que
            un administrador lo reabra.
          </p>

          <button @click="confirmarCierre" class="btn-action" style="width:100%;" :disabled="guardando">
            <i class="fas fa-lock"></i> Cerrar {{ cerrando.nombre }}
          </button>
        </div>
      </div>
    </div>

    <!-- Reabrir: el motivo es obligatorio -->
    <div v-if="reabriendo" class="modal-overlay" @click.self="reabriendo = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Reabrir {{ reabriendo.nombre }}</h3>
          <button @click="reabriendo = null" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <p class="ayuda-chica" style="margin-top:0;">
            Este mes ya se informó. Reabrirlo permite volver a tocar sus números, así que
            <strong>queda registrado</strong> quién lo reabrió y por qué.
          </p>
          <div class="form-group">
            <label>¿Por qué se reabre? *</label>
            <textarea v-model="motivo" rows="3" placeholder="Ej: faltaba cargar la factura del corralón del 22/03"></textarea>
          </div>
          <button @click="confirmarReapertura" class="btn-action btn-reabrir-grande" style="width:100%;"
                  :disabled="guardando || motivo.trim().length < 5">
            <i class="fas fa-lock-open"></i> Reabrir {{ reabriendo.nombre }}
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

export default {
  name: "PeriodosView",
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      meses: [],
      cargando: true,
      guardando: false,
      cerrando: null,
      reabriendo: null,
      contenido: null,
      observaciones: "",
      motivo: "",
    };
  },
  methods: {
    async cargar() {
      this.cargando = true;
      try { this.meses = (await api.get("/periodos")).data; }
      catch { this.toast.error("No se pudieron cargar los períodos"); }
      finally { this.cargando = false; }
    },
    async abrirCierre(m) {
      this.cerrando = m;
      this.observaciones = "";
      this.contenido = null;
      try { this.contenido = (await api.get(`/periodos/${m.anio}/${m.mes}/contenido`)).data; }
      catch { /* si no se puede consultar, igual se puede cerrar */ }
    },
    abrirReapertura(m) { this.reabriendo = m; this.motivo = ""; },

    async confirmarCierre() {
      this.guardando = true;
      try {
        const r = await api.post("/periodos/cerrar", {
          anio: this.cerrando.anio, mes: this.cerrando.mes,
          observaciones: this.observaciones || undefined,
        });
        this.toast.success(r.data.message);
        this.cerrando = null;
        this.cargar();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo cerrar el período");
      } finally { this.guardando = false; }
    },
    async confirmarReapertura() {
      this.guardando = true;
      try {
        const r = await api.post("/periodos/reabrir", {
          anio: this.reabriendo.anio, mes: this.reabriendo.mes, motivo: this.motivo,
        });
        this.toast.success(r.data.message);
        this.reabriendo = null;
        this.cargar();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo reabrir el período");
      } finally { this.guardando = false; }
    },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.ayuda { margin: 10px 0 0; font-size: 0.88rem; color: var(--color-text-muted); line-height: 1.55; }
.ayuda-chica { font-size: 0.83rem; color: var(--color-text-muted); line-height: 1.5; }
.aviso { margin: 10px 0 0; font-size: 0.84rem; color: #b45309; background: rgba(180,83,9,0.09); padding: 8px 12px; border-radius: 8px; }

.grilla { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 10px; }
.mes { border: 1px solid var(--color-surface-2); border-radius: 10px; padding: 12px; background: #fff; }
.mes.cerrado { background: rgba(90,96,128,0.06); border-color: #c7cbdd; }
.mes.curso { border-color: #2a78d6; border-width: 2px; }
.mes-nombre { font-weight: 700; font-size: 0.92rem; color: var(--color-accent); margin-bottom: 6px; }
.mes-estado { font-size: 0.8rem; font-weight: 600; }
.mes-estado.cerrado { color: var(--color-text-muted); }
.mes-estado.abierto { color: #15803d; }
.mes-estado.curso-txt { color: #2a78d6; }
.mes-quien { font-size: 0.72rem; color: var(--color-text-muted); margin-top: 4px; }
.mes-quien.reabierto { color: #b45309; }
.mes-acciones { margin-top: 10px; }

.btn-mini { border: none; border-radius: 6px; padding: 5px 12px; font-size: 0.78rem; cursor: pointer; font-weight: 600; }
.btn-mini:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-cerrar { background: rgba(var(--accent-rgb),0.12); color: var(--color-accent); }
.btn-reabrir { background: rgba(180,83,9,0.12); color: #b45309; }
.btn-reabrir-grande { background: #b45309; }

.contenido { background: #EEF0FB; border-radius: 8px; padding: 12px 14px; margin-bottom: 14px; font-size: 0.88rem; }
.contenido-titulo { font-weight: 700; color: var(--color-accent); margin-bottom: 6px; }
.contenido ul { margin: 0; padding-left: 20px; line-height: 1.6; }
.alerta-vacio { margin-top: 10px; color: #b45309; background: rgba(180,83,9,0.10); padding: 8px 10px; border-radius: 6px; font-size: 0.84rem; }

.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb),0.3); backdrop-filter: blur(3px); z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 480px; max-height: 85vh; overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb),0.2); }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 18px 20px; border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
</style>
