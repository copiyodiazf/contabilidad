// Qué se factura de un certificado, y cómo se arma el concepto.
//
// El importe a facturar NO es el subtotal ni el total neto del certificado.
//
//   MUNICIPALIDAD:  subtotal − devolución del anticipo financiero
//
//   El fondo de reparo y la tasa de inspección son retenciones que el
//   comitente hace AL PAGAR: se descuentan del cobro, no de la factura. La
//   devolución del anticipo sí sale de la factura, porque es plata que ya se
//   facturó al principio de la obra y se está devolviendo de a poco.
//
//   Ejemplo real (Jardín Municipal N° 12, certificado 2):
//     subtotal              228.909.455,47
//     − devolución anticipo  91.563.782,19   (40%)
//     = a facturar          137.345.673,28
//     (el total neto que después cobra es 130.478.389,62, ya con la tasa de
//      inspección descontada — ese número NO es el de la factura)
//
//   DIRECCIÓN DE ARQUITECTURA: la regla todavía no está definida. El cálculo
//   allá es otro —suma gastos generales y beneficios, y ahí sí hay IVA 21%—,
//   así que no se puede reusar la de municipalidad. Hasta que esté definida,
//   el sistema NO propone importe: devuelve el motivo y la pantalla lo muestra.
//   Facturar de más o de menos a la provincia se arregla con una nota de
//   crédito; adivinar acá no le ahorra trabajo a nadie.

const aNumero = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

// Redondeo a dos decimales sin arrastrar el error binario del float.
const aPesos = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

export const REGLAS = {
  municipalidad_sgo: {
    definida: true,
    descripcion: "Subtotal menos la devolución del anticipo financiero.",
  },
  direccion_arquitectura: {
    definida: false,
    descripcion:
      "Todavía sin definir. El cálculo de Arquitectura suma gastos generales y " +
      "beneficios y discrimina IVA: no se puede usar la regla de Municipalidad.",
  },
};

// Devuelve { importe, calculable, motivo, detalle } — nunca tira.
//
// `calculable: false` no es un error: es el estado normal de un certificado de
// Arquitectura hasta que se defina la regla.
export function importeAFacturar(certificado) {
  const reparticion = certificado?.reparticion ?? null;
  const subtotal = aNumero(certificado?.subtotal);
  const anticipo = aNumero(certificado?.deduccion_anticipo);

  const regla = REGLAS[reparticion];

  if (!regla) {
    return {
      importe: null,
      calculable: false,
      motivo: "El certificado no dice a qué repartición corresponde.",
      detalle: null,
    };
  }

  if (!regla.definida) {
    return {
      importe: null,
      calculable: false,
      motivo: `Falta definir cómo se calcula el importe para ${etiqueta(reparticion)}. ${regla.descripcion}`,
      detalle: { subtotal, deduccion_anticipo: anticipo },
    };
  }

  if (!subtotal) {
    return {
      importe: null,
      calculable: false,
      motivo: "El certificado no tiene subtotal cargado.",
      detalle: null,
    };
  }

  const importe = aPesos(subtotal - anticipo);

  if (importe <= 0) {
    return {
      importe: null,
      calculable: false,
      motivo:
        "El importe da cero o negativo: la devolución del anticipo no puede " +
        "ser mayor que el subtotal. Revisar el certificado.",
      detalle: { subtotal, deduccion_anticipo: anticipo, importe },
    };
  }

  return {
    importe,
    calculable: true,
    motivo: null,
    // El detalle es lo que después se muestra en pantalla para que se vea de
    // dónde sale el número, en vez de un total sin explicación.
    detalle: {
      subtotal,
      deduccion_anticipo: anticipo,
      importe,
      formula: "subtotal − devolución del anticipo financiero",
    },
  };
}

export function etiqueta(reparticion) {
  return (
    {
      municipalidad_sgo: "Municipalidad de Santiago del Estero",
      direccion_arquitectura: "Dirección General de Arquitectura",
    }[reparticion] || reparticion || "—"
  );
}

// El texto que va en la factura.
//   "Certificado N° 2 correspondiente a la obra Jardín Municipal N° 12 Arcoiris"
// Con el período agregado cuando está, porque es lo que permite identificar de
// qué mes es sin abrir el certificado.
export function conceptoFactura(certificado, nombreObra) {
  const numero = certificado?.numero ?? "";
  const obra = nombreObra || certificado?.obra?.nombre || "";

  let texto = `Certificado N° ${numero} correspondiente a la obra ${obra}`.trim();

  const desde = certificado?.periodo_desde;
  const hasta = certificado?.periodo_hasta;
  if (desde && hasta) {
    texto += ` — período ${formatearFecha(desde)} al ${formatearFecha(hasta)}`;
  }
  return texto;
}

function formatearFecha(f) {
  const s = String(f).slice(0, 10);
  const [a, m, d] = s.split("-");
  return d && m && a ? `${d}/${m}/${a}` : s;
}

// Todo lo que hace falta para emitir, junto. Es lo que consume la pantalla y,
// más adelante, el web service de ARCA.
export function propuestaDeFactura(certificado, { obra, receptor } = {}) {
  const calculo = importeAFacturar(certificado);
  const faltantes = [];

  if (!calculo.calculable) faltantes.push(calculo.motivo);
  if (!receptor) {
    faltantes.push(
      `Falta cargar el CUIT y la razón social de ${etiqueta(certificado?.reparticion)}, ` +
        `tal como figuran en ARCA.`
    );
  }

  return {
    certificado_id: certificado?.id ?? null,
    reparticion: certificado?.reparticion ?? null,
    tipo: receptor?.tipo_comprobante || "B",
    cuit_receptor: receptor?.cuit ?? null,
    razon_social_receptor: receptor?.razon_social ?? null,
    condicion_iva: receptor?.condicion_iva ?? null,
    concepto: conceptoFactura(certificado, obra?.nombre),
    importe: calculo.importe,
    detalle: calculo.detalle,
    listaParaEmitir: faltantes.length === 0,
    faltantes,
  };
}
