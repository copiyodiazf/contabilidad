<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;">🏗 Obra en curso</div>
      <p class="ayuda">
        Lo que la empresa <strong>ejecutó</strong> contra lo que <strong>facturó</strong>, obra por obra.
        El avance lo trae el sistema de certificaciones; el costo sale de acá.
        Es el informe que pide la <strong>RT 54</strong> para reconocer el ingreso por grado de avance
        en vez de por lo certificado.
      </p>
    </div>

    <div class="solapas">
      <button v-for="s in solapas" :key="s.id"
              :class="['solapa', { activa: solapa === s.id }]"
              @click="solapa = s.id">{{ s.texto }}</button>
    </div>

    <!-- ═══════════ EL INFORME ═══════════ -->
    <template v-if="solapa === 'informe'">
      <!-- Si no se puede informar, se dice qué falta en vez de mostrar ceros -->
      <div v-if="estado && !estado.puedeInformar" class="card avisos">
        <div class="card-title" style="color:#b45309; margin-top:0;">
          ⚠️ Todavía no se puede armar el informe
        </div>
        <ul><li v-for="(f, i) in estado.faltantes" :key="i">{{ f }}</li></ul>
        <button v-if="estado.conexion?.ok" class="btn-action btn-info" style="margin-top:10px;"
                @click="solapa = 'mapeo'">
          <i class="fas fa-link"></i> Ir a mapear las obras
        </button>
      </div>

      <div class="card" style="margin-bottom:14px;">
        <div class="fila-form">
          <label>
            Hasta la fecha
            <input type="date" v-model="hasta" @change="cargarInforme" />
          </label>
          <button class="btn-action btn-info" @click="cargarInforme" :disabled="cargando">
            <i class="fas fa-rotate"></i> Actualizar
          </button>
          <span class="ayuda-inline">
            En blanco toma todo. Poné el cierre del período para el informe del contador.
          </span>
        </div>
      </div>

      <div v-if="informe?.advertencias?.length" class="card avisos">
        <div class="card-title" style="color:#b45309; margin-top:0;">⚠️ Obras que no se pudieron traer</div>
        <ul><li v-for="(a, i) in informe.advertencias" :key="i">{{ a }}</li></ul>
      </div>

      <template v-if="informe && informe.obras.length">
        <!-- ── La posición de la empresa ── -->
        <div class="card" style="margin-bottom:14px;">
          <div class="card-title">La posición de la empresa</div>
          <div class="posiciones">
            <div class="pos activo">
              <span class="et">Derechos a facturar</span>
              <strong>${{ fmt(informe.consolidado.derechos_a_facturar) }}</strong>
              <span class="pie">ACTIVO — trabajo hecho que todavía no se certificó</span>
            </div>
            <div class="pos pasivo">
              <span class="et">Cobrado por adelantado</span>
              <strong>${{ fmt(informe.consolidado.cobrado_por_adelantado) }}</strong>
              <span class="pie">PASIVO — certificado por encima de lo ejecutado</span>
            </div>
          </div>
          <!-- Esta nota existe porque el reflejo natural es restarlas. -->
          <p class="nota-neteo">
            Los dos números <strong>no se restan entre sí</strong>: son un activo y un pasivo, y en el
            balance van en renglones distintos. Netearlos escondería las dos posiciones.
          </p>
        </div>

        <!-- ── Los cuatro números ── -->
        <div class="card" style="margin-bottom:14px;">
          <div class="card-title">El total de las obras en curso</div>
          <div class="cifras">
            <div class="cifra">
              <span class="et">Precio de contrato</span>
              <strong>${{ fmt(informe.consolidado.precio_contrato) }}</strong>
            </div>
            <div class="cifra">
              <span class="et">Ingreso ganado</span>
              <strong>${{ fmt(informe.consolidado.ingreso_ganado) }}</strong>
              <span class="pie">{{ informe.consolidado.avance_porcentaje }}% de avance</span>
            </div>
            <div class="cifra">
              <span class="et">Certificado</span>
              <strong>${{ fmt(informe.consolidado.facturado) }}</strong>
            </div>
            <div class="cifra">
              <span class="et">Costo incurrido</span>
              <strong>${{ fmt(informe.consolidado.costo_incurrido) }}</strong>
            </div>
            <div class="cifra destacada" :class="{ rojo: informe.consolidado.margen_a_la_fecha < 0 }">
              <span class="et">Margen a la fecha</span>
              <strong>${{ fmt(informe.consolidado.margen_a_la_fecha) }}</strong>
              <span class="pie">ganado − gastado</span>
            </div>
          </div>
        </div>

        <!-- ── Obra por obra ── -->
        <div class="card">
          <div class="card-title">Obra por obra</div>
          <div v-for="o in informe.obras" :key="o.obra.id" class="obra">
            <div class="obra-cab" @click="verDetalle(o.obra.id)">
              <div class="obra-izq">
                <span class="obra-nombre">{{ o.obra.nombre }}</span>
                <span class="obra-flecha">{{ detalleDe === o.obra.id ? '▾' : '▸' }}</span>
              </div>
              <div class="obra-der">
                <span :class="['chip', chipClase(o.posicion.tipo)]">
                  {{ o.posicion.etiqueta }}
                  <template v-if="o.posicion.tipo !== 'sin_desfasaje'">
                    ${{ fmt(Math.abs(o.posicion.diferencia)) }}
                  </template>
                </span>
              </div>
            </div>

            <div class="barra">
              <div class="barra-llena" :style="{ width: Math.min(100, o.contrato.avance_porcentaje) + '%' }"></div>
              <div class="barra-cert" :style="{ width: Math.min(100, pctCert(o)) + '%' }"></div>
            </div>
            <div class="barra-pie">
              <span>Ejecutado {{ o.contrato.avance_porcentaje }}%</span>
              <span>Certificado {{ pctCert(o) }}%</span>
            </div>

            <div class="obra-cifras">
              <span>Contrato <strong>${{ fmt(o.contrato.precio) }}</strong></span>
              <span>Ganado <strong>${{ fmt(o.ingreso_ganado) }}</strong></span>
              <span>Certificado <strong>${{ fmt(o.facturado) }}</strong></span>
              <span>Costo <strong>${{ fmt(o.costo_incurrido) }}</strong></span>
              <span :class="{ rojo: o.margen.a_la_fecha < 0 }">
                Margen <strong>${{ fmt(o.margen.a_la_fecha) }}</strong>
                <template v-if="o.margen.porcentaje !== null">({{ o.margen.porcentaje }}%)</template>
              </span>
            </div>

            <ul v-if="o.advertencias.length" class="obra-avisos">
              <li v-for="(a, i) in o.advertencias" :key="i">{{ a }}</li>
            </ul>

            <!-- ── El detalle, ítem por ítem ── -->
            <div v-if="detalleDe === o.obra.id" class="detalle">
              <p v-if="cargandoDetalle" class="vacio">Trayendo el detalle…</p>
              <template v-else-if="detalle">
                <div class="tabla-scroll">
                  <table class="tabla">
                    <thead>
                      <tr>
                        <th>Ítem</th><th>Descripción</th><th class="der">Contrato</th>
                        <th class="der">Ejecutado</th><th class="der">Certificado</th><th class="der">Diferencia</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="it in detalle.items" :key="it.pliego_item_id">
                        <td>
                          {{ it.numero_item }}
                          <span v-if="it.origen !== 'original'" class="marca-origen">{{ it.origen }}</span>
                        </td>
                        <td>
                          {{ it.descripcion }}
                          <small class="unidad">
                            {{ it.cantidad_reconocida }} / {{ it.cantidad_pliego }} {{ it.unidad }}
                          </small>
                        </td>
                        <td class="der">${{ fmt(it.precio_contrato) }}</td>
                        <td class="der">
                          ${{ fmt(it.ejecutado_importe) }}
                          <small class="unidad">{{ it.avance_reconocido_porcentaje }}%</small>
                        </td>
                        <td class="der">
                          ${{ fmt(it.certificado_importe) }}
                          <small class="unidad">{{ it.certificado_porcentaje }}%</small>
                        </td>
                        <td class="der" :class="it.diferencia < 0 ? 'entra' : 'sale'">
                          ${{ fmt(it.diferencia) }}
                        </td>
                      </tr>
                      <tr v-if="!detalle.items.length">
                        <td colspan="6" class="vacio">Esta obra no tiene ítems cargados en el pliego.</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div class="desglose">
                  <span>Mano de obra <strong>${{ fmt(detalle.desglose_costos?.mano_obra) }}</strong></span>
                  <span>Materiales <strong>${{ fmt(detalle.desglose_costos?.materiales) }}</strong></span>
                  <span>Equipos <strong>${{ fmt(detalle.desglose_costos?.equipos) }}</strong></span>
                  <span>Gastos generales <strong>${{ fmt(detalle.desglose_costos?.gastos_generales) }}</strong></span>
                  <span v-if="detalle.desglose_costos?.administrativos">Administrativos de la obra <strong>${{ fmt(detalle.desglose_costos?.administrativos) }}</strong></span>
                  <span>Casa central (prorrateo) <strong>${{ fmt(detalle.admin_prorrateado) }}</strong></span>
                  <span v-if="detalle.depreciacion_bienes">Depreciación bienes <strong>${{ fmt(detalle.depreciacion_bienes) }}</strong></span>
                </div>

                <p v-if="detalle.alcance" class="alcance">{{ detalle.alcance }}</p>
              </template>
            </div>
          </div>
        </div>

        <p class="pie-informe">{{ informe.nota }}</p>
      </template>

      <div v-else-if="informe && estado?.puedeInformar" class="card">
        <p class="vacio">No hay obras mapeadas con datos para informar.</p>
      </div>
    </template>

    <!-- ═══════════ MAPEO ═══════════ -->
    <template v-if="solapa === 'mapeo'">
      <div class="card" style="margin-bottom:14px;">
        <div class="card-title" style="margin-top:0;">🔗 Qué obra de certificaciones es cuál de acá</div>
        <p class="ayuda">
          Las dos bases tienen las obras cargadas por separado y con nombres que no siempre coinciden.
          El mapeo dice cuál es cuál: sin él, este sistema no sabe de dónde traer el avance.
        </p>
        <p v-if="estado?.conexion" :class="['conexion', estado.conexion.ok ? 'ok' : 'mal']">
          <template v-if="estado.conexion.ok">
            ✅ Conectado con certificaciones ({{ estado.conexion.obras }} obras) — {{ estado.conexion.url }}
          </template>
          <template v-else>❌ {{ estado.conexion.mensaje }}</template>
        </p>
      </div>

      <div class="card" v-if="mapeo">
        <div class="tabla-scroll">
          <table class="tabla">
            <thead>
              <tr>
                <th>Obra en certificaciones</th><th>Repartición</th>
                <th>Obra en este sistema</th><th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="o in mapeo.origen" :key="o.id">
                <td><strong>{{ o.nombre }}</strong></td>
                <td>{{ o.reparticion || '—' }}</td>
                <td>
                  <select v-model="seleccion[o.id]">
                    <option value="">— sin mapear —</option>
                    <option v-for="d in mapeo.obras" :key="d.id" :value="d.id">{{ d.nombre }}</option>
                  </select>
                </td>
                <td>
                  <button class="btn-action btn-sm"
                          :disabled="cargando || !seleccion[o.id] || seleccion[o.id] === o.mapeo?.obra_id"
                          @click="guardarMapeo(o)">
                    <i class="fas fa-save"></i> Guardar
                  </button>
                </td>
              </tr>
              <tr v-if="!mapeo.origen.length">
                <td colspan="4" class="vacio">El sistema de certificaciones no tiene obras cargadas.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div class="card" v-else>
        <p class="vacio">{{ errorMapeo || "Trayendo las obras de certificaciones…" }}</p>
      </div>
    </template>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";

export default {
  name: "ObraEnCursoView",
  setup() { return { toast: useToast() }; },
  data() {
    return {
      solapa: "informe",
      solapas: [
        { id: "informe", texto: "📊 El informe" },
        { id: "mapeo", texto: "🔗 Mapeo de obras" },
      ],
      hasta: "",
      estado: null,
      informe: null,
      detalleDe: null,
      detalle: null,
      cargandoDetalle: false,
      mapeo: null,
      errorMapeo: "",
      seleccion: {},
      cargando: false,
    };
  },
  methods: {
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    chipClase(t) {
      return { derechos_a_facturar: "activo", cobrado_por_adelantado: "pasivo" }[t] || "neutro";
    },
    // El % certificado se calcula sobre el contrato, igual que el ejecutado, para
    // que las dos barras se puedan comparar a ojo.
    pctCert(o) {
      const p = Number(o.contrato?.precio) || 0;
      if (!p) return 0;
      return Math.round((Number(o.facturado) / p) * 1000) / 10;
    },

    async cargarEstado() {
      try {
        this.estado = (await api.get("/obra-en-curso/estado")).data;
      } catch { this.estado = null; }
    },
    async cargarInforme() {
      this.cargando = true;
      try {
        const q = this.hasta ? `?hasta=${this.hasta}` : "";
        this.informe = (await api.get(`/obra-en-curso${q}`)).data;
        // Si estaba abierto un detalle, se refresca con la misma fecha.
        if (this.detalleDe) await this.cargarDetalle(this.detalleDe);
      } catch (e) {
        this.informe = null;
        this.toast.error(e.response?.data?.error || "No se pudo armar el informe");
      } finally { this.cargando = false; }
    },
    async verDetalle(obraId) {
      if (this.detalleDe === obraId) { this.detalleDe = null; this.detalle = null; return; }
      this.detalleDe = obraId;
      await this.cargarDetalle(obraId);
    },
    async cargarDetalle(obraId) {
      this.cargandoDetalle = true;
      this.detalle = null;
      try {
        const q = this.hasta ? `?hasta=${this.hasta}` : "";
        this.detalle = (await api.get(`/obra-en-curso/${obraId}${q}`)).data;
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo traer el detalle");
        this.detalleDe = null;
      } finally { this.cargandoDetalle = false; }
    },

    async cargarMapeo() {
      try {
        const r = (await api.get("/obra-en-curso/mapeo")).data;
        this.mapeo = r;
        const sel = {};
        for (const o of r.origen) sel[o.id] = o.mapeo?.obra_id || "";
        this.seleccion = sel;
        this.errorMapeo = "";
      } catch (e) {
        this.mapeo = null;
        this.errorMapeo = e.response?.data?.error || "No se pudo conectar con el sistema de certificaciones.";
      }
    },
    async guardarMapeo(o) {
      this.cargando = true;
      try {
        await api.post("/obra-en-curso/mapeo", {
          origen_obra_id: o.id,
          obra_id: this.seleccion[o.id],
          origen_obra_nombre: o.nombre,
        });
        this.toast.success(`"${o.nombre}" quedó mapeada`);
        await Promise.all([this.cargarMapeo(), this.cargarEstado(), this.cargarInforme()]);
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo guardar el mapeo");
      } finally { this.cargando = false; }
    },
  },
  async mounted() {
    await this.cargarEstado();
    await Promise.all([this.cargarInforme(), this.cargarMapeo()]);
  },
};
</script>

<style scoped>
.ayuda { margin: 10px 0 0; font-size: 0.88rem; color: var(--color-text-muted); line-height: 1.55; }
.ayuda-inline { font-size: 0.82rem; color: var(--color-text-muted); }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; padding: 10px 0; }
.der { text-align: right; }
.rojo, .sale { color: #eb6834; }
.entra { color: #2a78d6; }

.solapas { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 14px; }
.solapa {
  padding: 8px 16px; border: 1px solid var(--color-border); background: var(--color-surface);
  border-radius: 8px 8px 0 0; cursor: pointer; font-size: 0.9rem; color: var(--color-text);
}
.solapa.activa { background: var(--color-primary, #2a78d6); color: #fff; border-color: transparent; }

.fila-form { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; }
.fila-form label { display: flex; gap: 8px; align-items: center; font-size: 0.9rem; }

.avisos { margin-bottom: 14px; border-left: 4px solid #f59e0b; }
.avisos ul { margin: 6px 0 0 18px; font-size: 0.88rem; line-height: 1.6; }

/* Activo y pasivo lado a lado, nunca sumados */
.posiciones { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
.pos { padding: 14px; border-radius: 10px; display: flex; flex-direction: column; gap: 4px; }
.pos.activo { background: #eaf3fd; border-left: 4px solid #2a78d6; }
.pos.pasivo { background: #fdf0ea; border-left: 4px solid #eb6834; }
.pos .et { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.4px; color: #555; }
.pos strong { font-size: 1.45rem; }
.pos .pie { font-size: 0.78rem; color: #666; }
.nota-neteo {
  margin: 12px 0 0; font-size: 0.84rem; color: var(--color-text-muted); line-height: 1.5;
  border-top: 1px dashed var(--color-border); padding-top: 10px;
}

.cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
.cifra {
  padding: 12px; border: 1px solid var(--color-border); border-radius: 8px;
  display: flex; flex-direction: column; gap: 3px;
}
.cifra.destacada { background: var(--color-surface-alt, #f7f7f9); }
.cifra .et { font-size: 0.78rem; text-transform: uppercase; color: #666; }
.cifra strong { font-size: 1.1rem; }
.cifra .pie { font-size: 0.76rem; color: #888; }

.obra { padding: 14px 0; border-bottom: 1px solid var(--color-border); }
.obra:last-child { border-bottom: none; }
.obra-cab { display: flex; justify-content: space-between; align-items: center; cursor: pointer; gap: 10px; }
.obra-izq { display: flex; align-items: center; gap: 8px; }
.obra-nombre { font-weight: 600; }
.obra-flecha { color: var(--color-text-muted); }
.chip { padding: 3px 10px; border-radius: 999px; font-size: 0.8rem; white-space: nowrap; }
.chip.activo { background: #eaf3fd; color: #1c5ba8; }
.chip.pasivo { background: #fdf0ea; color: #b5471c; }
.chip.neutro { background: #eee; color: #555; }

/* Dos barras superpuestas: lo ejecutado y, encima, lo certificado */
.barra { position: relative; height: 10px; background: #eee; border-radius: 5px; margin: 10px 0 4px; overflow: hidden; }
.barra-llena { position: absolute; inset: 0 auto 0 0; background: #9cc4ea; }
.barra-cert { position: absolute; top: 3px; bottom: 3px; left: 0; background: #2a78d6; border-radius: 3px; }
.barra-pie { display: flex; justify-content: space-between; font-size: 0.75rem; color: var(--color-text-muted); }

.obra-cifras { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 8px; font-size: 0.85rem; }
.obra-avisos { margin: 8px 0 0 18px; font-size: 0.82rem; color: #b45309; line-height: 1.5; }

.detalle { margin-top: 12px; padding: 12px; background: var(--color-surface-alt, #fafafa); border-radius: 8px; }
.tabla-scroll { overflow-x: auto; }
.tabla { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
.tabla th, .tabla td { padding: 7px 9px; border-bottom: 1px solid var(--color-border); text-align: left; }
.tabla th { font-size: 0.78rem; text-transform: uppercase; color: #666; }
.unidad { display: block; font-size: 0.72rem; color: #888; }
.marca-origen {
  font-size: 0.68rem; background: #fef3c7; color: #92400e; padding: 1px 6px;
  border-radius: 4px; margin-left: 4px;
}
.desglose { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 10px; font-size: 0.83rem; }
.alcance {
  margin: 10px 0 0; font-size: 0.8rem; color: var(--color-text-muted);
  line-height: 1.5; border-top: 1px dashed var(--color-border); padding-top: 8px;
}
.pie-informe { margin-top: 12px; font-size: 0.83rem; color: var(--color-text-muted); line-height: 1.55; }

.conexion { margin: 10px 0 0; font-size: 0.85rem; }
.conexion.ok { color: #1a7f4b; }
.conexion.mal { color: #b5471c; }
.btn-sm { padding: 5px 12px; font-size: 0.82rem; }
</style>
