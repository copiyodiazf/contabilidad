// Cruzar los comprobantes de ARCA contra los gastos del sistema.
//
// ── Lo que busca ─────────────────────────────────────────────────────────
//
//   1. La factura que está en ARCA y NO en el sistema. Es el hallazgo caro:
//      la obra parece más barata de lo que es, el margen mejor de lo que es,
//      y se pierde el IVA crédito fiscal si no se computa a tiempo.
//   2. El gasto cargado sin factura fiscal detrás.
//   3. La diferencia de importe entre lo cargado y lo facturado.
//
// ── Por qué es determinista y no "inteligente" ───────────────────────────
//
// Cruzar mal una factura contra el gasto equivocado es peor que no cruzarla:
// el que revisa la da por buena y el error queda. Así que puntúa por
// coincidencias verificables —número, importe, CUIT, fecha— y cuando no
// alcanza para estar seguro, lo dice y deja que decida una persona.
//
// Mismo criterio que el conciliador bancario, que ya funciona así.

const TOLERANCIA_IMPORTE = 0.5; // medio peso: redondeos, no diferencias

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const aNumero = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

// Cuánto vale cada coincidencia. El número de comprobante pesa más que todo
// lo demás junto porque es lo único realmente identificatorio: dos gastos
// pueden tener el mismo importe y el mismo día, pero no el mismo número.
export const PUNTOS = {
  numeroExacto: 60,
  numeroSinCeros: 45,   // "127" contra "0003-00000127"
  importeExacto: 30,
  cuitExacto: 25,
  proveedorParecido: 12,
  mismoDia: 10,
  hasta7Dias: 6,
  hasta30Dias: 3,
};

// Debajo de esto no se propone nada: media coincidencia es peor que ninguna.
const UMBRAL_MINIMO = 45;
const UMBRAL_ALTA = 85;
const UMBRAL_MEDIA = 60;

export function confianzaDe(puntos) {
  if (puntos >= UMBRAL_ALTA) return "alta";
  if (puntos >= UMBRAL_MEDIA) return "media";
  return "baja";
}

export function normalizar(texto) {
  return String(texto ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/\b(S\.?R\.?L|S\.?A\.?|SAS|SRL|SA)\b/g, "")  // las siglas no distinguen
    .replace(/[^A-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Los dígitos de un número de comprobante, sin ceros a la izquierda. */
export function digitosDe(v) {
  const s = String(v ?? "").replace(/\D/g, "");
  return s.replace(/^0+/, "") || (s ? "0" : "");
}

export function mismoImporte(a, b) {
  return Math.abs(aNumero(a) - aNumero(b)) <= TOLERANCIA_IMPORTE;
}

export function diasEntre(a, b) {
  if (!a || !b) return null;
  const p = (f) => {
    const [y, m, d] = String(f).slice(0, 10).split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round(Math.abs(p(a) - p(b)) / 86400000);
}

/**
 * Propone el gasto que corresponde a un comprobante de ARCA.
 *
 * @param {Object} comprobante  el de ARCA
 * @param {Array}  gastos       candidatos: { id, tipo_registro, fecha, monto_total,
 *                              nro_comprobante, proveedor, proveedor_cuit }
 * @param {Set}    usados       ids ya asignados a otro comprobante
 */
// "Nota de Crédito A" → nota_credito; "Nota de Débito B" → nota_debito; lo demás, factura.
export function claseDeTipoArca(tipo) {
  const s = String(tipo || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  if (/CREDITO/.test(s)) return "nota_credito";
  if (/DEBITO/.test(s)) return "nota_debito";
  // Por código de AFIP: 3, 8, 13, 53 son NC; 2, 7, 12, 52 son ND.
  const cod = Number((s.match(/^(\d{1,3})\b/) || [])[1]);
  if ([3, 8, 13, 53].includes(cod)) return "nota_credito";
  if ([2, 7, 12, 52].includes(cod)) return "nota_debito";
  return "factura";
}

export function proponer(comprobante, gastos = [], usados = new Set()) {
  const nroArca = digitosDe(comprobante.numeroCompleto?.() ?? comprobante.numero);
  const nroCorto = digitosDe(comprobante.numero);
  const totalArca = aNumero(comprobante.importe_total);
  const cuitArca = String(comprobante.cuit_contraparte || "").replace(/\D/g, "");
  const razonArca = normalizar(comprobante.razon_social);

  const candidatos = [];
  const claseArca = claseDeTipoArca(comprobante.tipo_comprobante);

  for (const g of gastos) {
    const clave = `${g.tipo_registro || "gasto"}:${g.id}`;
    if (usados.has(clave)) continue;
    // Una nota de crédito de ARCA solo se cruza con una nota de crédito
    // cargada, y una factura con una factura: el importe puede coincidir por
    // casualidad y el signo es el opuesto.
    if ((g.clase || "factura") !== claseArca) continue;

    let puntos = 0;
    const motivos = [];

    // ── El número de comprobante ──────────────────────────────────────
    const nroGasto = digitosDe(g.nro_comprobante);
    if (nroGasto) {
      if (nroArca && nroGasto === nroArca) {
        puntos += PUNTOS.numeroExacto;
        motivos.push("el número de comprobante coincide");
      } else if (nroCorto && nroGasto === nroCorto) {
        // El gasto suele tener solo "127" y ARCA "0003-00000127".
        puntos += PUNTOS.numeroSinCeros;
        motivos.push("el número coincide sin el punto de venta");
      } else if (nroArca && (nroArca.endsWith(nroGasto) || nroGasto.endsWith(nroArca))) {
        puntos += PUNTOS.numeroSinCeros;
        motivos.push("el número coincide en su parte final");
      }
    }

    // ── El importe ────────────────────────────────────────────────────
    if (mismoImporte(totalArca, g.monto_total)) {
      puntos += PUNTOS.importeExacto;
      motivos.push("el importe es el mismo");
    }

    // ── El CUIT ───────────────────────────────────────────────────────
    const cuitGasto = String(g.proveedor_cuit || "").replace(/\D/g, "");
    if (cuitArca && cuitGasto && cuitArca === cuitGasto) {
      puntos += PUNTOS.cuitExacto;
      motivos.push("el CUIT del proveedor coincide");
    } else if (razonArca && g.proveedor) {
      const p = normalizar(g.proveedor);
      if (p && (razonArca.includes(p) || p.includes(razonArca))) {
        // Vale poco a propósito: el nombre está escrito a mano y dos
        // proveedores parecidos son fáciles de confundir.
        puntos += PUNTOS.proveedorParecido;
        motivos.push("el nombre del proveedor se parece");
      }
    }

    // ── La fecha ──────────────────────────────────────────────────────
    const dias = diasEntre(comprobante.fecha, g.fecha);
    if (dias !== null) {
      if (dias === 0) { puntos += PUNTOS.mismoDia; motivos.push("misma fecha"); }
      else if (dias <= 7) { puntos += PUNTOS.hasta7Dias; motivos.push(`${dias} día(s) de diferencia`); }
      else if (dias <= 30) { puntos += PUNTOS.hasta30Dias; motivos.push(`${dias} días de diferencia`); }
    }

    if (puntos >= UMBRAL_MINIMO) {
      candidatos.push({
        gasto: g,
        clave,
        puntos,
        confianza: confianzaDe(puntos),
        motivo: motivos.join(", "),
        diferencia_importe: r2(totalArca - aNumero(g.monto_total)),
      });
    }
  }

  candidatos.sort((a, b) => b.puntos - a.puntos);
  const mejor = candidatos[0] || null;

  // Dos candidatos igual de buenos NO es un cruce: es una decisión que tiene
  // que tomar una persona. Proponer el primero sería elegir al azar.
  if (mejor && candidatos[1] && candidatos[1].puntos === mejor.puntos) {
    return {
      propuesta: null,
      empate: candidatos.slice(0, 3),
      motivo:
        `Hay ${candidatos.filter((c) => c.puntos === mejor.puntos).length} gastos que encajan ` +
        `igual de bien. Hay que elegir a mano.`,
    };
  }

  return { propuesta: mejor, alternativas: candidatos.slice(1, 3), empate: null };
}

/**
 * Cruza una tanda entera.
 *
 * Dos pasadas: primero se reservan los cruces de confianza ALTA, y recién
 * después se buscan los flojos entre lo que quedó libre. Sin esto, un cruce
 * dudoso puede quedarse con el gasto que otro comprobante necesitaba con
 * certeza, y el bueno queda sin pareja.
 */
export function cruzarLote(comprobantes, gastos) {
  const usados = new Set();
  const resultados = new Map();

  for (const vuelta of ["alta", "resto"]) {
    for (const c of comprobantes) {
      if (resultados.has(c.id ?? c.fila)) continue;
      const r = proponer(c, gastos, usados);
      if (!r.propuesta) {
        if (vuelta === "resto") {
          resultados.set(c.id ?? c.fila, {
            comprobante: c, propuesta: null,
            empate: r.empate || null,
            motivo: r.motivo || "No se encontró ningún gasto que se le parezca.",
          });
        }
        continue;
      }
      if (vuelta === "alta" && r.propuesta.confianza !== "alta") continue;

      usados.add(r.propuesta.clave);
      resultados.set(c.id ?? c.fila, { comprobante: c, ...r });
    }
  }

  const filas = [...resultados.values()];
  return {
    cruces: filas.filter((f) => f.propuesta),
    sin_gasto: filas.filter((f) => !f.propuesta),
    resumen: {
      total: comprobantes.length,
      cruzados: filas.filter((f) => f.propuesta).length,
      alta: filas.filter((f) => f.propuesta?.confianza === "alta").length,
      media: filas.filter((f) => f.propuesta?.confianza === "media").length,
      baja: filas.filter((f) => f.propuesta?.confianza === "baja").length,
      sin_gasto: filas.filter((f) => !f.propuesta).length,
      con_diferencia: filas.filter(
        (f) => f.propuesta && Math.abs(f.propuesta.diferencia_importe) > TOLERANCIA_IMPORTE
      ).length,
    },
  };
}

/**
 * El resumen que importa: cuánta plata hay en ARCA que el sistema no tiene.
 *
 * Es el número que justifica todo el módulo.
 */
export function resumenDeHallazgos(cruce, gastosSinComprobante = []) {
  const sinCargar = cruce.sin_gasto || [];
  const montoSinCargar = r2(
    sinCargar.reduce((s, f) => s + aNumero(f.comprobante.importe_total), 0)
  );
  const ivaSinCargar = r2(
    sinCargar.reduce((s, f) => s + aNumero(f.comprobante.iva), 0)
  );
  const diferencias = (cruce.cruces || []).filter(
    (f) => Math.abs(f.propuesta.diferencia_importe) > TOLERANCIA_IMPORTE
  );

  return {
    facturas_sin_cargar: sinCargar.length,
    monto_sin_cargar: montoSinCargar,
    // El crédito fiscal que se está perdiendo si no se computa a tiempo.
    iva_sin_computar: ivaSinCargar,
    gastos_sin_factura: gastosSinComprobante.length,
    con_diferencia_de_importe: diferencias.length,
    diferencias: diferencias.map((f) => ({
      comprobante: f.comprobante.numero,
      razon_social: f.comprobante.razon_social,
      en_arca: aNumero(f.comprobante.importe_total),
      en_el_sistema: aNumero(f.propuesta.gasto.monto_total),
      diferencia: f.propuesta.diferencia_importe,
    })),
  };
}

export const TOLERANCIA = TOLERANCIA_IMPORTE;
export const UMBRALES = { minimo: UMBRAL_MINIMO, alta: UMBRAL_ALTA, media: UMBRAL_MEDIA };
