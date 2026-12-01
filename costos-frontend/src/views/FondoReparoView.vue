<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;">🛡 Fondo de reparo y garantías</div>
      <p class="ayuda">
        De cada certificado el comitente retiene un porcentaje como garantía y lo devuelve en la
        recepción provisoria y en la definitiva. Mientras tanto es <strong>plata de la empresa</strong>
        en poder del comitente: un crédito que hasta ahora no estaba registrado en ningún lado.
      </p>
      <p class="ayuda">
        En las obras donde el fondo está <strong>sustituido por póliza</strong> no hay plata retenida
        y por lo tanto no hay activo: lo que hay es la prima —que es costo— y una vigencia que si se
        vence puede frenar el cobro de los certificados.
      </p>
      <!-- Esta pantalla es el control del crédito y no carga plata: la contadora de
           Falube buscaba acá cómo cargar una devolución que entró (21/10/2026). -->
      <div class="cargar-devolucion">
        <p class="ayuda" style="margin:0;">
          Cuando el comitente <strong>devuelve</strong> lo retenido, esa plata se carga en los ingresos de la obra:
          entra a la caja el día que se cobra.
        </p>
        <router-link v-if="authStore.canModify" :to="{ name: 'Ingresos', query: { alta: 'fondo_reparo' } }" class="btn-action">
          <i class="fas fa-plus"></i> Cargar un fondo de reparo que se cobró
        </router-link>
      </div>
    </div>

    <!-- ── Lo que hay que mirar hoy ── -->
    <div v-if="informe?.alertas?.length" class="card avisos">
      <div class="card-title" style="color:#b45309; margin-top:0;">⚠️ Para revisar</div>
      <ul><li v-for="(a, i) in informe.alertas" :key="i">{{ a }}</li></ul>
    </div>

    <template v-if="informe">
      <!-- ── El crédito de la empresa ── -->
      <div class="card" style="margin-bottom:14px;">
        <div class="card-title">El crédito de la empresa</div>
        <div class="cifras">
          <div class="cifra destacada">
            <span class="et">Activo por fondo de reparo</span>
            <strong>${{ fmt(informe.consolidado.activo) }}</strong>
            <span class="pie">solo las obras con retención</span>
          </div>
          <div class="cifra">
            <span class="et">Retenido acumulado</span>
            <strong>${{ fmt(informe.consolidado.retenido) }}</strong>
          </div>
          <div class="cifra">
            <span class="et">Ya devuelto</span>
            <strong>${{ fmt(informe.consolidado.devuelto) }}</strong>
          </div>
          <div class="cifra">
            <span class="et">Saldo cargado</span>
            <strong>${{ fmt(informe.consolidado.saldo) }}</strong>
            <span class="pie">incluye obras que no son activo</span>
          </div>
        </div>
        <p class="nota">{{ informe.nota }}</p>
        <p v-if="informe.consolidado.obras_sin_definir" class="nota alerta">
          Hay <strong>{{ informe.consolidado.obras_sin_definir }}</strong> obra(s) sin definir la
          modalidad. Hasta que se elija, su fondo de reparo no entra en el activo.
        </p>
      </div>

      <!-- ── Obra por obra ── -->
      <div class="card">
        <div class="card-title">Obra por obra</div>

        <div v-for="o in informe.obras" :key="o.obra.id" class="obra">
          <div class="obra-cab" @click="verDetalle(o.obra.id)">
            <div class="obra-izq">
              <span class="obra-nombre">{{ o.obra.nombre }}</span>
              <span :class="['chip', chipMod(o.fondo.modalidad)]">{{ o.fondo.modalidad_etiqueta }}</span>
              <span class="obra-flecha">{{ abierta === o.obra.id ? '▾' : '▸' }}</span>
            </div>
            <div class="obra-der">
              <span v-if="o.fondo.es_activo" class="activo">${{ fmt(o.fondo.activo) }}</span>
              <span v-else class="sin-activo">sin activo</span>
            </div>
          </div>

          <div class="obra-cifras">
            <span>Retenido <strong>${{ fmt(o.fondo.retenido) }}</strong></span>
            <span>Devuelto <strong>${{ fmt(o.fondo.devuelto) }}</strong></span>
            <span>Saldo <strong>${{ fmt(o.fondo.saldo) }}</strong></span>
            <span v-if="o.polizas.length">{{ o.polizas.length }} póliza(s)</span>
          </div>

          <!-- ── El detalle ── -->
          <div v-if="abierta === o.obra.id" class="detalle">
            <p v-if="cargandoDetalle" class="vacio">Trayendo el detalle…</p>
            <template v-else-if="detalle">
              <!-- Modalidad -->
              <div class="bloque">
                <div class="bloque-titulo">¿Cómo maneja el fondo de reparo esta obra?</div>
                <div class="fila-form">
                  <select v-model="formModalidad.modalidad">
                    <option v-for="m in detalle.modalidades" :key="m.id" :value="m.id">
                      {{ m.etiqueta }}
                    </option>
                  </select>
                  <label v-if="formModalidad.modalidad === 'retenido'">
                    % que retienen
                    <input type="number" v-model="formModalidad.fondo_reparo_pct"
                           step="0.01" min="0" max="100" style="width:90px;" />
                  </label>
                  <button class="btn-action btn-sm" @click="guardarModalidad(o.obra.id)" :disabled="cargando">
                    <i class="fas fa-save"></i> Guardar
                  </button>
                </div>
                <p class="ayuda-chica">{{ ayudaModalidad }}</p>
              </div>

              <!-- Lo que falta cargar -->
              <div v-if="detalle.certificados_sin_retencion.length" class="bloque">
                <div class="bloque-titulo">
                  Certificados sin la retención cargada
                  <span class="pendiente">falta registrar ${{ fmt(detalle.pendiente_de_cargar) }}</span>
                </div>
                <p class="ayuda-chica">
                  El {{ detalle.obra.fondo_reparo_pct }}% se calcula sobre el <strong>bruto</strong>
                  certificado, no sobre el neto que entra: el neto ya viene con las retenciones
                  aplicadas y daría un fondo más chico que el real.
                </p>
                <div class="tabla-scroll">
                  <table class="tabla">
                    <thead>
                      <tr>
                        <th>Certificado</th><th>Presentado</th><th class="der">Base</th>
                        <th class="der">Retención</th><th></th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="c in detalle.certificados_sin_retencion" :key="c.certificado_id">
                        <td>{{ c.numero }}</td>
                        <td>{{ formatFecha(c.fecha_presentacion) }}</td>
                        <td class="der">
                          ${{ fmt(c.base) }}
                          <small class="unidad">{{ c.base_usada }}</small>
                        </td>
                        <td class="der"><strong>${{ fmt(c.retencion_sugerida) }}</strong></td>
                        <td>
                          <button class="btn-action btn-sm" :disabled="cargando"
                                  @click="cargarRetencion(o.obra.id, c)">
                            Registrar
                          </button>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <!-- Movimientos -->
              <div class="bloque">
                <div class="bloque-titulo">
                  Movimientos
                  <button class="btn-action btn-sm btn-info" @click="abrirMovimiento(o.obra.id)">
                    <i class="fas fa-plus"></i> Devolución o ajuste
                  </button>
                </div>
                <div class="tabla-scroll">
                  <table class="tabla">
                    <thead>
                      <tr><th>Fecha</th><th>Tipo</th><th>Detalle</th><th class="der">Importe</th><th></th></tr>
                    </thead>
                    <tbody>
                      <tr v-for="m in detalle.movimientos" :key="m.id">
                        <td>{{ formatFecha(m.fecha) }}</td>
                        <td><span :class="['chip-mov', m.tipo]">{{ etiquetaTipo(m.tipo) }}</span></td>
                        <td>
                          {{ m.descripcion || '—' }}
                          <small v-if="m.motivo_devolucion" class="unidad">
                            {{ etiquetaMotivo(m.motivo_devolucion) }}
                          </small>
                        </td>
                        <td class="der" :class="m.tipo === 'devolucion' ? 'entra' : 'sale'">
                          ${{ fmt(m.importe) }}
                        </td>
                        <td>
                          <button class="btn-icono" title="Eliminar" @click="borrarMovimiento(m, o.obra.id)">
                            <i class="fas fa-trash"></i>
                          </button>
                        </td>
                      </tr>
                      <tr v-if="!detalle.movimientos.length">
                        <td colspan="5" class="vacio">Todavía no hay movimientos cargados.</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <!-- Pólizas -->
              <div class="bloque">
                <div class="bloque-titulo">
                  Pólizas de garantía
                  <button class="btn-action btn-sm btn-info" @click="abrirPoliza(o.obra.id)">
                    <i class="fas fa-plus"></i> Nueva póliza
                  </button>
                </div>
                <div class="tabla-scroll">
                  <table class="tabla">
                    <thead>
                      <tr>
                        <th>Tipo</th><th>Aseguradora</th><th>N°</th><th class="der">Asegurado</th>
                        <th class="der">Prima</th><th>Vence</th><th></th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="p in detalle.polizas" :key="p.id">
                        <td>{{ etiquetaTipoPoliza(p.tipo) }}</td>
                        <td>{{ p.aseguradora }}</td>
                        <td>{{ p.numero }}</td>
                        <td class="der">${{ fmt(p.monto_asegurado) }}</td>
                        <td class="der">{{ p.prima === null ? '—' : '$' + fmt(p.prima) }}</td>
                        <td>
                          {{ p.fecha_vencimiento ? formatFecha(p.fecha_vencimiento) : '—' }}
                          <small v-if="p.alerta" class="alerta-poliza">{{ p.alerta }}</small>
                        </td>
                        <td>
                          <button class="btn-icono" title="Eliminar" @click="borrarPoliza(p, o.obra.id)">
                            <i class="fas fa-trash"></i>
                          </button>
                        </td>
                      </tr>
                      <tr v-if="!detalle.polizas.length">
                        <td colspan="7" class="vacio">No hay pólizas cargadas para esta obra.</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </template>
          </div>
        </div>

        <p v-if="!informe.obras.length" class="vacio">
          Ninguna obra tiene fondo de reparo configurado todavía. Abrí una obra y elegí su modalidad.
        </p>
      </div>
    </template>

    <!-- ═══ Modal movimiento ═══ -->
    <div v-if="modalMov" class="modal-overlay" @click.self="modalMov = false">
      <div class="modal-box" style="max-width:460px;">
        <div class="modal-header">
          <h3>Movimiento del fondo de reparo</h3>
          <button @click="modalMov = false" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <div class="form-group">
            <label>¿Qué pasó? *</label>
            <select v-model="formMov.tipo">
              <option value="devolucion">Devolvieron plata del fondo</option>
              <option value="retencion">Retuvieron (sin certificado asociado)</option>
              <option value="ajuste">Ajuste — corregir una carga anterior</option>
            </select>
          </div>
          <div v-if="formMov.tipo === 'devolucion'" class="form-group">
            <label>¿En qué instancia? *</label>
            <select v-model="formMov.motivo_devolucion">
              <option value="recepcion_provisoria">Recepción provisoria</option>
              <option value="recepcion_definitiva">Recepción definitiva</option>
              <option value="otro">Otro</option>
            </select>
          </div>
          <div class="fila">
            <div class="form-group">
              <label>Fecha *</label>
              <input type="date" v-model="formMov.fecha" />
            </div>
            <div class="form-group">
              <label>Importe *</label>
              <input type="number" v-model="formMov.importe" step="0.01" min="0" />
            </div>
          </div>
          <div class="form-group">
            <label>Detalle {{ formMov.tipo === 'ajuste' ? '*' : '' }}</label>
            <input type="text" v-model="formMov.descripcion"
                   :placeholder="formMov.tipo === 'ajuste' ? 'Qué se está corrigiendo y por qué' : 'Opcional'" />
          </div>
          <button class="btn-action" style="width:100%;" @click="guardarMovimiento" :disabled="cargando">
            <i class="fas fa-save"></i> Registrar
          </button>
        </div>
      </div>
    </div>

    <!-- ═══ Modal póliza ═══ -->
    <div v-if="modalPol" class="modal-overlay" @click.self="modalPol = false">
      <div class="modal-box" style="max-width:520px;">
        <div class="modal-header">
          <h3>Nueva póliza de garantía</h3>
          <button @click="modalPol = false" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <div class="form-group">
            <label>¿Qué garantiza? *</label>
            <select v-model="formPol.tipo">
              <option value="fondo_reparo">Sustituye el fondo de reparo</option>
              <option value="anticipo_financiero">El anticipo financiero</option>
              <option value="cumplimiento_contrato">El cumplimiento del contrato</option>
              <option value="otra">Otra</option>
            </select>
          </div>
          <div class="fila">
            <div class="form-group">
              <label>Aseguradora *</label>
              <input type="text" v-model="formPol.aseguradora" />
            </div>
            <div class="form-group">
              <label>N° de póliza *</label>
              <input type="text" v-model="formPol.numero" />
            </div>
          </div>
          <div class="fila">
            <div class="form-group">
              <label>Monto asegurado *</label>
              <input type="number" v-model="formPol.monto_asegurado" step="0.01" min="0" />
            </div>
            <div class="form-group">
              <label>Prima</label>
              <input type="number" v-model="formPol.prima" step="0.01" min="0" />
              <small>Lo que cuesta la póliza: es gasto de la obra.</small>
            </div>
          </div>
          <div class="fila">
            <div class="form-group">
              <label>Emisión *</label>
              <input type="date" v-model="formPol.fecha_emision" />
            </div>
            <div class="form-group">
              <label>Vencimiento</label>
              <input type="date" v-model="formPol.fecha_vencimiento" />
              <small>Sin esto el sistema no puede avisar cuándo vence.</small>
            </div>
          </div>
          <button class="btn-action" style="width:100%;" @click="guardarPoliza" :disabled="cargando">
            <i class="fas fa-save"></i> Registrar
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

export default {
  name: "FondoReparoView",
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() {
    return {
      informe: null,
      abierta: null,
      detalle: null,
      cargandoDetalle: false,
      cargando: false,
      formModalidad: { modalidad: "sin_definir", fondo_reparo_pct: 0 },
      modalMov: false,
      modalPol: false,
      formMov: {},
      formPol: {},
      obraDelModal: null,
    };
  },
  computed: {
    ayudaModalidad() {
      const m = (this.detalle?.modalidades || []).find((x) => x.id === this.formModalidad.modalidad);
      return m?.ayuda || "";
    },
  },
  methods: {
    formatFecha,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    chipMod(m) {
      return { retenido: "activo", poliza: "poliza", no_aplica: "neutro" }[m] || "sin-definir";
    },
    etiquetaTipo(t) {
      return { retencion: "Retención", devolucion: "Devolución", ajuste: "Ajuste" }[t] || t;
    },
    etiquetaMotivo(m) {
      return {
        recepcion_provisoria: "Recepción provisoria",
        recepcion_definitiva: "Recepción definitiva",
        otro: "Otro",
      }[m] || m;
    },
    etiquetaTipoPoliza(t) {
      return {
        fondo_reparo: "Fondo de reparo",
        anticipo_financiero: "Anticipo financiero",
        cumplimiento_contrato: "Cumplimiento de contrato",
        otra: "Otra",
      }[t] || t;
    },

    async cargarInforme() {
      try {
        this.informe = (await api.get("/fondo-reparo")).data;
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo armar el informe");
      }
    },
    async verDetalle(obraId) {
      if (this.abierta === obraId) { this.abierta = null; this.detalle = null; return; }
      this.abierta = obraId;
      await this.cargarDetalle(obraId);
    },
    async cargarDetalle(obraId) {
      this.cargandoDetalle = true;
      try {
        this.detalle = (await api.get(`/fondo-reparo/${obraId}`)).data;
        this.formModalidad = {
          modalidad: this.detalle.obra.fondo_reparo_modalidad,
          fondo_reparo_pct: this.detalle.obra.fondo_reparo_pct,
        };
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo traer el detalle");
        this.abierta = null;
      } finally { this.cargandoDetalle = false; }
    },
    async refrescar(obraId) {
      await Promise.all([this.cargarInforme(), this.cargarDetalle(obraId)]);
    },

    async guardarModalidad(obraId) {
      this.cargando = true;
      try {
        await api.put(`/fondo-reparo/${obraId}/modalidad`, this.formModalidad);
        this.toast.success("Modalidad guardada");
        await this.refrescar(obraId);
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo guardar");
      } finally { this.cargando = false; }
    },

    async cargarRetencion(obraId, c) {
      this.cargando = true;
      try {
        await api.post("/fondo-reparo/movimientos", {
          obra_id: obraId, tipo: "retencion", certificado_id: c.certificado_id,
          fecha: c.fecha_presentacion, importe: c.retencion_sugerida,
          descripcion: `${c.porcentaje}% del certificado ${c.numero}`,
        });
        this.toast.success(`Retención del certificado ${c.numero} registrada`);
        await this.refrescar(obraId);
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo registrar");
      } finally { this.cargando = false; }
    },

    abrirMovimiento(obraId) {
      this.obraDelModal = obraId;
      this.modalMov = true;
      this.formMov = {
        tipo: "devolucion", motivo_devolucion: "recepcion_provisoria",
        fecha: hoyArgentina(), importe: "", descripcion: "",
      };
    },
    async guardarMovimiento() {
      this.cargando = true;
      try {
        await api.post("/fondo-reparo/movimientos", { obra_id: this.obraDelModal, ...this.formMov });
        this.toast.success("Movimiento registrado");
        this.modalMov = false;
        await this.refrescar(this.obraDelModal);
      } catch (e) {
        this.toast.error(e.response?.data?.error || e.response?.data?.message || "No se pudo registrar");
      } finally { this.cargando = false; }
    },
    async borrarMovimiento(m, obraId) {
      if (!confirm(`¿Eliminar el movimiento de $${this.fmt(m.importe)}?`)) return;
      try {
        await api.delete(`/fondo-reparo/movimientos/${m.id}`);
        this.toast.success("Eliminado");
        await this.refrescar(obraId);
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo eliminar");
      }
    },

    abrirPoliza(obraId) {
      this.obraDelModal = obraId;
      this.modalPol = true;
      this.formPol = {
        tipo: "fondo_reparo", aseguradora: "", numero: "", monto_asegurado: "",
        prima: "", fecha_emision: hoyArgentina(), fecha_vencimiento: "",
      };
    },
    async guardarPoliza() {
      this.cargando = true;
      try {
        await api.post("/fondo-reparo/polizas", { obra_id: this.obraDelModal, ...this.formPol });
        this.toast.success("Póliza registrada");
        this.modalPol = false;
        await this.refrescar(this.obraDelModal);
      } catch (e) {
        this.toast.error(e.response?.data?.error || e.response?.data?.message || "No se pudo registrar");
      } finally { this.cargando = false; }
    },
    async borrarPoliza(p, obraId) {
      if (!confirm(`¿Eliminar la póliza ${p.numero}?`)) return;
      try {
        await api.delete(`/fondo-reparo/polizas/${p.id}`);
        this.toast.success("Eliminada");
        await this.refrescar(obraId);
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo eliminar");
      }
    },
  },
  mounted() { this.cargarInforme(); },
};
</script>

<style scoped>
.cargar-devolucion { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--color-border, #e5e7eb); }
.cargar-devolucion .btn-action { text-decoration: none; white-space: nowrap; }
.ayuda { margin: 10px 0 0; font-size: 0.88rem; color: var(--color-text-muted); line-height: 1.55; }
.ayuda-chica { margin: 8px 0 0; font-size: 0.82rem; color: var(--color-text-muted); line-height: 1.5; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; padding: 10px 0; }
.der { text-align: right; }
.sale { color: #eb6834; }
.entra { color: #2a78d6; }

.avisos { margin-bottom: 14px; border-left: 4px solid #f59e0b; }
.avisos ul { margin: 6px 0 0 18px; font-size: 0.88rem; line-height: 1.6; }

.cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
.cifra {
  padding: 12px; border: 1px solid var(--color-border); border-radius: 8px;
  display: flex; flex-direction: column; gap: 3px;
}
.cifra.destacada { background: #eaf3fd; border-color: #2a78d6; }
.cifra .et { font-size: 0.78rem; text-transform: uppercase; color: #666; }
.cifra strong { font-size: 1.15rem; }
.cifra .pie { font-size: 0.76rem; color: #888; }
.nota {
  margin: 12px 0 0; font-size: 0.84rem; color: var(--color-text-muted); line-height: 1.5;
  border-top: 1px dashed var(--color-border); padding-top: 10px;
}
.nota.alerta { color: #b45309; border-top: none; padding-top: 0; }

.obra { padding: 14px 0; border-bottom: 1px solid var(--color-border); }
.obra:last-child { border-bottom: none; }
.obra-cab { display: flex; justify-content: space-between; align-items: center; cursor: pointer; gap: 10px; }
.obra-izq { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.obra-nombre { font-weight: 600; }
.obra-flecha { color: var(--color-text-muted); }
.activo { font-weight: 600; color: #1c5ba8; }
.sin-activo { font-size: 0.82rem; color: var(--color-text-muted); }

.chip { padding: 2px 9px; border-radius: 999px; font-size: 0.75rem; }
.chip.activo { background: #eaf3fd; color: #1c5ba8; }
.chip.poliza { background: #f0eafd; color: #5b2ea8; }
.chip.neutro { background: #eee; color: #555; }
.chip.sin-definir { background: #fef3c7; color: #92400e; }

.obra-cifras { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 8px; font-size: 0.85rem; }

.detalle { margin-top: 12px; }
.bloque {
  margin-top: 12px; padding: 12px;
  background: var(--color-surface-alt, #fafafa); border-radius: 8px;
}
.bloque-titulo {
  font-weight: 600; font-size: 0.9rem; margin-bottom: 8px;
  display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;
}
.pendiente { font-weight: 400; font-size: 0.82rem; color: #b45309; }

.fila-form { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
.fila-form label { display: flex; gap: 6px; align-items: center; font-size: 0.85rem; }

.tabla-scroll { overflow-x: auto; }
.tabla { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
.tabla th, .tabla td { padding: 7px 9px; border-bottom: 1px solid var(--color-border); text-align: left; }
.tabla th { font-size: 0.78rem; text-transform: uppercase; color: #666; }
.unidad { display: block; font-size: 0.72rem; color: #888; }
.alerta-poliza { display: block; font-size: 0.74rem; color: #b5471c; line-height: 1.4; margin-top: 2px; }

.chip-mov { padding: 2px 8px; border-radius: 999px; font-size: 0.75rem; }
.chip-mov.retencion { background: #eaf3fd; color: #1c5ba8; }
.chip-mov.devolucion { background: #eafdf0; color: #1a7f4b; }
.chip-mov.ajuste { background: #fef3c7; color: #92400e; }

.btn-sm { padding: 5px 12px; font-size: 0.82rem; }
.btn-icono {
  background: none; border: none; cursor: pointer;
  color: var(--color-text-muted); padding: 4px 6px;
}
.btn-icono:hover { color: #eb6834; }
</style>
