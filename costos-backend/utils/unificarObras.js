// Unificar dos obras que son la misma (pedido de un socio, 03/11/2026).
//
// En Falube se cargaron TABLA REDONDA y NACIONES UNIDAS T.R: es la escuela
// N° 232 Naciones Unidas, en Tabla Redonda. La primera la creó la carga de la
// planilla de enero, con el nombre que la contadora usaba en su Excel, y
// recibió 64 gastos de enero a marzo. Corregirlos de a uno era editar cada
// gasto con sus cheques; y la obra no se podía borrar con los gastos adentro.
//
// Unificar pasa a la obra que queda todo lo que apuntaba a la otra —gastos
// (también los de la papelera, que al restaurarse vuelven a la que queda),
// partes de gastos repartidos, certificados, presupuesto, empleados,
// asistencia, liquidaciones, asientos, vínculos con los otros sistemas— y
// después borra la que sobra. No cambia ningún importe ni ningún total de la
// empresa: solo de qué obra es cada cosa. Por eso se hace aunque toque meses
// cerrados, y se avisa cuáles.
//
// Lo que no se puede juntar sin decidir algo frena la unificación y se dice
// qué es: dos certificados con el mismo número, dos presupuestos, el mismo
// empleado en las dos el mismo día, dos liquidaciones de la misma quincena.
// Tampoco se unifica una obra que tiene fecha de inicio: se lleva una parte de
// los gastos de oficina calculada al vuelo, y esa parte se repartiría entre
// todas las obras en vez de pasar a la que queda.

import { Op, QueryTypes } from "sequelize";
import { sequelize } from "../database.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import { mesesCerrados, NOMBRES_MES } from "./periodos.js";
import { hoyArgentina } from "./fechas.js";
import { anotarCambio } from "./registroCambios.js";

// Lo que es cada tabla con `obra_id` para quien lee el ensayo. Una tabla nueva
// también se pasa: sale con su nombre. Lo usa también borrarObra.js.
export const QUE_ES = {
  gastos: ["un gasto", "gastos"],
  gasto_obras: ["una parte de un gasto repartido", "partes de gastos repartidos"],
  facturas_gasto: ["una factura de un gasto repartido", "facturas de gastos repartidos"],
  items_factura: ["un renglón de factura", "renglones de facturas"],
  certificados: ["un certificado", "certificados"],
  anticipos_obra: ["un cobro de anticipo", "cobros de anticipo"],
  cobros_esperados: ["un cobro esperado por el gerente", "cobros esperados por el gerente"],
  presupuestos_obra: ["un presupuesto", "presupuestos"],
  notas_pedido: ["una nota de pedido", "notas de pedido"],
  empleados: ["un empleado trabajando en ella", "empleados trabajando en ella"],
  empleados_obras: ["un tramo de un empleado en la obra", "tramos de empleados en la obra"],
  empleados_bajas: ["la baja de un empleado", "bajas de empleados"],
  asistencias: ["un registro de asistencia", "registros de asistencia"],
  mapeo_obras: ["un vínculo con el sistema de asistencia o de certificaciones", "vínculos con el sistema de asistencia o de certificaciones"],
  liquidaciones: ["una liquidación de mano de obra", "liquidaciones de mano de obra"],
  fondo_reparo_movimientos: ["un movimiento del fondo de reparo", "movimientos del fondo de reparo"],
  polizas_garantia: ["una póliza de garantía", "pólizas de garantía"],
  bienes_uso: ["un bien de uso", "bienes de uso"],
  movimientos_fondos: ["un movimiento de fondos", "movimientos de fondos"],
  asientos_contables: ["un asiento contable", "asientos contables"],
  asiento_partidas: ["un renglón de asiento", "renglones de asientos"],
  novedades_certificado: ["un aviso de certificación", "avisos de certificación"],
};

export const cuantos = (n, [uno, varios]) => (n === 1 ? uno : `${n} ${varios}`);
export const enLista = (partes) => (partes.length <= 1 ? partes.join("")
  : `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`);
export const nombreMes = (clave) => {
  const [anio, mes] = clave.split("-").map(Number);
  return `${NOMBRES_MES[mes - 1].toLowerCase()} de ${anio}`;
};

export class ObrasNoSeUnificanError extends Error {
  constructor(message, detalle = {}) {
    super(message);
    this.status = 409;
    this.codigo = "OBRAS_NO_SE_UNIFICAN";
    this.detalle = detalle;
  }
}

const consulta = (q, replacements, transaction) =>
  sequelize.query(q, { replacements, type: QueryTypes.SELECT, transaction });

// Las tablas con `obra_id`, y cuántas filas de la obra tiene cada una. Se
// cuenta todo, también lo borrado: lo que vuelve de la papelera tiene que
// volver a la obra que queda.
async function filasDeLaObra(obraId, transaction) {
  const tablas = await consulta(
    `SELECT TABLE_NAME AS tabla FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'obra_id' AND TABLE_NAME <> 'obras'
      ORDER BY TABLE_NAME`, [], transaction);
  const filas = [];
  for (const { tabla } of tablas) {
    const [{ n }] = await consulta(`SELECT COUNT(*) AS n FROM \`${tabla}\` WHERE obra_id = ?`, [obraId], transaction);
    if (Number(n) > 0) filas.push({ tabla, cuantos: Number(n) });
  }
  return filas;
}

// Lo que choca entre las dos obras. Los certificados y los presupuestos
// borrados no cuentan; las liquidaciones sí, porque el índice único de la base
// no mira la papelera.
async function choques(origen, destino, transaction) {
  const motivos = [];
  const certs = await consulta(
    `SELECT a.numero, a.tipo FROM certificados a
       JOIN certificados b ON b.numero = a.numero AND b.tipo = a.tipo AND b.obra_id = ? AND b.deletedAt IS NULL
      WHERE a.obra_id = ? AND a.deletedAt IS NULL`, [destino.id, origen.id], transaction);
  if (certs.length) {
    motivos.push(`las dos tienen ${certs.length === 1 ? "el certificado" : "los certificados"} N° ` +
      `${enLista(certs.map((c) => `${c.numero}${c.tipo === "certificado" ? "" : " (fondo de reparo)"}`))}`);
  }
  const [{ a, b }] = await consulta(
    `SELECT SUM(obra_id = ?) AS a, SUM(obra_id = ?) AS b FROM presupuestos_obra WHERE obra_id IN (?, ?)`,
    [origen.id, destino.id, origen.id, destino.id], transaction);
  if (Number(a) > 0 && Number(b) > 0) motivos.push("las dos tienen presupuesto cargado");
  const dias = await consulta(
    `SELECT COUNT(*) AS n FROM asistencias a
       JOIN asistencias b ON b.empleado_id = a.empleado_id AND b.fecha = a.fecha AND b.obra_id = ?
      WHERE a.obra_id = ?`, [destino.id, origen.id], transaction);
  if (Number(dias[0].n) > 0) motivos.push(`hay ${cuantos(Number(dias[0].n), ["un día", "días"])} con el mismo empleado en las dos`);
  const quincenas = await consulta(
    `SELECT a.periodo, a.quincena FROM liquidaciones a
       JOIN liquidaciones b ON b.periodo = a.periodo AND b.quincena = a.quincena AND b.obra_id = ?
      WHERE a.obra_id = ?`, [destino.id, origen.id], transaction);
  if (quincenas.length) {
    motivos.push(`las dos tienen liquidada la quincena ${enLista(quincenas.map((q) => `${q.quincena} de ${q.periodo}`))}`);
  }
  return motivos;
}

// Los meses cerrados en que la obra que se va tiene gastos: se avisan, no frenan.
async function mesesCerradosConGastos(obraId, transaction) {
  const cerrados = await mesesCerrados(transaction);
  if (!cerrados.size) return [];
  const fechas = await consulta(
    `SELECT DISTINCT DATE_FORMAT(fecha, '%Y-%m') AS mes FROM gastos WHERE obra_id = ?`, [obraId], transaction);
  return fechas.map((f) => f.mes).filter((m) => cerrados.has(m)).sort();
}

// Las fotos del reparto de la oficina que nombran a la obra que se va: su
// parte pasa a la que queda.
async function fotosConLaObra(obraId, transaction) {
  return (await GastoAdministrativo.findAll({
    where: { prorrateo_snapshot: { [Op.ne]: null } },
    attributes: ["id", "prorrateo_snapshot"], paranoid: false, transaction,
  })).filter((g) => Array.isArray(g.prorrateo_snapshot)
    && g.prorrateo_snapshot.some((r) => Number(r.obra_id) === Number(obraId)));
}

function fotoUnificada(foto, origen, destino) {
  const pctDe = foto.filter((r) => Number(r.obra_id) === Number(origen.id)).reduce((s, r) => s + Number(r.pct || 0), 0);
  const resto = foto.filter((r) => Number(r.obra_id) !== Number(origen.id));
  const suya = resto.find((r) => Number(r.obra_id) === Number(destino.id));
  if (suya) return resto.map((r) => (r === suya ? { ...r, pct: Number(r.pct || 0) + pctDe } : r));
  return [...resto, { obra_id: destino.id, obra_nombre: destino.nombre, pct: pctDe }];
}

// Dos partes del mismo gasto que iban una a cada obra quedan las dos en la
// que queda: se juntan en una sola, por la suma. Solo con las columnas del
// modelo (models/GastoObra.js): la base de desarrollo tiene además
// `item_factura_id`, del reparto renglón por renglón que no se usó, y
// producción no; agruparla dio un 500 la primera vez en Falube.
async function juntarPartesRepetidas(destinoId, transaction) {
  const grupos = await consulta(
    `SELECT MIN(id) AS queda, GROUP_CONCAT(id) AS ids, SUM(importe) AS importe FROM gasto_obras
      WHERE obra_id = ?
      GROUP BY gasto_id, gasto_admin_id, factura_gasto_id, oficina
     HAVING COUNT(*) > 1`, [destinoId], transaction);
  for (const g of grupos) {
    const sobran = String(g.ids).split(",").map(Number).filter((id) => id !== Number(g.queda));
    await sequelize.query(`UPDATE gasto_obras SET importe = ? WHERE id = ?`, { replacements: [g.importe, g.queda], transaction });
    await sequelize.query(`DELETE FROM gasto_obras WHERE id IN (?)`, { replacements: [sobran], transaction });
  }
  return grupos.length;
}

// El empleado que pasó de una a la otra queda con dos tramos seguidos en la
// misma obra: se juntan, como si nunca hubiera cambiado.
async function juntarTramosSeguidos(destinoId, transaction) {
  const tramos = await consulta(
    `SELECT id, empleado_id, obra_id, desde, hasta FROM empleados_obras
      WHERE empleado_id IN (SELECT empleado_id FROM empleados_obras WHERE obra_id = ?)
      ORDER BY empleado_id, desde IS NOT NULL, desde, id`, [destinoId], transaction);
  let juntados = 0;
  for (let i = 1; i < tramos.length; i++) {
    const ant = tramos[i - 1], act = tramos[i];
    if (ant.empleado_id !== act.empleado_id) continue;
    if (Number(ant.obra_id) !== Number(destinoId) || Number(act.obra_id) !== Number(destinoId)) continue;
    await sequelize.query(`UPDATE empleados_obras SET hasta = ? WHERE id = ?`, { replacements: [act.hasta, ant.id], transaction });
    await sequelize.query(`DELETE FROM empleados_obras WHERE id = ?`, { replacements: [act.id], transaction });
    tramos[i] = { ...ant, hasta: act.hasta };
    juntados++;
  }
  return juntados;
}

// Pasa todo lo de `origen` a `destino` y borra `origen`. Con `ensayo` solo
// dice lo que haría. Lanza ObrasNoSeUnificanError si algo no se puede juntar.
export async function unificarObras(origen, destino, { ensayo = false } = {}) {
  if (Number(origen.id) === Number(destino.id)) throw new ObrasNoSeUnificanError("Es la misma obra.");
  const filas = await filasDeLaObra(origen.id);
  const mueve = filas.map((f) => ({ ...f, que: cuantos(f.cuantos, QUE_ES[f.tabla] || [`un registro en ${f.tabla}`, `registros en ${f.tabla}`]) }));
  const motivos = await choques(origen, destino);
  if (origen.fecha_activacion) {
    motivos.push(`«${origen.nombre}» tiene fecha de inicio y se lleva una parte de los gastos de oficina; ` +
      "sacale la fecha de inicio (✏️ de la obra) y volvé a intentar");
  }
  const cerrados = await mesesCerradosConGastos(origen.id);
  const fotos = await fotosConLaObra(origen.id);
  const resumen = {
    origen: { id: origen.id, nombre: origen.nombre },
    destino: { id: destino.id, nombre: destino.nombre },
    mueve,
    gastos_de_oficina: fotos.length,
    meses_cerrados: cerrados.map(nombreMes),
  };
  if (motivos.length) {
    throw new ObrasNoSeUnificanError(
      `No se puede pasar «${origen.nombre}» a «${destino.nombre}»: ${enLista(motivos)}.`, { ...resumen, motivos });
  }
  if (ensayo) return { ...resumen, ensayo: true };

  await sequelize.transaction(async (transaction) => {
    // Otra vez adentro: entre el ensayo y esto pudo cargarse algo.
    const otraVez = await choques(origen, destino, transaction);
    if (otraVez.length) {
      throw new ObrasNoSeUnificanError(`No se puede pasar «${origen.nombre}» a «${destino.nombre}»: ${enLista(otraVez)}.`, { motivos: otraVez });
    }
    for (const { tabla } of await filasDeLaObra(origen.id, transaction)) {
      await sequelize.query(`UPDATE \`${tabla}\` SET obra_id = ? WHERE obra_id = ?`, { replacements: [destino.id, origen.id], transaction });
    }
    resumen.partes_juntadas = await juntarPartesRepetidas(destino.id, transaction);
    resumen.tramos_juntados = await juntarTramosSeguidos(destino.id, transaction);
    for (const g of await fotosConLaObra(origen.id, transaction)) {
      await GastoAdministrativo.update(
        { prorrateo_snapshot: fotoUnificada(g.prorrateo_snapshot, origen, destino) },
        { where: { id: g.id }, paranoid: false, transaction });
    }
    // Queda dicho en la obra borrada a dónde fue lo suyo.
    const nota = `Unificada en «${destino.nombre}» (obra ${destino.id}) el ${hoyArgentina().split("-").reverse().join("/")}.`;
    await origen.update({
      descripcion: origen.descripcion ? `${origen.descripcion}\n${nota}` : nota, activa: false,
    }, { transaction });
    await origen.destroy({ transaction });
    // Los UPDATE de arriba no pasan por los modelos y el registro de cambios no
    // los ve: se anota la unificación entera, con qué pasó de una a la otra.
    await anotarCambio({
      tabla: "obras", registro_id: origen.id, accion: "unificada",
      descripcion: `${origen.nombre} → ${destino.nombre} (obra ${destino.id})`,
      cambios: { pasa_a: `${destino.nombre} (obra ${destino.id})`, mueve: resumen.mueve.map((m) => `${m.que}`) },
    }, { transaction });
  });
  return resumen;
}

// El texto del ensayo y del resultado, para la pantalla o la API.
export function describirUnificacion(r) {
  const que = r.mueve.length ? enLista(r.mueve.filter((m) => m.tabla !== "asiento_partidas").map((m) => m.que)) : "nada";
  const partes = [`${r.ensayo ? "Pasaría" : "Pasó"} a «${r.destino.nombre}» ${que}, y ${r.ensayo ? "borraría" : "borró"} «${r.origen.nombre}».`];
  if (r.gastos_de_oficina) partes.push(`Su parte de ${cuantos(r.gastos_de_oficina, ["un gasto", "gastos"])} de oficina ${r.ensayo ? "pasaría" : "pasó"} a la que queda.`);
  if (r.meses_cerrados.length) {
    partes.push(`Toca ${r.meses_cerrados.length === 1 ? "un mes cerrado" : "meses cerrados"} (${enLista(r.meses_cerrados)}): ` +
      "no cambia ningún total de la empresa, solo de qué obra es cada gasto.");
  }
  return partes.join(" ");
}
