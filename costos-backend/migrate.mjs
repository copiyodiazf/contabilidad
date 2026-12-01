// CLI de migraciones. Ejemplos:
//   npm run migrate up        → aplica las pendientes
//   npm run migrate pending   → lista las que faltan
//   npm run migrate down      → revierte la última
import { migrator } from "./umzug.js";

migrator.runAsCLI();
