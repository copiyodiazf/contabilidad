// Borrar un gasto de oficina: todo lo que se va con él, en un solo lugar. Lo usan
// Gastos de la oficina (DELETE /gastos-admin/:id) y Pólizas de caución
// (DELETE /seguros/:id).
//
// `soltarCheques` es para volver a cargar el mismo pago de otra manera (pedido de
// Falube, 04/12/2026: los pagos a Alba cargados desde la planilla se borran para
// cargarlos como lotes, factura por factura). El cheque existe: se entregó y el
// banco lo debitó. Borrarlo obligaba a cargarlo de nuevo a mano y, mientras tanto,
// le sacaba esa salida al mes. Así queda sin gasto (utils/chequesSinGasto.js): el
// flujo lo sigue contando y el lote nuevo lo toma con "Usar un cheque ya emitido".

import Cheque from "../models/Cheque.js";
import { verificarPeriodo } from "./periodos.js";
import { gruposDe, recalcularSobrantes } from "./chequesSinGasto.js";
import { quitarMovimientosDeGasto } from "./pagosDeSocios.js";
import { quitarDeudasDeCheques } from "./deudasDeChequesDeTerceros.js";
import { quitarDeudasDePagos } from "./pagosDeOtraEmpresa.js";
import { sincronizarCreditosDelReparto } from "./repartoGasto.js";
import { quitarPagosDeGasto } from "./pagosDeGastoBorrado.js";
import { verificarQueAlcanza } from "./saldoAFavor.js";

// Los que se pueden volver a usar: de nuestra cuenta y todavía válidos. Uno de
// tercero dejó una deuda con quien lo aportó, y se va con el gasto como siempre.
export const chequeReutilizable = (c) =>
  c.origen !== "tercero" && !["anulado", "rechazado"].includes(String(c.estado || "").toLowerCase());

/** Manda el gasto a la papelera. Devuelve los cheques que quedaron sueltos. */
export async function borrarGastoAdmin(gasto, { transaction: t, soltarCheques = false }) {
  const duenio = { gasto_admin_id: gasto.id };
  // Borrarlo le cambia el total a un mes ya informado.
  await verificarPeriodo(gasto.fecha, t, "no se puede borrar un gasto de un mes cerrado");
  // Lo que tenía de un cheque que paga varios gastos vuelve a quedar sin asignar.
  const grupos = await gruposDe(duenio, { transaction: t });
  const sueltos = [];
  if (soltarCheques) {
    for (const c of (await Cheque.findAll({ where: duenio, transaction: t })).filter(chequeReutilizable)) {
      // El tipo lo decía el gasto: suelto, lo tiene que decir el cheque.
      const tipo = c.tipo || (["cheque", "echeq"].includes(gasto.forma_pago) ? gasto.forma_pago : null);
      await c.update({ gasto_admin_id: null, tipo, beneficiario: c.beneficiario || gasto.proveedor || null }, { transaction: t });
      sueltos.push({ id: c.id, numero: c.numero, banco: c.banco, importe: Number(c.importe), estado: c.estado });
    }
  }
  await Cheque.destroy({ where: duenio, transaction: t });
  await recalcularSobrantes(grupos, { transaction: t });
  await quitarMovimientosDeGasto(duenio, { transaction: t });
  await quitarDeudasDeCheques(duenio, { transaction: t });
  await quitarDeudasDePagos(duenio, { transaction: t });
  // Lo que se pagó por otra empresa (Seguros) deja de ser un crédito con ella.
  await sincronizarCreditosDelReparto({ gastoAdminId: gasto.id, filas: [], transaction: t });
  // Y sus pagos: si quedaban vivos, el flujo los salteaba sin avisar.
  await quitarPagosDeGasto(duenio, { transaction: t });
  // Soft-delete: los comprobantes quedan por si hay que recuperarlo.
  await gasto.destroy({ transaction: t });
  // Si dejó un saldo a favor que ya se usó, primero hay que deshacer el uso.
  if (Number(gasto.saldo_a_favor) > 0) await verificarQueAlcanza([gasto], t);
  return sueltos;
}
