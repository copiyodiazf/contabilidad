import multer from "multer";
import { conContexto } from "../utils/contextoPedido.js";

// Almacenamiento EN MEMORIA: el archivo llega como buffer (req.file.buffer) y
// se sube directo a Cloudinary. No se guarda nada en el disco del servidor
// (necesario en Render, donde el disco es efímero).

const allowedTypes = [
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "application/pdf",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];

const upload = multer({ defParamCharset: "utf8",
  storage: multer.memoryStorage(),
  // 10 MB por archivo; hasta 5 archivos por movimiento (factura + remito + ...).
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
  fileFilter: (req, file, cb) => {
    if (allowedTypes.includes(file.mimetype)) return cb(null, true);
    cb(Object.assign(new Error("Tipo de archivo no permitido. Solo imágenes, PDF o Excel."), { status: 400 }));
  },
});

// conContexto: que lo que se guarde después de leer el archivo sepa quién lo pidió (registro de cambios).
export default conContexto(upload);
