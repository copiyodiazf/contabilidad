// ── Saldo a favor con un proveedor ───────────────────────────────────────
// A veces los cheques de una factura se hacen por más de lo que dice la
// factura. Antes el sistema no dejaba guardarla ("no se puede pagar de más")
// y la contadora quedaba trabada. Ahora la diferencia queda a favor de la
// empresa con ese proveedor. Lo definió un socio:
//   - el gasto vale lo que se pagó: todo lo que salió es costo. El IVA sigue
//     siendo el de la factura. El gasto guarda la diferencia en `saldo_a_favor`;
//   - ese saldo se usa para pagar otra factura del mismo proveedor (un pago
//     con medio "saldo_a_favor", que no mueve la caja y no vuelve a ser costo:
//     ya lo fue en la primera factura), o el proveedor lo devuelve en plata
//     (entra a la caja como recupero).
// Si los pagos quedan cortos no cambia nada: lo que falta es saldo del gasto,
// se le sigue debiendo al proveedor.
//
// El saldo no se guarda: sale de sumar lo que dejaron los gastos y restar lo
// usado (models/UsoSaldoAFavor.js). Así, corregir un gasto lo corrige solo.

import { Op } from "sequelize";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import UsoSaldoAFavor from "../models/UsoSaldoAFavor.js";
import { imputacionesDe, calcularSaldo, enChequesPendientes } from "./pagos.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const soloDigitos = (v) => String(v ?? "").replace(/\D/g, "");
const nombreNormalizado = (s) =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const pesos = (n) => `$${Number(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// El mismo proveedor: el mismo CUIT; sin CUIT, el mismo nombre (sin
// mayúsculas ni acentos). Sin ninguno de los dos no hay con quién tener saldo.
export function claveProveedor({ cuit, proveedor } = {}) {
  const c = soloDigitos(cuit);
  if (c.length === 11) return `cuit:${c}`;
  const n = nombreNormalizado(proveedor);
  return n ? `nombre:${n}` : null;
}

export class SaldoAFavorError extends Error {
  constructor(message, status = 409, codigo = "SALDO_A_FAVOR") {
    super(message);
    this.status = status;
    this.codigo = codigo;
  }
}
export function responderSiSaldoAFavor(res, err) {
  if (!(err instanceof SaldoAFavorError)) return false;
  res.status(err.status).json({ message: err.message, codigo: err.codigo });
  return true;
}

/**
 * El saldo a favor de cada proveedor: lo que dejaron los gastos, lo que se
 * usó en otras facturas, lo que devolvió y lo que queda.
 * Con `clave`, solo ese proveedor (o null si no tiene nada).
 */
export async function saldosAFavor({ clave = null, transaction } = {}) {
  const atributos = ["id", "fecha", "proveedor", "cuit", "saldo_a_favor", "descripcion", "nro_comprobante"];
  const [gastos, admin, usos] = await Promise.all([
    Gasto.findAll({ where: { saldo_a_favor: { [Op.gt]: 0 } }, attributes: [...atributos, "obra_id"], transaction }),
    GastoAdministrativo.findAll({ where: { saldo_a_favor: { [Op.gt]: 0 } }, attributes: atributos, transaction }),
    UsoSaldoAFavor.findAll({ order: [["fecha", "ASC"], ["id", "ASC"]], transaction }),
  ]);

  const porClave = new Map();
  const de = (k, proveedor, cuit) => {
    if (!porClave.has(k)) {
      porClave.set(k, { clave: k, proveedor: proveedor || null, cuit: soloDigitos(cuit) || null,
        generado: 0, aplicado: 0, devuelto: 0, disponible: 0, origenes: [], usos: [] });
    }
    const s = porClave.get(k);
    if (!s.proveedor && proveedor) s.proveedor = proveedor;
    if (!s.cuit && soloDigitos(cuit)) s.cuit = soloDigitos(cuit);
    return s;
  };
  const sumarOrigen = (g, tipo) => {
    const k = claveProveedor(g);
    if (!k || (clave && k !== clave)) return;
    const s = de(k, g.proveedor, g.cuit);
    s.generado = r2(s.generado + Number(g.saldo_a_favor));
    s.origenes.push({ tipo, id: g.id, fecha: g.fecha, descripcion: g.descripcion,
      nro_comprobante: g.nro_comprobante, importe: r2(g.saldo_a_favor) });
  };
  for (const g of gastos) sumarOrigen(g, "gasto");
  for (const g of admin) sumarOrigen(g, "gasto_admin");
  for (const u of usos) {
    const k = claveProveedor(u);
    if (!k || (clave && k !== clave)) continue;
    const s = de(k, u.proveedor, u.cuit);
    if (u.tipo === "aplicado") s.aplicado = r2(s.aplicado + Number(u.importe));
    else s.devuelto = r2(s.devuelto + Number(u.importe));
    s.usos.push({ id: u.id, tipo: u.tipo, fecha: u.fecha, importe: r2(u.importe), pago_id: u.pago_id,
      medio: u.medio, observaciones: u.observaciones });
  }
  for (const s of porClave.values()) s.disponible = r2(s.generado - s.aplicado - s.devuelto);

  if (clave) return porClave.get(clave) || null;
  return [...porClave.values()].sort((a, b) => b.disponible - a.disponible);
}

// Lo que queda a favor con el proveedor de un gasto (0 si no hay nada).
export async function disponibleDe(datos, transaction) {
  const k = claveProveedor(datos);
  if (!k) return 0;
  const s = await saldosAFavor({ clave: k, transaction });
  return s ? s.disponible : 0;
}

// Corregir o borrar el gasto que dejó el saldo no puede dejar en menos lo que
// ya se usó: primero hay que deshacer el pago (o la devolución) que lo usó.
export async function verificarQueAlcanza(datosDeProveedores, transaction) {
  const claves = [...new Set(datosDeProveedores.map(claveProveedor).filter(Boolean))];
  for (const k of claves) {
    const s = await saldosAFavor({ clave: k, transaction });
    if (s && s.disponible < -0.01) {
      throw new SaldoAFavorError(
        `Del saldo a favor con ${s.proveedor || "el proveedor"} ya se usaron ${pesos(s.aplicado + s.devuelto)} ` +
        `y con este cambio quedaría ${pesos(s.generado)}. Primero hay que borrar el pago o la devolución que lo usó.`
      );
    }
  }
}

// Lo que los pagos pasan la factura. `acepta` es la confirmación de la
// contadora: sin ella, pagar de más sigue sin dejarse (casi siempre es un error
// de tipeo, y el mensaje le dice cómo seguir si no lo es).
export function excesoSobre(base, pagado) {
  const exceso = r2(Number(pagado) - Number(base));
  return exceso > 0.01 ? exceso : 0;
}

export function mensajePagoDeMas(base, pagado, queEs = "la factura") {
  const comoSeguir = "Si es así, marcá que la diferencia queda a favor de la empresa con el proveedor y se guarda; " +
    "ese saldo se usa en otra factura suya o el proveedor lo devuelve. Si en realidad se pagó menos (el neto, con " +
    "la nota de crédito ya descontada), primero corregí el pago en Registrar pago → Pagos cargados y después guardá.";
  // Una nota de crédito que cubre toda la factura (una póliza que se anula).
  if (Number(base) <= 0.01) {
    const pasa = Number(base) < -0.01 ? ` y la pasan por ${pesos(-base)}` : "";
    const pagadoYa = Number(pagado) > 0.01 ? ` Ya se habían pagado ${pesos(pagado)}.` : "";
    return `Las notas de crédito cubren toda la factura${pasa}.${pagadoYa} Quedan ${pesos(r2(pagado - base))} ` +
      `a favor de la empresa. ${comoSeguir}`;
  }
  return `${queEs.charAt(0).toUpperCase() + queEs.slice(1)} es de ${pesos(base)} y lo pagado suma ${pesos(pagado)}: ` +
    `se pasa ${pesos(r2(pagado - base))}. ${comoSeguir}`;
}

// Lo pagado o comprometido por un comprobante: los pagos vivos (confirmados o
// previstos) más los cheques entregados sin debitar. Es la misma cuenta que la
// regla de oro. Un cheque rechazado no cuenta: no pagó nada.
export async function pagadoDe(duenio, transaction) {
  const s = calcularSaldo(0, await imputacionesDe(duenio, transaction));
  return r2(s.cubierto + (await enChequesPendientes(duenio, { transaction })));
}

/**
 * Deja el gasto valiendo su comprobante (`base`) más lo pagado de más, si la
 * contadora confirmó que queda a favor con el proveedor. Mira TODO lo pagado,
 * no solo lo cargado en el alta: una póliza pagada y después anulada con una
 * nota de crédito por el total deja a favor lo que se había pagado.
 * Sin confirmar, pasarse no se deja (`estricto`) o se deja el monto en el
 * comprobante para que lo frene la regla de oro.
 */
export async function fijarSaldoAFavor({ gasto, campoMonto, duenio, base, acepta, estricto = true, transaction }) {
  const pagado = await pagadoDe(duenio, transaction);
  const exceso = excesoSobre(base, pagado);
  if (exceso && !acepta && estricto) {
    throw new SaldoAFavorError(mensajePagoDeMas(base, pagado), 400, "PAGA_DE_MAS");
  }
  const saldo = exceso && acepta ? exceso : null;
  await gasto.update({ [campoMonto]: r2(Number(base) + (saldo || 0)), saldo_a_favor: saldo }, { transaction });
  return saldo;
}
