// Cobros de certificados sin obra asignada (models/CobroSinImputar.js): lo que
// entró, lo que ya se imputó a certificados o anticipos y lo que queda.
//
// La plata entra a la caja el día del cobro, se sepa o no de qué obra es. Por
// eso el flujo de caja, el saldo y el informe anual suman, además de los
// certificados y anticipos cobrados, lo que queda SIN IMPUTAR de cada cobro.
// Al imputarlo, esa parte pasa a ser un certificado (o anticipo) cobrado en la
// misma fecha: la caja no cambia, solo aparece en la obra.

import { Op } from "sequelize";
import CobroSinImputar from "../models/CobroSinImputar.js";
import Certificado from "../models/Certificado.js";
import AnticipoObra from "../models/AnticipoObra.js";
import Obra from "../models/Obra.js";

const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const dia = (f) => (f ? String(f).slice(0, 10) : null);

/**
 * Los cobros (todos, o los de un período) con sus imputaciones y lo que queda.
 * → [{ id, fecha, importe, pagador, referencia, observaciones, imputado, saldo, imputaciones: [...] }]
 */
export async function cobrosConSaldo({ desde = null, hasta = null, ids = null, transaction } = {}) {
  const where = {};
  if (desde && hasta) where.fecha = { [Op.between]: [desde, hasta] };
  if (ids) where.id = { [Op.in]: ids };
  const cobros = await CobroSinImputar.findAll({ where, order: [["fecha", "DESC"], ["id", "DESC"]], transaction });
  if (!cobros.length) return [];
  const idsC = cobros.map((c) => c.id);
  const incluirObra = [{ model: Obra, as: "obra", attributes: ["id", "nombre"], required: false }];
  const certs = await Certificado.findAll({ where: { cobro_sin_imputar_id: { [Op.in]: idsC } }, include: incluirObra, transaction });
  const ants = await AnticipoObra.findAll({ where: { cobro_sin_imputar_id: { [Op.in]: idsC } }, include: incluirObra, transaction });
  return cobros.map((c) => {
    const imputaciones = [
      ...certs.filter((x) => x.cobro_sin_imputar_id === c.id).map((x) => ({
        tipo: "certificado", id: x.id, obra_id: x.obra_id, obra: x.obra?.nombre || null, numero: x.numero, monto: r2(x.monto),
        devolucion_fondo_reparo: x.tipo === "devolucion_fondo_reparo",
      })),
      ...ants.filter((x) => x.cobro_sin_imputar_id === c.id).map((x) => ({
        tipo: "anticipo", id: x.id, obra_id: x.obra_id, obra: x.obra?.nombre || null, numero: null, monto: r2(x.monto),
      })),
    ];
    const imputado = r2(imputaciones.reduce((s, i) => s + i.monto, 0));
    return {
      id: c.id, fecha: dia(c.fecha), importe: r2(c.importe), pagador: c.pagador || null, referencia: c.referencia || null,
      observaciones: c.observaciones || null, imputado, saldo: r2(Number(c.importe) - imputado), imputaciones,
    };
  });
}

/** Lo que entró en un período y todavía no se imputó a ninguna obra. */
export async function sinImputarEnRango(desde, hasta, opciones = {}) {
  return r2((await cobrosConSaldo({ desde, hasta, ...opciones })).reduce((s, c) => s + Math.max(0, c.saldo), 0));
}
