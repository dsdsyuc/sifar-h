// Copia las migraciones SQL a un módulo que la función puede aplicar por sí misma en Supabase.
// Netlify lo ejecuta en cada publicación (build command), así hay una sola fuente: netlify/database/migrations.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const dir = new URL("../netlify/database/migrations/", import.meta.url);
const migraciones = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()
  .map((f) => ({ nombre: f.replace(/\.sql$/, ""), sql: readFileSync(new URL(f, dir), "utf8") }));
writeFileSync(new URL("../netlify/functions/esquema.mjs", import.meta.url),
  "// Generado por scripts/generar-esquema.mjs a partir de netlify/database/migrations. No editar a mano.\n" +
  `export const MIGRACIONES = ${JSON.stringify(migraciones, null, 1)};\n`);
console.log(`esquema.mjs: ${migraciones.length} migraciones`);
