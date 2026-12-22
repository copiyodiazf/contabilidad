// La cuenta con otra empresa mes a mes, como una cuenta corriente: el saldo con
// que empieza cada mes, lo que se movió en él y el saldo con que termina.
//
// Lo pidió la contadora de MDF (27/11/2026): "la deuda general no suma bien, que
// tome los saldos de cada mes". La pantalla mostraba por separado lo que le
// debemos y lo que nos debe, y el total de un mes restaba las devoluciones de
// ese mes aunque pagaran deudas de meses anteriores (en julio de MDF con Falube,
// "en el mes nos quedó debiendo 151 M").
//
// Positivo = le debemos; negativo = nos debe. Una devolución o un cobro cuenta
// en el mes en que se hizo, por lo que canceló de cada deuda (en la moneda de la
// deuda, como los saldos de arriba). Lo compensado baja los dos lados por lo
// mismo y no cambia el saldo: va aparte. Lo que es por cheques que todavía no
// vencieron no suma (un socio, 13 y 16/11/2026): el último saldo da lo mismo que
// "le seguimos debiendo" menos "nos sigue debiendo" de arriba.

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const mesDe = (f) => String(f || "").slice(0, 7);

// Devuelve { ARS: [filas], USD: [filas] }, cada fila:
// { mes, inicial, nos_presto, le_devolvimos, le_prestamos, nos_devolvio, compensado, final }
export function cuentaCorrienteMensual(detalle) {
  const obligaciones = detalle?.obligaciones || [];
  const cancelaciones = detalle?.cancelaciones || [];
  const deuda = new Map(obligaciones.map((o) => [o.id, o]));
  const porMoneda = { ARS: new Map(), USD: new Map() };
  const fila = (moneda, mes) => {
    const t = porMoneda[moneda] || porMoneda.ARS;
    if (!t.has(mes)) t.set(mes, { mes, nos_presto: 0, le_devolvimos: 0, le_prestamos: 0, nos_devolvio: 0, compensado: 0 });
    return t.get(mes);
  };

  for (const o of obligaciones) {
    // Los materiales no son plata: van aparte, por cantidad (materialesDeCuenta).
    if (o.a_vencer || o.tipo === "materiales") continue;
    const f = fila(o.moneda || "ARS", mesDe(o.fecha));
    if (o.sentido === "debemos") f.nos_presto += Number(o.importe) || 0;
    else f.le_prestamos += Number(o.importe) || 0;
  }
  for (const c of cancelaciones) {
    for (const i of c.imputaciones || []) {
      const o = deuda.get(i.obligacion_id);
      if (!o || o.a_vencer || o.tipo === "materiales") continue;
      const f = fila(o.moneda || "ARS", mesDe(c.fecha));
      const v = Number(i.importe) || 0;
      if (c.compensa_con_id) { if (o.sentido === "debemos") f.compensado += v; }
      else if (o.sentido === "debemos") f.le_devolvimos += v;
      else f.nos_devolvio += v;
    }
  }

  const out = {};
  for (const [moneda, t] of Object.entries(porMoneda)) {
    let saldo = 0;
    out[moneda] = [...t.values()].sort((a, b) => a.mes.localeCompare(b.mes)).map((f) => {
      const inicial = r2(saldo);
      saldo = r2(saldo + f.nos_presto - f.le_devolvimos - f.le_prestamos + f.nos_devolvio);
      return {
        mes: f.mes, inicial,
        nos_presto: r2(f.nos_presto), le_devolvimos: r2(f.le_devolvimos),
        le_prestamos: r2(f.le_prestamos), nos_devolvio: r2(f.nos_devolvio),
        compensado: r2(f.compensado), final: saldo,
      };
    });
  }
  return out;
}

// El saldo con que empieza un mes (el del último mes anterior con movimientos).
export function saldoAlEmpezar(filas, mes) {
  let s = 0;
  for (const f of filas || []) { if (f.mes < mes) s = f.final; else break; }
  return s;
}
