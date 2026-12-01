// Inversiones financieras y bienes de uso: los cálculos. Sin base: se prueba solo.
//
// ── Inversiones financieras ──────────────────────────────────────────────
//   Con tasa (plazo fijo, o un título que paga interés): el interés pactado
//   sale de capital × TNA × días / 365. Mientras está vigente se devenga de
//   forma lineal por días; al cobrarlo manda lo que se cobró de verdad.
//
//   Sin tasa (FCI, títulos, moneda extranjera): el resultado sale de comparar
//   lo invertido con el último valor cargado (las valuaciones periódicas) y,
//   al rescatar o vender, con lo que se cobró. Se puede rescatar en partes:
//   lo primero que vuelve es capital y el resultado se ve en el último
//   rescate (desgloseRescates). El plazo fijo se cobra de una vez.
//
// ── Bienes de uso ────────────────────────────────────────────────────────
//   Depreciación lineal: (valor de origen − valor residual) / vida útil.
//   El año de alta se deprecia completo y el de baja no, que es el criterio
//   impositivo habitual. Para repartirla en el tiempo (costo de una obra,
//   prorrateo) cada año se abre en meses iguales; el de alta, desde el mes
//   de alta hasta diciembre.

export const TIPOS_INVERSION = ["titulos", "moneda_extranjera", "plazo_fijo", "fci"];
export const NOMBRE_TIPO_INVERSION = {
  titulos: "Títulos valores", moneda_extranjera: "Moneda extranjera",
  plazo_fijo: "Plazo fijo", fci: "Fondo común de inversión",
};

export const CLASES_BIEN = {
  rodados: { texto: "Rodados", vida: 5 },
  maquinarias: { texto: "Maquinarias", vida: 10 },
  muebles_utiles: { texto: "Muebles y útiles", vida: 10 },
  computacion: { texto: "Equipos de computación", vida: 3 },
};

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const dia = (f) => String(f || "").slice(0, 10);
const utc = (f) => { const [a, m, d] = dia(f).split("-").map(Number); return Date.UTC(a, m - 1, d); };
export const diasEntre = (desde, hasta) => Math.round((utc(hasta) - utc(desde)) / 864e5);
const anioDe = (f) => Number(dia(f).slice(0, 4));

// ── Inversiones financieras ──────────────────────────────────────────────

export function tieneTasa(inv) {
  return Number(inv.tna) > 0 && !!inv.fecha_vencimiento && diasEntre(inv.fecha_confeccion, inv.fecha_vencimiento) > 0;
}

// Los rescates de una inversión, en orden. Sin la lista (una inversión armada
// a mano, o de antes de que hubiera rescates) la cancelada vale como un solo
// rescate final por lo cobrado.
function rescatesDe(inv, rescates) {
  if (Array.isArray(rescates) && rescates.length) {
    return [...rescates]
      .map((x) => ({ id: x.id ?? null, fecha: dia(x.fecha), monto: r2(x.monto), final: !!x.final }))
      .sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.final - b.final) || ((a.id ?? 0) - (b.id ?? 0)));
  }
  if (inv.estado === "cancelada") {
    return [{ id: null, fecha: dia(inv.fecha_cancelacion), monto: r2(inv.monto_cobrado), final: true }];
  }
  return [];
}

/**
 * Cuánto de cada rescate es capital y cuánto resultado. Lo definió un socio
 * (12/11/2026): lo primero que vuelve es capital, y los intereses —o la
 * pérdida— aparecen en el último. Un rescate parcial devuelve capital hasta
 * agotarlo; si se pasa (el capital ya volvió entero), lo de más es ganancia.
 * El final devuelve el capital que quedaba, y la diferencia con lo cobrado es
 * el resultado.
 */
export function desgloseRescates(inv, rescates) {
  let vigente = r2(inv.capital);
  const lista = rescatesDe(inv, rescates).map((x) => {
    const capital = x.final ? vigente : r2(Math.min(x.monto, vigente));
    vigente = r2(vigente - capital);
    return { ...x, capital, resultado: r2(x.monto - capital) };
  });
  return {
    rescates: lista,
    capital_vigente: vigente,
    cobrado: r2(lista.reduce((s, x) => s + x.monto, 0)),
    resultado: r2(lista.reduce((s, x) => s + x.resultado, 0)),
    final: lista.find((x) => x.final) || null,
  };
}

/** El estado de una inversión a una fecha. `rescates`: los de models/RescateInversion. */
export function estadoInversion(inv, valuaciones = [], hoy, rescates) {
  const capital = r2(inv.capital);
  const d = desgloseRescates(inv, rescates);
  const cancelada = inv.estado === "cancelada";
  const r = {
    capital, moneda: inv.moneda || "ARS", cancelada,
    // Lo que sigue invertido después de los rescates parciales, y lo ya cobrado.
    capital_vigente: cancelada ? 0 : d.capital_vigente, cobrado: d.cobrado, rescates: d.rescates,
    interes_pactado: null, devengado: 0, a_devengar: 0,
    valor_actual: capital, ultima_valuacion: null,
    intereses_ganados: 0, intereses_perdidos: 0, resultado: 0, resultado_realizado: d.resultado,
    dias_totales: null, dias_transcurridos: null, vencida: false,
  };

  if (tieneTasa(inv)) {
    const total = diasEntre(inv.fecha_confeccion, inv.fecha_vencimiento);
    const pactado = r2(capital * (Number(inv.tna) / 100) * total / 365);
    r.interes_pactado = pactado;
    r.dias_totales = total;

    if (cancelada) {
      const real = r2(d.cobrado - capital);
      r.devengado = real;
      r.resultado = real;
      r.valor_actual = d.cobrado;
      r.diferencia_vs_pactado = r2(real - pactado);
    } else {
      const transcurridos = Math.min(Math.max(diasEntre(inv.fecha_confeccion, hoy), 0), total);
      r.dias_transcurridos = transcurridos;
      r.vencida = dia(hoy) >= dia(inv.fecha_vencimiento);
      r.devengado = r2(pactado * transcurridos / total);
      r.a_devengar = r2(pactado - r.devengado);
      r.resultado = r.devengado;
      r.valor_actual = r2(capital + r.devengado);
    }
  } else {
    const ordenadas = [...valuaciones].sort((a, b) => dia(a.fecha).localeCompare(dia(b.fecha)));
    const ultima = ordenadas[ordenadas.length - 1] || null;
    r.ultima_valuacion = ultima ? { fecha: dia(ultima.fecha), valor_total: r2(ultima.valor_total) } : null;
    if (cancelada) {
      r.valor_actual = d.cobrado;
      r.resultado = r2(d.cobrado - capital);
    } else {
      // Lo que queda invertido vale lo de la última valuación, si es posterior
      // al último rescate; si no, esa valuación era de antes de sacar plata y
      // ya no dice nada: queda el capital que sigue invertido.
      const ultimoRescate = d.rescates.length ? d.rescates[d.rescates.length - 1].fecha : null;
      const sirve = ultima && (!ultimoRescate || dia(ultima.fecha) >= ultimoRescate);
      r.valor_actual = sirve ? r2(ultima.valor_total) : d.capital_vigente;
      r.resultado = r2(d.resultado + r.valor_actual - d.capital_vigente);
    }
  }

  r.intereses_ganados = r2(Math.max(r.resultado, 0));
  r.intereses_perdidos = r2(Math.max(-r.resultado, 0));
  return r;
}

/**
 * El interés ganado (o la pérdida) de una inversión, por mes: { "AAAA-MM": importe }.
 * Es el criterio devengado del informe anual y de Intereses ganados.
 *   Con tasa (plazo fijo): se reparte por días entre la colocación y el fin
 *   (el cobro si se precanceló, si no el vencimiento). Vigente, solo hasta hoy
 *   y sobre lo pactado. Cobrada, manda lo cobrado − capital: si fue distinto
 *   de lo pactado, la diferencia queda repartida igual (se ajusta).
 *   Sin tasa (FCI, títulos, moneda): cada rescate en su mes, con lo que dejó
 *   de resultado (desgloseRescates: casi siempre el último); antes es solo una
 *   valuación.
 */
export function resultadoPorMes(inv, hoy, rescates) {
  const porMes = {};
  const capital = Number(inv.capital || 0);
  const d = desgloseRescates(inv, rescates);
  const cancelada = inv.estado === "cancelada" && !!d.final;
  if (!tieneTasa(inv)) {
    for (const x of d.rescates) {
      if (!x.resultado || !x.fecha) continue;
      const mes = x.fecha.slice(0, 7);
      porMes[mes] = r2((porMes[mes] || 0) + x.resultado);
    }
    return porMes;
  }
  const desde = dia(inv.fecha_confeccion);
  let fin = dia(inv.fecha_vencimiento);
  let total;
  if (cancelada) {
    if (d.final.fecha && d.final.fecha < fin) fin = d.final.fecha;
    total = d.cobrado - capital;
  } else {
    total = capital * (Number(inv.tna) / 100) * diasEntre(desde, dia(inv.fecha_vencimiento)) / 365;
  }
  const dias = diasEntre(desde, fin);
  if (!(dias > 0)) {
    if (total) porMes[fin.slice(0, 7)] = r2(total);
    return porMes;
  }
  // Vigente: lo devengado hasta hoy (lo pactado por día). Cobrada: todo.
  const tope = cancelada ? fin : (dia(hoy) < fin ? dia(hoy) : fin);
  const porDia = total / (cancelada ? dias : diasEntre(desde, dia(inv.fecha_vencimiento)));
  const hasta = (f) => Math.max(0, Math.min(diasEntre(desde, f), diasEntre(desde, tope)));
  let mes = desde.slice(0, 7), anterior = 0;
  while (mes <= tope.slice(0, 7)) {
    const acum = hasta(finDeMes(mes));
    const parte = r2((acum - anterior) * porDia);
    if (parte) porMes[mes] = parte;
    anterior = acum;
    const [a, m] = mes.split("-").map(Number);
    mes = m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`;
  }
  // Cobrada: que los meses sumen exacto lo cobrado − capital (los redondeos).
  if (cancelada) {
    const suma = Object.values(porMes).reduce((s, x) => s + x, 0);
    const ult = Object.keys(porMes).sort().pop() || fin.slice(0, 7);
    porMes[ult] = r2((porMes[ult] || 0) + (r2(total) - r2(suma)));
  }
  return porMes;
}

/** Totales por moneda: lo invertido vigente y los resultados. */
export function resumenInversiones(estados) {
  const vacio = () => ({ invertido_vigente: 0, valor_actual_vigente: 0, intereses_ganados: 0, intereses_perdidos: 0, a_devengar: 0 });
  const t = { ARS: vacio(), USD: vacio() };
  for (const e of estados) {
    const m = t[e.moneda] || t.ARS;
    if (!e.cancelada) { m.invertido_vigente += e.capital_vigente ?? e.capital; m.valor_actual_vigente += e.valor_actual; }
    m.intereses_ganados += e.intereses_ganados;
    m.intereses_perdidos += e.intereses_perdidos;
    m.a_devengar += e.a_devengar;
  }
  for (const m of Object.values(t)) for (const k of Object.keys(m)) m[k] = r2(m[k]);
  return t;
}

// ── Bienes de uso ────────────────────────────────────────────────────────

/**
 * El cuadro de depreciación año por año, hasta `hastaAnio` inclusive.
 * El año de alta cuenta completo; el de baja, no; y nunca se pasa de la vida útil.
 */
export function cuadroDepreciacion(bien, hastaAnio) {
  const base = Math.max(0, Number(bien.valor_origen) - Number(bien.valor_residual || 0));
  const vida = Math.max(1, Number(bien.vida_util_anios) || 1);
  const cuota = base / vida;
  const desde = anioDe(bien.fecha_alta);
  const finVida = desde + vida - 1;
  const ultimoConBaja = bien.fecha_baja ? anioDe(bien.fecha_baja) - 1 : Infinity;
  const hasta = Math.min(hastaAnio, finVida, ultimoConBaja);

  const filas = [];
  let acumulada = 0;
  for (let anio = desde; anio <= hasta; anio++) {
    // El último año de vida absorbe el redondeo: la acumulada termina justo en la base.
    const c = anio === finVida ? r2(base - acumulada) : r2(cuota);
    acumulada = r2(acumulada + c);
    filas.push({ anio, cuota: c, acumulada, valor_residual_contable: r2(Number(bien.valor_origen) - acumulada) });
  }
  return filas;
}

/** El estado de un bien de uso a una fecha. */
export function estadoBien(bien, hoy) {
  const anioHoy = anioDe(hoy);
  const base = Math.max(0, Number(bien.valor_origen) - Number(bien.valor_residual || 0));
  const vida = Math.max(1, Number(bien.vida_util_anios) || 1);
  const cuadro = cuadroDepreciacion(bien, anioHoy);
  const delEjercicio = cuadro.find((f) => f.anio === anioHoy)?.cuota || 0;
  const acumulada = cuadro.length ? cuadro[cuadro.length - 1].acumulada : 0;

  const r = {
    cuota_anual: r2(base / vida),
    depreciacion_ejercicio: r2(delEjercicio),
    depreciacion_acumulada: r2(acumulada),
    valor_residual_contable: r2(Number(bien.valor_origen) - acumulada),
    totalmente_depreciado: acumulada >= base - 0.01,
    dado_de_baja: !!bien.fecha_baja,
    resultado_baja: null,
    cuadro,
  };
  if (bien.fecha_baja && bien.valor_venta !== null && bien.valor_venta !== undefined && bien.valor_venta !== "") {
    r.resultado_baja = r2(Number(bien.valor_venta) - r.valor_residual_contable);
  }
  return r;
}

/**
 * La depreciación repartida por mes: { "2026-03": monto, ... } entre `desde` y
 * `hasta` (fechas, ambas inclusive por mes). Cada año depreciable se abre en
 * doce meses iguales. Es lo que suma al costo de una obra o entra al prorrateo.
 */
export function depreciacionPorMes(bien, desde, hasta) {
  const hastaMes = dia(hasta).slice(0, 7);
  const desdeMes = desde ? dia(desde).slice(0, 7) : null;
  const cuadro = cuadroDepreciacion(bien, anioDe(hasta));
  const anioAlta = anioDe(bien.fecha_alta);
  const mesAlta = Number(dia(bien.fecha_alta).slice(5, 7));
  const meses = {};
  for (const fila of cuadro) {
    // El año de alta va completo, pero repartido desde el mes de alta: antes
    // de comprarlo el bien no le cuesta nada a nadie.
    const primerMes = fila.anio === anioAlta ? mesAlta : 1;
    const mensual = fila.cuota / (13 - primerMes);
    for (let m = primerMes; m <= 12; m++) {
      const clave = `${fila.anio}-${String(m).padStart(2, "0")}`;
      if (clave > hastaMes) break;
      if (desdeMes && clave < desdeMes) continue;
      meses[clave] = r2((meses[clave] || 0) + mensual);
    }
  }
  return meses;
}

export function depreciacionEnRango(bien, desde, hasta) {
  return r2(Object.values(depreciacionPorMes(bien, desde, hasta)).reduce((s, v) => s + v, 0));
}

// Último día de un mes "AAAA-MM".
export function finDeMes(clave) {
  const [a, m] = clave.split("-").map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${clave}-${String(ultimo).padStart(2, "0")}`;
}
