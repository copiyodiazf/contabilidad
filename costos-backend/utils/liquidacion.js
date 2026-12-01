// El cálculo de una quincena de mano de obra.
//
// Función pura: recibe empleados, asistencias, jornales y parámetros, y
// devuelve los renglones y los totales. No toca la base. Así se puede probar
// el cálculo sin levantar nada, que es donde importa no equivocarse.
//
// ── Las tres poblaciones ────────────────────────────────────────────────
//
//   1. PROPIO EN BLANCO
//      MDF paga sueldo + cargas. Genera recibo.
//      Costo de obra: sueldo + cargas.
//
//   2. PROPIO EN PERÍODO DE PRUEBA (o no registrado)
//      MDF paga el sueldo. No genera recibo ni cargas.
//      Costo de obra: el sueldo.
//
//   3. DEL SUBCONTRATISTA, EN BLANCO EN MDF
//      El sueldo lo paga el subcontratista dentro de su liquidación.
//      MDF paga LAS CARGAS y le emite el recibo, por las HORAS PACTADAS
//      (no por las horas que marcó la asistencia).
//      Costo de obra: SOLO LAS CARGAS. El sueldo ya viene adentro del
//      certificado del subcontratista; contarlo acá sería contarlo dos veces.
//
//   4. DEL SUBCONTRATISTA, NO EN BLANCO
//      No entra en la liquidación. Todo su costo va por el certificado.

const redondear = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Situación de una persona EN UNA FECHA.
//
// Alguien que pasó a blanco el día 10 estuvo en período de prueba del 1 al 9 y
// en blanco del 10 en adelante: la misma quincena tiene días de los dos tipos.
// Sin esto habría que elegir un criterio único para toda la quincena y
// cualquiera de los dos estaría mal la mitad de los días.
import { empresa } from "../config/empresa.js";

export function situacionEn(empleado, fecha) {
  if (!empleado?.situacion) return null;   // sin clasificar
  if (empleado.situacion !== "en_blanco") return empleado.situacion;
  // En blanco, pero desde cuándo. Sin fecha = siempre estuvo.
  if (!empleado.fecha_blanco) return "en_blanco";
  return String(fecha) >= String(empleado.fecha_blanco) ? "en_blanco" : "periodo_prueba";
}

// Horas de un día de asistencia, o null si no se puede saber.
function horasDelDia(a) {
  if (typeof a.horasTrabajadas === "function") return a.horasTrabajadas();
  if (!a.presente) return 0;
  if (!a.horario_ingreso || !a.horario_salida) return null;
  const min = (t) => {
    const [h, m] = String(t).split(":").map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
  };
  const e = min(a.horario_ingreso), s = min(a.horario_salida);
  if (e === null || s === null) return null;
  return Math.max(0, (s - e) / 60);
}

// Reparte las horas de un día entre normales, al 50% y al 100%.
// Las primeras `jornada_horas` son normales; lo que excede va al 50%, salvo el
// domingo, que va todo al 100%.
function repartirHoras(horas, fecha, p) {
  const jornada = Number(p.jornada_horas) || 8;
  const esDomingo = new Date(String(fecha) + "T12:00:00Z").getUTCDay() === 0;
  if (esDomingo) return { normales: 0, extra50: 0, extra100: horas };
  const normales = Math.min(horas, jornada);
  return { normales, extra50: Math.max(0, horas - jornada), extra100: 0 };
}

/**
 * Calcula la quincena.
 *
 * @param {Object[]} empleados   con relacion, situacion, categoria, etc.
 * @param {Object[]} asistencias del período, ya filtradas por obra
 * @param {Function} jornalDe    (categoria, fecha) → monto | null
 * @param {Object}   parametros  cargas_sociales_pct, jornada_horas, factores...
 * @returns {{ items, totales, advertencias }}
 */
export function calcularQuincena({ empleados, asistencias, jornalDe, parametros }) {
  const advertencias = [];
  const items = [];

  if (!parametros) {
    return {
      items: [],
      totales: vacios(),
      advertencias: ["No hay cargas sociales ni jornada cargadas para este período. Sin eso no se puede liquidar."],
    };
  }

  const pct = Number(parametros.cargas_sociales_pct) || 0;
  const jornadaHoras = Number(parametros.jornada_horas) || 8;
  const f50 = Number(parametros.factor_extra_50) || 1.5;
  const f100 = Number(parametros.factor_extra_100) || 2;
  const pagaDiaSinSalida = parametros.dia_sin_salida_paga_jornada !== false;

  if (pct === 0) {
    advertencias.push(
      "Las cargas sociales están en 0%. El costo de mano de obra va a quedar subestimado y el margen que muestre el sistema va a ser optimista."
    );
  }

  // Asistencias agrupadas por empleado.
  const porEmpleado = new Map();
  for (const a of asistencias) {
    if (!porEmpleado.has(a.empleado_id)) porEmpleado.set(a.empleado_id, []);
    porEmpleado.get(a.empleado_id).push(a);
  }

  const sinClasificar = [];

  for (const emp of empleados) {
    const dias = (porEmpleado.get(emp.id) || []).slice().sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    if (dias.length === 0) continue;

    // Sin relación o sin situación no se liquida: el sistema no adivina si
    // alguien está en blanco. Equivocarse acá es emitir mal un recibo.
    if (!emp.relacion || !emp.situacion) {
      sinClasificar.push(`${emp.apellido}, ${emp.nombre}`);
      continue;
    }

    const esSubcontratado = emp.relacion === "subcontratista";

    // ── Caso 4: del subcontratista y no está en blanco → no se liquida ──
    if (esSubcontratado && emp.situacion !== "en_blanco") {
      advertencias.push(
        `${emp.apellido}, ${emp.nombre} es del subcontratista${emp.subcontratista ? ` ${emp.subcontratista}` : ""} y no está en blanco en ${empresa.corto}: ` +
        `no se liquida acá, su costo va por el certificado del subcontratista.`
      );
      continue;
    }

    // ── Recorrer los días de asistencia ────────────────────────────────
    let diasTrabajados = 0, diasAusente = 0, diasARevisar = 0;
    let horasExtra50 = 0, horasExtra100 = 0;
    let importeJornales = 0, importeExtras = 0;
    let horasReales = 0;
    const situacionesVistas = new Set();
    const detalle = [];
    let faltaJornal = false;

    for (const a of dias) {
      if (!a.presente) { diasAusente++; continue; }

      const sit = situacionEn(emp, a.fecha);
      situacionesVistas.add(sit);

      const jornal = jornalDe(emp.categoria, a.fecha);
      if (jornal === null || jornal === undefined) {
        faltaJornal = true;
        detalle.push({ fecha: a.fecha, estado: "sin jornal" });
        continue;
      }

      let horas = horasDelDia(a);
      let revisar = false;
      if (horas === null) {
        // Presente sin hora de salida. Según lo configurado: se paga la
        // jornada normal y se avisa, o el día queda a revisar sin liquidar.
        if (!pagaDiaSinSalida) {
          diasARevisar++;
          detalle.push({ fecha: a.fecha, estado: "sin hora de salida, no liquidado" });
          continue;
        }
        horas = jornadaHoras;
        revisar = true;
        diasARevisar++;
      }

      horasReales += horas;
      diasTrabajados++;

      const valorHora = Number(jornal) / jornadaHoras;
      const r = repartirHoras(horas, a.fecha, { jornada_horas: jornadaHoras });
      horasExtra50 += r.extra50;
      horasExtra100 += r.extra100;

      const pagoNormales = valorHora * r.normales;
      const pagoExtras = valorHora * (r.extra50 * f50 + r.extra100 * f100);
      importeJornales += pagoNormales;
      importeExtras += pagoExtras;

      detalle.push({
        fecha: a.fecha,
        horas: redondear(horas),
        extra50: redondear(r.extra50),
        extra100: redondear(r.extra100),
        situacion: sit,
        jornal: Number(jornal),
        importe: redondear(pagoNormales + pagoExtras),
        ...(revisar ? { estado: "sin hora de salida, se pagó la jornada" } : {}),
      });
    }

    if (faltaJornal) {
      advertencias.push(
        `Falta el jornal de "${emp.categoria}" para algún día de ${emp.apellido}, ${emp.nombre}. Esos días no se liquidaron.`
      );
    }
    if (diasTrabajados === 0) continue;

    const situacion = situacionesVistas.size > 1 ? "mixta" : [...situacionesVistas][0];

    // ── El cálculo, según la población ─────────────────────────────────
    let bruto, cargas, brutoEmpresa, brutoSubcontratista, costoObra, generaRecibo, horasPactadas = null;

    if (esSubcontratado) {
      // Caso 3. El bruto que se le registra NO sale de la asistencia: sale de
      // las horas pactadas. Las cargas sobre eso las paga MDF, y es lo único
      // que le suma a la obra.
      horasPactadas = Number(emp.horas_pactadas_quincena) || 0;
      if (horasPactadas <= 0) {
        advertencias.push(
          `${emp.apellido}, ${emp.nombre} es del subcontratista y está en blanco en ${empresa.corto}, pero no tiene horas pactadas ` +
          `cargadas. Sin ese dato no se pueden calcular las cargas que paga ${empresa.corto}.`
        );
        continue;
      }
      // Se valoriza con el jornal de su categoría al final del período.
      const jornalRef = jornalDe(emp.categoria, dias[dias.length - 1].fecha);
      if (jornalRef === null || jornalRef === undefined) {
        advertencias.push(`Falta el jornal de "${emp.categoria}" para liquidar a ${emp.apellido}, ${emp.nombre}.`);
        continue;
      }
      bruto = redondear((Number(jornalRef) / jornadaHoras) * horasPactadas);
      cargas = redondear(bruto * pct / 100);
      brutoEmpresa = 0;                    // el sueldo lo paga el subcontratista
      brutoSubcontratista = bruto;
      costoObra = cargas;                  // ← a la obra solo le entran las cargas
      generaRecibo = true;
    } else {
      // Casos 1 y 2. El bruto sale de las horas realmente trabajadas.
      bruto = redondear(importeJornales + importeExtras);
      // Las cargas solo por los días en blanco. Si la quincena es mixta, se
      // prorratea por lo que se pagó en cada situación.
      const brutoEnBlanco = situacion === "mixta"
        ? detalle.filter((d) => d.situacion === "en_blanco").reduce((s, d) => s + (d.importe || 0), 0)
        : (situacion === "en_blanco" ? bruto : 0);
      cargas = redondear(brutoEnBlanco * pct / 100);
      brutoEmpresa = bruto;
      brutoSubcontratista = 0;
      costoObra = redondear(bruto + cargas);
      generaRecibo = situacion === "en_blanco" || situacion === "mixta";
    }

    items.push({
      empleado_id: emp.id,
      empleado: `${emp.apellido}, ${emp.nombre}`,
      categoria: emp.categoria,
      relacion: emp.relacion,
      situacion,
      subcontratista: emp.subcontratista || null,
      horas_pactadas: horasPactadas,
      jornal_aplicado: redondear(jornalDe(emp.categoria, dias[dias.length - 1].fecha) || 0),
      dias_trabajados: redondear(diasTrabajados),
      dias_ausente: diasAusente,
      dias_a_revisar: diasARevisar,
      horas_reales: redondear(horasReales),
      horas_extra_50: redondear(horasExtra50),
      horas_extra_100: redondear(horasExtra100),
      importe_jornales: redondear(importeJornales),
      importe_extras: redondear(importeExtras),
      bruto,
      cargas,
      bruto_a_cargo_empresa: brutoEmpresa,
      bruto_a_cargo_subcontratista: brutoSubcontratista,
      costo_obra: costoObra,
      genera_recibo: generaRecibo,
      total: redondear(bruto + cargas),
      detalle,
    });
  }

  if (sinClasificar.length > 0) {
    const una = sinClasificar.length === 1;
    advertencias.unshift(
      una
        ? `Falta decir de quién depende y cómo está registrada esta persona, así que no se liquidó: ${sinClasificar[0]}.`
        : `Falta decir de quién dependen y cómo están registradas estas ${sinClasificar.length} personas, así que no se liquidaron: ${sinClasificar.join("; ")}.`
    );
  }

  return { items, totales: sumar(items), advertencias };
}

function vacios() {
  return {
    total_bruto: 0, total_cargas: 0, total_bruto_subcontratado: 0,
    total: 0, cantidad_recibos: 0, cantidad_personas: 0,
  };
}

function sumar(items) {
  const t = vacios();
  for (const i of items) {
    t.total_bruto += i.bruto_a_cargo_empresa;
    t.total_cargas += i.cargas;
    t.total_bruto_subcontratado += i.bruto_a_cargo_subcontratista;
    t.total += i.costo_obra;
    if (i.genera_recibo) t.cantidad_recibos++;
    t.cantidad_personas++;
  }
  for (const k of ["total_bruto", "total_cargas", "total_bruto_subcontratado", "total"]) {
    t[k] = redondear(t[k]);
  }
  return t;
}

// El nombre de la persona, venga como venga.
//
// Los renglones recién calculados traen `empleado` como texto; los que se
// releen de la base lo traen como el objeto de la asociación. La nómina se arma
// en los dos casos, así que acá se normaliza en vez de tener dos caminos.
function nombreDe(item) {
  const e = item.empleado;
  if (typeof e === "string") return e;
  if (e && typeof e === "object") return `${e.apellido || ""}, ${e.nombre || ""}`.trim().replace(/^,\s*/, "");
  return "(sin nombre)";
}

// La nómina: quiénes generan recibo de sueldo. NO coincide con la lista de
// gente cuyo sueldo paga MDF, y esa es justamente la razón de que exista.
export function nominaDe(items) {
  return (items || [])
    .filter((i) => i.genera_recibo)
    .map((i) => ({
      empleado_id: i.empleado_id,
      empleado: nombreDe(i),
      categoria: i.categoria,
      relacion: i.relacion,
      subcontratista: i.subcontratista,
      // Por qué se le hace el recibo: por horas reales o por horas pactadas.
      base: i.relacion === "subcontratista" ? "horas pactadas" : "horas trabajadas",
      horas: i.relacion === "subcontratista" ? i.horas_pactadas : i.horas_reales,
      bruto: i.bruto,
      cargas: i.cargas,
      paga_el_sueldo: i.relacion === "subcontratista" ? (i.subcontratista || "el subcontratista") : empresa.corto,
    }));
}
