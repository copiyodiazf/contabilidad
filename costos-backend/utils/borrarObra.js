// Borrar una obra: solo una que no tenga nada cargado (pedido de un socio, 30/10/2026).
//
// Antes DELETE /obras/:id la borraba sin mirar nada (la pantalla no lo
// ofrecía). Borrada, la obra salía de la lista, pero sus gastos, certificados
// y presupuesto le seguían apuntando, y el reparto de los gastos de oficina la
// seguía contando: lee las obras borradas a propósito, para que borrar una no
// cambie el pasado. Sin fecha de baja, se seguía llevando su parte todos los
// meses sin que nadie la viera.
//
// Así que se borra solo una obra vacía —la que se creó por error, la que no se
// ganó— y como si nunca hubiera existido: sale del reparto de los gastos de
// oficina y su parte vuelve a las demás obras. Eso cambia los meses en que
// estuvo, así que si se llevó algo en un mes cerrado no se borra. Una obra con
// historia no se borra: se cierra con la fecha de baja.

import { Op, QueryTypes } from "sequelize";
import { sequelize } from "../database.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import { prorratearPeriodo } from "../routes/gastosAdmin.js";
import { anioMesDe, mesesCerrados } from "./periodos.js";
// Qué es cada tabla con `obra_id` para quien lee el mensaje: lo comparte con
// la unificación. Una tabla nueva con `obra_id` frena el borrado aunque no
// esté en la lista (sale con su nombre): mejor un mensaje feo que una obra
// borrada con cosas adentro.
import { QUE_ES, cuantos, enLista, nombreMes } from "./unificarObras.js";

// Los renglones de un asiento ya se nombran con su asiento.
const SE_NOMBRA_CON = { asiento_partidas: "asientos_contables" };

// Lo que cuenta de algunas tablas. Las facturas y las partes de un gasto
// borrado del todo quedan sueltas (el gasto se va, ellas no): solo cuentan si
// su gasto sigue, aunque sea en la papelera. Un asiento en borrador se rehace
// desde su comprobante, y el de un comprobante que ya no está se va solo al
// volver a generar el libro: no frena. Uno confirmado sí.
const CON_DUENIO = "(gasto_id IN (SELECT id FROM gastos) OR gasto_admin_id IN (SELECT id FROM gastos_administrativos))";
const SOLO = {
  facturas_gasto: CON_DUENIO,
  gasto_obras: CON_DUENIO,
  asientos_contables: "estado <> 'borrador'",
  asiento_partidas: "asiento_id IN (SELECT id FROM asientos_contables WHERE estado <> 'borrador')",
};
// Los avisos de certificación guardan el nombre de la obra y no suman nada.
const NO_FRENAN = new Set(["novedades_certificado"]);

// Todo lo que apunta a la obra, tabla por tabla. Los gastos de la papelera
// cuentan: se pueden restaurar, y volverían apuntando a una obra borrada. Del
// resto se cuenta lo vivo (no hay de dónde restaurarlo).
export async function loQueTieneLaObra(obraId, { transaction } = {}) {
  const tablas = await sequelize.query(
    `SELECT c.TABLE_NAME AS tabla,
            (SELECT COUNT(*) FROM information_schema.COLUMNS d
              WHERE d.TABLE_SCHEMA = c.TABLE_SCHEMA AND d.TABLE_NAME = c.TABLE_NAME
                AND d.COLUMN_NAME = 'deletedAt') AS con_papelera
       FROM information_schema.COLUMNS c
      WHERE c.TABLE_SCHEMA = DATABASE() AND c.COLUMN_NAME = 'obra_id'
      ORDER BY c.TABLE_NAME`,
    { type: QueryTypes.SELECT, transaction }
  );
  const tiene = [];
  for (const { tabla, con_papelera } of tablas) {
    if (NO_FRENAN.has(tabla)) continue;
    const papelera = Number(con_papelera) > 0;
    const [fila] = await sequelize.query(
      `SELECT COUNT(*) AS total${papelera ? ", SUM(deletedAt IS NOT NULL) AS borrados" : ""}
         FROM \`${tabla}\` WHERE obra_id = ?${SOLO[tabla] ? ` AND ${SOLO[tabla]}` : ""}`,
      { replacements: [obraId], type: QueryTypes.SELECT, transaction }
    );
    const borrados = papelera ? Number(fila.borrados || 0) : 0;
    const total = Number(fila.total || 0);
    const cuenta = tabla === "gastos" ? total : total - borrados;
    const enPapelera = tabla === "gastos" ? borrados : 0;
    if (cuenta > 0) tiene.push({ tabla, cuantos: cuenta, en_papelera: enPapelera });
  }
  return tiene;
}

export function describirLoQueTiene(tiene) {
  const tablas = new Set(tiene.map((t) => t.tabla));
  return enLista(tiene.filter((t) => !tablas.has(SE_NOMBRA_CON[t.tabla])).map((t) => {
    const texto = cuantos(t.cuantos, QUE_ES[t.tabla] || [`un registro en ${t.tabla}`, `registros en ${t.tabla}`]);
    if (!t.en_papelera) return texto;
    if (t.en_papelera < t.cuantos) return `${texto} (${t.en_papelera} en la papelera)`;
    return `${texto} (${t.cuantos === 1 ? "en la papelera" : "todos en la papelera"})`;
  }));
}

// Lo que la obra se llevó del reparto de los gastos de oficina, mes por mes,
// con la misma cuenta que leen el costo real y los informes.
async function loQueAbsorbio(obraId) {
  const { items } = await prorratearPeriodo({});
  const porMes = new Map();
  for (const it of items) {
    const a = (it.asignaciones || []).find((x) => Number(x.obra_id) === Number(obraId));
    if (!a || Math.abs(Number(a.monto) || 0) < 0.005) continue;
    const p = anioMesDe(it.fecha);
    if (!p) continue;
    const clave = `${p.anio}-${String(p.mes).padStart(2, "0")}`;
    porMes.set(clave, (porMes.get(clave) || 0) + Number(a.monto));
  }
  return porMes;
}

export class ObraNoSeBorraError extends Error {
  constructor(message, detalle = {}) {
    super(message);
    this.status = 409;
    this.codigo = "OBRA_CON_DATOS";
    this.detalle = detalle;
  }
}

const COMO_CERRARLA =
  "Si terminó o no va más, se cierra con la fecha de baja (✏️ de la obra → Fecha de baja / cierre): " +
  "deja de llevarse gastos de oficina y lo que tiene queda.";

// Borra la obra si se puede; si no, lanza ObraNoSeBorraError con el motivo.
// Devuelve cuántos gastos de oficina se repartían con ella.
export async function borrarObra(obra) {
  const tiene = await loQueTieneLaObra(obra.id);
  if (tiene.length) {
    const soloPapelera = tiene.every((t) => t.en_papelera === t.cuantos);
    throw new ObraNoSeBorraError(
      `No se puede borrar «${obra.nombre}»: tiene ${describirLoQueTiene(tiene)}. ` +
      (soloPapelera
        ? "Si esos gastos no van más, borralos del todo desde Control y cierre → Papelera, y después la obra."
        : COMO_CERRARLA),
      { tiene }
    );
  }

  const cerrados = await mesesCerrados();
  const absorbio = await loQueAbsorbio(obra.id);
  const enCerrados = [...absorbio.keys()].filter((m) => cerrados.has(m)).sort();
  if (enCerrados.length) {
    throw new ObraNoSeBorraError(
      `No se puede borrar «${obra.nombre}»: se llevó una parte de los gastos de oficina de ` +
      `${enLista(enCerrados.map(nombreMes))}, ${enCerrados.length === 1 ? "que está cerrado" : "que están cerrados"}. ` +
      `Borrarla les cambiaría los números. ${COMO_CERRARLA}`,
      { meses_cerrados: enCerrados }
    );
  }

  // Las fotos del reparto que la nombran (también las de la papelera: si el
  // gasto vuelve, vuelve sin ella). Las demás obras conservan su proporción
  // entre sí: es lo que habría dado el reparto si esta obra no hubiera estado.
  const fotos = (await GastoAdministrativo.findAll({
    where: { prorrateo_snapshot: { [Op.ne]: null } }, attributes: ["id", "prorrateo_snapshot"], paranoid: false,
  })).filter((g) => Array.isArray(g.prorrateo_snapshot)
    && g.prorrateo_snapshot.some((r) => Number(r.obra_id) === Number(obra.id)));

  await sequelize.transaction(async (transaction) => {
    for (const g of fotos) {
      const resto = g.prorrateo_snapshot.filter((r) => Number(r.obra_id) !== Number(obra.id));
      const suma = resto.reduce((s, r) => s + Number(r.pct || 0), 0);
      const nueva = suma > 0 ? resto.map((r) => ({ ...r, pct: Number(r.pct) / suma })) : null;
      await GastoAdministrativo.update({ prorrateo_snapshot: nueva }, { where: { id: g.id }, paranoid: false, transaction });
    }
    // Sin fechas no entra a ningún reparto calculado al vuelo: el reparto lee
    // también las obras borradas.
    await obra.update({ fecha_activacion: null, fecha_desactivacion: null, activa: false }, { transaction });
    await obra.destroy({ transaction });
  });
  return { gastos_de_oficina: fotos.length, meses: [...absorbio.keys()].sort() };
}
