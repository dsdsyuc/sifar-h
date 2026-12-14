// SIFAR-H · API del servidor (Netlify Functions + Netlify Database)
// Cuentas individuales con contraseña, perfiles configurables por el Administrador maestro,
// atribuciones por usuario, servicios asignados, autorización de cambios al fondo fijo,
// catálogo por criticidad, CPM por hospital y ubicación, y libro de movimientos con
// validación de saldo dentro de una transacción.
import { getDatabase } from "@netlify/database";
import pg from "pg";
import { MIGRACIONES } from "./esquema.mjs";
import crypto from "node:crypto";
import semilla from "./semilla.json";

const CLUES = semilla.clues;
const UBS = ["ALM", "FH", "FCE"];
const TIPOS = {
  ALM: { REC: { s: 1 }, TR: { s: -1, dest: "ub" }, AJ: { s: 0, mot: 1 }, MER: { s: -1, mot: 1 } },
  FH: { SRV: { s: -1, dest: "srv" }, DEV: { s: 1, dest: "srv" }, TR: { s: -1, dest: "ub" }, REC: { s: 1 }, AJ: { s: 0, mot: 1 }, MER: { s: -1, mot: 1 } },
  FCE: { DIS: { s: -1, docReq: 1 }, TR: { s: -1, dest: "ub" }, AJ: { s: 0, mot: 1 }, MER: { s: -1, mot: 1 } },
};
const CLAVE_RE = /^\d{3}\.\d{3}\.\d{4}(\.\d{2})?$/;
const CRITICIDADES = ["Extrema", "Alta", "Media", "Sin clasificar"];

// Catálogo de atribuciones (permisos). El Administrador maestro tiene todas.
const PERMISOS = {
  consultar: "Consultar tablero, existencias, conciliación y monitoreo",
  exportar: "Descargar existencias y reportes (Excel, CSV, PDF)",
  mov_ALM: "Registrar movimientos y cortes del Almacén general",
  mov_FH: "Registrar movimientos, cortes y surtimientos de la Farmacia hospitalaria",
  mov_FCE: "Registrar movimientos, dispensación y cortes de la Farmacia de consulta externa",
  ctrl_conciliar: "Ajustar existencias de psicotrópicos y estupefacientes (actas de diferencia)",
  ff_corte: "Capturar el corte del fondo fijo de sus servicios",
  ff_solicitar: "Proponer cambios a la dotación del fondo fijo de sus servicios",
  ff_autorizar: "Autorizar o rechazar cambios a los fondos fijos",
  todos_servicios: "Operar todos los servicios (no solo los asignados)",
  req_crear: "Levantar requerimientos urgentes",
  req_resolver: "Confirmar la recepción de requerimientos",
  req_enterado: "Marcar enterado en requerimientos",
  escalamiento: "Atender el escalamiento y preparar anexos para oficio",
  usuarios_gestionar: "Dar de alta usuarios, asignar perfil y servicios, restablecer contraseñas",
  servicios_gestionar: "Dar de alta y modificar servicios",
  config_umbrales: "Ajustar los umbrales de días de inversión por criticidad",
  catalogo_cargar: "Cargar el catálogo por criticidad",
  cpm_cargar: "Cargar el CPM del hospital o de una ubicación",
  bitacora: "Descargar la bitácora",
  perfiles_gestionar: "Crear y modificar perfiles y sus atribuciones",
  atribuciones_usuario: "Activar o bloquear atribuciones de cualquier usuario, incluido el Administrador",
};
const TODOS = Object.keys(PERMISOS);
const SOLO_MAESTRO = ["perfiles_gestionar", "atribuciones_usuario"];
const PERFILES_BASE = [
  { id: "maestro", nombre: "Administrador maestro", descripcion: "Gestiona perfiles y atribuciones de todos los usuarios, incluido el Administrador", permisos: TODOS, sistema: true },
  { id: "admin", nombre: "Administración", descripcion: "Alta de usuarios, contraseñas, servicios, autorizaciones de fondo fijo, umbrales, catálogo y CPM", permisos: TODOS.filter((p) => !SOLO_MAESTRO.includes(p)), sistema: true },
  { id: "almacen", nombre: "Almacén general", descripcion: "Controla el Almacén general", permisos: ["consultar", "exportar", "mov_ALM", "req_enterado"] },
  { id: "farmacia", nombre: "Farmacia hospitalaria", descripcion: "Controla la Farmacia hospitalaria y surte los fondos fijos", permisos: ["consultar", "exportar", "mov_FH", "req_enterado", "req_resolver", "todos_servicios"] },
  { id: "consulta", nombre: "Farmacia de consulta externa", descripcion: "Controla la Farmacia de consulta externa", permisos: ["consultar", "exportar", "mov_FCE", "req_enterado"] },
  { id: "servicios", nombre: "Servicios (enfermería)", descripcion: "Opera el fondo fijo y los requerimientos de sus servicios asignados", permisos: ["consultar", "ff_corte", "ff_solicitar", "req_crear", "req_resolver", "req_enterado"] },
  { id: "sanitario", nombre: "Responsable sanitario", descripcion: "Concilia y firma diferencias en psicotrópicos y estupefacientes", permisos: ["consultar", "exportar", "ctrl_conciliar", "req_enterado"] },
  { id: "direccion", nombre: "Dirección del hospital", descripcion: "Consulta todo y atiende escalamientos", permisos: ["consultar", "exportar", "req_enterado", "escalamiento", "todos_servicios"] },
  { id: "supervision", nombre: "Supervisión estatal", descripcion: "Consulta indicadores y atiende escalamientos N4 y N5 (JSAS, DSDS)", permisos: ["consultar", "exportar", "req_enterado", "escalamiento"] },
  { id: "monitor", nombre: "Monitoreo (solo consulta)", descripcion: "Consulta sin registrar movimientos", permisos: ["consultar", "exportar", "req_enterado"] },
];
const UMBRALES_INICIALES = Object.fromEntries(CRITICIDADES.map((c) => [c, { r: 3, a: 8 }]));
const esCtrl = (c) => String(c).startsWith("040.");

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

/* ---------- Conexión: Supabase (si existe SUPABASE_DB_URL) o Netlify Database ---------- */
const USA_SUPABASE = !!process.env.SUPABASE_DB_URL;
let dbCache = null;
function pool() {
  if (dbCache) return dbCache;
  if (USA_SUPABASE) {
    let url;
    try { url = new URL(process.env.SUPABASE_DB_URL.trim()); }
    catch { throw new HttpError(500, "SUPABASE_DB_URL no es una cadena de conexión válida. Copie de nuevo la del Session pooler en Supabase."); }
    if (url.port === "6543") throw new HttpError(500, "SUPABASE_DB_URL usa el puerto 6543 (Transaction pooler). Use la cadena del Session pooler (puerto 5432).");
    if (/\[YOUR-PASSWORD\]/i.test(decodeURIComponent(url.password))) throw new HttpError(500, "En SUPABASE_DB_URL falta reemplazar [YOUR-PASSWORD] por la contraseña de la base de datos.");
    const sinSsl = url.searchParams.get("sslmode") === "disable"; // solo para pruebas locales
    url.searchParams.delete("sslmode");
    const ca = process.env.SUPABASE_CA_CERT;
    // Cada conexión nueva fija el esquema "sifar" antes de atender cualquier consulta
    class ClienteSifar extends pg.Client {
      connect(cb) {
        const p = super.connect().then(() => this.query("SET search_path TO sifar, public"));
        if (cb) { p.then(() => cb(null, this), (e) => cb(e)); return undefined; }
        return p;
      }
    }
    dbCache = new pg.Pool({
      Client: ClienteSifar,
      connectionString: url.toString(), max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000,
      ssl: sinSsl ? false : ca ? { ca: ca.replace(/\\n/g, "\n"), rejectUnauthorized: true } : { rejectUnauthorized: false },
    });
    dbCache.on("error", (e) => console.error("Conexión a Supabase:", e.message));
  } else {
    dbCache = getDatabase(process.env.SIFAR_DB_URL ? { connectionString: process.env.SIFAR_DB_URL } : undefined).pool;
  }
  return dbCache;
}

let esquemaListo = !USA_SUPABASE;
async function asegurarEsquema() {
  if (esquemaListo) return;
  const c = await pool().connect();
  try {
    await c.query("SELECT pg_advisory_lock(hashtext('sifar-esquema'))");
    await c.query("CREATE SCHEMA IF NOT EXISTS sifar");
    await c.query("SET search_path TO sifar, public");
    await c.query("CREATE TABLE IF NOT EXISTS sifar_migraciones (nombre TEXT PRIMARY KEY, aplicada TIMESTAMPTZ NOT NULL DEFAULT NOW())");
    const hechas = new Set((await c.query("SELECT nombre FROM sifar_migraciones")).rows.map((r) => r.nombre));
    for (const m of MIGRACIONES) {
      if (hechas.has(m.nombre)) continue;
      await c.query("BEGIN");
      try {
        await c.query(m.sql);
        await c.query("INSERT INTO sifar_migraciones (nombre) VALUES ($1)", [m.nombre]);
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw new Error(`Migración ${m.nombre}: ${e.message}`);
      }
    }
    // Defensa adicional: RLS activo y sin privilegios para los roles públicos de Supabase
    await c.query(`DO $$ DECLARE t record; BEGIN
      FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'sifar' LOOP
        EXECUTE format('ALTER TABLE sifar.%I ENABLE ROW LEVEL SECURITY', t.tablename);
      END LOOP;
      REVOKE ALL ON SCHEMA sifar FROM PUBLIC;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON SCHEMA sifar FROM anon; REVOKE ALL ON ALL TABLES IN SCHEMA sifar FROM anon;
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON SCHEMA sifar FROM authenticated; REVOKE ALL ON ALL TABLES IN SCHEMA sifar FROM authenticated;
      END IF;
    END $$`);
    esquemaListo = true;
  } finally {
    await c.query("SELECT pg_advisory_unlock(hashtext('sifar-esquema'))").catch(() => {});
    c.release();
  }
}
const q = (text, params) => pool().query(text, params);
const nuevoId = (p) => `${p}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
const texto = (v, max = 200) => String(v ?? "").trim().slice(0, max);

/* ---------- Siembra inicial (idempotente) ---------- */
let sembrado = false;
async function asegurarBase() {
  if (sembrado) return;
  await asegurarEsquema();
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtext('sifar-siembra'))");
    const firma = await c.query("SELECT 1 FROM config WHERE clave='firma'");
    if (!firma.rowCount) await c.query("INSERT INTO config (clave, valor) VALUES ('firma', $1)", [JSON.stringify(crypto.randomBytes(48).toString("base64url"))]);
    await c.query("INSERT INTO config (clave, valor) VALUES ('umbrales', $1) ON CONFLICT (clave) DO NOTHING", [JSON.stringify(UMBRALES_INICIALES)]);
    for (const p of PERFILES_BASE)
      await c.query("INSERT INTO perfiles (id, nombre, descripcion, permisos, sistema) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING", [p.id, p.nombre, p.descripcion, JSON.stringify(p.permisos), !!p.sistema]);
    // El perfil maestro siempre conserva todas las atribuciones, incluidas las que se agreguen en versiones nuevas
    await c.query("UPDATE perfiles SET permisos=$1, activo=TRUE WHERE id='maestro'", [JSON.stringify(TODOS)]);
    await c.query("INSERT INTO servicios (id, nombre) SELECT x.id, x.n FROM jsonb_to_recordset($1::jsonb) AS x(id text, n text) ON CONFLICT (id) DO NOTHING", [JSON.stringify(semilla.servicios)]);
    const cat = await c.query("SELECT count(*)::int n FROM catalogo");
    if (!cat.rows[0].n)
      await c.query(
        `INSERT INTO catalogo (clave, nombre, descripcion, grupo_cnis, grupo_terapeutico, criticidad, nivel_minimo, oncologica, controlado, fuente)
         SELECT x.c, x.n, x."desc", x.gc, x.g, x.p, x.nm, x.onc, x.ctrl, x.f FROM jsonb_to_recordset($1::jsonb) AS x(c text, n text, "desc" text, gc text, g text, p text, nm text, onc boolean, ctrl boolean, f text)
         ON CONFLICT (clave) DO NOTHING`,
        [JSON.stringify(semilla.catalogo)]
      );
    const cp = await c.query("SELECT count(*)::int n FROM cpm WHERE clues=$1", [CLUES]);
    if (!cp.rows[0].n) {
      const filas = Object.entries(semilla.haeao).filter(([, v]) => v.cpm > 0).map(([k, v]) => ({ c: k, cpm: v.cpm }));
      await c.query("INSERT INTO cpm (clues, ubicacion, clave, cpm, fuente, usuario) SELECT $1, '*', x.c, x.cpm, 'HAEAO-ABASTO-26NOV2026.xlsx', 'Carga inicial' FROM jsonb_to_recordset($2::jsonb) AS x(c text, cpm numeric)", [CLUES, JSON.stringify(filas)]);
    }
    const ff = await c.query("SELECT count(*)::int n FROM fondo_fijo");
    if (!ff.rows[0].n)
      await c.query("INSERT INTO fondo_fijo (servicio_id, clave, cantidad, observacion) SELECT x.s, x.c, x.q, x.o FROM jsonb_to_recordset($1::jsonb) AS x(s text, c text, q numeric, o text) ON CONFLICT DO NOTHING", [JSON.stringify(semilla.ff)]);
    const base = Object.fromEntries(Object.entries(semilla.haeao).map(([k, v]) => [k, v.ex]));
    await c.query(
      "INSERT INTO cortes (clues, ub, ts, archivo, hash, usuario, items, base) VALUES ($1,'FH','2026-11-26T16:00:00.000Z','HAEAO-ABASTO-26NOV2026.xlsx',NULL,'Carga inicial',$2,TRUE) ON CONFLICT (clues, ub) DO NOTHING",
      [CLUES, JSON.stringify(base)]
    );
    await c.query("COMMIT");
    sembrado = true;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
async function cfg(clave) { const r = await q("SELECT valor FROM config WHERE clave=$1", [clave]); return r.rows[0]?.valor; }

/* ---------- Contraseñas y sesiones ---------- */
function hashPass(pass, salt = crypto.randomBytes(16).toString("hex")) {
  return { salt, hash: crypto.scryptSync(String(pass), salt, 64).toString("hex") };
}
function passCorrecta(pass, salt, hash) {
  const h = crypto.scryptSync(String(pass), salt, 64);
  const b = Buffer.from(hash, "hex");
  return b.length === h.length && crypto.timingSafeEqual(b, h);
}
function validarPass(p) {
  if (String(p).length < 10) throw new HttpError(400, "La contraseña debe tener al menos 10 caracteres.");
  if (!/[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(p) || !/\d/.test(p)) throw new HttpError(400, "La contraseña debe combinar letras y números.");
}
function passTemporal() {
  const a = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  let s = "";
  for (const b of crypto.randomBytes(12)) s += a[b % a.length];
  return s.slice(0, 4) + "-" + s.slice(4, 8) + "-" + s.slice(8, 12) + "7";
}
let firmaCache = null;
async function secreto() {
  const env = process.env.SIFAR_SECRETO;
  if (env && env.length >= 32) return env;
  if (firmaCache) return firmaCache;
  await asegurarBase();
  return (firmaCache = await cfg("firma"));
}
const b64 = (s) => Buffer.from(s).toString("base64url");
async function firmar(payload) {
  const cuerpo = b64(JSON.stringify(payload));
  return `${cuerpo}.${crypto.createHmac("sha256", await secreto()).update(cuerpo).digest("base64url")}`;
}
function permisosEfectivos(u) {
  if (u.perfil_id === "maestro") return [...TODOS];
  if (!u.perfil_activo) return [];
  const set = new Set([...(u.perfil_permisos || []), ...(u.permisos_extra || [])].filter((p) => !SOLO_MAESTRO.includes(p)));
  for (const b of u.permisos_bloqueados || []) set.delete(b);
  return [...set];
}
async function sesion(req) {
  const h = req.headers.get("authorization") || "";
  const tok = h.startsWith("Bearer ") ? h.slice(7) : "";
  const [cuerpo, sig] = tok.split(".");
  if (!cuerpo || !sig) throw new HttpError(401, "Sesión no válida. Inicie sesión de nuevo.");
  const esperado = crypto.createHmac("sha256", await secreto()).update(cuerpo).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(esperado);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, "Sesión no válida. Inicie sesión de nuevo.");
  const p = JSON.parse(Buffer.from(cuerpo, "base64url").toString());
  if (!p.exp || p.exp < Date.now()) throw new HttpError(401, "La sesión venció. Inicie sesión de nuevo.");
  const r = await q(
    `SELECT u.*, pf.nombre AS perfil_nombre, pf.permisos AS perfil_permisos, pf.activo AS perfil_activo
     FROM usuarios u JOIN perfiles pf ON pf.id=u.perfil_id WHERE u.id=$1`, [p.id]);
  const u = r.rows[0];
  if (!u || !u.activo) throw new HttpError(401, "Su cuenta está desactivada. Consulte a la Administración.");
  if (u.version_sesion !== p.v) throw new HttpError(401, "Su sesión se cerró porque cambió su cuenta. Inicie sesión de nuevo.");
  u.permisos = permisosEfectivos(u);
  return u;
}
function exigir(u, ...permisos) {
  for (const p of permisos) if (!u.permisos.includes(p)) throw new HttpError(403, `Su cuenta no tiene la atribución: ${PERMISOS[p] || p}.`);
}
function exigirServicio(u, servicioId) {
  if (u.permisos.includes("todos_servicios")) return;
  if (!(u.servicios || []).includes(servicioId)) throw new HttpError(403, "Ese servicio no está asignado a su cuenta.");
}
const tiene = (u, p) => u.permisos.includes(p);
async function bitacora(c, u, accion, detalle) {
  await (c || pool()).query("INSERT INTO bitacora (usuario, perfil, accion, detalle, usuario_id) VALUES ($1,$2,$3,$4,$5)", [u.nombre, u.perfil_id, accion, detalle ?? null, u.id]);
}

/* ---------- Instalación y acceso ---------- */
async function instalacionNecesaria() {
  await asegurarBase();
  const r = await q("SELECT count(*)::int n FROM usuarios");
  return r.rows[0].n === 0;
}
async function instalar(req) {
  const { clave, nombre, usuario, password } = await req.json();
  const llave = process.env.SIFAR_CLAVE_ADMIN || "";
  if (!llave) throw new HttpError(403, "Falta capturar el valor de SIFAR_CLAVE_ADMIN en Netlify (Project configuration → Environment variables) y volver a desplegar.");
  const a = crypto.createHash("sha256").update(String(clave || "")).digest(), b = crypto.createHash("sha256").update(llave).digest();
  if (!crypto.timingSafeEqual(a, b)) { await new Promise((r) => setTimeout(r, 800)); throw new HttpError(401, "La llave de instalación no coincide con SIFAR_CLAVE_ADMIN."); }
  const u = texto(usuario, 40).toLowerCase(), n = texto(nombre, 100);
  if (!/^[a-z0-9._-]{3,40}$/.test(u)) throw new HttpError(400, "El usuario debe tener de 3 a 40 caracteres: letras, números, punto, guion o guion bajo.");
  if (n.length < 5) throw new HttpError(400, "Escriba el nombre completo.");
  validarPass(password);
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtext('sifar-instalacion'))");
    const r = await c.query("SELECT count(*)::int n FROM usuarios");
    if (r.rows[0].n) throw new HttpError(409, "La instalación ya se hizo. Inicie sesión.");
    const { salt, hash } = hashPass(password);
    const id = nuevoId("USR");
    await c.query("INSERT INTO usuarios (id, usuario, nombre, perfil_id, pass_hash, pass_salt, debe_cambiar, creado_por) VALUES ($1,$2,$3,'maestro',$4,$5,FALSE,'Instalación')", [id, u, n, hash, salt]);
    await c.query("INSERT INTO bitacora (usuario, perfil, accion, detalle, usuario_id) VALUES ($1,'maestro','instalacion',NULL,$2)", [n, id]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
  return json({ ok: true }, 201);
}
async function login(req) {
  await asegurarBase();
  const { usuario, password } = await req.json();
  const r = await q("SELECT * FROM usuarios WHERE usuario=$1", [texto(usuario, 40).toLowerCase()]);
  const u = r.rows[0];
  const falla = async () => { await new Promise((res) => setTimeout(res, 700)); throw new HttpError(401, "Usuario o contraseña incorrectos."); };
  if (!u) return falla();
  if (u.bloqueado_hasta && new Date(u.bloqueado_hasta) > new Date()) throw new HttpError(423, "Cuenta bloqueada por intentos fallidos. Intente de nuevo en 15 minutos o pida a la Administración que restablezca su contraseña.");
  if (!passCorrecta(password || "", u.pass_salt, u.pass_hash)) {
    await q("UPDATE usuarios SET intentos_fallidos=intentos_fallidos+1, bloqueado_hasta=CASE WHEN intentos_fallidos+1>=5 THEN NOW()+interval '15 minutes' ELSE NULL END WHERE id=$1", [u.id]);
    return falla();
  }
  if (!u.activo) throw new HttpError(403, "Su cuenta está desactivada. Consulte a la Administración.");
  await q("UPDATE usuarios SET intentos_fallidos=0, bloqueado_hasta=NULL, ultimo_acceso=NOW() WHERE id=$1", [u.id]);
  await q("INSERT INTO bitacora (usuario, perfil, accion, usuario_id) VALUES ($1,$2,'inicio_sesion',$3)", [u.nombre, u.perfil_id, u.id]);
  return json({ token: await firmar({ id: u.id, v: u.version_sesion, exp: Date.now() + 12 * 3600e3 }), debeCambiar: u.debe_cambiar });
}
async function cambiarPassword(req, u) {
  const { actual, nueva } = await req.json();
  if (!passCorrecta(actual || "", u.pass_salt, u.pass_hash)) throw new HttpError(401, "La contraseña actual no es correcta.");
  validarPass(nueva);
  if (actual === nueva) throw new HttpError(400, "La nueva contraseña debe ser distinta de la actual.");
  const { salt, hash } = hashPass(nueva);
  const r = await q("UPDATE usuarios SET pass_hash=$2, pass_salt=$3, debe_cambiar=FALSE, version_sesion=version_sesion+1 WHERE id=$1 RETURNING version_sesion", [u.id, hash, salt]);
  await bitacora(null, u, "cambio_contrasena", null);
  return json({ token: await firmar({ id: u.id, v: r.rows[0].version_sesion, exp: Date.now() + 12 * 3600e3 }) });
}
const vistaSesion = (u) => ({ id: u.id, usuario: u.usuario, nombre: u.nombre, perfil: u.perfil_id, perfilNombre: u.perfil_nombre, permisos: u.permisos, servicios: u.servicios, debeCambiar: u.debe_cambiar, clues: u.clues });

/* ---------- Datos de referencia ---------- */
async function revisiones() {
  const r = await q("SELECT nombre, rev::text AS rev, clock_timestamp() AS ahora FROM revisiones");
  const o = Object.fromEntries(r.rows.map((x) => [x.nombre, x.rev]));
  o.ahora = r.rows[0] ? new Date(r.rows[0].ahora).toISOString() : new Date().toISOString();
  return o;
}
async function datos(url) {
  const R = await revisiones();
  if (url.searchParams.get("rev") === R.datos) return json({ sinCambios: true, rev: R.datos });
  const [cat, cpm, srv, ff, um] = await Promise.all([
    q("SELECT * FROM catalogo WHERE activo ORDER BY clave"),
    q("SELECT ubicacion, clave, cpm::float AS cpm FROM cpm WHERE clues=$1", [CLUES]),
    q("SELECT id, nombre, activo FROM servicios WHERE clues=$1 ORDER BY nombre", [CLUES]),
    q("SELECT servicio_id, clave, cantidad::float AS cantidad, observacion, version, ts FROM fondo_fijo ORDER BY servicio_id, clave"),
    cfg("umbrales"),
  ]);
  const cpmH = {}, cpmUb = { ALM: {}, FH: {}, FCE: {} };
  for (const r of cpm.rows) (r.ubicacion === "*" ? cpmH : (cpmUb[r.ubicacion] ||= {}))[r.clave] = r.cpm;
  return json({
    rev: R.datos,
    clues: CLUES,
    cat: cat.rows.map((r) => {
      const h = semilla.haeao[r.clave] || {};
      const c = cpmH[r.clave] || 0;
      return { c: r.clave, n: r.nombre, desc: r.descripcion, g: r.grupo_terapeutico || r.grupo_cnis, gc: r.grupo_cnis, p: r.criticidad, nm: r.nivel_minimo, onc: r.oncologica, ctrl: r.controlado, cpm: c, h: c > 0 ? "C" : "S", ar: !!h.ar, u: h.u || null, s: !!h.s, f: r.fuente };
    }),
    cpmUb, servicios: srv.rows, ff: ff.rows, umbrales: um,
    urg: semilla.urg, sacia: semilla.sacia, cartera: semilla.cartera, excluidas: semilla.excluidas, correcciones: semilla.correcciones,
    permisosCatalogo: PERMISOS,
  });
}
async function estado(u, url) {
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  const R = await revisiones();
  const p = url.searchParams;
  const mismoE = p.get("rev") === R.estado, mismoC = p.get("revc") === R.cortes;
  if (mismoE && mismoC) return json({ sinCambios: true, revd: R.datos });
  const desde = p.get("desde") && !isNaN(Date.parse(p.get("desde"))) ? new Date(p.get("desde")).toISOString() : null;
  const out = { rev: R.estado, revc: R.cortes, revd: R.datos, ahora: R.ahora, servidor: R.ahora };
  if (!mismoC) {
    const co = await q("SELECT * FROM cortes WHERE clues=$1", [CLUES]);
    out.cortes = Object.fromEntries(co.rows.map((c) => [c.ub, { ts: iso(c.ts), archivo: c.archivo, hash: c.hash, uid: c.usuario, items: c.items, base: c.base }]));
  }
  if (!mismoE) {
    // Con "desde" solo viajan los movimientos nuevos o modificados (con 2 minutos de traslape por seguridad).
    // Sin "desde" viaja lo necesario para los saldos: lo posterior al último corte de cada ubicación y lo que sigue en tránsito.
    const mvSql = desde
      ? ["SELECT * FROM movimientos WHERE clues=$1 AND actualizado > $2::timestamptz - interval '2 minutes' ORDER BY ts", [CLUES, desde]]
      : [`SELECT m.* FROM movimientos m
          LEFT JOIN cortes co ON co.clues=m.clues AND co.ub=m.ub
          LEFT JOIN cortes cd ON cd.clues=m.clues AND cd.ub=m.dest
          WHERE m.clues=$1 AND (co.ts IS NULL OR m.ts > co.ts OR m.estado='transito' OR (m.rec_ts IS NOT NULL AND (cd.ts IS NULL OR m.rec_ts > cd.ts)))
          ORDER BY m.ts`, [CLUES]];
    const [mv, rq, me, fc, sol] = await Promise.all([
      q(...mvSql),
      q("SELECT * FROM requerimientos WHERE clues=$1 AND (estado <> 'resuelto' OR ts > NOW() - interval '30 days') ORDER BY ts DESC", [CLUES]),
      q("SELECT * FROM monitoreo_estado"),
      q("SELECT * FROM fondo_corte"),
      q("SELECT * FROM fondo_fijo_solicitudes ORDER BY ts DESC LIMIT 300"),
    ]);
    out.parcial = !!desde;
    out.movs = mv.rows.map((m) => ({ id: m.id, ts: iso(m.ts), ub: m.ub, tipo: m.tipo, folio: m.folio, uid: m.usuario, ref: m.ref, mot: m.mot, dest: m.dest, estado: m.estado, recTs: iso(m.rec_ts), recUid: m.rec_usuario, items: m.items }));
    out.reqs = rq.rows.map((r) => ({ id: r.id, ts: iso(r.ts), c: r.clave, n: r.nombre, q: r.cantidad, nivel: r.nivel, cr: r.criticidad, srv: r.servicio, srvId: r.servicio_id, mot: r.motivo, uid: r.usuario, estado: r.estado, enterados: r.enterados, resTs: iso(r.res_ts), resUid: r.res_usuario }));
    out.reqst = Object.fromEntries(me.rows.map((r) => [r.clave, { enterados: r.enterados, resuelto: r.res_ts ? { uid: r.res_usuario, ts: iso(r.res_ts) } : undefined }]));
    out.ffc = Object.fromEntries(fc.rows.map((f) => [f.servicio, { ts: iso(f.ts), uid: f.usuario, cont: f.contada }]));
    out.ffSol = sol.rows.map((s) => ({ id: s.id, srvId: s.servicio_id, ts: iso(s.ts), uid: s.usuario, cambios: s.cambios, motivo: s.motivo, estado: s.estado, resuelve: s.resuelve, resTs: iso(s.resuelve_ts), nota: s.nota }));
  }
  return json(out);
}

/* ---------- Libro de movimientos ---------- */
async function saldos(c, ub, claves) {
  // Solo se leen de la base las claves que intervienen en la operación, no el corte ni el historial completos
  const r = await c.query(
    "SELECT ts, (SELECT jsonb_object_agg(k, items->k) FROM unnest($3::text[]) k WHERE items ? k) AS items FROM cortes WHERE clues=$1 AND ub=$2",
    [CLUES, ub, claves]
  );
  const corte = r.rows[0];
  const cts = corte ? corte.ts : new Date(0);
  const out = {};
  for (const k of claves) out[k] = corte ? Number((corte.items || {})[k] || 0) : 0;
  const m = await c.query(
    `SELECT m.ub, m.tipo, m.dest, m.estado, m.ts, m.rec_ts, e AS it
     FROM movimientos m CROSS JOIN LATERAL jsonb_array_elements(m.items) e
     WHERE m.clues=$1 AND ((m.ub=$2 AND m.ts>$3) OR (m.dest=$2 AND m.estado='recibido' AND m.rec_ts>$3)) AND e->>'c' = ANY($4::text[])`,
    [CLUES, ub, cts, claves]
  );
  for (const mv of m.rows) {
    const t = TIPOS[mv.ub]?.[mv.tipo] || { s: 0 };
    for (const it of [mv.it]) {
      if (!(it.c in out)) continue;
      const qn = Number(it.q) || 0;
      if (mv.ub === ub && mv.ts > cts) out[it.c] += t.s === 0 ? qn : t.s * qn;
      if (mv.dest === ub && mv.estado === "recibido" && mv.rec_ts > cts) out[it.c] += qn;
    }
  }
  return out;
}
async function enTransaccion(llave, fn) {
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [llave]);
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}
async function claveValida(c) {
  if (!CLAVE_RE.test(c)) return false;
  const r = await q("SELECT 1 FROM catalogo WHERE clave=$1 AND activo", [c]);
  return r.rowCount > 0;
}
async function movimiento(req, u) {
  const b = await req.json();
  const ub = b.ub;
  if (!UBS.includes(ub)) throw new HttpError(400, "Ubicación no válida.");
  // El Responsable sanitario puede levantar actas (ajuste o merma) de controlados en cualquier ubicación
  const soloActaCtrl = !tiene(u, "mov_" + ub) && tiene(u, "ctrl_conciliar") && ["AJ", "MER"].includes(b.tipo)
    && Array.isArray(b.items) && b.items.length > 0 && b.items.every((i) => esCtrl(texto(i.c, 20)));
  if (!soloActaCtrl) exigir(u, "mov_" + ub);
  const t = TIPOS[ub][b.tipo];
  if (!t) throw new HttpError(400, "Tipo de movimiento no válido para esta ubicación.");
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length || items.length > 300) throw new HttpError(400, "El movimiento no tiene renglones válidos.");
  const limpios = [];
  for (const it of items) {
    const c = texto(it.c, 20);
    if (!(await claveValida(c))) throw new HttpError(400, `La clave ${c} no está en el catálogo maestro.`);
    const n = Math.trunc(Number(it.q));
    if (!Number.isFinite(n) || n === 0 || (t.s !== 0 && n < 0)) throw new HttpError(400, `Cantidad no válida en ${c}.`);
    const lote = texto(it.lote, 40);
    if (esCtrl(c) && !lote) throw new HttpError(400, `${c} es controlado: el lote es obligatorio.`);
    if (esCtrl(c) && b.tipo === "AJ" && !tiene(u, "ctrl_conciliar")) throw new HttpError(403, "Los ajustes de psicotrópicos y estupefacientes los registra el Responsable sanitario.");
    limpios.push({ c, q: n, lote, cad: texto(it.cad, 10) });
  }
  const ref = texto(b.ref), mot = texto(b.mot);
  if (t.docReq && !ref) throw new HttpError(400, "Falta el documento soporte (folio de receta).");
  if (t.mot && !mot) throw new HttpError(400, "Falta el motivo o la justificación.");
  let dest = null;
  if (t.dest === "ub") { dest = b.dest; if (!UBS.includes(dest) || dest === ub) throw new HttpError(400, "Destino no válido."); }
  if (t.dest === "srv") { dest = texto(b.dest, 80); if (!dest) throw new HttpError(400, "Indique el servicio."); }
  return enTransaccion("saldo-" + CLUES + ub, async (c) => {
    const salen = {};
    for (const it of limpios) { const delta = t.s === 0 ? it.q : t.s * it.q; if (delta < 0) salen[it.c] = (salen[it.c] || 0) - delta; }
    const claves = Object.keys(salen);
    if (claves.length) {
      const sal = await saldos(c, ub, claves);
      for (const k of claves) if (salen[k] > sal[k]) throw new HttpError(409, `Salida rechazada: el saldo de ${k} es ${sal[k]} y se intentaron descontar ${salen[k]}.`);
    }
    const id = nuevoId("MOV");
    const folio = `${ub}-${b.tipo}-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${id.slice(-6).toUpperCase()}`;
    await c.query(
      "INSERT INTO movimientos (id, ub, tipo, folio, usuario, ref, mot, dest, estado, items, clues, usuario_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
      [id, ub, b.tipo, folio, u.nombre, ref, mot, dest, t.dest === "ub" ? "transito" : "aplicado", JSON.stringify(limpios), CLUES, u.id]
    );
    await bitacora(c, u, "movimiento", { id, folio, ub, tipo: b.tipo });
    return json({ id, folio, saldos: await saldos(c, ub, limpios.map((i) => i.c)) }, 201);
  });
}
async function recibir(req, u) {
  const { id, acepta } = await req.json();
  const m = (await q("SELECT * FROM movimientos WHERE id=$1", [texto(id, 60)])).rows[0];
  if (!m) throw new HttpError(404, "La transferencia no existe.");
  exigir(u, "mov_" + m.dest);
  if (acepta && m.items.some((i) => esCtrl(i.c)) && (m.usuario_id ? m.usuario_id === u.id : m.usuario === u.nombre)) throw new HttpError(409, "Doble firma: la recepción de controlados debe confirmarla una persona distinta de la que envió.");
  return enTransaccion("saldo-" + CLUES + m.dest, async (c) => {
    const r = await c.query("UPDATE movimientos SET estado=$2, rec_ts=NOW(), rec_usuario=$3 WHERE id=$1 AND estado='transito' RETURNING id", [m.id, acepta ? "recibido" : "rechazado", u.nombre]);
    if (!r.rowCount) throw new HttpError(409, "La transferencia ya fue atendida.");
    if (!acepta)
      await c.query("INSERT INTO movimientos (id, ub, tipo, folio, usuario, ref, mot, estado, items, clues) VALUES ($1,$2,'AJ',$3,$4,$5,$6,'aplicado',$7,$8)",
        [nuevoId("MOV"), m.ub, m.folio + "-R", u.nombre, m.folio, "Reintegro por transferencia rechazada", JSON.stringify(m.items), CLUES]);
    await bitacora(c, u, acepta ? "recepcion" : "rechazo", { id: m.id, folio: m.folio });
    return json({ ok: true });
  });
}
async function corte(req, u) {
  const { ub, archivo, hash, items } = await req.json();
  if (!UBS.includes(ub)) throw new HttpError(400, "Ubicación no válida.");
  exigir(u, "mov_" + ub);
  const limpios = {};
  for (const [c, n] of Object.entries(items || {})) { const v = Number(n); if (CLAVE_RE.test(c) && Number.isFinite(v) && v >= 0) limpios[c] = v; }
  const n = Object.keys(limpios).length;
  if (!n) throw new HttpError(400, "El corte no trae claves válidas.");
  const actual = await q("SELECT hash FROM cortes WHERE clues=$1 AND ub=$2", [CLUES, ub]);
  if (hash && actual.rows[0]?.hash === hash) throw new HttpError(409, "Este mismo archivo ya se cargó como corte de esta ubicación.");
  const piezas = Object.values(limpios).reduce((a, b) => a + b, 0);
  return enTransaccion("saldo-" + CLUES + ub, async (c) => {
    await c.query(
      "INSERT INTO cortes (clues, ub, ts, archivo, hash, usuario, items, base) VALUES ($1,$2,NOW(),$3,$4,$5,$6,FALSE) ON CONFLICT (clues, ub) DO UPDATE SET ts=NOW(), archivo=$3, hash=$4, usuario=$5, items=$6, base=FALSE",
      [CLUES, ub, texto(archivo, 120), texto(hash, 80), u.nombre, JSON.stringify(limpios)]);
    await c.query("INSERT INTO cortes_historial (ub, ts, archivo, hash, usuario, claves, piezas, clues) VALUES ($1,NOW(),$2,$3,$4,$5,$6,$7)", [ub, texto(archivo, 120), texto(hash, 80), u.nombre, n, piezas, CLUES]);
    await bitacora(c, u, "corte", { ub, claves: n, piezas });
    return json({ ok: true, claves: n, piezas });
  });
}

/* ---------- Requerimientos ---------- */
async function requerimiento(req, u) {
  exigir(u, "req_crear");
  const b = await req.json();
  const c = texto(b.c, 20);
  const d = (await q("SELECT * FROM catalogo WHERE clave=$1 AND activo", [c])).rows[0];
  if (!d) throw new HttpError(400, "La clave no está en el catálogo maestro.");
  const nivel = ["Vital", "Urgente", "Adicional"].includes(b.nivel) ? b.nivel : null;
  if (!nivel) throw new HttpError(400, "Nivel no válido.");
  const n = Math.trunc(Number(b.q));
  if (!(n > 0)) throw new HttpError(400, "Cantidad no válida.");
  const mot = texto(b.mot);
  const s = (await q("SELECT * FROM servicios WHERE id=$1 AND activo", [texto(b.srvId, 60)])).rows[0];
  if (!s) throw new HttpError(400, "Seleccione un servicio válido.");
  exigirServicio(u, s.id);
  if (!mot) throw new HttpError(400, "Falta el motivo.");
  const id = nuevoId("REQ");
  await q("INSERT INTO requerimientos (id, clave, nombre, cantidad, nivel, criticidad, servicio, servicio_id, motivo, usuario, clues) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    [id, c, d.nombre, n, nivel, nivel === "Vital" ? "Extrema" : d.criticidad, s.nombre, s.id, mot, u.nombre, CLUES]);
  await bitacora(null, u, "requerimiento", { id, c, nivel, servicio: s.id });
  return json({ id }, 201);
}
async function accionRequerimiento(req, u) {
  const { key, origen, accion } = await req.json();
  const k = texto(key, 60);
  if (accion === "enterado") {
    exigir(u, "req_enterado");
    const marca = JSON.stringify({ [u.nombre]: new Date().toISOString() });
    if (origen === "SIFAR-H") await q("UPDATE requerimientos SET enterados = enterados || $2::jsonb WHERE id=$1", [k, marca]);
    else await q("INSERT INTO monitoreo_estado (clave, enterados) VALUES ($1,$2::jsonb) ON CONFLICT (clave) DO UPDATE SET enterados = monitoreo_estado.enterados || $2::jsonb", [k, marca]);
  } else if (accion === "resuelto") {
    exigir(u, "req_resolver");
    if (origen === "SIFAR-H") {
      const r = (await q("SELECT servicio_id FROM requerimientos WHERE id=$1", [k])).rows[0];
      if (!r) throw new HttpError(404, "El requerimiento no existe.");
      if (r.servicio_id) exigirServicio(u, r.servicio_id);
      await q("UPDATE requerimientos SET estado='resuelto', res_ts=NOW(), res_usuario=$2 WHERE id=$1 AND estado<>'resuelto'", [k, u.nombre]);
    } else {
      exigir(u, "todos_servicios");
      await q("INSERT INTO monitoreo_estado (clave, res_ts, res_usuario) VALUES ($1,NOW(),$2) ON CONFLICT (clave) DO UPDATE SET res_ts=NOW(), res_usuario=$2", [k, u.nombre]);
    }
  } else throw new HttpError(400, "Acción no válida.");
  await bitacora(null, u, "requerimiento_" + accion, { key: k, origen });
  return json({ ok: true });
}

/* ---------- Fondos fijos ---------- */
async function fondoCorte(req, u) {
  exigir(u, "ff_corte");
  const { servicio, cont } = await req.json();
  const s = texto(servicio, 60);
  exigirServicio(u, s);
  if (!cont || typeof cont !== "object") throw new HttpError(400, "Datos de corte incompletos.");
  await q("INSERT INTO fondo_corte (servicio, ts, usuario, contada) VALUES ($1,NOW(),$2,$3) ON CONFLICT (servicio) DO UPDATE SET ts=NOW(), usuario=$2, contada=$3", [s, u.nombre, JSON.stringify(cont)]);
  await bitacora(null, u, "fondo_corte", { servicio: s });
  return json({ ok: true });
}
async function ffSolicitud(req, u) {
  exigir(u, "ff_solicitar");
  const { srvId, cambios, motivo } = await req.json();
  const s = texto(srvId, 60);
  if (!(await q("SELECT 1 FROM servicios WHERE id=$1", [s])).rowCount) throw new HttpError(400, "Servicio no válido.");
  exigirServicio(u, s);
  const lista = [];
  for (const x of Array.isArray(cambios) ? cambios : []) {
    const c = texto(x.c, 20), n = Number(x.q);
    if (!(await claveValida(c))) throw new HttpError(400, `La clave ${c} no está en el catálogo maestro.`);
    if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `Cantidad no válida en ${c}.`);
    lista.push({ c, q: n });
  }
  if (!lista.length) throw new HttpError(400, "La solicitud no trae cambios.");
  const mot = texto(motivo, 300);
  if (!mot) throw new HttpError(400, "Explique el motivo del cambio.");
  const id = nuevoId("FFS");
  await q("INSERT INTO fondo_fijo_solicitudes (id, servicio_id, usuario, cambios, motivo) VALUES ($1,$2,$3,$4,$5)", [id, s, u.nombre, JSON.stringify(lista), mot]);
  await bitacora(null, u, "ff_solicitud", { id, servicio: s, renglones: lista.length });
  return json({ id }, 201);
}
async function ffResolver(req, u) {
  exigir(u, "ff_autorizar");
  const { id, autoriza, nota } = await req.json();
  return enTransaccion("ff-" + id, async (c) => {
    const s = (await c.query("SELECT * FROM fondo_fijo_solicitudes WHERE id=$1 FOR UPDATE", [texto(id, 60)])).rows[0];
    if (!s) throw new HttpError(404, "La solicitud no existe.");
    if (s.estado !== "pendiente") throw new HttpError(409, "La solicitud ya fue resuelta.");
    if (autoriza) {
      for (const x of s.cambios) {
        if (x.q === 0) await c.query("DELETE FROM fondo_fijo WHERE servicio_id=$1 AND clave=$2", [s.servicio_id, x.c]);
        else await c.query(
          "INSERT INTO fondo_fijo (servicio_id, clave, cantidad, observacion) VALUES ($1,$2,$3,'') ON CONFLICT (servicio_id, clave) DO UPDATE SET cantidad=$3, version=fondo_fijo.version+1, ts=NOW()",
          [s.servicio_id, x.c, x.q]);
      }
    }
    await c.query("UPDATE fondo_fijo_solicitudes SET estado=$2, resuelve=$3, resuelve_ts=NOW(), nota=$4 WHERE id=$1", [s.id, autoriza ? "autorizada" : "rechazada", u.nombre, texto(nota, 300)]);
    await bitacora(c, u, autoriza ? "ff_autoriza" : "ff_rechaza", { id: s.id, servicio: s.servicio_id });
    return json({ ok: true });
  });
}

/* ---------- Configuración: umbrales, CPM, catálogo ---------- */
async function umbrales(req, u) {
  exigir(u, "config_umbrales");
  const b = await req.json();
  const out = {};
  for (const c of CRITICIDADES) {
    const r = Math.trunc(Number(b?.[c]?.r)), a = Math.trunc(Number(b?.[c]?.a));
    if (!(r >= 1 && a > r && a <= 365)) throw new HttpError(400, `Umbrales no válidos para ${c}: el desabasto debe ser de al menos 1 día y el abasto mayor que el desabasto.`);
    out[c] = { r, a };
  }
  await q("INSERT INTO config (clave, valor, ts) VALUES ('umbrales',$1,NOW()) ON CONFLICT (clave) DO UPDATE SET valor=$1, ts=NOW()", [JSON.stringify(out)]);
  await bitacora(null, u, "umbrales", out);
  return json({ ok: true, umbrales: out });
}
async function cargarCpm(req, u) {
  exigir(u, "cpm_cargar");
  const { ubicacion, items, archivo } = await req.json();
  const ub = ["*", ...UBS].includes(ubicacion) ? ubicacion : null;
  if (!ub) throw new HttpError(400, "Ubicación no válida.");
  const filas = Object.entries(items || {}).filter(([c, v]) => CLAVE_RE.test(c) && Number.isFinite(Number(v)) && Number(v) >= 0).map(([c, v]) => ({ c, cpm: Number(v) }));
  if (!filas.length) throw new HttpError(400, "El archivo no trae claves con CPM válido.");
  return enTransaccion("cpm-" + ub, async (c) => {
    await c.query("DELETE FROM cpm WHERE clues=$1 AND ubicacion=$2", [CLUES, ub]);
    await c.query("INSERT INTO cpm (clues, ubicacion, clave, cpm, fuente, usuario) SELECT $1,$2,x.c,x.cpm,$3,$4 FROM jsonb_to_recordset($5::jsonb) AS x(c text, cpm numeric)", [CLUES, ub, texto(archivo, 120), u.nombre, JSON.stringify(filas)]);
    await bitacora(c, u, "cpm", { ubicacion: ub, claves: filas.length, archivo: texto(archivo, 120) });
    return json({ ok: true, claves: filas.length });
  });
}
async function cargarCatalogo(req, u) {
  exigir(u, "catalogo_cargar");
  const { items, archivo } = await req.json();
  const filas = [];
  for (const x of Array.isArray(items) ? items : []) {
    const c = texto(x.c, 20);
    if (!CLAVE_RE.test(c)) continue;
    const p = CRITICIDADES.includes(x.p) ? x.p : "Sin clasificar";
    const gc = texto(x.gc, 60);
    filas.push({ c, n: texto(x.n, 70) || c, desc: texto(x.desc, 160), gc, g: texto(x.g, 60), p, nm: texto(x.nm, 30), onc: !!x.onc, ctrl: gc.startsWith("040") || c.startsWith("040."), f: texto(archivo, 120) });
  }
  if (!filas.length) throw new HttpError(400, "El archivo no trae claves válidas.");
  await q(
    `INSERT INTO catalogo (clave, nombre, descripcion, grupo_cnis, grupo_terapeutico, criticidad, nivel_minimo, oncologica, controlado, fuente)
     SELECT x.c, x.n, x."desc", x.gc, x.g, x.p, x.nm, x.onc, x.ctrl, x.f FROM jsonb_to_recordset($1::jsonb) AS x(c text, n text, "desc" text, gc text, g text, p text, nm text, onc boolean, ctrl boolean, f text)
     ON CONFLICT (clave) DO UPDATE SET nombre=EXCLUDED.nombre, descripcion=EXCLUDED.descripcion, grupo_cnis=EXCLUDED.grupo_cnis, grupo_terapeutico=EXCLUDED.grupo_terapeutico, criticidad=EXCLUDED.criticidad, nivel_minimo=EXCLUDED.nivel_minimo, oncologica=EXCLUDED.oncologica, controlado=EXCLUDED.controlado, fuente=EXCLUDED.fuente, activo=TRUE`,
    [JSON.stringify(filas)]);
  await bitacora(null, u, "catalogo", { claves: filas.length, archivo: texto(archivo, 120) });
  return json({ ok: true, claves: filas.length });
}

/* ---------- Administración de usuarios, perfiles y servicios ---------- */
async function adminListado(u) {
  if (!tiene(u, "usuarios_gestionar") && !tiene(u, "perfiles_gestionar")) throw new HttpError(403, "Su cuenta no administra usuarios.");
  const [us, pf, sv] = await Promise.all([
    q("SELECT id, usuario, nombre, perfil_id, servicios, permisos_extra, permisos_bloqueados, debe_cambiar, activo, bloqueado_hasta, creado_por, creado_ts, ultimo_acceso FROM usuarios ORDER BY nombre"),
    q("SELECT * FROM perfiles ORDER BY sistema DESC, nombre"),
    q("SELECT * FROM servicios ORDER BY nombre"),
  ]);
  return json({ usuarios: us.rows, perfiles: pf.rows, servicios: sv.rows, permisos: PERMISOS, soloMaestro: SOLO_MAESTRO });
}
async function puedeAdministrar(actor, objetivo, perfilNuevo) {
  if (actor.perfil_id === "maestro") return;
  exigir(actor, "usuarios_gestionar");
  const protegidos = ["maestro", "admin"];
  if (objetivo && protegidos.includes(objetivo.perfil_id)) throw new HttpError(403, "Solo el Administrador maestro modifica cuentas de Administración.");
  if (perfilNuevo && protegidos.includes(perfilNuevo)) throw new HttpError(403, "Solo el Administrador maestro asigna los perfiles de Administración.");
}
async function adminUsuario(req, u) {
  const b = await req.json();
  const perfil = texto(b.perfil_id, 40);
  const pf = (await q("SELECT * FROM perfiles WHERE id=$1", [perfil])).rows[0];
  if (!pf) throw new HttpError(400, "Perfil no válido.");
  if (perfil === "maestro" && u.perfil_id !== "maestro") throw new HttpError(403, "Solo el Administrador maestro crea otra cuenta maestra.");
  const servicios = Array.isArray(b.servicios) ? b.servicios.map((x) => texto(x, 60)) : [];
  if (servicios.length) {
    const r = await q("SELECT count(*)::int n FROM servicios WHERE id = ANY($1)", [servicios]);
    if (r.rows[0].n !== servicios.length) throw new HttpError(400, "Hay servicios no válidos en la asignación.");
  }
  const nombre = texto(b.nombre, 100);
  if (nombre.length < 5) throw new HttpError(400, "Escriba el nombre completo.");
  if (b.id) {
    const obj = (await q("SELECT * FROM usuarios WHERE id=$1", [texto(b.id, 60)])).rows[0];
    if (!obj) throw new HttpError(404, "El usuario no existe.");
    await puedeAdministrar(u, obj, perfil !== obj.perfil_id ? perfil : null);
    if (obj.id === u.id && (b.activo === false || perfil !== obj.perfil_id)) throw new HttpError(400, "No puede desactivar ni cambiar el perfil de su propia cuenta.");
    if (obj.perfil_id === "maestro" && (perfil !== "maestro" || b.activo === false)) {
      const r = await q("SELECT count(*)::int n FROM usuarios WHERE perfil_id='maestro' AND activo AND id<>$1", [obj.id]);
      if (!r.rows[0].n) throw new HttpError(400, "Debe quedar al menos un Administrador maestro activo.");
    }
    const cambiaAcceso = perfil !== obj.perfil_id || (b.activo === false && obj.activo);
    await q("UPDATE usuarios SET nombre=$2, perfil_id=$3, servicios=$4, activo=$5, version_sesion=version_sesion+$6 WHERE id=$1",
      [obj.id, nombre, perfil, JSON.stringify(servicios), b.activo !== false, cambiaAcceso ? 1 : 0]);
    await bitacora(null, u, "usuario_modificado", { id: obj.id, usuario: obj.usuario, perfil, activo: b.activo !== false, servicios });
    return json({ ok: true });
  }
  await puedeAdministrar(u, null, perfil);
  const usuario = texto(b.usuario, 40).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(usuario)) throw new HttpError(400, "El usuario debe tener de 3 a 40 caracteres: letras, números, punto, guion o guion bajo.");
  if ((await q("SELECT 1 FROM usuarios WHERE usuario=$1", [usuario])).rowCount) throw new HttpError(409, "Ese nombre de usuario ya existe.");
  const temporal = passTemporal();
  const { salt, hash } = hashPass(temporal);
  const id = nuevoId("USR");
  await q("INSERT INTO usuarios (id, usuario, nombre, perfil_id, servicios, pass_hash, pass_salt, debe_cambiar, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8)",
    [id, usuario, nombre, perfil, JSON.stringify(servicios), hash, salt, u.nombre]);
  await bitacora(null, u, "usuario_alta", { id, usuario, perfil, servicios });
  return json({ id, usuario, temporal }, 201);
}
async function adminReset(req, u) {
  const { id } = await req.json();
  const obj = (await q("SELECT * FROM usuarios WHERE id=$1", [texto(id, 60)])).rows[0];
  if (!obj) throw new HttpError(404, "El usuario no existe.");
  await puedeAdministrar(u, obj, null);
  const temporal = passTemporal();
  const { salt, hash } = hashPass(temporal);
  await q("UPDATE usuarios SET pass_hash=$2, pass_salt=$3, debe_cambiar=TRUE, intentos_fallidos=0, bloqueado_hasta=NULL, version_sesion=version_sesion+1 WHERE id=$1", [obj.id, hash, salt]);
  await bitacora(null, u, "contrasena_restablecida", { id: obj.id, usuario: obj.usuario });
  return json({ usuario: obj.usuario, temporal });
}
async function adminAtribuciones(req, u) {
  exigir(u, "atribuciones_usuario");
  const { id, extra, bloqueados } = await req.json();
  const obj = (await q("SELECT * FROM usuarios WHERE id=$1", [texto(id, 60)])).rows[0];
  if (!obj) throw new HttpError(404, "El usuario no existe.");
  if (obj.perfil_id === "maestro") throw new HttpError(400, "Las atribuciones del Administrador maestro no se pueden bloquear.");
  const ok = (l) => (Array.isArray(l) ? l : []).filter((p) => TODOS.includes(p) && !SOLO_MAESTRO.includes(p));
  await q("UPDATE usuarios SET permisos_extra=$2, permisos_bloqueados=$3, version_sesion=version_sesion+1 WHERE id=$1", [obj.id, JSON.stringify(ok(extra)), JSON.stringify(ok(bloqueados))]);
  await bitacora(null, u, "atribuciones", { id: obj.id, usuario: obj.usuario, extra: ok(extra), bloqueados: ok(bloqueados) });
  return json({ ok: true });
}
async function adminPerfil(req, u) {
  exigir(u, "perfiles_gestionar");
  const b = await req.json();
  const id = texto(b.id, 40).toLowerCase();
  if (!/^[a-z0-9_-]{3,40}$/.test(id)) throw new HttpError(400, "El identificador del perfil debe tener de 3 a 40 letras minúsculas, números, guion o guion bajo.");
  if (id === "maestro") throw new HttpError(400, "El perfil de Administrador maestro no se modifica.");
  const nombre = texto(b.nombre, 80);
  if (!nombre) throw new HttpError(400, "Escriba el nombre del perfil.");
  const permisos = (Array.isArray(b.permisos) ? b.permisos : []).filter((p) => TODOS.includes(p) && !SOLO_MAESTRO.includes(p));
  await q(
    "INSERT INTO perfiles (id, nombre, descripcion, permisos, activo) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO UPDATE SET nombre=$2, descripcion=$3, permisos=$4, activo=$5, ts=NOW()",
    [id, nombre, texto(b.descripcion, 200), JSON.stringify(permisos), b.activo !== false]);
  await q("UPDATE usuarios SET version_sesion=version_sesion+1 WHERE perfil_id=$1", [id]);
  await bitacora(null, u, "perfil", { id, nombre, permisos, activo: b.activo !== false });
  return json({ ok: true });
}
async function adminServicio(req, u) {
  exigir(u, "servicios_gestionar");
  const b = await req.json();
  const nombre = texto(b.nombre, 80);
  if (nombre.length < 3) throw new HttpError(400, "Escriba el nombre del servicio.");
  const id = b.id ? texto(b.id, 60) : nombre.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  await q("INSERT INTO servicios (id, nombre, activo, clues) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE SET nombre=$2, activo=$3", [id, nombre, b.activo !== false, CLUES]);
  await bitacora(null, u, "servicio", { id, nombre, activo: b.activo !== false });
  return json({ ok: true, id });
}
async function bitacoraCsv(u) {
  exigir(u, "bitacora");
  const r = await q("SELECT ts, usuario, perfil, accion, detalle FROM bitacora ORDER BY ts DESC LIMIT 10000");
  const e = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = ["Fecha,Usuario,Perfil,Accion,Detalle", ...r.rows.map((x) => [new Date(x.ts).toISOString(), x.usuario, x.perfil, x.accion, JSON.stringify(x.detalle ?? "")].map(e).join(","))].join("\n");
  return new Response("﻿" + csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=bitacora_sifar-h.csv" } });
}

/* ---------- Enrutador ---------- */
export default async (req) => {
  const ruta = new URL(req.url).pathname.replace(/^\/api\/?/, "");
  const M = req.method;
  try {
    if (ruta === "instalacion" && M === "GET") return json({ necesaria: await instalacionNecesaria() });
    if (ruta === "instalacion" && M === "POST") { await asegurarBase(); return await instalar(req); }
    if (ruta === "login" && M === "POST") return await login(req);
    await asegurarBase();
    const u = await sesion(req);
    if (ruta === "sesion" && M === "GET") return json(vistaSesion(u));
    if (ruta === "cambiar-password" && M === "POST") return await cambiarPassword(req, u);
    if (u.debe_cambiar) throw new HttpError(428, "Debe cambiar su contraseña temporal antes de continuar.");
    exigir(u, "consultar");
    const rutas = {
      "GET datos": () => datos(new URL(req.url)),
      "GET estado": () => estado(u, new URL(req.url)),
      "POST movimiento": () => movimiento(req, u),
      "POST recibir": () => recibir(req, u),
      "POST corte": () => corte(req, u),
      "POST requerimiento": () => requerimiento(req, u),
      "POST requerimiento-accion": () => accionRequerimiento(req, u),
      "POST fondo-corte": () => fondoCorte(req, u),
      "POST ff-solicitud": () => ffSolicitud(req, u),
      "POST ff-resolver": () => ffResolver(req, u),
      "POST umbrales": () => umbrales(req, u),
      "POST cpm": () => cargarCpm(req, u),
      "POST catalogo": () => cargarCatalogo(req, u),
      "GET admin/listado": () => adminListado(u),
      "POST admin/usuario": () => adminUsuario(req, u),
      "POST admin/reset": () => adminReset(req, u),
      "POST admin/atribuciones": () => adminAtribuciones(req, u),
      "POST admin/perfil": () => adminPerfil(req, u),
      "POST admin/servicio": () => adminServicio(req, u),
      "GET bitacora": () => bitacoraCsv(u),
    };
    const fn = rutas[`${M} ${ruta}`];
    if (!fn) throw new HttpError(404, "Ruta no encontrada.");
    return await fn();
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Error interno del servidor. Revise los registros de la función en Netlify." }, 500);
  }
};

export const config = { path: "/api/*" };
