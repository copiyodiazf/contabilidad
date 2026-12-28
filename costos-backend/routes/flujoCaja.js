// El informe de flujo de caja: la foto de la plata que se movió en el mes.
//
// Reproduce el informe que las contadoras arman a mano todos los meses: seis
// categorías, el detalle por rubro adentro de cada una, y el total.
//
// ── Es CAJA, no devengado ────────────────────────────────────────────────
// El costo real de una obra se calcula por devengamiento (un echeq se imputa
// al vencimiento del cheque). Este informe es otra cosa: qué plata salió. Por
// eso se arma sobre PAGOS CONFIRMADOS, no sobre gastos.
//
// Consecuencia honesta: un gasto sin pago registrado no aparece. El informe lo
// avisa en vez de mostrar un total incompleto como si estuviera completo.
//
// ── Gasto vs movimiento de fondos ────────────────────────────────────────
// El informe suma las dos cosas —es caja, y la plata sale igual— pero las
// separa, porque solo la primera es costo. En julio los movimientos fueron el
// 62% del total: presentarlos juntos sin distinguir hace creer que la empresa
// gastó tres veces más de lo que gastó.

import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import RubroFlujo, { CATEGORIAS_FLUJO, NOMBRE_CATEGORIA, NATURALEZAS, NOMBRE_NATURALEZA } from "../models/RubroFlujo.js";
import MovimientoFondos from "../models/MovimientoFondos.js";
import ConceptoGasto from "../models/ConceptoGasto.js";
import Pago from "../models/Pago.js";
import PagoImputacion from "../models/PagoImputacion.js";
import Gasto from "../models/Gasto.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import Obra from "../models/Obra.js";
import Cheque from "../models/Cheque.js";
import Usuario from "../models/Usuario.js";
import { authMiddleware } from "./auth.js";
import { hasRole, ROLES, puedeVerCostos } from "../middlewares/authorization.js";
import { validar, esFecha, esMonto, enLista, soloCampos } from "../utils/validacion.js";
import { sembrarRubrosFlujo } from "../utils/rubrosFlujoSeed.js";
import { lineasDeCaja, unMesDespues, avisoPagosSueltos } from "../utils/flujoCajaLineas.js";
import Certificado from "../models/Certificado.js";
import AnticipoObra from "../models/AnticipoObra.js";
import { verificarPeriodo, responderSiPeriodoCerrado } from "../utils/periodos.js";
import { saldoAlInicioDe } from "../utils/saldoCaja.js";
import { resumenDeCajas } from "../utils/cajas.js";
import { cobrosConSaldo } from "../utils/cobrosSinImputar.js";
import SaldoInicialCaja from "../models/SaldoInicialCaja.js";

const router = express.Router();
const soloAdmin = hasRole([ROLES.ADMIN]);
const adminUOperador = hasRole([ROLES.ADMIN, ROLES.OPERATOR]);

const SENTIDOS = ["salida", "entrada"];
const FORMAS = ["efectivo", "transferencia", "cheque", "otro"];
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Primer y último día del mes. A mano, no con Date: `new Date("2026-07-01")`
// es medianoche UTC y en Argentina cae el 30 de junio.
function rangoDelMes(periodo) {
  const m = String(periodo || "").match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const anio = Number(m[1]), mes = Number(m[2]);
  if (mes < 1 || mes > 12) return null;
  const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  return { desde: `${m[1]}-${m[2]}-01`, hasta: `${m[1]}-${m[2]}-${ultimo}` };
}

// ── Catálogo de rubros ───────────────────────────────────────────────────
router.get("/rubros", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    // La primera vez se siembra con la lista del informe de las contadoras.
    // Después manda la base: si tocan un nombre, no se vuelve a pisar.
    await sembrarRubrosFlujo();
    const rubros = await RubroFlujo.findAll({ order: [["categoria", "ASC"], ["orden", "ASC"], ["nombre", "ASC"]] });
    res.json({
      rubros,
      categorias: CATEGORIAS_FLUJO.map((c) => ({ id: c, nombre: NOMBRE_CATEGORIA[c] })),
      naturalezas: NATURALEZAS.map((n) => ({ id: n, nombre: NOMBRE_NATURALEZA[n] })),
    });
  } catch (e) {
    console.error("Error obteniendo los rubros:", e);
    res.status(500).json({ error: "Error al obtener los rubros" });
  }
});

router.post("/rubros", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const b = req.body;
    const nombre = String(b.nombre || "").trim().toUpperCase();
    if (!validar(res, [
      [nombre.length > 1, "Falta el nombre del rubro."],
      [enLista(b.categoria, CATEGORIAS_FLUJO), "Categoría inválida."],
      [enLista(b.naturaleza, NATURALEZAS), "Naturaleza inválida."],
    ])) return;

    const repetido = await RubroFlujo.findOne({ where: { nombre } });
    if (repetido) return res.status(409).json({ error: `Ya existe el rubro "${nombre}".` });

    const creado = await RubroFlujo.create({
      nombre, categoria: b.categoria, naturaleza: b.naturaleza,
      ...(b.naturaleza === "ingreso" ? { destino: "ingreso" } : {}),
      observacion: b.observacion || null,
      orden: Number(b.orden) || 999,
      creado_por_id: req.user?.id ?? null,
    });
    res.status(201).json(creado);
  } catch (e) {
    console.error("Error creando el rubro:", e);
    res.status(500).json({ error: "Error al crear el rubro" });
  }
});

router.put("/rubros/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const rubro = await RubroFlujo.findByPk(req.params.id);
    if (!rubro) return res.status(404).json({ error: "El rubro no existe" });

    const d = soloCampos(req.body, ["nombre", "categoria", "naturaleza", "observacion", "orden", "activo"]);
    if (d.nombre !== undefined) d.nombre = String(d.nombre).trim().toUpperCase();
    if (!validar(res, [
      [d.nombre === undefined || d.nombre.length > 1, "Falta el nombre del rubro."],
      [d.categoria === undefined || enLista(d.categoria, CATEGORIAS_FLUJO), "Categoría inválida."],
      [d.naturaleza === undefined || enLista(d.naturaleza, NATURALEZAS), "Naturaleza inválida."],
    ])) return;

    await rubro.update(d);
    res.json(rubro);
  } catch (e) {
    console.error("Error actualizando el rubro:", e);
    res.status(500).json({ error: "Error al actualizar el rubro" });
  }
});

// ── Movimientos de fondos ────────────────────────────────────────────────
const incluirMovimiento = [
  { model: RubroFlujo, as: "rubro", attributes: ["id", "nombre", "categoria", "naturaleza"] },
  { model: ConceptoGasto, as: "concepto", required: false, attributes: ["id", "nombre"] },
  { model: Obra, as: "obra", required: false, attributes: ["id", "nombre"] },
  { model: Usuario, as: "creadoPor", required: false, attributes: ["id", "nombre"] },
];

router.get("/movimientos", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { periodo, rubro_id, sentido } = req.query;
    const where = {};
    if (rubro_id) where.rubro_id = Number(rubro_id);
    if (sentido) where.sentido = sentido;
    if (periodo) {
      const r = rangoDelMes(periodo);
      if (r) where.fecha = { [Op.between]: [r.desde, r.hasta] };
    }

    const movimientos = await MovimientoFondos.findAll({
      where, include: incluirMovimiento, order: [["fecha", "DESC"], ["id", "DESC"]],
    });
    res.json({
      movimientos,
      total_salidas: r2(movimientos.filter((m) => m.sentido === "salida").reduce((s, m) => s + Number(m.importe), 0)),
      total_entradas: r2(movimientos.filter((m) => m.sentido === "entrada").reduce((s, m) => s + Number(m.importe), 0)),
    });
  } catch (e) {
    console.error("Error obteniendo los movimientos:", e);
    res.status(500).json({ error: "Error al obtener los movimientos" });
  }
});

router.post("/movimientos", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const b = req.body;
    const rubro = b.rubro_id ? await RubroFlujo.findByPk(b.rubro_id) : null;
    // El concepto, igual que en un gasto: si el rubro tiene conceptos, hay que
    // elegir uno, y tiene que ser de ese rubro.
    const conceptos = rubro ? await ConceptoGasto.findAll({ where: { rubro_id: rubro.id, activo: true } }) : [];
    const conceptoId = b.concepto_id ? Number(b.concepto_id) : null;

    if (!validar(res, [
      [esFecha(b.fecha), "Fecha inválida."],
      [!!rubro, "Elegí un rubro."],
      // Si el rubro es un gasto, esto va por gastos: no acá. Cargarlo como
      // movimiento lo dejaría fuera del costo de la obra sin que nadie lo note.
      [!rubro || rubro.naturaleza !== "gasto",
       `"${rubro?.nombre}" está marcado como gasto, no como movimiento de fondos. ` +
       `Si es un gasto de verdad, cargalo en Gastos; si no lo es, cambiale la naturaleza en el catálogo de rubros.`],
      [!conceptos.length || !!conceptoId, `Elegí el concepto de "${rubro?.nombre}".`],
      [!conceptoId || conceptos.some((c) => c.id === conceptoId), "El concepto no es de ese rubro."],
      [String(b.descripcion || "").trim().length > 2, "Falta la descripción."],
      [esMonto(b.importe), "El importe debe ser un número mayor a 0."],
      [!b.sentido || enLista(b.sentido, SENTIDOS), "Sentido inválido."],
      // La misma regla que al corregirlo: un rubro de ingreso es plata que
      // entra. Con el sentido por defecto ("salida") quedaba un ingreso
      // negativo en el flujo (auditoría del 19/11/2026).
      [!rubro || rubro.naturaleza !== "ingreso" || (b.sentido || "salida") === "entrada",
       "Ese rubro es de ingreso: el movimiento tiene que ser una entrada."],
      [!b.forma_pago || enLista(b.forma_pago, FORMAS), "Forma de pago inválida."],
    ])) return;

    const creado = await sequelize.transaction(async (t) => {
      await verificarPeriodo(b.fecha, t, "el movimiento cae en ese mes");
      return MovimientoFondos.create({
        fecha: b.fecha,
        rubro_id: rubro.id,
        concepto_id: conceptoId,
        descripcion: String(b.descripcion).trim(),
        importe: b.importe,
        sentido: b.sentido || "salida",
        contraparte: b.contraparte || null,
        forma_pago: b.forma_pago || "transferencia",
        banco: b.banco || null,
        referencia: b.referencia || null,
        obra_id: b.obra_id || null,
        observaciones: b.observaciones || null,
        creado_por_id: req.user?.id ?? null,
      }, { transaction: t });
    });

    res.status(201).json(await MovimientoFondos.findByPk(creado.id, { include: incluirMovimiento }));
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error creando el movimiento:", e);
    res.status(500).json({ error: "Error al registrar el movimiento" });
  }
});

// ── PUT /api/flujo-caja/movimientos/:id — corregir un movimiento ─────────
// Lo que se cargó mal (el importe, la fecha, el rubro) se corrige acá en vez
// de borrar y volver a cargar. Valen las mismas reglas que al cargarlo, y un
// mes cerrado no se toca: ni el de la fecha que tenía ni el de la nueva.
router.put("/movimientos/:id", authMiddleware, adminUOperador, async (req, res) => {
  try {
    const m = await MovimientoFondos.findByPk(req.params.id);
    if (!m) return res.status(404).json({ error: "El movimiento no existe" });
    const campos = ["fecha", "rubro_id", "concepto_id", "descripcion", "importe", "contraparte", "forma_pago", "banco", "referencia", "obra_id", "observaciones"];
    const b = { ...m.toJSON(), ...Object.fromEntries(campos.filter((k) => req.body[k] !== undefined).map((k) => [k, req.body[k]])) };
    const rubro = b.rubro_id ? await RubroFlujo.findByPk(b.rubro_id) : null;
    const conceptos = rubro ? await ConceptoGasto.findAll({ where: { rubro_id: rubro.id, activo: true } }) : [];
    // Un concepto que se desactivó después se puede conservar al corregir otra cosa.
    const conceptoId = b.concepto_id ? Number(b.concepto_id) : null;
    const conservaConcepto = conceptoId && conceptoId === Number(m.concepto_id) && Number(b.rubro_id) === Number(m.rubro_id);
    if (!validar(res, [
      [esFecha(b.fecha), "Fecha inválida."],
      [!!rubro, "Elegí un rubro."],
      [!rubro || rubro.naturaleza !== "gasto",
       `"${rubro?.nombre}" está marcado como gasto, no como movimiento de fondos. Si es un gasto de verdad, cargalo en Gastos.`],
      // Un ingreso sigue siendo un ingreso y una salida, una salida: cambiar el
      // sentido es otro movimiento, se borra y se carga de nuevo.
      [!rubro || (rubro.naturaleza === "ingreso") === (m.sentido === "entrada") || rubro.naturaleza === "movimiento",
       "Ese rubro no corresponde a este movimiento (un ingreso va con un rubro de ingreso)."],
      [!conceptos.length || !!conceptoId || conservaConcepto, `Elegí el concepto de "${rubro?.nombre}".`],
      [!conceptoId || conservaConcepto || conceptos.some((c) => c.id === conceptoId), "El concepto no es de ese rubro."],
      [String(b.descripcion || "").trim().length > 2, "Falta la descripción."],
      [esMonto(b.importe), "El importe debe ser un número mayor a 0."],
      [!b.forma_pago || enLista(b.forma_pago, FORMAS), "Forma de pago inválida."],
    ])) return;
    await sequelize.transaction(async (t) => {
      await verificarPeriodo([m.fecha, b.fecha], t, "el movimiento cae en ese mes");
      await m.update({
        fecha: b.fecha, rubro_id: rubro.id, concepto_id: conceptoId, descripcion: String(b.descripcion).trim(),
        importe: b.importe, contraparte: b.contraparte || null, forma_pago: b.forma_pago || "transferencia",
        banco: b.banco || null, referencia: b.referencia || null, obra_id: b.obra_id || null, observaciones: b.observaciones || null,
      }, { transaction: t });
    });
    res.json(await MovimientoFondos.findByPk(m.id, { include: incluirMovimiento }));
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error corrigiendo el movimiento:", e);
    res.status(500).json({ error: "Error al corregir el movimiento" });
  }
});

router.delete("/movimientos/:id", authMiddleware, soloAdmin, async (req, res) => {
  try {
    const m = await MovimientoFondos.findByPk(req.params.id);
    if (!m) return res.status(404).json({ error: "El movimiento no existe" });
    await sequelize.transaction(async (t) => {
      await verificarPeriodo(m.fecha, t, "el movimiento está en ese mes");
      await m.update({ eliminado_por_id: req.user?.id ?? null }, { transaction: t });
      await m.destroy({ transaction: t });
    });
    res.json({ mensaje: "Movimiento eliminado" });
  } catch (e) {
    if (responderSiPeriodoCerrado(res, e)) return;
    console.error("Error eliminando el movimiento:", e);
    res.status(500).json({ error: "Error al eliminar el movimiento" });
  }
});

// ── EL INFORME ───────────────────────────────────────────────────────────
// GET /api/flujo-caja/informe?periodo=2026-07
// Un mes (?periodo=AAAA-MM) o varios seguidos (?desde=AAAA-MM&hasta=AAAA-MM):
// la contadora arma también el de febrero a mayo, por ejemplo (07/10/2026).
const MAX_MESES = 24;
router.get("/informe", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const mesDesde = rangoDelMes(req.query.desde || req.query.periodo);
    const mesHasta = rangoDelMes(req.query.hasta || req.query.desde || req.query.periodo);
    if (!mesDesde || !mesHasta) return res.status(400).json({ error: "El período va como AAAA-MM." });
    if (mesDesde.desde > mesHasta.desde) return res.status(400).json({ error: "El mes de inicio no puede ser posterior al de fin." });
    const { desde } = mesDesde;
    const { hasta } = mesHasta;
    // Los meses del período, en orden ("2026-02", "2026-03"...).
    const mesesDelPeriodo = [];
    for (let [a, m] = desde.slice(0, 7).split("-").map(Number); `${a}-${String(m).padStart(2, "0")}` <= hasta.slice(0, 7); m === 12 ? (a++, m = 1) : m++) {
      mesesDelPeriodo.push(`${a}-${String(m).padStart(2, "0")}`);
    }
    if (mesesDelPeriodo.length > MAX_MESES) return res.status(400).json({ error: `El informe se arma de hasta ${MAX_MESES} meses juntos. Para el año entero está el informe anual.` });

    // Los renglones de caja del mes: pagos confirmados, movimientos de fondos,
    // devoluciones con otras empresas y movimientos de socios. La cuenta la
    // hace utils/flujoCajaLineas.js, que comparte con el informe anual.
    const { lineas, sinImputar, pagosSueltos, fueraDeCaja, pagosDeTerceros, dolaresSalidos } = await lineasDeCaja({ desde, hasta });

    // ── 3. Agrupar como el informe ─────────────────────────────────────
    const porCategoria = {};
    for (const c of CATEGORIAS_FLUJO) {
      porCategoria[c] = { categoria: c, nombre: NOMBRE_CATEGORIA[c], total: 0, rubros: {} };
    }
    for (const l of lineas) {
      const cat = porCategoria[l.categoria] || porCategoria.administrativos_financieros;
      cat.total += l.importe;
      cat.rubros[l.rubro] = cat.rubros[l.rubro] || { rubro: l.rubro, naturaleza: l.naturaleza, clasificado: l.clasificado, total: 0 };
      cat.rubros[l.rubro].total += l.importe;
    }

    const categorias = CATEGORIAS_FLUJO.map((c) => ({
      ...porCategoria[c],
      total: r2(porCategoria[c].total),
      rubros: Object.values(porCategoria[c].rubros)
        .map((r) => ({ ...r, total: r2(r.total) }))
        .sort((a, b) => b.total - a.total),
    }));

    const total = r2(categorias.reduce((s, c) => s + c.total, 0));

    // Los gastos del mes: solo lo que SALIÓ, por categoría. Las entradas van en
    // los ingresos, arriba: si quedaban acá restando, se contaban dos veces.
    const soloSalidas = CATEGORIAS_FLUJO.map((c) => {
      const rubros = new Map();
      for (const l of lineas.filter((x) => x.importe > 0 && (x.categoria === c || (!CATEGORIAS_FLUJO.includes(x.categoria) && c === "administrativos_financieros")))) {
        const r = rubros.get(l.rubro) || { rubro: l.rubro, naturaleza: l.naturaleza, clasificado: l.clasificado, total: 0, items: [] };
        r.total = r2(r.total + l.importe);
        // Cada pago, para el anexo del informe impreso: cuándo, a quién, por qué y de qué obra.
        r.items.push({ fecha: l.fecha, proveedor: l.proveedor || null, detalle: l.detalle || null, obra: l.obra || null, importe: r2(l.importe),
          gasto: l.gasto || null, concepto: l.concepto || null, facturas: l.facturas || [] });
        rubros.set(l.rubro, r);
      }
      const lista = [...rubros.values()]
        .map((r) => ({ ...r, items: r.items.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))) }))
        .sort((a, b) => b.total - a.total);
      return { categoria: c, nombre: NOMBRE_CATEGORIA[c], total: r2(lista.reduce((s, r) => s + r.total, 0)), rubros: lista };
    });

    // Lo que entró y lo que salió, por separado: la planilla de la contadora
    // los muestra así, y el total neto solo no alcanza para compararlos.
    const entradas = r2(lineas.filter((l) => l.importe < 0).reduce((s, l) => s - l.importe, 0));
    const salidas = r2(lineas.filter((l) => l.importe > 0).reduce((s, l) => s + l.importe, 0));

    // Lo que entro en el mes, con el mismo criterio que el informe anual: el
    // certificado entra el dia que se cobra. Sin esto el informe del mes era
    // solo de salidas y no se podia comparar con el de la contadora.
    const cobrados = await Certificado.findAll({
      where: { estado: "cobrado" },
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
    });
    let porCertificados = 0;
    const certificadosDelMes = [];
    for (const c of cobrados) {
      const f = c.fecha_cobro || unMesDespues(c.fecha_presentacion);
      if (!f || String(f) < desde || String(f) > hasta) continue;
      porCertificados = r2(porCertificados + Number(c.monto));
      // Si la Municipalidad devolvió el fondo de reparo junto con el cobro, el
      // certificado se abre en sus dos partes (las dos transferencias).
      const fr = r2(Number(c.devolucion_fondo_reparo || 0));
      certificadosDelMes.push({
        obra: c.obra?.nombre || "Sin obra", numero: c.numero, monto: r2(Number(c.monto)), fecha: String(f).slice(0, 10),
        tipo: c.tipo || "certificado",
        observaciones: c.observaciones || null,
        partes: fr > 0 ? [
          { texto: "Cobro del certificado", importe: r2(Number(c.monto) - fr) },
          { texto: "Devolución del fondo de reparo", importe: fr },
        ] : [],
      });
    }
    // Lo que entró sin saber todavía de qué obra es (utils/cobrosSinImputar.js):
    // ya es plata de la caja, en el día del cobro. Lo que ya se imputó está
    // arriba como el certificado (o abajo como el anticipo) que pagó.
    const cobrosSinObra = (await cobrosConSaldo({ desde, hasta })).filter((c) => c.saldo > 0.005);
    for (const c of cobrosSinObra) {
      porCertificados = r2(porCertificados + c.saldo);
      const nota = [c.pagador, c.referencia && `ref. ${c.referencia}`].filter(Boolean).join(" · ");
      certificadosDelMes.push({
        obra: "Sin obra asignada", numero: null, monto: c.saldo, fecha: c.fecha, sin_imputar: true, cobro_id: c.id,
        observaciones: [nota, c.imputado > 0 ? `entraron $${c.importe.toLocaleString("es-AR")} y ya se imputaron $${c.imputado.toLocaleString("es-AR")} a obras` : null]
          .filter(Boolean).join(" — ") || null,
        partes: [],
      });
    }
    certificadosDelMes.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    // Las entradas que ya estan en las lineas: el recupero suma al resultado,
    // el prestamo recibido no.
    const entradaDe = (nat) => r2(lineas.filter((l) => l.naturaleza === nat && l.importe < 0).reduce((s, l) => s - l.importe, 0));
    const ingresos = {
      certificados: porCertificados,
      recuperos: entradaDe("ingreso"),
      // Lo que vuelve de un plazo fijo o un fondo es plata propia: va aparte.
      // Antes quedaba dentro de "Préstamos y aportes (se devuelven)", y en
      // septiembre de 2026 eran $45 millones de rescates rotulados como préstamo.
      rescates: entradaDe("inversion"),
      // Las entradas de las lineas son los movimientos, los recuperos y los
      // rescates: los certificados no pasan por ahi, asi que no se restan.
      prestamos_y_aportes: r2(entradas - entradaDe("ingreso") - entradaDe("inversion")),
      detalle_certificados: certificadosDelMes,
    };
    // El anticipo cobrado también es plata que entró: el informe anual ya lo
    // contaba, y el del mes no, así que los dos no decían lo mismo.
    const anticiposDelMes = (await AnticipoObra.findAll({
      where: { fecha_cobro: { [Op.between]: [desde, hasta] } },
      // Solo de las obras que existen, como el informe anual y el saldo de caja.
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"], required: true }],
      order: [["fecha_cobro", "ASC"]],
    })).map((a) => ({ obra: a.obra?.nombre || "Sin obra", monto: r2(Number(a.monto)), fecha: String(a.fecha_cobro).slice(0, 10), observaciones: a.observaciones || null }));
    ingresos.anticipos = r2(anticiposDelMes.reduce((s, a) => s + a.monto, 0));
    ingresos.detalle_anticipos = anticiposDelMes;

    // El detalle de las otras entradas, por rubro: los ingresos que suman al
    // resultado, los rescates de inversiones y los préstamos y aportes (que se
    // devuelven). Cada rubro trae lo que lo compone, para desplegarlo.
    const entradasPorRubro = (filtro) => {
      const m = new Map();
      for (const l of lineas.filter((x) => x.importe < 0 && filtro(x))) {
        const r = m.get(l.rubro) || { rubro: l.rubro, total: 0, items: [] };
        r.total = r2(r.total - l.importe);
        r.items.push({ fecha: l.fecha, detalle: l.detalle || l.proveedor || null, importe: r2(-l.importe) });
        m.set(l.rubro, r);
      }
      return [...m.values()]
        .map((r) => ({ ...r, items: r.items.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))) }))
        .sort((a, b) => b.total - a.total);
    };
    ingresos.detalle_otros = entradasPorRubro((l) => l.naturaleza === "ingreso");
    ingresos.detalle_rescates = entradasPorRubro((l) => l.naturaleza === "inversion");
    ingresos.detalle_prestamos = entradasPorRubro((l) => l.naturaleza !== "ingreso" && l.naturaleza !== "inversion");

    // Los certificados presentados este mes que todavía no se cobraron: no
    // suman (no entró la plata), pero se muestran, porque la contadora los
    // buscaba en el flujo y no entendía por qué no estaban.
    ingresos.presentados_sin_cobrar = (await Certificado.findAll({
      where: { fecha_presentacion: { [Op.between]: [desde, hasta] }, estado: { [Op.ne]: "cobrado" } },
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }],
    })).map((c) => ({ obra: c.obra?.nombre || "Sin obra", numero: c.numero, monto: r2(Number(c.monto)), tipo: c.tipo || "certificado" }));

    ingresos.total = r2(ingresos.certificados + ingresos.anticipos + ingresos.recuperos + ingresos.rescates + ingresos.prestamos_y_aportes);

    // El gasto de verdad, por obra: lo que de verdad costó cada una en el mes
    // (lo de la oficina va aparte: se reparte entre las obras). Para el informe impreso.
    const porObraGasto = new Map();
    // Sobre lo que salió, como el resto del detalle de gastos: así suma lo mismo que las categorías.
    for (const l of lineas.filter((x) => x.naturaleza === "gasto" && x.importe > 0)) {
      const k = l.obra || "Oficina y estructura (se reparte entre las obras)";
      porObraGasto.set(k, r2((porObraGasto.get(k) || 0) + l.importe));
    }
    const gastoPorObra = [...porObraGasto.entries()].map(([obra, total]) => ({ obra, total }))
      .filter((x) => Math.abs(x.total) > 0.005).sort((a, b) => b.total - a.total);

    // El corte que hace falta para leer el informe: cuánto de esto es costo de
    // verdad y cuánto es plata que solo se movió.
    const porNaturaleza = { gasto: 0, movimiento: 0, inversion: 0, a_cuenta: 0, ingreso: 0 };
    for (const l of lineas) porNaturaleza[l.naturaleza] = (porNaturaleza[l.naturaleza] || 0) + l.importe;

    // ── 4. Lo que hace que el informe esté incompleto ──────────────────
    const advertencias = [];

    // Gastos del mes que nadie pagó todavía (o cuyo pago no se registró).
    const gastosDelMes = await Gasto.findAll({ where: { fecha: { [Op.between]: [desde, hasta] } } });
    const adminDelMes = await GastoAdministrativo.findAll({ where: { fecha: { [Op.between]: [desde, hasta] } } });
    const conPago = new Set(
      (await PagoImputacion.findAll({ include: [{ model: Pago, as: "pago", required: true, where: { estado: "confirmado" } }] }))
        .flatMap((i) => [i.gasto_id && `g${i.gasto_id}`, i.gasto_admin_id && `a${i.gasto_admin_id}`].filter(Boolean))
    );
    // Cuáles son, uno por uno: el aviso decía solo "hay 5" y la contadora de MDF
    // no los encontraba (22/12/2026). Los que esperan el débito de un cheque van
    // aparte: ya están pagados, la plata sale cuando el banco lo debita. Uno que
    // quedó en $ 0 (cubierto por una nota de crédito) no tiene nada que pagar.
    const impagos = [
      ...gastosDelMes.filter((g) => !conPago.has(`g${g.id}`)).map((g) => ({ origen: "obra", g, importe: r2(g.monto_total) })),
      ...adminDelMes.filter((g) => !conPago.has(`a${g.id}`)).map((g) => ({ origen: "oficina", g, importe: r2(g.monto) })),
    ].filter((x) => x.importe > 0.009);
    const idsDe = (o) => impagos.filter((x) => x.origen === o).map((x) => x.g.id);
    const conCheque = impagos.length ? await Cheque.findAll({
      where: { estado: "pendiente", [Op.or]: [{ gasto_id: { [Op.in]: idsDe("obra") } }, { gasto_admin_id: { [Op.in]: idsDe("oficina") } }] },
      attributes: ["numero", "gasto_id", "gasto_admin_id"],
    }) : [];
    const nombresObra = new Map((await Obra.findAll({ attributes: ["id", "nombre"], where: { id: { [Op.in]: impagos.map((x) => x.g.obra_id).filter(Boolean) } } })).map((o) => [o.id, o.nombre]));
    const gastosSinPago = impagos.map(({ origen, g, importe }) => ({
      origen, id: g.id, fecha: String(g.fecha).slice(0, 10), descripcion: g.descripcion, proveedor: g.proveedor || null, importe,
      obra_id: g.obra_id || null, obra: origen === "obra" ? nombresObra.get(g.obra_id) || null : "Casa central",
      cheques: conCheque.filter((c) => (origen === "obra" ? c.gasto_id : c.gasto_admin_id) === g.id).map((c) => c.numero),
    })).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id);
    const sinPago = gastosSinPago.filter((x) => !x.cheques.length);
    const esperando = gastosSinPago.filter((x) => x.cheques.length);
    const cuando = mesesDelPeriodo.length > 1 ? "en este período" : "de este mes";
    if (sinPago.length > 0) {
      advertencias.push(
        `Hay ${sinPago.length} gasto(s) con fecha ${cuando} sin pago confirmado registrado. ` +
        `Este informe es de CAJA: lo que no se pagó no aparece, así que el total está incompleto.`
      );
    }
    if (esperando.length > 0) {
      advertencias.push(`Hay ${esperando.length} gasto(s) con fecha ${cuando} pagados con cheques que todavía no figuran debitados: van a salir cuando se debiten.`);
    }
    if (fueraDeCaja > 0) {
      advertencias.push(
        `${fueraDeCaja} devolución(es) con otras empresas fueron en materiales o en dólares: no entran en este informe, ` +
        `que es de caja en pesos. El detalle está en Cuentas con otras empresas.`
      );
    }
    if (pagosDeTerceros.length > 0) {
      const monto = pagosDeTerceros.reduce((s, p) => s + Number(p.importe), 0);
      advertencias.push(
        // Desde marzo de 2026, lo que pagó otra empresa con su deuda registrada
        // sí está: en el rubro del gasto y como entrada de esa empresa
        // (utils/flujoCajaLineas.js). Acá queda lo anterior y lo de socios.
        `${pagosDeTerceros.length} pago(s) por $${monto.toLocaleString("es-AR")} los hizo otra empresa por nosotros: ` +
        `no salieron de esta caja y no están en el informe. Lo que le debemos está en Cuentas con otras empresas.`
      );
    }
    if (sinImputar > 0) advertencias.push(avisoPagosSueltos(sinImputar, pagosSueltos));
    if (cobrosSinObra.length > 0) {
      const monto = r2(cobrosSinObra.reduce((s, c) => s + c.saldo, 0));
      advertencias.push(
        `${cobrosSinObra.length} cobro(s) por $${monto.toLocaleString("es-AR")} entraron sin obra asignada: están en la caja, ` +
        `pero todavía no se sabe de qué certificado son. Se imputan en Ingresos → Cobros sin obra asignada.`
      );
    }
    const sinClasificar = lineas.filter((l) => !l.clasificado);
    if (sinClasificar.length > 0) {
      advertencias.push(
        `${sinClasificar.length} renglón(es) todavía no tienen rubro asignado: se agruparon por tipo de gasto ` +
        `y aparecen entre paréntesis. Asignarles el rubro hace que el detalle coincida con el informe de siempre.`
      );
    }

    // ── 5. El saldo: con cuánto arranca y con cuánto cierra ──────────────
    // El de arranque es el cierre del mes anterior, con la misma cuenta que
    // el informe anual (utils/saldoCaja.js). Mes a mes, el saldo va sumando
    // la diferencia de cada uno.
    const inicio = await saldoAlInicioDe(desde);
    const diferencia = r2(ingresos.total - salidas);
    let saldo = inicio.importe;
    const meses = mesesDelPeriodo.map((p) => {
      const deP = (f) => String(f).slice(0, 7) === p;
      const ls = lineas.filter((l) => deP(l.fecha));
      const ing = r2(
        certificadosDelMes.filter((c) => deP(c.fecha)).reduce((s, c) => s + c.monto, 0)
        + anticiposDelMes.filter((a) => deP(a.fecha)).reduce((s, a) => s + a.monto, 0)
        + ls.filter((l) => l.importe < 0).reduce((s, l) => s - l.importe, 0)
      );
      const sal = r2(ls.filter((l) => l.importe > 0).reduce((s, l) => s + l.importe, 0));
      const saldo_inicial = saldo;
      saldo = r2(saldo + ing - sal);
      return { periodo: p, ingresos: ing, salidas: sal, diferencia: r2(ing - sal), saldo_inicial, saldo_final: saldo };
    });
    if (inicio.origen === "calculado") {
      advertencias.push(
        `No hay saldo de caja cargado al 1 de enero de ${inicio.anio}: el saldo de arranque se calculó con lo cargado antes. ` +
        `Si no coincide con los bancos, se carga en el informe anual.`
      );
    }
    // Un período que cruza el año: si el 1 de enero siguiente tiene saldo
    // cargado y no da lo mismo que lo que venía, el informe anual arranca de
    // ese y este no; se avisa para que no parezca que no cierra.
    for (const m of meses.filter((x, i) => i > 0 && x.periodo.endsWith("-01"))) {
      const cargado = await SaldoInicialCaja.findOne({ where: { anio: Number(m.periodo.slice(0, 4)) } });
      if (cargado && Math.abs(Number(cargado.importe) - m.saldo_inicial) > 1) {
        advertencias.push(
          `El saldo cargado al 1 de enero de ${m.periodo.slice(0, 4)} es $${Number(cargado.importe).toLocaleString("es-AR")}, ` +
          `y lo que venía de diciembre da $${m.saldo_inicial.toLocaleString("es-AR")}: este informe sigue con lo que venía.`
        );
      }
    }

    res.json({
      periodo: mesesDelPeriodo.length === 1 ? mesesDelPeriodo[0] : `${mesesDelPeriodo[0]} a ${mesesDelPeriodo[mesesDelPeriodo.length - 1]}`,
      periodo_desde: mesesDelPeriodo[0],
      periodo_hasta: mesesDelPeriodo[mesesDelPeriodo.length - 1],
      desde, hasta,
      // El saldo con que arranca (el cierre del mes anterior) y con que cierra.
      saldo_inicial: inicio.importe,
      saldo_inicial_origen: inicio.origen,
      saldo_final: r2(inicio.importe + diferencia),
      // Con más de un mes, cada uno con su diferencia y su saldo.
      meses,
      // Los gastos de las advertencias, uno por uno (la pantalla los enlaza).
      gastos_sin_pago: gastosSinPago,
      // La plata de la empresa que tiene cada socio en su caja: lo que se le dio
      // no salió, sale con cada gasto que paga. Lo que le queda es parte del
      // saldo al cierre (utils/cajas.js).
      cajas: await resumenDeCajas({ desde, hasta }),
      categorias,
      total,
      entradas, salidas,
      ingresos,
      gastos_por_categoria: soloSalidas,
      gasto_por_obra: gastoPorObra,
      // Cuántos dólares salieron en el mes (ya están en pesos en los gastos).
      dolares_salidos: dolaresSalidos,
      // Lo que entró menos lo que salió: cuánto cambió la plata en el período.
      diferencia,
      por_naturaleza: {
        gasto: r2(porNaturaleza.gasto),
        movimiento: r2(porNaturaleza.movimiento),
        inversion: r2(porNaturaleza.inversion),
        a_cuenta: r2(porNaturaleza.a_cuenta),
        // Negativo: es plata que entro (el banco devolviendo comisiones).
        ingreso: r2(porNaturaleza.ingreso),
      },
      advertencias,
      cantidad_lineas: lineas.length,
    });
  } catch (e) {
    console.error("Error armando el informe:", e);
    res.status(500).json({ error: "Error al armar el informe" });
  }
});

export default router;
