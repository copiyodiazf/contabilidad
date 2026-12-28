// Los pagos de un rango de fechas, por gasto, con el mismo criterio que el flujo
// de caja (utils/flujoCajaLineas.js): confirmados, con lo que pagó otra empresa
// por nosotros desde marzo de 2026 (su deuda está en Deudas y créditos), sin lo que pagó un socio
// (salvo lo de una rendición de caja, cuando la empresa se la paga) y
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
import MovimientoSocio, { EN_ESPECIE } from "../models/MovimientoSocio.js";
import { aperturaDeReintegros, repartirEnGastos } from "./rendiciones.js";
import { PAGADO_POR_OTRA_EMPRESA_DESDE, deudasDePagosDeTerceros } from "./flujoCajaLineas.js";

const r2 = (n) => Math.round(Number(n) * 100) / 100;

// Los pagos de rendiciones de caja del rango: la transferencia en su fecha, el
// cheque cuando se debitó. Los mismos que abre el flujo (flujoCajaLineas.js).
async function pagosDeRendiciones(fecha) {
  const porTransferencia = await MovimientoSocio.findAll({
    where: { tipo: "reintegro", rendicion_id: { [Op.ne]: null }, forma: { [Op.notIn]: ["cheque", "echeq", EN_ESPECIE] }, fecha },
  });
  const cheques = await Cheque.findAll({
    where: { movimiento_socio_id: { [Op.ne]: null }, estado: "pagado", fecha_pago: fecha },
    include: [{ model: MovimientoSocio, as: "movimientoSocio", required: true, where: { tipo: "reintegro", rendicion_id: { [Op.ne]: null } } }],
  });
  const pagos = new Map(porTransferencia.map((m) => [m.id, { mov: m, fecha: m.fecha, cheque: null }]));
  for (const c of cheques) if (!pagos.has(c.movimientoSocio.id)) pagos.set(c.movimientoSocio.id, { mov: c.movimientoSocio, fecha: c.fecha_pago, cheque: c.numero });
  return [...pagos.values()];
}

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

  // Los gastos de una rendición de caja los pagó el socio: salen de la caja
  // cuando la empresa le paga la rendición, y ahí el flujo los pone en su rubro.
  // Acá faltaban: en noviembre de Falube los GASTOS OPERATIVOS de la rendición
  // 39 estaban en el flujo y no en Gastos por categoría (28/12/2026). La de una
  // rendición sin pagar no sale en ninguno de los dos.
  const deRendicion = await pagosDeRendiciones(fecha);
  const apertura = await aperturaDeReintegros(deRendicion.map((x) => x.mov));
  for (const { mov, fecha: dia, cheque } of deRendicion) {
    const a = apertura.get(mov.id);
    if (!a) continue;
    for (const x of repartirEnGastos(a.a_gastos, a.gastos)) {
      const id = x[campo];
      if (!id || !x.parte) continue;
      if (!porGasto.has(id)) porGasto.set(id, []);
      porGasto.get(id).push({
        pago_id: `rendicion-${mov.id}`,
        fecha: String(dia).slice(0, 10),
        importe: x.parte,
        medio: mov.forma,
        cheque_numero: cheque,
        pagado_por: null,
        rendicion: a.rendicion.numero,
      });
    }
  }
  return porGasto;
}
