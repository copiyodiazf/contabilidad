// Fondo de reparo: el saldo, el estado de las garantías y qué falta retener.
//
// ── Qué es ───────────────────────────────────────────────────────────────
//
// De cada certificado el comitente retiene un % (típicamente 5%) como garantía
// de que la obra no va a tener vicios ocultos. Se devuelve en dos partes: la
// mitad en la recepción provisoria y la otra mitad en la definitiva, un año
// después.
//
// Mientras tanto es un CRÉDITO de la empresa. Una obra de 200 millones tiene
// 10 millones ahí, que hoy no figuran como activo en ningún lado.
//
// ── Las tres modalidades ─────────────────────────────────────────────────
//
//   retenido    Le retienen la plata. Hay activo.
//   poliza      Presenta un seguro de caución en vez de que le retengan.
//               NO hay activo: no le retuvieron nada. Hay una prima (costo) y
//               una vigencia que hay que mirar.
//   no_aplica   El contrato no prevé fondo de reparo.
//   sin_definir El estado inicial. El sistema no informa nada y lo dice.
//
// Tratar 'poliza' como si fuera 'retenido' inventaría un activo que no existe;
// tratar 'retenido' como 'poliza' escondería uno que sí. Por eso la modalidad
// se elige por obra y arranca sin definir, en vez de asumir una.

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const aNumero = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export const MODALIDADES = {
  sin_definir: {
    etiqueta: "Sin definir",
    informa_activo: false,
    ayuda:
      "Todavía no se definió cómo maneja el fondo de reparo esta obra. Hasta que se elija, " +
      "el sistema no informa activo ni garantías: no hay forma de saber cuál de las dos cosas es.",
  },
  retenido: {
    etiqueta: "Retenido de los certificados",
    informa_activo: true,
    ayuda:
      "El comitente retiene el porcentaje de cada certificado. Esa plata es un crédito de la " +
      "empresa hasta que se devuelva.",
  },
  poliza: {
    etiqueta: "Sustituido por póliza de caución",
    informa_activo: false,
    ayuda:
      "En vez de retener, el comitente acepta un seguro de caución. No hay plata retenida y " +
      "por lo tanto no hay activo: lo que hay es la prima de la póliza (costo) y una vigencia " +
      "que si se vence puede frenar el cobro de los certificados.",
  },
  no_aplica: {
    etiqueta: "No aplica",
    informa_activo: false,
    ayuda: "El contrato de esta obra no prevé fondo de reparo.",
  },
};

/**
 * El saldo del fondo de reparo de una obra.
 *
 * @param {Array}  movimientos  filas de fondo_reparo_movimientos
 * @param {String} modalidad    la de la obra
 */
export function saldoDe(movimientos, modalidad = "sin_definir") {
  const m = MODALIDADES[modalidad] || MODALIDADES.sin_definir;

  let retenido = 0, devuelto = 0, ajustes = 0;
  const porInstancia = { recepcion_provisoria: 0, recepcion_definitiva: 0, otro: 0 };

  for (const mov of movimientos || []) {
    const i = aNumero(mov.importe);
    if (mov.tipo === "retencion") retenido += i;
    else if (mov.tipo === "devolucion") {
      devuelto += i;
      porInstancia[mov.motivo_devolucion || "otro"] =
        (porInstancia[mov.motivo_devolucion || "otro"] || 0) + i;
    } else if (mov.tipo === "ajuste") {
      // El ajuste corrige una carga vieja: SUMA al saldo. Para bajarlo se carga
      // una devolución con motivo "otro", que además obliga a explicar por qué.
      ajustes += i;
    }
  }

  const saldo = r2(retenido + ajustes - devuelto);

  const advertencias = [];
  if (saldo < -0.01) {
    advertencias.push(
      "El saldo da negativo: se devolvió más de lo que se retuvo. Hay algún movimiento " +
        "cargado de más o una retención que falta registrar."
    );
  }
  if (modalidad === "sin_definir" && (retenido > 0 || devuelto > 0)) {
    advertencias.push(
      "Hay movimientos cargados pero la obra no tiene definida la modalidad del fondo de reparo. " +
        "Mientras siga sin definir, el saldo no se informa como activo."
    );
  }
  if (modalidad === "poliza" && retenido > 0) {
    advertencias.push(
      "La obra dice que el fondo de reparo está sustituido por póliza, pero tiene retenciones " +
        "cargadas. Una de las dos cosas está mal: si se lo retuvieron, la modalidad es 'retenido'."
    );
  }

  return {
    modalidad,
    modalidad_etiqueta: m.etiqueta,
    retenido: r2(retenido),
    devuelto: r2(devuelto),
    ajustes: r2(ajustes),
    saldo,
    // El activo es el saldo SOLO si la modalidad lo justifica. Un saldo que no
    // es activo se sigue mostrando —para que se vea qué hay cargado— pero no
    // entra en ningún total de créditos.
    activo: m.informa_activo ? saldo : 0,
    es_activo: m.informa_activo,
    por_que_no_es_activo: m.informa_activo ? null : m.ayuda,
    devuelto_por_instancia: {
      recepcion_provisoria: r2(porInstancia.recepcion_provisoria),
      recepcion_definitiva: r2(porInstancia.recepcion_definitiva),
      otro: r2(porInstancia.otro),
    },
    movimientos: (movimientos || []).length,
    advertencias,
  };
}

/**
 * Qué certificados todavía no tienen la retención registrada.
 *
 * Es la lista de trabajo: por cada uno dice cuánto habría que retener según el
 * % de la obra, para que se cargue de a uno en vez de a mano con calculadora.
 *
 * Solo tiene sentido con modalidad 'retenido'. Con póliza no le retienen nada
 * y proponer retenciones sería empujar a cargar un activo inexistente.
 */
export function certificadosSinRetencion({ certificados, movimientos, porcentaje, modalidad }) {
  if (modalidad !== "retenido") return [];
  const pct = aNumero(porcentaje);
  if (pct <= 0) return [];

  const yaRetenidos = new Set(
    (movimientos || [])
      .filter((m) => m.tipo === "retencion" && m.certificado_id)
      .map((m) => Number(m.certificado_id))
  );

  return (certificados || [])
    .filter((c) => !yaRetenidos.has(Number(c.id)))
    .map((c) => {
      // La retención se calcula sobre el BRUTO certificado, no sobre el neto
      // que entra: el neto ya viene con retenciones aplicadas y calcular sobre
      // él daría un fondo de reparo más chico que el real.
      const base = aNumero(c.subtotal) || aNumero(c.monto);
      return {
        certificado_id: c.id,
        numero: c.numero,
        fecha_presentacion: c.fecha_presentacion,
        base,
        base_usada: aNumero(c.subtotal) ? "subtotal" : "monto",
        porcentaje: pct,
        retencion_sugerida: r2((base * pct) / 100),
      };
    });
}

/** Estado de una póliza a una fecha, mire lo que mire el campo `estado`. */
export function estadoPoliza(poliza, hoy) {
  const hasta = poliza?.fecha_vencimiento || null;
  const guardado = poliza?.estado || "vigente";

  // Una póliza devuelta o anulada ya no importa aunque la fecha haya pasado.
  if (guardado === "devuelta" || guardado === "anulada") {
    return { estado: guardado, dias: null, alerta: null };
  }

  if (!hasta) {
    return {
      estado: guardado,
      dias: null,
      alerta: "La póliza no tiene fecha de vencimiento cargada: no se puede avisar cuándo vence.",
    };
  }

  // Se restan strings de fecha, no objetos Date: `new Date("2026-09-02")` se
  // interpreta en UTC y en Argentina cae el día anterior.
  const dias = diasEntre(hoy, hasta);

  if (dias < 0) {
    return {
      estado: "vencida",
      dias,
      alerta:
        `Venció hace ${Math.abs(dias)} día(s). Una garantía vencida sin renovar le permite al ` +
        `comitente retener los certificados hasta que se regularice.`,
    };
  }
  if (dias <= 30) {
    return {
      estado: "vigente",
      dias,
      alerta: `Vence en ${dias} día(s). Hay que renovarla o pedir la devolución.`,
    };
  }
  return { estado: "vigente", dias, alerta: null };
}

// Días entre dos fechas "YYYY-MM-DD", contadas en UTC sobre las tres partes
// por separado. `new Date("2026-09-02")` se interpreta en UTC y en Argentina
// cae el día anterior, que es exactamente el error que arruina un vencimiento.
function aUTC(f) {
  const [a, m, d] = String(f).slice(0, 10).split("-").map(Number);
  return Date.UTC(a, m - 1, d);
}
function diasEntre(desde, hasta) {
  return Math.round((aUTC(hasta) - aUTC(desde)) / 86400000);
}

/** Suma varias obras: el crédito total de la empresa por fondo de reparo. */
export function consolidar(porObra) {
  const t = {
    retenido: 0,
    devuelto: 0,
    saldo: 0,
    activo: 0,
    obras_sin_definir: 0,
    obras_con_poliza: 0,
  };
  for (const o of porObra || []) {
    const s = o.fondo || o;
    t.retenido += aNumero(s.retenido);
    t.devuelto += aNumero(s.devuelto);
    t.saldo += aNumero(s.saldo);
    t.activo += aNumero(s.activo);
    if (s.modalidad === "sin_definir") t.obras_sin_definir++;
    if (s.modalidad === "poliza") t.obras_con_poliza++;
  }
  for (const k of ["retenido", "devuelto", "saldo", "activo"]) t[k] = r2(t[k]);
  return t;
}
