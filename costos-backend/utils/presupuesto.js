// Presupuesto contra realidad: el desvío por rubro y la proyección al cierre.
//
// ── La pregunta que contesta ─────────────────────────────────────────────
//
// "Llevás gastado el 90% del presupuesto de mano de obra y la obra va por el
//  60%." Eso es lo que un jefe de obra usa, y es lo que hasta ahora nadie
// podía calcular porque faltaba el presupuesto.
//
// ── Las dos medidas que hay que comparar ─────────────────────────────────
//
//   CONSUMIDO = gastado / presupuestado      cuánta plata se usó
//   AVANCE    = ejecutado / precio contrato   cuánta obra se hizo
//
// Comparar el gasto contra el presupuesto A SECAS no dice nada: gastar el 40%
// puede ser perfecto o pésimo según cuánta obra hiciste. El desvío es la
// diferencia entre las dos.
//
//   consumido > avance  →  se está gastando más rápido de lo que se avanza
//   consumido < avance  →  se avanza más rápido de lo que se gasta
//
// ── La proyección, y por qué se dan DOS números ──────────────────────────
//
// Al final de la obra el costo puede ser:
//
//   el PRESUPUESTO           si el resto se gasta como estaba previsto
//   gastado / avance         si el ritmo actual se mantiene (extrapolación)
//
// Los dos son legítimos y suelen dar distinto. Elegir uno y presentarlo como
// "el" costo final sería inventar precisión que no hay. Se dan los dos, con
// nombre, y quien mira decide cuál cree.
//
// La extrapolación además NO se hace con poco avance: con 5% de obra, dividir
// por 0,05 multiplica por veinte cualquier gasto inicial —una compra grande de
// materiales, el sellado, las pólizas— y proyecta un desastre que no existe.

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const aNumero = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

// Debajo de este avance, extrapolar dice cualquier cosa.
export const AVANCE_MINIMO_PARA_PROYECTAR = 15;

// Cuántos puntos de diferencia entre consumido y avance ya son una señal.
export const DESVIO_AVISO = 10;
export const DESVIO_GRAVE = 25;

export const NOMBRE_TIPO = {
  mano_obra: "Mano de obra",
  materiales: "Materiales",
  equipos: "Equipos",
  gastos_generales: "Gastos generales",
};

/**
 * Compara el presupuesto con lo gastado.
 *
 * @param {Array}  items          del presupuesto vigente: { tipo, rubro_flujo_id, descripcion, monto }
 * @param {Object} gastado        { mano_obra, materiales, equipos, gastos_generales }
 * @param {number} avancePct      el avance físico de la obra, 0-100 (de certificaciones)
 * @param {number} precioContrato para el margen proyectado
 */
export function compararConLoGastado({ items, gastado, avancePct = null, precioContrato = 0 }) {
  const presupuestado = { mano_obra: 0, materiales: 0, equipos: 0, gastos_generales: 0 };
  for (const it of items || []) {
    if (presupuestado[it.tipo] === undefined) continue; // un tipo desconocido no suma en silencio
    presupuestado[it.tipo] += aNumero(it.monto);
  }

  const real = {
    mano_obra: aNumero(gastado?.mano_obra),
    materiales: aNumero(gastado?.materiales),
    equipos: aNumero(gastado?.equipos),
    gastos_generales: aNumero(gastado?.gastos_generales),
  };

  const avance = avancePct === null ? null : r2(avancePct);

  const porTipo = Object.keys(presupuestado).map((tipo) =>
    armarLinea({
      clave: tipo,
      nombre: NOMBRE_TIPO[tipo],
      presupuestado: presupuestado[tipo],
      gastado: real[tipo],
      avance,
    })
  );

  const totalPresupuestado = r2(Object.values(presupuestado).reduce((s, v) => s + v, 0));
  const totalGastado = r2(Object.values(real).reduce((s, v) => s + v, 0));

  const total = armarLinea({
    clave: "total",
    nombre: "Total",
    presupuestado: totalPresupuestado,
    gastado: totalGastado,
    avance,
  });

  const proyeccion = proyectar({
    presupuestado: totalPresupuestado,
    gastado: totalGastado,
    avance,
    precioContrato: aNumero(precioContrato),
  });

  const advertencias = [];
  if (totalPresupuestado <= 0) {
    advertencias.push(
      "El presupuesto está en cero: sin él no se puede saber si un gasto es mucho o poco."
    );
  }
  if (avance === null) {
    advertencias.push(
      "No hay avance de obra: sin saber cuánta obra se hizo, gastar el 40% del presupuesto " +
        "no dice nada. Mapeá la obra contra el sistema de certificaciones."
    );
  }
  // Un rubro sin presupuestar y con gastos es plata que el informe no puede
  // juzgar. Callarlo haría que el total cierre por casualidad.
  for (const l of porTipo) {
    if (l.presupuestado <= 0 && l.gastado > 0) {
      advertencias.push(
        `"${l.nombre}" tiene $${l.gastado.toLocaleString("es-AR")} gastados y nada presupuestado.`
      );
    }
  }

  return {
    avance_obra: avance,
    por_tipo: porTipo,
    total,
    proyeccion,
    advertencias,
    alertas: porTipo.filter((l) => l.estado !== "en_linea" && l.presupuestado > 0),
  };
}

function armarLinea({ clave, nombre, presupuestado, gastado, avance }) {
  const p = r2(presupuestado);
  const g = r2(gastado);
  const consumido = p > 0 ? r2((g / p) * 100) : null;
  const saldo = r2(p - g);

  // El desvío es la diferencia entre cuánta plata se usó y cuánta obra se hizo.
  const desvio = consumido !== null && avance !== null ? r2(consumido - avance) : null;

  return {
    clave, nombre,
    presupuestado: p,
    gastado: g,
    saldo,
    consumido_pct: consumido,
    desvio_pct: desvio,
    estado: estadoDe(desvio, p, g),
    // El costo del rubro si el ritmo se mantiene. Se calcula igual que el
    // total, con la misma vara de avance mínimo.
    proyectado:
      avance !== null && avance >= AVANCE_MINIMO_PARA_PROYECTAR && g > 0
        ? r2((g / avance) * 100)
        : null,
    explicacion: explicar({ nombre, consumido, avance, desvio, p, g, saldo }),
  };
}

function estadoDe(desvio, presupuestado, gastado) {
  // Pasarse del presupuesto es pasarse, mire lo que mire el avance.
  if (presupuestado > 0 && gastado > presupuestado) return "excedido";
  if (desvio === null) return "sin_datos";
  if (desvio >= DESVIO_GRAVE) return "grave";
  if (desvio >= DESVIO_AVISO) return "aviso";
  if (desvio <= -DESVIO_AVISO) return "adelantado";
  return "en_linea";
}

function explicar({ nombre, consumido, avance, desvio, p, g, saldo }) {
  if (p <= 0) {
    return g > 0
      ? `${nombre} no tiene presupuesto cargado, así que no hay contra qué comparar los $${g.toLocaleString("es-AR")} gastados.`
      : `${nombre} no tiene presupuesto cargado.`;
  }
  if (g > p) {
    return (
      `${nombre} ya se pasó del presupuesto en $${Math.abs(saldo).toLocaleString("es-AR")} ` +
      `(${consumido}% de lo previsto).`
    );
  }
  if (avance === null || desvio === null) {
    return `${nombre}: se usó el ${consumido}% del presupuesto. Falta el avance de obra para saber si es mucho o poco.`;
  }
  if (desvio >= DESVIO_AVISO) {
    return (
      `${nombre}: se usó el ${consumido}% del presupuesto y la obra va por el ${avance}%. ` +
      `Se está gastando ${r2(desvio)} puntos más rápido de lo que se avanza.`
    );
  }
  if (desvio <= -DESVIO_AVISO) {
    return (
      `${nombre}: se usó el ${consumido}% del presupuesto con la obra al ${avance}%. ` +
      `Va ${r2(-desvio)} puntos por debajo — o se está ahorrando, o hay gastos sin cargar.`
    );
  }
  return `${nombre}: ${consumido}% del presupuesto con la obra al ${avance}%. En línea.`;
}

/** El costo al cierre, por los dos caminos, y el margen que sale de cada uno. */
function proyectar({ presupuestado, gastado, avance, precioContrato }) {
  const puedeExtrapolar =
    avance !== null && avance >= AVANCE_MINIMO_PARA_PROYECTAR && gastado > 0;

  const segunRitmo = puedeExtrapolar ? r2((gastado / avance) * 100) : null;

  return {
    // Si el resto se gasta como estaba previsto.
    segun_presupuesto: presupuestado > 0 ? r2(presupuestado) : null,
    margen_segun_presupuesto:
      presupuestado > 0 && precioContrato > 0 ? r2(precioContrato - presupuestado) : null,

    // Si el ritmo actual se mantiene.
    segun_ritmo: segunRitmo,
    margen_segun_ritmo:
      segunRitmo !== null && precioContrato > 0 ? r2(precioContrato - segunRitmo) : null,

    // Se dice por qué no hay extrapolación, en vez de mostrar un null pelado.
    por_que_no_extrapola: puedeExtrapolar
      ? null
      : avance === null
      ? "Falta el avance de obra: sin él no se puede proyectar nada."
      : gastado <= 0
      ? "Todavía no hay gastos cargados para esta obra."
      : `Con solo ${avance}% de avance, extrapolar multiplica por ${r2(100 / Math.max(avance, 0.01))} ` +
        `los gastos iniciales (materiales, sellados, pólizas) y proyecta un desastre que no existe. ` +
        `Se proyecta a partir del ${AVANCE_MINIMO_PARA_PROYECTAR}% de avance.`,

    // La diferencia entre las dos proyecciones es, sola, la información más
    // útil: dice cuánto se aleja la realidad de lo que se había previsto.
    diferencia:
      segunRitmo !== null && presupuestado > 0 ? r2(segunRitmo - presupuestado) : null,
  };
}

/** Suma varias obras: el presupuesto y el desvío de toda la empresa. */
export function consolidar(informes) {
  const t = { presupuestado: 0, gastado: 0, obras: 0, con_alerta: 0, sin_presupuesto: 0 };
  for (const i of informes || []) {
    t.obras++;
    if (!i.total || i.total.presupuestado <= 0) { t.sin_presupuesto++; continue; }
    t.presupuestado += aNumero(i.total.presupuestado);
    t.gastado += aNumero(i.total.gastado);
    if ((i.alertas || []).some((a) => a.estado === "grave" || a.estado === "excedido")) {
      t.con_alerta++;
    }
  }
  t.presupuestado = r2(t.presupuestado);
  t.gastado = r2(t.gastado);
  t.saldo = r2(t.presupuestado - t.gastado);
  t.consumido_pct = t.presupuestado > 0 ? r2((t.gastado / t.presupuestado) * 100) : null;
  return t;
}
