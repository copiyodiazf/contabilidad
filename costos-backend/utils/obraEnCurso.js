// Obra en curso (WIP): el informe que compara lo ejecutado con lo facturado.
//
// ── Por qué existe ───────────────────────────────────────────────────────
//
// La RT 54 es obligatoria para ejercicios iniciados desde el 1/1/2025 y exige
// reconocer el ingreso de obra POR GRADO DE AVANCE, no por lo facturado. Lo
// devengado y todavía no facturado se presenta como "derechos a facturar",
// junto a las cuentas por cobrar.
//
// Sin este informe, el resultado del ejercicio es el que dan los certificados
// emitidos, que no tiene por qué parecerse a la realidad económica: una obra
// puede tener el 70% hecho y el 40% certificado, o al revés.
//
// ── Las dos mediciones ───────────────────────────────────────────────────
//
//   INGRESO GANADO = % de avance × precio de contrato
//   FACTURADO      = lo certificado a la fecha
//
//   ganado > facturado  →  hiciste trabajo que no facturaste.
//                          ACTIVO: "derechos a facturar" (underbilling).
//   facturado > ganado  →  cobraste por adelantado.
//                          PASIVO (overbilling).
//
// Esa diferencia es el asiento que el contador necesita al cierre de cada
// período, y hoy no lo está calculando nadie.
//
// ── De dónde sale cada número ────────────────────────────────────────────
//
//   precio de contrato, avance y certificado → sistema de certificaciones
//   costo incurrido                          → este sistema
//
// Faltaba uno: el COSTO TOTAL ESTIMADO de la obra. El pliego dice lo que MDF
// COBRA, no lo que espera GASTAR, y son cosas distintas. Ahora ese dato existe:
// es el presupuesto de obra (utils/presupuesto.js), y con el se puede proyectar
// el margen al cierre.
//
// Cuando la obra NO tiene presupuesto cargado, el margen proyectado sigue
// saliendo en null y el informe dice por que. Un margen proyectado inventado es
// peor que no tenerlo: se toma por bueno.

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const aNumero = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Arma el informe de una obra.
 *
 * @param {Object} avance         respuesta de la API de certificaciones
 * @param {Object} costos         { directo, admin_prorrateado, total } de acá
 * @param {Object} obra           la obra de este sistema
 * @param {number} [costoTotalEstimado]  el presupuesto de obra, si está cargado
 */
export function armarObraEnCurso({ avance, costos, obra, costoTotalEstimado = null }) {
  const t = avance?.totales || {};

  const precioContrato = aNumero(t.precio_contrato);
  const ingresoGanado = aNumero(t.ejecutado_importe);
  const facturado = aNumero(t.certificado_importe);
  const costoIncurrido = aNumero(costos?.total);

  const diferencia = r2(ingresoGanado - facturado);
  const avancePct = precioContrato > 0 ? r2((ingresoGanado / precioContrato) * 100) : 0;

  // El margen a la fecha compara lo GANADO con lo GASTADO. Comparar lo
  // facturado con lo gastado daría un margen que sube y baja según cuándo se
  // emitió el último certificado, que no es información sobre la obra.
  const margen = r2(ingresoGanado - costoIncurrido);
  const margenPct = ingresoGanado > 0 ? r2((margen / ingresoGanado) * 100) : null;

  const advertencias = [];
  if (precioContrato <= 0) {
    advertencias.push(
      "La obra no tiene precio de contrato cargado en el pliego: sin eso no se puede calcular el avance."
    );
  }
  if (t.items_sin_precio > 0) {
    advertencias.push(
      `Hay ${t.items_sin_precio} ítem(s) del pliego sin precio (excedentes reconocidos pero todavía sin ` +
        `negociar). Aportan cantidad pero no plata, así que el precio de contrato está incompleto.`
    );
  }
  if (costoIncurrido === 0 && ingresoGanado > 0) {
    advertencias.push(
      "No hay costos cargados para esta obra en el período. El margen que se muestra no es real."
    );
  }

  return {
    obra: { id: obra?.id, nombre: obra?.nombre },

    contrato: {
      precio: r2(precioContrato),
      avance_porcentaje: avancePct,
    },

    // Los cuatro números del WIP.
    ingreso_ganado: r2(ingresoGanado),
    facturado: r2(facturado),
    costo_incurrido: r2(costoIncurrido),

    posicion: {
      diferencia,
      // El nombre contable de la diferencia, que es lo que el contador
      // necesita para el asiento.
      tipo:
        diferencia > 0.01
          ? "derechos_a_facturar"
          : diferencia < -0.01
          ? "cobrado_por_adelantado"
          : "sin_desfasaje",
      etiqueta:
        diferencia > 0.01
          ? "Derechos a facturar (activo)"
          : diferencia < -0.01
          ? "Cobrado por adelantado (pasivo)"
          : "Sin desfasaje",
      explicacion:
        diferencia > 0.01
          ? `Se ejecutó $${r2(diferencia).toLocaleString("es-AR")} más de lo que se certificó. ` +
            `Es trabajo hecho que todavía no se facturó: contablemente es un activo.`
          : diferencia < -0.01
          ? `Se certificó $${r2(-diferencia).toLocaleString("es-AR")} más de lo ejecutado. ` +
            `Es plata cobrada por adelantado: contablemente es un pasivo.`
          : "Lo ejecutado y lo certificado coinciden.",
    },

    margen: armarMargen({ margen, margenPct, precioContrato, costoTotalEstimado }),

    desglose_costos: costos?.directo || null,
    admin_prorrateado: r2(aNumero(costos?.admin_prorrateado)),
    depreciacion_bienes: r2(aNumero(costos?.depreciacion_bienes)),

    advertencias,
    ultimo_avance: avance?.ultimo_avance || null,
    ultima_certificacion: avance?.ultima_certificacion || null,
  };
}

// El margen a la fecha y, si hay presupuesto, el proyectado al cierre.
//
// Proyectado = precio de contrato − costo total estimado. El costo total
// estimado es el presupuesto de obra vigente; si no hay presupuesto cargado, no
// se proyecta nada y se dice por qué.
function armarMargen({ margen, margenPct, precioContrato, costoTotalEstimado }) {
  const estimado = aNumero(costoTotalEstimado);
  const hayEstimado = estimado > 0;
  const proyectado = hayEstimado && precioContrato > 0 ? r2(precioContrato - estimado) : null;

  return {
    a_la_fecha: margen,
    porcentaje: margenPct,
    proyectado,
    proyectado_porcentaje:
      proyectado !== null && precioContrato > 0 ? r2((proyectado / precioContrato) * 100) : null,
    costo_total_estimado: hayEstimado ? r2(estimado) : null,
    // Si no se puede proyectar, se dice qué falta. Un null pelado hace que
    // alguien piense que el sistema se rompió.
    por_que_no_proyectado: proyectado !== null
      ? null
      : !hayEstimado
      ? "Esta obra no tiene presupuesto de costo cargado. El pliego dice lo que se cobra, no lo " +
        "que se espera gastar: sin presupuesto no hay con qué proyectar el margen al cierre."
      : "La obra no tiene precio de contrato cargado en el pliego.",
  };
}

/** Suma varias obras para tener la posición de la empresa. */
export function consolidar(informes) {
  const t = {
    precio_contrato: 0,
    ingreso_ganado: 0,
    facturado: 0,
    costo_incurrido: 0,
    derechos_a_facturar: 0,
    cobrado_por_adelantado: 0,
  };

  for (const i of informes) {
    t.precio_contrato += aNumero(i.contrato?.precio);
    t.ingreso_ganado += aNumero(i.ingreso_ganado);
    t.facturado += aNumero(i.facturado);
    t.costo_incurrido += aNumero(i.costo_incurrido);
    // Los dos lados NO se netean entre obras: una obra con derechos a facturar
    // y otra cobrada por adelantado son un activo y un pasivo distintos, y en
    // el balance van en renglones distintos. Compensarlas escondería las dos.
    const d = aNumero(i.posicion?.diferencia);
    if (d > 0) t.derechos_a_facturar += d;
    else t.cobrado_por_adelantado += -d;
  }

  for (const k of Object.keys(t)) t[k] = r2(t[k]);
  t.margen_a_la_fecha = r2(t.ingreso_ganado - t.costo_incurrido);
  t.avance_porcentaje =
    t.precio_contrato > 0 ? r2((t.ingreso_ganado / t.precio_contrato) * 100) : 0;
  return t;
}
