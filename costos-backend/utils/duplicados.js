// Freno a la carga doble de una misma factura.
//
// Cargar dos veces la factura del corralón es el error más fácil de cometer y
// el más caro de encontrar: infla el costo de la obra y nadie se da cuenta
// hasta que no cierra un número.
//
// No se usa un índice único en la base a propósito. Un índice bloquearía sin
// salida casos que son legítimos: un proveedor que reinicia su numeración, una
// nota de crédito con el mismo número, o simplemente un gasto que está en la
// papelera ocupando el número. Acá se avisa, se explica, y la persona decide.
// Es el mismo criterio que ya usaban los cheques duplicados.

import { Op } from "sequelize";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import FacturaGasto from "../models/FacturaGasto.js";

export class GastoDuplicadoError extends Error {
  constructor({ proveedor, nro_comprobante, existente, esAdmin }) {
    const donde = esAdmin ? "gasto administrativo" : "gasto";
    super(
      `Ya hay un ${donde} cargado con la factura N° ${nro_comprobante} de ${proveedor} ` +
      `(del ${existente.fecha}, por $${Number(existente.monto_total ?? existente.monto).toLocaleString("es-AR")}). ` +
      `Si de verdad es otro comprobante distinto con el mismo número, confirmá para cargarlo igual.`
    );
    this.name = "GastoDuplicadoError";
    this.status = 409;
    this.codigo = "GASTO_DUPLICADO";
    this.existente_id = existente.id;
  }
}

const normalizar = (v) => String(v || "").trim().toLowerCase();

// Busca otro gasto del mismo proveedor con el mismo número de comprobante.
// Sin proveedor o sin número no hay nada que comparar: se deja pasar.
export async function buscarGastoDuplicado({ proveedor, nro_comprobante, excluirId, esAdmin = false, clase = "factura" }, transaction) {
  const prov = normalizar(proveedor);
  const nro = normalizar(nro_comprobante);
  if (!prov || !nro) return null;
  // Una nota de crédito o de débito lleva su propia numeración: la NC 0001-5
  // no choca con la factura 0001-5 del mismo proveedor.
  const suClase = clase || "factura";

  const Modelo = esAdmin ? GastoAdministrativo : Gasto;
  const where = { nro_comprobante: { [Op.ne]: null } };
  if (excluirId) where.id = { [Op.ne]: excluirId };

  // Se compara normalizado en memoria (no en SQL) para que "0001-123" y
  // " 0001-123 " cuenten como el mismo, sin depender del collation de la base.
  const candidatos = await Modelo.findAll({ where, transaction });
  const directo = suClase === "factura" && candidatos.find(
    (c) => normalizar(c.nro_comprobante) === nro && normalizar(c.proveedor) === prov
  );
  if (directo) return directo;

  // Y factura por factura: un gasto con varias facturas guarda los números
  // juntos ("0001-1 + 0001-2"), así que comparar contra ese texto no alcanza.
  const campo = esAdmin ? "gasto_admin_id" : "gasto_id";
  const facturas = await FacturaGasto.findAll({
    where: { [campo]: { [Op.ne]: null }, nro_comprobante: { [Op.ne]: null } },
    transaction,
  });
  for (const f of facturas) {
    if (normalizar(f.nro_comprobante) !== nro) continue;
    if ((f.clase || "factura") !== suClase) continue;
    if (excluirId && Number(f[campo]) === Number(excluirId)) continue;
    const duenio = candidatos.find((c) => c.id === f[campo]) ||
      await Modelo.findByPk(f[campo], { transaction });
    if (duenio && normalizar(duenio.proveedor) === prov) return duenio;
  }
  return null;
}

// Lanza si hay duplicado y no lo autorizaron explícitamente.
export async function verificarDuplicado(datos, transaction) {
  if (datos.permitirDuplicados) return;
  const existente = await buscarGastoDuplicado(datos, transaction);
  if (existente) throw new GastoDuplicadoError({ ...datos, existente, esAdmin: datos.esAdmin });
}

// Traduce el error a respuesta HTTP; true si lo manejó.
export function responderSiGastoDuplicado(res, err) {
  if (err instanceof GastoDuplicadoError) {
    res.status(409).json({ message: err.message, codigo: err.codigo, existente_id: err.existente_id });
    return true;
  }
  return false;
}
