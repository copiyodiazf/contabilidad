<template>
  <div class="panel">
    <p v-if="cargando" class="estado">Cargando…</p>

    <!-- Sistema recién puesto: no hay nada que resumir todavía. -->
    <div v-else-if="datos.vacio" class="card arranque">
      <div class="card-title">Bienvenida al {{ sistema }}</div>
      <p>{{ datos.mensaje }}</p>
      <p class="chico">
        Todo lo demás —costos, certificados, informes, contabilidad— cuelga de
        una obra. Cargá la primera y esta pantalla empieza a llenarse sola.
      </p>
      <router-link :to="{ name: 'CrearObra' }" class="btn-action btn-user">
        <i class="fas fa-plus"></i> Cargar la primera obra
      </router-link>
    </div>

    <template v-else>
      <!-- ── Cómo viene la empresa ─────────────────────────────────────── -->
      <div class="cifras">
        <div class="cifra">
          <span class="et">Contratado</span>
          <strong>{{ money(t.contrato) }}</strong>
          <span class="pie">{{ t.obras_activas }} de {{ t.obras }} obras activas</span>
        </div>
        <div class="cifra">
          <span class="et">Certificado</span>
          <strong>{{ money(t.certificado) }}</strong>
          <span class="pie">{{ pct(t.certificado, t.contrato) }} del contrato</span>
        </div>
        <div class="cifra">
          <span class="et">Por cobrar</span>
          <strong>{{ money(t.por_cobrar) }}</strong>
          <span class="pie">certificado y todavía no cobrado</span>
        </div>
        <div class="cifra">
          <span class="et">Costo incurrido</span>
          <strong>{{ money(t.costo) }}</strong>
          <span class="pie">{{ t.gastos }} gastos cargados</span>
        </div>
        <div class="cifra" :class="t.margen < 0 ? 'mala' : 'buena'">
          <span class="et">Margen a la fecha</span>
          <strong>{{ money(t.margen) }}</strong>
          <span class="pie">{{ pct(t.margen, t.certificado) }} de lo certificado</span>
        </div>
      </div>

      <!-- ── Cheques: lo que hay que tener en el banco ─────────────────── -->
      <div v-if="cheques.length" class="card">
        <div class="card-title">Cheques a debitar</div>
        <div class="cheques-panel">
          <router-link v-for="p in cheques" :key="p.clave" :to="{ name: 'Cheques', query: { periodo: p.clave } }"
                       :class="['ch-periodo', p.clave]">
            <span class="et">{{ p.nombre }}</span>
            <strong>{{ money(p.total) }}</strong>
            <span class="pie">{{ p.cantidad }} cheque{{ p.cantidad === 1 ? '' : 's' }}</span>
          </router-link>
        </div>
      </div>

      <!-- ── Obra por obra ─────────────────────────────────────────────── -->
      <div class="card">
        <div class="card-title">Obras</div>
        <div class="tabla-scroll">
          <table class="tabla">
            <thead>
              <tr>
                <th>Obra</th>
                <th class="num">Contrato</th>
                <th class="num">Certificado</th>
                <th class="num">Costo</th>
                <th class="num">Margen</th>
                <th>Falta</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="o in datos.obras" :key="o.id" :class="{ inactiva: !o.activa }">
                <td class="nombre">
                  <router-link :to="{ name: 'CostoRealObra', params: { obraId: o.id } }">
                    {{ o.nombre }}
                  </router-link>
                  <span v-if="!o.activa" class="baja">dada de baja</span>
                </td>
                <td class="num">{{ money(o.contrato) }}</td>
                <td class="num">
                  {{ money(o.certificado) }}
                  <span class="sub">{{ pct(o.certificado, o.contrato) }}</span>
                </td>
                <td class="num">{{ money(o.costo) }}</td>
                <td class="num" :class="o.margen < 0 ? 'rojo' : ''">{{ money(o.margen) }}</td>
                <td>
                  <span v-if="!o.pendientes.length" class="ok">—</span>
                  <span v-else class="pend">{{ o.pendientes.length }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="nota">{{ datos.nota }}</p>
      </div>

      <!-- ── Qué falta, agrupado por obra ──────────────────────────────── -->
      <div v-if="datos.pendientes.length" class="card faltantes">
        <div class="card-title">
          Falta completar
          <span class="cuenta">{{ datos.pendientes.length }}</span>
        </div>
        <p class="chico">
          Nada de esto rompe el sistema. Cada uno hace que un número salga vacío
          o incompleto, y dice cuál.
        </p>
        <div v-for="g in porObra" :key="g.obra_id" class="grupo">
          <div class="falta-obra">{{ g.obra }}</div>
          <ul>
            <li v-for="(p, i) in g.items" :key="i">
              <span class="falta-que">{{ p.que }}</span>
              <span class="falta-por">{{ p.consecuencia }}</span>
            </li>
          </ul>
        </div>
      </div>
      <div v-else class="card completo">
        <strong>No falta cargar nada.</strong>
        Todas las obras tienen mapeo, presupuesto, fecha de activación y el
        fondo de reparo definido.
      </div>
    </template>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { empresa } from "../config/empresa.js";

export default {
  name: "PanelInicioView",
  data() {
    return {
      cargando: true,
      sistema: empresa.sistema,
      datos: { vacio: true, obras: [], totales: {}, pendientes: [] },
      // Los cheques pendientes por período (routes/cheques.js → /vencimientos).
      cheques: [],
    };
  },
  computed: {
    t() { return this.datos.totales || {}; },
    // Agrupados por obra: la lista plana repetía el nombre en cada renglón y
    // empujaba la tabla de obras fuera de la pantalla.
    porObra() {
      const m = new Map();
      for (const p of this.datos.pendientes || []) {
        if (!m.has(p.obra_id)) m.set(p.obra_id, { obra_id: p.obra_id, obra: p.obra, items: [] });
        m.get(p.obra_id).items.push(p);
      }
      return [...m.values()];
    },
  },
  mounted() { this.traer(); this.traerCheques(); },
  methods: {
    async traerCheques() {
      try {
        const { data } = await api.get("/cheques/vencimientos");
        this.cheques = data.periodos || [];
      } catch { this.cheques = []; }
    },
    async traer() {
      try {
        const { data } = await api.get("/panel");
        this.datos = data;
      } catch {
        // Sin toast: el panel es lo primero que se ve al entrar y un cartel de
        // error rojo en la cara no ayuda a nadie. Se muestra el estado vacío.
        this.datos = {
          vacio: true,
          mensaje: "No se pudo traer el resumen. Probá recargar la página.",
          obras: [], totales: {}, pendientes: [],
        };
      } finally { this.cargando = false; }
    },
    money(v) {
      return "$ " + Number(v || 0).toLocaleString("es-AR", {
        minimumFractionDigits: 2, maximumFractionDigits: 2,
      });
    },
    // Sin base no hay porcentaje: se dice, no se muestra 0% ni NaN.
    pct(parte, total) {
      const t = Number(total || 0);
      if (!t) return "—";
      return (Number(parte || 0) / t * 100).toFixed(1).replace(".", ",") + "%";
    },
  },
};
</script>

<style scoped>
.cheques-panel { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.ch-periodo { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border-radius: 10px;
  border: 1px solid var(--color-surface-2, #e2e8f0); text-decoration: none; color: inherit; }
.ch-periodo:hover { background: #f8fafc; }
.ch-periodo .et { font-size: 0.76rem; font-weight: 700; color: var(--color-text-muted, #64748b); text-transform: uppercase; }
.ch-periodo strong { font-size: 1.05rem; color: var(--color-accent, #1e3a5f); }
.ch-periodo .pie { font-size: 0.75rem; color: var(--color-text-muted, #64748b); }
.ch-periodo.vencidos strong { color: #b91c1c; }
.panel { display: flex; flex-direction: column; gap: 18px; }
.estado { color: var(--color-text-muted); }
.chico { font-size: 0.86rem; line-height: 1.55; color: var(--color-text-muted); margin: 0 0 12px; }

/* ── Las cifras de arriba ───────────────────────────────────────────── */
.cifras {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(215px, 1fr));
  gap: 12px;
}
.cifra {
  background: var(--color-surface);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-card);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-top: 3px solid var(--color-accent-dim);
}
.cifra .et {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  font-weight: 600;
  color: var(--color-text-muted);
}
.cifra strong {
  /* Los importes de obra pública llegan a diez dígitos. Sin el nowrap, el
     signo $ se queda solo en una línea y el número cae abajo. */
  font-size: clamp(1rem, 2.1vw, 1.28rem);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  color: var(--color-text);
}
.cifra .pie { font-size: 0.76rem; color: var(--color-text-muted); }
.cifra.buena { border-top-color: var(--color-green); }
.cifra.mala { border-top-color: var(--color-red); }
.cifra.mala strong { color: var(--color-red); }

/* ── Lo que falta ───────────────────────────────────────────────────── */
.faltantes .cuenta {
  display: inline-block;
  margin-left: 8px;
  background: var(--color-yellow);
  color: #fff;
  border-radius: 999px;
  padding: 1px 9px;
  font-size: 0.78rem;
  font-weight: 700;
  vertical-align: middle;
}
.grupo { margin-bottom: 16px; }
.grupo:last-child { margin-bottom: 0; }
.faltantes ul { list-style: none; margin: 0; padding: 0; }
.faltantes li {
  padding: 7px 0 7px 14px;
  border-left: 3px solid var(--color-yellow);
  margin-bottom: 4px;
}
.falta-obra {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--color-text-muted);
  font-weight: 700;
  padding-bottom: 5px;
  border-bottom: 1px solid var(--color-surface-2);
  margin-bottom: 7px;
}
.falta-que { display: block; font-weight: 600; }
.falta-por {
  display: block;
  font-size: 0.84rem;
  line-height: 1.5;
  color: var(--color-text-muted);
}

.completo { border-left: 3px solid var(--color-green); }

/* ── La tabla ───────────────────────────────────────────────────────── */
.tabla-scroll { overflow-x: auto; }
.tabla { width: 100%; border-collapse: collapse; }
.tabla th {
  text-align: left;
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--color-text-muted);
  font-weight: 600;
  padding: 6px 12px 8px 0;
  border-bottom: 1px solid var(--color-surface-2);
}
.tabla td {
  padding: 11px 12px 11px 0;
  border-bottom: 1px solid var(--color-surface-2);
}
.tabla tr:last-child td { border-bottom: none; }
.tabla .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.tabla .nombre a { font-weight: 600; color: var(--color-accent); text-decoration: none; }
.tabla .nombre a:hover { text-decoration: underline; }
.tabla .sub { display: block; font-size: 0.74rem; color: var(--color-text-muted); }
.tabla .rojo { color: var(--color-red); font-weight: 600; }
.tabla .inactiva { opacity: 0.6; }
.baja {
  margin-left: 6px;
  font-size: 0.68rem;
  text-transform: uppercase;
  color: var(--color-text-muted);
}
.ok { color: var(--color-text-muted); }
.pend {
  background: var(--color-yellow);
  color: #fff;
  border-radius: 999px;
  padding: 1px 8px;
  font-size: 0.76rem;
  font-weight: 700;
}

.nota {
  margin: 14px 0 0;
  font-size: 0.82rem;
  line-height: 1.55;
  color: var(--color-text-muted);
  border-left: 3px solid var(--color-accent-dim);
  padding-left: 12px;
}

.arranque .btn-action { display: inline-block; margin-top: 10px; text-decoration: none; }
</style>
