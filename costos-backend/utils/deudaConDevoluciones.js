// Una deuda (o un crédito) con otra empresa a la que ya se le imputó una
// devolución o un cobro no se puede borrar de rebote.
//
// Deudas y créditos ya lo frenaba, pero la deuda de un gasto que pagó otra empresa
// se va con el gasto, y por ahí no se miraba. En MDF (25/11/2026) se borró un gasto
// repetido de $64.140 que había pagado Falube y se cargó de nuevo: la deuda vieja
// tenía imputada parte de la devolución de $19.510.994,40 del 22/07. Esa parte quedó
// sin deuda, la nueva quedó pendiente, y julio sumaba $64.140 menos de lo devuelto
// ("el sistema no está sumando bien", 04/12/2026).

import { Op } from "sequelize";
import ObligacionRelacionada from "../models/ObligacionRelacionada.js";
import CancelacionImputacion from "../models/CancelacionImputacion.js";
import CancelacionRelacionada from "../models/CancelacionRelacionada.js";
import CuentaRelacionada from "../models/CuentaRelacionada.js";

const pesos = (n) => `$${Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ddmmaaaa = (f) => String(f).slice(0, 10).split("-").reverse().join("/");

export class DeudaConDevolucionesError extends Error {
  constructor(message) { super(message); this.name = "DeudaConDevolucionesError"; this.status = 409; }
}
export function responderSiDeudaConDevoluciones(res, err) {
  if (err instanceof DeudaConDevolucionesError) { res.status(err.status).json({ message: err.message }); return true; }
  return false;
}

/**
 * Borra las deudas o créditos de `where`, si ninguno tiene devoluciones o cobros.
 * Si alguno tiene, no borra nada y explica cuál y qué se puede hacer.
 */
export async function borrarDeudasSinDevoluciones(where, { transaction, que = "ese gasto" }) {
  const deudas = await ObligacionRelacionada.findAll({ where, transaction });
  if (!deudas.length) return;
  const imps = await CancelacionImputacion.findAll({
    where: { obligacion_id: { [Op.in]: deudas.map((d) => d.id) } },
    include: [{ model: CancelacionRelacionada, as: "cancelacion", required: true }],
    transaction,
  });
  if (imps.length) {
    const d = deudas.find((x) => x.id === imps[0].obligacion_id);
    const suyas = imps.filter((i) => i.obligacion_id === d.id);
    const cuenta = (await CuentaRelacionada.findByPk(d.cuenta_id, { transaction }))?.nombre || "la otra empresa";
    const total = suyas.reduce((s, i) => s + Number(i.importe || 0), 0);
    const fechas = [...new Set(suyas.map((i) => ddmmaaaa(i.cancelacion.fecha)))].join(", ");
    const debemos = d.sentido === "debemos";
    throw new DeudaConDevolucionesError(
      `No se puede borrar ${que}: ${debemos ? `es una deuda con ${cuenta} y ya se le devolvieron` : `${cuenta} debe una parte y ya pagó`} ` +
      `${pesos(total)} (${fechas}). ${debemos ? "Esa devolución" : "Ese cobro"} quedaría sin ${debemos ? "deuda" : "crédito"} y la cuenta dejaría de sumar bien. ` +
      `Si hay algo para corregir, editalo en vez de borrarlo. Si de verdad no va, primero sacá ${debemos ? "esa devolución" : "ese cobro"} ` +
      `en Dinero → Deudas y créditos con otras empresas y, sin el gasto, volvé a ${debemos ? "registrarla" : "registrarlo"}.`
    );
  }
  await ObligacionRelacionada.destroy({ where: { id: { [Op.in]: deudas.map((x) => x.id) } }, transaction });
}
