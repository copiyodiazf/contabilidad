import express from "express";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import Cheque from "../models/Cheque.js";
import Gasto from "../models/Gasto.js";
import Obra from "../models/Obra.js";
import MovimientoBancarioEnganche from "../models/MovimientoBancarioEnganche.js";
import GastoAdministrativo from "../models/GastoAdministrativo.js";
import { authMiddleware } from "./auth.js";
import { hasRole, puedeVerCostos } from "../middlewares/authorization.js";
import { hoyArgentinaDate, aISODate } from "../utils/fechas.js";
import { esFecha, esFechaNoFutura, esMonto, enLista, validar, soloCampos } from "../utils/validacion.js";
import {
  buscarDuplicado, ChequeDuplicadoError, responderSiDuplicado,
  sumarImportes, estaAnulado, conceptoDeGasto, conceptoDeGastoAdmin,
  propagarAlGrupo, resumenesDeGrupos, CAMPOS_DEL_CHEQUE, CAMPOS_DE_ESTADO,
  vincularReemplazo, responderSiReemplazo, recalcularMontoDeGasto, pagaConCheques, numeroSinCeros,
} from "../utils/cheques.js";
import { registrarPagosDeCheque, anularPagosDeCheque, ajustarPagosDeCheques, registrarPagosDeChequesDebitados } from "../utils/pagosDeCheques.js";
import { rechazarCheque, deshacerRechazo, redepositarCheque, RechazoError } from "../utils/rechazoCheques.js";
import { responderSiPeriodoCerrado } from "../utils/periodos.js";
import { verificarQueNoExcede, responderSiExceso } from "../utils/pagos.js";
import { revaluarChequesDelGastoDe } from "../utils/moneda.js";
import { verificarNumeroDeChequera, esChequeFisico } from "../utils/chequeras.js";
import { vincularChequeSuelto, TIPOS_CHEQUE, DUENIOS, recalcularSobrantes } from "../utils/chequesSinGasto.js";
import { verificarPeriodo } from "../utils/periodos.js";
import {
  semanaDeCheques, periodosDeCheques, periodoConCheques, excelDeCheques, pdfDeCheques, nombreDeArchivo, filasDeCheques,
  quincenasDelMes, mesDeQuincenas, esMes,
  destinatariosDelAviso, guardarDestinatariosDelAviso, DireccionInvalida, enviarChequesDeLaSemana,
} from "../utils/chequesAVencer.js";

// A cada cheque que es parte de un cheque compartido le agrega `compartido`:
// el total del cheque y las facturas que paga.
async function conCompartidos(cheques) {
  const grupos = await resumenesDeGrupos(cheques.map((c) => c.grupo_id));
  return cheques.map((c) => {
    const j = c.toJSON();
    j.compartido = c.grupo_id ? grupos.get(c.grupo_id) || null : null;
    return j;
  });
}

const router = express.Router();

const ESTADOS_CHEQUE = ["pendiente", "pagado", "anulado"];
const CAMPOS_EDITABLES = [
  "numero", "importe", "fecha_emision", "fecha_vencimiento", "fecha_pago",
  "beneficiario", "concepto", "estado", "banco", "cuenta_bancaria_id", "observaciones",
];

// Las tres fechas por las que se puede filtrar. Las contadoras concilian por
// fecha de pago (cuándo se debitó), no por vencimiento.
const CAMPOS_FECHA = {
  vencimiento: "fecha_vencimiento",
  emision: "fecha_emision",
  pago: "fecha_pago",
};

const like = (v) => ({ [Op.like]: `%${String(v).trim()}%` });

// GET /api/cheques
//   ?estado=pendiente|pagado|anulado
//   &campo_fecha=vencimiento|emision|pago  &fecha_desde=&fecha_hasta=
//   &beneficiario=  &concepto=  &nro_comprobante=  &banco=  &numero=
// Los filtros del listado, dichos en castellano, para el encabezado del Excel
// y del PDF: "Pendientes · vencimiento del 17/10/2026 al 23/10/2026 · N° 1664".
function textoDeFiltros(q) {
  const f = (x) => String(x).slice(0, 10).split("-").reverse().join("/");
  const ESTADOS = { pendiente: "Pendientes", pagado: "Debitados", rechazado: "Rechazados", anulado: "Anulados" };
  const CAMPO = { vencimiento: "vencimiento", emision: "emisión", pago: "débito" }[q.campo_fecha] || "vencimiento";
  const partes = [
    ESTADOS[q.estado] || "Todos los estados",
    q.fecha_desde && q.fecha_hasta ? `${CAMPO} del ${f(q.fecha_desde)} al ${f(q.fecha_hasta)}`
      : q.fecha_desde ? `${CAMPO} desde el ${f(q.fecha_desde)}` : q.fecha_hasta ? `${CAMPO} hasta el ${f(q.fecha_hasta)}` : null,
    q.numero && `N° ${q.numero}`, q.beneficiario && `a nombre de "${q.beneficiario}"`, q.concepto && `concepto "${q.concepto}"`,
    q.nro_comprobante && `factura ${q.nro_comprobante}`, q.banco && `banco "${q.banco}"`,
    String(q.sin_gasto) === "true" && "sin gasto todavía",
  ].filter(Boolean);
  return partes.join(" · ");
}

router.get("/", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const {
      estado, fecha_desde, fecha_hasta, campo_fecha,
      beneficiario, concepto, nro_comprobante, banco, numero,
    } = req.query;

    const where = {};
    const y = [];
    // Un rechazado sin reemplazo también está pendiente: la deuda sigue y falta
    // resolverlo (volverlo a depositar, reemplazarlo o pagar de otra forma).
    // Antes la lista, que arranca en "pendiente", no lo mostraba, y Aylen no
    // encontraba el 16511534 de Handorf para registrar su nuevo débito (17/12/2026).
    if (estado === "pendiente") y.push({ [Op.or]: [{ estado: "pendiente" }, { estado: "rechazado", reemplazado_por_id: null }] });
    else if (estado) where.estado = estado;
    if (beneficiario) where.beneficiario = like(beneficiario);
    if (concepto) where.concepto = like(concepto);
    if (banco) where.banco = like(banco);
    if (numero) where.numero = like(numero);
    if (req.query.cuenta_bancaria_id) where.cuenta_bancaria_id = Number(req.query.cuenta_bancaria_id);
    // Los emitidos sin gasto todavía (para vincularlos cuando llega la factura).
    if (String(req.query.sin_gasto) === "true") {
      for (const k of DUENIOS) where[k] = null;
      where.origen = "propio";
      if (enLista(req.query.tipo, TIPOS_CHEQUE)) where.tipo = req.query.tipo;
    }

    const campo = CAMPOS_FECHA[campo_fecha] || CAMPOS_FECHA.vencimiento;
    if (fecha_desde || fecha_hasta) {
      where[campo] = {};
      if (fecha_desde) where[campo][Op.gte] = fecha_desde;
      if (fecha_hasta) where[campo][Op.lte] = fecha_hasta;
    }

    // El número de factura vive en el gasto padre, que puede ser de obra o
    // administrativo: hay que buscarlo en los dos lados.
    if (nro_comprobante) {
      y.push({ [Op.or]: [
        { "$gasto.nro_comprobante$": like(nro_comprobante) },
        { "$gastoAdmin.nro_comprobante$": like(nro_comprobante) },
      ] });
    }
    if (y.length) where[Op.and] = y;

    const cheques = await Cheque.findAll({
      where,
      include: [
        { model: Gasto, as: "gasto", required: false, include: [{ model: Obra, as: "obra" }] },
        { model: GastoAdministrativo, as: "gastoAdmin", required: false },
        // Un cheque emitido para devolverle plata a otra empresa.
        { association: "cancelacion", required: false },
        // Uno emitido para un retiro o reintegro de socio.
        { association: "movimientoSocio", required: false, include: [{ association: "socio", attributes: ["id", "nombre"] }] },
        // Uno que se le dio a un socio para su caja (utils/cajas.js).
        { association: "caja", required: false, attributes: ["id", "nombre"] },
        { association: "cuentaBancaria", required: false, attributes: ["id", "nombre", "banco"] },
        { association: "cuentaRelacionada", required: false, attributes: ["id", "nombre"] },
        { association: "reemplazadoPor", required: false, attributes: ["id", "numero", "estado", "fecha_vencimiento"] },
        { association: "reemplazaA", required: false, attributes: ["id", "numero", "fecha_rechazo"] },
      ],
      order: [[campo, "ASC"]],
      subQuery: false,
    });

    // El listado filtrado, bajado en Excel o en PDF (?formato=xlsx|pdf): el
    // mismo armado que los recuadros, con el estado de cada cheque y, debajo del
    // título, los filtros con que se pidió.
    if (["xlsx", "pdf"].includes(req.query.formato)) {
      const filas = filasDeCheques(cheques);
      const total = Math.round(filas.filter((f) => f.suma).reduce((s, f) => s + f.importe, 0) * 100) / 100;
      const p = { titulo: "Cheques", subtitulo: textoDeFiltros(req.query), conEstado: true, cheques: filas, cantidad: filas.length, total,
        vacio: "No hay cheques con estos filtros.", archivo: `Cheques ${aISODate(hoyArgentinaDate())}` };
      res.attachment(nombreDeArchivo(p, req.query.formato));
      if (req.query.formato === "pdf") return res.type("application/pdf").send(await pdfDeCheques(p));
      return res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(await excelDeCheques(p));
    }

    // Los anulados quedan a la vista pero no suman: el total que ve la pantalla
    // tiene que ser el mismo criterio que usa el costo de la obra.
    res.json({
      cheques: await conCompartidos(cheques),
      total: sumarImportes(cheques),
      total_anulado: cheques.filter(estaAnulado).reduce((s, c) => s + Number(c.importe || 0), 0),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener cheques" });
  }
});

// A cada período le pone cuántos cheques pendientes vencen en él y por cuánto.
// Un cheque que paga varias facturas cuenta una vez.
const r2v = (n) => Math.round(n * 100) / 100;
async function conPendientes(periodos) {
  const pendientes = await Cheque.findAll({
    where: { estado: "pendiente" }, attributes: ["id", "grupo_id", "importe", "fecha_vencimiento"],
  });
  for (const p of periodos) {
    const dentro = pendientes.filter((c) => {
      const v = String(c.fecha_vencimiento).slice(0, 10);
      return (!p.desde || v >= p.desde) && v <= p.hasta;
    });
    p.cantidad = new Set(dentro.map((c) => c.grupo_id || `c${c.id}`)).size;
    p.total = r2v(dentro.reduce((s, c) => s + Number(c.importe || 0), 0));
  }
  return periodos;
}

// GET /api/cheques/vencimientos — cuánto hay que tener en el banco: los
// cheques pendientes que vencen esta semana, la que viene, este mes y el que
// viene, y los ya vencidos que todavía no se marcaron debitados.
router.get("/vencimientos", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const hoy = hoyArgentinaDate();
    res.json({ hoy: aISODate(hoy), periodos: await conPendientes(periodosDeCheques(hoy)) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al calcular los vencimientos" });
  }
});

// GET /api/cheques/quincenas?mes=AAAA-MM — la 1Q y la 2Q de un mes (sin mes,
// el de hoy), con lo pendiente de cada una y el total del mes.
router.get("/quincenas", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    if (req.query.mes && !esMes(req.query.mes)) return res.status(400).json({ message: "El mes va como AAAA-MM, por ejemplo 2026-10." });
    const { mes, nombre } = mesDeQuincenas(req.query.mes);
    const periodos = await conPendientes(quincenasDelMes(mes));
    res.json({
      mes, nombre, periodos,
      cantidad: periodos.reduce((s, p) => s + p.cantidad, 0),
      total: r2v(periodos.reduce((s, p) => s + p.total, 0)),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al calcular las quincenas" });
  }
});

// GET /api/cheques/a-vencer?periodo=proxima_semana[&formato=xlsx|pdf] — los
// cheques de un recuadro (número, proveedor, vencimiento, obra, importe), para
// verlos o bajarlos. Es la misma lista que va en el correo de los lunes. Las
// quincenas van con su mes: ?periodo=quincena_1&mes=2026-10.
router.get("/a-vencer", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    if (req.query.mes && !esMes(req.query.mes)) return res.status(400).json({ message: "El mes va como AAAA-MM, por ejemplo 2026-10." });
    const p = await periodoConCheques(String(req.query.periodo || "esta_semana"), undefined, { mes: req.query.mes });
    if (!p) return res.status(400).json({ message: "Ese período no existe: esta_semana, proxima_semana, este_mes, proximo_mes, vencidos, quincena_1 o quincena_2." });
    if (req.query.formato === "xlsx") {
      res.attachment(nombreDeArchivo(p, "xlsx"));
      return res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(await excelDeCheques(p));
    }
    if (req.query.formato === "pdf") {
      res.attachment(nombreDeArchivo(p, "pdf"));
      return res.type("application/pdf").send(await pdfDeCheques(p));
    }
    res.json(p);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al armar la lista de cheques" });
  }
});

// GET /api/cheques/aviso-semanal — a quién va el correo de los lunes.
const estadoDelAviso = async () => ({
  ...(await destinatariosDelAviso()),
  correo_configurado: !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
  horario: "los lunes a las 9 (hora de Argentina)",
});
router.get("/aviso-semanal", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try { res.json(await estadoDelAviso()); }
  catch (err) { console.error(err); res.status(500).json({ message: "No se pudo leer a quién va el aviso" }); }
});

// PUT /api/cheques/aviso-semanal — { destinatarios: "a@x.com, b@y.com" }: a
// quién va, escrito en la pantalla (vacío deja de mandarse, salvo que el
// servidor tenga EMAIL_CHEQUES_SEMANA).
router.put("/aviso-semanal", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    await guardarDestinatariosDelAviso(req.body?.destinatarios, req.user?.id ?? null);
    res.json(await estadoDelAviso());
  } catch (err) {
    if (err instanceof DireccionInvalida) return res.status(400).json({ message: err.message });
    console.error(err);
    res.status(500).json({ message: "No se pudo guardar a quién va el aviso" });
  }
});

// POST /api/cheques/aviso-semanal/enviar — lo manda ahora, para probarlo o
// para reenviarlo si un lunes no llegó.
router.post("/aviso-semanal/enviar", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const r = await enviarChequesDeLaSemana();
    res.status(r.ok ? 200 : 400).json(r);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "No se pudo enviar el aviso de cheques" });
  }
});

// GET /api/cheques/semana — cheques que vencen esta semana (sábado a viernes)
router.get("/semana", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const { desde, hasta } = semanaDeCheques(hoyArgentinaDate(), 0);

    const cheques = await Cheque.findAll({
      where: {
        estado: "pendiente",
        fecha_vencimiento: { [Op.between]: [desde, hasta] },
      },
      include: [
        { model: Gasto, as: "gasto", required: false, include: [{ model: Obra, as: "obra" }] },
        { model: GastoAdministrativo, as: "gastoAdmin", required: false },
        // Un cheque emitido para devolverle plata a otra empresa.
        { association: "cancelacion", required: false },
        // Uno emitido para un retiro o reintegro de socio.
        { association: "movimientoSocio", required: false, include: [{ association: "socio", attributes: ["id", "nombre"] }] },
        // Uno que se le dio a un socio para su caja (utils/cajas.js).
        { association: "caja", required: false, attributes: ["id", "nombre"] },
        { association: "cuentaBancaria", required: false, attributes: ["id", "nombre", "banco"] },
        { association: "cuentaRelacionada", required: false, attributes: ["id", "nombre"] },
        { association: "reemplazadoPor", required: false, attributes: ["id", "numero", "estado", "fecha_vencimiento"] },
        { association: "reemplazaA", required: false, attributes: ["id", "numero", "fecha_rechazo"] },
      ],
      order: [["fecha_vencimiento", "ASC"]],
    });
    res.json({ desde, hasta, cheques: await conCompartidos(cheques) });
  } catch (err) {
    res.status(500).json({ message: "Error al obtener cheques de la semana" });
  }
});

// GET /api/cheques/grupo/:grupoId — un cheque que paga varias facturas:
// el total y qué factura cubre cada parte.
router.get("/grupo/:grupoId", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const grupos = await resumenesDeGrupos([Number(req.params.grupoId)]);
    const resumen = grupos.get(Number(req.params.grupoId));
    if (!resumen) return res.status(404).json({ message: "Ese cheque no paga más de una factura" });
    res.json(resumen);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al obtener el cheque" });
  }
});

// POST /api/cheques — agregar cheque a un gasto existente
router.post("/", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const { gasto_id, numero, importe, fecha_emision, fecha_vencimiento, fecha_pago,
            beneficiario, concepto, banco, observaciones, cuenta_bancaria_id } = req.body;
    // Emitido antes de que llegue la factura: sin gasto (utils/chequesSinGasto.js).
    if (String(req.body.sin_gasto) === "true") return crearSinGasto(req, res);
    const permitirDuplicados = req.body.permitir_duplicado === true || String(req.body.permitir_duplicado) === "true";
    if (!validar(res, [
      [!!gasto_id, "Falta el gasto"],
      [!!numero, "Falta el número de cheque"],
      [esMonto(importe), "El importe debe ser un número mayor a 0"],
      [esFecha(fecha_vencimiento), "Vencimiento inválido"],
      // El vencimiento sí puede ser futuro (para eso es un cheque); la emisión
      // y el pago ya ocurrieron, así que ahí sí se corta el 2062.
      [!fecha_emision || esFechaNoFutura(fecha_emision), "La fecha de emisión no puede ser posterior a hoy"],
      [!fecha_pago || esFechaNoFutura(fecha_pago), "La fecha de pago no puede ser posterior a hoy"],
    ])) return;

    const gasto = await Gasto.findByPk(gasto_id);
    if (!gasto) return res.status(404).json({ message: "Gasto no encontrado" });
    // Un gasto que se paga por transferencia vale lo que se cargó: un cheque
    // agregado desde acá lo recalculaba como "lo que suman sus cheques", y un
    // gasto de $800.000 con un cheque de $100.000 pasaba a valer $100.000.
    if (!pagaConCheques(gasto.forma_pago)) {
      return res.status(400).json({ message: "Ese gasto no se paga con cheques. Cambiale la forma de pago desde el gasto, o registrá el pago desde Registrar pago." });
    }

    // Todo-o-nada: crear el cheque y recalcular el monto del gasto juntos.
    const cheque = await sequelize.transaction(async (t) => {
      // El cheque es costo en su vencimiento y pago en su débito.
      await verificarPeriodo([fecha_vencimiento, fecha_pago], t, "el cheque cae en un mes cerrado");
      // Mismo número y banco = probablemente lo están cargando dos veces.
      if (!permitirDuplicados) {
        const dup = await buscarDuplicado({ numero, banco }, t);
        if (dup) throw new ChequeDuplicadoError({ numero, banco });
      }
      // De un gasto pagado con cheque físico: de una chequera habilitada.
      if (gasto.forma_pago === "cheque") await verificarNumeroDeChequera({ numero, banco, cuenta_bancaria_id }, t);
      const nuevo = await Cheque.create(
        {
          gasto_id, numero: String(numero).trim(), importe,
          fecha_emision: fecha_emision || null,
          fecha_vencimiento,
          fecha_pago: fecha_pago || null,
          beneficiario: beneficiario || null,
          // Si no dicen el concepto, se hereda el del gasto que está pagando.
          concepto: concepto || conceptoDeGasto(gasto),
          banco, observaciones,
          cuenta_bancaria_id: cuenta_bancaria_id ? Number(cuenta_bancaria_id) : null,
          // Cargar un cheque ya con fecha de pago lo deja pagado de una.
          estado: fecha_pago ? "pagado" : "pendiente",
        },
        { transaction: t }
      );
      // Viene a reemplazar a uno rechazado: hay que engancharlos. Si no, el
      // gasto queda valiendo el rechazado MÁS el nuevo.
      if (req.body.reemplaza_a_id) {
        await vincularReemplazo(nuevo, req.body.reemplaza_a_id, {
          duenio: { gasto_id: Number(gasto_id) }, transaction: t,
        });
      }
      // En un gasto en dólares, el cheque cancela a su cambio (utils/moneda.js).
      await revaluarChequesDelGastoDe(nuevo, t);
      // Vale sus cheques más la parte pagada en el momento, si la tiene.
      const total = await recalcularMontoDeGasto(Number(gasto_id), t);
      // Si el gasto ya tenía pagos por otro medio (una transferencia, por
      // ejemplo), el cheque nuevo no puede hacer que entre todo se pase.
      await verificarQueNoExcede({ gasto_id: Number(gasto_id) }, { monto: total, transaction: t });
      // Cargado ya debitado: el gasto queda pagado por ese importe.
      if (nuevo.estado === "pagado") {
        await registrarPagosDeCheque(nuevo, { fecha: nuevo.fecha_pago, transaction: t, usuarioId: req.user?.id ?? null });
      }
      return nuevo;
    });

    res.status(201).json(cheque);
  } catch (err) {
    if (responderSiDuplicado(res, err)) return;
    if (responderSiReemplazo(res, err)) return;
    if (responderSiExceso(res, err)) return;
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al agregar cheque" });
  }
});

// Un cheque emitido antes de que llegue la factura: se carga suelto, con su
// tipo (físico o echeq) y a nombre de quién sale.
async function crearSinGasto(req, res) {
  try {
    const b = req.body;
    const permitirDuplicados = b.permitir_duplicado === true || String(b.permitir_duplicado) === "true";
    if (!validar(res, [
      [enLista(b.tipo, TIPOS_CHEQUE), "Decí si es un cheque físico o un echeq."],
      [!!String(b.numero || "").trim(), "Falta el número de cheque"],
      [esMonto(b.importe), "El importe debe ser un número mayor a 0"],
      [esFecha(b.fecha_vencimiento), "Vencimiento inválido"],
      [!!String(b.beneficiario || "").trim(), "Falta a nombre de quién sale (el proveedor)."],
      [!b.fecha_emision || esFechaNoFutura(b.fecha_emision), "La fecha de emisión no puede ser posterior a hoy"],
      [!b.fecha_pago || esFechaNoFutura(b.fecha_pago), "La fecha de pago no puede ser posterior a hoy"],
    ])) return;
    const cheque = await sequelize.transaction(async (t) => {
      if (!permitirDuplicados) {
        const dup = await buscarDuplicado({ numero: b.numero, banco: b.banco }, t);
        if (dup) throw new ChequeDuplicadoError({ numero: b.numero, banco: b.banco });
      }
      if (b.tipo === "cheque") await verificarNumeroDeChequera({ numero: b.numero, banco: b.banco, cuenta_bancaria_id: b.cuenta_bancaria_id }, t);
      return Cheque.create({
        numero: String(b.numero).trim(), importe: b.importe, tipo: b.tipo, origen: "propio",
        fecha_emision: b.fecha_emision || null, fecha_vencimiento: b.fecha_vencimiento, fecha_pago: b.fecha_pago || null,
        beneficiario: String(b.beneficiario).trim(), concepto: b.concepto || "Emitido antes de la factura",
        banco: b.banco || null, observaciones: b.observaciones || null,
        cuenta_bancaria_id: b.cuenta_bancaria_id ? Number(b.cuenta_bancaria_id) : null,
        estado: b.fecha_pago ? "pagado" : "pendiente",
      }, { transaction: t });
    });
    res.status(201).json(cheque);
  } catch (err) {
    if (responderSiDuplicado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al cargar el cheque" });
  }
}

// GET /api/cheques/:id/gastos-posibles?q=
// Los gastos a los que puede ir un cheque emitido sin gasto: los que se pagan
// con cheque o echeq y son del mismo proveedor (por las palabras del
// beneficiario, o las que se escriban en `q`). Antes el 🔗 pedía el número
// interno del gasto, que ninguna pantalla muestra, y la contadora de MDF no
// supo cómo atar los cheques sin gasto de octubre (30/11/2026).
const PALABRAS_COMUNES = new Set([
  "SOCIEDAD", "ANONIMA", "RESPONSABILIDAD", "LIMITADA", "COMERCIAL", "INDUSTRIAL", "ESTABLECIMIENTO",
  "HIJOS", "HERMANOS", "SUCESORES", "CONSTRUCCIONES", "SERVICIOS", "MATERIALES",
]);
function palabrasDe(texto) {
  const base = String(texto || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
  return [...new Set(base.split(/[^A-Z0-9Ñ]+/).filter((w) => w.length >= 4 && !PALABRAS_COMUNES.has(w)))].slice(0, 6);
}
router.get("/:id/gastos-posibles", authMiddleware, puedeVerCostos, async (req, res) => {
  try {
    const ch = await Cheque.findByPk(Number(req.params.id));
    if (!ch) return res.status(404).json({ message: "No existe ese cheque." });
    const palabras = palabrasDe(String(req.query.q || "").trim() || ch.beneficiario);
    if (!palabras.length) return res.json({ palabras, gastos: [] });
    const coincide = (campos) => ({ [Op.or]: palabras.flatMap((w) => campos.map((c) => ({ [c]: { [Op.like]: `%${w}%` } }))) });
    const [deObra, deOficina] = await Promise.all([
      Gasto.findAll({
        where: { forma_pago: { [Op.in]: ["cheque", "echeq"] }, ...coincide(["proveedor", "descripcion"]) },
        include: [{ model: Cheque, as: "cheques" }, { model: Obra, as: "obra", attributes: ["id", "nombre"], paranoid: false }],
        order: [["fecha", "DESC"]], limit: 200,
      }),
      GastoAdministrativo.findAll({
        where: { forma_pago: { [Op.in]: ["cheque", "echeq"] }, ...coincide(["proveedor", "descripcion"]) },
        include: [{ model: Cheque, as: "cheques" }],
        order: [["fecha", "DESC"]], limit: 200,
      }),
    ]);
    const importe = Number(ch.importe);
    const emitido = String(ch.fecha_emision || ch.fecha_vencimiento || "").slice(0, 10);
    const dias = (f) => (emitido && f ? Math.abs((new Date(String(f).slice(0, 10)) - new Date(emitido)) / 864e5) : 365);
    // Otro cheque de la misma tanda: mismo banco y emitido el mismo día, o con
    // el número de al lado. El echeq 112 de Lo Bruno (rejas) es de la tanda
    // 112-115 y el 113 ya estaba en un gasto: ese gasto es el candidato.
    const banco = (c) => String(c.banco || "").trim().toLowerCase();
    const num = (c) => Number(numeroSinCeros(c.numero));
    const deLaTanda = (c) => banco(c) === banco(ch) && (
      (ch.fecha_emision && c.fecha_emision && String(c.fecha_emision).slice(0, 10) === String(ch.fecha_emision).slice(0, 10)) ||
      (Number.isFinite(num(c)) && Number.isFinite(num(ch)) && Math.abs(num(c) - num(ch)) <= 3));
    const armar = (g, oficina) => {
      const monto = Number(oficina ? g.monto : g.monto_total) || 0;
      const vivos = (g.cheques || []).filter((c) => !estaAnulado(c));
      const conCheques = sumarImportes(vivos);
      const cubierto = conCheques + (Number(g.monto_contado) || 0);
      const tanda = vivos.filter(deLaTanda);
      const texto = `${g.proveedor || ""} ${g.descripcion || ""}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
      const aciertos = palabras.filter((w) => texto.includes(w)).length;
      // Lo que le falta cubrir al gasto: si es justo lo del cheque, va primero.
      const falta = Math.max(0, Math.round((monto - cubierto) * 100) / 100);
      // Por qué puede ser este gasto. Sin ningún motivo es solo "del mismo
      // proveedor": con Lo Bruno salían sus 30 gastos y ninguno era (un socio,
      // 30/11/2026), porque el de la mayoría de esos cheques no estaba cargado.
      const motivos = [];
      if (Math.abs(falta - importe) < 1) motivos.push("le falta justo lo del cheque");
      else if (falta > 0.5) motivos.push(`le faltan $${falta.toLocaleString("es-AR", { minimumFractionDigits: 2 })}`);
      if (tanda.length) motivos.push(`tiene el N° ${tanda.map((c) => c.numero).join(", ")}, de la misma tanda`);
      const probable = motivos.length > 0;
      const puntaje = aciertos * 10 + (Math.abs(falta - importe) < 1 ? 25 : falta > 0.5 ? 8 : 0) + (tanda.length ? 30 : 0) - Math.min(20, dias(g.fecha) / 15);
      return {
        clase: oficina ? "oficina" : "obra", id: g.id, fecha: g.fecha, obra: oficina ? "Oficina (casa central)" : g.obra?.nombre || "—",
        proveedor: g.proveedor || null, descripcion: g.descripcion || null, nro_comprobante: g.nro_comprobante || null,
        forma_pago: g.forma_pago, monto, con_cheques: conCheques, cantidad_cheques: vivos.length, falta, puntaje, motivos, probable,
        // Cada cheque con lo suyo: "2 cheques por $4.000.000" se leía como
        // dos de cuatro millones cuando eran dos de dos (un socio, 30/11/2026).
        cheques: vivos
          .sort((a, b) => String(a.fecha_vencimiento).localeCompare(String(b.fecha_vencimiento)))
          .map((c) => ({ numero: c.numero, importe: Number(c.importe), estado: c.estado, fecha_vencimiento: c.fecha_vencimiento })),
      };
    };
    // Primero los que tienen un motivo; el resto, del mismo proveedor, después.
    const gastos = [...deObra.map((g) => armar(g, false)), ...deOficina.map((g) => armar(g, true))]
      .sort((a, b) => Number(b.probable) - Number(a.probable) || b.puntaje - a.puntaje || String(b.fecha).localeCompare(String(a.fecha)))
      .slice(0, 40);
    res.json({ palabras, gastos, probables: gastos.filter((g) => g.probable).length });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error al buscar los gastos" });
  }
});

// POST /api/cheques/:id/vincular — { gasto_id } o { gasto_admin_id }
// El cheque emitido antes de que llegara la factura pasa a pagar ese gasto.
router.post("/:id/vincular", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const esAdmin = !!req.body.gasto_admin_id;
    const id = Number(req.body.gasto_admin_id || req.body.gasto_id);
    if (!id) return res.status(400).json({ message: "Decí a qué gasto va el cheque." });
    const gasto = esAdmin ? await GastoAdministrativo.findByPk(id) : await Gasto.findByPk(id);
    if (!gasto) return res.status(404).json({ message: "No existe ese gasto." });
    if (!["cheque", "echeq"].includes(gasto.forma_pago)) {
      return res.status(400).json({ message: "Ese gasto no se paga con cheques: cambiale la forma de pago a cheque o echeq." });
    }
    const duenio = esAdmin ? { gasto_admin_id: gasto.id } : { gasto_id: gasto.id };
    const cheque = await sequelize.transaction(async (t) => {
      await verificarPeriodo(gasto.fecha, t, "el gasto es de un mes cerrado");
      const ch = await vincularChequeSuelto(req.params.id, {
        duenio, importe: req.body.importe || null,
        conceptoPorDefecto: esAdmin ? conceptoDeGastoAdmin(gasto) : conceptoDeGasto(gasto), transaction: t,
      });
      // El gasto de obra vale sus cheques (y sus facturas, si las tiene).
      const monto = esAdmin ? Number(gasto.monto) : await recalcularMontoDeGasto(gasto.id, t);
      await verificarQueNoExcede(duenio, { monto, transaction: t });
      // Con el monto ya recalculado: el pago de un cheque ya debitado.
      await registrarPagosDeChequesDebitados(duenio, { transaction: t, usuarioId: req.user?.id ?? null });
      return ch;
    });
    res.json(cheque);
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiExceso(res, err)) return;
    if (responderSiDuplicado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al vincular el cheque" });
  }
});

// PUT /api/cheques/:id
router.put("/:id", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const cheque = await Cheque.findByPk(req.params.id);
    if (!cheque) return res.status(404).json({ message: "Cheque no encontrado" });

    const datos = soloCampos(req.body, CAMPOS_EDITABLES);
    const permitirDuplicados = req.body.permitir_duplicado === true || String(req.body.permitir_duplicado) === "true";

    if (!validar(res, [
      [datos.numero === undefined || !!String(datos.numero).trim(), "Falta el número de cheque"],
      [datos.importe === undefined || esMonto(datos.importe), "El importe debe ser un número mayor a 0"],
      [datos.fecha_vencimiento === undefined || esFecha(datos.fecha_vencimiento), "Vencimiento inválido"],
      [datos.estado === undefined || enLista(datos.estado, ESTADOS_CHEQUE), "Estado de cheque inválido"],
      [!datos.fecha_emision || esFechaNoFutura(datos.fecha_emision), "La fecha de emisión no puede ser posterior a hoy"],
      [!datos.fecha_pago || esFechaNoFutura(datos.fecha_pago), "La fecha de pago no puede ser posterior a hoy"],
    ])) return;

    if (datos.numero !== undefined) datos.numero = String(datos.numero).trim();
    if (datos.cuenta_bancaria_id !== undefined) datos.cuenta_bancaria_id = datos.cuenta_bancaria_id ? Number(datos.cuenta_bancaria_id) : null;

    // Un rechazado no se revive cambiándole el estado: tiene su propio "deshacer".
    if (cheque.estado === "rechazado" && datos.estado !== undefined && datos.estado !== "rechazado") {
      return res.status(400).json({ message: "El cheque está rechazado: usá \"Deshacer rechazo\"." });
    }
    if (datos.estado === "rechazado") delete datos.estado;
    if (cheque.estado === "rechazado") delete datos.fecha_pago;

    // Estado y fecha de pago van juntos: marcar "pagado" sin decir cuándo deja
    // el extracto sin contra qué conciliar, y un cheque anulado o pendiente no
    // puede arrastrar una fecha de pago vieja.
    if (datos.estado === "pagado" && !datos.fecha_pago && !cheque.fecha_pago) {
      datos.fecha_pago = aISODate(hoyArgentinaDate());
    }
    if (datos.estado === "pendiente" || datos.estado === "anulado") {
      datos.fecha_pago = null;
    }
    // Al revés también: si cargan la fecha de pago, el cheque queda pagado.
    if (datos.fecha_pago && datos.estado === undefined) datos.estado = "pagado";

    // Conciliado con el banco: soltarlo allá ya lo vuelve a pendiente. Desde acá
    // quedaba el renglón del banco enganchado a un cheque sin debitar.
    if (datos.estado === "pendiente" && cheque.estado === "pagado") {
      const grupo = cheque.grupo_id ? (await Cheque.findAll({ where: { grupo_id: cheque.grupo_id }, attributes: ["id"] })).map((c) => c.id) : [cheque.id];
      if (await MovimientoBancarioEnganche.count({ where: { tipo: "cheque", destino_id: { [Op.in]: grupo } } })) {
        return res.status(409).json({ message: `El cheque N° ${cheque.numero} está conciliado con el banco: el banco dice que se debitó. Si está mal, soltalo en Dinero → Conciliación bancaria y vuelve solo a pendiente.` });
      }
    }

    // Lo que cambia la plata del cheque: cuánto vale, cuándo vence (el mes en
    // que es costo) y si cuenta o no (anulado).
    const centavos = (n) => Math.round(Number(n || 0) * 100);
    const cambiaImporte = datos.importe !== undefined && centavos(datos.importe) !== centavos(cheque.importe);
    const subeImporte = cambiaImporte && centavos(datos.importe) > centavos(cheque.importe);
    const cambiaVencimiento = datos.fecha_vencimiento !== undefined && datos.fecha_vencimiento !== cheque.fecha_vencimiento;
    const cambiaEstado = datos.estado !== undefined && datos.estado !== cheque.estado;
    const revive = cambiaEstado && cheque.estado === "anulado";

    // Todo-o-nada: actualizar el cheque y recalcular el monto del gasto juntos.
    await sequelize.transaction(async (t) => {
      // Un cheque es costo en su vencimiento: cambiarle el importe, el
      // vencimiento o anularlo cambia ese mes. Antes nada de esto miraba el
      // período (el débito lo controla utils/pagosDeCheques.js).
      if (cambiaImporte || cambiaVencimiento || cambiaEstado) {
        await verificarPeriodo([cheque.fecha_vencimiento, datos.fecha_vencimiento], t, `el cheque N° ${cheque.numero}`);
      }
      // Los cheques de socios, devoluciones y cajas no tienen un pago aparte:
      // el flujo los cuenta en su débito. Cambiarles la plata o el estado mira
      // también ese mes (el de los gastos lo controla utils/pagosDeCheques.js).
      const cambiaDebito = datos.fecha_pago !== undefined && String(datos.fecha_pago || "") !== String(cheque.fecha_pago || "");
      if (cheque.fecha_pago && (cambiaImporte || cambiaEstado || cambiaDebito)) {
        await verificarPeriodo(cheque.fecha_pago, t, `el cheque N° ${cheque.numero} se debitó en ese mes`);
      }
      // Si le cambian el número o el banco, chequear que no choque con otro.
      const cambiaIdentidad = datos.numero !== undefined || datos.banco !== undefined;
      if (cambiaIdentidad && !permitirDuplicados) {
        const dup = await buscarDuplicado(
          { numero: datos.numero ?? cheque.numero, banco: datos.banco ?? cheque.banco, excluirId: cheque.id, excluirGrupo: cheque.grupo_id },
          t
        );
        if (dup) throw new ChequeDuplicadoError({ numero: datos.numero ?? cheque.numero, banco: datos.banco ?? cheque.banco });
      }
      // Cambiarle el número o la cuenta a un cheque físico: de una chequera habilitada.
      const cambiaPapel = (datos.numero !== undefined && datos.numero !== String(cheque.numero).trim()) ||
        (datos.cuenta_bancaria_id !== undefined && Number(datos.cuenta_bancaria_id || 0) !== Number(cheque.cuenta_bancaria_id || 0));
      if (cambiaPapel && cheque.origen !== "tercero" && (await esChequeFisico(cheque, t))) {
        await verificarNumeroDeChequera({
          numero: datos.numero ?? cheque.numero, banco: datos.banco ?? cheque.banco,
          cuenta_bancaria_id: datos.cuenta_bancaria_id !== undefined ? datos.cuenta_bancaria_id : cheque.cuenta_bancaria_id,
        }, t);
      }
      await cheque.update(datos, { transaction: t });
      // Si le cambiaron el importe, lo que cancela de una factura en dólares también.
      await revaluarChequesDelGastoDe(cheque, t);

      // Si el cheque paga varias facturas, lo que es del papel (número,
      // vencimiento...) y lo que le pasa (pagado, anulado) vale para todas.
      // El importe y el concepto son de cada factura: esos no se copian.
      const delCheque = Object.fromEntries(
        [...CAMPOS_DEL_CHEQUE, ...CAMPOS_DE_ESTADO].filter((k) => k in datos).map((k) => [k, datos[k]])
      );
      await propagarAlGrupo(cheque, delCheque, t);

      // Entregar el cheque no paga el gasto; debitarlo sí. Marcarlo pagado
      // registra el pago de su gasto (y de las otras facturas que paga), y
      // volverlo a pendiente o anularlo lo deshace.
      if (datos.estado === "pagado") {
        await registrarPagosDeCheque(cheque, { fecha: cheque.fecha_pago, transaction: t, usuarioId: req.user?.id ?? null });
      } else if (datos.estado === "pendiente" || datos.estado === "anulado") {
        await anularPagosDeCheque(cheque, { transaction: t });
      }
      // Recalcular monto_total solo para cheques de gasto de obra
      const total = cheque.gasto_id ? await recalcularMontoDeGasto(cheque.gasto_id, t) : null;
      // La regla de oro también acá: volver a pendiente un cheque anulado (que
      // ya se había reemplazado por una transferencia) o subirle el importe
      // dejaba el gasto pagado dos veces sin ningún error.
      if (revive || subeImporte) await controlarReglaDeOro(cheque, total, t);
      // Ya debitado y con otro importe: su pago lo sigue, con el monto del
      // gasto ya recalculado (utils/pagosDeCheques.js).
      if (datos.estado !== "pendiente" && datos.estado !== "anulado") {
        await ajustarPagosDeCheques([cheque], { transaction: t });
      }
    });

    res.json(cheque);
  } catch (err) {
    if (responderSiDuplicado(res, err)) return;
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiExceso(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al actualizar cheque" });
  }
});

// Pagos + cheques sin debitar ≤ lo que vale el comprobante, para el gasto
// (de obra o de oficina) que paga este cheque.
async function controlarReglaDeOro(cheque, totalObra, t) {
  if (cheque.gasto_id) {
    await verificarQueNoExcede({ gasto_id: cheque.gasto_id }, { monto: totalObra, transaction: t });
  } else if (cheque.gasto_admin_id) {
    const g = await GastoAdministrativo.findByPk(cheque.gasto_admin_id, { transaction: t });
    if (g) await verificarQueNoExcede({ gasto_admin_id: g.id }, { monto: Number(g.monto), transaction: t });
  }
}

// POST /api/cheques/:id/rechazar
// body: { fecha, motivo, comision, multa, reemplazo: { numero, banco, cuenta_bancaria_id,
//         fecha_emision, fecha_vencimiento } | null, permitir_duplicado }
router.post("/:id/rechazar", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const cheque = await Cheque.findByPk(req.params.id);
    if (!cheque) return res.status(404).json({ message: "Cheque no encontrado" });
    const b = req.body || {};
    const r = b.reemplazo || null;
    if (!validar(res, [
      [esFecha(b.fecha) && esFechaNoFutura(b.fecha), "La fecha del rechazo es inválida o posterior a hoy"],
      [b.comision === undefined || b.comision === null || b.comision === "" || esMonto(b.comision, { permitirCero: true }), "La comisión tiene que ser un número"],
      [b.multa === undefined || b.multa === null || b.multa === "" || esMonto(b.multa, { permitirCero: true }), "La multa tiene que ser un número"],
      [!r || !r.numero || esFecha(r.fecha_vencimiento), "El cheque de reemplazo necesita vencimiento"],
    ])) return;
    const resultado = await sequelize.transaction((t) =>
      rechazarCheque(cheque, b, { usuarioId: req.user?.id ?? null, transaction: t }));
    res.json({
      message: resultado.reemplazos.length
        ? `Cheque N° ${cheque.numero} rechazado y reemplazado por el N° ${resultado.reemplazos[0].numero}.`
        : `Cheque N° ${cheque.numero} rechazado. La deuda sigue: registrá el nuevo cheque o el pago.`,
      reemplazos: resultado.reemplazos,
    });
  } catch (err) {
    if (err instanceof RechazoError) return res.status(400).json({ message: err.message });
    if (responderSiPeriodoCerrado(res, err)) return;
    if (responderSiDuplicado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al registrar el rechazo" });
  }
});

// POST /api/cheques/:id/deshacer-rechazo
router.post("/:id/deshacer-rechazo", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const cheque = await Cheque.findByPk(req.params.id);
    if (!cheque) return res.status(404).json({ message: "Cheque no encontrado" });
    await sequelize.transaction((t) => deshacerRechazo(cheque, { transaction: t }));
    res.json({ message: `El cheque N° ${cheque.numero} volvió a pendiente.` });
  } catch (err) {
    if (err instanceof RechazoError) return res.status(400).json({ message: err.message });
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al deshacer el rechazo" });
  }
});

// POST /api/cheques/:id/redepositar — body: { fecha }
// «Registrar débito»: el rechazado se volvió a presentar y se cobró (utils/rechazoCheques.js).
router.post("/:id/redepositar", authMiddleware, hasRole(["admin", "operator"]), async (req, res) => {
  try {
    const cheque = await Cheque.findByPk(req.params.id);
    if (!cheque) return res.status(404).json({ message: "Cheque no encontrado" });
    const fecha = req.body?.fecha;
    if (!validar(res, [[esFecha(fecha) && esFechaNoFutura(fecha), "La fecha del débito es inválida o posterior a hoy"]])) return;
    await sequelize.transaction((t) => redepositarCheque(cheque, { fecha, usuarioId: req.user?.id ?? null, transaction: t }));
    res.json({ message: `El cheque N° ${cheque.numero} quedó debitado el ${String(fecha).split("-").reverse().join("/")}, con el rechazo en su historia.` });
  } catch (err) {
    if (err instanceof RechazoError) return res.status(400).json({ message: err.message });
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al registrar el débito" });
  }
});

// DELETE /api/cheques/:id
router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const cheque = await Cheque.findByPk(req.params.id);
    if (!cheque) return res.status(404).json({ message: "Cheque no encontrado" });
    const gasto_id = cheque.gasto_id;

    // Todo-o-nada: borrar el cheque y recalcular el monto del gasto juntos.
    // Antes solo lo borraba: si ya se había debitado, su pago quedaba vivo y el
    // gasto pagado por un papel que no existe; la parte sin asignar de un cheque
    // compartido no se recalculaba y no se miraba el mes cerrado (lo mismo que
    // hace sacarlo del gasto desde la pantalla del gasto).
    await sequelize.transaction(async (t) => {
      await verificarPeriodo(cheque.fecha_vencimiento, t, `el cheque N° ${cheque.numero} vence en un mes cerrado`);
      await anularPagosDeCheque(cheque, { transaction: t, soloEsta: true });
      await cheque.destroy({ transaction: t });
      if (cheque.grupo_id && cheque.importe_papel) await recalcularSobrantes([cheque.grupo_id], { transaction: t });
      // Recalcular monto_total solo para cheques de gasto de obra
      if (gasto_id) await recalcularMontoDeGasto(gasto_id, t);
    });

    res.json({ message: "Cheque eliminado" });
  } catch (err) {
    if (responderSiPeriodoCerrado(res, err)) return;
    console.error(err);
    res.status(500).json({ message: "Error al eliminar cheque" });
  }
});

export default router;