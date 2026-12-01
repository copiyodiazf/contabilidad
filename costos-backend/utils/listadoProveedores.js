// El listado de proveedores, visto desde la carga de gastos.
//
// El catálogo existía desde el módulo de notas de pedido, pero en producción
// estaba vacío: los gastos escribían el proveedor a mano, y así había 27
// nombres distintos con solo 7 CUIT, con repetidos como "Colegio Ing. y Arq."
// y "Colegio de Ing. y Arq.".
//
// Para que se llene solo, un gasto que trae proveedor y CUIT válido lo suma al
// listado si ese CUIT no estaba. No se pisa nada: si el CUIT ya está, manda el
// nombre del listado.

import { Op } from "sequelize";
import Proveedor from "../models/Proveedor.js";
import { esCuit, normalizarCuit } from "./validacion.js";

/** El proveedor que ya tiene ese CUIT (salvo el propio, al editar). */
export async function proveedorConCuit(cuit, salvoId = null) {
  const c = normalizarCuit(cuit);
  if (!c) return null;
  const where = { cuit: c };
  if (salvoId) where.id = { [Op.ne]: salvoId };
  return Proveedor.findOne({ where });
}

/**
 * Suma el proveedor del gasto al listado. No falla nunca: si algo sale mal, el
 * gasto ya está guardado y eso es lo que importa.
 */
export async function anotarProveedor({ nombre, cuit, esPersonal = false }) {
  // En sueldos y jornales el "proveedor" es el empleado y el CUIT es el suyo:
  // no es un proveedor, y meterlo ensuciaría el listado de las dos empresas.
  if (esPersonal) return null;
  try {
    const n = String(nombre || "").trim();
    const c = normalizarCuit(cuit);
    if (!n || !esCuit(c)) return null;
    if (await proveedorConCuit(c)) return null;
    return await Proveedor.create({ nombre: n, cuit: c, activo: true });
  } catch (e) {
    console.error("Anotando el proveedor del gasto en el listado:", e.message);
    return null;
  }
}
