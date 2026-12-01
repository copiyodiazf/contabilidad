// Guardar un gasto preguntando lo que haya que preguntar.
//
// El backend frena con 409 cuando:
//   - la factura ya está cargada (GASTO_DUPLICADO), o
//   - el número de cheque ya está en otro gasto (CHEQUE_DUPLICADO).
//
// Lo del cheque tiene tres respuestas posibles, y la pantalla no puede
// adivinar cuál:
//   1. Es el MISMO cheque, que también paga esta factura → se une al otro.
//   2. Es OTRO cheque con el mismo número → se guarda aparte.
//   3. Fue un error de carga → no se guarda.
//
// Puede haber varios avisos seguidos (dos cheques repetidos, o un cheque y
// la factura), así que se reintenta hasta que pase o el usuario corte.

const fmtPesos = (n) => Number(n || 0).toLocaleString("es-AR", { minimumFractionDigits: 2 });
const fmtFecha = (f) => {
  if (!f) return "";
  const [a, m, d] = String(f).slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
};
const norm = (v) => String(v || "").trim().toLowerCase();
// "00000113" y "113" son el mismo número (utils/cheques.js → numeroSinCeros).
const sinCeros = (n) => String(n ?? "").trim().replace(/^0+(?=.)/, "");

export async function guardarConConfirmaciones({ enviar, cheques, onPagaDeMas }) {
  let permitir = false;
  for (let intento = 0; intento < 10; intento++) {
    try {
      await enviar(permitir);
      return true;
    } catch (err) {
      const r = err.response;
      const codigo = r?.data?.codigo;
      // Lo pagado pasa el comprobante y la pantalla no lo vio (se pagó antes,
      // desde Registrar pago: una póliza anulada con una nota de crédito). El
      // servidor dice cuánto; si es así, la diferencia queda a favor con el
      // proveedor.
      if (r?.status === 400 && codigo === "PAGA_DE_MAS" && onPagaDeMas) {
        if (!confirm(`${r.data.message}\n\n¿Dejar la diferencia a favor de la empresa con el proveedor?`)) return false;
        onPagaDeMas();
        continue;
      }
      if (r?.status !== 409) throw err;

      if (codigo === "GASTO_DUPLICADO") {
        if (!confirm(`${r.data.message}\n\n¿Guardar igual?`)) return false;
        permitir = true;
        continue;
      }

      if (codigo === "CHEQUE_DUPLICADO") {
        const ex = r.data.cheque_existente;
        // El cheque de esta pantalla que chocó: mismo número y banco, y todavía
        // no unido a nada.
        const propio = ex && (cheques || []).find(
          (ch) => !ch.id && !ch.mismo_cheque_que_id && !ch.vincular_cheque_id &&
            sinCeros(ch.numero) === sinCeros(ex.numero) && norm(ch.banco) === norm(ex.banco)
        );

        // El que ya estaba es un cheque emitido antes de la factura, todavía
        // sin gasto: lo que corresponde es usar ese mismo, no cargar otro (si
        // no, el banco lo debita una vez y el sistema lo cuenta dos).
        if (propio && ex.suelto) {
          const usar = confirm(
            `${r.data.message}\n\n` +
            `Ese ${ex.tipo === "echeq" ? "echeq" : "cheque"} está cargado SIN GASTO (se emitió antes de la factura)` +
            `${ex.estado === "pagado" ? " y ya se debitó" : ""}.\n\n` +
            `Aceptar = es ese: usarlo para este gasto\n` +
            `Cancelar = no guardar, voy a revisar`
          );
          if (!usar) return false;
          propio.vincular_cheque_id = ex.id;
          continue;
        }

        if (propio && ex.descripcion) {
          const mismo = confirm(
            `${r.data.message}\n\n` +
            `¿Es el MISMO cheque, que también paga esta factura?\n\n` +
            `Aceptar = sí, es el mismo cheque (van a quedar vinculados)\n` +
            `Cancelar = no`
          );
          if (mismo) {
            // Lo que es del papel lo pone el cheque que ya existe: tienen que
            // coincidir, y así no hay que volver a tipearlo.
            propio.mismo_cheque_que_id = ex.id;
            propio.banco = ex.banco || "";
            propio.fecha_vencimiento = String(ex.fecha_vencimiento || "").slice(0, 10);
            if (ex.fecha_emision) propio.fecha_emision = String(ex.fecha_emision).slice(0, 10);
            if (ex.beneficiario && !propio.beneficiario) propio.beneficiario = ex.beneficiario;
            continue;
          }
          if (!confirm(
            `Entonces, ¿es OTRO cheque distinto con el mismo número?\n\n` +
            `Aceptar = sí, guardarlo como un cheque aparte\n` +
            `Cancelar = no guardar, voy a revisar`
          )) return false;
          permitir = true;
          continue;
        }

        if (!confirm(`${r.data.message}\n\n¿Guardar igual?`)) return false;
        permitir = true;
        continue;
      }

      throw err;
    }
  }
  return false;
}

// "Paga 2 facturas: Fac 123 $700.000 + Fac 124 $300.000 = $1.000.000"
export function textoCompartido(c) {
  if (!c?.partes?.length) return "";
  const partes = c.partes
    .map((p) => `${p.nro_comprobante ? `Fac ${p.nro_comprobante}` : p.descripcion || "gasto"} $${fmtPesos(p.importe)}`)
    .join(" + ");
  return `Paga ${c.facturas} facturas: ${partes} = $${fmtPesos(c.total)}`;
}

export { fmtFecha as fechaCheque };
