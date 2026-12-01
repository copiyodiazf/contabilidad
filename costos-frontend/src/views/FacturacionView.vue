<template>
  <div>
    <!-- ═══ LA NOVEDAD: "llegó el certificado 2 de Jardín 12" ═══
         Aparece al entrar. Es el punto del circuito: el certificado se emitió
         en el otro sistema y acá ya está todo listo para facturarlo. -->
    <div v-if="novedadActual" class="modal-overlay" @click.self="posponer">
      <div class="modal-box" style="max-width:520px;">
        <div class="modal-header">
          <h3>{{ novedadActual.requiere_atencion ? '⚠️ Atención' : '📄 Llegó un certificado' }}</h3>
          <button @click="posponer" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <p class="nov-mensaje">{{ novedadActual.mensaje }}</p>

          <p v-if="novedadesPendientes.length > 1" class="nov-resto">
            Hay {{ novedadesPendientes.length - 1 }} novedad(es) más esperando.
          </p>

          <!-- Ya facturado: no se ofrece facturar de nuevo. -->
          <div v-if="novedadActual.ya_facturado" class="nov-ya">
            Este certificado ya tiene factura. No hay nada que hacer.
          </div>

          <div class="nov-botones">
            <template v-if="novedadActual.requiere_atencion">
              <!-- Estas no se resuelven con un botón: hay una factura emitida
                   que quedó mal y lo tiene que mirar una persona. -->
              <button class="btn-action" @click="verCertificado(novedadActual)">
                <i class="fas fa-eye"></i> Ver las facturas
              </button>
              <button class="btn-action btn-secundario" @click="marcarVisto(novedadActual)">
                Ya lo revisé
              </button>
            </template>
            <template v-else-if="!novedadActual.ya_facturado">
              <button class="btn-action" @click="facturarDesdeNovedad(novedadActual)">
                <i class="fas fa-file-invoice-dollar"></i> Sí, facturarlo ahora
              </button>
              <button class="btn-action btn-secundario" @click="marcarVisto(novedadActual)">
                Ahora no
              </button>
            </template>
            <template v-else>
              <button class="btn-action" @click="marcarVisto(novedadActual)">Entendido</button>
            </template>
          </div>
        </div>
      </div>
    </div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;">🧾 Facturación de certificados</div>
      <p class="ayuda">
        El sistema trae el certificado, <strong>calcula el importe a facturar</strong> y arma el
        concepto. La factura se emite en el portal de ARCA y después se carga acá el número y el CAE.
      </p>
      <p class="ayuda">
        El importe a facturar <strong>no es el subtotal ni el neto que se cobra</strong>: es el
        subtotal menos la devolución del anticipo financiero. El fondo de reparo y la tasa de
        inspección son retenciones que el comitente hace al pagar, no salen de la factura.
      </p>
    </div>

    <!-- Qué falta para poder facturar -->
    <div v-if="estado && !estado.puedeFacturar" class="card avisos">
      <div class="card-title" style="color:#b45309; margin-top:0;">⚠️ Falta esto para poder facturar</div>
      <ul>
        <li v-for="(f, i) in estado.faltantes" :key="i">{{ f }}</li>
      </ul>
    </div>

    <div class="solapas">
      <button v-for="s in solapas" :key="s.id"
              :class="['solapa', { activa: solapa === s.id }]"
              @click="solapa = s.id">
        {{ s.texto }}
        <span v-if="s.id === 'pendientes' && novedadesPendientes.length" class="badge">
          {{ novedadesPendientes.length }}
        </span>
      </button>
    </div>

    <!-- Estado de ARCA: o se puede emitir, o se dice qué trámite falta. -->
    <div v-if="arca && !arca.configurado" class="card avisos" style="margin-bottom:14px;">
      <div class="card-title" style="color:#b45309; margin-top:0;">
        🔌 Todavía no se puede emitir directo en ARCA
      </div>
      <ul><li v-for="(f, i) in arca.faltantes" :key="i">{{ f }}</li></ul>
      <p class="ayuda">
        Mientras tanto la factura se emite en el portal de ARCA y se carga acá el número y el CAE,
        que es como se venía haciendo. El cálculo del importe y el concepto ya los hace el sistema.
      </p>
    </div>
    <div v-else-if="arca && !arca.es_produccion" class="card avisos"
         style="margin-bottom:14px; border-left-color:#7c3aed;">
      <strong>Ambiente de HOMOLOGACIÓN.</strong>
      {{ arca.advertencia }}
    </div>

    <!-- ═══════════ A FACTURAR ═══════════ -->
    <div v-if="solapa === 'pendientes'" class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <div class="card-title" style="margin:0;">Certificados sin facturar</div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button v-if="authStore.canModify" class="btn-action btn-info" @click="sincronizar" :disabled="cargando">
            <i class="fas fa-rotate"></i> Traer certificados
          </button>
          <!-- La vía vieja (MySQL directo) queda a mano por si la API no está
               configurada todavía. Cuando lo esté, los certificados llegan solos
               al emitirse y este botón es solo la red de seguridad. -->
          <button v-if="authStore.isAdmin" class="btn-action" @click="importar" :disabled="cargando"
                  title="Vía vieja: lee la base de certificaciones directamente">
            <i class="fas fa-database"></i> Importar (vía directa)
          </button>
        </div>
      </div>

      <div v-if="!pendientes.length" class="vacio">
        No hay certificados pendientes de facturar.
      </div>
      <div v-else>
        <div v-if="listos" class="resumen-listos">
          <strong>{{ listos }}</strong> listo(s) para emitir, por
          <strong>${{ fmt(totalAFacturar) }}</strong> en total.
        </div>

        <div v-for="p in pendientes" :key="p.certificado.id" class="pendiente">
          <div class="pendiente-cab">
            <div>
              <strong>Certificado N° {{ p.certificado.numero }}</strong>
              <span class="sub">{{ p.obra }} · {{ p.reparticion_nombre }}</span>
            </div>
            <div class="der">
              <template v-if="p.propuesta.listaParaEmitir">
                <div class="importe">${{ fmt(p.propuesta.importe) }}</div>
                <div class="sub">a facturar</div>
              </template>
              <span v-else class="badge badge-falta">no se puede calcular</span>
            </div>
          </div>

          <!-- El desglose, para que el número no sea un acto de fe.
               Solo las claves numéricas: `formula` es texto y formatearla como
               número mostraba "$NaN". -->
          <div v-if="p.propuesta.detalle" class="detalle">
            <span v-for="(val, k) in cifrasDe(p.propuesta.detalle)" :key="k">
              {{ etiquetaDetalle(k) }}: <strong>${{ fmt(val) }}</strong>
            </span>
            <span v-if="p.propuesta.detalle.formula" class="formula">
              = {{ p.propuesta.detalle.formula }}
            </span>
          </div>

          <ul v-if="p.propuesta.faltantes.length" class="faltantes">
            <li v-for="(f, i) in p.propuesta.faltantes" :key="i">{{ f }}</li>
          </ul>

          <div v-if="p.propuesta.concepto" class="concepto">
            <span class="et">Concepto</span> {{ p.propuesta.concepto }}
          </div>

          <!-- Sin receptor no hay forma de registrarla, ni siquiera cargando el
               importe a mano: el botón sería un callejón sin salida. -->
          <div v-if="authStore.canModify" class="pendiente-pie">
            <!-- Emitir directo en ARCA solo aparece si de verdad se puede:
                 un botón que va a fallar es peor que no tenerlo. -->
            <button v-if="p.propuesta.listaParaEmitir && arca?.configurado"
                    class="btn-action btn-emitir" @click="emitirEnArca(p)"
                    :disabled="emitiendo === p.certificado.id">
              <i class="fas fa-bolt"></i>
              {{ emitiendo === p.certificado.id ? "Emitiendo en ARCA…" : "Emitir en ARCA" }}
            </button>
            <button v-if="p.propuesta.razon_social_receptor" class="btn-action"
                    :class="{ 'btn-secundario': arca?.configurado }" @click="abrirRegistro(p)">
              <i class="fas fa-file-invoice"></i>
              {{ arca?.configurado ? "Cargar una ya emitida" : "Registrar la factura" }}
            </button>
            <span v-else-if="!p.certificado.reparticion" class="sub bloqueado">
              Este certificado no dice a qué repartición corresponde. Se cargó antes de que el sistema
              tuviera ese dato: hay que traerlo de nuevo del sistema de certificaciones o corregirlo.
            </span>
            <span v-else class="sub bloqueado">
              Cargá primero el CUIT de {{ p.reparticion_nombre }} en la solapa «A quién se factura».
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- ═══════════ FACTURAS ═══════════ -->
    <div v-if="solapa === 'facturas'" class="card">
      <div class="card-title">Facturas</div>
      <div v-if="!facturas.length" class="vacio">Todavía no se registró ninguna factura.</div>
      <div v-else>
        <div class="table-wrapper">
          <table>
            <thead>
              <tr><th>Número</th><th>Fecha</th><th>Certificado</th><th>Obra</th>
                  <th>Receptor</th><th class="der">Importe</th><th>CAE</th><th>Estado</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="f in facturas" :key="f.id" :class="{ anulada: f.estado === 'anulada' }">
                <td><strong>{{ f.numero_completo || '—' }}</strong> <span class="sub">tipo {{ f.tipo }}</span></td>
                <td>{{ f.fecha_emision ? formatFecha(f.fecha_emision) : '—' }}</td>
                <td>N° {{ f.certificado?.numero || '—' }}</td>
                <td>{{ f.certificado?.obra?.nombre || '—' }}</td>
                <td class="truncar" :title="f.razon_social_receptor">{{ f.razon_social_receptor || '—' }}</td>
                <td class="der"><strong>${{ fmt(f.importe) }}</strong></td>
                <td>
                  <span v-if="f.cae">{{ f.cae }}</span>
                  <span v-else class="sub">sin CAE</span>
                </td>
                <td>
                  <span :class="['badge', `badge-f-${f.estado}`]">{{ labelEstado(f.estado) }}</span>
                  <span v-if="f.motivo_anulacion" class="sub" :title="f.motivo_anulacion">motivo ▾</span>
                </td>
                <td style="white-space:nowrap;">
                  <button v-if="authStore.canModify && f.estado === 'pendiente'"
                          class="btn-chico" @click="abrirCae(f)">Cargar CAE</button>
                  <button v-if="authStore.isAdmin && f.estado !== 'anulada'"
                          class="btn-chico btn-anular" @click="anular(f)">Anular</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="totales">Emitido: <strong>${{ fmt(totalEmitido) }}</strong></div>
      </div>
    </div>

    <!-- ═══════════ RECEPTORES ═══════════ -->
    <div v-if="solapa === 'receptores'" class="card">
      <div class="card-title">A quién se le factura</div>
      <p class="ayuda">
        El CUIT y la razón social <strong>tal como figuran en la constancia de ARCA</strong>, no como
        se los llama en la calle. Un CUIT mal cargado es una factura para anular.
      </p>

      <div v-for="rep in reparticiones" :key="rep.id" class="receptor">
        <div class="receptor-cab">
          <strong>{{ rep.nombre }}</strong>
          <span v-if="reglaDe(rep.id)?.definida" class="badge badge-listo">regla definida</span>
          <span v-else class="badge badge-falta">regla sin definir</span>
        </div>
        <p class="sub regla">{{ reglaDe(rep.id)?.descripcion }}</p>

        <div class="fila-form">
          <label>CUIT
            <input type="text" v-model="formReceptor[rep.id].cuit" placeholder="30-99999999-7" />
          </label>
          <label style="flex:2;">Razón social
            <input type="text" v-model="formReceptor[rep.id].razon_social" placeholder="Como figura en ARCA" />
          </label>
          <label>Condición IVA
            <input type="text" v-model="formReceptor[rep.id].condicion_iva" placeholder="IVA Sujeto Exento" />
          </label>
          <button v-if="authStore.canModify" class="btn-action" @click="guardarReceptor(rep.id)" :disabled="cargando">
            Guardar
          </button>
        </div>
      </div>
    </div>

    <!-- Registrar factura -->
    <div v-if="registrando" class="modal-overlay" @click.self="registrando = null">
      <div class="modal-box">
        <div class="modal-header">
          <h3>Registrar factura</h3>
          <button @click="registrando = null" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <div class="resumen">
            <div><span class="et">Certificado</span> N° {{ registrando.certificado.numero }} — {{ registrando.obra }}</div>
            <div><span class="et">Receptor</span> {{ registrando.propuesta.razon_social_receptor || '—' }}</div>
            <div class="importe-grande">
              <span class="et">Importe a facturar</span>
              <strong v-if="registrando.propuesta.listaParaEmitir">${{ fmt(registrando.propuesta.importe) }}</strong>
              <strong v-else class="sin">lo calcula el sistema solo para Municipalidad</strong>
            </div>
          </div>

          <p class="ayuda-chica">
            Emití la factura en el portal de ARCA con estos datos y después cargá acá el número y el CAE.
          </p>

          <div class="fila">
            <div class="form-group">
              <label>Punto de venta *</label>
              <input type="number" v-model="formFactura.punto_venta" min="1" />
            </div>
            <div class="form-group">
              <label>N° de factura *</label>
              <input type="text" v-model="formFactura.numero" placeholder="127" />
            </div>
          </div>

          <div class="form-group">
            <label>Fecha de emisión *</label>
            <input type="date" v-model="formFactura.fecha_emision" :max="hoy" />
          </div>

          <div class="fila">
            <div class="form-group">
              <label>CAE</label>
              <input type="text" v-model="formFactura.cae" placeholder="Se puede cargar después" />
            </div>
            <div class="form-group">
              <label>Vencimiento del CAE</label>
              <input type="date" v-model="formFactura.cae_vencimiento" />
            </div>
          </div>
          <small class="nota">Sin CAE queda como borrador: el CAE es lo que la hace válida.</small>

          <!-- Solo cuando el sistema no puede calcular -->
          <div v-if="!registrando.propuesta.listaParaEmitir" class="a-mano">
            <label class="check">
              <input type="checkbox" v-model="formFactura.forzar" />
              Cargar el importe a mano
            </label>
            <p class="sub">
              El sistema no puede calcular este importe. Si igual la vas a registrar, escribí el
              importe que pusiste en ARCA — queda anotado que no lo calculó el sistema.
            </p>
            <input v-if="formFactura.forzar" type="number" v-model="formFactura.importe"
                   step="0.01" min="0" placeholder="0.00" />
          </div>

          <button class="btn-action" style="width:100%; margin-top:14px;"
                  @click="guardarFactura" :disabled="cargando">
            <i class="fas fa-save"></i> Registrar
          </button>
        </div>
      </div>
    </div>

    <!-- Cargar CAE -->
    <div v-if="cargandoCae" class="modal-overlay" @click.self="cargandoCae = null">
      <div class="modal-box" style="max-width:420px;">
        <div class="modal-header">
          <h3>CAE de la factura {{ cargandoCae.numero_completo }}</h3>
          <button @click="cargandoCae = null" class="modal-close">✕</button>
        </div>
        <div style="padding:20px;">
          <div class="form-group">
            <label>CAE *</label>
            <input type="text" v-model="formCae.cae" placeholder="75123456789012" />
          </div>
          <div class="form-group">
            <label>Vencimiento del CAE</label>
            <input type="date" v-model="formCae.cae_vencimiento" />
          </div>
          <button class="btn-action" style="width:100%;" @click="guardarCae" :disabled="cargando">
            Guardar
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

export default {
  name: "FacturacionView",
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return {
      solapa: "pendientes",
      solapas: [
        { id: "pendientes", texto: "📄 A facturar" },
        { id: "facturas", texto: "🧾 Facturas" },
        { id: "receptores", texto: "🏛 A quién se factura" },
      ],
      estado: null,
      pendientes: [],
      listos: 0,
      totalAFacturar: 0,
      facturas: [],
      totalEmitido: 0,
      reparticiones: [],
      formReceptor: {},
      registrando: null,
      cargandoCae: null,
      formFactura: {},
      formCae: {},
      cargando: false,
      novedadesPendientes: [],
      novedadActual: null,
      arca: null,
      emitiendo: null,
    };
  },
  computed: {
    hoy() { return hoyArgentina(); },
  },
  methods: {
    formatFecha,
    fmt(v) { return Number(v || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 }); },
    labelEstado(e) { return { pendiente: "borrador", emitida: "emitida", anulada: "anulada" }[e] || e; },
    etiquetaDetalle(k) {
      return { subtotal: "Subtotal", deduccion_anticipo: "Devolución del anticipo", importe: "A facturar" }[k] || k;
    },
    reglaDe(id) { return this.estado?.reglas?.[id] || null; },
    // Del desglose, solo lo que es plata. El resto (la fórmula) se muestra aparte.
    cifrasDe(detalle) {
      const r = {};
      for (const [k, v] of Object.entries(detalle || {})) {
        if (typeof v === "number" || (v !== "" && v !== null && Number.isFinite(Number(v)))) r[k] = v;
      }
      return r;
    },

    async cargarEstado() {
      try {
        const r = await api.get("/facturacion/estado");
        this.estado = r.data;
        this.reparticiones = r.data.reparticiones || [];
        // Un formulario por repartición, precargado con lo que ya haya.
        const porRep = {};
        for (const rep of this.reparticiones) {
          const y = (r.data.receptores || []).find((x) => x.reparticion === rep.id);
          porRep[rep.id] = {
            cuit: y?.cuit || "", razon_social: y?.razon_social || "",
            condicion_iva: y?.condicion_iva || "",
          };
        }
        this.formReceptor = porRep;
      } catch { this.estado = null; }
    },
    async cargarPendientes() {
      try {
        const r = await api.get("/facturacion/pendientes");
        this.pendientes = r.data.pendientes || [];
        this.listos = r.data.listos || 0;
        this.totalAFacturar = r.data.total_a_facturar || 0;
      } catch { this.pendientes = []; }
    },
    async cargarFacturas() {
      try {
        const r = await api.get("/facturacion/facturas");
        this.facturas = r.data.facturas || [];
        this.totalEmitido = r.data.total_emitido || 0;
      } catch { this.facturas = []; }
    },
    async refrescar() {
      await Promise.all([
        this.cargarEstado(), this.cargarPendientes(), this.cargarFacturas(),
        this.cargarNovedades(), this.cargarArca(),
      ]);
    },

    // ── Las novedades ────────────────────────────────────────────────────
    async cargarNovedades() {
      try {
        const d = (await api.get("/facturacion/novedades")).data;
        this.novedadesPendientes = d.novedades || [];
        // Se muestra de a una: cuatro carteles encimados no los lee nadie.
        this.novedadActual = this.novedadesPendientes[0] || null;
      } catch { this.novedadesPendientes = []; this.novedadActual = null; }
    },
    // Cerrar el modal sin marcar: la novedad sigue ahí la próxima vez.
    posponer() { this.novedadActual = null; },

    async marcarVisto(n) {
      try {
        await api.post(`/facturacion/novedades/${n.id}/visto`);
      } catch { /* si falla, vuelve a aparecer: no es grave */ }
      this.novedadesPendientes = this.novedadesPendientes.filter((x) => x.id !== n.id);
      this.novedadActual = this.novedadesPendientes[0] || null;
    },

    // "Sí, facturarlo ahora": cierra el cartel y lleva al certificado.
    async facturarDesdeNovedad(n) {
      await this.marcarVisto(n);
      this.solapa = "pendientes";
      const fila = this.pendientes.find((p) => p.certificado?.id === n.certificado_id);
      if (!fila) {
        this.toast.info("El certificado ya no está en la lista de pendientes.");
        return;
      }
      // Si se puede emitir directo en ARCA, se emite. Si no, se abre el
      // formulario de carga a mano, que es como se hacía hasta ahora.
      if (this.arca?.configurado) await this.emitirEnArca(fila);
      else this.abrirRegistro(fila);
    },

    verCertificado(n) {
      this.novedadActual = null;
      this.solapa = "facturas";
    },

    // ── ARCA ─────────────────────────────────────────────────────────────
    async cargarArca() {
      try { this.arca = (await api.get("/facturacion/arca/estado")).data; }
      catch { this.arca = null; }
    },
    async probarArca() {
      this.cargando = true;
      try {
        const d = (await api.get("/facturacion/arca/estado?probar=1")).data;
        this.arca = d;
        if (d.ok) {
          this.toast.success(
            `ARCA responde. Último autorizado del punto de venta ${d.punto_venta}: ` +
            `${d.ultimo_autorizado?.ultimo ?? "?"}`
          );
        } else {
          this.toast.error(d.mensaje || "No se pudo conectar con ARCA");
        }
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo probar la conexión");
      } finally { this.cargando = false; }
    },

    async emitirEnArca(fila) {
      const c = fila.certificado;
      const importe = this.fmt(fila.propuesta?.importe);
      const donde = this.arca?.es_produccion ? "" : "\n\nOJO: ambiente de HOMOLOGACIÓN, la factura no vale.";
      if (!confirm(
        `Emitir la factura ${fila.propuesta?.tipo || "B"} del certificado N° ${c.numero}\n` +
        `por $${importe} a ${fila.propuesta?.razon_social_receptor}?\n\n` +
        `El número lo asigna ARCA. Una vez emitida, corregirla es una nota de crédito.${donde}`
      )) return;

      this.emitiendo = c.id;
      try {
        const d = (await api.post(`/facturacion/facturas/${c.id}/emitir-arca`)).data;
        this.toast.success(`Factura ${d.arca?.numero_completo} emitida. CAE ${d.arca?.cae}`, { timeout: 15000 });
        for (const o of d.arca?.observaciones || []) this.toast.warning(o, { timeout: 12000 });
        if (d.advertencia) this.toast.warning(d.advertencia, { timeout: 15000 });
        await this.refrescar();
      } catch (e) {
        const err = e.response?.data;
        this.toast.error(err?.error || "No se pudo emitir la factura", { timeout: 15000 });
        for (const f of err?.faltantes || []) this.toast.warning(f, { timeout: 12000 });
      } finally { this.emitiendo = null; }
    },

    // Trae los certificados por la API. Es la red de seguridad: con el aviso
    // configurado, un certificado emitido allá llega solo.
    async sincronizar() {
      this.cargando = true;
      try {
        const d = (await api.post("/facturacion/sincronizar")).data;
        this.toast.success(
          `${d.importados || 0} nuevos, ${d.actualizados || 0} actualizados` +
          (d.anulados ? `, ${d.anulados} anulados` : "")
        );
        for (const a of d.avisos || []) this.toast.warning(a, { timeout: 12000 });
        await this.refrescar();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudieron traer los certificados");
      } finally { this.cargando = false; }
    },

    async importar() {
      this.cargando = true;
      try {
        const r = await api.post("/facturacion/importar");
        const d = r.data;
        this.toast.success(`${d.importados || 0} nuevos, ${d.actualizados || 0} actualizados`);
        for (const a of d.advertencias || []) this.toast.warning(a);
        await this.refrescar();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudieron traer los certificados");
      } finally { this.cargando = false; }
    },

    async guardarReceptor(rep) {
      this.cargando = true;
      try {
        await api.post("/facturacion/receptores", { reparticion: rep, ...this.formReceptor[rep] });
        this.toast.success("Guardado");
        await this.refrescar();
      } catch (e) {
        this.toast.error(e.response?.data?.message || e.response?.data?.error || "No se pudo guardar");
      } finally { this.cargando = false; }
    },

    abrirRegistro(p) {
      this.registrando = p;
      this.formFactura = {
        punto_venta: "", numero: "", fecha_emision: hoyArgentina(),
        cae: "", cae_vencimiento: "", forzar: false, importe: "",
      };
    },
    async guardarFactura() {
      this.cargando = true;
      try {
        const b = {
          certificado_id: this.registrando.certificado.id,
          punto_venta: this.formFactura.punto_venta,
          numero: this.formFactura.numero,
          fecha_emision: this.formFactura.fecha_emision,
          cae: this.formFactura.cae || undefined,
          cae_vencimiento: this.formFactura.cae_vencimiento || undefined,
        };
        if (this.formFactura.forzar) {
          b.importe = this.formFactura.importe;
          b.forzar_importe = "true";
        }
        const r = await api.post("/facturacion/facturas", b);
        this.toast.success("Factura registrada");
        if (r.data.aviso) this.toast.info(r.data.aviso);
        this.registrando = null;
        await this.refrescar();
        this.solapa = "facturas";
      } catch (e) {
        this.toast.error(e.response?.data?.message || e.response?.data?.error || "No se pudo registrar");
      } finally { this.cargando = false; }
    },

    abrirCae(f) { this.cargandoCae = f; this.formCae = { cae: "", cae_vencimiento: "" }; },
    async guardarCae() {
      this.cargando = true;
      try {
        await api.put(`/facturacion/facturas/${this.cargandoCae.id}`, this.formCae);
        this.toast.success("CAE cargado: la factura queda emitida");
        this.cargandoCae = null;
        await this.cargarFacturas();
      } catch (e) {
        this.toast.error(e.response?.data?.message || e.response?.data?.error || "No se pudo guardar");
      } finally { this.cargando = false; }
    },

    async anular(f) {
      const motivo = prompt(`¿Por qué se anula la factura ${f.numero_completo || ""}? Queda registrado.`);
      if (!motivo || motivo.trim().length < 5) {
        if (motivo !== null) this.toast.error("Escribí el motivo (queda registrado)");
        return;
      }
      try {
        const r = await api.post(`/facturacion/facturas/${f.id}/anular`, { motivo });
        this.toast.success(r.data.mensaje);
        await this.refrescar();
      } catch (e) {
        this.toast.error(e.response?.data?.error || "No se pudo anular");
      }
    },
  },
  mounted() { this.refrescar(); },
};
</script>

<style scoped>
/* La novedad que aparece al entrar */
.nov-mensaje { font-size: 0.95rem; line-height: 1.6; margin: 0 0 10px; }
.nov-resto { font-size: 0.82rem; color: var(--color-text-muted); margin: 0 0 12px; }
.nov-ya {
  font-size: 0.85rem; background: #eafdf0; color: #1a7f4b;
  padding: 8px 12px; border-radius: 6px; margin-bottom: 12px;
}
.nov-botones { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.btn-secundario { background: #e5e7eb !important; color: #374151 !important; }
.btn-emitir { background: #7c3aed !important; color: #fff !important; }
.badge {
  display: inline-block; min-width: 18px; padding: 0 6px; margin-left: 6px;
  background: #eb6834; color: #fff; border-radius: 999px;
  font-size: 0.72rem; line-height: 18px; text-align: center;
}

.ayuda { margin: 10px 0 0; font-size: 0.88rem; color: var(--color-text-muted); line-height: 1.55; }
.ayuda-chica { font-size: 0.83rem; color: var(--color-text-muted); line-height: 1.5; margin: 0 0 14px; }
.vacio { color: var(--color-text-muted); font-size: 0.9rem; }
.sub { display: inline-block; font-size: 0.78rem; color: var(--color-text-muted); margin-left: 6px; }

.avisos { margin-bottom: 14px; border-left: 4px solid #b45309; }
.avisos ul { margin: 0; padding-left: 20px; font-size: 0.87rem; line-height: 1.7; color: #7c3d06; }

.solapas { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 14px; }
.solapa { border: none; background: #eef2f7; color: #334155; padding: 9px 16px; border-radius: 8px;
  font-weight: 600; font-size: 0.88rem; cursor: pointer; }
.solapa.activa { background: var(--color-accent); color: #fff; }

.resumen-listos { background: rgba(21,128,61,0.10); border-radius: 8px; padding: 10px 14px;
  margin-bottom: 14px; font-size: 0.9rem; color: #15803d; }

.pendiente { border: 1px solid var(--color-surface-2); border-radius: 10px; padding: 14px; margin-bottom: 12px; }
.pendiente-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.importe { font-size: 1.3rem; font-weight: 900; color: #15803d; }
.der { text-align: right; }
.detalle { display: flex; gap: 16px; flex-wrap: wrap; margin-top: 10px; font-size: 0.82rem;
  color: var(--color-text-muted); background: #EEF0FB; border-radius: 6px; padding: 8px 12px; }
.formula { font-style: italic; }
.bloqueado { display: block; margin-left: 0; color: #b45309; line-height: 1.5; }
.concepto { margin-top: 10px; font-size: 0.84rem; color: var(--color-text-muted); line-height: 1.5; }
.concepto .et, .resumen .et, .importe-grande .et { font-size: 0.7rem; text-transform: uppercase;
  letter-spacing: 0.04em; color: var(--color-text-muted); display: block; }
.faltantes { margin: 10px 0 0; padding-left: 20px; font-size: 0.84rem; color: #b45309; line-height: 1.6; }
.pendiente-pie { margin-top: 12px; }

.receptor { border: 1px solid var(--color-surface-2); border-radius: 10px; padding: 14px; margin-bottom: 12px; }
.receptor-cab { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.regla { display: block; margin: 4px 0 10px; }
.fila-form { display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-end; }
.fila-form label { display: flex; flex-direction: column; gap: 4px; font-size: 0.8rem; color: var(--color-text-muted); flex: 1; min-width: 140px; }

.fila { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.form-group { margin-bottom: 14px; }
.nota { display: block; font-size: 0.78rem; color: var(--color-text-muted); margin: -8px 0 12px; }
.resumen { background: #EEF0FB; border-radius: 10px; padding: 12px 14px; margin-bottom: 14px;
  font-size: 0.88rem; line-height: 1.7; }
.importe-grande { margin-top: 8px; }
.importe-grande strong { font-size: 1.35rem; color: #15803d; }
.importe-grande strong.sin { font-size: 0.85rem; color: #b45309; font-weight: 600; }
.a-mano { background: rgba(180,83,9,0.08); border-radius: 8px; padding: 12px; margin-top: 6px; }
.a-mano .sub { display: block; margin: 6px 0; line-height: 1.5; }
.check { display: flex; align-items: center; gap: 8px; font-size: 0.88rem; cursor: pointer; font-weight: 600; }
.check input { width: auto; }

.totales { text-align: right; margin-top: 12px; font-size: 0.95rem; }
.truncar { max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
tr.anulada td { opacity: 0.5; }

.btn-chico { border: none; border-radius: 6px; padding: 5px 12px; font-size: 0.8rem; cursor: pointer;
  font-weight: 600; background: rgba(var(--accent-rgb),0.12); color: var(--color-accent); margin-left: 4px; }
.btn-chico.btn-anular { background: rgba(180,83,9,0.12); color: #b45309; }
.badge-listo { background: rgba(21,128,61,0.14); color: #15803d; }
.badge-falta { background: rgba(180,83,9,0.14); color: #b45309; }
.badge-f-pendiente { background: rgba(180,83,9,0.14); color: #b45309; }
.badge-f-emitida { background: rgba(21,128,61,0.14); color: #15803d; }
.badge-f-anulada { background: rgba(90,96,128,0.15); color: var(--color-text-muted); }

.modal-overlay { position: fixed; inset: 0; background: rgba(var(--accent-rgb),0.3); backdrop-filter: blur(3px);
  z-index: 200; display: flex; align-items: center; justify-content: center; padding: 20px; }
.modal-box { background: var(--color-surface); border-radius: 14px; width: 100%; max-width: 520px; max-height: 88vh;
  overflow-y: auto; box-shadow: 0 8px 32px rgba(var(--accent-rgb),0.2); }
.modal-header { display: flex; justify-content: space-between; align-items: center; padding: 18px 20px;
  border-bottom: 2px solid var(--color-surface-2); }
.modal-header h3 { margin: 0; color: var(--color-accent); font-size: 1rem; }
.modal-close { background: none; border: none; font-size: 1.2rem; cursor: pointer; color: var(--color-text-muted); }
</style>
