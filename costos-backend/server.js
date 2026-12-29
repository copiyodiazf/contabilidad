import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import dotenv from "dotenv";
import cron from "node-cron";
import path from "path";
import { fileURLToPath } from "url";
import { spawn } from "child_process";
import * as registro from "./utils/registro.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

dotenv.config();

// Antes que nada: que un error sin atrapar deje rastro en el archivo.
registro.atraparNoAtrapados();

import { sequelize } from "./database.js";
import { migrator } from "./umzug.js";
import { avisarEnConsola, puedeEscribirDatos } from "./utils/guardaEsquema.js";
import { empresa } from "./config/empresa.js";

// Modelos
import "./models/Usuario.js";
import "./models/Obra.js";
import "./models/Gasto.js";
import "./models/Cheque.js";
import "./models/GastoAdministrativo.js";
import "./models/Certificado.js";
import "./models/Comprobante.js";
import "./models/Rubro.js";
import "./models/Proveedor.js";
import "./models/ProveedorRubro.js";
import "./models/NotaPedido.js";
import "./models/NotaPedidoItem.js";
import "./models/Cotizacion.js";
import "./models/CotizacionItem.js";
import "./models/PeriodoCierre.js";
import "./models/Pago.js";
import "./models/RubroFlujo.js";
import "./models/MovimientoFondos.js";
import "./models/PagoImputacion.js";
import "./models/GastoObra.js";
import "./models/DocumentoDescontado.js";
import "./models/SaldoInicialCaja.js";
import "./models/UsoSaldoAFavor.js";
import "./models/FacturaOtraEmpresa.js";
import "./models/Chequera.js";
import "./models/Associations.js";
// Cada alta, corrección o borrado queda anotado con quién lo hizo (registro_cambios).
import "./utils/registroCambios.js";
import { middlewareContexto } from "./utils/contextoPedido.js";
import { exigirMotivo } from "./utils/motivo.js";

// Rutas
import authRoutes from "./routes/auth.js";
import obrasRoutes from "./routes/obras.js";
import unificarObrasRoutes from "./routes/unificarObras.js";
import gastosRoutes from "./routes/gastos.js";
import chequesRoutes from "./routes/cheques.js";
import gastosAdminRoutes from "./routes/gastosAdmin.js";
import certificadosRoutes from "./routes/certificados.js";
import cobrosSinImputarRoutes from "./routes/cobrosSinImputar.js";
import segurosRoutes from "./routes/seguros.js";
import proyeccionCajaRoutes from "./routes/proyeccionCaja.js";
import usuariosRoutes from "./routes/usuarios.js";
import whatsappRoutes, { enviarAlertaWhatsApp } from "./routes/whatsapp.js";
import { enviarChequesDeLaSemana } from "./utils/chequesAVencer.js";
import rubrosRoutes from "./routes/rubros.js";
import proveedoresRoutes from "./routes/proveedores.js";
import notasPedidoRoutes from "./routes/notasPedido.js";
import cotizacionesRoutes from "./routes/cotizaciones.js";
import glosarioRoutes from "./routes/glosario.js";
import extractosRoutes from "./routes/extractos.js";
import manoObraRoutes from "./routes/manoObra.js";
import periodosRoutes from "./routes/periodos.js";
import pagosRoutes from "./routes/pagos.js";
import liquidacionesRoutes from "./routes/liquidaciones.js";
import facturacionRoutes from "./routes/facturacion.js";
import flujoCajaRoutes from "./routes/flujoCaja.js";
import informesRoutes from "./routes/informes.js";
import documentosDescontadosRoutes from "./routes/documentosDescontados.js";
import obraEnCursoRoutes from "./routes/obraEnCurso.js";
import panelRoutes from "./routes/panel.js";
import fondoReparoRoutes from "./routes/fondoReparo.js";
import presupuestoRoutes from "./routes/presupuesto.js";
import contabilidadRoutes from "./routes/contabilidad.js";
import misComprobantesRoutes from "./routes/misComprobantes.js";
import ivaRoutes from "./routes/iva.js";
import cuentasRelacionadasRoutes from "./routes/cuentasRelacionadas.js";
import inversionesRoutes from "./routes/inversiones.js";
import interesesGanadosRoutes from "./routes/interesesGanados.js";
import catalogoGastosRoutes from "./routes/catalogoGastos.js";
import sociosRoutes from "./routes/socios.js";
import rendicionesRoutes from "./routes/rendiciones.js";
import cajasRoutes from "./routes/cajas.js";
import saldosAFavorRoutes from "./routes/saldosAFavor.js";
import facturasOtraEmpresaRoutes from "./routes/facturasOtraEmpresa.js";
import chequerasRoutes from "./routes/chequeras.js";
import lecturasRoutes from "./routes/lecturas.js";
import monedaRoutes from "./routes/moneda.js";
import cuentasBancariasRoutes from "./routes/cuentasBancarias.js";
import bancosRoutes from "./routes/bancos.js";
import registroCambiosRoutes from "./routes/registroCambios.js";
import { cargarBajas } from "./utils/usuariosDeBaja.js";
import { comprasSeparado } from "./utils/sistemaCompras.js";

const app = express();
const PORT = process.env.PORT || 3001;

app.set("trust proxy", 1);

const isProd = process.env.NODE_ENV === "production";

// Cabeceras de seguridad. crossOriginResourcePolicy en "cross-origin" para que
// el frontend (otro origen) pueda seguir mostrando los comprobantes locales viejos.
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));

// CORS
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5174";
const allowedOrigins = [
  FRONTEND_URL,
  "http://localhost:5173",
  "http://localhost:5174",
];

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      // localhost / LAN solo en desarrollo; en producción, únicamente allowedOrigins.
      if (!isProd) {
        if (/^http:\/\/localhost:\d+$/.test(origin)) return cb(null, true);
        if (/^http:\/\/192\.168\.\d+\.\d+:\d+$/.test(origin)) return cb(null, true);
      }
      if (allowedOrigins.includes(origin)) return cb(null, true);
      return cb(new Error(`CORS bloqueado para origin: ${origin}`));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    // X-Motivo: el porqué de cada corrección o borrado (utils/motivo.js).
    allowedHeaders: ["Content-Type", "Authorization", "X-Motivo"],
  })
);

// Confirmar la conciliación de un mes manda todos sus movimientos juntos, cada uno
// con su propuesta: agosto de Falube eran 250 y 125 KB, y el tope de siempre
// (100 KB) lo rechazaba entero. No se parte en tandas porque es todo o nada.
app.use("/api/extractos/:id/conciliar", express.json({ limit: "3mb" }));
app.use(express.json());

// Archivos estáticos (comprobantes locales viejos; los nuevos van a Cloudinary)
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// Rate limit global de la API (freno anti-abuso; el login tiene además su propio límite).
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // Las pruebas hacen miles de pedidos seguidos contra el server local: con el
  // tope de producción, la batería empieza a fallar con 429 y parece un bug.
  max: process.env.NODE_ENV === "test" ? 1000000 : 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Demasiadas solicitudes. Esperá unos minutos." },
});
app.use("/api", apiLimiter);

// Desde acá, cada pedido sabe quién lo hizo: el registro de cambios lo lee para
// anotar el usuario y la ruta de cada cambio (utils/contextoPedido.js).
app.use(middlewareContexto);
// Corregir, anular o borrar pide el motivo (pedido de las contadoras, 23/11/2026).
app.use("/api", exigirMotivo);

// Fuera de Render y con una base que no es local, este servidor solo mira
// (utils/guardaEsquema.js → puedeEscribirDatos). Entrar sí se puede: el login
// es un POST que no cambia datos.
const SOLO_LECTURA = !puedeEscribirDatos();
if (SOLO_LECTURA) {
  console.warn("\n🔒 SOLO LECTURA: la base no es local y esto no es el servidor de Render. Se puede mirar, no cambiar datos.\n");
}
app.use("/api", (req, res, next) => {
  if (!SOLO_LECTURA || ["GET", "HEAD", "OPTIONS"].includes(req.method) || req.path === "/auth/login") return next();
  return res.status(403).json({
    message: "Este servidor está conectado a la base de producción desde afuera de Render y es de solo lectura. " +
      "Los datos de producción se cambian desde el sistema publicado, por las contadoras.",
  });
});

// Rutas
app.use("/api/auth", authRoutes);
app.use("/api/obras", obrasRoutes);
app.use("/api/obras", unificarObrasRoutes);
app.use("/api/gastos", gastosRoutes);
app.use("/api/cheques", chequesRoutes);
app.use("/api/gastos-admin", gastosAdminRoutes);
app.use("/api/certificados", certificadosRoutes);
app.use("/api/cobros-sin-imputar", cobrosSinImputarRoutes);
app.use("/api/seguros", segurosRoutes);
app.use("/api/proyeccion-caja", proyeccionCajaRoutes);
app.use("/api/usuarios", usuariosRoutes);
app.use("/api/whatsapp", whatsappRoutes);
app.use("/api/proveedores", proveedoresRoutes);
// El circuito de compras se mudó al Sistema de Compras (utils/sistemaCompras.js).
// Con COMPRAS_SEPARADO=true estas rutas no se atienden acá: los datos quedan en
// la base como estaban, pero se trabaja allá. Sin la variable, como siempre.
if (!comprasSeparado()) {
  app.use("/api/rubros", rubrosRoutes);
  app.use("/api/notas-pedido", notasPedidoRoutes);
  app.use("/api/cotizaciones", cotizacionesRoutes);
  app.use("/api/glosario", glosarioRoutes);
} else {
  app.use(["/api/rubros", "/api/notas-pedido", "/api/cotizaciones", "/api/glosario"], (req, res) =>
    res.status(410).json({ message: "Las notas de pedido, las cotizaciones, los rubros de materiales y el glosario están en el Sistema de Compras." }));
}
app.use("/api/extractos", extractosRoutes);
app.use("/api/mano-obra", manoObraRoutes);
app.use("/api/periodos", periodosRoutes);
app.use("/api/pagos", pagosRoutes);
app.use("/api/liquidaciones", liquidacionesRoutes);
app.use("/api/facturacion", facturacionRoutes);
app.use("/api/flujo-caja", flujoCajaRoutes);
app.use("/api/informes", informesRoutes);
app.use("/api/documentos-descontados", documentosDescontadosRoutes);
app.use("/api/obra-en-curso", obraEnCursoRoutes);
app.use("/api/panel", panelRoutes);
app.use("/api/fondo-reparo", fondoReparoRoutes);
app.use("/api/presupuesto", presupuestoRoutes);
app.use("/api/contabilidad", contabilidadRoutes);
app.use("/api/mis-comprobantes", misComprobantesRoutes);
app.use("/api/iva", ivaRoutes);
app.use("/api/cuentas-relacionadas", cuentasRelacionadasRoutes);
app.use("/api/inversiones", inversionesRoutes);
app.use("/api/intereses-ganados", interesesGanadosRoutes);
app.use("/api/catalogo-gastos", catalogoGastosRoutes);
app.use("/api/socios", sociosRoutes);
app.use("/api/rendiciones", rendicionesRoutes);
app.use("/api/cajas", cajasRoutes);
app.use("/api/saldos-a-favor", saldosAFavorRoutes);
app.use("/api/facturas-otra-empresa", facturasOtraEmpresaRoutes);
app.use("/api/chequeras", chequerasRoutes);
app.use("/api/lecturas", lecturasRoutes);
app.use("/api/moneda", monedaRoutes);
app.use("/api/cuentas-bancarias", cuentasBancariasRoutes);
app.use("/api/bancos", bancosRoutes);
app.use("/api/registro-cambios", registroCambiosRoutes);

app.get("/", (req, res) => res.send(`${empresa.sistema} - Backend funcionando.`));

// Manejador global de errores
app.use((err, req, res, next) => {
  // Queda en logs/AAAA-MM-DD.log con quién lo pidió y qué pidió: sin eso, un
  // "el viernes tiró error" no se puede reconstruir el lunes.
  registro.registrarErrorHttp(err, req);
  // Un archivo de más, demasiado grande o de un tipo no permitido, o un JSON
  // mal armado, es un error de quien lo manda (400) y el mensaje le sirve a la
  // contadora: antes salía "Error interno del servidor".
  const MULTER = {
    LIMIT_FILE_SIZE: "El archivo es demasiado grande.",
    LIMIT_FILE_COUNT: "Son demasiados archivos de una vez.",
    LIMIT_UNEXPECTED_FILE: "Llegó un archivo que no se esperaba.",
    LIMIT_PART_COUNT: "El pedido trae demasiadas partes.",
    LIMIT_FIELD_COUNT: "El pedido trae demasiados campos.",
  };
  if (err?.name === "MulterError") {
    return res.status(400).json({ message: MULTER[err.code] || "No se pudo recibir el archivo." });
  }
  if (err?.type === "entity.parse.failed") return res.status(400).json({ message: "Los datos llegaron mal armados." });
  if (err?.type === "entity.too.large") return res.status(413).json({ message: "Lo que se mandó es demasiado grande." });
  const status = err.status || err.statusCode || 500;
  // En producción no se filtra el detalle interno al cliente; queda solo en el
  // log. Los errores de quien pide (4xx) sí se muestran: son para la persona.
  res.status(status).json({
    message: isProd && status >= 500 ? "Error interno del servidor." : (err.message || "Error interno del servidor."),
  });
});

// Logs de entorno
console.log("🔍 Variables de entorno:");
console.log("   NODE_ENV:", process.env.NODE_ENV || "(no definido)");
console.log("   PORT:", process.env.PORT || "(no definido)");
console.log("   DB_HOST:", process.env.DB_HOST || "(no definido)");
console.log("   DB_PORT:", process.env.DB_PORT || "(no definido)");
console.log("   DB_NAME:", process.env.DB_NAME || "(no definido)");
console.log("   DB_USER:", process.env.DB_USER || "(no definido)");
console.log("   DB_PASSWORD:", process.env.DB_PASSWORD ? "✅ definido" : "❌ NO definido");
console.log("   JWT_SECRET:", process.env.JWT_SECRET ? "✅ definido" : "❌ NO definido");
console.log("   ULTRAMSG_INSTANCE:", process.env.ULTRAMSG_INSTANCE || "(no definido)");
console.log("   ULTRAMSG_TOKEN:", process.env.ULTRAMSG_TOKEN ? "✅ definido" : "❌ NO definido");
console.log("   WHATSAPP_DESTINO:", process.env.WHATSAPP_DESTINO || "(no definido)");
console.log("   WHATSAPP_CONTROL_GESTION:", process.env.WHATSAPP_CONTROL_GESTION || "(no definido)");
console.log("   WHATSAPP_COMPRAS:", process.env.WHATSAPP_COMPRAS || "(no definido)");
console.log("   EMAIL_CONTROL_GESTION:", process.env.EMAIL_CONTROL_GESTION || "(no definido)");
console.log("   EMAIL_COMPRAS:", process.env.EMAIL_COMPRAS || "(no definido)");
console.log("   EMAIL_CHEQUES_SEMANA:", process.env.EMAIL_CHEQUES_SEMANA || "(no definido)");
console.log("   SMTP_HOST:", process.env.SMTP_HOST || "(no definido)");

if (!process.env.JWT_SECRET) {
  console.error("⛔ JWT_SECRET no está definido.");
  process.exit(1);
}

// CRON: todos los lunes a las 8:00 AM. No en las pruebas, igual que el correo:
// un lunes a las 8, una corrida (o el servidor de desarrollo con el .env que
// tiene UltraMsg) mandaba un WhatsApp real con los cheques de la base local.
if (process.env.NODE_ENV !== "test") {
  cron.schedule(
    "0 8 * * 1",
    async () => {
      console.log("🕗 Cron ejecutando alerta de cheques...");
      await enviarAlertaWhatsApp();
    },
    { timezone: "America/Argentina/Buenos_Aires" }
  );
}

// CRON: los lunes a las 9, los cheques de la semana por correo, con Excel y
// PDF (utils/chequesAVencer.js, a EMAIL_CHEQUES_SEMANA). En modo test no corre:
// las pruebas levantan el servidor y un lunes a las 9 lo mandarían de verdad.
if (process.env.NODE_ENV !== "test") {
  cron.schedule(
    "0 9 * * 1",
    async () => {
      console.log("🕘 Cron enviando los cheques de la semana por correo...");
      const r = await enviarChequesDeLaSemana().catch((e) => ({ ok: false, message: e.message }));
      // Un aviso que no sale tiene que verse en el registro, no perderse en silencio.
      if (r.ok) console.log(`✅ ${r.message}`);
      else registro.error("EL CORREO DE CHEQUES DE LA SEMANA NO SALIÓ", r.message);
    },
    { timezone: "America/Argentina/Buenos_Aires" }
  );
}

// ── Backup automático ──────────────────────────────────────────────────────
// El script de backup existía pero había que acordarse de correrlo. Un backup
// que depende de que alguien se acuerde no es un backup.
//
// Corre en un proceso aparte a propósito: si mysqldump falla o tarda, el
// servidor sigue atendiendo. Se puede apagar con BACKUP_AUTO=false y cambiar
// el horario con BACKUP_CRON (default: todos los días a las 3 AM).
//
// En modo test no corre: las pruebas levantan el servidor y no tiene sentido
// que cada corrida dispare un dump.
if (process.env.NODE_ENV !== "test" && String(process.env.BACKUP_AUTO ?? "true") !== "false") {
  const horario = process.env.BACKUP_CRON || "0 3 * * *";
  cron.schedule(
    horario,
    () => {
      console.log("🗄  Cron ejecutando backup de la base...");
      const hijo = spawn(process.execPath, [path.join(__dirname, "scripts", "backup-db.mjs")], {
        cwd: __dirname,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let salida = "";
      hijo.stdout.on("data", (d) => (salida += d.toString()));
      hijo.stderr.on("data", (d) => (salida += d.toString()));
      hijo.on("close", (code) => {
        if (code === 0) console.log("🗄  " + (salida.match(/✅ Backup creado:.*/)?.[0] || "Backup OK"));
        // Un backup que falla en silencio es igual a no tener backup: se grita.
        else registro.error(`EL BACKUP FALLÓ (código ${code})`, salida.trim().slice(-800));
      });
    },
    { timezone: "America/Argentina/Buenos_Aires" }
  );
  console.log(`🗄  Backup automático activado (${horario}, hora Argentina)`);
}

// Conexión DB + servidor
sequelize
  .authenticate()
  .then(async () => {
    console.log("✅ Conexión a la base de datos OK");

    // sync() y las migraciones CAMBIAN el esquema. Contra una base remota
    // desde una máquina de desarrollo eso es la forma más fácil de romper
    // producción sin querer. El servidor atiende igual; lo único que no hace
    // es tocar la estructura. En Render va MIGRAR_EN_ARRANQUE=true.
    const guarda = avisarEnConsola();
    if (!guarda.permitido) {
      const pendientes = await migrator.pending();
      if (pendientes.length) {
        console.warn(
          `⚠️  Hay ${pendientes.length} migración(es) SIN APLICAR en esta base. ` +
          `El servidor va a andar, pero lo nuevo puede fallar hasta que se apliquen.`
        );
      }
      return;
    }

    // sync() solo CREA tablas nuevas (nunca altera/borra las existentes).
    await sequelize.sync();
    console.log("✅ Tablas sincronizadas");

    // Los cambios de esquema sobre tablas existentes van por migración
    // (sync no los aplica). Necesario para deployar seguro en Render.
    const pendientes = await migrator.pending();
    if (pendientes.length) {
      console.log(`🔧 Aplicando ${pendientes.length} migración(es) pendiente(s)...`);
      await migrator.up();
      console.log("✅ Migraciones aplicadas");
    } else {
      console.log("✅ Sin migraciones pendientes");
    }
  })
  .then(async () => {
    // Quién está dado de baja, para cortarle la sesión aunque la tenga abierta.
    await cargarBajas();
    app.listen(PORT, () => console.log(`✅ Servidor corriendo en puerto ${PORT}`));
  })
  .catch((err) => {
    console.error("⛔ Error de conexión DB:", err.message || err);
    setTimeout(() => process.exit(1), 1000);
  });