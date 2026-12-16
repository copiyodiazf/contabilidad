import multer from "multer";
import { conContexto } from "../utils/contextoPedido.js";

// Los resúmenes de cuenta llegan como PDF (lo que baja el homebanking), como
// planilla (el "exportar a Excel" del banco), como CSV, o como foto del
// resumen impreso. Se aceptan los cuatro.
//
// Va aparte del upload de comprobantes porque acepta CSV y un archivo más
// grande: un resumen de varios meses en PDF pesa más que una factura.

const permitidos = [
  "application/pdf",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  // El modelo de Excel (.xltx) y los libros con macros: por dentro son lo mismo
  // (la contadora de MDF guarda así los extractos, 16/12/2026).
  "application/vnd.openxmlformats-officedocument.spreadsheetml.template",
  "application/vnd.ms-excel.sheet.macroenabled.12",
  "application/vnd.ms-excel.template.macroenabled.12",
  "text/csv",
  "application/csv",
  "text/plain",
  "image/jpeg", "image/png", "image/webp",
];

const uploadExtracto = multer({ defParamCharset: "utf8",
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    // Algunos navegadores mandan los .csv con mimetype vacío o raro: si la
    // extensión es la correcta, se acepta igual.
    const porExtension = /\.(pdf|xlsx|xls|xltx|xltm|xlsm|csv|txt|jpg|jpeg|png|webp)$/i.test(file.originalname || "");
    if (permitidos.includes(file.mimetype) || porExtension) return cb(null, true);
    cb(Object.assign(new Error("Tipo de archivo no permitido. Subí el resumen en PDF, Excel, CSV o una foto."), { status: 400 }));
  },
});

// conContexto: que lo que se guarde después de leer el archivo sepa quién lo pidió (registro de cambios).
export default conContexto(uploadExtracto);
