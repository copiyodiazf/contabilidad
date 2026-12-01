import { v2 as cloudinary } from "cloudinary";
import dotenv from "dotenv";
dotenv.config();

// Usa las mismas credenciales de Cloudinary que el resto de los proyectos.
// En el .env: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// ¿Están las credenciales cargadas? (para avisar si falta configurar)
export function cloudinaryConfigurado() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  );
}

// Sube un comprobante (imagen, PDF o Excel) desde un buffer en memoria.
// resource_type "auto": Cloudinary decide (image para JPG/PNG/PDF, raw para Excel).
// Devuelve lo necesario para mostrarlo y para poder borrarlo después.
export function subirComprobante(buffer, originalname) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: "costos-mdf/comprobantes", resource_type: "auto", use_filename: true, unique_filename: true },
      (err, result) => {
        if (err) return reject(err);
        resolve({
          url: result.secure_url,
          public_id: result.public_id,
          resource_type: result.resource_type, // "image" | "raw"
          nombre: originalname,
        });
      }
    );
    stream.end(buffer);
  });
}

// Borra un comprobante de Cloudinary. Necesita el resource_type con el que se subió.
export async function borrarComprobante(publicId, resourceType = "image") {
  if (!publicId) return;
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType || "image" });
  } catch (err) {
    // No frenamos la operación principal si falla el borrado remoto; solo se loguea.
    console.error("⚠️ No se pudo borrar el comprobante en Cloudinary:", err.message);
  }
}

export default cloudinary;
