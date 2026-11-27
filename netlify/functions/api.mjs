// SIFAR-H · API del servidor (Netlify Functions + Netlify Database)
// Todas las rutas viven bajo /api/*. Cada movimiento se valida aquí contra el saldo
// real de la ubicación, dentro de una transacción, para que dos usuarios no puedan
// sacar la misma existencia al mismo tiempo.
import { getDatabase } from "@netlify/database";
import crypto from "node:crypto";
import datos from "./datos.json";

const UBS = ["ALM", "FH", "FCE"];
const TIPOS = {
  ALM: { REC: { s: 1 }, TR: { s: -1, dest: "ub" }, AJ: { s: 0, mot: 1 }, MER: { s: -1, mot: 1 } },
  FH: { SRV: { s: -1, dest: "srv" }, DEV: { s: 1, dest: "srv" }, TR: { s: -1, dest: "ub" }, REC: { s: 1 }, AJ: { s: 0, mot: 1 }, MER: { s: -1, mot: 1 } },
  FCE: { DIS: { s: -1, docReq: 1 }, TR: { s: -1, dest: "ub" }, AJ: { s: 0, mot: 1 }, MER: { s: -1, mot: 1 } },
};
// Perfil → ubicación que puede mover
const PERFIL_UB = { almacen: "ALM", farmacia: "FH", consulta: "FCE" };
const PERFILES = ["admin", "almacen", "farmacia", "consulta", "servicios", "monitor"];
const CLAVE_RE = /^0\d0\.\d{3}\.\d{4}\.\d{2}$/;
const CAT = new Map(datos.cat.map((d) => [d.c, d]));
const BASE_FH_TS = "2026-11-26T16:00:00.000Z";
const esCtrl = (c) => String(c).startsWith("040.");

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

let dbCache = null;
function pool() {
  if (!dbCache) dbCache = getDatabase(process.env.SIFAR_DB_URL ? { connectionString: process.env.SIFAR_DB_URL } : undefined);
  return dbCache.pool;
}

/* ---------- Autenticación ---------- */
function secreto() {
  const s = process.env.SIFAR_SECRETO;
  if (!s || s.length < 32) throw new HttpError(500, "Falta configurar SIFAR_SECRETO (mínimo 32 caracteres).");
  return s;
}
const b64 = (s) => Buffer.from(s).toString("base64url");
function firmar(payload) {
  const cuerpo = b64(JSON.stringify(payload));
  const sig = crypto.createHmac("sha256", secreto()).update(cuerpo).digest("base64url");
  return `${cuerpo}.${sig}`;
}
function verificar(req) {
  const h = req.headers.get("authorization") || "";
  const tok = h.startsWith("Bearer ") ? h.slice(7) : "";
  const [cuerpo, sig] = tok.split(".");
  if (!cuerpo || !sig) throw new HttpError(401, "Sesión no válida. Inicie sesión de nuevo.");
  const esperado = crypto.createHmac("sha256", secreto()).update(cuerpo).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(esperado);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, "Sesión no válida. Inicie sesión de nuevo.");
  const p = JSON.parse(Buffer.from(cuerpo, "base64url").toString());
  if (!p.exp || p.exp < Date.now()) throw new HttpError(401, "La sesión venció. Inicie sesión de nuevo.");
  return p; // { u: usuario, p: perfil, exp }
}
function claveDePerfil(perfil) { return process.env["SIFAR_CLAVE_" + perfil.toUpperCase()] || ""; }
function igualSeguro(x, y) {
  const a = crypto.createHash("sha256").update(String(x)).digest();
  const b = crypto.createHash("sha256").update(String(y)).digest();
  return crypto.timingSafeEqual(a, b);
}

/* ---------- Utilidades de datos ---------- */
async function bitacora(c, ses, accion, detalle) {
  await c.query("INSERT INTO bitacora (usuario, perfil, accion, detalle) VALUES ($1,$2,$3,$4)", [ses.u, ses.p, accion, detalle ?? null]);
}
let baseLista = false;
async function asegurarBase() {
  if (baseLista) return;
  const items = Object.fromEntries(datos.cat.map((d) => [d.c, d.ex]));
  await pool().query(
    "INSERT INTO cortes (ub, ts, archivo, hash, usuario, items, base) VALUES ('FH',$1,$2,NULL,'Carga inicial',$3,TRUE) ON CONFLICT (ub) DO NOTHING",
    [BASE_FH_TS, "HAEAO-ABASTO-26NOV2026.xlsx", JSON.stringify(items)]
  );
  baseLista = true;
}
// Saldo de una ubicación para un conjunto de claves (dentro de la transacción c)
async function saldos(c, ub, claves) {
  const r = await c.query("SELECT ts, items FROM cortes WHERE ub=$1", [ub]);
  const corte = r.rows[0];
  const cts = corte ? corte.ts : new Date(0);
  const out = {};
  for (const k of claves) out[k] = corte ? Number(corte.items[k] || 0) : 0;
  const m = await c.query(
    "SELECT ub, tipo, dest, estado, ts, rec_ts, items FROM movimientos WHERE (ub=$1 AND ts>$2) OR (dest=$1 AND estado='recibido' AND rec_ts>$2)",
    [ub, cts]
  );
  for (const mv of m.rows) {
    const t = TIPOS[mv.ub]?.[mv.tipo] || { s: 0 };
    for (const it of mv.items) {
      if (!(it.c in out)) continue;
      const q = Number(it.q) || 0;
      if (mv.ub === ub && mv.ts > cts) out[it.c] += t.s === 0 ? q : t.s * q;
      if (mv.dest === ub && mv.estado === "recibido" && mv.rec_ts > cts) out[it.c] += q;
    }
  }
  return out;
}
async function enTransaccion(ub, fn) {
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["saldo-" + ub]);
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
const nuevoId = (p) => `${p}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
const texto = (v, max = 200) => String(v ?? "").trim().slice(0, max);

/* ---------- Rutas ---------- */
async function login(req) {
  const { usuario, perfil, clave } = await req.json();
  const u = texto(usuario, 80);
  if (u.length < 3) throw new HttpError(400, "Escriba su nombre completo.");
  if (!PERFILES.includes(perfil)) throw new HttpError(400, "Perfil no válido.");
  const esperada = claveDePerfil(perfil);
  if (!esperada) throw new HttpError(403, "Ese perfil no tiene clave configurada en Netlify.");
  if (!igualSeguro(clave || "", esperada)) {
    await new Promise((r) => setTimeout(r, 800));
    throw new HttpError(401, "Clave incorrecta.");
  }
  const ses = { u, p: perfil, exp: Date.now() + 12 * 3600e3 };
  await bitacora(pool(), ses, "inicio_sesion", null);
  return json({ token: firmar(ses), usuario: u, perfil });
}

async function estado() {
  await asegurarBase();
  const p = pool();
  const [mv, co, rq, me, fc] = await Promise.all([
    p.query("SELECT * FROM movimientos ORDER BY ts"),
    p.query("SELECT * FROM cortes"),
    p.query("SELECT * FROM requerimientos ORDER BY ts DESC"),
    p.query("SELECT * FROM monitoreo_estado"),
    p.query("SELECT * FROM fondo_corte"),
  ]);
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  return json({
    movs: mv.rows.map((m) => ({ id: m.id, ts: iso(m.ts), ub: m.ub, tipo: m.tipo, folio: m.folio, uid: m.usuario, ref: m.ref, mot: m.mot, dest: m.dest, estado: m.estado, recTs: iso(m.rec_ts), recUid: m.rec_usuario, items: m.items })),
    cortes: Object.fromEntries(co.rows.map((c) => [c.ub, { ts: iso(c.ts), archivo: c.archivo, hash: c.hash, uid: c.usuario, items: c.items, base: c.base }])),
    reqs: rq.rows.map((r) => ({ id: r.id, ts: iso(r.ts), c: r.clave, n: r.nombre, q: r.cantidad, nivel: r.nivel, cr: r.criticidad, srv: r.servicio, mot: r.motivo, uid: r.usuario, estado: r.estado, enterados: r.enterados, resTs: iso(r.res_ts), resUid: r.res_usuario })),
    reqst: Object.fromEntries(me.rows.map((r) => [r.clave, { enterados: r.enterados, resuelto: r.res_ts ? { uid: r.res_usuario, ts: iso(r.res_ts) } : undefined }])),
    ffc: Object.fromEntries(fc.rows.map((f) => [f.servicio, { ts: iso(f.ts), uid: f.usuario, cont: f.contada }])),
    servidor: new Date().toISOString(),
  });
}

async function movimiento(req, ses) {
  await asegurarBase();
  const b = await req.json();
  const ub = b.ub;
  if (!UBS.includes(ub)) throw new HttpError(400, "Ubicación no válida.");
  if (ses.p !== "admin" && PERFIL_UB[ses.p] !== ub) throw new HttpError(403, "Su perfil no puede registrar movimientos en esta ubicación.");
  const t = TIPOS[ub][b.tipo];
  if (!t) throw new HttpError(400, "Tipo de movimiento no válido para esta ubicación.");
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length || items.length > 200) throw new HttpError(400, "El movimiento no tiene renglones válidos.");
  const limpios = items.map((it) => {
    const c = texto(it.c, 20);
    if (!CLAVE_RE.test(c) || !CAT.has(c)) throw new HttpError(400, `La clave ${c} no está en el catálogo maestro.`);
    const q = Math.trunc(Number(it.q));
    if (!Number.isFinite(q) || q === 0 || (t.s !== 0 && q < 0)) throw new HttpError(400, `Cantidad no válida en ${c}.`);
    const lote = texto(it.lote, 40);
    if (esCtrl(c) && !lote) throw new HttpError(400, `${c} es controlado: el lote es obligatorio.`);
    return { c, q, lote, cad: texto(it.cad, 10) };
  });
  const ref = texto(b.ref), mot = texto(b.mot);
  if (t.docReq && !ref) throw new HttpError(400, "Falta el documento soporte (folio de receta).");
  if (t.mot && !mot) throw new HttpError(400, "Falta el motivo o la justificación.");
  let dest = null;
  if (t.dest === "ub") { dest = b.dest; if (!UBS.includes(dest) || dest === ub) throw new HttpError(400, "Destino no válido."); }
  if (t.dest === "srv") { dest = texto(b.dest, 80); if (!dest) throw new HttpError(400, "Indique el servicio."); }

  return enTransaccion(ub, async (c) => {
    // Validación de saldo: ninguna salida puede dejar la ubicación en negativo
    const salen = {};
    for (const it of limpios) {
      const delta = t.s === 0 ? it.q : t.s * it.q;
      if (delta < 0) salen[it.c] = (salen[it.c] || 0) - delta;
    }
    const claves = Object.keys(salen);
    if (claves.length) {
      const sal = await saldos(c, ub, claves);
      for (const k of claves) if (salen[k] > sal[k]) throw new HttpError(409, `Salida rechazada: el saldo de ${k} es ${sal[k]} y se intentaron descontar ${salen[k]}.`);
    }
    const id = nuevoId("MOV");
    const folio = `${ub}-${b.tipo}-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${id.slice(-6).toUpperCase()}`;
    const estado = t.dest === "ub" ? "transito" : "aplicado";
    const r = await c.query(
      "INSERT INTO movimientos (id, ub, tipo, folio, usuario, ref, mot, dest, estado, items) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ts",
      [id, ub, b.tipo, folio, ses.u, ref, mot, dest, estado, JSON.stringify(limpios)]
    );
    await bitacora(c, ses, "movimiento", { id, folio, ub, tipo: b.tipo });
    const nuevos = await saldos(c, ub, limpios.map((i) => i.c));
    return json({ id, folio, ts: r.rows[0].ts, saldos: nuevos }, 201);
  });
}

async function recibir(req, ses) {
  const { id, acepta } = await req.json();
  const r0 = await pool().query("SELECT * FROM movimientos WHERE id=$1", [texto(id, 60)]);
  const m = r0.rows[0];
  if (!m) throw new HttpError(404, "La transferencia no existe.");
  if (ses.p !== "admin" && PERFIL_UB[ses.p] !== m.dest) throw new HttpError(403, "Solo la ubicación destino puede confirmar o rechazar.");
  if (acepta && m.items.some((i) => esCtrl(i.c)) && m.usuario === ses.u) throw new HttpError(409, "Doble firma: la recepción de controlados debe confirmarla una persona distinta de la que envió.");
  return enTransaccion(m.dest, async (c) => {
    const u = await c.query(
      "UPDATE movimientos SET estado=$2, rec_ts=NOW(), rec_usuario=$3 WHERE id=$1 AND estado='transito' RETURNING id",
      [m.id, acepta ? "recibido" : "rechazado", ses.u]
    );
    if (!u.rowCount) throw new HttpError(409, "La transferencia ya fue atendida.");
    if (!acepta) {
      const id2 = nuevoId("MOV");
      await c.query(
        "INSERT INTO movimientos (id, ub, tipo, folio, usuario, ref, mot, estado, items) VALUES ($1,$2,'AJ',$3,$4,$5,$6,'aplicado',$7)",
        [id2, m.ub, m.folio + "-R", ses.u, m.folio, "Reintegro por transferencia rechazada", JSON.stringify(m.items)]
      );
    }
    await bitacora(c, ses, acepta ? "recepcion" : "rechazo", { id: m.id, folio: m.folio });
    return json({ ok: true });
  });
}

async function corte(req, ses) {
  const { ub, archivo, hash, items } = await req.json();
  if (!UBS.includes(ub)) throw new HttpError(400, "Ubicación no válida.");
  if (ses.p !== "admin" && PERFIL_UB[ses.p] !== ub) throw new HttpError(403, "Su perfil no puede cargar el corte de esta ubicación.");
  if (!items || typeof items !== "object") throw new HttpError(400, "El corte no trae renglones.");
  const limpios = {};
  for (const [c, q] of Object.entries(items)) {
    if (!CLAVE_RE.test(c)) continue;
    const n = Number(q);
    if (Number.isFinite(n) && n >= 0) limpios[c] = n;
  }
  const n = Object.keys(limpios).length;
  if (!n) throw new HttpError(400, "El corte no trae claves válidas.");
  const actual = await pool().query("SELECT hash FROM cortes WHERE ub=$1", [ub]);
  if (hash && actual.rows[0]?.hash === hash) throw new HttpError(409, "Este mismo archivo ya se cargó como corte de esta ubicación.");
  const piezas = Object.values(limpios).reduce((a, b) => a + b, 0);
  return enTransaccion(ub, async (c) => {
    await c.query(
      "INSERT INTO cortes (ub, ts, archivo, hash, usuario, items, base) VALUES ($1,NOW(),$2,$3,$4,$5,FALSE) ON CONFLICT (ub) DO UPDATE SET ts=NOW(), archivo=$2, hash=$3, usuario=$4, items=$5, base=FALSE",
      [ub, texto(archivo, 120), texto(hash, 80), ses.u, JSON.stringify(limpios)]
    );
    await c.query("INSERT INTO cortes_historial (ub, ts, archivo, hash, usuario, claves, piezas) VALUES ($1,NOW(),$2,$3,$4,$5,$6)", [ub, texto(archivo, 120), texto(hash, 80), ses.u, n, piezas]);
    await bitacora(c, ses, "corte", { ub, claves: n, piezas });
    return json({ ok: true, claves: n, piezas });
  });
}

async function requerimiento(req, ses) {
  if (ses.p === "monitor") throw new HttpError(403, "El perfil de monitoreo es de solo consulta.");
  const b = await req.json();
  const c = texto(b.c, 20);
  const d = CAT.get(c);
  if (!d) throw new HttpError(400, "La clave no está en el catálogo maestro.");
  const nivel = ["Vital", "Urgente", "Adicional"].includes(b.nivel) ? b.nivel : null;
  if (!nivel) throw new HttpError(400, "Nivel no válido.");
  const q = Math.trunc(Number(b.q));
  if (!(q > 0)) throw new HttpError(400, "Cantidad no válida.");
  const mot = texto(b.mot), srv = texto(b.srv, 80);
  if (!mot || !srv) throw new HttpError(400, "Faltan el servicio o el motivo.");
  const id = nuevoId("REQ");
  await pool().query(
    "INSERT INTO requerimientos (id, clave, nombre, cantidad, nivel, criticidad, servicio, motivo, usuario) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [id, c, d.n, q, nivel, nivel === "Vital" ? "Extrema" : d.p, srv, mot, ses.u]
  );
  await bitacora(pool(), ses, "requerimiento", { id, c, nivel });
  return json({ id }, 201);
}

async function accionRequerimiento(req, ses) {
  const { key, origen, accion } = await req.json();
  const k = texto(key, 60);
  if (accion === "enterado") {
    const marca = JSON.stringify({ [ses.u]: new Date().toISOString() });
    if (origen === "SIFAR-H") await pool().query("UPDATE requerimientos SET enterados = enterados || $2::jsonb WHERE id=$1", [k, marca]);
    else await pool().query("INSERT INTO monitoreo_estado (clave, enterados) VALUES ($1,$2::jsonb) ON CONFLICT (clave) DO UPDATE SET enterados = monitoreo_estado.enterados || $2::jsonb", [k, marca]);
  } else if (accion === "resuelto") {
    if (!["admin", "servicios", "farmacia"].includes(ses.p)) throw new HttpError(403, "Solo el servicio, la farmacia o la administración confirman la recepción.");
    if (origen === "SIFAR-H") await pool().query("UPDATE requerimientos SET estado='resuelto', res_ts=NOW(), res_usuario=$2 WHERE id=$1 AND estado<>'resuelto'", [k, ses.u]);
    else await pool().query("INSERT INTO monitoreo_estado (clave, res_ts, res_usuario) VALUES ($1,NOW(),$2) ON CONFLICT (clave) DO UPDATE SET res_ts=NOW(), res_usuario=$2", [k, ses.u]);
  } else throw new HttpError(400, "Acción no válida.");
  await bitacora(pool(), ses, "requerimiento_" + accion, { key: k, origen });
  return json({ ok: true });
}

async function fondoCorte(req, ses) {
  if (!["admin", "servicios", "farmacia"].includes(ses.p)) throw new HttpError(403, "Su perfil no captura cortes de fondo fijo.");
  const { servicio, cont } = await req.json();
  const s = texto(servicio, 80);
  if (!s || !cont || typeof cont !== "object") throw new HttpError(400, "Datos de corte incompletos.");
  await pool().query(
    "INSERT INTO fondo_corte (servicio, ts, usuario, contada) VALUES ($1,NOW(),$2,$3) ON CONFLICT (servicio) DO UPDATE SET ts=NOW(), usuario=$2, contada=$3",
    [s, ses.u, JSON.stringify(cont)]
  );
  return json({ ok: true });
}

async function bitacoraCsv() {
  const r = await pool().query("SELECT ts, usuario, perfil, accion, detalle FROM bitacora ORDER BY ts DESC LIMIT 5000");
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = ["Fecha,Usuario,Perfil,Accion,Detalle", ...r.rows.map((x) => [new Date(x.ts).toISOString(), x.usuario, x.perfil, x.accion, JSON.stringify(x.detalle ?? "")].map(q).join(","))].join("\n");
  return new Response("﻿" + csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=bitacora_sifar-h.csv" } });
}

export default async (req) => {
  const ruta = new URL(req.url).pathname.replace(/^\/api\/?/, "");
  try {
    if (ruta === "login" && req.method === "POST") return await login(req);
    const ses = verificar(req);
    if (ruta === "datos" && req.method === "GET") return json(datos);
    if (ruta === "estado" && req.method === "GET") return await estado();
    if (ruta === "sesion" && req.method === "GET") return json({ usuario: ses.u, perfil: ses.p });
    if (req.method === "POST" && ses.p === "monitor" && ruta !== "requerimiento-accion") throw new HttpError(403, "El perfil de monitoreo es de solo consulta.");
    if (ruta === "movimiento" && req.method === "POST") return await movimiento(req, ses);
    if (ruta === "recibir" && req.method === "POST") return await recibir(req, ses);
    if (ruta === "corte" && req.method === "POST") return await corte(req, ses);
    if (ruta === "requerimiento" && req.method === "POST") return await requerimiento(req, ses);
    if (ruta === "requerimiento-accion" && req.method === "POST") return await accionRequerimiento(req, ses);
    if (ruta === "fondo-corte" && req.method === "POST") return await fondoCorte(req, ses);
    if (ruta === "bitacora" && req.method === "GET") {
      if (ses.p !== "admin") throw new HttpError(403, "Solo la administración descarga la bitácora.");
      return await bitacoraCsv();
    }
    throw new HttpError(404, "Ruta no encontrada.");
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Error interno del servidor. Revise los registros de la función en Netlify." }, 500);
  }
};

export const config = { path: "/api/*" };
