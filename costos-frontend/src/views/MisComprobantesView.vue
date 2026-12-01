<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;">🔍 Cruce contra ARCA</div>
      <p class="ayuda">
        "Mis Comprobantes" es la lista de <strong>todas</strong> las facturas que tienen el CUIT de
        la empresa: la versión de los hechos según ARCA, no según lo que alguien se acordó de cargar.
      </p>
      <p class="ayuda">
        Bajás el Excel del portal de ARCA, lo subís acá, y el sistema te dice
        <strong>qué facturas existen allá y no están cargadas</strong>. Esa plata hoy no está en el
        costo de ninguna obra, y su IVA crédito fiscal se pierde si no se computa a tiempo.
      </p>
    </div>

    <div class="solapas">
      <button v-for="s in solapas" :key="s.id"
              :class="['solapa', { activa: solapa === s.id }]"
              @click="cambiar(s.id)">{{ s.texto }}</button>
    </div>

    <!-- ═══════════ CRUCE ═══════════ -->
    <template v-if="solapa === 'cruce'">
      <div class="card" style="margin-bottom:14px;">
        <div class="fila-form">
          <label>Desde <input type="date" v-model="desde" /></label>
          <label>Hasta <input type="date" v-model="hasta" /></label>
          <button class="btn-action" @click="cruzar" :disabled="cargando">
            <i class="fas fa-magnifying-glass"></i> Cruzar el período
          </button>
        </div>
        <p class="ayuda">
          El cruce <strong>propone, no guarda</strong>. Vos confirmás lo que está bien. Un cruce mal
          hecho que se guardara solo sería peor que no cruzar: el que revisa lo da por bueno.
        </p>
      </div>

      <template v-if="cruce">
        <!-- El número que justifica todo esto -->
        <div class="card hallazgo" style="margin-bottom:14px;"
             v-if="cruce.hallazgos?.facturas_sin_cargar">
          <div class="hallazgo-titulo">
            {{ cruce.hallazgos.facturas_sin_cargar }} factura(s) están en ARCA y no en el sistema
          </div>
          <div class="hallazgo-cifras">
            <div>
              <span class="et">Costo que falta registrar</span>
              <strong>${{ fmt(cruce.hallazgos.monto_sin_cargar) }}</strong>
            </div>
            <div>
              <span class="et">IVA crédito fiscal en riesgo</span>
              <strong>${{ fmt(cruce.hallazgos.iva_sin_computar) }}</strong>
            </div>
          </div>
        </div>

        <div class="card" style="margin-bottom:14px;">
          <div class="card-title">Resumen</div>
          <div class="cifras">
            <div class="cifra"><span class="et">Comprobantes</span><strong>{{ cruce.resumen.total }}</strong></div>
            <div class="cifra"><span class="et">Cruzados</span><strong>{{ cruce.resumen.cruzados }}</strong></div>
            <div class="cifra">
              <span class="et">Confianza alta</span>
              <strong class="verde">{{ cruce.resumen.alta }}</strong>
              <span class="pie">se pueden confirmar en bloque</span>
            </div>
            <div class="cifra" v-if="cruce.resumen.media + cruce.resumen.baja">
              <span class="et">Para revisar</span>
              <strong class="naranja">{{ cruce.resumen.media + cruce.resumen.baja }}</strong>
              <span class="pie">confianza media o baja</span>
            </div>
            <div class="cifra" v-if="cruce.resumen.con_diferencia">
              <span class="et">Con diferencia de importe</span>
              <strong class="rojo">{{ cruce.resumen.con_diferencia }}</strong>
            </div>
          </div>
        </div>

        <!-- Lo que NO está cargado -->
        <div class="card" style="margin-bottom:14px;" v-if="cruce.sin_gasto?.length">
          <div class="card-title">Están en ARCA y no en el sistema</div>
          <div class="tabla-scroll">
            <table class="tabla">
              <thead>
                <tr>
                  <th>Fecha</th><th>Comprobante</th><th>Proveedor</th>
                  <th class="der">Total</th><th class="der">IVA</th><th></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="f in cruce.sin_gasto" :key="f.comprobante_id">
                  <td>{{ formatFecha(f.fecha) }}</td>
                  <td>
                    {{ f.numero }}
                    <small>{{ f.tipo }}</small>
                  </td>
                  <td>
                    {{ f.razon_social || "—" }}
                    <small v-if="f.cuit">CUIT {{ f.cuit }}</small>
                  </td>
                  <td class="der"><strong>${{ fmt(f.importe_total) }}</strong></td>
                  <td class="der">{{ f.iva === null ? "—" : "$" + fmt(f.iva) }}</td>
                  <td>
                    <!-- El empate no se resuelve solo: hay que elegir a mano -->
                    <span v-if="f.empate?.length" class="empate" :title="f.motivo">
                      {{ f.empate.length }} gastos posibles
                    </span>
                    <button v-else class="btn-action btn-sm btn-secundario"
                            @click="marcar(f.comprobante_id, 'ignorado')">Ignorar</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Los cruces propuestos -->
        <div class="card" style="margin-bottom:14px;" v-if="cruce.cruces?.length">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
            <div class="card-title" style="margin:0;">Cruces propuestos</div>
            <div style="display:flex; gap:8px;">
              <button class="btn-action btn-info" @click="marcarTodos(true)">
                Marcar los de confianza alta
              </button>
              <button class="btn-action" @click="confirmar" :disabled="cargando || !seleccionados.length">
                <i class="fas fa-check"></i> Confirmar {{ seleccionados.length }}
              </button>
            </div>
          </div>

          <div class="tabla-scroll" style="margin-top:10px;">
            <table class="tabla">
              <thead>
                <tr>
                  <th style="width:34px;"></th>
                  <th>Comprobante de ARCA</th><th>Gasto del sistema</th>
                  <th class="der">Diferencia</th><th>Confianza</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="c in cruce.cruces" :key="c.comprobante_id"
                    :class="{ ojo: Math.abs(c.diferencia_importe) > 0.5 }">
                  <td><input type="checkbox" v-model="marcados[c.comprobante_id]" /></td>
                  <td>
                    <strong>{{ c.comprobante.numero }}</strong>
                    <small>{{ formatFecha(c.comprobante.fecha) }} · {{ c.comprobante.razon_social }}</small>
                    <small>${{ fmt(c.comprobante.importe_total) }}</small>
                  </td>
                  <td>
                    {{ c.gasto.descripcion }}
                    <small>
                      {{ formatFecha(c.gasto.fecha) }}
                      <template v-if="c.gasto.obra"> · {{ c.gasto.obra }}</template>
                      · ${{ fmt(c.gasto.monto_total) }}
                    </small>
                    <small class="motivo">{{ c.motivo }}</small>
                  </td>
                  <td class="der" :class="{ rojo: Math.abs(c.diferencia_importe) > 0.5 }">
                    {{ Math.abs(c.diferencia_importe) > 0.5 ? "$" + fmt(c.diferencia_importe) : "—" }}
                  </td>
                  <td><span :class="['chip', c.confianza]">{{ c.confianza }}</span></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Gastos sin respaldo fiscal -->
        <div class="card" v-if="cruce.gastos_sin_factura?.length">
          <div class="card-title">
            Gastos sin factura fiscal detrás
            <span class="sub">{{ cruce.gastos_sin_factura.length }}</span>
          </div>
          <p class="ayuda">
            Puede ser legítimo —un remito, alguien que no factura— o un número mal tipeado. En
            cualquier caso, es lo que el contador va a preguntar.
          </p>
          <div class="tabla-scroll" style="margin-top:10px;">
            <table class="tabla">
              <thead>
                <tr><th>Fecha</th><th>Descripción</th><th>Proveedor</th><th>N°</th><th class="der">Importe</th></tr>
              </thead>
              <tbody>
                <tr v-for="g in cruce.gastos_sin_factura" :key="g.tipo_registro + g.id">
                  <td>{{ formatFecha(g.fecha) }}</td>
                  <td>
                    {{ g.descripcion || "—" }}
                    <small v-if="g.obra">{{ g.obra }}</small>
                  </td>
                  <td>{{ g.proveedor || "—" }}</td>
                  <td>{{ g.nro_comprobante || "—" }}</td>
                  <td class="der">${{ fmt(g.monto_total) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>

      <div class="card" v-else><p class="vacio">Elegí un período y cruzá.</p></div>
    </template>

    <!-- ═══════════ IMPORTAR ═══════════ -->
    <template v-if="solapa === 'importar'">
      <div class="card" style="margin-bottom:14px;">
        <div class="card-title" style="margin-top:0;">Subir el archivo de ARCA</div>
        <ol class="pasos">
          <li>Entrá al portal de ARCA con clave fiscal → <strong>Mis Comprobantes</strong></li>
          <li>Elegí la solapa <strong>Recibidos</strong> y el período</li>
          <li>Exportá a Excel o CSV</li>
          <li>Subí el archivo acá</li>
        </ol>
        <p class="ayuda">
          El sistema busca las columnas por el <strong>nombre del encabezado</strong>, no por su
          posición: si ARCA cambia el orden o agrega una columna, sigue funcionando. Si cambia el
          nombre y no lo reconoce, te lo dice en vez de leer el número equivocado.
        </p>

        <div class="fila-form" style="margin-top:14px;">
          <input type="file" ref="archivo" accept=".xlsx,.xls,.csv" @change="elegirArchivo" />
          <select v-model="lado">
            <option value="recibido">Recibidos (los que me facturaron)</option>
            <option value="emitido">Emitidos (los que facturé)</option>
          </select>
          <button class="btn-action" @click="importar" :disabled="cargando || !archivoElegido">
            <i class="fas fa-upload"></i> Importar
          </button>
        </div>
      </div>

      <div class="card" v-if="ultimaImportacion">
        <div class="card-title">Último archivo</div>
        <div class="cifras">
          <div class="cifra"><span class="et">Importados</span><strong>{{ ultimaImportacion.importados }}</strong></div>
          <div class="cifra"><span class="et">Duplicados</span><strong>{{ ultimaImportacion.duplicados }}</strong></div>
          <div class="cifra"><span class="et">Descartadas</span><strong>{{ ultimaImportacion.descartadas }}</strong></div>
        </div>
        <p v-if="ultimaImportacion.aviso" class="aviso">{{ ultimaImportacion.aviso }}</p>
        <p class="ayuda">
          Columnas reconocidas: {{ (ultimaImportacion.columnas_encontradas || []).join(", ") }}
          <template v-if="ultimaImportacion.columnas_faltantes?.length">
            <br />No encontradas: {{ ultimaImportacion.columnas_faltantes.join(", ") }}
          </template>
        </p>
      </div>

      <div class="card" style="margin-top:14px;" v-if="importaciones.length">
        <div class="card-title">Archivos subidos</div>
        <div class="tabla-scroll">
          <table class="tabla">
            <thead>
              <tr><th>Archivo</th><th>Período</th><th class="der">Leídas</th>
                  <th class="der">Importados</th><th class="der">Duplicados</th></tr>
            </thead>
            <tbody>
              <tr v-for="i in importaciones" :key="i.id">
                <td>{{ i.archivo_nombre }}</td>
                <td>{{ formatFecha(i.periodo_desde) }} — {{ formatFecha(i.periodo_hasta) }}</td>
                <td class="der">{{ i.filas_leidas }}</td>
                <td class="der">{{ i.importados }}</td>
                <td class="der">{{ i.duplicados }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- ═══════════ PROVEEDORES ═══════════ -->
    <template v-if="solapa === 'proveedores'">
      <div class="card">
        <div class="card-title" style="margin-top:0;">CUIT de los proveedores</div>
        <p class="ayuda">
          ARCA identifica por <strong>CUIT</strong>; este sistema, por un nombre escrito a mano.
          "Corralón San José" y "CORRALON SAN JOSE SRL" no se cruzan solos. Cargar el CUIT es lo que
          hace que el cruce sea exacto en vez de adivinado.
        </p>
        <p v-if="sinCuit" class="aviso">
          Hay <strong>{{ sinCuit }}</strong> proveedor(es) sin CUIT. Se puede cargar de a poco:
          cada uno mejora los cruces que vienen.
        </p>
        <div class="tabla-scroll" style="margin-top:10px;">
          <table class="tabla">
            <thead><tr><th>Proveedor</th><th>CUIT</th><th></th></tr></thead>
            <tbody>
              <tr v-for="p in proveedores" :key="p.id" :class="{ ojo: !p.cuit }">
                <td>{{ p.nombre }}</td>
                <td>
                  <input type="text" v-model="cuits[p.id]" placeholder="11 dígitos"
                         style="width:150px;" />
                </td>
                <td>
                  <button class="btn-action btn-sm" @click="guardarCuit(p)"
                          :disabled="cargando || cuits[p.id] === (p.cuit || '')">
                    Guardar
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { formatFecha, hoyArgentina } from "../utils/fechas.js";

export default {
  name: "MisComprobantesView",
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    const hoy = hoyArgentina();
    return {
      solapa: "cruce",
      solapas: [
        { id: "cruce", texto: "🔍 Cruce" },
        { id: "importar", texto: "📥 Importar de ARCA" },
        { id: "proveedores", texto: "🏢 CUIT de proveedores" },
      ],
      desde: hoy.slice(0, 8) + "01",
      hasta: hoy,
      lado: "recibido",
      archivoElegido: null,
      ultimaImportacion: null,
      importaciones: [],
      cruce: null,
      marcados: {},
      proveedores: [],
      cuits: {},
      sinCuit: 0,
      cargando: false,
    };
  },
  computed: {
    seleccionados() {
      return (this.cruce?.cruces || []).filter((c) => this.marcados[c.comprobante_id]);
    },
  },
  methods: {
    formatFecha,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },

    cambiar(id) {
      this.solapa = id;
      if (id === "importar") this.cargarImportaciones();
      if (id === "proveedores") this.cargarProveedores();
    },

    elegirArchivo(e) { this.archivoElegido = e.target.files?.[0] || null; },

    async importar() {
      if (!this.archivoElegido) return;
      this.cargando = true;
      try {
        const fd = new FormData();
        fd.append("archivo", this.archivoElegido);
        fd.append("lado", this.lado);
        const d = (await api.post("/mis-comprobantes/importar", fd, {
          headers: { "Content-Type": "multipart/form-data" },
        })).data;
        this.ultimaImportacion = d;
        this.toast.success(
          `${d.importados} importados` +
          (d.duplicados ? `, ${d.duplicados} ya estaban` : "")
        );
        if (d.aviso) this.toast.warning(d.aviso, { timeout: 15000 });
        if (this.$refs.archivo) this.$refs.archivo.value = "";
        this.archivoElegido = null;
        await this.cargarImportaciones();
      } catch (e) {
        const err = e.response?.data;
        this.toast.error(err?.error || "No se pudo importar", { timeout: 15000 });
        if (err?.encabezados_vistos?.length) {
          this.toast.info(
            "Encabezados que vio: " + err.encabezados_vistos.join(" | "),
            { timeout: 20000 }
          );
        }
      } finally { this.cargando = false; }
    },
    async cargarImportaciones() {
      try {
        this.importaciones = (await api.get("/mis-comprobantes/importaciones")).data.importaciones || [];
      } catch { this.importaciones = []; }
    },

    async cruzar() {
      this.cargando = true;
      try {
        this.cruce = (await api.post("/mis-comprobantes/cruzar", {
          desde: this.desde, hasta: this.hasta,
        })).data;
        this.marcados = {};
        if (this.cruce.nota) this.toast.info(this.cruce.nota, { timeout: 10000 });
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo cruzar");
      } finally { this.cargando = false; }
    },
    // Solo los de confianza alta: los demás hay que mirarlos de a uno.
    marcarTodos() {
      const m = {};
      for (const c of this.cruce?.cruces || []) {
        if (c.confianza === "alta") m[c.comprobante_id] = true;
      }
      this.marcados = m;
      this.toast.info(`${Object.keys(m).length} marcados. Los demás conviene mirarlos de a uno.`);
    },
    async confirmar() {
      this.cargando = true;
      try {
        const d = (await api.post("/mis-comprobantes/confirmar", {
          cruces: this.seleccionados.map((c) => ({
            comprobante_id: c.comprobante_id,
            gasto_id: c.gasto.id,
            tipo_registro: c.gasto.tipo_registro,
            confianza: c.confianza,
            motivo: c.motivo,
          })),
        })).data;
        this.toast.success(`${d.guardados} cruce(s) confirmados`);
        for (const p of d.problemas || []) this.toast.warning(p, { timeout: 12000 });
        await this.cruzar();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo confirmar");
      } finally { this.cargando = false; }
    },
    async marcar(id, estado) {
      const observacion = estado === "ignorado"
        ? prompt("¿Por qué se ignora este comprobante? Queda registrado.")
        : null;
      if (estado === "ignorado" && !observacion) return;
      try {
        await api.post(`/mis-comprobantes/comprobantes/${id}/estado`, { estado, observacion });
        this.toast.success("Listo");
        await this.cruzar();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo cambiar");
      }
    },

    async cargarProveedores() {
      try {
        const d = (await api.get("/mis-comprobantes/proveedores")).data;
        this.proveedores = d.proveedores || [];
        this.sinCuit = d.sin_cuit || 0;
        const c = {};
        for (const p of this.proveedores) c[p.id] = p.cuit || "";
        this.cuits = c;
      } catch { this.proveedores = []; }
    },
    async guardarCuit(p) {
      this.cargando = true;
      try {
        await api.put(`/mis-comprobantes/proveedores/${p.id}/cuit`, { cuit: this.cuits[p.id] });
        this.toast.success(`CUIT de ${p.nombre} guardado`);
        await this.cargarProveedores();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo guardar");
      } finally { this.cargando = false; }
    },
  },
};
</script>

<style scoped>
.ayuda { margin: 10px 0 0; font-size: 0.88rem; color: var(--color-text-muted); line-height: 1.55; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; padding: 14px 0; text-align: center; }
.der { text-align: right; }
.rojo { color: #eb6834; }
.verde { color: #1a7f4b; }
.naranja { color: #b45309; }
.sub { font-weight: 400; font-size: 0.82rem; color: var(--color-text-muted); }

.solapas { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 14px; }
.solapa { padding: 8px 16px; border: 1px solid var(--color-border); background: var(--color-surface);
          border-radius: 8px 8px 0 0; cursor: pointer; font-size: 0.9rem; color: var(--color-text); }
.solapa.activa { background: var(--color-primary, #2a78d6); color: #fff; border-color: transparent; }

.fila-form { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; }
.fila-form label { display: flex; gap: 8px; align-items: center; font-size: 0.9rem; }

/* El hallazgo es el punto de toda la pantalla: va arriba y se ve */
.hallazgo { border-left: 4px solid #eb6834; background: #fff8f5; }
.hallazgo-titulo { font-weight: 600; font-size: 1rem; margin-bottom: 10px; }
.hallazgo-cifras { display: flex; gap: 28px; flex-wrap: wrap; }
.hallazgo-cifras .et { display: block; font-size: 0.76rem; text-transform: uppercase; color: #777; }
.hallazgo-cifras strong { font-size: 1.4rem; color: #b5471c; }

.cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
.cifra { padding: 12px; border: 1px solid var(--color-border); border-radius: 8px;
         display: flex; flex-direction: column; gap: 3px; }
.cifra .et { font-size: 0.76rem; text-transform: uppercase; color: #666; }
.cifra strong { font-size: 1.2rem; }
.cifra .pie { font-size: 0.74rem; color: #888; }

.aviso { margin: 10px 0 0; font-size: 0.85rem; color: #b45309; line-height: 1.5; }
.pasos { margin: 10px 0 0 18px; font-size: 0.9rem; line-height: 1.9; }

.tabla-scroll { overflow-x: auto; }
.tabla { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
.tabla th, .tabla td { padding: 7px 9px; border-bottom: 1px solid var(--color-border);
                       text-align: left; vertical-align: top; }
.tabla th { font-size: 0.76rem; text-transform: uppercase; color: #666; }
.tabla small { display: block; font-size: 0.75rem; color: #888; }
.tabla small.motivo { color: #1c5ba8; font-size: 0.73rem; }
.tabla tr.ojo { background: #fff8f5; }

.chip { padding: 2px 9px; border-radius: 999px; font-size: 0.74rem; }
.chip.alta { background: #eafdf0; color: #1a7f4b; }
.chip.media { background: #fef3c7; color: #92400e; }
.chip.baja { background: #fdf0ea; color: #b5471c; }
.empate { font-size: 0.78rem; color: #b45309; cursor: help; }

.btn-sm { padding: 4px 12px; font-size: 0.8rem; }
.btn-secundario { background: #e5e7eb !important; color: #374151 !important; }
</style>
