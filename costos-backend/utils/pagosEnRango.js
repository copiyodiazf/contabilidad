// Los pagos de un rango de fechas, por gasto, con el mismo criterio que el flujo
// de caja (utils/flujoCajaLineas.js): confirmados, con lo que pagó otra empresa
// por nosotros desde marzo de 2026 (su deuda está en Deudas y créditos), sin lo que pagó un socio y
// sin lo pagado con el saldo a favor del proveedor (esa plata ya salió con la
// factura que se pagó de más).
//
// Lo usan las listas de gastos para filtrar "según caja" (?segun=caja): con
// fechas, cada gasto aparece en la fecha en que salió la plata. Antes la lista
// de gastos de obra traía los que tenían un cheque que VENCÍA en el rango, con
// la fecha y el monto entero de la factura: la contadora pedía los materiales de
// septiembre y le salían facturas de julio y agosto (Falube, 20/10/2026).

import { Op } from "sequelize";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import Cheque from "../models/Cheque.js";
import { PAGADO_POR_OTRA_EMPRESA_DESDE, deudasDePagosDeTerceros } from "./flujoCajaLineas.js";

const r2 = (n) => Math.round(Number(n) * 100) / 100;

/**
 * Map id del gasto → pagos de ese gasto en el rango:
 * [{ pago_id, fecha, importe, medio, cheque_numero }].
 * `campo` es "gasto_id" (obra) o "gasto_admin_id" (casa central).
 */
export async function pagosEnRangoPorGasto(campo, { desde, hasta }) {
  const fecha = {};
  if (desde) fecha[Op.gte] = desde;
  if (hasta) fecha[Op.lte] = hasta;
  const incluir = [
    { model: PagoImputacion, as: "imputaciones", required: true, where: { [campo]: { [Op.ne]: null } } },
    { model: Cheque, as: "cheque", required: false, attributes: ["id", "numero"] },
  ];
  const pagos = await Pago.findAll({
    where: { fecha, estado: "confirmado", pagado_por_tercero: false, medio: { [Op.ne]: "saldo_a_favor" } },
    include: incluir,
    order: [["fecha", "ASC"], ["id", "ASC"]],
  });
  // Lo que pagó otra empresa por nosotros (con su deuda en Deudas y créditos)
  // sí va, como en el flujo: el gasto es nuestro y figura en su rubro el día
  // que esa empresa lo pagó (utils/flujoCajaLineas.js, 25/11/2026).
  // Desde la misma fecha que el flujo: lo anterior queda como estaba.
  const deTerceros = (await Pago.findAll({
    where: { fecha, estado: "confirmado", pagado_por_tercero: true },
    include: incluir,
  })).filter((p) => String(p.fecha).slice(0, 10) >= PAGADO_POR_OTRA_EMPRESA_DESDE);
  // La deuda, atada al pago o al cheque de esa empresa con que se pagó (los
  // cheques de Falube con que MDF pagó materiales: contadora de MDF, 27/11/2026).
  const deudas = await deudasDePagosDeTerceros(deTerceros);
  const empresaDe = new Map([...deudas].map(([pagoId, o]) => [pagoId, o.cuenta?.nombre || "otra empresa"]));
  const todos = [...pagos, ...deTerceros.filter((p) => empresaDe.has(p.id))]
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || a.id - b.id);

  const porGasto = new Map();
  for (const p of todos) {
    for (const i of p.imputaciones) {
      const id = i[campo];
      if (!porGasto.has(id)) porGasto.set(id, []);
      porGasto.get(id).push({
        pago_id: p.id,
        fecha: String(p.fecha).slice(0, 10),
        importe: r2(i.importe),
        medio: p.medio,
        cheque_numero: p.cheque?.numero || null,
        pagado_por: empresaDe.get(p.id) || null,
      });
    }
  }
  return porGasto;
}
