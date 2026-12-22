// La cuenta con otra empresa mes a mes, como una cuenta corriente: el saldo con
// que empieza cada mes, lo que se movió en él y el saldo con que termina.
//
// ES LA MISMA CUENTA que costos-frontend/src/utils/cuentaCorriente.js (la del
// "Mes a mes" de la pantalla): la usa el estado de cuenta en PDF
// (utils/estadoCuentaPdf.js), que tiene que dar lo mismo que la pantalla. Si se
// cambia una, hay que cambiar la otra.
//
// Positivo = le debemos; negativo = nos debe. Una devolución o un cobro cuenta
// en el mes en que se hizo, por lo que canceló de cada deuda (en la moneda de la
// deuda). Lo compensado baja los dos lados por lo mismo y no cambia el saldo: va
// aparte. Lo que es por cheques que todavía no vencieron no suma.

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const mesDe = (f) => String(f || "").slice(0, 7);

// `detalle` es lo que devuelve GET /api/cuentas-relacionadas/:id.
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
