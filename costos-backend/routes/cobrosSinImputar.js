// Cobros de certificados sin obra asignada (pedido de un socio, 08/10/2026).
//
// La contadora recibe el extracto: "Gobierno de Santiago del Estero
// $85.683.210,92". Todavía no sabe a qué obra ni a qué certificado
// corresponde, pero la plata entró. Lo carga acá, cuenta en la caja ese día
// como "sin obra asignada", y cuando tiene el dato lo imputa:
//   - a un certificado ya cargado (presentado): queda cobrado ese día;
//   - a un certificado nuevo de una obra;
//   - a un anticipo de una obra;
//   - a un fondo de reparo que devolvió el comitente (pedido de la contadora
//     de Falube, 01/12/2026: le devolvían fondos de reparo sin saber de qué
//     obra eran y no tenía dónde cargarlos).
// Un cobro se puede repartir en varias imputaciones (el Gobierno suele pagar
// certificados de varias obras en una transferencia). Lo que no se imputó
// sigue sin asignar; deshacer una imputación lo devuelve.
//
//   GET    /api/cobros-sin-imputar?estado=pendientes|todos
//   POST   /api/cobros-sin-imputar                 { fecha, importe, pagador, referencia, observaciones }
//   PUT    /api/cobros-sin-imputar/:id
//   DELETE /api/cobros-sin-imputar/:id
//   POST   /api/cobros-sin-imputar/:id/imputar     { imputaciones: [{ tipo, obra_id, certificado_id, numero, monto, fecha_presentacion, certificado_origen_id, observaciones }] }
//   POST   /api/cobros-sin-imputar/:id/desimputar  { tipo: "certificado"|"anticipo", id }

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import CobroSinImputar from "../models/CobroSinImputar.js";
import Certificado from "../models/Certificado.js";
import AnticipoObra from "../models/AnticipoObra.js";
import Obra from "../models/Obra.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { esFecha, esFechaNoFutura, esMonto, esTexto, validar } from "../utils/validacion.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { cobrosConSaldo, avisoCobroRepetido } from "../utils/cobrosSinImputar.js";

const router = express.Router();
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const dia = (f) => (f ? String(f).slice(0, 10) : null);
const texto = (v, max) => (String(v ?? "").trim().slice(0, max) || null);
const FECHA_FUTURA = "La fecha del cobro no puede ser posterior a hoy: se carga cuando la plata ya entró.";
const TIPOS = ["certificado_existente", "certificado_nuevo", "anticipo", "fondo_reparo"];
const fechaAr = (f) => String(f).split("-").reverse().join("/");

// Un error que se le muestra tal cual a quien carga (409).
class Rechazo extends Error {}

async function unCobro(id) {
  return (await cobrosConSaldo({ ids: [Number(id)] }))[0] || null;
}

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const todos = await cobrosConSaldo();
    const lista = req.query.estado === "todos" ? todos : todos.filter((c) => c.saldo > 0.005);
    res.json({
      cobros: lista,
      sin_imputar: r2(todos.reduce((s, c) => s + Math.max(0, c.saldo), 0)),
      pendientes: todos.filter((c) => c.saldo > 0.005).length,
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Error al traer los cobros sin obra asignada" });
  }
});

router.post("/", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const { fecha, importe } = req.body;
    if (!validar(res, [
      [esFecha(fecha), "Falta la fecha en que entró el cobro."],
      [!esFecha(fecha) || esFechaNoFutura(fecha), FECHA_FUTURA],
      [esMonto(importe), "El importe del cobro tiene que ser un número mayor a 0."],
    ])) return;
    await verificarPeriodo(fecha, undefined, "el cobro cae en ese mes");
    // El mismo cobro cargado dos veces suma dos veces en la caja: se avisa, y
    // quien carga dice si es otro.
    if (!req.body.confirmar_repetido) {
      const aviso = await avisoCobroRepetido({ fecha, importe });
      if (aviso) return res.status(409).json({ message: aviso, codigo: "COBRO_REPETIDO" });
    }
    const c = await CobroSinImputar.create({
      fecha, importe, pagador: texto(req.body.pagador, 150), referencia: texto(req.body.referencia, 120),
      observaciones: texto(req.body.observaciones, 2000), creado_por_id: req.user?.id ?? null,
    });
    res.status(201).json(await unCobro(c.id));
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error(e);
    res.status(500).json({ message: "Error al cargar el cobro" });
  }
});

router.put("/:id", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const cobro = await CobroSinImputar.findByPk(req.params.id);
    if (!cobro) return res.status(404).json({ message: "El cobro no existe" });
    const actual = await unCobro(cobro.id);
    const fecha = req.body.fecha ?? dia(cobro.fecha);
    const importe = req.body.importe ?? cobro.importe;
    if (!validar(res, [
      [esFecha(fecha), "La fecha del cobro no es válida."],
      [!esFecha(fecha) || esFechaNoFutura(fecha), FECHA_FUTURA],
      [esMonto(importe), "El importe del cobro tiene que ser un número mayor a 0."],
      [Number(importe) + 0.005 >= actual.imputado, `Ya hay $${actual.imputado.toLocaleString("es-AR")} imputados a obras: el importe no puede quedar por debajo.`],
      // Lo imputado quedó cobrado en la fecha del cobro: cambiarla dejaría a los certificados en otro día.
      [fecha === dia(cobro.fecha) || !actual.imputaciones.length, "Este cobro ya tiene imputaciones: para cambiarle la fecha, primero deshacelas."],
    ])) return;
    await sequelize.transaction(async (t) => {
      await verificarPeriodo([dia(cobro.fecha), fecha], t, "el cobro cae en ese mes");
      await cobro.update({
        fecha, importe,
        pagador: req.body.pagador !== undefined ? texto(req.body.pagador, 150) : cobro.pagador,
        referencia: req.body.referencia !== undefined ? texto(req.body.referencia, 120) : cobro.referencia,
        observaciones: req.body.observaciones !== undefined ? texto(req.body.observaciones, 2000) : cobro.observaciones,
      }, { transaction: t });
    });
    res.json(await unCobro(cobro.id));
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error(e);
    res.status(500).json({ message: "Error al corregir el cobro" });
  }
});

router.delete("/:id", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const cobro = await CobroSinImputar.findByPk(req.params.id);
    if (!cobro) return res.status(404).json({ message: "El cobro no existe" });
    const actual = await unCobro(cobro.id);
    if (actual.imputaciones.length) {
      return res.status(409).json({ message: "Este cobro ya está imputado (en todo o en parte) a obras: primero deshacé las imputaciones." });
    }
    await verificarPeriodo(dia(cobro.fecha), undefined, "el cobro cae en ese mes");
    await cobro.destroy();
    res.json({ message: "Cobro borrado" });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error(e);
    res.status(500).json({ message: "Error al borrar el cobro" });
  }
});

// Imputar: repartir el cobro entre certificados (ya cargados o nuevos) y anticipos.
router.post("/:id/imputar", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const cobro = await CobroSinImputar.findByPk(req.params.id);
    if (!cobro) return res.status(404).json({ message: "El cobro no existe" });
    const lista = Array.isArray(req.body.imputaciones) ? req.body.imputaciones : [];
    if (!lista.length) return res.status(400).json({ message: "Falta decir a qué se imputa el cobro." });
    const fechaCobro = dia(cobro.fecha);

    await sequelize.transaction(async (t) => {
      const actual = (await cobrosConSaldo({ ids: [cobro.id], transaction: t }))[0];
      let usado = 0;
      for (const [k, it] of lista.entries()) {
        const n = `Renglón ${k + 1}: `;
        if (!TIPOS.includes(it.tipo)) throw new Rechazo(`${n}hay que elegir si es un certificado ya cargado, uno nuevo, un anticipo o un fondo de reparo.`);
        if (it.tipo === "certificado_existente") {
          const cert = await Certificado.findByPk(it.certificado_id, { transaction: t, lock: t.LOCK.UPDATE });
          if (!cert) throw new Rechazo(`${n}el certificado no existe.`);
          if (cert.estado === "cobrado") throw new Rechazo(`${n}el certificado N° ${cert.numero} ya figura cobrado.`);
          if (dia(cert.fecha_presentacion) > fechaCobro) throw new Rechazo(`${n}el certificado N° ${cert.numero} se presentó después del cobro (${dia(cert.fecha_presentacion)}).`);
          usado = r2(usado + Number(cert.monto));
          await verificarPeriodo(fechaCobro, t, "el cobro cae en ese mes");
          await cert.update({ estado: "cobrado", fecha_cobro: fechaCobro, cobro_sin_imputar_id: cobro.id }, { transaction: t });
          continue;
        }
        const obra = await Obra.findByPk(it.obra_id, { transaction: t });
        if (!obra) throw new Rechazo(`${n}falta la obra.`);
        if (!esMonto(it.monto)) throw new Rechazo(`${n}el monto tiene que ser un número mayor a 0.`);
        usado = r2(usado + Number(it.monto));
        if (it.tipo === "anticipo") {
          await verificarPeriodo(fechaCobro, t, "el cobro cae en ese mes");
          await AnticipoObra.create({
            obra_id: obra.id, fecha_cobro: fechaCobro, monto: it.monto, cobro_sin_imputar_id: cobro.id, creado_por_id: req.user?.id ?? null,
            observaciones: texto(it.observaciones, 300) || texto(`Cobro del ${fechaCobro.split("-").reverse().join("/")}${cobro.pagador ? ` (${cobro.pagador})` : ""}`, 300),
          }, { transaction: t });
          continue;
        }
        if (it.tipo === "fondo_reparo") {
          // La devolución del fondo de reparo, cobrada en la fecha del cobro. Como
          // en la obra: el certificado del que es, si se sabe; si no, sin él.
          let origen = null;
          if (it.certificado_origen_id) {
            origen = await Certificado.findByPk(Number(it.certificado_origen_id), { transaction: t });
            if (!origen || Number(origen.obra_id) !== obra.id || origen.tipo === "devolucion_fondo_reparo") {
              throw new Rechazo(`${n}el certificado elegido no es de ${obra.nombre}.`);
            }
            if (await Certificado.findOne({ where: { obra_id: obra.id, tipo: "devolucion_fondo_reparo", numero: String(origen.numero).trim() }, transaction: t })) {
              throw new Rechazo(`${n}ya está cargado el fondo de reparo del certificado N° ${origen.numero} en ${obra.nombre}: si es ese, elegilo como "ya cargado".`);
            }
          } else if (await Certificado.findOne({
            where: { obra_id: obra.id, tipo: "devolucion_fondo_reparo", certificado_origen_id: null, monto: r2(it.monto), fecha_cobro: fechaCobro },
            transaction: t,
          })) {
            throw new Rechazo(`${n}ya hay un fondo de reparo de $${Number(it.monto).toLocaleString("es-AR")} cobrado el ${fechaAr(fechaCobro)} en ${obra.nombre}: esa plata ya está cargada en la obra.`);
          }
          const presentado = it.fecha_presentacion || fechaCobro;
          if (!esFecha(presentado)) throw new Rechazo(`${n}la fecha de presentación no es válida.`);
          if (presentado > fechaCobro) throw new Rechazo(`${n}el fondo de reparo no se puede haber presentado después de cobrarlo.`);
          await verificarPeriodo([presentado, fechaCobro], t, "el fondo de reparo cae en ese mes");
          await Certificado.create({
            obra_id: obra.id, tipo: "devolucion_fondo_reparo", certificado_origen_id: origen?.id || null,
            numero: origen ? String(origen.numero).trim() : "", monto: it.monto,
            fecha_presentacion: presentado, estado: "cobrado", fecha_cobro: fechaCobro, cobro_sin_imputar_id: cobro.id,
            observaciones: texto(it.observaciones, 2000) || `Devolución del fondo de reparo cobrada el ${fechaAr(fechaCobro)}${cobro.pagador ? ` (${cobro.pagador})` : ""}: vino de un cobro sin obra asignada.`,
          }, { transaction: t });
          continue;
        }
        // Certificado nuevo, ya cobrado en la fecha del cobro.
        const numero = String(it.numero ?? "").trim();
        if (!esTexto(numero)) throw new Rechazo(`${n}falta el número de certificado.`);
        if (await Certificado.findOne({ where: { obra_id: obra.id, numero, tipo: "certificado" }, transaction: t })) {
          throw new Rechazo(`${n}ya hay un certificado N° ${numero} en ${obra.nombre}: elegilo como "ya cargado".`);
        }
        const presentado = it.fecha_presentacion || fechaCobro;
        if (!esFecha(presentado)) throw new Rechazo(`${n}la fecha de presentación no es válida.`);
        if (presentado > fechaCobro) throw new Rechazo(`${n}el certificado no se puede haber presentado después de cobrarlo.`);
        await verificarPeriodo([presentado, fechaCobro], t, "el certificado cae en ese mes");
        await Certificado.create({
          obra_id: obra.id, numero, monto: it.monto, fecha_presentacion: presentado, estado: "cobrado", fecha_cobro: fechaCobro,
          cobro_sin_imputar_id: cobro.id,
          observaciones: texto(it.observaciones, 2000) || `Cobrado el ${fechaCobro.split("-").reverse().join("/")}${cobro.pagador ? ` (${cobro.pagador})` : ""}: vino de un cobro sin obra asignada.`,
        }, { transaction: t });
      }
      // No se puede imputar más de lo que entró (un centavo de redondeo, sí).
      if (Math.round(usado * 100) > Math.round(actual.saldo * 100) + 1) {
        throw new Rechazo(`Se imputan $${usado.toLocaleString("es-AR", { minimumFractionDigits: 2 })} y del cobro quedan $${actual.saldo.toLocaleString("es-AR", { minimumFractionDigits: 2 })} sin imputar.`);
      }
    });
    res.json(await unCobro(cobro.id));
  } catch (e) {
    if (e instanceof Rechazo) return res.status(409).json({ message: e.message });
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error(e);
    res.status(500).json({ message: "Error al imputar el cobro" });
  }
});

// Deshacer una imputación: el importe vuelve a quedar sin asignar. El
// certificado vuelve a "presentado" (sigue cargado en la obra); el anticipo,
// que solo era ese cobro, se borra.
router.post("/:id/desimputar", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const cobro = await CobroSinImputar.findByPk(req.params.id);
    if (!cobro) return res.status(404).json({ message: "El cobro no existe" });
    const { tipo, id } = req.body || {};
    await sequelize.transaction(async (t) => {
      await verificarPeriodo(dia(cobro.fecha), t, "el cobro cae en ese mes");
      if (tipo === "certificado") {
        const cert = await Certificado.findOne({ where: { id, cobro_sin_imputar_id: cobro.id }, transaction: t });
        if (!cert) throw new Rechazo("Ese certificado no está imputado a este cobro.");
        await cert.update({ estado: "presentado", fecha_cobro: null, devolucion_fondo_reparo: null, cobro_sin_imputar_id: null }, { transaction: t });
      } else if (tipo === "anticipo") {
        const a = await AnticipoObra.findOne({ where: { id, cobro_sin_imputar_id: cobro.id }, transaction: t });
        if (!a) throw new Rechazo("Ese anticipo no está imputado a este cobro.");
        await a.destroy({ transaction: t });
      } else {
        throw new Rechazo("Falta decir qué imputación deshacer.");
      }
    });
    res.json(await unCobro(cobro.id));
  } catch (e) {
    if (e instanceof Rechazo) return res.status(409).json({ message: e.message });
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error(e);
    res.status(500).json({ message: "Error al deshacer la imputación" });
  }
});

export default router;
