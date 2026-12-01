// Backup de la base de datos: mysqldump → .sql.gz en ./backups, con rotación.
// Uso:  npm run backup
//
// Opcionales por .env:
//   MYSQLDUMP_PATH=...            ruta al ejecutable mysqldump (si no está en el PATH)
//   BACKUP_DIR=...                carpeta destino (default: ./backups)
//   BACKUP_KEEP=14               cuántas copias conservar (rotación)
//   BACKUP_UPLOAD_CLOUDINARY=true sube también la copia a Cloudinary (off-site)
//
// ── EL DISCO DE RENDER SE BORRA ──────────────────────────────────
//
// El sistema de archivos de Render es efímero: se borra en cada despliegue y
// en cada reinicio. Una copia que solo vive ahí NO ES UNA COPIA, y lo peor es
// que el cron diría "✅ Backup creado" todas las noches.
//
// Por eso: cuando la base es remota (o se detecta Render) y la subida off-site
// está apagada, este script FALLA en vez de dejar un archivo condenado. Un
// backup que miente es peor que no tener backup, porque nadie lo revisa hasta
// que hace falta.
//
// En producción conviene además apoyarse en los backups automáticos del
// proveedor de base (Aiven los hace). Este script no los reemplaza: sirve
// para copias manuales, programadas, y para snapshots antes de migrar.

import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import crypto from "crypto";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.join(__dirname, "..");

const {
  DB_HOST = "localhost",
  DB_PORT = "3306",
  DB_NAME,
  DB_USER,
  DB_PASSWORD,
  MYSQLDUMP_PATH,
  BACKUP_DIR,
  BACKUP_KEEP = "14",
  BACKUP_UPLOAD_CLOUDINARY,
} = process.env;

if (!DB_NAME || !DB_USER) {
  console.error("❌ Faltan DB_NAME / DB_USER en el .env");
  process.exit(1);
}

// El disco de Render (y cualquier contenedor) se borra. Se detecta por las
// variables que Render inyecta, y como respaldo por que la base sea remota:
// si la base está en la nube, el servidor casi seguro también.
function discoEfimero() {
  if (process.env.RENDER || process.env.RENDER_SERVICE_ID) return true;
  const h = String(DB_HOST || "").trim().toLowerCase();
  const locales = ["localhost", "127.0.0.1", "::1", "host.docker.internal"];
  return !locales.includes(h);
}

// Por que se considera efimero, para que el mensaje diga la verdad y no una
// suposicion: si dispara Render, no tiene sentido hablar de la base.
function motivoEfimero() {
  if (process.env.RENDER || process.env.RENDER_SERVICE_ID) return "Esto corre en Render";
  return `La base (${DB_HOST}) es remota, asi que el servidor casi seguro tambien`;
}

function resolverMysqldump() {
  // 1) ruta explícita del .env
  if (MYSQLDUMP_PATH && fs.existsSync(MYSQLDUMP_PATH)) return MYSQLDUMP_PATH;
  // 2) ubicaciones conocidas en disco (XAMPP/MariaDB primero: es lo que corre en dev)
  const conocidas = [
    "C:\\xampp\\mysql\\bin\\mysqldump.exe",
    "C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\mysqldump.exe",
  ];
  for (const c of conocidas) if (fs.existsSync(c)) return c;
  // 3) que lo resuelva el PATH del sistema
  return "mysqldump";
}

const subeOffSite = String(BACKUP_UPLOAD_CLOUDINARY).toLowerCase() === "true";

// Se corta ANTES de hacer el dump: no tiene sentido gastar minutos leyendo la
// base entera para escribir el archivo en un disco que se va a borrar.
if (discoEfimero() && !subeOffSite) {
  console.error(
    "\n❌ BACKUP CANCELADO: la copia no sobreviviría.\n\n" +
    `   ${motivoEfimero()}: el disco es efímero, se borra en cada\n` +
    "   despliegue y en cada reinicio.\n\n" +
    "   Para que el backup sirva hace falta una copia fuera del servidor:\n" +
    "     BACKUP_UPLOAD_CLOUDINARY=true  (más las credenciales de Cloudinary)\n\n" +
    "   Si igual querés el archivo local —por ejemplo para un snapshot antes de\n" +
    "   migrar— corré el script con BACKUP_LOCAL_IGUAL=true.\n"
  );
  if (String(process.env.BACKUP_LOCAL_IGUAL).toLowerCase() !== "true") process.exit(1);
  console.warn("⚠️  BACKUP_LOCAL_IGUAL=true: sigo, pero esta copia se borra sola.\n");
}

const backupsDir = BACKUP_DIR || path.join(BACKEND_DIR, "backups");
if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });

const ahora = new Date();
const stamp = ahora.toISOString().replace(/T/, "_").replace(/:/g, "-").slice(0, 16);
const destino = path.join(backupsDir, `${DB_NAME}_${stamp}.sql.gz`);

const mysqldump = resolverMysqldump();
console.log(`🗄  Backup de "${DB_NAME}" con ${mysqldump}`);

const args = [
  `-h${DB_HOST}`,
  `-P${DB_PORT}`,
  `-u${DB_USER}`,
  "--single-transaction",
  "--quick",
  "--routines",
  "--default-character-set=utf8mb4",
  DB_NAME,
];

// La contraseña va por variable de entorno (MYSQL_PWD), no por argumento,
// para que no quede visible en la lista de procesos.
const child = spawn(mysqldump, args, {
  env: { ...process.env, MYSQL_PWD: DB_PASSWORD || "" },
});

const gzip = zlib.createGzip();
const salida = fs.createWriteStream(destino);

let stderr = "";
child.stderr.on("data", (d) => (stderr += d.toString()));
child.stdout.pipe(gzip).pipe(salida);

child.on("error", (err) => {
  console.error("❌ No se pudo ejecutar mysqldump:", err.message);
  if (err.code === "ENOENT") {
    console.error(
      `\n   No se encontró el ejecutable "${mysqldump}".\n` +
      "   En un contenedor de Render el cliente de MySQL NO viene instalado.\n" +
      "   Opciones: instalarlo en el build, apuntar MYSQLDUMP_PATH al binario,\n" +
      "   o apagar el backup propio (BACKUP_AUTO=false) y usar el del proveedor\n" +
      "   de base, que en Aiven ya hace copias automáticas.\n"
    );
  }
  console.error("   Configurá MYSQLDUMP_PATH en el .env con la ruta al ejecutable.");
  process.exit(1);
});

salida.on("finish", async () => {
  if (child.exitCode && child.exitCode !== 0) {
    console.error(`❌ mysqldump terminó con código ${child.exitCode}`);
    if (stderr) console.error(stderr.trim());
    try { fs.unlinkSync(destino); } catch { /* noop */ }
    process.exit(1);
  }
  const kb = (fs.statSync(destino).size / 1024).toFixed(1);
  console.log(`✅ Backup creado: ${path.basename(destino)} (${kb} KB)`);

  rotar();

  if (subeOffSite) {
    const subida = await subirACloudinary(destino);
    // Si el disco es efímero, la copia off-site es LA copia. Que falle y el
    // script termine en 0 dejaría al cron diciendo "backup OK" para siempre.
    if (!subida && discoEfimero()) {
      console.error(
        "❌ La copia off-site falló y el disco es efímero: NO quedó ninguna copia útil."
      );
      process.exit(1);
    }
  }
  process.exit(0);
});

// Conserva las últimas BACKUP_KEEP copias; borra las más viejas.
function rotar() {
  const keep = Number(BACKUP_KEEP) || 14;
  const archivos = fs
    .readdirSync(backupsDir)
    .filter((f) => f.startsWith(`${DB_NAME}_`) && f.endsWith(".sql.gz"))
    .map((f) => ({ f, t: fs.statSync(path.join(backupsDir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  const sobran = archivos.slice(keep);
  for (const { f } of sobran) {
    try { fs.unlinkSync(path.join(backupsDir, f)); console.log(`🧹 Rotación: borrado ${f}`); } catch { /* noop */ }
  }
}

// La copia es la base entera (usuarios, sueldos, cheques, CUIT). Antes subía
// pública: cualquiera con la URL la bajaba, la URL quedaba en el log, y las dos
// empresas compartían carpeta en una cuenta que usan otros proyectos
// (auditoría del 19/11/2026). Ahora:
//   - sube privada: solo se baja con una URL firmada (desde la consola de
//     Cloudinary o con private_download_url);
//   - cada empresa en su carpeta;
//   - con BACKUP_CLAVE va cifrada (AES-256-GCM); se descifra con
//     scripts/descifrar-backup.mjs. Esa clave se guarda fuera de Render:
//     sin ella la copia no sirve;
//   - el log dice solo el nombre, no la URL.
async function subirACloudinary(archivo) {
  let aSubir = archivo;
  try {
    if (process.env.BACKUP_CLAVE) {
      aSubir = cifrar(archivo, process.env.BACKUP_CLAVE);
    } else {
      console.warn("⚠️  BACKUP_CLAVE no está cargada: la copia sube privada pero sin cifrar.");
    }
    const { v2: cloudinary } = await import("cloudinary");
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
    });
    const r = await cloudinary.uploader.upload(aSubir, {
      folder: `costos-mdf/backups/${DB_NAME}`,
      resource_type: "raw",
      type: "private",
      use_filename: true,
      unique_filename: true,
    });
    console.log(`☁️  Copia subida a Cloudinary (privada): ${r.public_id}`);
    return true;
  } catch (err) {
    console.error("⚠️ No se pudo subir la copia a Cloudinary:", err.message);
    return false;
  } finally {
    if (aSubir !== archivo) fs.rmSync(aSubir, { force: true });
  }
}

// archivo.sql.gz → archivo.sql.gz.enc: "CMDF1" + sal (16) + iv (12) + etiqueta (16) + datos.
function cifrar(archivo, clave) {
  const sal = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const llave = crypto.scryptSync(clave, sal, 32);
  const cifrador = crypto.createCipheriv("aes-256-gcm", llave, iv);
  const datos = Buffer.concat([cifrador.update(fs.readFileSync(archivo)), cifrador.final()]);
  const destino = `${archivo}.enc`;
  fs.writeFileSync(destino, Buffer.concat([Buffer.from("CMDF1"), sal, iv, cifrador.getAuthTag(), datos]));
  return destino;
}
