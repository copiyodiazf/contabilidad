// Un pago repartido por CANTIDAD DE PERSONAS (el seguro del personal: cada
// persona vale lo mismo). `personas`: [{ clave, n }] de las obras y otras
// empresas; `personasOficina`: las de la oficina. Devuelve { clave → importe },
// con "oficina" si tiene personas, y entre todos suman el pago al centavo: se
// reparte en centavos enteros y los que sobran van, de a uno, a los que más
// perdieron al redondear. Null si no hay ninguna persona.
//
// ES COPIA de repartirPorPersonas en costos-backend/utils/repartoGasto.js: el
// servidor hace la cuenta al guardar y la pantalla la muestra antes. Si se
// cambia una, cambiar la otra.
export function repartirPorPersonas(monto, personas = [], personasOficina = 0) {
  const items = (personas || []).filter((p) => Number(p.n) > 0).map((p) => ({ clave: p.clave, n: Number(p.n) }));
  if (Number(personasOficina) > 0) items.push({ clave: "oficina", n: Number(personasOficina) });
  const total = items.reduce((s, x) => s + x.n, 0);
  if (!(total > 0)) return null;
  const centavos = Math.round(Number(monto) * 100);
  let asignados = 0;
  for (const x of items) {
    const exacto = (centavos * x.n) / total;
    x.c = Math.floor(exacto);
    x.resto = exacto - x.c;
    asignados += x.c;
  }
  const orden = [...items].sort((a, b) => b.resto - a.resto || b.n - a.n);
  for (let i = 0, faltan = centavos - asignados; faltan > 0; i++, faltan--) orden[i % orden.length].c++;
  return Object.fromEntries(items.map((x) => [x.clave, x.c / 100]));
}
