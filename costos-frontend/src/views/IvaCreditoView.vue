<template>
  <div class="iva">
    <div class="cabecera">
      <div>
        <h2 class="titulo">IVA crédito fiscal</h2>
        <p class="sub">
          El crédito de las facturas A y M del mes, sumando gastos de obra y
          administrativos. Se agrupa por la fecha de la factura.
        </p>
      </div>
      <label class="selector-mes">
        <span>Mes</span>
        <input type="month" v-model="mes" @change="traer" />
      </label>
    </div>

    <p v-if="cargando" class="estado">Cargando…</p>
    <p v-else-if="error" class="estado">{{ error }}</p>

    <template v-else-if="datos">
      <!-- ── El número del mes ──────────────────────────────────────────── -->
      <div class="cifras">
        <div class="cifra principal">
          <span class="et">IVA crédito del mes</span>
          <strong>{{ money(datos.totales.iva_credito) }}</strong>
          <span class="pie">
            {{ datos.totales.comprobantes_con_credito }} comprobante(s) con crédito
          </span>
        </div>
        <div class="cifra">
          <span class="et">Neto gravado</span>
          <strong>{{ money(datos.totales.neto_gravado) }}</strong>
          <span class="pie">de esos comprobantes</span>
        </div>
        <div class="cifra">
          <span class="et">Confirmado contra ARCA</span>
          <strong>{{ money(datos.totales.iva_confirmado_arca) }}</strong>
          <span class="pie">el IVA que dice la factura</span>
        </div>
        <div class="cifra" v-if="datos.totales.retenciones_percepciones_iva">
          <span class="et">Retenciones y percepciones de IVA</span>
          <strong>{{ money(datos.totales.retenciones_percepciones_iva) }}</strong>
          <span class="pie">a favor: saldo total {{ money(datos.totales.saldo_a_favor_total) }}</span>
        </div>
        <div class="cifra" v-if="datos.totales.por_cuenta_de_otra_empresa?.comprobantes">
          <span class="et">Por cuenta de otra empresa</span>
          <strong>{{ money(datos.totales.por_cuenta_de_otra_empresa.iva) }}</strong>
          <span class="pie">{{ datos.totales.por_cuenta_de_otra_empresa.comprobantes }} factura(s): solo el IVA, no son gastos</span>
        </div>
        <div class="cifra">
          <span class="et">Estimado</span>
          <strong>{{ money(datos.totales.iva_estimado) }}</strong>
          <span class="pie">con la alícuota elegida al cargar</span>
        </div>
      </div>

      <!-- ── Lo que le falta al mes ─────────────────────────────────────── -->
      <div v-if="hayPendientes" class="card avisos">
        <div class="card-title">Lo que le falta a este mes</div>
        <p v-if="datos.pendientes.sin_tipo.cantidad" class="aviso">
          <strong>
            {{ datos.pendientes.sin_tipo.cantidad }} gasto(s) sin tipo de comprobante
          </strong>
          por {{ money(datos.pendientes.sin_tipo.monto) }}. Su IVA no se está
          contando: hasta que se diga qué comprobante los respalda, el total del
          mes está incompleto. Están abajo, en <a href="#" @click.prevent="verOtros = true">los demás gastos del mes</a>.
        </p>
        <p v-if="datos.pendientes.credito_sin_numero.cantidad" class="aviso">
          <strong>
            {{ datos.pendientes.credito_sin_numero.cantidad }} factura(s) con crédito y sin número
          </strong>
          ({{ money(datos.pendientes.credito_sin_numero.iva) }} de IVA). Sin el
          número no se pueden cruzar contra ARCA, y ese crédito queda sin respaldo.
        </p>
      </div>

      <!-- ── Por alícuota ───────────────────────────────────────────────── -->
      <div v-if="datos.por_alicuota.length" class="card">
        <div class="card-title">Por alícuota</div>
        <div class="tabla-scroll">
          <table class="tabla">
            <thead>
              <tr>
                <th>Alícuota</th>
                <th class="num">Comprobantes</th>
                <th class="num">Neto gravado</th>
                <th class="num">IVA</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(a, i) in datos.por_alicuota" :key="i">
                <td>
                  <template v-if="a.alicuota !== null">{{ alicuotaTexto(a.alicuota) }}%</template>
                  <span v-else class="sin">varias o sin dato</span>
                </td>
                <td class="num">{{ a.comprobantes }}</td>
                <td class="num">{{ money(a.neto) }}</td>
                <td class="num">{{ money(a.iva) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- ── El detalle: solo lo que da crédito ──────────────────────────────
           Las facturas A y M aparte de todo lo demás: mezcladas con las B,
           los tickets y los gastos sin tipo, la contadora de Falube no podía
           leer el crédito del mes (lo pidió el 21/10/2026). -->
      <div class="card">
        <div class="card-title">Facturas A y M del mes</div>
        <p v-if="!facturasConCredito.length" class="vacio">No hay facturas A ni M en este mes.</p>
        <div v-else class="tabla-scroll">
          <table class="tabla">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Proveedor</th>
                <th>Comprobante</th>
                <th>De</th>
                <th class="num">Total</th>
                <th class="num">Neto</th>
                <th class="num">IVA crédito</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="g in facturasConCredito" :key="`${g.origen}-${g.id}-${g.factura_id || 0}`" :class="{ apagada: !g.iva }">
                <td class="fecha">{{ fecha(g.fecha) }}</td>
                <td>{{ g.proveedor || "—" }}</td>
                <td>
                  <span v-if="g.clase === 'nota_credito'" class="chip falta">NC (resta)</span>
                  <span v-else-if="g.clase === 'nota_debito'" class="chip">ND</span>
                  <span v-if="g.tipo_comprobante" class="chip" :class="{ credito: discriminaIva(g.tipo_comprobante) }">
                    {{ etiquetaTipo(g.tipo_comprobante) }}
                  </span>
                  <span v-else class="chip falta">sin tipo</span>
                  <small v-if="g.nro_comprobante" class="nro">{{ g.nro_comprobante }}</small>
                </td>
                <td>
                  <span class="de">
                    <template v-if="g.origen === 'otra_empresa'">por cuenta de {{ g.empresa || "otra empresa" }} (solo IVA)</template>
                    <template v-else>{{ g.origen === "obra" ? (g.obra || "obra") : "administrativo" }}</template>
                  </span>
                </td>
                <td class="num">{{ money(g.total) }}</td>
                <td class="num">{{ g.neto_gravado === null ? "—" : money(g.neto_gravado) }}</td>
                <td class="num">
                  <template v-if="g.iva">
                    {{ money(g.iva) }}
                    <span class="origen" :class="g.iva_origen">
                      {{ g.iva_origen === "arca" ? "ARCA" : "estimado" }}
                    </span>
                  </template>
                  <span v-else class="sin">—</span>
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr class="pie-tabla">
                <td colspan="4">{{ facturasConCredito.length }} comprobante(s)</td>
                <td class="num">{{ money(sumaCredito.total) }}</td>
                <td class="num">{{ money(sumaCredito.neto) }}</td>
                <td class="num">{{ money(sumaCredito.iva) }}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p class="nota">{{ datos.nota }}</p>
      </div>

      <!-- ── Lo que no da crédito, aparte y cerrado ───────────────────────── -->
      <div v-if="otrosGastos.length" class="card">
        <div class="titulo-otros">
          <div>
            <div class="card-title">Los demás gastos del mes</div>
            <p class="sub-otros">
              No dan crédito fiscal: facturas B y C, tickets, sin comprobante
              <template v-if="cantidadSinTipo">y {{ cantidadSinTipo }} todavía sin tipo, que van primero</template>.
              {{ otrosGastos.length }} gasto(s) por {{ money(sumaOtros) }}.
            </p>
          </div>
          <button type="button" class="ver" @click="verOtros = !verOtros">
            {{ verOtros ? "Ocultar" : "Ver" }}
          </button>
        </div>
        <div v-if="verOtros" class="tabla-scroll">
          <table class="tabla">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Proveedor</th>
                <th>Comprobante</th>
                <th>De</th>
                <th class="num">Total</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="g in otrosGastos" :key="`${g.origen}-${g.id}-${g.factura_id || 0}`">
                <td class="fecha">{{ fecha(g.fecha) }}</td>
                <td>{{ g.proveedor || "—" }}</td>
                <td>
                  <span v-if="g.tipo_comprobante" class="chip">{{ etiquetaTipo(g.tipo_comprobante) }}</span>
                  <span v-else class="chip falta">sin tipo</span>
                  <small v-if="g.nro_comprobante" class="nro">{{ g.nro_comprobante }}</small>
                </td>
                <td><span class="de">{{ g.origen === "obra" ? (g.obra || "obra") : "administrativo" }}</span></td>
                <td class="num">{{ money(g.total) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- ── Mes a mes ──────────────────────────────────────────────────── -->
      <div v-if="resumen.length" class="card">
        <div class="card-title">Últimos 12 meses</div>
        <div class="tabla-scroll">
          <table class="tabla">
            <thead>
              <tr>
                <th>Mes</th>
                <th class="num">IVA crédito</th>
                <th class="num">Comprobantes</th>
                <th class="num">Sin tipo</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="m in resumen" :key="m.mes"
                :class="{ actual: m.mes === mes }"
                class="fila-mes" @click="irAMes(m.mes)"
              >
                <td>{{ nombreMes(m.mes) }}</td>
                <td class="num">{{ money(m.iva_credito) }}</td>
                <td class="num">{{ m.comprobantes_con_credito }}</td>
                <td class="num">
                  <span v-if="m.sin_tipo" class="pend">{{ m.sin_tipo }}</span>
                  <span v-else class="sin">—</span>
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
import { hoyArgentina } from "../utils/fechas.js";
import { discriminaIva, alicuotaTexto, TIPOS_COMPROBANTE } from "../utils/iva.js";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export default {
  name: "IvaCreditoView",
  data() {
    return {
      mes: hoyArgentina().slice(0, 7),
      datos: null,
      resumen: [],
      cargando: true,
      error: "",
      verOtros: false,
    };
  },
  computed: {
    hayPendientes() {
      const p = this.datos?.pendientes;
      return Boolean(p && (p.sin_tipo.cantidad || p.credito_sin_numero.cantidad));
    },
    // Las A y M, con IVA o sin él (una exenta también es A): es lo que suma
    // el crédito, así el pie de la lista da lo mismo que la cifra de arriba.
    facturasConCredito() {
      return (this.datos?.detalle || []).filter((g) => discriminaIva(g.tipo_comprobante));
    },
    // Lo demás, con los que no tienen tipo primero: son los que hay que completar.
    otrosGastos() {
      return (this.datos?.detalle || [])
        .filter((g) => !discriminaIva(g.tipo_comprobante))
        .sort((a, b) => (a.tipo_comprobante ? 1 : 0) - (b.tipo_comprobante ? 1 : 0)
          || String(a.fecha).localeCompare(String(b.fecha)));
    },
    cantidadSinTipo() {
      return this.otrosGastos.filter((g) => !g.tipo_comprobante).length;
    },
    sumaCredito() {
      const s = (k) => this.facturasConCredito.reduce((a, g) => a + (Number(g[k]) || 0), 0);
      return { total: s("total"), neto: s("neto_gravado"), iva: s("iva") };
    },
    sumaOtros() {
      return this.otrosGastos.reduce((a, g) => a + (Number(g.total) || 0), 0);
    },
  },
  mounted() {
    this.traer();
    this.traerResumen();
  },
  methods: {
    discriminaIva,
    alicuotaTexto,

    async traer() {
      this.cargando = true;
      this.error = "";
      try {
        const { data } = await api.get("/iva/credito", { params: { mes: this.mes } });
        this.datos = data;
      } catch (e) {
        this.error = e?.response?.data?.error || "No se pudo traer el IVA del mes.";
      } finally {
        this.cargando = false;
      }
    },

    async traerResumen() {
      try {
        const { data } = await api.get("/iva/credito/resumen", { params: { meses: 12 } });
        // El más reciente arriba: es el que se está trabajando.
        this.resumen = (data.meses || []).slice().reverse();
      } catch {
        this.resumen = [];
      }
    },

    irAMes(m) {
      this.mes = m;
      this.traer();
      window.scrollTo({ top: 0, behavior: "smooth" });
    },

    etiquetaTipo(t) {
      const x = TIPOS_COMPROBANTE.find((o) => o.valor === t);
      if (!x) return t;
      return x.valor.length === 1 ? `Factura ${x.valor}` : x.texto;
    },
    money(v) {
      return "$ " + Number(v || 0).toLocaleString("es-AR", {
        minimumFractionDigits: 2, maximumFractionDigits: 2,
      });
    },
    fecha(f) {
      if (!f) return "—";
      const [a, m, d] = String(f).slice(0, 10).split("-");
      return `${d}/${m}/${a}`;
    },
    nombreMes(m) {
      const [a, mm] = m.split("-");
      return `${MESES[Number(mm) - 1]} ${a}`;
    },
  },
};
</script>

<style scoped>
.iva { display: flex; flex-direction: column; gap: 18px; }
.estado, .vacio { color: var(--color-text-muted); margin: 0; }

.cabecera { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; }
.titulo { margin: 0; color: var(--color-text); }
.sub { margin: 4px 0 0; max-width: 60ch; font-size: 0.88rem; line-height: 1.5; color: var(--color-text-muted); }
.selector-mes { display: flex; flex-direction: column; gap: 4px; font-size: 0.78rem; font-weight: 600; color: var(--color-text-muted); }
.selector-mes input {
  padding: 8px 10px; border-radius: 8px; font: inherit; font-size: 0.95rem;
  border: 1px solid var(--color-surface-2); background: var(--color-surface); color: var(--color-text);
}

.cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
.cifra {
  background: var(--color-surface); border-radius: var(--radius-md); box-shadow: var(--shadow-card);
  padding: 14px 16px; display: flex; flex-direction: column; gap: 4px;
  border-top: 3px solid var(--color-accent-dim);
}
.cifra.principal { border-top-color: var(--color-accent); }
.cifra .et { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; color: var(--color-text-muted); }
.cifra strong { font-size: clamp(1rem, 2.1vw, 1.28rem); white-space: nowrap; font-variant-numeric: tabular-nums; color: var(--color-text); }
.cifra .pie { font-size: 0.76rem; color: var(--color-text-muted); }

.avisos { border-left: 3px solid var(--color-yellow); }
.aviso { margin: 0 0 8px; line-height: 1.55; font-size: 0.9rem; }
.aviso:last-child { margin-bottom: 0; }

.tabla-scroll { overflow-x: auto; }
.tabla { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
.tabla th {
  text-align: left; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em;
  color: var(--color-text-muted); font-weight: 600; padding: 6px 12px 8px 0;
  border-bottom: 1px solid var(--color-surface-2);
}
.tabla td { padding: 9px 12px 9px 0; border-bottom: 1px solid var(--color-surface-2); vertical-align: top; }
.tabla tr:last-child td { border-bottom: none; }
.tabla .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.fecha { white-space: nowrap; }
.apagada td { color: var(--color-text-muted); }

.chip {
  display: inline-block; font-size: 0.72rem; font-weight: 700; border-radius: 999px;
  padding: 1px 8px; background: var(--color-surface-2); color: var(--color-text);
}
.chip.credito { background: var(--color-accent); color: #fff; }
.chip.falta { background: var(--color-yellow); color: #fff; }
.nro { display: block; margin-top: 2px; color: var(--color-text-muted); font-size: 0.74rem; }
.de { font-size: 0.82rem; color: var(--color-text-muted); }

.origen {
  display: block; margin-top: 2px; font-size: 0.66rem; text-transform: uppercase;
  letter-spacing: 0.04em; font-weight: 700; color: var(--color-text-muted);
}
.origen.arca { color: var(--color-green); }
.sin { color: var(--color-text-muted); }
.pend {
  background: var(--color-yellow); color: #fff; border-radius: 999px;
  padding: 1px 8px; font-size: 0.76rem; font-weight: 700;
}

.pie-tabla td { font-weight: 700; border-top: 2px solid var(--color-surface-2); border-bottom: none; padding-top: 10px; }
.titulo-otros { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.sub-otros { margin: 2px 0 0; font-size: 0.85rem; line-height: 1.5; color: var(--color-text-muted); }
.ver {
  flex: none; padding: 6px 14px; border-radius: 8px; font: inherit; font-size: 0.85rem; font-weight: 600; cursor: pointer;
  border: 1px solid var(--color-surface-2); background: var(--color-surface); color: var(--color-text);
}
.ver:hover { background: var(--color-accent-dim); }

.fila-mes { cursor: pointer; }
.fila-mes:hover td { background: var(--color-accent-dim); }
.fila-mes.actual td { font-weight: 700; }

.nota {
  margin: 14px 0 0; font-size: 0.82rem; line-height: 1.55; color: var(--color-text-muted);
  border-left: 3px solid var(--color-accent-dim); padding-left: 12px;
}
</style>
