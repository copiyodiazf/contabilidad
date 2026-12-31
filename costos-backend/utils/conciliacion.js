// Motor de conciliación: dado un movimiento del banco, propone contra qué
// cheque, gasto, movimiento de socio, inversión, cobro… del sistema se engancha.
//
// DECISIÓN IMPORTANTE: acá no interviene la IA. Enganchar cada renglón del
// banco con su registro es aritmética exacta —importe, fecha, número, CUIT— y
// tiene que ser reproducible y auditable. Si un movimiento se enganchó mal, la
// contadora tiene que poder ver POR QUÉ, y "lo dijo el modelo" no es una
// respuesta.
//
// Nada se aplica solo: el sistema propone, la persona confirma.
//
// Este archivo no toca la base: recibe los candidatos ya leídos y devuelve
// propuestas. Así se prueba sin levantar nada.

import { esCuit } from "./validacion.js";
import { NOMBRE_CATEGORIA } from "../models/RubroFlujo.js";

// ── Normalización de texto ───────────────────────────────────────────────
// Los bancos escriben TODO EN MAYÚSCULAS, sin acentos y con abreviaturas.
export function normalizar(texto) {
  return String(texto || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")   // saca los acentos
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

// Tiradas de dígitos de 4 o más: números de cheque, de operación, de factura.
// Menos de 4 dígitos genera demasiados falsos positivos (fechas, importes).
export function numerosEn(texto) {
  return normalizar(texto).match(/\d{4,}/g) || [];
}

// Días entre dos fechas ISO (positivo o negativo no importa: se usa el valor
// absoluto). Se comparan como fechas puras, sin hora ni zona horaria.
export function diasEntre(a, b) {
  if (!a || !b) return null;
  const d1 = new Date(String(a).slice(0, 10) + "T00:00:00Z");
  const d2 = new Date(String(b).slice(0, 10) + "T00:00:00Z");
  if (isNaN(d1) || isNaN(d2)) return null;
  return Math.round(Math.abs(d2 - d1) / 86400000);
}

// Dos importes son "el mismo" si difieren en menos de un centavo.
export const MISMO_IMPORTE = 0.01;
// Unos centavos de diferencia (menos de $1) también se proponen, y pueden salir
// en confianza alta: el motivo dice cuánto difieren, para corregirlo. Lo pidió
// un socio (05/11/2026): en octubre de Falube, Pinturería La Torre ($143.716,87 en
// el banco, $143.716,88 cargado), Parrot (,00 contra ,02) y el cheque 16645223
// ($653.868,00 debitado, $653.868,37 cargado) quedaban sin propuesta. Antes se
// exigía el importe exacto. Si hay uno exacto, gana el exacto.
export const TOLERANCIA_CENTAVOS = 1;
export function mismoImporte(a, b) {
  return Math.abs(Math.abs(Number(a) || 0) - Math.abs(Number(b) || 0)) < MISMO_IMPORTE;
}
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// ── Quién cobra o quién paga, según el banco ─────────────────────────────
// El BSE trae el CUIT y el nombre de la otra punta:
//   transferencias: "IDyC-Cl.Rec.:MUNDO HERRAJE SRL · Identif.:20123456786"
//                   (Cl.Orig. si la transferencia entró)
//   DEBIN:          "CUIT V: 20123456786" (a quién le pagamos) o "CUIT C:" (quién
//                   nos pagó, con su nombre después del CONCEPTO)
// El nombre viene cortado ("CLAUDIA PATRICIA NAVAR"): por eso el CUIT vale más.
export function contraparteDe(descripcion, { esDebito = true } = {}) {
  const t = String(descripcion || "");
  let cuit = null;
  const etiquetados = [...t.matchAll(/(?:Identif\.?|CUIT\s*([VC])?|CUIL)\s*:?\s*(\d{2}-?\d{8}-?\d)\b/gi)]
    .map((m) => ({ lado: (m[1] || "").toUpperCase(), cuit: m[2].replace(/\D/g, "") }))
    .filter((x) => esCuit(x.cuit));
  // En un DEBIN, el CUIT que importa es el del vendedor si salió plata y el del comprador si entró.
  const preferido = etiquetados.find((x) => x.lado === (esDebito ? "V" : "C")) || etiquetados.find((x) => !x.lado) || etiquetados[0];
  if (preferido) cuit = preferido.cuit;
  // El Galicia trae el CUIT en su propia columna (el lector la suma a la
  // descripción) y el CSV del BSE lo escribe suelto ("DEBIN MDF OBRAS CI
  // 20123456786 ..."): un número de 11 cifras que es un CUIT válido también vale.
  if (!cuit) cuit = [...t.matchAll(/\b((?:20|23|24|27|30|33|34)\d{9})\b/g)].map((m) => m[1]).find((x) => esCuit(x)) || null;
  let nombre = (t.match(/Cl\.(?:Rec|Orig)\.:\s*([^·]+?)\s*(?:·|Identif|$)/i) || [])[1] || null;
  // DEBIN que entró: el nombre de quien paga va después del concepto.
  if (!nombre && !esDebito) nombre = (t.match(/CONCEPTO:\s*\w+\s*·\s*([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ ,.']+?)\s*(?:Canal|·|-|$)/i) || [])[1] || null;
  // Sin esas marcas, un pedazo que es solo un nombre: el Excel que arma la
  // contadora de MDF trae nada más a quién se le pagó ("Rodrigo Esteban Diaz"),
  // y el del Galicia lo pone entre las leyendas ("Trf Inmed Proveed · Galvan,ramon
  // un tercero · 20123456786"). Antes no se lo tomaba y en octubre los cuatro
  // sueldos de $400.000 del 02/10 se proponían cruzados.
  // Solo si la descripción no trae campos rotulados ("CUIT V:", "Cl.Rec.:"): en un
  // DEBIN del BSE el nombre que aparece suelto es el del que paga, o sea la
  // empresa ("BENTANCOR FELIX PABLO" en los de Falube), no el de quien cobró.
  let deDescripcion = false;
  if (!nombre && !/:/.test(t)) {
    nombre = t.split("·").map((s) => s.trim()).find(pareceNombre) || null;
    deDescripcion = !!nombre;
  }
  return { cuit, nombre: nombre ? nombre.trim() : null, ...(deDescripcion ? { de_descripcion: true } : {}) };
}
// Lo que escribe el banco y no es el nombre de nadie.
const NO_ES_NOMBRE = /\b(TRANSF\w*|TRF|DEBIN|CHEQUES?|CHQ|ECHEQ|DEPOSITO|PAGO|PAGADOR|IMP|IMPUESTOS?|COMISION\w*|COMIS|IVA|PERCEP\w*|DEB|DEBITOS?|CREDITOS?|AUTOM\w*|PLAZO|FIJO|RESCATES?|VEP|AFIP|EXTRAC\w*|INTERES\w*|SERV|SERVICIOS?|PROVEED\w*|INMED|VARIOS|CONSTITUCION|CANAL|CAMARA|CLEARING|SALDO|AJUSTE|REVERSA|DEVOLUCION|ANULACION|ACREDITACION|CUENTA|CTA)\b/;
function pareceNombre(s) {
  const t = normalizar(s);
  if (!t || /\d/.test(t) || NO_ES_NOMBRE.test(t)) return false;
  if (!/^[A-ZÑ ,.'()&-]+$/.test(t)) return false;
  const n = t.replace(/[^A-ZÑ ]/g, " ").split(" ").filter((w) => w.length >= 2).length;
  return n >= 2 && n <= 8;
}

// ¿El nombre que trae el banco es el del registro? Por palabras, en cualquier
// orden ("NAVARRO CLAUDIA PATRICIA" contra "CLAUDIA PATRICIA NAVAR"), y la
// última palabra del banco puede venir cortada. Todas las palabras del nombre
// más corto tienen que estar en el otro: con dos que coincidan no alcanza,
// porque en la familia "DIAZ FIGUEROA" son varios (un socio Alejandro y un socio
// Daniel) y uno se hubiera propuesto por el otro.
// "CLASE" no cuenta y el plural tampoco: los fondos se llaman distinto en el
// banco y en el sistema ("FIMA RENTA EN PESOS" y "RENTA EN PESO CLASE A", MDF,
// octubre de 2026), y $ 45 M de suscripciones quedaban para revisar.
const PALABRAS_VACIAS = new Set(["SRL", "SA", "SAS", "S.A.", "S.R.L.", "DE", "DEL", "LA", "LOS", "LAS", "Y", "E", "HIJOS", "CIA", "CLASE"]);
const palabras = (s) => normalizar(s).replace(/[^A-Z0-9 ]/g, " ").split(" ").filter((w) => w.length >= 3 && !PALABRAS_VACIAS.has(w));
const singular = (w) => w.replace(/S$/, "");
export function nombresParecidos(delBanco, delSistema) {
  const a = palabras(delBanco), b = palabras(delSistema);
  if (!a.length || !b.length) return false;
  const coincide = (w, i) => b.some((x) => x === w || (w.length >= 4 && x.length >= 4 && singular(w) === singular(x))
    || (i === a.length - 1 && w.length >= 4 && x.startsWith(w)) || (x.length >= 5 && w.startsWith(x)));
  const iguales = a.filter((w, i) => coincide(w, i)).length;
  if (iguales === 1 && (a.length === 1 || b.length === 1)) return a.some((w) => w.length >= 6 && b.includes(w));
  return iguales >= 2 && iguales >= Math.min(a.length, b.length);
}

// Los nombres que hay dentro de un texto escrito a mano. En febrero de Falube el
// proveedor vino de la planilla con la obra o el concepto pegado ("roldan
// carlos-icaño", "aranda roxana(aranda hector)", "bucci mario-estacionamiento")
// y los préstamos a la UTE y a MDF tienen a la persona solo en el concepto. Por
// la palabra de más, "ROLDAN CARLOS RICARDO" no se reconocía, y quedaron 134
// renglones para verificar, contra 24 en enero (31/12/2026). Un pedazo de una
// sola palabra no cuenta: "gonzalez" son varios.
const CUIT_ESCRITO = /\b\d{2}[- ]?\d{8}[- ]?\d\b/g;
export function nombresEn(texto) {
  const t = String(texto || "").trim();
  if (!t) return [];
  const pedazos = t.replace(CUIT_ESCRITO, " ").split(/[-–—·()/;:]+/).map((s) => s.replace(/\bcuit\b/gi, " ").replace(/\s+/g, " ").trim())
    .filter((s) => !/\d/.test(s) && palabras(s).length >= 2);
  return [...new Set([t, ...pedazos])];
}
// El CUIT escrito adentro del texto ("cuit 20-12345678-6-coronel silvio").
export const cuitsEn = (texto) => [...new Set((String(texto || "").match(CUIT_ESCRITO) || []).map((x) => x.replace(/\D/g, "")).filter((x) => esCuit(x)))];
// De dónde sale el nombre: el proveedor de un gasto o el concepto de un préstamo.
const textoConNombre = (x) => x.proveedor || x.concepto || "";

// El CUIT de quien cobra, cuando el gasto no lo guarda. En un DEBIN del BSE el
// banco trae el CUIT del que cobró y el nombre que aparece es el de la empresa,
// así que sin el CUIT los doce anticipos de $100.000 del 16/10 de Falube eran
// doce iguales sin forma de saber cuál era cuál. Se toma la persona cuyo nombre
// es el del gasto (con la regla de nombres de arriba); si se parecen dos con
// CUIT distinto, no se adivina. `personas`: [{ nombre, apellido?, cuit }].
// Si el CUIT está escrito en el propio texto, es ese. Si el texto nombra a dos
// personas (una cobra por la otra), valen los CUIT de las dos (`cuits_conocidos`).
export function conCuitDeEmpleados(gastos, personas = []) {
  const conCuit = (personas || []).map((e) => ({ nombre: `${e.apellido || ""} ${e.nombre || ""}`.trim(), cuit: String(e.cuit || "").replace(/\D/g, "") }))
    .filter((e) => e.cuit.length === 11 && e.nombre);
  const deNombre = new Map();
  const cuitDe = (n) => {
    if (!deNombre.has(n)) {
      const cuits = new Set(conCuit.filter((e) => nombresParecidos(n, e.nombre)).map((e) => e.cuit));
      deNombre.set(n, cuits.size === 1 ? [...cuits][0] : null);
    }
    return deNombre.get(n);
  };
  return (gastos || []).map((g) => {
    const texto = textoConNombre(g);
    if (String(g.cuit || "").replace(/\D/g, "").length === 11 || !texto) return g;
    const escritos = cuitsEn(texto);
    const cuits = escritos.length ? escritos : [...new Set(nombresEn(texto).map(cuitDe).filter(Boolean))];
    if (!cuits.length) return g;
    return { ...g, cuits_conocidos: cuits, ...(cuits.length === 1 ? { cuit_conocido: cuits[0] } : {}) };
  });
}

// Las personas de las que se sabe el CUIT, de tres lados (pedido de un socio,
// 18/11/2026: en Falube la mitad de lo que había que revisar eran pagos a
// obreros que no estaban en Empleados):
//   - el legajo de Empleados;
//   - los gastos que sí se cargaron con CUIT (el de la misma persona cargado sin él lo toma);
//   - lo ya conciliado: el DEBIN a tal CUIT que se enganchó con el gasto de tal
//     persona dice que ese CUIT es suyo. Así el sistema aprende mes a mes;
//   - las transferencias, que traen el nombre y el CUIT juntos (31/12/2026): sirven
//     para los DEBIN a la misma persona, que traen solo el CUIT.
// `conciliados`: [{ descripcion, proveedor }] (un movimiento enganchado a un solo gasto).
// `transferencias`: las descripciones del banco.
export function personasConocidas({ empleados = [], gastosConCuit = [], conciliados = [], transferencias = [] } = {}) {
  const lista = [];
  for (const e of empleados) lista.push({ nombre: `${e.apellido || ""} ${e.nombre || ""}`.trim(), cuit: e.cuit });
  for (const g of gastosConCuit) lista.push({ nombre: g.proveedor, cuit: g.cuit });
  for (const c of conciliados) {
    const cuit = contraparteDe(c.descripcion).cuit;
    // Si el texto nombra a dos, no se sabe de cuál de los dos es el CUIT.
    const nombres = nombresEn(c.proveedor).slice(1);
    if (cuit && c.proveedor) lista.push({ nombre: nombres.length === 1 ? nombres[0] : c.proveedor, cuit });
  }
  for (const d of transferencias) {
    const cp = contraparteDe(d);
    if (cp.cuit && cp.nombre && !cp.de_descripcion) lista.push({ nombre: cp.nombre, cuit: cp.cuit });
  }
  const vistos = new Set();
  return lista.map((p) => ({ nombre: String(p.nombre || "").trim(), cuit: String(p.cuit || "").replace(/\D/g, "") }))
    .filter((p) => p.nombre && esCuit(p.cuit) && !vistos.has(`${normalizar(p.nombre)}|${p.cuit}`) && vistos.add(`${normalizar(p.nombre)}|${p.cuit}`));
}

// ── Puntajes ─────────────────────────────────────────────────────────────
// El importe (exacto, o a centavos) es requisito, no puntaje: sin eso no hay
// propuesta. Lo que sigue decide cuánta confianza merece la propuesta.
const PUNTOS = {
  numeroEnDescripcion: 50,  // el N° del cheque o de la factura figura en el extracto: casi seguro
  cuit: 50,                 // el CUIT de quien cobra es el del registro: casi seguro
  mismoDia: 30,
  hasta3Dias: 22,
  hasta10Dias: 14,
  hasta30Dias: 6,
  beneficiario: 12,
  banco: 8,
  // Con la fecha hasta 3 días llega a alta: con la regla de nombres de arriba,
  // que no se conforma con dos palabras en común, es tan seguro como el CUIT.
  // Antes valía 30 y pedía el mismo día: la transferencia de $ 749.993,97 a Vega
  // Metales, un día después de su factura, quedaba para revisar (MDF, octubre).
  nombre: 38,
  // Varios gastos del mismo concepto y fecha que suman el débito al centavo, el
  // mismo día: el VEP del F.931 de dos obras. Con el CUIT de otro, no (abajo).
  mismoConcepto: 30,
  unicoIngreso: 30,         // un solo registro de ese importe: el mismo día si salió plata, a ≤ 3 días si entró
  chequeDepositadoDespues: 15, // un cheque con su número, debitado hasta 150 días después de su fecha
  parDeCertificado: 40,     // dos créditos que son el cobro y la devolución del fondo de reparo de un certificado
  centavos: 5,              // se resta: difiere en centavos (TOLERANCIA_CENTAVOS)
};

export const UMBRAL_ALTA = 60;
export const UMBRAL_MEDIA = 30;
// Más allá de estos días, el CUIT o el nombre no alcanzan para estar seguros:
// solo el número del cheque o de la factura. Un sueldo se repite todos los
// meses por el mismo importe y a la misma persona: en febrero de Falube 12
// transferencias (la de $ 400.000 a Noblega del 05/02) salían al 100 % contra el
// sueldo cargado en marzo o en abril, porque el de febrero no tenía la misma
// cifra (31/12/2026). Queda como "para verificar", por debajo de lo que coincide
// en importe y fecha del mismo día.
export const DIAS_SEGUROS = 10;
// Partir un pago entre obras deja centavos de diferencia (el F.931 de
// septiembre: $5.986.378,88 en el banco y $5.986.378,84 sumando las cuatro
// obras). Solo para varios gastos que suman un débito, y se avisa.
export const TOLERANCIA_REPARTO = 1;

export function confianzaDe(puntos) {
  if (puntos >= UMBRAL_ALTA) return "alta";
  if (puntos >= UMBRAL_MEDIA) return "media";
  return "baja";
}

// La coincidencia en porcentaje, para leerla de un vistazo (pedido de un socio,
// 18/11/2026). Sale de los mismos puntos que deciden la confianza:
//   solo el importe ............................ 40 %
//   importe y fecha del mismo día .............. 63 %
//   el nombre, a 3 días o menos ................ 85 %  ← desde acá es segura
//   el nombre (o es el único) y el mismo día ... 85-91 %
//   y además el CUIT o el número de cheque ..... 100 %
//   el CUIT o el nombre, a más de 10 días ...... 62 % a lo sumo (DIAS_SEGUROS)
// Si hay varios igual de parecidos, se reparte entre ellos: dos iguales, la mitad cada uno.
export function coincidenciaDe(puntos, iguales = 1) {
  const p = Math.max(5, Math.min(100, Math.round(40 + 0.75 * (Number(puntos) || 0))));
  return Math.max(5, Math.round(p / Math.max(1, iguales)));
}

function puntosPorFecha(dias) {
  if (dias === null) return { puntos: 0, motivo: null };
  if (dias === 0) return { puntos: PUNTOS.mismoDia, motivo: "la fecha coincide exactamente" };
  if (dias <= 3) return { puntos: PUNTOS.hasta3Dias, motivo: `${dias} día(s) de diferencia` };
  if (dias <= 10) return { puntos: PUNTOS.hasta10Dias, motivo: `${dias} días de diferencia` };
  if (dias <= 30) return { puntos: PUNTOS.hasta30Dias, motivo: `${dias} días de diferencia` };
  return { puntos: 0, motivo: `${dias} días de diferencia (mucho)` };
}

// ── Gastos que cobra el banco ────────────────────────────────────────────
// El impuesto a los débitos y créditos, las comisiones, el IVA de las
// comisiones: los cobra el banco solo. No se proponen uno por uno contra un
// gasto del mismo importe (uno de $6.000 de limpieza no es la comisión de
// $6.000): van en el lote del banco, por el total del mes de cada concepto
// (utils/gastosBancariosExtracto.js). En orden: la primera que coincide gana.
// La percepción va antes que el IVA ("PERCEPCION IVA"), y el IVA antes que las
// comisiones ("IVA S/COMISION").
export const BANCARIOS = "IMPUESTOS Y COMISIONES BANCARIAS";
export const REGLAS_BANCARIAS = [
  { re: /SIRCREB|INGRESOS BRUTOS|IIBB/, etiqueta: "Ingresos brutos (SIRCREB)", rubro: "IMPUESTOS PROVINCIALES", conceptos: ["retenciones y percepciones"] },
  { re: /PERCEP|RETENC/, etiqueta: "Percepción de IVA", rubro: BANCARIOS, conceptos: ["percepciones de iva", "percepcion"] },
  { re: /25\.?413|IMP(UESTO)?\.?\s*(LEY\s*)?(AL\s*|A LOS\s*|S\/\s*)?(CRED|DEB)/, etiqueta: "Impuesto a los débitos y créditos", rubro: BANCARIOS, ley: true },
  // Al principio de la palabra: "SELLOS", "SELLADO". Suelto, "SELL" estaba en
  // "Gissella", y una transferencia a Carola Gissella Abdulajad salía como sellado.
  { re: /\bSELL(O|ADO)/, etiqueta: "Impuesto de sellos", rubro: BANCARIOS, conceptos: ["sellado"] },
  { re: /ADEL(ANTO)?\.? ?(DE )?F(ON)?DOS|INT\.? S\/ ?ADEL/, etiqueta: "Intereses sobre adelanto de fondos", rubro: BANCARIOS, conceptos: ["intereses sobre adelanto", "intereses"] },
  { re: /INTERES/, etiqueta: "Intereses", rubro: BANCARIOS, conceptos: ["intereses sobre saldos deudores", "intereses"] },
  { re: /MULTA/, etiqueta: "Multa BCRA", rubro: BANCARIOS, conceptos: ["multa"] },
  // "I.V.A. Automático-" es como lo escribe el BSE.
  { re: /\bIVA\b|\bI\.V\.A\.?/, etiqueta: "IVA de comisiones", rubro: BANCARIOS, conceptos: ["=iva"] },
  { re: /RECHAZ|SIN FONDO/, etiqueta: "Comisión por cheque rechazado", rubro: BANCARIOS, conceptos: ["cheque rechazado"] },
  { re: /CHEQUERA/, etiqueta: "Comisión por chequera", rubro: BANCARIOS, conceptos: ["chequera", "comision por cheque"] },
  { re: /COMIS.*EXTRAC|EXTRAC.*COMIS/, etiqueta: "Comisión por extracción en efectivo", rubro: BANCARIOS, conceptos: ["extraccion"] },
  { re: /COMIS.*TRANSF|TRANSF.*COMIS/, etiqueta: "Comisión por transferencias", rubro: BANCARIOS, conceptos: ["transferencias"] },
  { re: /MANTENIMIENTO|PAQUETE|SERVICIO DE CUENTA|COMIS.*CUENTA/, etiqueta: "Mantenimiento de cuenta", rubro: BANCARIOS, conceptos: ["mantenimiento de cuenta", "mantenimiento"] },
  { re: /COMISI[OÓ]N|COMIS\.|COMIS\b|GASTOS ADMINIST|CARGO/, etiqueta: "Comisión bancaria", rubro: BANCARIOS, conceptos: ["comision banca empresa", "comision"] },
];

/** ¿Es un gasto del banco? Devuelve la regla (con su etiqueta) o null. */
export function reglaBancaria(descripcion) {
  const texto = normalizar(descripcion);
  // Lo que se le paga a alguien no es un gasto del banco aunque diga "comisión"
  // o "IVA" en el concepto (un DEBIN, una transferencia, un VEP).
  // Salvo que empiece diciendo que es una comisión: el Galicia cobra la
  // "Comision Cheque Pagado Por Clearing", que no es el pago de un cheque.
  // El Galicia abrevia la transferencia: "Trf Inmed Proveed".
  if (!/^COMIS/.test(texto) && /TRANSFERENCIA|\bTRF\b|DEBIN|PAGO DE CHEQUE|CHEQUE PAGADO|VEP|PAGO DE IMPUESTO|DEBITO DIRECTO|TRANSF\. INTERNA/.test(texto)) return null;
  for (const r of REGLAS_BANCARIAS) {
    if (!r.re.test(texto)) continue;
    // Impuesto ley 25.413: débito o crédito según lo que diga el extracto. El
    // Galicia abrevia "Imp. Cre. Ley 25413": antes salía como débitos.
    if (r.ley) {
      const credito = /CRED|\bCRE\b/.test(texto) && !/DEB/.test(texto);
      return { ...r, clave: credito ? "creditos" : "debitos", conceptos: credito ? ["creditos"] : ["debitos"] };
    }
    return { ...r, clave: r.etiqueta };
  }
  return null;
}

export function detectarGastoBancario(descripcion) {
  const r = reglaBancaria(descripcion);
  return r ? (r.ley ? `Impuesto a los ${r.clave === "creditos" ? "créditos" : "débitos"} (ley 25.413)` : r.etiqueta) : null;
}

// ── Cada tipo de destino, en el mismo idioma ─────────────────────────────
// Para cada tipo: de qué lista sale, si es para débitos o créditos, cuánto
// vale, de qué fecha es, a nombre de quién, y cómo se lo muestra.
const fmt = (n) => Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const TEXTO_SOCIO = { retiro: "Retiro de", reintegro: "Reintegro a", aporte: "Préstamo de" };
// Dónde está cargado un gasto: su categoría, su rubro y su número. Antes todo lo de
// la oficina decía "Gasto administrativo", también el combustible, y la contadora de
// Falube creyó que al confirmarlo se lo cambiaba de rubro (29/12/2026). Va aparte de
// la etiqueta: con el número adentro, dos registros gemelos dejarían de serlo.
const dondeEsta = (g, lado) => {
  const rubro = g.rubroFlujo?.nombre || g.rubro_nombre;
  const categoria = NOMBRE_CATEGORIA[g.rubroFlujo?.categoria || g.rubro_categoria];
  return [[categoria, rubro].filter(Boolean).join(" → ") || "Sin rubro", g.id ? `Gasto ${g.id} (${lado})` : null].filter(Boolean).join(" · ");
};
// Un gasto con cheques se engancha por sus cheques, y además por lo que se pagó
// por el banco aparte: `partes_banco` (utils/pagosPorBanco.js). Tiene que coincidir
// con FORMAS_CON_CHEQUES.
const conCheques = (g) => ["echeq", "cheque"].includes(g.forma_pago);
const porBanco = (g) => r2((g.partes_banco || []).reduce((s, p) => s + Number(p.importe), 0));
const fechaDeGasto = (g) => (g.partes_banco?.length === 1 ? g.partes_banco[0].fecha : g.fecha);
const valeGasto = (g) => !conCheques(g) || porBanco(g) > 0;
const TIPOS = [
  { tipo: "cheque", lista: "cheques", sentido: () => "debito", importe: (c) => c.importe, fecha: (c) => c.fecha_vencimiento,
    nombre: (c) => c.beneficiario, numero: (c) => c.numero,
    etiqueta: (c) => `Cheque N° ${c.numero}${c.banco ? ` — ${c.banco}` : ""}`, detalle: (c) => c.beneficiario || c.concepto || null,
    vale: (c) => !["anulado", "rechazado"].includes(String(c.estado || "").toLowerCase()) && c.origen !== "tercero" },
  { tipo: "gasto", lista: "gastos", sentido: () => "debito", importe: (g) => (conCheques(g) ? porBanco(g) : g.monto_total), fecha: fechaDeGasto,
    nombre: (g) => g.proveedor, otrosNombres: (g) => nombresEn(g.proveedor), cuit: (g) => g.cuit || g.cuit_conocido, factura: (g) => g.nro_comprobante,
    etiqueta: (g) => `Gasto de obra: ${g.descripcion}`, donde: (g) => dondeEsta(g, "obra"), detalle: (g) => [g.proveedor, g.obra?.nombre].filter(Boolean).join(" · ") || null,
    vale: valeGasto },
  { tipo: "gasto_admin", lista: "gastosAdmin", sentido: () => "debito", importe: (g) => (conCheques(g) ? porBanco(g) : g.monto), fecha: fechaDeGasto,
    nombre: (g) => g.proveedor, otrosNombres: (g) => nombresEn(g.proveedor), cuit: (g) => g.cuit || g.cuit_conocido, factura: (g) => g.nro_comprobante,
    etiqueta: (g) => `Gasto de oficina: ${g.descripcion}`, donde: (g) => dondeEsta(g, "oficina"), detalle: (g) => g.proveedor || null,
    vale: valeGasto },
  { tipo: "socio", lista: "socios", sentido: (m) => (m.tipo === "aporte" ? "credito" : "debito"), importe: (m) => m.importe, fecha: (m) => m.fecha,
    nombre: (m) => m.socio?.nombre, cuit: (m) => m.socio?.cuit,
    etiqueta: (m) => `${TEXTO_SOCIO[m.tipo] || "Socio:"} ${m.socio?.nombre || "socio"}`, detalle: (m) => m.descripcion || null,
    vale: (m) => ["retiro", "reintegro", "aporte"].includes(m.tipo) },
  // El nombre del fondo también cuenta: el 05/10 de MDF salieron dos de $20 M el
  // mismo día (FIMA Renta en Pesos y un plazo fijo) y el banco dice cuál es cuál.
  { tipo: "inversion", lista: "inversiones", sentido: () => "debito", importe: (i) => i.capital, fecha: (i) => i.fecha_confeccion,
    nombre: (i) => i.entidad, otrosNombres: (i) => [i.descripcion], etiqueta: (i) => `Inversión: ${i.descripcion}`, detalle: (i) => i.entidad || null },
  // Cada rescate (parcial o el último) es un crédito propio: dos rescates del mismo fondo en un mes son dos movimientos.
  { tipo: "rescate", lista: "rescates", sentido: () => "credito", importe: (r) => r.monto, fecha: (r) => r.fecha,
    nombre: (r) => r.inversion?.entidad, otrosNombres: (r) => [r.inversion?.descripcion],
    etiqueta: (r) => `Rescate${r.final ? "" : " parcial"} de inversión: ${r.inversion?.descripcion || ""}`,
    detalle: (r) => r.inversion?.entidad || null, vale: (r) => Number(r.monto) > 0 },
  { tipo: "cobro", lista: "cobros", sentido: () => "credito", importe: (c) => c.importe, fecha: (c) => c.fecha,
    nombre: (c) => c.pagador, etiqueta: (c) => `Cobro sin obra asignada${c.pagador ? ` (${c.pagador})` : ""}`, detalle: (c) => c.referencia || null },
  { tipo: "certificado", lista: "certificados", sentido: () => "credito", importe: (c) => c.monto, fecha: (c) => c.fecha_cobro,
    etiqueta: (c) => (c.tipo === "devolucion_fondo_reparo"
      ? `Fondo de reparo${c.numero ? ` del certificado N° ${c.numero}` : ""}`
      : `Certificado N° ${c.numero}`) + (c.obra?.nombre ? ` de ${c.obra.nombre}` : ""), detalle: (c) => c.obra?.nombre || null },
  { tipo: "anticipo", lista: "anticipos", sentido: () => "credito", importe: (a) => a.monto, fecha: (a) => a.fecha_cobro,
    etiqueta: (a) => `Anticipo${a.obra?.nombre ? ` de ${a.obra.nombre}` : ""}`, detalle: (a) => a.observaciones || null },
  { tipo: "fondos", lista: "fondos", sentido: (m) => (m.sentido === "entrada" ? "credito" : "debito"), importe: (m) => m.importe, fecha: (m) => m.fecha,
    nombre: (m) => m.contraparte, etiqueta: (m) => `${m.sentido === "entrada" ? "Entrada" : "Salida"}: ${m.descripcion}`, detalle: (m) => m.rubro?.nombre || m.contraparte || null },
  { tipo: "obligacion", lista: "obligaciones", sentido: (o) => (o.sentido === "debemos" ? "credito" : "debito"), importe: (o) => o.importe, fecha: (o) => o.fecha,
    nombre: (o) => o.cuenta?.nombre, otrosNombres: (o) => nombresEn(o.concepto), cuit: (o) => o.cuenta?.cuit,
    etiqueta: (o) => `${o.sentido === "debemos" ? "Préstamo de" : "Préstamo a"} ${o.cuenta?.nombre || "otra empresa"}`, detalle: (o) => o.concepto || null },
  { tipo: "cancelacion", lista: "cancelaciones", sentido: (c) => (c.sentido === "cobramos" ? "credito" : "debito"), importe: (c) => c.importe, fecha: (c) => c.fecha,
    nombre: (c) => c.cuenta?.nombre, cuit: (c) => c.cuenta?.cuit,
    etiqueta: (c) => `${c.sentido === "cobramos" ? "Devolución de" : "Devolución a"} ${c.cuenta?.nombre || "otra empresa"}`, detalle: (c) => c.observaciones || null },
  // La plata que se le da a la caja de un socio sale del banco, aunque no sea
  // gasto; la que devuelve, entra. El cheque de $ 20.000.000 del 14/08 de MDF fue
  // dos préstamos y $ 24.779 que quedaron en la caja de un socio, y esa parte no
  // tenía con qué engancharse (pedido de un socio, 21/12/2026).
  { tipo: "caja", lista: "cajas", sentido: (m) => (m.tipo === "devolucion" ? "credito" : "debito"), importe: (m) => m.importe, fecha: (m) => m.fecha,
    nombre: (m) => m.caja?.nombre,
    etiqueta: (m) => `${m.tipo === "devolucion" ? "Devolución de la" : "Entrega a la"} ${m.caja?.nombre || "caja del socio"}`,
    detalle: (m) => m.observaciones || m.referencia || null, vale: (m) => ["entrega", "devolucion"].includes(m.tipo) },
];
const POR_TIPO = Object.fromEntries(TIPOS.map((t) => [t.tipo, t]));
export const TIPOS_DESTINO = TIPOS.map((t) => t.tipo);

/** Lo que la pantalla y la hoja muestran de un destino, y lo que vale. */
export function describirDestino(tipo, c) {
  const d = POR_TIPO[tipo];
  if (!d || !c) return { etiqueta: tipo, detalle: null, importe: 0, fecha: null, sentido: null, vale: false };
  return {
    etiqueta: d.etiqueta(c), detalle: d.detalle?.(c) || null, donde: d.donde?.(c) || null, importe: r2(Math.abs(Number(d.importe(c)) || 0)),
    fecha: d.fecha(c) || null, sentido: d.sentido(c), vale: d.vale ? d.vale(c) : true,
  };
}
const clave = (tipo, id) => `${tipo}:${id}`;

// Cuánto queda por enganchar de un destino: lo que vale menos lo que ya tiene.
function libre(def, c, ocupados) {
  const ya = ocupados?.importes?.get(clave(def.tipo, c.id)) || 0;
  return r2(Math.abs(Number(def.importe(c)) || 0) - ya);
}
function usado(def, c, usados) {
  return usados?.claves?.has(clave(def.tipo, c.id));
}

// El banco debitó un cheque: lo dice la descripción, y no es una transferencia
// ni un DEBIN (que a veces nombran un cheque).
export function esDebitoDeCheque(movimiento) {
  const texto = normalizar(`${movimiento.descripcion || ""} ${movimiento.referencia || ""}`);
  return Number(movimiento.importe) < 0 && /CHEQUE|\bCHQ\b|ECHEQ|CAMARA|CLEARING/.test(texto) && !/TRANSF|DEBIN/.test(texto);
}

// Los números que pueden ser el del cheque, sin ceros adelante. Primero la
// referencia, que es donde lo ponen el Galicia y el BSE; la descripción del
// Galicia empieza con el código de la operación ("907317 - CHEQUE PAGADOR").
export function numerosDeCheque(movimiento) {
  const todos = [...numerosEn(movimiento.referencia || ""), ...numerosEn(movimiento.descripcion || "")];
  return [...new Set(todos.map((n) => n.replace(/^0+/, "")).filter((n) => n.length >= 4))];
}

// ── Propuesta para un movimiento ─────────────────────────────────────────
// Devuelve la mejor propuesta y las alternativas, siempre con el motivo
// escrito en castellano para que se pueda auditar a ojo.
//
// `movimiento`: { fecha, descripcion, referencia, importe }  (importe con signo)
// `candidatos`: { cheques, gastos, gastosAdmin, socios, inversiones, rescates, cobros,
//                 certificados, anticipos, fondos, obligaciones, cancelaciones }
// `usados`:     { claves: Set("tipo:id"), importes: Map("tipo:id" → enganchado) }
//               (también acepta el formato viejo { cheques:Set, gastos:Set, gastosAdmin:Set })
export function proponer(movimiento, candidatos = {}, usados = {}) {
  usados = normalizarUsados(usados);
  const importe = Number(movimiento.importe) || 0;
  const esDebito = importe < 0;
  const sentido = esDebito ? "debito" : "credito";
  const texto = normalizar(`${movimiento.descripcion || ""} ${movimiento.referencia || ""}`);
  // Para buscar un nombre adentro, sin los separadores de renglón: el Galicia
  // corta "CONSTITUCION PLAZO FIJO INV · EN CTA" y así no se encontraba el plazo fijo.
  const textoCorrido = texto.replace(/\s*·\s*/g, " ");
  const numeros = numerosEn(texto);
  const contraparte = contraparteDe(movimiento.descripcion, { esDebito });
  const gastoBancario = esDebito ? detectarGastoBancario(movimiento.descripcion) : null;

  // Lo que cobra el banco va en su lote, por el total del mes: no se propone suelto.
  if (gastoBancario) return { gasto_bancario: gastoBancario, es_ingreso: false, sugerencia: null, alternativas: [], contraparte };

  // El débito de un cheque solo puede ser un cheque, y una transferencia o un
  // DEBIN nunca lo es: en septiembre el cheque de $5 M de Isame (sin cargar)
  // se proponía contra un reintegro a un tercero del mismo importe.
  const esPagoDeCheque = esDebitoDeCheque(movimiento);
  const esOtroPago = /TRANSF|DEBIN|\bVEP\b|DEBITO DIRECTO|PAGO DE IMPUESTO|PAGO DE DEBITO/.test(texto);

  const propuestas = [];
  // Los que otro movimiento de este resumen se llevó sin estar seguro: siguen
  // compitiendo. Antes el último de cuatro débitos de $60.000 del mismo día
  // salía en alta "porque era el único registro", cuando era el que había
  // quedado después de repartir los otros tres a ojo (Galicia, 16/10/2026).
  const fantasmas = [];
  for (const def of TIPOS) {
    if (esPagoDeCheque && def.tipo !== "cheque") continue;
    for (let c of candidatos[def.lista] || []) {
      if (esOtroPago && def.tipo === "cheque" && !(numeros.includes(String(c.numero || "").replace(/^0+/, "")))) continue;
      if (def.sentido(c) !== sentido) continue;
      if (def.vale && !def.vale(c)) continue;
      const fantasma = usado(def, c, usados) && usados.dudosas.has(clave(def.tipo, c.id));
      if (usado(def, c, usados) && !fantasma) continue;
      let disponible = libre(def, c, usados);
      if (disponible <= 0.009) continue;
      // Un gasto con cheques y varias transferencias: cada una es un débito del banco.
      const parte = (c.partes_banco || []).length > 1 && c.partes_banco.find((p) => Math.abs(Number(p.importe) - Math.abs(importe)) < MISMO_IMPORTE);
      if (parte && Number(parte.importe) <= disponible + MISMO_IMPORTE) {
        c = { ...c, partes_banco: [parte] };
        disponible = r2(parte.importe);
      }
      const diferencia = r2(Math.abs(importe) - disponible);
      if (Math.abs(diferencia) >= TOLERANCIA_CENTAVOS) continue;
      const exacto = Math.abs(diferencia) < MISMO_IMPORTE;

      let puntos = exacto ? 0 : -PUNTOS.centavos;
      const motivos = [exacto ? "importe exacto"
        : `difieren $${fmt(Math.abs(diferencia))}: el banco dice $${fmt(Math.abs(importe))} y el sistema $${fmt(disponible)}`];
      if (def.numero) {
        const numero = String(def.numero(c) || "").replace(/^0+/, "");
        if (numero && (numeros.includes(numero) || texto.includes(numero))) {
          puntos += PUNTOS.numeroEnDescripcion;
          motivos.push(`el N° ${def.numero(c)} figura en el extracto`);
        }
      }
      if (def.factura) {
        const factura = String(def.factura(c) || "").replace(/\D/g, "");
        if (factura.length >= 4 && texto.includes(factura)) {
          puntos += PUNTOS.numeroEnDescripcion;
          motivos.push(`la factura ${def.factura(c)} figura en el extracto`);
        }
      }
      const cuits = [String(def.cuit?.(c) || "").replace(/\D/g, ""), ...(c.cuits_conocidos || [])];
      if (contraparte.cuit && cuits.includes(contraparte.cuit)) {
        puntos += PUNTOS.cuit;
        motivos.push(`el CUIT ${contraparte.cuit} es el de quien ${esDebito ? "cobró" : "pagó"}`);
      }
      // Se compara contra el vencimiento en los cheques: es la fecha en que el banco debita.
      const f = puntosPorFecha(diasEntre(movimiento.fecha, def.fecha(c)));
      puntos += f.puntos;
      if (f.motivo) motivos.push(f.motivo);
      // Un cheque se debita cuando el que lo cobra lo deposita: días o semanas
      // después de su fecha es lo normal (en septiembre, el 16566863 vencía el
      // 07/07 y se debitó el 07/09). Con el número en el extracto, no le baja la confianza.
      if (def.tipo === "cheque" && motivos.some((x) => x.startsWith("el N°"))) {
        const despues = (new Date(String(movimiento.fecha).slice(0, 10)) - new Date(String(def.fecha(c)).slice(0, 10))) / 86400000;
        if (despues >= -3 && despues <= 150 && f.puntos < PUNTOS.chequeDepositadoDespues) {
          puntos += PUNTOS.chequeDepositadoDespues - f.puntos;
          motivos.push("se debitó después de su fecha, como pasa cuando se deposita más tarde");
        }
      }
      const nombre = [def.nombre?.(c), ...(def.otrosNombres?.(c) || [])].find((n) => n && normalizar(n).length > 3
        && (textoCorrido.includes(normalizar(n)) || (contraparte.nombre && nombresParecidos(contraparte.nombre, n))
          // El fondo viene en un tramo de la descripción ("SUSCRIPCION FIMA · FIMA CAPITAL PLUS CL · Nro Operacion…"),
          // no como el nombre de quien cobra.
          || ((def.tipo === "inversion" || def.tipo === "rescate") && texto.split("·").some((s) => nombresParecidos(s, n)))));
      if (nombre) {
        puntos += def.tipo === "cheque" ? PUNTOS.beneficiario : PUNTOS.nombre;
        motivos.push(def.tipo === "cheque" ? `el beneficiario "${nombre}" aparece en la descripción` : `el nombre "${nombre}" es el que trae el banco`);
      }
      if (def.tipo === "cheque") {
        const banco = normalizar(c.banco);
        if (banco && banco.length > 3 && texto.includes(banco)) { puntos += PUNTOS.banco; motivos.push(`mismo banco (${c.banco})`); }
      }
      // Lejos en la fecha y sin un número que lo identifique, puede ser el del mes que viene.
      const dias = diasEntre(movimiento.fecha, def.fecha(c));
      if (dias !== null && dias > DIAS_SEGUROS && puntos >= UMBRAL_MEDIA && !motivos.some((x) => /figura en el extracto$/.test(x))) {
        puntos = UMBRAL_MEDIA - 1;
        motivos.push(`ojo: está cargado con fecha ${String(def.fecha(c)).slice(0, 10).split("-").reverse().join("/")}; puede ser el de otro mes`);
      }
      const p = {
        tipo: def.tipo, destino_id: c.id, etiqueta: def.etiqueta(c), detalle: def.detalle?.(c) || null, donde: def.donde?.(c) || null,
        importe: disponible, fecha: def.fecha(c), puntos, confianza: confianzaDe(puntos), motivo: motivos.join("; "),
        ...(exacto ? {} : { diferencia }),
      };
      if (!fantasma) propuestas.push(p);
      else if (exacto) fantasmas.push(p);
    }
  }
  // Con uno de importe exacto, los de centavos de diferencia no compiten: así
  // lo exacto se propone igual que antes (también el "único registro").
  if (propuestas.some((p) => p.diferencia === undefined)) {
    for (let i = propuestas.length - 1; i >= 0; i--) if (propuestas[i].diferencia !== undefined) propuestas.splice(i, 1);
  }

  // Si el banco trae el número de un cheque que está en el sistema, es ese y no
  // otro del mismo importe: antes, un cheque vencido hacía tiempo se llevaba el
  // débito de otro (el 16566864 se proponía para el débito del 16566863).
  if (esPagoDeCheque && propuestas.some((p) => p.tipo === "cheque" && /el N° .* figura en el extracto/.test(p.motivo))) {
    for (let i = propuestas.length - 1; i >= 0; i--) if (!/el N° .* figura en el extracto/.test(propuestas[i].motivo)) propuestas.splice(i, 1);
  }

  // UN solo registro de ese importe exacto en todas las fechas que se miran, y
  // del mismo día: es ese. Vale para lo que entra (hasta 3 días: entra poca
  // plata y por importes que no se repiten, como el cobro del Gobierno de
  // $170.086.843,86) y para lo que sale el mismo día (los sueldos y las
  // quincenas de septiembre: 53 quedaban en "media" con el importe y la fecha
  // justos). Si hay dos del mismo importe, no se adivina: queda para elegir.
  if (propuestas.length === 1 && !fantasmas.length) {
    const p = propuestas[0];
    const dias = diasEntre(movimiento.fecha, p.fecha);
    if (dias !== null && dias <= (esDebito ? 0 : 3)) {
      p.puntos += PUNTOS.unicoIngreso;
      p.motivo += "; es el único registro de ese importe en esas fechas";
      p.confianza = confianzaDe(p.puntos);
    }
  }

  // Un débito que paga varios gastos (el F.931 de cuatro obras en un VEP).
  if (esDebito && !esPagoDeCheque && !propuestas.some((p) => p.confianza !== "baja")) {
    const varios = proponerVarios(movimiento, candidatos, usados, contraparte);
    if (varios) propuestas.push(varios);
  }

  propuestas.sort((a, b) => b.puntos - a.puntos);

  // Si dos candidatos empatan en puntaje, no hay una respuesta correcta:
  // bajar la confianza obliga a que alguien mire y elija.
  const mejor = propuestas[0] || null;
  // Salvo que sean gemelos: el mismo tipo, importe, fecha, nombre y detalle (los
  // dos retiros de $300.000 de un socio del 22/10 de MDF, uno por cada banco).
  // Da lo mismo cuál se use: no hay nada que elegir.
  const gemelo = (p) => p.tipo === mejor.tipo && p.tipo !== "varios" && p.etiqueta === mejor.etiqueta && p.detalle === mejor.detalle
    && String(p.fecha).slice(0, 10) === String(mejor.fecha).slice(0, 10) && Math.abs(p.importe - mejor.importe) < MISMO_IMPORTE;
  const empatados = mejor ? propuestas.filter((p) => p.puntos === mejor.puntos && p !== mejor && !gemelo(p)) : [];
  if (mejor && empatados.length) {
    mejor.confianza = "baja";
    mejor.motivo += `; ojo: hay ${empatados.length + 1} candidatos igual de parecidos`;
    mejor.ambiguo = true;
  }
  if (mejor && propuestas.some((p) => p !== mejor && p.puntos === mejor.puntos && gemelo(p))) mejor.motivo += "; hay otro igual (mismo importe, fecha y nombre): da lo mismo cuál se use";
  const empatan = mejor && mejor.tipo !== "varios" ? fantasmas.filter((f) => f.puntos >= mejor.puntos && !gemelo(f)).length : 0;
  if (empatan) {
    mejor.confianza = "baja";
    mejor.motivo += empatan > 1
      ? `; ojo: hay ${empatan} más igual de parecidos que se propusieron para otros movimientos de este resumen`
      : "; ojo: hay otro igual de parecido que se propuso para otro movimiento de este resumen";
    mejor.ambiguo = true;
  }
  // Hay otro por el mismo importe cargado ese mismo día: el de otra fecha no es
  // seguro, aunque sea de la misma persona. La transferencia de $ 400.000 a Noblega
  // del 24/02 salía con su sueldo del 03/03, y era un viaje cargado el 24/02 con el
  // apellido solo; así quedaron mal tres de febrero de Falube (31/12/2026).
  if (mejor && mejor.confianza === "alta" && !/figura en el extracto/.test(mejor.motivo) && mejor.tipo !== "varios" && diasEntre(movimiento.fecha, mejor.fecha) > 0
    && [...propuestas, ...fantasmas].some((p) => p !== mejor && p.tipo !== "varios" && diasEntre(movimiento.fecha, p.fecha) === 0)) {
    mejor.puntos = UMBRAL_ALTA - 1;
    mejor.confianza = confianzaDe(mejor.puntos);
    mejor.motivo += "; ojo: hay otro por el mismo importe cargado ese mismo día";
  }
  const iguales = mejor ? empatados.length + 1 + empatan : 1;
  for (const p of propuestas) p.coincidencia = coincidenciaDe(p.puntos, mejor && p.puntos === mejor.puntos ? iguales : 1);

  return { gasto_bancario: null, es_ingreso: importe > 0, sugerencia: mejor, alternativas: propuestas.slice(1, 5), contraparte };
}

// ── Varios gastos que suman un débito ────────────────────────────────────
// Se buscan en tres grupos, del más seguro al menos:
//   - los del CUIT de quien cobró, hasta 7 días antes o después;
//   - los del mismo concepto y la misma fecha, hasta 3 días del débito (las
//     cargas sociales por obra: F.931, UOCRA, fondo de desempleo);
//   - los del mismo proveedor, hasta 7 días.
// Del grupo entero se acepta la diferencia de redondeo; de una parte del
// grupo, solo el importe exacto.
const MAX_GRUPO = 14, MAX_SUBCONJUNTO = 12;
function proponerVarios(movimiento, candidatos, usados, contraparte) {
  const objetivo = r2(Math.abs(movimiento.importe));
  const pool = [];
  for (const tipo of ["gasto", "gasto_admin"]) {
    const def = POR_TIPO[tipo];
    for (const c of candidatos[def.lista] || []) {
      if (!def.vale(c) || usado(def, c, usados)) continue;
      const disponible = libre(def, c, usados);
      if (disponible <= 0.009 || disponible >= objetivo) continue;
      pool.push({ def, c, importe: disponible, fecha: String(def.fecha(c)).slice(0, 10), cuit: String(def.cuit(c) || "").replace(/\D/g, ""),
        concepto: normalizar(c.concepto_nombre || c.rubro_nombre || ""), proveedor: c.proveedor });
    }
  }
  const dias = (x) => diasEntre(movimiento.fecha, x.fecha) ?? 999;
  const grupos = [];
  if (contraparte.cuit) grupos.push({ por: "cuit", items: pool.filter((x) => x.cuit === contraparte.cuit && dias(x) <= 7) });
  const porConcepto = new Map();
  for (const x of pool.filter((x) => x.concepto && dias(x) <= 3)) {
    const k = `${x.concepto}|${x.fecha}`;
    porConcepto.set(k, [...(porConcepto.get(k) || []), x]);
  }
  for (const items of porConcepto.values()) grupos.push({ por: "concepto", items });
  if (contraparte.nombre) grupos.push({ por: "nombre", items: pool.filter((x) => x.proveedor && nombresEn(x.proveedor).some((n) => nombresParecidos(contraparte.nombre, n)) && dias(x) <= 7) });

  const hallados = [];
  for (const g of grupos) {
    const items = g.items.slice(0, MAX_GRUPO);
    if (items.length < 2) continue;
    const total = r2(items.reduce((s, x) => s + x.importe, 0));
    if (Math.abs(total - objetivo) <= TOLERANCIA_REPARTO) { hallados.push({ g, items, total }); continue; }
    if (items.length > MAX_SUBCONJUNTO) continue;
    const exactos = [];
    for (let m = 1; m < 1 << items.length; m++) {
      if ((m & (m - 1)) === 0) continue; // de a uno ya se buscó
      let s = 0; const elegidos = [];
      for (let i = 0; i < items.length; i++) if (m & (1 << i)) { s += items[i].importe; elegidos.push(items[i]); }
      if (Math.abs(r2(s) - objetivo) < MISMO_IMPORTE) exactos.push(elegidos);
      if (exactos.length > 1) break;
    }
    if (exactos.length === 1) hallados.push({ g, items: exactos[0], total: objetivo });
    else if (exactos.length > 1) hallados.push({ g, items: exactos[0], total: objetivo, ambiguo: true });
  }
  if (!hallados.length) return null;
  const orden = { cuit: 0, concepto: 1, nombre: 2 };
  hallados.sort((a, b) => orden[a.g.por] - orden[b.g.por]);
  const { g, items, total, ambiguo } = hallados[0];
  const diferencia = r2(objetivo - total);
  const fechaMax = items.map((x) => x.fecha).sort().pop();
  const f = puntosPorFecha(diasEntre(movimiento.fecha, fechaMax));
  let puntos = f.puntos + (g.por === "cuit" ? PUNTOS.cuit : g.por === "nombre" ? PUNTOS.nombre : PUNTOS.mismoConcepto);
  const motivos = [`${items.length} gastos que suman $${fmt(total)}`];
  if (g.por === "cuit") motivos.push(`del CUIT ${contraparte.cuit}, que es el de quien cobró`);
  if (g.por === "concepto") motivos.push(`del mismo concepto (${items[0].c.concepto_nombre || items[0].c.rubro_nombre}) y la misma fecha`);
  // Si el banco dice a quién fue y no es ninguno de estos gastos, la suma puede
  // ser casualidad: el DEBIN de $ 335.842 a un tercero sumaba justo tres facturas
  // de internet de Starlink del mismo día (Falube, octubre). Queda para revisar.
  if (g.por === "concepto" && contraparte.cuit && items.some((x) => x.cuit.length === 11 && x.cuit !== contraparte.cuit)) {
    puntos -= 20;
    motivos.push(`ojo: el banco trae el CUIT ${contraparte.cuit}, que no es el de estos gastos`);
  }
  if (g.por === "nombre") motivos.push(`del proveedor que trae el banco`);
  if (f.motivo) motivos.push(f.motivo);
  if (Math.abs(diferencia) >= MISMO_IMPORTE) {
    motivos.push(`difieren $${fmt(Math.abs(diferencia))}: el redondeo de repartirlo entre obras`);
    puntos -= 5;
  }
  if (ambiguo) { puntos = Math.min(puntos, UMBRAL_MEDIA - 1); motivos.push("ojo: hay más de una combinación que suma lo mismo"); }
  const obras = [...new Set(items.map((x) => x.c.obra?.nombre || (x.def.tipo === "gasto_admin" ? "casa central" : null)).filter(Boolean))];
  return {
    tipo: "varios", destino_id: null,
    partes: items.map((x) => ({ tipo: x.def.tipo, destino_id: x.c.id, importe: x.importe, etiqueta: x.def.etiqueta(x.c), detalle: x.def.detalle(x.c), donde: x.def.donde?.(x.c) || null })),
    etiqueta: `${items.length} gastos${items[0].c.concepto_nombre ? `: ${items[0].c.concepto_nombre}` : ""}${obras.length ? ` (${obras.join(", ")})` : ""}`,
    detalle: null, importe: total, diferencia, fecha: fechaMax, puntos, confianza: confianzaDe(puntos), motivo: motivos.join("; "), ambiguo: !!ambiguo,
  };
}

// `dudosas`: las claves que reservó una propuesta que no era segura (ver `fantasmas` en proponer).
function normalizarUsados(u = {}) {
  if (u.claves instanceof Set || u.importes instanceof Map) return { claves: u.claves || new Set(), importes: u.importes || new Map(), dudosas: u.dudosas || new Set() };
  // El formato viejo: tres Sets de ids ya ocupados.
  const claves = new Set();
  for (const id of u.cheques || []) claves.add(clave("cheque", id));
  for (const id of u.gastos || []) claves.add(clave("gasto", id));
  for (const id of u.gastosAdmin || []) claves.add(clave("gasto_admin", id));
  return { claves, importes: new Map(), dudosas: new Set() };
}

// Corre `proponer` sobre una lista de movimientos, reservando los destinos ya
// propuestos para que dos movimientos no se peleen el mismo cheque.
// `yaOcupados.importes`: lo ya enganchado a cada destino (en este resumen y en
// los otros): un destino no recibe más de lo que vale.
// Un débito y un crédito por el mismo importe, con la misma referencia y el
// mismo día, se anulan entre sí: el banco presentó un cheque y lo rechazó. En
// septiembre de MDF el 16645427 se rechazó el 23/09 y se pagó el 25/09: el
// débito del rechazo se quedaba con el cheque (en alta) y el pago de verdad
// quedaba sin propuesta. Devuelve id → id del otro.
export function movimientosQueSeAnulan(movimientos) {
  const libres = movimientos.filter((m) => m.estado !== "conciliado" && m.estado !== "ignorado" && String(m.referencia || "").trim());
  const pares = new Map();
  for (const a of libres) {
    if (pares.has(a.id) || !(Number(a.importe) < 0)) continue;
    const b = libres.find((x) => !pares.has(x.id) && Number(x.importe) > 0 && x.fecha === a.fecha
      && String(x.referencia).trim() === String(a.referencia).trim() && Math.round(Number(x.importe) * 100) === Math.round(-Number(a.importe) * 100));
    if (b) { pares.set(a.id, b.id); pares.set(b.id, a.id); }
  }
  return pares;
}

// La plata que va de una cuenta de la empresa a otra suya (del BSE al Galicia):
// no es gasto ni ingreso, no se carga. Se la reconoce por el CUIT de la empresa
// (el del titular que trae el archivo, o ARCA_CUIT) o porque el banco dice
// "cuenta propia". Un impuesto o un débito directo trae el CUIT del
// contribuyente ("AFIP-PLANRG5321-…-Ident.20123456786") y no es plata entre
// cuentas: en octubre de Falube cinco cuotas de planes de AFIP ($6,4 M) salían
// así. Y no hace falta que diga "transferencia": la entrada del BSE desde el
// Galicia dice "TARJ CRED 20123456786 MDF OBRAS CIVILES SRL".
const cuitsDe = (c) => (Array.isArray(c) ? c : [c]).map((x) => String(x || "").replace(/\D/g, "")).filter((x) => x.length === 11);
export function esEntreCuentasPropias(descripcion, cuitEmpresa = process.env.ARCA_CUIT) {
  const t = normalizar(descripcion);
  if (/CUENTA PROPIA|CTA\.? PROPIA/.test(t)) return true;
  if (/AFIP|ARCA|\bVEP\b|DEBITO DIRECTO|IMPUESTO|PLAN ?RG|DGR/.test(t)) return false;
  const numeros = t.replace(/\D+/g, " ").split(" ");
  return cuitsDe(cuitEmpresa).some((c) => numeros.includes(c));
}
// Una empresa que factura con el CUIL de una persona (Falube, con el de
// un tercero): lo que va a ese CUIT puede ser otra cuenta de la empresa o plata
// para el dueño.
const esPersona = (cuit) => cuitsDe(cuit).some((c) => /^(20|23|24|27)\d{9}$/.test(c));

// ── Pistas para lo que quedó sin propuesta (la segunda pasada) ───────────
// Lo que no tiene nada cargado por ese importe en esas fechas se vuelve a buscar
// más amplio, y lo que aparece se muestra como PISTA, no como propuesta para
// confirmar (pedido de un socio, 18/11/2026). Probado con octubre de Falube: lo que
// aparece casi nunca es para enganchar tal cual —la transferencia a Red Electro
// Punto estaba cargada como dos cheques, y el DEBIN a Corvalán era la suma de
// tres gastos que había pagado ella, o sea que faltaba su reintegro—, pero dice
// dónde mirar. Tres búsquedas:
//   - el mismo importe, en cualquier registro, hasta 60 días (también un gasto
//     que se pagó con cheque, o un cheque, cuando el banco dice transferencia);
//   - la suma de dos o tres registros del mismo día, o de la misma persona;
//   - lo de la misma persona (CUIT o nombre) por otro importe, hasta 30 días.
// `registros`: [{ tipo, id, fecha, importe, nombre, cuit, etiqueta, nota }], ya normalizados por quien llama.
export function pistasPara(movimiento, todos = []) {
  const objetivo = r2(Math.abs(Number(movimiento.importe) || 0));
  // Solo lo del mismo sentido: un débito no es un cobro.
  const sentido = Number(movimiento.importe) < 0 ? "debito" : "credito";
  const registros = todos.filter((r) => !r.sentido || r.sentido === sentido);
  const cp = contraparteDe(movimiento.descripcion, { esDebito: Number(movimiento.importe) < 0 });
  const dias = (r) => diasEntre(movimiento.fecha, r.fecha) ?? 999;
  const cuitDe = (r) => String(r.cuit || "").replace(/\D/g, "");
  const esDeLaPersona = (r) => (cp.cuit && cuitDe(r) === cp.cuit) || (cp.nombre && r.nombre && nombresParecidos(cp.nombre, r.nombre));
  const desc = (r) => `${r.etiqueta} del ${String(r.fecha).slice(0, 10).split("-").reverse().join("/")}`;
  const pistas = [];
  // 1. El mismo importe, más lejos o de otro tipo
  for (const r of registros.filter((r) => Math.abs(r.importe - objetivo) < MISMO_IMPORTE && dias(r) <= 60).sort((a, b) => dias(a) - dias(b)).slice(0, 2)) {
    pistas.push({ clase: "importe", tipo: r.tipo, destino_id: r.id, importe: r.importe, fecha: r.fecha, texto: `Por el mismo importe: ${desc(r)}${r.nota ? ` (${r.nota})` : ""}.` });
  }
  // 2. La suma de dos o tres: del mismo día, o de la misma persona hasta 20 días
  const pool = registros.filter((r) => r.importe < objetivo - MISMO_IMPORTE && (dias(r) === 0 || (esDeLaPersona(r) && dias(r) <= 20))).slice(0, 16);
  const sumas = [];
  for (let i = 0; i < pool.length && sumas.length < 2; i++) for (let j = i + 1; j < pool.length && sumas.length < 2; j++) {
    if (Math.abs(r2(pool[i].importe + pool[j].importe) - objetivo) < MISMO_IMPORTE) { sumas.push([pool[i], pool[j]]); continue; }
    for (let k = j + 1; k < pool.length; k++) if (Math.abs(r2(pool[i].importe + pool[j].importe + pool[k].importe) - objetivo) < MISMO_IMPORTE) { sumas.push([pool[i], pool[j], pool[k]]); break; }
  }
  if (sumas.length === 1) {
    const s = sumas[0];
    pistas.push({ clase: "suma", partes: s.map((r) => ({ tipo: r.tipo, destino_id: r.id, importe: r.importe })),
      texto: `Es la suma de ${s.length} registros: ${s.map((r) => `${desc(r)} ($ ${fmt(r.importe)})`).join(" + ")}${s.some((r) => r.nota) ? `. Ojo: ${[...new Set(s.map((r) => r.nota).filter(Boolean))].join("; ")}` : ""}.` });
  }
  // 3. De la misma persona, por otro importe
  if (cp.cuit || cp.nombre) {
    const deEl = registros.filter((r) => esDeLaPersona(r) && dias(r) <= 30 && Math.abs(r.importe - objetivo) >= MISMO_IMPORTE).sort((a, b) => dias(a) - dias(b)).slice(0, 3);
    if (deEl.length) pistas.push({ clase: "persona", texto: `De ${deEl[0].nombre || cp.nombre || `el CUIT ${cp.cuit}`} hay cargado, por otro importe: ${deEl.map((r) => `${desc(r)} ($ ${fmt(r.importe)})`).join("; ")}.` });
  }
  return pistas;
}

// ── Un certificado cobrado en dos transferencias ─────────────────────────
// El certificado se carga por el total que entró, con la devolución del fondo
// de reparo como una parte (`devolucion_fondo_reparo`), pero el banco lo paga
// en dos créditos el mismo día: el cobro y la devolución. Ninguno de los dos
// tiene el importe del certificado, así que el motor no proponía nada y la
// contadora veía $ 93 M "a solucionar" que el flujo sí tenía (MDF, BSE de
// septiembre: el certificado N° 1 del Jardín 12, $ 93.375.325,72 + $ 9.671.339,18
// el 02/09). Se propone el mismo certificado para los dos, cada uno por su parte.
// Solo si cada parte aparece una vez, hasta 3 días de la fecha de cobro.
function certificadosEnDosPartes(movimientos, candidatos, usados, excluir) {
  const def = POR_TIPO.certificado;
  const pendientes = movimientos.filter((m) => m.estado !== "conciliado" && m.estado !== "ignorado" && !excluir.has(m.id) && Number(m.importe) > 0);
  const igual = (m, x) => Math.abs(r2(Number(m.importe)) - x) < MISMO_IMPORTE;
  const tomados = new Set();
  const pares = [];
  for (const c of candidatos.certificados || []) {
    const monto = r2(Math.abs(Number(c.monto) || 0));
    const devolucion = r2(Number(c.devolucion_fondo_reparo) || 0);
    if (!(devolucion > 0) || devolucion >= monto - MISMO_IMPORTE || usado(def, c, usados)) continue;
    // Con una de las partes ya enganchada, lo que queda libre es la otra y la
    // propuesta de siempre la encuentra por su importe.
    if (Math.abs(libre(def, c, usados) - monto) >= MISMO_IMPORTE) continue;
    const cobro = r2(monto - devolucion);
    const cerca = (m) => !tomados.has(m.id) && (diasEntre(m.fecha, def.fecha(c)) ?? 99) <= 3;
    const deCobro = pendientes.filter((m) => cerca(m) && igual(m, cobro));
    const deDevolucion = pendientes.filter((m) => cerca(m) && igual(m, devolucion));
    if (deCobro.length !== 1 || deDevolucion.length !== 1) continue;
    tomados.add(deCobro[0].id); tomados.add(deDevolucion[0].id);
    pares.push({ c, partes: [
      { m: deCobro[0], importe: cobro, texto: `el cobro del certificado ($ ${fmt(monto)}) sin la devolución del fondo de reparo ($ ${fmt(devolucion)}), que entró aparte` },
      { m: deDevolucion[0], importe: devolucion, texto: `la devolución del fondo de reparo del certificado, que entró aparte del cobro ($ ${fmt(cobro)})` },
    ] });
  }
  return pares;
}

export function proponerLote(movimientos, candidatos, yaOcupados = {}, { cuitEmpresa } = {}) {
  const seAnulan = movimientosQueSeAnulan(movimientos);
  const porId = new Map(movimientos.map((m) => [m.id, m]));
  const base = normalizarUsados(yaOcupados);
  const usados = { claves: new Set(base.claves), importes: base.importes, dudosas: new Set() };
  const reservar = (p, segura) => {
    const claves = p.tipo === "varios" ? p.partes.map((x) => clave(x.tipo, x.destino_id)) : [clave(p.tipo, p.destino_id)];
    for (const k of claves) { usados.claves.add(k); if (!segura) usados.dudosas.add(k); }
  };

  const resultado = new Map();
  // Antes que nada, los certificados que el banco pagó en dos créditos: si cada
  // crédito fuera por su lado, ninguno encontraría el certificado.
  for (const { c, partes } of certificadosEnDosPartes(movimientos, candidatos, usados, seAnulan)) {
    const def = POR_TIPO.certificado;
    // Lo que sí tiene el importe justo (un cobro sin obra, otro certificado)
    // sigue a la vista como alternativa, y entonces no es seguro.
    const otras = partes.map((x) => proponer(x.m, candidatos, usados));
    const compite = otras.some((p) => p.sugerencia);
    for (const [i, x] of partes.entries()) {
      const f = puntosPorFecha(diasEntre(x.m.fecha, def.fecha(c)));
      let puntos = f.puntos + PUNTOS.parDeCertificado;
      const motivos = ["importe exacto", x.texto];
      if (f.motivo) motivos.push(f.motivo);
      if (compite) { puntos = Math.min(puntos, UMBRAL_ALTA - 1); motivos.push("ojo: hay otro registro por el mismo importe"); }
      const sugerencia = {
        tipo: "certificado", destino_id: c.id, etiqueta: def.etiqueta(c), detalle: def.detalle(c), importe: x.importe,
        fecha: def.fecha(c), puntos, confianza: confianzaDe(puntos), motivo: motivos.join("; "), coincidencia: coincidenciaDe(puntos), parte_de_certificado: true,
      };
      const alternativas = [otras[i].sugerencia, ...otras[i].alternativas].filter(Boolean).slice(0, 4);
      resultado.set(x.m.id, { movimiento_id: x.m.id, gasto_bancario: null, es_ingreso: true, sugerencia, alternativas, contraparte: otras[i].contraparte });
    }
    reservar({ tipo: "certificado", destino_id: c.id }, !compite);
  }
  // Dos pasadas: primero se reservan los enganches indiscutibles (el N° de
  // cheque o el CUIT figuran en el extracto), y recién después se reparten los
  // dudosos. Sin esto, un movimiento ambiguo que se procesa antes se queda con
  // el cheque que le correspondía a otro que lo tenía identificado.
  for (const pasada of ["seguras", "resto"]) {
    for (const m of movimientos) {
      if (resultado.has(m.id)) continue;
      if (m.estado === "conciliado" || m.estado === "ignorado") {
        resultado.set(m.id, { movimiento_id: m.id, sugerencia: null, alternativas: [], es_ingreso: Number(m.importe) > 0,
          contraparte: contraparteDe(m.descripcion, { esDebito: Number(m.importe) < 0 }) });
        continue;
      }
      const sinPropuesta = (nota) => resultado.set(m.id, { movimiento_id: m.id, sugerencia: null, alternativas: [], es_ingreso: Number(m.importe) > 0,
        contraparte: contraparteDe(m.descripcion, { esDebito: Number(m.importe) < 0 }), nota });
      if (seAnulan.has(m.id)) {
        const otro = porId.get(seAnulan.get(m.id));
        sinPropuesta(`Se anula con el ${Number(otro.importe) > 0 ? "crédito" : "débito"} del mismo día por el mismo importe: el banco lo ` +
          "debitó y lo devolvió (un cheque rechazado). No va con nada: se marcan los dos como \"no corresponde\".");
        continue;
      }
      if (esEntreCuentasPropias(m.descripcion, cuitEmpresa)) {
        // Si hay un movimiento de socio con ese mismo CUIT (el reintegro a
        // un tercero en Falube), es eso: en octubre había cuatro cargados por
        // $80,7 M y no se proponían porque se los daba por plata entre cuentas.
        const p = proponer(m, candidatos, usados);
        if (p.sugerencia && /el CUIT \d+ es el de quien/.test(p.sugerencia.motivo)) {
          const esSegura = p.sugerencia.confianza === "alta" && !p.sugerencia.ambiguo;
          if (pasada === "seguras" && !esSegura) continue;
          reservar(p.sugerencia, esSegura);
          resultado.set(m.id, { movimiento_id: m.id, ...p });
          continue;
        }
        if (pasada === "seguras") continue;
        // Con el CUIL de una persona no se sabe si es otra cuenta de la empresa o
        // plata para el dueño: que lo mire alguien. Con el CUIT de una sociedad, sí.
        if (esPersona(cuitEmpresa)) {
          resultado.set(m.id, { movimiento_id: m.id, sugerencia: null, alternativas: [], es_ingreso: Number(m.importe) > 0,
            contraparte: contraparteDe(m.descripcion, { esDebito: Number(m.importe) < 0 }), nota_revisar: true,
            nota: "Va a nombre del mismo CUIT de la empresa (el del titular). Si es otra cuenta de la empresa, no va con nada; si es un retiro o un reintegro, falta cargarlo." });
          continue;
        }
        sinPropuesta("Transferencia entre cuentas de la empresa: no es un gasto ni un ingreso, no se carga.");
        continue;
      }
      const p = proponer(m, candidatos, usados);
      const esSegura = p.sugerencia && p.sugerencia.confianza === "alta" && !p.sugerencia.ambiguo;
      if (pasada === "seguras" && !esSegura && !p.gasto_bancario) continue;
      if (p.sugerencia) reservar(p.sugerencia, esSegura);
      resultado.set(m.id, { movimiento_id: m.id, ...p });
    }
  }
  // Devolver en el orden original de los movimientos.
  return movimientos.map((m) => resultado.get(m.id));
}
