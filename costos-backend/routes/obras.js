import express from "express";
import Obra from "../models/Obra.js";
import Gasto from "../models/Gasto.js";
import Cheque from "../models/Cheque.js";
import Certificado from "../models/Certificado.js";
import { prorratearPeriodo } from "./gastosAdmin.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos, tieneRolDeCostos } from "../middlewares/authorization.js";
import { esFecha, esFechaNoFutura, esMonto, esTexto, esPorcentaje, enLista, validar, soloCampos } from "../utils/validacion.js";
import { aISODate } from "../utils/fechas.js";
import { partesContadoPorGasto } from "../utils/pagos.js";
import { tramosDeCosto, pagosPosterioresPorGasto } from "../utils/costoMensual.js";
import { dondeTocaLaObra, repartosPorGasto, porcionDeObra } from "../utils/repartoGasto.js";
import { depreciacionDeObra } from "../utils/depreciacionBienes.js";
import AnticipoObra from "../models/AnticipoObra.js";
import { cobrosDeAnticipo, resumenAnticipo } from "../utils/anticiposObra.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { borrarObra, ObraNoSeBorraError } from "../utils/borrarObra.js";

const router = express.Router();

const TIPOS_OBRA = ["muni", "provincia"];
const CAMPOS_EDITABLES = [
  "nombre", "descripcion", "monto_total", "activa",
  "fecha_activacion", "fecha_desactivacion", "tipo", "fondo_reparo_pct",
];

// El anticipo financiero ya no se calcula: se carga cuando se cobra, con el
// monto y la fecha reales (models/AnticipoObra.js). Antes era "40% del contrato
// si es municipal, 20% si es provincial", dado por cobrado en una fecha que en
// muchas obras había completado una migración copiando la de activación. Y el
// 40% ni siquiera era una buena referencia: el anticipo real sale con
// retenciones que restan e importes que suman. Se carga el monto que entró.

// El listado de obras lo necesitan TODOS los roles (es el panel lateral), pero
// el monto de contrato es información de costos: para jefe de obra, compras y
// control de gestión se recorta.
function obraVisible(obra, rol) {
  const o = obra.toJSON();
  if (tieneRolDeCostos(rol)) return o;
  const { monto_total, fondo_reparo_pct, ...resto } = o;
  return resto;
}

// GET /api/obras
router.get("/", authMiddleware, async (req, res) => {
  try {
    const obras = await Obra.findAll({ order: [["nombre", "ASC"]] });
    res.json(obras.map((o) => obraVisible(o, req.user?.rol)));
  } catch (err) {
    res.status(500).json({ message: "Error al obtener obras" });
  }
});

// GET /api/obras/:id
router.get("/:id", authMiddleware, async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.id);
    if (!obra) return res.status(404).json({ message: "Obra no encontrada" });
    res.json(obraVisible(obra, req.user?.rol));
  } catch (err) {
    res.status(500).json({ message: "Error al obtener obra" });
  }
});

// GET /api/obras/:id/costo-real?fecha_desde=&fecha_hasta=
// Costo real = gastos directos (devengados por cheque) + admin prorrateado, vs. contrato (margen).
router.get("/:id/costo-real", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.id);
    if (!obra) return res.status(404).json({ message: "Obra no encontrada" });
    const { fecha_desde, fecha_hasta } = req.query;
    const enRango = (f) => (!fecha_desde || String(f) >= fecha_desde) && (!fecha_hasta || String(f) <= fecha_hasta);

    // Directos: no-echeq por fecha del gasto; echeq por vencimiento de cada cheque.
    // Entran los gastos de la obra y tambien los repartidos entre varias que le
    // asignan una parte: de esos cuenta su porcion, no el total.
    const gastos = await Gasto.findAll({
      where: await dondeTocaLaObra(obra.id), include: [{ model: Cheque, as: "cheques" }],
    });
    const repartos = await repartosPorGasto(gastos.map((g) => g.id));
    // Cada parte pagada en el momento cuenta en SU fecha: un gasto puede
    // haberse pagado con dos transferencias de días distintos.
    const contadoPorGasto = await partesContadoPorGasto(gastos.map((g) => g.id));
    // Una clave por tipo. Si faltara alguna, `directo[g.tipo] += n` daría NaN
    // y el costo real se rompería en silencio.
    // administrativos: un gasto administrativo de ESTA obra (gasto de certificado,
    // sellado de su licitación): va entero a la obra, no se prorratea.
    // Y lo que se debía y se saldó después (un gasto con cheques puede quedar
    // con saldo: la factura dice más de lo que suman los cheques).
    const posteriores = await pagosPosterioresPorGasto(gastos.map((g) => g.id));
    const directo = { mano_obra: 0, materiales: 0, equipos: 0, gastos_generales: 0, administrativos: 0 };
    for (const g of gastos) {
      // Una inversión (bien de uso) queda registrada pero no es costo de la obra.
      // Ni una retención o percepción: es saldo a favor, no costo.
      if (directo[g.tipo] === undefined || g.a_cuenta_impuesto) continue;
      // Sin reparto, la porcion es 1 y el gasto cuenta entero: el caso de siempre.
      const porcion = porcionDeObra(g, repartos.get(g.id), obra.id);
      if (porcion <= 0) continue;
      for (const tramo of tramosDeCosto(g, contadoPorGasto, posteriores)) {
        if (enRango(tramo.fecha)) directo[g.tipo] += tramo.importe * porcion;
      }
    }
    const totalDirecto = directo.mano_obra + directo.materiales + directo.equipos + directo.gastos_generales + directo.administrativos;

    // Admin prorrateado a esta obra (misma lógica date-aware del prorrateo)
    const { items } = await prorratearPeriodo({ fecha_desde, fecha_hasta });
    let adminProrrateado = 0;
    for (const it of items) {
      const a = it.asignaciones.find((x) => x.obra_id === obra.id);
      if (a) adminProrrateado += a.monto;
    }

    // La depreciación de los bienes de uso que trabajan en la obra.
    const { total: depreciacion } = await depreciacionDeObra(obra.id, { fecha_desde, fecha_hasta });

    const costoReal = totalDirecto + adminProrrateado + depreciacion;
    const contrato = Number(obra.monto_total);
    const margen = contrato - costoReal;

    res.json({
      obra: { id: obra.id, nombre: obra.nombre, monto_contrato: contrato },
      directo: {
        mano_obra: Number(directo.mano_obra.toFixed(2)),
        materiales: Number(directo.materiales.toFixed(2)),
        equipos: Number(directo.equipos.toFixed(2)),
        gastos_generales: Number(directo.gastos_generales.toFixed(2)),
        administrativos: Number(directo.administrativos.toFixed(2)),
        total: Number(totalDirecto.toFixed(2)),
      },
      admin_prorrateado: Number(adminProrrateado.toFixed(2)),
      depreciacion_bienes: Number(depreciacion.toFixed(2)),
      costo_real: Number(costoReal.toFixed(2)),
      margen: Number(margen.toFixed(2)),
      avance_costo_pct: contrato > 0 ? Number(((costoReal / contrato) * 100).toFixed(2)) : 0,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al calcular el costo real" });
  }
});

// GET /api/obras/:id/ingresos
// Ingresos de la obra: los cobros del anticipo cargados + certificados netos.
router.get("/:id/ingresos", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.id, {
      include: [{ model: Certificado, as: "certificados", include: [{ association: "comprobantes", required: false }] }],
    });
    if (!obra) return res.status(404).json({ message: "Obra no encontrada" });

    // El monto del certificado que se carga en costos YA es el NETO FINAL
    // (con todos los débitos y créditos aplicados en el sistema de certificaciones):
    //  - Muni: −40% anticipo, −3% tasa de inspección, fondo de reparo sustituido por póliza.
    //  - Arquitectura: +15% gastos grales, +10% beneficios, −21% IVA, −2,5% IIBB.
    // Por eso acá no se recalcula nada: el neto es lo que se cargó.
    // El anticipo cuenta cuando se cargó el cobro, por lo que se cobró.
    const anticipo = resumenAnticipo((await cobrosDeAnticipo([obra.id])).get(obra.id) || []);
    const contrato = Number(obra.monto_total);
    const anticipoMonto = anticipo.cobrado;

    // Un mes después de la presentación. aISODate en vez de toISOString: este
    // último pasa por UTC y corría la fecha un día según la zona del servidor.
    const sumarMes = (f) => {
      const d = new Date(f + "T00:00:00");
      const diaOriginal = d.getDate();
      d.setMonth(d.getMonth() + 1);
      // 31/01 + 1 mes daría 03/03: en ese caso se toma el último día del mes.
      if (d.getDate() !== diaOriginal) d.setDate(0);
      return aISODate(d);
    };

    const certificados = (obra.certificados || [])
      .slice()
      .sort((a, b) => String(a.fecha_presentacion).localeCompare(String(b.fecha_presentacion)))
      .map((c) => {
        const neto = Number(c.monto); // el monto cargado ya es el neto final
        return {
          id: c.id, numero: c.numero,
          monto: neto, neto,
          fecha_presentacion: c.fecha_presentacion,
          fecha_cobro: c.fecha_cobro || sumarMes(c.fecha_presentacion),
          cobrado: c.estado === "cobrado",
          // De lo cobrado, lo que fue devolución del fondo de reparo (ya está en el neto).
          devolucion_fondo_reparo: c.devolucion_fondo_reparo ? Number(c.devolucion_fondo_reparo) : null,
          cobro_sin_imputar_id: c.cobro_sin_imputar_id || null,
          tipo: c.tipo || "certificado",
          // El fondo de reparo, con el certificado cuyo fondo se devuelve.
          certificado_origen_id: c.certificado_origen_id || null,
          observaciones: c.observaciones || null,
          comprobantes: c.comprobantes || [],
        };
      });

    const totalCertNeto = certificados.reduce((s, c) => s + c.neto, 0);
    res.json({
      obra: { id: obra.id, nombre: obra.nombre, tipo: obra.tipo, monto_contrato: contrato },
      anticipo: { monto: anticipo.cobrado, cobrado: anticipo.cobrado > 0, cobros: anticipo.cobros },
      certificados,
      total_certificados_neto: Number(totalCertNeto.toFixed(2)),
      total_ingresos: Number((anticipoMonto + totalCertNeto).toFixed(2)),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al calcular los ingresos" });
  }
});

// GET /api/obras/:id/comparativa?fecha_desde=&fecha_hasta=
// Ingresos contra egresos de la obra, en total y mes a mes.
// Las dos puntas se miden por CUÁNDO SE MUEVE LA PLATA, para que se puedan comparar:
//   - egresos: efectivo/transferencia por la fecha del gasto; echeq por el
//     vencimiento de cada cheque (que es cuando sale la plata de verdad).
//   - ingresos: cada cobro del anticipo en su fecha; cada certificado
//     en su fecha de cobro (la real si ya se cobró, o la estimada si no).
router.get("/:id/comparativa", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.id, { include: [{ model: Certificado, as: "certificados" }] });
    if (!obra) return res.status(404).json({ message: "Obra no encontrada" });

    const { fecha_desde, fecha_hasta } = req.query;
    const enRango = (f) => !!f && (!fecha_desde || String(f) >= fecha_desde) && (!fecha_hasta || String(f) <= fecha_hasta);
    const mes = (f) => String(f).slice(0, 7);

    // Acumulador por mes: { "2026-03": { ingresos, egresos } }
    const porMes = {};
    const mesDe = (f) => (porMes[mes(f)] ||= { ingresos: 0, egresos: 0 });

    // ── EGRESOS DIRECTOS ────────────────────────────────────────────────────
    const gastos = await Gasto.findAll({
      where: await dondeTocaLaObra(obra.id), include: [{ model: Cheque, as: "cheques" }],
    });
    const repartos = await repartosPorGasto(gastos.map((g) => g.id));
    const contadoPorGasto = await partesContadoPorGasto(gastos.map((g) => g.id));
    const posteriores = await pagosPosterioresPorGasto(gastos.map((g) => g.id));
    const directo = { mano_obra: 0, materiales: 0, equipos: 0, gastos_generales: 0, administrativos: 0 };
    for (const g of gastos) {
      // Una inversión (bien de uso) no es egreso de la obra en la comparativa.
      // Ni una retención o percepción: es saldo a favor, no costo.
      if (directo[g.tipo] === undefined || g.a_cuenta_impuesto) continue;
      const porcion = porcionDeObra(g, repartos.get(g.id), obra.id);
      if (porcion <= 0) continue;
      for (const tramo of tramosDeCosto(g, contadoPorGasto, posteriores)) {
        if (!enRango(tramo.fecha)) continue;
        // La porcion reparte el costo, no el cheque: el papel queda entero.
        const parte = tramo.importe * porcion;
        directo[g.tipo] += parte;
        mesDe(tramo.fecha).egresos += parte;
      }
    }
    const directoTotal = directo.mano_obra + directo.materiales + directo.equipos + directo.gastos_generales + directo.administrativos;

    // ── EGRESOS ADMINISTRATIVOS PRORRATEADOS ────────────────────────────────
    const { items } = await prorratearPeriodo({ fecha_desde, fecha_hasta });
    let adminProrrateado = 0;
    for (const it of items) {
      const a = it.asignaciones.find((x) => x.obra_id === obra.id);
      if (!a) continue;
      adminProrrateado += a.monto;
      // El gasto de oficina pesa en el mes en que sale la plata, no en el que se cargo.
      mesDe(it.fecha).egresos += a.monto;
    }

    // ── DEPRECIACIÓN DE LOS BIENES DE USO DE LA OBRA ────────────────────────
    // No es plata que sale ese mes, pero es lo que la obra consume del bien:
    // la compra en sí no entra como egreso, así que sin esto no aparecería nunca.
    const dep = await depreciacionDeObra(obra.id, { fecha_desde, fecha_hasta });
    for (const [clave, monto] of Object.entries(dep.porMes)) mesDe(`${clave}-01`).egresos += monto;

    // ── INGRESOS ────────────────────────────────────────────────────────────
    const anticipo = resumenAnticipo((await cobrosDeAnticipo([obra.id])).get(obra.id) || []);
    const contrato = Number(obra.monto_total);

    // Cada cobro del anticipo entra el día que se cobró.
    let anticipoEnRango = 0;
    for (const c of anticipo.cobros) {
      if (!enRango(c.fecha_cobro)) continue;
      mesDe(c.fecha_cobro).ingresos += c.monto;
      anticipoEnRango += c.monto;
    }

    const sumarMesA = (f) => {
      const d = new Date(f + "T00:00:00");
      const dia = d.getDate();
      d.setMonth(d.getMonth() + 1);
      if (d.getDate() !== dia) d.setDate(0);
      return aISODate(d);
    };

    let certCobrado = 0;
    let certPendiente = 0;
    for (const c of obra.certificados || []) {
      const neto = Number(c.monto);
      const fechaCobro = c.fecha_cobro || sumarMesA(c.fecha_presentacion);
      if (c.estado === "cobrado") certCobrado += neto; else certPendiente += neto;
      if (enRango(fechaCobro)) mesDe(fechaCobro).ingresos += neto;
    }
    const certNeto = certCobrado + certPendiente;

    const ingresosTotal = anticipoEnRango + certNeto;
    const egresosTotal = directoTotal + adminProrrateado + dep.total;

    // ── SERIE MENSUAL, ORDENADA Y ACUMULADA ─────────────────────────────────
    let accI = 0, accE = 0;
    const meses = Object.keys(porMes).sort().map((periodo) => {
      const m = porMes[periodo];
      accI += m.ingresos;
      accE += m.egresos;
      return {
        periodo,
        ingresos: Number(m.ingresos.toFixed(2)),
        egresos: Number(m.egresos.toFixed(2)),
        ingresos_acum: Number(accI.toFixed(2)),
        egresos_acum: Number(accE.toFixed(2)),
        saldo_acum: Number((accI - accE).toFixed(2)),
      };
    });

    const r2 = (n) => Number(n.toFixed(2));
    res.json({
      obra: { id: obra.id, nombre: obra.nombre, tipo: obra.tipo, monto_contrato: contrato },
      ingresos: {
        anticipo: { monto: r2(anticipoEnRango), cobros: anticipo.cobros },
        // Sin fecha de cobro no entra en `total` ni en `cobrado`: no hay mes
        // donde ubicarlo. Se informa para que no parezca que no existe.
        certificados_neto: r2(certNeto),
        cobrado: r2(anticipoEnRango + certCobrado),
        pendiente_cobro: r2(certPendiente),
        total: r2(ingresosTotal),
      },
      egresos: {
        mano_obra: r2(directo.mano_obra),
        materiales: r2(directo.materiales),
        equipos: r2(directo.equipos),
        gastos_generales: r2(directo.gastos_generales),
        administrativos: r2(directo.administrativos),
        directo_total: r2(directoTotal),
        admin_prorrateado: r2(adminProrrateado),
        depreciacion_bienes: r2(dep.total),
        total: r2(egresosTotal),
      },
      resultado: {
        monto: r2(ingresosTotal - egresosTotal),
        pct_sobre_ingresos: ingresosTotal > 0 ? r2(((ingresosTotal - egresosTotal) / ingresosTotal) * 100) : 0,
      },
      avance: {
        costo_pct: contrato > 0 ? r2((egresosTotal / contrato) * 100) : 0,
        certificado_pct: contrato > 0 ? r2((certNeto / contrato) * 100) : 0,
      },
      meses,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al calcular la comparativa" });
  }
});

// POST /api/obras
router.post("/", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const { nombre, descripcion, monto_total, activa, fecha_activacion, fecha_desactivacion, tipo, fondo_reparo_pct } = req.body;

    // fecha_activacion es OPCIONAL. Una obra puede estar "en gestión": se le
    // cargan los gastos que se adelantaron (la Escuela 22 gastó en febrero y
    // arranca en octubre) sin inventarle una fecha de arranque. Mientras no la
    // tenga no absorbe gastos administrativos, y el panel lo avisa: por eso
    // ya no es un error silencioso, que era el motivo de exigirla.
    if (!validar(res, [
      [esTexto(nombre), "El nombre es requerido"],
      [esMonto(monto_total, { permitirCero: true }), "El monto de la obra debe ser un número válido"],
      [!fecha_activacion || esFecha(fecha_activacion), "Fecha de activación inválida"],
      [!fecha_desactivacion || esFecha(fecha_desactivacion), "Fecha de baja inválida"],
      [!fecha_desactivacion || !!fecha_activacion, "No se puede dar de baja una obra que nunca se activó"],
      [!fecha_desactivacion || !fecha_activacion || String(fecha_desactivacion) >= String(fecha_activacion), "La fecha de baja no puede ser anterior a la de activación"],
      [!tipo || enLista(tipo, TIPOS_OBRA), "Tipo de obra inválido"],
      [fondo_reparo_pct === undefined || esPorcentaje(fondo_reparo_pct), "El fondo de reparo debe ser un porcentaje entre 0 y 100"],
    ])) return;

    const obra = await Obra.create({
      nombre, descripcion, monto_total: monto_total || 0, activa: activa !== false,
      fecha_activacion, fecha_desactivacion: fecha_desactivacion || null,
      tipo: tipo || null, fondo_reparo_pct: fondo_reparo_pct || 0,
    });
    res.status(201).json(obra);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al crear obra" });
  }
});

// PUT /api/obras/:id
router.put("/:id", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.id);
    if (!obra) return res.status(404).json({ message: "Obra no encontrada" });

    const datos = soloCampos(req.body, CAMPOS_EDITABLES);
    // Cómo quedan las fechas DESPUÉS de guardar: lo que se manda pisa lo que
    // había, y "" o null en la activación la vacían (obra en gestión).
    const activacionFinal = datos.fecha_activacion !== undefined ? (datos.fecha_activacion || null) : obra.fecha_activacion;
    const bajaFinal = datos.fecha_desactivacion !== undefined ? (datos.fecha_desactivacion || null) : obra.fecha_desactivacion;

    if (!validar(res, [
      [datos.nombre === undefined || esTexto(datos.nombre), "El nombre es requerido"],
      [datos.monto_total === undefined || esMonto(datos.monto_total, { permitirCero: true }), "El monto de la obra debe ser un número válido"],
      [!datos.fecha_activacion || esFecha(datos.fecha_activacion), "Fecha de activación inválida"],
      [!datos.fecha_desactivacion || esFecha(datos.fecha_desactivacion), "Fecha de baja inválida"],
      [!bajaFinal || !!activacionFinal, "No se puede dar de baja una obra que nunca se activó"],
      [!bajaFinal || !activacionFinal || String(bajaFinal) >= String(activacionFinal), "La fecha de baja no puede ser anterior a la de activación"],
      [!datos.tipo || enLista(datos.tipo, TIPOS_OBRA), "Tipo de obra inválido"],
      [datos.fondo_reparo_pct === undefined || esPorcentaje(datos.fondo_reparo_pct), "El fondo de reparo debe ser un porcentaje entre 0 y 100"],
    ])) return;

    // Las fechas vacías se guardan como null (una cadena vacía rompe DATEONLY).
    // Vaciar la activación deja la obra en gestión.
    if (datos.fecha_activacion === "") datos.fecha_activacion = null;
    if (datos.fecha_desactivacion === "") datos.fecha_desactivacion = null;

    await obra.update(datos);
    res.json(obra);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al actualizar obra" });
  }
});

// DELETE /api/obras/:id — solo una obra vacía (utils/borrarObra.js). Si tiene
// algo cargado contesta 409 diciendo qué, para que se cierre con la fecha de baja.
router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.id);
    if (!obra) return res.status(404).json({ message: "Obra no encontrada" });
    const { gastos_de_oficina } = await borrarObra(obra);
    res.json({
      message: gastos_de_oficina
        ? `Obra borrada. Su parte de ${gastos_de_oficina === 1 ? "un gasto" : `${gastos_de_oficina} gastos`} de oficina volvió a las demás obras.`
        : "Obra borrada.",
      gastos_de_oficina,
    });
  } catch (err) {
    if (err instanceof ObraNoSeBorraError) {
      return res.status(409).json({ message: err.message, codigo: err.codigo, ...err.detalle });
    }
    console.error(err);
    res.status(500).json({ message: "Error al borrar la obra" });
  }
});

// ── El anticipo financiero: se carga cuando se cobra ────────────────────────────
// GET    /api/obras/:id/anticipos        lo cobrado
// POST   /api/obras/:id/anticipos        { fecha_cobro, monto, observaciones }
// DELETE /api/obras/:id/anticipos/:aid
// El monto es el que entró, con sus retenciones y sumas: no se compara
// contra ningún porcentaje del contrato. Un mes cerrado no se toca.

router.get("/:id/anticipos", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.id);
    if (!obra) return res.status(404).json({ message: "Obra no encontrada" });
    res.json(resumenAnticipo((await cobrosDeAnticipo([obra.id])).get(obra.id) || []));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al traer el anticipo" });
  }
});

router.post("/:id/anticipos", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.id);
    if (!obra) return res.status(404).json({ message: "Obra no encontrada" });
    const { fecha_cobro, monto } = req.body;
    const observaciones = String(req.body.observaciones || "").trim().slice(0, 300) || null;
    if (!validar(res, [
      [esFecha(fecha_cobro), "Falta la fecha en que se cobró el anticipo."],
      [!esFecha(fecha_cobro) || esFechaNoFutura(fecha_cobro), "La fecha de cobro no puede ser posterior a hoy: el anticipo se carga cuando ya entró la plata."],
      [esMonto(monto), "El monto cobrado tiene que ser un número mayor a 0."],
    ])) return;
    await verificarPeriodo(fecha_cobro, undefined, "el cobro del anticipo cae en ese mes");
    const a = await AnticipoObra.create({
      obra_id: obra.id, fecha_cobro, monto, observaciones, creado_por_id: req.user?.id ?? null,
    });
    res.status(201).json(a);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al cargar el cobro del anticipo" });
  }
});

router.delete("/:id/anticipos/:aid", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const a = await AnticipoObra.findOne({ where: { id: req.params.aid, obra_id: req.params.id } });
    if (!a) return res.status(404).json({ message: "Cobro no encontrado" });
    if (a.cobro_sin_imputar_id) {
      return res.status(409).json({
        message: "Este anticipo vino de un cobro que entró sin obra asignada: se saca deshaciendo la imputación (Ingresos → Cobros sin obra asignada).",
      });
    }
    await verificarPeriodo(String(a.fecha_cobro).slice(0, 10), undefined, "el cobro del anticipo cae en ese mes");
    await a.destroy();
    res.json({ message: "Cobro del anticipo borrado" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al borrar el cobro del anticipo" });
  }
});

export default router;