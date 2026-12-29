import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import Certificado from "../models/Certificado.js";
import Obra from "../models/Obra.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { esFecha, esFechaNoFutura, esMonto, esTexto, enLista, validar, soloCampos } from "../utils/validacion.js";
import upload from "../middlewares/upload.js";
import { avisoCobroRepetido } from "../utils/cobrosSinImputar.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import {
  MAX_ARCHIVOS, subirArchivos, descartarSubidas, guardarComprobantes,
  limpiarEnCloudinary, parsearIds, responderSiErrorComprobante, includeComprobantes,
} from "../utils/comprobantes.js";

const FECHA_FUTURA = "La fecha no puede ser posterior a hoy. Certificados de meses anteriores sí se pueden cargar.";

const router = express.Router();

const ESTADOS = ["presentado", "cobrado"];
// La devolución del fondo de reparo que se presenta y se cobra aparte del
// certificado (Parque de la Chacarera, cert. 6: presentado un mes después).
// Si llega en la misma transferencia del cobro, va como parte de ese cobro
// (`devolucion_fondo_reparo`), como en el Jardín 12.
const TIPOS = ["certificado", "devolucion_fondo_reparo"];
const CAMPOS_EDITABLES = ["numero", "monto", "fecha_presentacion", "estado", "fecha_cobro", "observaciones", "devolucion_fondo_reparo", "tipo", "certificado_origen_id"];
const esDevolucion = (tipo) => tipo === "devolucion_fondo_reparo";
const MSJ_TIPO = "Tipo inválido: es un certificado o un fondo de reparo.";
const MSJ_ORIGEN = "El certificado elegido no es de esta obra: elegí uno de esta obra, o dejalo sin certificado.";
const MSJ_FECHA_FR = "Poné el día en que se cobró el fondo de reparo.";
const MSJ_FECHA_CERT = "Falta una fecha: la de presentación o, si ya se cobró y no sabés cuándo se presentó, la de cobro.";
const msjSinFecha = (tipo) => (esDevolucion(tipo) ? MSJ_FECHA_FR : MSJ_FECHA_CERT);
const repetidoMsj = (tipo, numero) => (esDevolucion(tipo)
  ? `Ya está cargado el fondo de reparo del certificado N° ${numero} en esta obra.`
  : `Ya hay un certificado N° ${numero} cargado en esta obra.`);

const sinValor = (v) => v === undefined || v === null || String(v).trim() === "";
const fechaAr = (f) => String(f).slice(0, 10).split("-").reverse().join("/");

// El certificado cuyo fondo de reparo se devuelve: de la misma obra, y un
// certificado (no otro fondo de reparo). El número sale de él.
//
// Puede no estar (pedido de la contadora de Falube, 24/11/2026): no siempre se
// sabe de qué certificado es lo que devolvieron ni cuándo se presentó. Alcanza
// con la obra, el importe y el día que se cobró; el número queda vacío y la
// fecha de presentación es la del cobro.
async function certificadoDeOrigen(obraId, id, transaction) {
  if (!id) return null;
  const c = await Certificado.findByPk(Number(id), { transaction });
  return c && Number(c.obra_id) === Number(obraId) && !esDevolucion(c.tipo) ? c : null;
}

// Un fondo de reparo sin certificado no tiene número con qué compararse: lo
// repetido es otro de la misma obra, por el mismo importe y el mismo día.
async function fondoSinCertificadoRepetido({ obra_id, monto, fecha_presentacion, fecha_cobro }) {
  return Certificado.findOne({
    where: {
      obra_id, tipo: "devolucion_fondo_reparo", certificado_origen_id: null,
      monto: Math.round(Number(monto) * 100) / 100, fecha_presentacion, fecha_cobro: fecha_cobro || null,
    },
  });
}

// De lo cobrado, cuánto fue devolución del fondo de reparo (vacío o 0 = nada).
// Es una parte del monto, no algo que se suma: por eso no puede pasarlo.
const MSJ_DEVOLUCION = "La devolución del fondo de reparo es una parte de lo cobrado: no puede ser mayor que el monto del certificado.";
function reglasDevolucion(devolucion, monto, estado) {
  return [
    [sinValor(devolucion) || esMonto(devolucion, { permitirCero: true }), "La devolución del fondo de reparo tiene que ser un importe (o quedar vacía)."],
    [sinValor(devolucion) || !esMonto(devolucion, { permitirCero: true }) || !esMonto(monto) || Number(devolucion) <= Number(monto), MSJ_DEVOLUCION],
    [sinValor(devolucion) || Number(devolucion) === 0 || estado === "cobrado", "La devolución del fondo de reparo se carga con el cobro: primero hay que marcar el certificado como cobrado."],
  ];
}
const devolucionAGuardar = (v) => (sinValor(v) || Number(v) === 0 ? null : Number(v));

// ¿Ya hay otro certificado con el mismo número en la misma obra?
// Cargar dos veces el mismo certificado duplica el ingreso y falsea el margen.
// La devolución del fondo de reparo del certificado 6 lleva el número 6 y no
// choca con el certificado 6: se compara dentro del mismo tipo.
async function numeroRepetido(obra_id, numero, excluirId, tipo = "certificado") {
  const where = { obra_id, numero: String(numero).trim(), tipo };
  if (excluirId) where.id = { [Op.ne]: excluirId };
  return Certificado.findOne({ where });
}

// GET /api/certificados?obra_id=
router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const where = {};
    if (req.query.obra_id) where.obra_id = req.query.obra_id;
    const certificados = await Certificado.findAll({
      where,
      include: [includeComprobantes],
      order: [["fecha_presentacion", "DESC"]],
    });
    res.json(certificados);
  } catch (err) {
    res.status(500).json({ message: "Error al obtener certificados" });
  }
});

// POST /api/certificados  (con comprobantes: el certificado, el comprobante de cobro...)
router.post("/", authMiddleware, hasRole(["admin", "operator"]), upload.array("comprobantes", MAX_ARCHIVOS), async (req, res) => {
  let subidas = [];
  try {
    const { obra_id, numero, monto, fecha_cobro, observaciones } = req.body;
    let { fecha_presentacion, estado } = req.body;
    const tipo = req.body.tipo || "certificado";
    const dev = esDevolucion(tipo);
    // Un fondo de reparo ya es todo devolución: no lleva "parte".
    const devolucion_fondo_reparo = dev ? null : req.body.devolucion_fondo_reparo;
    // Si se eligió su certificado, el número es el de ese certificado. Si no,
    // queda sin certificado.
    const sinOrigen = dev && sinValor(req.body.certificado_origen_id);
    const origen = dev && !sinOrigen && obra_id ? await certificadoDeOrigen(obra_id, req.body.certificado_origen_id) : null;
    // Sin fecha de presentación, se toma el día que se cobró. Primero fue solo
    // el fondo de reparo (24/11/2026); la contadora de Falube tampoco tiene la
    // del certificado cuando lo carga ya cobrado (01/12/2026). Sin cobrar, la
    // presentación sigue haciendo falta: es la fecha del ingreso.
    if (sinValor(fecha_presentacion) && esFecha(fecha_cobro)) {
      fecha_presentacion = fecha_cobro;
      estado = estado || "cobrado";
    }

    // Este módulo define el ingreso (y por lo tanto el margen), así que valida
    // igual de fuerte que los gastos: antes alcanzaba con que los campos no
    // estuvieran vacíos y un monto "abc" entraba como NaN.
    if (!validar(res, [
      [!!obra_id, "Falta la obra"],
      [enLista(tipo, TIPOS), MSJ_TIPO],
      [!dev || sinOrigen || !!origen, MSJ_ORIGEN],
      [dev || esTexto(String(numero ?? "")), "Falta el número de certificado"],
      [esMonto(monto), "El monto debe ser un número mayor a 0"],
      [!sinValor(fecha_presentacion), msjSinFecha(tipo)],
      [sinValor(fecha_presentacion) || esFecha(fecha_presentacion), "Fecha de presentación inválida"],
      [!esFecha(fecha_presentacion) || esFechaNoFutura(fecha_presentacion), FECHA_FUTURA],
      [estado === undefined || enLista(estado, ESTADOS), "Estado inválido"],
      [!fecha_cobro || esFecha(fecha_cobro), "Fecha de cobro inválida"],
      [!fecha_cobro || !esFecha(fecha_cobro) || esFechaNoFutura(fecha_cobro), FECHA_FUTURA],
      [estado !== "cobrado" || !!fecha_cobro, "Un certificado cobrado necesita la fecha de cobro"],
      [!fecha_cobro || !fecha_presentacion || String(fecha_cobro) >= String(fecha_presentacion), "No se puede haber cobrado antes de presentarlo: revisá la fecha de cobro."],
      ...reglasDevolucion(devolucion_fondo_reparo, monto, estado || "presentado"),
    ])) return;

    const obra = await Obra.findByPk(obra_id);
    if (!obra) return res.status(404).json({ message: "La obra no existe" });

    const numeroFinal = origen ? String(origen.numero).trim() : dev ? "" : String(numero).trim();
    if (dev && !origen) {
      if (await fondoSinCertificadoRepetido({ obra_id, monto, fecha_presentacion, fecha_cobro })) {
        const cuando = fecha_cobro ? `cobrado el ${fechaAr(fecha_cobro)}` : `presentado el ${fechaAr(fecha_presentacion)}`;
        return res.status(409).json({
          message: `Ya está cargado un fondo de reparo de $${Number(monto).toLocaleString("es-AR")} ${cuando} en esta obra.`,
          codigo: "CERTIFICADO_DUPLICADO",
        });
      }
    } else if (await numeroRepetido(obra_id, numeroFinal, null, tipo)) {
      return res.status(409).json({ message: repetidoMsj(tipo, numeroFinal), codigo: "CERTIFICADO_DUPLICADO" });
    }

    // Si esa plata ya está como cobro sin obra asignada, cargar el certificado
    // cobrado la cuenta dos veces: hay que imputar el cobro.
    if (fecha_cobro && !["true", true].includes(req.body.confirmar_repetido)) {
      const aviso = await avisoCobroRepetido({ fecha: fecha_cobro, importe: monto, soloCobros: true });
      if (aviso) return res.status(409).json({ message: aviso, codigo: "COBRO_REPETIDO" });
    }

    subidas = await subirArchivos(req.files, req.body.comprobantes_tipos);

    const cert = await sequelize.transaction(async (t) => {
      // Un certificado es plata que entra: cargarlo en un mes cerrado le
      // cambiaría el ingreso —y el margen— a un mes que ya se informó.
      await verificarPeriodo(fecha_presentacion, t, "el certificado cae en ese mes");
      // Y si ya nace cobrado, entra a la caja en su fecha de cobro.
      await verificarPeriodo(fecha_cobro, t, "el cobro cae en ese mes");
      const c = await Certificado.create(
        {
          obra_id, numero: numeroFinal, monto, fecha_presentacion, tipo, certificado_origen_id: origen?.id || null,
          estado: estado || "presentado", fecha_cobro: fecha_cobro || null, observaciones: observaciones || null,
          devolucion_fondo_reparo: devolucionAGuardar(devolucion_fondo_reparo),
        },
        { transaction: t }
      );
      await guardarComprobantes({
        subidas,
        duenio: { certificado_id: c.id },
        usuarioId: req.user?.id,
        transaction: t,
      });
      return c;
    });

    const completo = await Certificado.findByPk(cert.id, { include: [includeComprobantes] });
    res.status(201).json(completo);
  } catch (err) {
    await descartarSubidas(subidas);
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiErrorComprobante(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al crear el certificado" });
  }
});

// PUT /api/certificados/:id  (ej: marcar cobrado + fecha de cobro real)
router.put("/:id", authMiddleware, hasRole(["admin", "operator"]), upload.array("comprobantes", MAX_ARCHIVOS), async (req, res) => {
  let subidas = [];
  try {
    const cert = await Certificado.findByPk(req.params.id);
    if (!cert) return res.status(404).json({ message: "Certificado no encontrado" });

    // Sin lista blanca, un PUT podía mover el certificado a otra obra o borrarlo
    // por la puerta de atrás mandando deletedAt.
    const datos = soloCampos(req.body, CAMPOS_EDITABLES);
    // Cobrado con un cobro que entró sin obra asignada: el cobro, su fecha y su
    // monto son parte de ese cobro. Se cambian deshaciendo la imputación.
    if (cert.cobro_sin_imputar_id) {
      const cambia = (campo, actual) => datos[campo] !== undefined && String(datos[campo] ?? "").slice(0, 10) !== String(actual ?? "").slice(0, 10);
      if ((datos.estado !== undefined && datos.estado !== "cobrado") || cambia("fecha_cobro", cert.fecha_cobro)
        || (datos.monto !== undefined && Math.abs(Number(datos.monto) - Number(cert.monto)) > 0.005)) {
        return res.status(409).json({
          message: "Este certificado se cobró con un cobro que entró sin obra asignada: el monto, la fecha de cobro y el estado se cambian " +
            "deshaciendo la imputación (Ingresos → Cobros sin obra asignada).",
        });
      }
    }
    const tipoFinal = datos.tipo ?? cert.tipo ?? "certificado";
    // Un fondo de reparo sin certificado: no tiene número con qué chocar.
    let fondoSinCertificado = false;
    if (esDevolucion(tipoFinal)) {
      datos.devolucion_fondo_reparo = null;
      // Con su certificado, el número es el de él. Sin certificado, queda vacío.
      const idOrigen = datos.certificado_origen_id !== undefined ? datos.certificado_origen_id : cert.certificado_origen_id;
      if (sinValor(idOrigen)) {
        fondoSinCertificado = true;
        datos.certificado_origen_id = null;
        // Pierde el número si deja de tener certificado o si era un certificado.
        // Uno viejo, sin certificado y con el número escrito a mano, lo conserva.
        if (cert.certificado_origen_id != null || !esDevolucion(cert.tipo)) datos.numero = "";
        else delete datos.numero;
      } else {
        const origen = await certificadoDeOrigen(cert.obra_id, idOrigen);
        if (!origen) return res.status(400).json({ message: MSJ_ORIGEN });
        datos.certificado_origen_id = origen.id;
        datos.numero = String(origen.numero).trim();
      }
    } else {
      delete datos.certificado_origen_id;
      if (datos.tipo !== undefined) datos.certificado_origen_id = null;
    }
    // Sin fecha de presentación, se toma el día que se cobró (fondo de reparo o
    // certificado). Sin cobro no hay de dónde sacarla.
    if (datos.fecha_presentacion !== undefined && sinValor(datos.fecha_presentacion)) {
      const cobro = datos.fecha_cobro !== undefined ? datos.fecha_cobro : (cert.estado === "cobrado" ? cert.fecha_cobro : null);
      if (sinValor(cobro)) return res.status(400).json({ message: msjSinFecha(tipoFinal) });
      datos.fecha_presentacion = String(cobro).slice(0, 10);
    }
    const estadoFinal = datos.estado ?? cert.estado;
    const cobroFinal = datos.fecha_cobro ?? cert.fecha_cobro;
    const presentacionFinal = datos.fecha_presentacion ?? cert.fecha_presentacion;

    if (!validar(res, [
      [datos.tipo === undefined || enLista(datos.tipo, TIPOS), MSJ_TIPO],
      [fondoSinCertificado || datos.numero === undefined || esTexto(String(datos.numero)), "Falta el número de certificado"],
      [datos.monto === undefined || esMonto(datos.monto), "El monto debe ser un número mayor a 0"],
      [datos.fecha_presentacion === undefined || esFecha(datos.fecha_presentacion), "Fecha de presentación inválida"],
      [datos.fecha_presentacion === undefined || !esFecha(datos.fecha_presentacion) || esFechaNoFutura(datos.fecha_presentacion), FECHA_FUTURA],
      [datos.estado === undefined || enLista(datos.estado, ESTADOS), "Estado inválido"],
      [!datos.fecha_cobro || esFecha(datos.fecha_cobro), "Fecha de cobro inválida"],
      [!datos.fecha_cobro || !esFecha(datos.fecha_cobro) || esFechaNoFutura(datos.fecha_cobro), FECHA_FUTURA],
      [estadoFinal !== "cobrado" || !!cobroFinal, "Un certificado cobrado necesita la fecha de cobro"],
      [!cobroFinal || !presentacionFinal || String(cobroFinal).slice(0, 10) >= String(presentacionFinal).slice(0, 10), "No se puede haber cobrado antes de presentarlo: revisá la fecha de cobro."],
      // Sin tocarla, la que ya tenía tiene que seguir entrando en el monto nuevo
      // (salvo que vuelva a "presentado": ahí se borra con el cobro).
      ...reglasDevolucion(
        datos.devolucion_fondo_reparo !== undefined ? datos.devolucion_fondo_reparo : (estadoFinal === "cobrado" ? cert.devolucion_fondo_reparo : null),
        datos.monto ?? cert.monto, estadoFinal),
    ])) return;

    // Cambiar el número o el tipo (pasar a "devolución del fondo de reparo"
    // algo cargado como certificado) puede chocar con otro ya cargado.
    if (!fondoSinCertificado && (datos.numero !== undefined || datos.tipo !== undefined)) {
      const numeroFinal = String(datos.numero ?? cert.numero).trim();
      if (datos.numero !== undefined) datos.numero = numeroFinal;
      if (await numeroRepetido(cert.obra_id, numeroFinal, cert.id, tipoFinal)) {
        return res.status(409).json({ message: repetidoMsj(tipoFinal, numeroFinal), codigo: "CERTIFICADO_DUPLICADO" });
      }
    }

    // Al volver a "presentado" se limpia la fecha de cobro, que ya no aplica
    // (y la devolución del fondo de reparo, que es parte del cobro).
    if (datos.devolucion_fondo_reparo !== undefined) datos.devolucion_fondo_reparo = devolucionAGuardar(datos.devolucion_fondo_reparo);
    if (datos.estado === "presentado") { datos.fecha_cobro = null; datos.devolucion_fondo_reparo = null; }

    subidas = await subirArchivos(req.files, req.body.comprobantes_tipos);
    const eliminarIds = parsearIds(req.body.comprobantes_eliminar);
    let aBorrarEnCloudinary = [];

    await sequelize.transaction(async (t) => {
      // Se miran los dos meses: del que sale y al que va. Si no, se podría
      // sacar plata de un mes cerrado moviéndola a uno abierto, o al revés.
      // El certificado está en dos meses: el de presentación (devengado) y el
      // de cobro (la caja). Antes se miraba solo la presentación: se podía
      // mover la caja de un mes cerrado marcándolo cobrado o volviéndolo a
      // presentado, y uno presentado en un mes cerrado no se podía cobrar en
      // uno abierto (auditoría del 19/11/2026).
      const cambia = (k) => datos[k] !== undefined && String(datos[k] ?? "") !== String(cert[k] ?? "");
      const cambiaMonto = datos.monto !== undefined && Math.round(Number(datos.monto) * 100) !== Math.round(Number(cert.monto) * 100);
      if (cambiaMonto || cambia("fecha_presentacion") || cambia("numero") || cambia("tipo")) {
        await verificarPeriodo(cert.fecha_presentacion, t, "el certificado es de ese mes");
        await verificarPeriodo(datos.fecha_presentacion, t, "el certificado pasaría a ese mes");
      }
      const devolucionCambia = datos.devolucion_fondo_reparo !== undefined &&
        Math.round(Number(datos.devolucion_fondo_reparo || 0) * 100) !== Math.round(Number(cert.devolucion_fondo_reparo || 0) * 100);
      if (cambiaMonto || cambia("estado") || cambia("fecha_cobro") || devolucionCambia) {
        await verificarPeriodo([cert.fecha_cobro, datos.fecha_cobro], t, "el cobro del certificado");
      }
      const numeroAntes = cert.numero;
      await cert.update(datos, { transaction: t });
      // Si cambia el número del certificado, su fondo de reparo lo sigue.
      if (!esDevolucion(cert.tipo) && String(numeroAntes) !== String(cert.numero)) {
        await Certificado.update({ numero: cert.numero }, { where: { certificado_origen_id: cert.id }, transaction: t });
      }
      aBorrarEnCloudinary = await guardarComprobantes({
        subidas,
        eliminarIds,
        duenio: { certificado_id: cert.id },
        usuarioId: req.user?.id,
        transaction: t,
      });
    });

    await limpiarEnCloudinary(aBorrarEnCloudinary);

    const completo = await Certificado.findByPk(cert.id, { include: [includeComprobantes] });
    res.json(completo);
  } catch (err) {
    await descartarSubidas(subidas);
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiErrorComprobante(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al actualizar el certificado" });
  }
});

// DELETE /api/certificados/:id
router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const cert = await Certificado.findByPk(req.params.id);
    if (!cert) return res.status(404).json({ message: "Certificado no encontrado" });
    if (cert.cobro_sin_imputar_id) {
      return res.status(409).json({
        message: "Este certificado se cobró con un cobro que entró sin obra asignada: primero deshacé la imputación (Ingresos → Cobros sin obra asignada).",
      });
    }
    if (await Certificado.findOne({ where: { certificado_origen_id: cert.id } })) {
      return res.status(409).json({ message: `El certificado N° ${cert.numero} tiene cargado su fondo de reparo: primero borrá ese fondo de reparo.` });
    }
    // Sacar un certificado de un mes cerrado le cambia el ingreso a un mes que
    // ya se informó: es lo mismo que cargarlo, al revés.
    await sequelize.transaction(async (t) => {
      await verificarPeriodo([cert.fecha_presentacion, cert.fecha_cobro], t, "no se puede borrar un certificado de un mes cerrado");
      await cert.destroy({ transaction: t });
    });
    res.json({ message: "Certificado eliminado" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al eliminar el certificado" });
  }
});

export default router;
