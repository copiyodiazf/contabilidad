// Partida doble: validar asientos, armar el mayor y el balance.
//
// Todo lo que decide si un libro está bien o mal vive acá, sin base ni
// servidor, para que se pueda probar de verdad.
//
// ── Las reglas ───────────────────────────────────────────────────────────
//
//   DEBE = HABER. Un asiento que no balancea no es un asiento.
//   Una partida es debe O haber, nunca las dos.
//   Solo las cuentas IMPUTABLES reciben movimientos.
//   Un asiento confirmado no se edita: se reversa.
//
// ── El centavo ───────────────────────────────────────────────────────────
//
// Todo se compara con una tolerancia de medio centavo. Con decimales de punto
// flotante, 0.1 + 0.2 no da 0.3, y un asiento perfectamente correcto sería
// rechazado por una diferencia de 0,0000000004.
//
// La tolerancia NO es para tapar diferencias reales: medio centavo es menos
// que la unidad mínima de la moneda, así que nada que importe entra ahí.

const TOLERANCIA = 0.005;

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const aNumero = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export class AsientoInvalidoError extends Error {
  constructor(mensaje, errores = []) {
    super(mensaje);
    this.name = "AsientoInvalidoError";
    this.status = 400;
    this.errores = errores;
  }
}

/**
 * Revisa un asiento antes de guardarlo.
 *
 * @param {Array}  partidas  [{ cuenta_id, debe, haber, detalle, obra_id }]
 * @param {Map}    cuentas   cuenta_id → { id, codigo, nombre, imputable, activa }
 * @returns {Object} { valido, errores, totalDebe, totalHaber, diferencia }
 */
export function revisarAsiento(partidas, cuentas) {
  const errores = [];
  const filas = Array.isArray(partidas) ? partidas : [];

  if (filas.length < 2) {
    // Un asiento de una sola partida no puede balancear nunca: o falta la
    // contrapartida, o alguien está usando el libro como una planilla.
    errores.push("Un asiento necesita al menos dos partidas: de dónde sale y a dónde va.");
  }

  let totalDebe = 0;
  let totalHaber = 0;

  filas.forEach((p, i) => {
    const n = i + 1;
    const debe = aNumero(p.debe);
    const haber = aNumero(p.haber);

    if (debe < 0 || haber < 0) {
      // Un importe negativo es siempre un signo invertido. Lo que se quiso
      // hacer es ponerlo del otro lado.
      errores.push(`Partida ${n}: los importes no pueden ser negativos. Si va al revés, cambialo de columna.`);
    }
    if (debe > 0 && haber > 0) {
      errores.push(`Partida ${n}: no puede tener debe y haber a la vez.`);
    }
    if (debe === 0 && haber === 0) {
      errores.push(`Partida ${n}: no tiene importe.`);
    }

    const cuenta = cuentas?.get?.(Number(p.cuenta_id)) ?? cuentas?.[Number(p.cuenta_id)];
    if (!cuenta) {
      errores.push(`Partida ${n}: la cuenta no existe.`);
    } else {
      if (!cuenta.imputable) {
        errores.push(
          `Partida ${n}: "${cuenta.codigo} ${cuenta.nombre}" es un título del plan, no una cuenta ` +
            `imputable. Imputar ahí haría que el total del rubro deje de ser la suma de sus cuentas.`
        );
      }
      if (cuenta.activa === false) {
        errores.push(`Partida ${n}: la cuenta "${cuenta.codigo} ${cuenta.nombre}" está desactivada.`);
      }
    }

    totalDebe += debe;
    totalHaber += haber;
  });

  const diferencia = r2(totalDebe - totalHaber);

  if (filas.length >= 2 && Math.abs(totalDebe - totalHaber) > TOLERANCIA) {
    errores.push(
      `El asiento no balancea: debe $${r2(totalDebe).toLocaleString("es-AR")} contra haber ` +
        `$${r2(totalHaber).toLocaleString("es-AR")}. Diferencia de $${Math.abs(diferencia).toLocaleString("es-AR")}.`
    );
  }

  if (filas.length >= 2 && totalDebe === 0 && totalHaber === 0) {
    errores.push("El asiento está en cero: no registra nada.");
  }

  return {
    valido: errores.length === 0,
    errores,
    totalDebe: r2(totalDebe),
    totalHaber: r2(totalHaber),
    diferencia,
  };
}

/**
 * El contraasiento: las mismas partidas con debe y haber cambiados.
 *
 * Reversar y no borrar es lo que hace auditable un libro. El asiento original
 * queda, el contraasiento queda, y la suma de los dos es cero.
 */
export function armarReversion(partidas) {
  return (partidas || []).map((p, i) => ({
    cuenta_id: p.cuenta_id,
    // Se cruzan: lo que estaba en el debe va al haber.
    debe: r2(aNumero(p.haber)),
    haber: r2(aNumero(p.debe)),
    detalle: p.detalle || null,
    obra_id: p.obra_id ?? null,
    orden: i,
  }));
}

/**
 * El saldo de una cuenta según su naturaleza.
 *
 * Un activo con debe 100 y haber 30 tiene saldo 70 DEUDOR (positivo).
 * Un pasivo con debe 30 y haber 100 tiene saldo 70 ACREEDOR (positivo).
 *
 * Devolver siempre "debe menos haber" haría que todos los pasivos se muestren
 * en negativo, que es correcto en el papel y confuso en una pantalla.
 */
export function saldoDe({ debe, haber, naturaleza }) {
  const d = aNumero(debe);
  const h = aNumero(haber);
  const bruto = r2(d - h);
  const saldo = naturaleza === "acreedora" ? r2(-bruto) : bruto;
  return {
    debe: r2(d),
    haber: r2(h),
    saldo,
    // Si el saldo sale del lado contrario al esperado, algo hay que mirar: una
    // caja en negativo o un proveedor con saldo deudor no son imposibles, pero
    // casi siempre son un error de carga.
    invertido: saldo < -TOLERANCIA,
    tipo_saldo: saldo >= 0 ? naturaleza : naturaleza === "deudora" ? "acreedora" : "deudora",
  };
}

/**
 * El balance de sumas y saldos: una fila por cuenta imputable con movimientos.
 *
 * @param {Array} movimientos  [{ cuenta_id, debe, haber }] ya agrupados
 * @param {Array} cuentas      el plan
 */
export function balanceDeSumasYSaldos(movimientos, cuentas) {
  const porCuenta = new Map();
  for (const m of movimientos || []) {
    const id = Number(m.cuenta_id);
    const acum = porCuenta.get(id) || { debe: 0, haber: 0 };
    acum.debe += aNumero(m.debe);
    acum.haber += aNumero(m.haber);
    porCuenta.set(id, acum);
  }

  const filas = [];
  let sumaDebe = 0;
  let sumaHaber = 0;

  for (const c of cuentas || []) {
    const acum = porCuenta.get(Number(c.id));
    if (!acum) continue; // sin movimientos no va al balance
    const s = saldoDe({ ...acum, naturaleza: c.naturaleza });
    sumaDebe += s.debe;
    sumaHaber += s.haber;
    filas.push({
      cuenta_id: c.id, codigo: c.codigo, nombre: c.nombre,
      tipo: c.tipo, naturaleza: c.naturaleza,
      ...s,
    });
  }

  filas.sort((a, b) => String(a.codigo).localeCompare(String(b.codigo)));

  const diferencia = r2(sumaDebe - sumaHaber);
  return {
    filas,
    suma_debe: r2(sumaDebe),
    suma_haber: r2(sumaHaber),
    diferencia,
    // Si las sumas no dan iguales, el libro está roto. No es una advertencia
    // de estilo: significa que hay un asiento desbalanceado guardado.
    balanceado: Math.abs(diferencia) <= TOLERANCIA,
  };
}

/**
 * El resultado del ejercicio: ingresos menos gastos.
 *
 * Se arma del balance, no de otra consulta, para que sea imposible que el
 * resultado y el balance digan cosas distintas.
 */
export function resultadoDelEjercicio(balance) {
  let ingresos = 0;
  let gastos = 0;
  const porTipo = { activo: 0, pasivo: 0, patrimonio: 0, ingreso: 0, gasto: 0 };

  for (const f of balance?.filas || []) {
    porTipo[f.tipo] = r2((porTipo[f.tipo] || 0) + f.saldo);
    if (f.tipo === "ingreso") ingresos += f.saldo;
    if (f.tipo === "gasto") gastos += f.saldo;
  }

  const resultado = r2(ingresos - gastos);
  return {
    ingresos: r2(ingresos),
    gastos: r2(gastos),
    resultado,
    es_ganancia: resultado >= 0,
    por_tipo: porTipo,
    // La ecuación contable. Si no cierra, hay algo mal cargado y el balance
    // no se puede presentar.
    ecuacion: {
      activo: porTipo.activo,
      pasivo: porTipo.pasivo,
      patrimonio: r2(porTipo.patrimonio + resultado),
      diferencia: r2(porTipo.activo - porTipo.pasivo - porTipo.patrimonio - resultado),
    },
  };
}

/** El ejercicio al que pertenece una fecha. Se parte el string, nunca `new Date`. */
export function ejercicioDe(fecha) {
  return Number(String(fecha).slice(0, 4));
}

export const TOLERANCIA_CENTAVOS = TOLERANCIA;
