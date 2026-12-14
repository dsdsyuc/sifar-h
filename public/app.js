// SIFAR-H · aplicación del navegador
// Cuentas individuales, perfiles con atribuciones, servicios asignados, monitoreo por criticidad,
// existencias por ubicación con carga Excel/CSV y descarga Excel/CSV/PDF.
(() => {
"use strict";
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Number(n || 0).toLocaleString("es-MX");
const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) + " %" : "—");
const hora = (t) => { try { return new Date(t).toLocaleString("es-MX", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }); } catch (e) { return t || ""; } };
const CRITS = ["Extrema", "Alta", "Media", "Sin clasificar"];
const UB = { ALM: { n: "Almacén general", hash: "almacen" }, FH: { n: "Farmacia hospitalaria", hash: "farmacia-hospitalaria" }, FCE: { n: "Farmacia de consulta externa", hash: "farmacia-consulta" } };
const UBK = ["ALM", "FH", "FCE"];
const TIPOS = {
  ALM: [{ k: "REC", n: "Entrada por recepción de proveedor", s: 1, doc: "Remisión o factura" }, { k: "TR", n: "Transferencia a otra ubicación", s: -1, dest: "ub", doc: "Vale de transferencia" }, { k: "AJ", n: "Ajuste por inventario físico", s: 0, mot: 1 }, { k: "MER", n: "Merma o baja (caducidad, daño, retiro)", s: -1, mot: 1 }],
  FH: [{ k: "SRV", n: "Salida a servicio (surtimiento)", s: -1, dest: "srv", doc: "Folio de solicitud" }, { k: "DEV", n: "Devolución de servicio", s: 1, dest: "srv", doc: "Folio de devolución" }, { k: "TR", n: "Transferencia a otra ubicación", s: -1, dest: "ub", doc: "Vale de transferencia" }, { k: "REC", n: "Entrada directa por recepción", s: 1, doc: "Remisión o factura" }, { k: "AJ", n: "Ajuste por inventario físico", s: 0, mot: 1 }, { k: "MER", n: "Merma o baja (caducidad, daño, retiro)", s: -1, mot: 1 }],
  FCE: [{ k: "DIS", n: "Dispensación por receta", s: -1, doc: "Folio de receta", docReq: 1 }, { k: "TR", n: "Transferencia a otra ubicación", s: -1, dest: "ub", doc: "Vale de transferencia" }, { k: "AJ", n: "Ajuste por inventario físico", s: 0, mot: 1 }, { k: "MER", n: "Merma o baja (caducidad, daño, retiro)", s: -1, mot: 1 }],
};
const tipoDe = (ub, k) => TIPOS[ub].find((t) => t.k === k) || { n: k, s: 0 };
const esCtrl = (c) => String(c).startsWith("040.");
const COL = { crit: "#621333", rojo: "#9b2247", am: "#a57f2c", ve: "#1e5b4f", gr: "#98989a" };
const NIV = [["N1", "Jefatura de Farmacia", "24 h"], ["N2", "Subdirecciones Administrativa y Médica", "48 h"], ["N3", "Dirección del hospital", "72 h"], ["N4", "JSAS y Coordinación Estatal", "5 días hábiles"], ["N5", "Nivel central (oficio)", "según oficio"]];

let TOKEN = null, SES = null, D = null, IDX = {}, SYNC = null, ADM = null;
const ST = { movs: [], cortes: {}, reqs: [], reqst: {}, ffc: {}, ffSol: [] };
const S = { q: "", fe: "todos", fc: "todas", fh: "C", lim: 80, ffSel: null, ubQ: {}, kardexC: {}, lastScan: { v: "", t: 0 }, scanUb: null, scanTipo: null, pend: false, monCrit: "Extrema", monGc: "", monUb: "TOT", monEst: "todos", admTab: "usuarios", admSel: null, admPerf: null, ffCambios: [] };
let SAL = { ALM: {}, FH: {}, FCE: {} }, TRA = { ALM: {}, FH: {}, FCE: {} }, TOT = {};
try { TOKEN = sessionStorage.getItem("sifar_token"); } catch (e) {}
const P = (p) => !!SES && SES.permisos.includes(p);
const misServicios = () => (P("todos_servicios") ? D.servicios.filter((s) => s.activo).map((s) => s.id) : SES.servicios || []);
const nomServ = (id) => D.servicios.find((s) => s.id === id)?.nombre || id;

/* ---------- Comunicación con el servidor ---------- */
async function api(ruta, opts = {}) {
  const r = await fetch("/api/" + ruta, { ...opts, headers: { "content-type": "application/json", ...(TOKEN ? { authorization: "Bearer " + TOKEN } : {}), ...(opts.headers || {}) } });
  const ct = r.headers.get("content-type") || "";
  const data = ct.includes("json") ? await r.json() : await r.text();
  if (r.status === 401 && !["login", "instalacion", "cambiar-password"].includes(ruta)) { salir((data && data.error) || "La sesión venció. Inicie sesión de nuevo."); throw new Error("Sesión vencida"); }
  if (r.status === 428) { pantallaCambio(); throw new Error(data.error); }
  if (!r.ok) throw new Error((data && data.error) || "Error " + r.status);
  return data;
}
const post = (ruta, body) => api(ruta, { method: "POST", body: JSON.stringify(body) });
function guardaToken(t) { TOKEN = t; try { t ? sessionStorage.setItem("sifar_token", t) : sessionStorage.removeItem("sifar_token"); } catch (e) {} }
function salir(msg) { guardaToken(null); SES = null; clearInterval(SYNC); Object.assign(ST, { rev: null, revc: null, ahora: null, movs: [] }); pantallaLogin(msg); }

/* ---------- Pantallas de acceso ---------- */
function mostrarApp(si) {
  $(".shell").style.display = si ? "" : "none"; $(".alerta").style.display = si ? "" : "none"; $("#modo").style.display = si ? "" : "none";
  $("#acceso").style.display = si ? "none" : "block";
}
function cajaAcceso(titulo, cuerpo) {
  mostrarApp(false);
  $("#acceso").innerHTML = `<form id="fAcc" class="panel" style="max-width:440px;margin:7vh auto;display:grid;gap:12px;background:var(--bg)" novalidate>
   <div style="font-weight:800;font-size:26px;color:var(--g1)">SIFAR-H</div>
   <div class="nota" style="margin:0">HAE "Agustín O'Horán" · Sistema Integral de Farmacia, Abasto y Reservas Hospitalarias</div>
   <b style="color:var(--g1)">${esc(titulo)}</b>${cuerpo}<div id="accErr" role="alert"></div></form>`;
}
const errAcc = (m) => { $("#accErr").innerHTML = `<div class="warn">${esc(m)}</div>`; };
function pantallaLogin(msg) {
  cajaAcceso("Iniciar sesión", `<label class="nota">Usuario<input id="lU" type="text" autocomplete="username" required></label>
   <label class="nota">Contraseña<input id="lC" type="password" autocomplete="current-password" required></label>
   <button class="b" type="submit">Entrar</button>
   <p class="nota" style="margin:0">¿Olvidó su contraseña? Pida a la Administración que la restablezca. Cada acción queda registrada en la bitácora con su nombre.</p>`);
  if (msg) errAcc(msg);
  $("#fAcc").addEventListener("submit", async (e) => {
    e.preventDefault();
    try { const r = await post("login", { usuario: $("#lU").value, password: $("#lC").value }); guardaToken(r.token); r.debeCambiar ? pantallaCambio() : arrancar(); }
    catch (err) { errAcc(err.message); }
  });
  $("#lU").focus();
}
function pantallaInstalacion() {
  cajaAcceso("Configuración inicial: cuenta del Administrador maestro", `<p class="nota" style="margin:0">Se hace una sola vez. La llave de instalación es el valor que capturó en Netlify en la variable SIFAR_CLAVE_ADMIN.</p>
   <label class="nota">Llave de instalación<input id="iK" type="password" required></label>
   <label class="nota">Nombre completo<input id="iN" type="text" autocomplete="name" required></label>
   <label class="nota">Usuario (sin espacios, por ejemplo jehu.aguilar)<input id="iU" type="text" autocomplete="username" required></label>
   <label class="nota">Contraseña (mínimo 10 caracteres, letras y números)<input id="iP" type="password" autocomplete="new-password" required></label>
   <label class="nota">Repita la contraseña<input id="iP2" type="password" autocomplete="new-password" required></label>
   <button class="b" type="submit">Crear cuenta de Administrador maestro</button>`);
  $("#fAcc").addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("#iP").value !== $("#iP2").value) return errAcc("Las contraseñas no coinciden.");
    try {
      await post("instalacion", { clave: $("#iK").value, nombre: $("#iN").value, usuario: $("#iU").value, password: $("#iP").value });
      const r = await post("login", { usuario: $("#iU").value, password: $("#iP").value }); guardaToken(r.token); arrancar();
    } catch (err) { errAcc(err.message); }
  });
}
function pantallaCambio(volver) {
  cajaAcceso(volver ? "Cambiar mi contraseña" : "Cambie su contraseña temporal para continuar", `<label class="nota">Contraseña actual${volver ? "" : " (la temporal)"}<input id="cA" type="password" autocomplete="current-password" required></label>
   <label class="nota">Contraseña nueva (mínimo 10 caracteres, letras y números)<input id="cN" type="password" autocomplete="new-password" required></label>
   <label class="nota">Repita la contraseña nueva<input id="cN2" type="password" autocomplete="new-password" required></label>
   <button class="b" type="submit">Guardar contraseña</button>${volver ? '<button class="b2" type="button" id="cVolver">Cancelar</button>' : ""}`);
  $("#cVolver")?.addEventListener("click", () => { mostrarApp(true); });
  $("#fAcc").addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("#cN").value !== $("#cN2").value) return errAcc("Las contraseñas nuevas no coinciden.");
    try { const r = await post("cambiar-password", { actual: $("#cA").value, nueva: $("#cN").value }); guardaToken(r.token); arrancar(); }
    catch (err) { errAcc(err.message); }
  });
}
async function arrancar() {
  try { const ins = await api("instalacion"); if (ins.necesaria) return pantallaInstalacion(); } catch (e) { return cajaAcceso("Sin conexión con el servidor", `<div class="warn">${esc(e.message)}</div>`); }
  if (!TOKEN) return pantallaLogin();
  try { SES = await api("sesion"); } catch (e) { return; }
  if (SES.debeCambiar) return pantallaCambio();
  try { await cargarDatos(); } catch (e) { return pantallaLogin("No se pudieron cargar los datos: " + e.message); }
  Object.assign(ST, { rev: null, revc: null, ahora: null });
  mostrarApp(true); pintaNav(); ULT = Date.now(); PAUSA = false; await sincronizar();
  clearInterval(SYNC);
  SYNC = setInterval(() => {
    if (document.hidden || !SES) return;
    if (Date.now() - ULT > INACTIVIDAD) { if (!PAUSA) { PAUSA = true; pintaModo(); } return; }
    sincronizar();
  }, 30000);
}
/* Ahorro de consumo: la actualización automática se pausa tras 5 minutos sin actividad
   y se reanuda al mover el ratón, tocar la pantalla o pulsar una tecla. */
const INACTIVIDAD = 5 * 60e3;
let ULT = Date.now(), PAUSA = false, ULTSYNC = null;
["mousemove", "keydown", "click", "touchstart", "scroll"].forEach((ev) => document.addEventListener(ev, () => {
  ULT = Date.now();
  if (PAUSA && SES && D) { PAUSA = false; sincronizar(); }
}, { passive: true }));
document.addEventListener("visibilitychange", () => { if (!document.hidden && SES && D) { ULT = Date.now(); PAUSA = false; sincronizar(); } });
function pintaModo(error) {
  if (!SES) return;
  const est = error ? `<b>No se pudo sincronizar: ${esc(error)}</b>` : PAUSA ? "<b>Actualización en pausa por inactividad</b>: mueva el ratón o pulse una tecla para reanudar" : `sincronizado ${ULTSYNC ? ULTSYNC.toLocaleTimeString("es-MX") : ""}`;
  $("#modo").innerHTML = `${esc(SES.nombre)} · ${esc(SES.perfilNombre)} · ${est} · <a href="#cuenta">Mi contraseña</a> · <a href="#" id="salir">Cerrar sesión</a>`;
  $("#salir").addEventListener("click", (ev) => { ev.preventDefault(); salir(); });
}
const LS = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { try { localStorage.removeItem(k); } catch (e2) {} } },
};
async function cargarDatos() {
  // El catálogo (más de 600 KB) se guarda en el navegador y solo se descarga de nuevo si cambió
  const cache = LS.get("sifar_datos");
  const r = await api("datos" + (cache && cache.rev ? "?rev=" + encodeURIComponent(cache.rev) : ""));
  if (r.sinCambios && cache && cache.d) D = cache.d;
  else { D = r.sinCambios ? await api("datos") : r; LS.set("sifar_datos", { rev: D.rev, d: D }); }
  IDX = Object.fromEntries(D.cat.map((x) => [x.c, x]));
  $("#dlClaves").innerHTML = D.cat.map((c) => `<option value="${esc(c.c)}">${esc(c.n)}</option>`).join("");
}
let SINCRONIZANDO = false;
async function sincronizar() {
  if (SINCRONIZANDO) return;
  SINCRONIZANDO = true;
  try {
    // Se envían las revisiones que ya se tienen: el servidor responde "sin cambios" o solo lo nuevo
    const qs = ST.rev ? `?rev=${encodeURIComponent(ST.rev)}&revc=${encodeURIComponent(ST.revc)}&desde=${encodeURIComponent(ST.ahora || "")}` : "";
    const e = await api("estado" + qs);
    let hubo = false;
    if (e.revd && D && e.revd !== D.rev) { await cargarDatos(); hubo = true; }
    if (!e.sinCambios) {
      if (e.cortes) ST.cortes = e.cortes;
      if (e.movs) {
        if (e.parcial) { const ix = new Map(ST.movs.map((m) => [m.id, m])); e.movs.forEach((m) => ix.set(m.id, m)); ST.movs = [...ix.values()]; }
        else ST.movs = e.movs;
      }
      ["reqs", "reqst", "ffc", "ffSol"].forEach((k) => { if (e[k]) ST[k] = e[k]; });
      Object.assign(ST, { rev: e.rev, revc: e.revc, ahora: e.ahora });
      hubo = true;
    }
    ULTSYNC = new Date(); pintaModo();
    if (hubo) cambio();
  } catch (e) { if (TOKEN && SES) pintaModo(e.message); }
  finally { SINCRONIZANDO = false; }
}

/* ---------- Saldos y estado por criticidad ---------- */
function calc() {
  SAL = { ALM: {}, FH: {}, FCE: {} }; TRA = { ALM: {}, FH: {}, FCE: {} };
  const cts = {};
  UBK.forEach((u) => { const c = ST.cortes[u]; cts[u] = c ? c.ts : ""; if (c) Object.entries(c.items).forEach(([k, q]) => (SAL[u][k] = +q || 0)); });
  for (const m of [...ST.movs].sort((a, b) => (a.ts < b.ts ? -1 : 1))) {
    const t = tipoDe(m.ub, m.tipo);
    for (const it of m.items || []) {
      const q = +it.q || 0;
      if (SAL[m.ub] && m.ts > cts[m.ub]) SAL[m.ub][it.c] = (SAL[m.ub][it.c] || 0) + (t.s === 0 ? q : t.s * q);
      if (t.dest === "ub" && SAL[m.dest]) {
        if (m.estado === "recibido" && m.recTs > cts[m.dest]) SAL[m.dest][it.c] = (SAL[m.dest][it.c] || 0) + q;
        if (m.estado === "transito") TRA[m.dest][it.c] = (TRA[m.dest][it.c] || 0) + q;
      }
    }
  }
  TOT = {}; UBK.forEach((u) => Object.entries(SAL[u]).forEach(([c, q]) => (TOT[c] = (TOT[c] || 0) + q)));
}
const exDe = (c, ub) => (ub && ub !== "TOT" ? SAL[ub][c] || 0 : TOT[c] || 0);
const cpmDe = (d, ub) => (ub && ub !== "TOT" ? D.cpmUb?.[ub]?.[d.c] || d.cpm : d.cpm);
const diasDe = (d, ub) => { const c = cpmDe(d, ub); return c ? Math.round((exDe(d.c, ub) / c) * 30) : null; };
const umDe = (d) => D.umbrales[d.p] || D.umbrales["Sin clasificar"] || { r: 3, a: 8 };
function estado(d, ub) {
  const c = cpmDe(d, ub);
  if (!c) return { k: "gr", t: "Sin CPM" };
  const ex = exDe(d.c, ub), di = diasDe(d, ub), um = umDe(d);
  if (ex <= 0 || di < um.r) return d.p === "Extrema" ? { k: "crit", t: "Crítico" } : { k: "rojo", t: "Desabasto" };
  if (di < um.a) return { k: "am", t: "Riesgo" };
  return { k: "ve", t: "Abasto" };
}
const chip = (e) => `<span class="chip" style="background:${COL[e.k]}">${esc(e.t)}</span>`;

/* ---------- Exportación Excel, CSV y PDF ---------- */
function botonesExp(id) {
  if (!P("exportar")) return "";
  return `<div class="exp"><span>Descargar:</span><button class="b2" type="button" data-exp="${id}" data-f="xlsx">Excel</button><button class="b2" type="button" data-exp="${id}" data-f="csv">CSV</button><button class="b2" type="button" data-exp="${id}" data-f="pdf">PDF</button></div>`;
}
const EXP = {};
function exportar(id, f) {
  const x = EXP[id]; if (!x) return;
  const { titulo, cols, filas } = x();
  const nombre = `SIFAR-H_${titulo.replace(/[^A-Za-z0-9]+/g, "_")}_${new Date().toISOString().slice(0, 10)}`;
  if (f === "csv") {
    const e = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    descargar(nombre + ".csv", new Blob(["﻿" + [cols.map(e).join(","), ...filas.map((r) => r.map(e).join(","))].join("\n")], { type: "text/csv;charset=utf-8" }));
  } else if (f === "xlsx") {
    if (!window.XLSX) return alerta("No se pudo cargar el generador de Excel.");
    const ws = XLSX.utils.aoa_to_sheet([[`IMSS-BIENESTAR · HAE "Agustín O'Horán" (YNIMB000036) · ${titulo}`], [`Generado ${new Date().toLocaleString("es-MX")} por ${SES.nombre}`], [], cols, ...filas]);
    ws["!cols"] = cols.map((c, i) => ({ wch: Math.min(60, Math.max(10, c.length + 2, ...filas.slice(0, 200).map((r) => String(r[i] ?? "").length + 1))) }));
    ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 3, c: 0 }, e: { r: 3 + filas.length, c: cols.length - 1 } }) };
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Datos"); XLSX.writeFile(wb, nombre + ".xlsx");
  } else {
    const J = window.jspdf; if (!J || !J.jsPDF) return alerta("No se pudo cargar el generador de PDF.");
    const doc = new J.jsPDF({ orientation: "landscape", unit: "pt", format: "letter" });
    const W = doc.internal.pageSize.getWidth();
    const cabeza = () => { doc.setFillColor(98, 19, 51); doc.rect(0, 0, W, 6, "F"); doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(98, 19, 51); doc.text("IMSS-BIENESTAR · Coordinación Estatal Yucatán", 36, 28); doc.setFontSize(10); doc.setTextColor(40); doc.text(`HAE "Agustín O'Horán" (YNIMB000036) · SIFAR-H · ${titulo}`, 36, 44); doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(90); doc.text(`Generado ${new Date().toLocaleString("es-MX")} por ${SES.nombre} (${SES.perfilNombre})`, 36, 57); };
    doc.autoTable({ head: [cols], body: filas.map((r) => r.map((v) => String(v ?? ""))), startY: 68, margin: { top: 68, left: 36, right: 36, bottom: 40 }, styles: { fontSize: 7.5, cellPadding: 3 }, headStyles: { fillColor: [155, 34, 71], textColor: 255 }, alternateRowStyles: { fillColor: [250, 248, 246] },
      didDrawPage: () => { cabeza(); const n = doc.internal.getNumberOfPages(); doc.setFontSize(8); doc.setTextColor(120); doc.text(`Página ${n}`, W - 80, doc.internal.pageSize.getHeight() - 20); } });
    doc.save(nombre + ".pdf");
  }
}
function descargar(nombre, blob) { const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = nombre; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000); }
function alerta(t) { const el = $("#main"); el.insertAdjacentHTML("afterbegin", `<div class="warn" style="margin-bottom:12px">${esc(t)}</div>`); window.scrollTo(0, 0); }

/* ---------- Lectura de archivos Excel/CSV ---------- */
async function leeTabla(file, buscar) {
  if (!window.XLSX) throw new Error("No se pudo cargar el lector de Excel.");
  const buf = await file.arrayBuffer();
  let h = "";
  try { const dg = await crypto.subtle.digest("SHA-256", buf); h = [...new Uint8Array(dg)].map((b) => b.toString(16).padStart(2, "0")).join(""); } catch (e) { h = file.name + file.size; }
  const wb = XLSX.read(buf, { type: "array" });
  for (const sn of wb.SheetNames) {
    const r = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true });
    for (let i = 0; i < Math.min(20, r.length); i++) {
      const row = (r[i] || []).map((x) => String(x ?? "").toUpperCase());
      const idx = {}; let todo = true;
      for (const [k, re] of Object.entries(buscar)) { const j = row.findIndex((x) => re.test(x)); if (j < 0 && !k.endsWith("?")) { todo = false; break; } idx[k.replace("?", "")] = j; }
      if (todo) return { filas: r.slice(i + 1), idx, hash: h };
    }
  }
  throw new Error("No se encontraron las columnas requeridas en el archivo.");
}
const normClave = (v) => String(v ?? "").trim();

/* ---------- Requerimientos ---------- */
const nivelPorDias = (d, cr) => { let n = d < 1 ? 0 : d < 3 ? 1 : d < 6 ? 2 : d < 13 ? 3 : 4; if (cr === "Extrema" && n < 1) n = 1; return n; };
function abiertos() {
  const a = D.urg.filter((u) => u.st === "Sin abasto" && !(ST.reqst[u.c] && ST.reqst[u.c].resuelto)).map((u) => ({ ...u, key: u.c, origen: "Monitoreo" }));
  const b = ST.reqs.filter((r) => r.estado !== "resuelto").map((r) => ({ ...r, key: r.id, origen: "SIFAR-H", dsa: Math.floor((Date.now() - Date.parse(r.ts)) / 864e5) }));
  return [...b, ...a];
}
function pintaAlerta() {
  const ab = abiertos(); const ext = ab.filter((u) => u.cr === "Extrema" || u.nivel === "Vital").length;
  $("#alertaN").textContent = `${ab.length} requerimientos abiertos · ${ext} de prioridad extrema o vital`;
  const nuevo = ab.find((u) => u.origen === "SIFAR-H");
  const viejo = ab.filter((u) => u.origen === "Monitoreo").sort((x, y) => (y.dsa || 0) - (x.dsa || 0))[0];
  $("#alertaT").textContent = nuevo ? `Nuevo: ${nuevo.n} (${nuevo.c}) para ${nuevo.srv}, nivel ${nuevo.nivel}.` : viejo ? `El más antiguo: ${viejo.n} (${viejo.c}), ${viejo.dsa || 0} días sin abasto.` : "Sin requerimientos abiertos.";
}
function nDisc() { return D.urg.filter((u) => { if (u.st !== "Sin abasto") return false; const f = IDX[u.c]; return u.s || (f && f.h === "C" && exDe(u.c) > 0 && diasDe(f) >= umDe(f).a); }).length + D.cat.filter((d) => exDe(d.c) === 0 && d.s).length; }

/* ---------- Navegación ---------- */
const VISTAS = [
  { v: "tablero", n: "Tablero directivo" },
  { v: "monitoreo", n: "Monitoreo por criticidad" },
  { v: "existencias", n: "Existencias consolidadas" },
  { g: "Ubicaciones" },
  { v: "almacen", n: "Almacén general", id: "nALM" },
  { v: "farmacia-hospitalaria", n: "Farmacia hospitalaria", id: "nFH" },
  { v: "farmacia-consulta", n: "Farmacia consulta externa", id: "nFCE" },
  { g: "Control" },
  { v: "conciliacion", n: "Conciliación", id: "nConc" },
  { v: "fondos", n: "Fondos fijos", id: "nFF" },
  { v: "requerimientos", n: "Requerimientos", id: "nReq" },
  { v: "controlados", n: "Controlados" },
  { v: "escalamiento", n: "Escalamiento" },
  { v: "escaneo", n: "Escaneo GS1", si: () => UBK.some((u) => P("mov_" + u)) },
  { v: "admin", n: "Administración", si: () => ["usuarios_gestionar", "perfiles_gestionar", "servicios_gestionar", "config_umbrales", "catalogo_cargar", "cpm_cargar", "bitacora", "atribuciones_usuario"].some(P) },
];
function pintaNav() {
  $("#nav").innerHTML = `<div class="marca">SIFAR-H</div><div class="sub">HAE "Agustín O'Horán" · YNIMB000036</div>` +
    VISTAS.map((x) => (x.g ? `<div class="grp">${x.g}</div>` : !x.si || x.si() ? `<a href="#${x.v}" data-v="${x.v}">${x.n}${x.id ? ` <span class="n" id="${x.id}"></span>` : ""}</a>` : "")).join("");
}
function contadores() {
  const set = (id, v) => { const el = $("#" + id); if (el) el.textContent = v || ""; };
  set("nReq", abiertos().length);
  UBK.forEach((u) => { const n = ST.movs.filter((m) => m.dest === u && m.estado === "transito").length; set("n" + u, n ? n + " por recibir" : ""); });
  set("nConc", nDisc());
  set("nFF", ST.ffSol.filter((s) => s.estado === "pendiente").length ? ST.ffSol.filter((s) => s.estado === "pendiente").length + " por autorizar" : "");
}
function cambio() { calc(); const a = document.activeElement; if (a && a.closest && a.closest("main") && /INPUT|SELECT|TEXTAREA/.test(a.tagName)) { S.pend = true; pintaAlerta(); contadores(); return; } ruta(true); }
document.addEventListener("focusout", () => setTimeout(() => { const a = document.activeElement; if (S.pend && !(a && /INPUT|SELECT|TEXTAREA/.test(a.tagName) && a.closest("main"))) ruta(true); }, 60));
function ruta(keep) {
  if (!D || !SES) return;
  let v = location.hash.slice(1) || "tablero";
  if (v === "cuenta") { location.hash = "tablero"; return pantallaCambio(true); }
  const def = VISTAS.find((x) => x.v === v);
  if (!V[v] || (def && def.si && !def.si())) v = "tablero";
  S.pend = false; const y = window.scrollY;
  $$("nav a").forEach((a) => a.classList.toggle("on", a.dataset.v === v));
  $("#main").innerHTML = V[v]();
  bind(v); pintaAlerta(); contadores();
  $$("[data-exp]").forEach((b) => b.addEventListener("click", () => exportar(b.dataset.exp, b.dataset.f)));
  if (keep) window.scrollTo(0, y);
}

/* ---------- Vistas ---------- */
const V = {};
V.tablero = () => {
  const C = D.cat.filter((d) => d.h === "C");
  const cnt = { crit: 0, rojo: 0, am: 0, ve: 0 }; C.forEach((d) => cnt[estado(d).k]++);
  const des = cnt.crit + cnt.rojo, ab = cnt.ve, ri = cnt.am;
  const ext = C.filter((d) => d.p === "Extrema"), extOk = ext.filter((d) => estado(d).k === "ve").length;
  const barras = ["Extrema", "Alta", "Media"].map((p) => { const g = C.filter((d) => d.p === p); const c = { crit: 0, rojo: 0, am: 0, ve: 0 }; g.forEach((d) => c[estado(d).k]++); const t = g.length || 1;
    return `<div class="barra"><span>${p} <span class="mono" style="color:var(--mut)">(${g.length})</span></span><div class="pila">${["crit", "rojo", "am", "ve"].map((k) => (c[k] ? `<span style="width:${(c[k] / t) * 100}%;background:${COL[k]}"></span>` : "")).join("")}</div><span class="mono" style="text-align:right;font-weight:700;color:var(--g2)">${pct(c.crit + c.rojo, g.length)}</span></div>`; }).join("");
  const critL = C.filter((d) => estado(d).k === "crit").sort((a, b) => exDe(a.c) - exDe(b.c) || b.cpm - a.cpm);
  const ubis = UBK.map((u) => { const piezas = Object.values(SAL[u]).reduce((a, b) => a + Math.max(0, b), 0); const claves = Object.values(SAL[u]).filter((q) => q > 0).length;
    return `<a href="#${UB[u].hash}"><b>${UB[u].n}</b><span class="v">${fmt(piezas)}</span><span class="nota" style="display:block;margin:0">piezas en ${fmt(claves)} claves${ST.cortes[u] ? "" : " · sin corte inicial"}</span></a>`; }).join("");
  return `<h1>Abasto efectivo de ${pct(ab, C.length)}: ${des} claves en desabasto y ${abiertos().length} requerimientos urgentes sin resolver</h1>
  <p class="lead">Existencias consolidadas del HAE "Agustín O'Horán" (almacén general, farmacia hospitalaria y farmacia de consulta externa) contra el CPM del hospital. Estado calculado con los umbrales de cada criticidad.</p>
  <div class="kpis">
   <div class="kpi"><div class="v c-ve">${pct(ab, C.length)}</div><div class="l">Abasto efectivo (${ab} de ${C.length} claves con CPM)</div></div>
   <div class="kpi"><div class="v c-oro">${pct(ab + ri, C.length)}</div><div class="l">Abasto con riesgo (+${ri})</div></div>
   <div class="kpi"><div class="v c-g">${pct(extOk, ext.length)}</div><div class="l">Claves EXTREMA en abasto (${extOk} de ${ext.length})</div></div>
   <div class="kpi"><div class="v c-g1">${abiertos().length}</div><div class="l">Requerimientos urgentes abiertos</div></div>
   <div class="kpi"><div class="v c-g">${ST.ffSol.filter((s) => s.estado === "pendiente").length}</div><div class="l">Cambios de fondo fijo por autorizar</div></div>
   <div class="kpi"><div class="v c-g1">${fmt(ST.movs.length)}</div><div class="l">Movimientos registrados</div></div>
  </div>
  <h2>Existencias por ubicación</h2><div class="ubis">${ubis}</div>
  <div class="grid2"><section><h2>Desabasto por criticidad</h2>${barras}
   <div class="leyenda"><span><i class="s-crit"></i>Crítico (EXTREMA sin abasto)</span><span><i class="s-rojo"></i>Desabasto</span><span><i class="s-am"></i>Riesgo</span><span><i class="s-ve"></i>Abasto</span></div>
   <p class="nota">Detalle y umbrales en <a href="#monitoreo">Monitoreo por criticidad</a>.</p></section>
   <section><h2>Claves EXTREMA sin abasto (${critL.length})</h2><div class="tw"><table><thead><tr><th>Clave</th><th>Insumo</th><th class="r">CPM</th><th class="r">Exist.</th></tr></thead><tbody>${critL.slice(0, 14).map((d) => `<tr><td class="mono">${esc(d.c)}</td><td>${esc(d.n)}</td><td class="r">${fmt(d.cpm)}</td><td class="r">${fmt(exDe(d.c))}</td></tr>`).join("") || '<tr><td colspan="4">Ninguna.</td></tr>'}</tbody></table></div></section></div>`;
};

V.monitoreo = () => {
  const crits = CRITS;
  const L = D.cat.filter((d) => (S.monCrit === "Todas" || d.p === S.monCrit) && (!S.monGc || d.gc.startsWith(S.monGc)));
  const conCpm = L.filter((d) => cpmDe(d, S.monUb) > 0);
  const c = { crit: 0, rojo: 0, am: 0, ve: 0 }; conCpm.forEach((d) => c[estado(d, S.monUb).k]++);
  const sinCpmEx = L.filter((d) => !cpmDe(d, S.monUb) && exDe(d.c, S.monUb) > 0).length;
  let F = S.monEst === "todos" ? L : L.filter((d) => estado(d, S.monUb).t === S.monEst);
  F = [...F].sort((a, b) => (diasDe(a, S.monUb) ?? 1e9) - (diasDe(b, S.monUb) ?? 1e9));
  EXP.mon = () => ({ titulo: `Monitoreo ${S.monCrit} ${S.monUb === "TOT" ? "hospital" : UB[S.monUb].n}`, cols: ["Clave", "Insumo", "Grupo CNIS", "Grupo terapéutico", "Criticidad", "CPM", "Existencia", "Días de inversión", "Estado"], filas: F.map((d) => [d.c, d.n, d.gc, d.g, d.p, cpmDe(d, S.monUb) || "", exDe(d.c, S.monUb), diasDe(d, S.monUb) ?? "", estado(d, S.monUb).t]) });
  const um = D.umbrales;
  return `<h1>Monitoreo por criticidad: ${S.monCrit === "Todas" ? "todas las claves" : "claves " + S.monCrit.toUpperCase()} · ${pct(c.ve, conCpm.length)} en abasto</h1>
  <p class="lead">Catálogo por criticidad de hospitales CPM 2027-2028 (${fmt(D.cat.length)} claves de medicamentos, nutriología, controlados y material de curación). Cada criticidad tiene sus propios umbrales de días de inversión.</p>
  <div class="tabs">${[...crits, "Todas"].map((k) => `<button type="button" data-crit="${k}" class="${S.monCrit === k ? "on" : ""}">${k} (${k === "Todas" ? D.cat.length : D.cat.filter((d) => d.p === k).length})</button>`).join("")}</div>
  <div class="filtros">
   <label>Grupo CNIS<select id="mGc"><option value="">Todos</option><option value="010">010 Medicamentos</option><option value="030">030 Nutriología</option><option value="040">040 Psicotrópicos y estupefacientes</option><option value="060">060 Material de curación</option></select></label>
   <label>Existencias de<select id="mUb"><option value="TOT">Todo el hospital</option>${UBK.map((u) => `<option value="${u}">${UB[u].n}</option>`).join("")}</select></label>
   <label>Estado<select id="mEst"><option value="todos">Todos</option><option>Crítico</option><option>Desabasto</option><option>Riesgo</option><option>Abasto</option><option>Sin CPM</option></select></label>
   ${botonesExp("mon")}
  </div>
  <div class="crit-k">
   <div class="t"><b class="c-g1">${fmt(conCpm.length)}</b><span class="meta">claves con CPM de ${fmt(L.length)}</span></div>
   <div class="t"><b class="c-ve">${fmt(c.ve)}</b><span class="meta">en abasto (${pct(c.ve, conCpm.length)})</span></div>
   <div class="t"><b class="c-oro">${fmt(c.am)}</b><span class="meta">en riesgo</span></div>
   <div class="t"><b class="c-g">${fmt(c.crit + c.rojo)}</b><span class="meta">en desabasto (${pct(c.crit + c.rojo, conCpm.length)})</span></div>
   <div class="t"><b class="c-g1">${fmt(sinCpmEx)}</b><span class="meta">sin CPM pero con existencia</span></div>
  </div>
  <h2>Umbrales por criticidad (días de inversión)</h2>
  <div class="tw"><table><thead><tr><th>Criticidad</th><th class="r">Desabasto si menos de</th><th class="r">Abasto desde</th><th>Riesgo</th></tr></thead><tbody>
  ${CRITS.map((k) => `<tr><td>${k}</td><td class="r">${P("config_umbrales") ? `<input type="number" min="1" max="364" value="${um[k]?.r ?? 3}" data-um="${k}" data-t="r" style="width:80px;min-height:34px;padding:4px 6px" aria-label="Desabasto ${k}">` : fmt(um[k]?.r)} días</td><td class="r">${P("config_umbrales") ? `<input type="number" min="2" max="365" value="${um[k]?.a ?? 8}" data-um="${k}" data-t="a" style="width:80px;min-height:34px;padding:4px 6px" aria-label="Abasto ${k}">` : fmt(um[k]?.a)} días</td><td>entre ambos valores</td></tr>`).join("")}</tbody></table></div>
  ${P("config_umbrales") ? '<p style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button class="b" type="button" id="gUm">Guardar umbrales</button><span id="umMsg" class="nota"></span></p>' : '<p class="nota">Los umbrales los ajusta la Administración.</p>'}
  <h2>Claves (${fmt(F.length)})</h2>
  <div class="tw"><table><thead><tr><th>Clave</th><th>Insumo</th><th>Grupo</th><th>Criticidad</th><th class="r">CPM</th><th class="r">Existencia</th><th class="r">Días</th><th>Estado</th></tr></thead><tbody>
  ${F.slice(0, S.lim).map((d) => `<tr><td class="mono">${esc(d.c)}</td><td>${esc(d.n)}${d.onc ? " · oncológica" : ""}</td><td>${esc(d.gc)}<div class="nota" style="margin:0">${esc(d.g)}</div></td><td>${esc(d.p)}</td><td class="r">${cpmDe(d, S.monUb) ? fmt(cpmDe(d, S.monUb)) : "—"}</td><td class="r">${fmt(exDe(d.c, S.monUb))}</td><td class="r">${diasDe(d, S.monUb) ?? "—"}</td><td>${chip(estado(d, S.monUb))}</td></tr>`).join("") || '<tr><td colspan="8">Sin claves con este filtro.</td></tr>'}</tbody></table></div>
  ${F.length > S.lim ? '<p><button class="b2" type="button" id="masMon">Mostrar 100 más</button></p>' : ""}
  ${D.excluidas?.length ? `<p class="nota">Claves del catálogo no cargadas por estar mal capturadas en el archivo: ${D.excluidas.map((x) => esc(x.clave_original + " (" + x.insumo + "): " + x.motivo)).join("; ")}.</p>` : ""}`;
};

V.existencias = () => {
  const grupos = [...new Set(D.cat.map((d) => d.gc))].sort();
  return `<h1>Existencias consolidadas por ubicación</h1>
  <p class="lead">Saldo vivo por clave en el almacén general y las dos farmacias. Los días de inversión usan la suma de las tres contra el CPM del hospital y los umbrales de la criticidad de cada clave.</p>
  <div class="filtros">
   <label>Buscar clave o insumo<input type="search" id="fq" value="${esc(S.q)}" placeholder="Ej. 010.000.0615 o sutura"></label>
   <label>Universo<select id="fh"><option value="C">Con CPM</option><option value="S">Sin CPM</option><option value="T">Todas</option></select></label>
   <label>Estado<select id="fe"><option value="todos">Todos</option><option>Crítico</option><option>Desabasto</option><option>Riesgo</option><option>Abasto</option></select></label>
   <label>Criticidad<select id="fc"><option value="todas">Todas</option>${CRITS.map((c) => `<option>${c}</option>`).join("")}</select></label>
   <label>Grupo CNIS<select id="fg"><option value="">Todos</option>${grupos.map((g) => `<option>${esc(g)}</option>`).join("")}</select></label>
   ${botonesExp("ex")}
  </div><div id="exRes"></div>`;
};
function filtraEx() {
  const g = $("#fg")?.value || "";
  let L = D.cat.filter((d) => S.fh === "T" || d.h === S.fh);
  if (S.q) { const q = S.q.toLowerCase(); L = L.filter((d) => d.c.includes(q) || d.n.toLowerCase().includes(q)); }
  if (S.fe !== "todos") L = L.filter((d) => estado(d).t === S.fe);
  if (S.fc !== "todas") L = L.filter((d) => d.p === S.fc);
  if (g) L = L.filter((d) => d.gc === g);
  return L.sort((a, b) => (diasDe(a) ?? 1e9) - (diasDe(b) ?? 1e9) || b.cpm - a.cpm);
}
function pintaEx() {
  const L = filtraEx(); const vis = L.slice(0, S.lim);
  EXP.ex = () => ({ titulo: "Existencias consolidadas", cols: ["Clave", "Insumo", "Grupo CNIS", "Criticidad", "CPM", "Almacén general", "Farmacia hospitalaria", "Farmacia consulta externa", "Total", "Días de inversión", "Estado"], filas: filtraEx().map((d) => [d.c, d.n, d.gc, d.p, d.cpm || "", SAL.ALM[d.c] || 0, SAL.FH[d.c] || 0, SAL.FCE[d.c] || 0, exDe(d.c), diasDe(d) ?? "", estado(d).t]) });
  $("#exRes").innerHTML = `<p class="nota" style="margin:0 0 8px">${fmt(L.length)} claves · mostrando ${vis.length}</p>
  <div class="tw"><table><thead><tr><th>Clave</th><th>Insumo</th><th>Criticidad</th><th class="r">CPM</th><th class="r">Almacén</th><th class="r">Farm. hosp.</th><th class="r">Farm. C.E.</th><th class="r">Total</th><th class="r">Días</th><th>Estado</th></tr></thead><tbody>
  ${vis.map((d) => `<tr><td class="mono">${esc(d.c)}</td><td>${esc(d.n)}<div class="nota" style="margin:0">${esc(d.gc)}</div></td><td>${esc(d.p)}</td><td class="r">${d.cpm ? fmt(d.cpm) : "—"}</td><td class="r">${fmt(SAL.ALM[d.c])}</td><td class="r">${fmt(SAL.FH[d.c])}</td><td class="r">${fmt(SAL.FCE[d.c])}</td><td class="r"><b>${fmt(exDe(d.c))}</b></td><td class="r">${diasDe(d) ?? "—"}</td><td>${chip(estado(d))}</td></tr>`).join("")}</tbody></table></div>
  ${L.length > vis.length ? '<p><button class="b2" id="mas" type="button">Mostrar 100 más</button></p>' : ""}`;
  $("#mas")?.addEventListener("click", () => { S.lim += 100; pintaEx(); });
}

function V_ub(ub) {
  const c = ST.cortes[ub]; const tipos = TIPOS[ub]; const puede = P("mov_" + ub);
  const st = S.ubQ[ub] || (S.ubQ[ub] = { tipo: tipos[0].k, q: "" });
  const piezas = Object.values(SAL[ub]).reduce((a, b) => a + Math.max(0, b), 0);
  const claves = Object.values(SAL[ub]).filter((q) => q > 0).length;
  const mios = ST.movs.filter((m) => m.ub === ub || m.dest === ub).sort((a, b) => (a.ts < b.ts ? 1 : -1));
  const pend = ST.movs.filter((m) => m.dest === ub && m.estado === "transito");
  const t = tipoDe(ub, st.tipo);
  const cpmPropio = Object.keys(D.cpmUb?.[ub] || {}).length;
  const listaT = () => Object.entries(SAL[ub]).filter(([cl, q]) => q !== 0 || TRA[ub][cl]).map(([cl, q]) => ({ c: cl, q, d: IDX[cl] }));
  const lista = listaT().filter((x) => !st.q || x.c.includes(st.q) || (x.d && x.d.n.toLowerCase().includes(st.q.toLowerCase()))).sort((a, b) => b.q - a.q).slice(0, 80);
  EXP["ub" + ub] = () => ({ titulo: "Existencias " + UB[ub].n, cols: ["Clave", "Insumo", "Grupo CNIS", "Criticidad", "Saldo", "En tránsito", "CPM", "Días de inversión", "Estado"], filas: listaT().sort((a, b) => a.c.localeCompare(b.c)).map((x) => [x.c, x.d?.n || "Clave por homologar", x.d?.gc || "", x.d?.p || "", x.q, TRA[ub][x.c] || 0, x.d ? cpmDe(x.d, ub) || "" : "", x.d ? diasDe(x.d, ub) ?? "" : "", x.d ? estado(x.d, ub).t : ""]) });
  EXP["mv" + ub] = () => ({ titulo: "Movimientos " + UB[ub].n, cols: ["Fecha", "Folio", "Movimiento", "Clave", "Insumo", "Cantidad", "Lote", "Documento", "Responsable", "Estado"], filas: mios.flatMap((m) => (m.items || []).map((i) => { const tt = tipoDe(m.ub, m.tipo); const out = m.ub === ub; const sg = out ? (tt.s === 0 ? Math.sign(i.q) : tt.s) : 1; return [hora(m.ts), m.folio, out ? tt.n : "Recepción de " + UB[m.ub].n, i.c, IDX[i.c]?.n || "", sg * Math.abs(i.q), i.lote || "", m.ref || "", m.uid, m.estado]; })) });
  return `<h1>${UB[ub].n}: ${fmt(piezas)} piezas en ${fmt(claves)} claves</h1>
  <p class="lead">Control propio de esta ubicación. Cada entrada suma y cada salida resta al registrarse; una transferencia suma en el destino cuando éste confirma la recepción. ${c ? `Corte inicial: ${esc(c.archivo)} (${hora(c.ts)}).` : "<b>Aún no tiene corte inicial:</b> cargue su inventario en Excel o CSV."} ${cpmPropio ? `Tiene CPM propio en ${fmt(cpmPropio)} claves.` : "Usa el CPM del hospital."}</p>
  ${pend.length ? `<h2>Por recibir</h2><div class="tarjetas">${pend.map((m) => `<div class="t alta"><div class="tt">${esc(m.folio)}</div><div class="meta">De ${esc(UB[m.ub].n)} · ${hora(m.ts)} · envió ${esc(m.uid)}</div>${(m.items || []).map((i) => `<div class="meta"><span class="mono">${esc(i.c)}</span> ${esc(IDX[i.c]?.n || "")} · <b>${fmt(i.q)}</b>${i.lote ? " · lote " + esc(i.lote) : ""}</div>`).join("")}${puede ? `<div class="acc"><button class="b" type="button" data-rec="${esc(m.id)}">Confirmar recepción</button><button class="b2" type="button" data-rech="${esc(m.id)}">Rechazar</button></div>` : ""}</div>`).join("")}</div>` : ""}
  <div class="ubg">
   ${puede ? `<section class="panel"><b style="font-size:16px">Registrar movimiento</b>
    <form class="fm" id="fMov" style="margin-top:10px" novalidate>
     <label>Tipo<select id="mTipo">${tipos.map((x) => `<option value="${x.k}" ${x.k === st.tipo ? "selected" : ""}>${esc(x.n)}</option>`).join("")}</select></label>
     <label>Clave CNIS<input id="mClave" list="dlClaves" type="text" autocomplete="off" required placeholder="Escriba o escanee la clave"></label>
     <div class="saldo-vivo" id="mSaldo"></div>
     ${t.s === 0 ? '<label>Sentido del ajuste<select id="mSigno"><option value="1">Sobrante (suma)</option><option value="-1">Faltante (resta)</option></select></label>' : ""}
     <div class="dos"><label>Cantidad (piezas)<input id="mCant" type="number" min="1" step="1" required></label><label>Lote<input id="mLote" type="text" placeholder="Obligatorio en controlados"></label></div>
     <div class="dos"><label>Caducidad<input id="mCad" type="date"></label>
     ${t.dest === "ub" ? `<label>Destino<select id="mDest">${UBK.filter((u) => u !== ub).map((u) => `<option value="${u}">${esc(UB[u].n)}</option>`).join("")}</select></label>` : t.dest === "srv" ? `<label>Servicio<select id="mDest">${D.servicios.filter((s) => s.activo).map((s) => `<option>${esc(s.nombre)}</option>`).join("")}</select></label>` : "<span></span>"}</div>
     ${t.doc ? `<label>${esc(t.doc)}${t.docReq ? " (obligatorio)" : ""}<input id="mDoc" type="text"></label>` : ""}
     ${t.mot ? '<label>Motivo o justificación (obligatorio)<input id="mMot" type="text" required></label>' : ""}
     <div id="mErr" role="alert"></div>
     <button class="b" type="submit">Registrar ${t.s > 0 ? "entrada" : t.s < 0 ? "salida" : "ajuste"}</button>
    </form>
    <hr style="border:0;border-top:1px solid var(--line);margin:18px 0">
    <b>Corte inicial o inventario físico (Excel o CSV)</b>
    <p class="nota">Columnas de clave y existencia (sirve el formato del archivo de abasto). Reemplaza la base de esta ubicación desde ahora.</p>
    <input type="file" id="fCorte" accept=".xlsx,.xls,.csv" aria-label="Archivo de corte"><div id="corteRes"></div>
   </section>` : `<section class="panel"><b>Solo consulta</b><p class="nota">Su cuenta no registra movimientos en ${esc(UB[ub].n)}.</p></section>`}
   <section>
    <div class="filtros"><label>Buscar en el saldo<input type="search" id="ubQ" value="${esc(st.q)}" placeholder="Clave o insumo"></label>${botonesExp("ub" + ub)}</div>
    <div class="tw"><table><thead><tr><th>Clave</th><th>Insumo</th><th class="r">Saldo</th><th class="r">Tránsito</th><th class="r">Días</th><th></th></tr></thead><tbody>${lista.map((x) => `<tr><td class="mono">${esc(x.c)}</td><td>${esc(x.d?.n || "Clave por homologar")}${esCtrl(x.c) ? ' · <b class="c-g">controlado</b>' : ""}</td><td class="r ${x.q < 0 ? "neg" : ""}">${fmt(x.q)}</td><td class="r">${fmt(TRA[ub][x.c])}</td><td class="r">${x.d ? diasDe(x.d, ub) ?? "—" : "—"}</td><td><button class="b2" type="button" data-kx="${esc(x.c)}" style="min-height:32px;padding:4px 8px">Kardex</button></td></tr>`).join("") || '<tr><td colspan="6">Sin existencias registradas.</td></tr>'}</tbody></table></div>
    ${S.kardexC[ub] ? kardex(ub, S.kardexC[ub]) : ""}
    <h2>Movimientos</h2><div class="filtros">${botonesExp("mv" + ub)}</div>
    <div class="tw"><table><thead><tr><th>Fecha</th><th>Folio</th><th>Movimiento</th><th>Clave</th><th class="r">Cantidad</th><th>Responsable</th><th>Estado</th></tr></thead><tbody>${mios.slice(0, 40).flatMap((m) => (m.items || []).map((i) => { const tt = tipoDe(m.ub, m.tipo); const out = m.ub === ub; const sg = out ? (tt.s === 0 ? Math.sign(i.q) : tt.s) : 1;
      return `<tr><td class="mono">${hora(m.ts)}</td><td class="mono">${esc(m.folio)}</td><td>${out ? esc(tt.n) : "Recepción de " + esc(UB[m.ub].n)}${m.dest && out ? " → " + esc(UB[m.dest] ? UB[m.dest].n : m.dest) : ""}</td><td class="mono">${esc(i.c)}</td><td class="r ${sg > 0 ? "pos" : "neg"}">${sg > 0 ? "+" : "−"}${fmt(Math.abs(i.q))}</td><td>${esc(m.uid)}</td><td>${m.estado === "transito" ? "En tránsito" : m.estado === "rechazado" ? "Rechazada" : "Aplicado"}</td></tr>`; })).join("") || '<tr><td colspan="7">Aún no hay movimientos.</td></tr>'}</tbody></table></div>
   </section>
  </div>`;
}
function kardex(ub, c) {
  const cort = ST.cortes[ub]; let s = cort ? +cort.items[c] || 0 : 0; const cts = cort ? cort.ts : "";
  const rows = [`<tr><td class="mono">${cort ? hora(cts) : "—"}</td><td>Saldo del corte inicial</td><td class="r"></td><td class="r"><b>${fmt(s)}</b></td><td></td></tr>`];
  [...ST.movs].sort((a, b) => (a.ts < b.ts ? -1 : 1)).forEach((m) => (m.items || []).forEach((i) => { if (i.c !== c) return; const t = tipoDe(m.ub, m.tipo);
    if (m.ub === ub && m.ts > cts) { const d = t.s === 0 ? i.q : t.s * i.q; s += d; rows.push(`<tr><td class="mono">${hora(m.ts)}</td><td>${esc(t.n)} · ${esc(m.folio)}</td><td class="r ${d > 0 ? "pos" : "neg"}">${d > 0 ? "+" : "−"}${fmt(Math.abs(d))}</td><td class="r"><b>${fmt(s)}</b></td><td>${esc(m.uid)}</td></tr>`); }
    if (m.dest === ub && m.estado === "recibido" && m.recTs > cts) { s += i.q; rows.push(`<tr><td class="mono">${hora(m.recTs)}</td><td>Recepción de ${esc(UB[m.ub].n)} · ${esc(m.folio)}</td><td class="r pos">+${fmt(i.q)}</td><td class="r"><b>${fmt(s)}</b></td><td>${esc(m.recUid)}</td></tr>`); } }));
  return `<h2>Kardex de ${esc(c)} · ${esc(IDX[c]?.n || "")}</h2><div class="tw"><table><thead><tr><th>Fecha</th><th>Concepto</th><th class="r">Movimiento</th><th class="r">Saldo</th><th>Responsable</th></tr></thead><tbody>${rows.reverse().join("")}</tbody></table></div>`;
}
V.almacen = () => V_ub("ALM"); V["farmacia-hospitalaria"] = () => V_ub("FH"); V["farmacia-consulta"] = () => V_ub("FCE");

async function registrar(ub) {
  const st = S.ubQ[ub]; const t = tipoDe(ub, st.tipo); const err = (m) => { $("#mErr").innerHTML = `<div class="warn">${esc(m)}</div>`; };
  const v = $("#mClave").value.trim(); const d = IDX[v] || D.cat.find((x) => x.n.toLowerCase() === v.toLowerCase());
  if (!d) return err("La clave no está en el catálogo maestro.");
  const q = Math.floor(+$("#mCant").value); if (!(q > 0)) return err("La cantidad debe ser un número entero mayor que cero.");
  const lote = $("#mLote").value.trim(); if (esCtrl(d.c) && !lote) return err("Los psicotrópicos y estupefacientes requieren lote.");
  const ref = $("#mDoc")?.value.trim() || ""; if (t.docReq && !ref) return err(`Capture el ${t.doc.toLowerCase()}.`);
  const mot = $("#mMot")?.value.trim() || ""; if (t.mot && !mot) return err("Capture el motivo o la justificación.");
  const sg = t.s === 0 ? +($("#mSigno")?.value || 1) : t.s;
  if (sg < 0 && q > (SAL[ub][d.c] || 0)) return err(`Salida rechazada: el saldo en ${UB[ub].n} es ${fmt(SAL[ub][d.c])}.`);
  const btn = $("#fMov button[type=submit]"); btn.disabled = true;
  try {
    const r = await post("movimiento", { ub, tipo: st.tipo, dest: $("#mDest")?.value || null, ref, mot, items: [{ c: d.c, q: t.s === 0 ? sg * q : q, lote, cad: $("#mCad").value || "" }] });
    await sincronizar(); $("#mErr").innerHTML = `<div class="ok-msg">${esc(r.folio)} registrado. Nuevo saldo de ${esc(d.c)}: ${fmt(r.saldos[d.c])}.</div>`;
  } catch (e) { err(e.message); } finally { const b = $("#fMov button[type=submit]"); if (b) b.disabled = false; }
}

V.conciliacion = () => {
  const sa = D.urg.filter((u) => u.st === "Sin abasto");
  const filas = sa.map((u) => { const f = IDX[u.c]; let v, k; const ex = exDe(u.c);
    if (!f || !f.cpm) { v = "La clave no tiene CPM en el hospital: homologar y justificar"; k = "gr"; }
    else if (ex > 0 && diasDe(f) >= umDe(f).a) { v = `Hay ${fmt(ex)} piezas en el hospital (${diasDe(f)} días): verificar disponibilidad o cerrar el reporte`; k = "am"; }
    else if (ex > 0) { v = `Existencia insuficiente (${fmt(ex)} piezas para un CPM de ${fmt(f.cpm)})`; k = "rojo"; }
    else { v = "Sin existencia en ninguna ubicación: desabasto confirmado"; k = "crit"; }
    if (u.s) v += ". SACIA la registra en su carga del 26/11, pero el monitoreo dice que no";
    return { u, f, v, k }; });
  const f0 = D.cat.filter((d) => exDe(d.c) === 0 && d.s);
  EXP.conc = () => ({ titulo: "Conciliación de fuentes", cols: ["Clave", "Insumo", "Criticidad", "Días sin abasto", "Almacén", "Farm. hosp.", "Farm. C.E.", "SACIA", "Dictamen"], filas: filas.map((x) => [x.u.c, x.u.n, x.u.cr, x.u.dsa, SAL.ALM[x.u.c] || 0, SAL.FH[x.u.c] || 0, SAL.FCE[x.u.c] || 0, x.u.s ? "Registrada" : "", x.v]) });
  return `<h1>Tres fuentes, tres verdades: ${nDisc()} discrepancias que deben aclararse antes de escalar</h1>
  <p class="lead">Cruce de las existencias de SIFAR-H, la carga masiva SACIA (26/11/2026) y el monitoreo de claves urgentes.</p>
  <div class="filtros">${botonesExp("conc")}</div>
  <div class="tw"><table><thead><tr><th>Clave</th><th>Insumo</th><th>Criticidad</th><th class="r">Días sin abasto</th><th class="r">Almacén</th><th class="r">Farm. hosp.</th><th class="r">Farm. C.E.</th><th>SACIA</th><th>Dictamen</th></tr></thead><tbody>
  ${filas.map((x) => `<tr><td class="mono">${esc(x.u.c)}</td><td>${esc(x.u.n)}</td><td>${esc(x.u.cr)}</td><td class="r">${fmt(x.u.dsa)}</td><td class="r">${fmt(SAL.ALM[x.u.c])}</td><td class="r">${fmt(SAL.FH[x.u.c])}</td><td class="r">${fmt(SAL.FCE[x.u.c])}</td><td>${x.u.s ? "Registrada" : "—"}</td><td><span class="chip" style="background:${COL[x.k]};margin-right:6px">${x.k === "am" ? "Revisar" : x.k === "gr" ? "Homologar" : x.k === "rojo" ? "Insuficiente" : "Confirmado"}</span>${esc(x.v)}</td></tr>`).join("")}</tbody></table></div>
  <h2>Claves en cero en SIFAR-H que SACIA sí registra (${f0.length})</h2>
  <div class="tw"><table><thead><tr><th>Clave</th><th>Insumo</th><th>Criticidad</th><th class="r">CPM</th></tr></thead><tbody>${f0.map((d) => `<tr><td class="mono">${esc(d.c)}</td><td>${esc(d.n)}</td><td>${esc(d.p)}</td><td class="r">${fmt(d.cpm)}</td></tr>`).join("") || '<tr><td colspan="4">Ninguna.</td></tr>'}</tbody></table></div>`;
};

V.fondos = () => {
  const mis = new Set(misServicios());
  const srvConFF = D.servicios.filter((s) => s.activo);
  if (!S.ffSel || !srvConFF.find((s) => s.id === S.ffSel)) S.ffSel = (srvConFF.find((s) => mis.has(s.id) && D.ff.some((f) => f.servicio_id === s.id)) || srvConFF.find((s) => D.ff.some((f) => f.servicio_id === s.id)) || srvConFF[0])?.id;
  const s = srvConFF.find((x) => x.id === S.ffSel);
  const items = D.ff.filter((f) => f.servicio_id === S.ffSel);
  const asignado = mis.has(S.ffSel);
  const fc = ST.ffc[S.ffSel] || { cont: {} };
  const pendientes = ST.ffSol.filter((x) => x.estado === "pendiente" && (P("ff_autorizar") || x.srvId === S.ffSel));
  const hist = ST.ffSol.filter((x) => x.srvId === S.ffSel && x.estado !== "pendiente").slice(0, 10);
  EXP.ff = () => ({ titulo: "Fondo fijo " + (s?.nombre || ""), cols: ["Clave", "Insumo", "Criticidad", "Dotación", "Contada", "A reponer", "Saldo farmacia hospitalaria", "Versión", "Observación"], filas: items.map((it) => { const cont = fc.cont[it.clave] ?? it.cantidad; return [it.clave, IDX[it.clave]?.n || "", IDX[it.clave]?.p || "", it.cantidad, cont, Math.max(0, it.cantidad - cont), SAL.FH[it.clave] || 0, it.version, it.observacion]; }) });
  return `<h1>Fondos fijos: ${D.servicios.filter((x) => x.activo && !D.ff.some((f) => f.servicio_id === x.id)).length} servicios sin dotación y ${ST.ffSol.filter((x) => x.estado === "pendiente").length} cambios por autorizar</h1>
  <p class="lead">Cada servicio opera solo su fondo. Los cambios a la dotación los propone el servicio y los autoriza la Administración; el surtimiento lo registra la Farmacia hospitalaria y descuenta de su saldo.</p>
  <div class="ffg">
   <div class="ff-lista">${srvConFF.map((x) => { const n = D.ff.filter((f) => f.servicio_id === x.id).length; return `<button type="button" data-srv="${esc(x.id)}" class="${x.id === S.ffSel ? "on" : ""}"><span><b>${esc(x.nombre)}</b><br><span class="nota" style="margin:0">${n} claves${mis.has(x.id) ? " · asignado a usted" : ""}</span></span><span class="chip" style="background:${n ? COL.ve : COL.rojo}">${n ? "Con dotación" : "Sin dotación"}</span></button>`; }).join("")}</div>
   <div>
    <div class="panel"><b style="font-size:17px">${esc(s?.nombre || "")}</b> ${asignado ? '<span class="pill">Asignado a su cuenta</span>' : '<span class="pill off">Solo consulta</span>'}
     <p class="nota">${items.length} claves en la dotación${fc.ts ? ` · último corte ${hora(fc.ts)} por ${esc(fc.uid)}` : ""}</p>
     <div class="filtros" style="margin:6px 0 0">${botonesExp("ff")}</div></div>
    ${items.length ? `<div class="tw" style="margin-top:12px"><table><thead><tr><th>Clave</th><th>Insumo</th><th>Criticidad</th><th class="r">Dotación</th><th class="r">Contada</th><th class="r">A reponer</th><th class="r">Farm. hosp.</th><th>Observación</th></tr></thead><tbody>
    ${items.map((it) => { const cont = fc.cont[it.clave] ?? it.cantidad; const rep = Math.max(0, it.cantidad - cont); const fh = SAL.FH[it.clave] || 0;
      return `<tr><td class="mono">${esc(it.clave)}</td><td>${esc(IDX[it.clave]?.n || "")}</td><td>${esc(IDX[it.clave]?.p || "")}</td><td class="r">${fmt(it.cantidad)}</td><td class="r">${asignado && P("ff_corte") ? `<input type="number" min="0" max="${it.cantidad}" value="${cont}" data-ffc="${esc(it.clave)}" data-max="${it.cantidad}" style="width:80px;min-height:34px;padding:4px 6px" aria-label="Contada ${esc(it.clave)}">` : fmt(cont)}</td><td class="r"><b data-rep="${esc(it.clave)}">${fmt(rep)}</b></td><td class="r ${rep > fh ? "neg" : ""}">${fmt(fh)}</td><td class="nota" style="margin:0">${esc(it.observacion)}</td></tr>`; }).join("")}</tbody></table></div>` : '<div class="warn" style="margin-top:10px">Este servicio aún no tiene dotación autorizada. El servicio la propone y la Administración la autoriza.</div>'}
    <p style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">${asignado && P("ff_corte") && items.length ? '<button class="b2" type="button" id="guardaCorte">Guardar corte</button>' : ""}${P("mov_FH") && items.length ? '<button class="b" type="button" id="surtir">Surtir desde Farmacia hospitalaria</button>' : ""}</p><div id="solMsg"></div>
    ${asignado && P("ff_solicitar") ? `<h2>Proponer cambio a la dotación</h2>
     <div class="panel admin-f"><p class="nota" style="margin:0">Agregue claves, cambie cantidades o escriba 0 para retirar una clave. El cambio se aplica cuando la Administración lo autoriza.</p>
      <div class="dos" style="display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr) auto;gap:8px;align-items:end"><label>Clave<input id="ffC" list="dlClaves" type="text" autocomplete="off"></label><label>Nueva cantidad<input id="ffQ" type="number" min="0"></label><button class="b2" type="button" id="ffAdd">Agregar</button></div>
      <div id="ffLista">${S.ffCambios.map((x, i) => `<div class="mini">${esc(x.c)} · ${esc(IDX[x.c]?.n || "")} → <b>${x.q === 0 ? "retirar" : fmt(x.q)}</b> <button class="b2" type="button" data-ffdel="${i}" style="min-height:28px;padding:2px 8px">Quitar</button></div>`).join("")}</div>
      <label>Motivo del cambio (obligatorio)<input id="ffMot" type="text"></label>
      <button class="b" type="button" id="ffEnviar" ${S.ffCambios.length ? "" : "disabled"}>Enviar a autorización</button><div id="ffMsg"></div></div>` : ""}
    <h2>Cambios ${P("ff_autorizar") ? "por autorizar (todos los servicios)" : "pendientes de este servicio"} (${pendientes.length})</h2>
    <div class="tarjetas">${pendientes.map((x) => `<div class="t alta"><div class="tt">${esc(nomServ(x.srvId))}</div><div class="meta">${hora(x.ts)} · propuso ${esc(x.uid)}</div>${x.cambios.map((c) => `<div class="meta"><span class="mono">${esc(c.c)}</span> ${esc(IDX[c.c]?.n || "")} → <b>${c.q === 0 ? "retirar" : fmt(c.q)}</b> (actual ${fmt(D.ff.find((f) => f.servicio_id === x.srvId && f.clave === c.c)?.cantidad || 0)})</div>`).join("")}<div class="meta">Motivo: ${esc(x.motivo)}</div>${P("ff_autorizar") ? `<label class="nota">Nota<input type="text" data-nota="${esc(x.id)}"></label><div class="acc"><button class="b" type="button" data-ffok="${esc(x.id)}">Autorizar</button><button class="b2" type="button" data-ffno="${esc(x.id)}">Rechazar</button></div>` : ""}</div>`).join("") || '<p class="nota">Sin cambios pendientes.</p>'}</div>
    ${hist.length ? `<h2>Historial de cambios</h2><div class="tw"><table><thead><tr><th>Fecha</th><th>Propuso</th><th>Cambios</th><th>Resultado</th></tr></thead><tbody>${hist.map((x) => `<tr><td class="mono">${hora(x.ts)}</td><td>${esc(x.uid)}</td><td>${x.cambios.map((c) => esc(c.c + " → " + c.q)).join("<br>")}</td><td>${x.estado === "autorizada" ? "Autorizada" : "Rechazada"} por ${esc(x.resuelve)} ${hora(x.resTs)}${x.nota ? " · " + esc(x.nota) : ""}</td></tr>`).join("")}</tbody></table></div>` : ""}
   </div>
  </div>`;
};

V.requerimientos = () => {
  const ab = abiertos(); const res = D.urg.filter((u) => u.st === "Resuelta");
  const card = (u) => { const n = u.nivel ? { Vital: 3, Urgente: 1, Adicional: 0 }[u.nivel] : nivelPorDias(u.dsa || 0, u.cr); const ent = u.origen === "SIFAR-H" ? u.enterados || {} : (ST.reqst[u.c] || {}).enterados || {};
    const puedeRes = P("req_resolver") && (u.origen === "SIFAR-H" ? !u.srvId || misServicios().includes(u.srvId) : P("todos_servicios"));
    return `<div class="t ${u.cr === "Extrema" || u.nivel === "Vital" ? "crit" : "alta"}"><div class="tt">${esc(u.n)}</div><div class="meta"><span class="mono">${esc(u.c)}</span> · ${esc(u.um || "")}</div>
     <div><span class="chip" style="background:${u.cr === "Extrema" || u.nivel === "Vital" ? "#621333" : "#9b2247"}">${esc(u.nivel || u.cr)}</span> <span class="chip ol">${u.origen === "SIFAR-H" ? esc(u.srv) + " · " + hora(u.ts) : esc(u.dsa) + " días sin abasto"}</span> <span class="chip ol">${NIV[n][0]} · ${esc(NIV[n][1])}</span></div>
     <div class="meta">Cantidad ${fmt(u.q)}${u.mot ? " · " + esc(u.mot) : ""} · existencia en el hospital ${fmt(exDe(u.c))}</div>
     ${Object.keys(ent).length ? `<div class="meta">Enterados: ${Object.entries(ent).map(([k, t]) => esc(k) + " " + hora(t)).join(", ")}</div>` : ""}
     <div class="acc">${P("req_enterado") ? `<button type="button" class="b2" data-ent="${esc(u.key)}" data-o="${u.origen}">Marcar enterado</button>` : ""}${puedeRes ? `<button type="button" class="b" data-res="${esc(u.key)}" data-o="${u.origen}">Confirmar recepción</button>` : ""}</div></div>`; };
  return `<h1>${ab.length} requerimientos abiertos; la alerta sigue en todas las pantallas hasta que se confirme la recepción</h1>
  <p class="lead">Escalamiento por días sin abasto: N1 primeras 24 h, N2 hasta 72 h, N3 hasta 6 días, N4 hasta 13 días y N5 después; las EXTREMA empiezan en N2.</p>
  ${P("req_crear") && misServicios().length ? '<p><button type="button" class="b" id="nuevoReq">Levantar requerimiento urgente</button></p>' : ""}
  <div class="tarjetas">${ab.map(card).join("")}</div>
  <h2>Resueltos</h2><div class="tarjetas">${[...ST.reqs.filter((r) => r.estado === "resuelto").map((r) => `<div class="t ok"><div class="tt">${esc(r.n)}</div><div class="meta">${esc(r.srv)} · confirmó ${esc(r.resUid)} ${hora(r.resTs)}</div></div>`), ...res.map((u) => `<div class="t ok"><div class="tt">${esc(u.n)}</div><div class="meta">${esc(u.c)} · resuelta en el monitoreo ${esc(u.res || "")}</div></div>`)].join("")}</div>`;
};

V.controlados = () => {
  const L = D.cat.filter((d) => d.ctrl);
  EXP.ctrl = () => ({ titulo: "Psicotrópicos y estupefacientes", cols: ["Clave", "Insumo", "Criticidad", "CPM", "Almacén", "Farm. hosp.", "Farm. C.E.", "Total", "Días", "Estado"], filas: L.map((d) => [d.c, d.n, d.p, d.cpm || "", SAL.ALM[d.c] || 0, SAL.FH[d.c] || 0, SAL.FCE[d.c] || 0, exDe(d.c), diasDe(d) ?? "", estado(d).t]) });
  return `<h1>Psicotrópicos y estupefacientes: ${L.length} claves con lote obligatorio y doble firma</h1>
  <p class="lead">Toda transferencia la confirma en el destino una persona distinta de la que envió. Los ajustes por diferencia los registra el Responsable sanitario con acta.</p>
  ${P("ctrl_conciliar") ? `<div class="panel admin-f" style="max-width:640px"><b>Acta de diferencia (ajuste o merma)</b>
   <div class="dos" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px">
    <label>Ubicación<select id="caUb">${UBK.map((u) => `<option value="${u}">${UB[u].n}</option>`).join("")}</select></label>
    <label>Tipo<select id="caT"><option value="AJ+">Ajuste: sobrante (suma)</option><option value="AJ-">Ajuste: faltante (resta)</option><option value="MER">Merma o baja</option></select></label>
    <label>Clave<input id="caC" list="dlCtrl" type="text"></label><label>Cantidad<input id="caQ" type="number" min="1"></label><label>Lote<input id="caL" type="text"></label></div>
   <datalist id="dlCtrl">${L.map((d) => `<option value="${esc(d.c)}">${esc(d.n)}</option>`).join("")}</datalist>
   <label>Número de acta y motivo<input id="caM" type="text"></label><button class="b" type="button" id="caOk">Registrar acta</button><div id="caMsg"></div></div>` : ""}
  <div class="filtros" style="margin-top:14px">${botonesExp("ctrl")}</div>
  <div class="tw"><table><thead><tr><th>Clave</th><th>Insumo</th><th>Criticidad</th><th class="r">CPM</th><th class="r">Almacén</th><th class="r">Farm. hosp.</th><th class="r">Farm. C.E.</th><th class="r">Días</th><th>Estado</th></tr></thead><tbody>
  ${L.map((d) => `<tr><td class="mono">${esc(d.c)}</td><td>${esc(d.n)}</td><td>${esc(d.p)}</td><td class="r">${d.cpm ? fmt(d.cpm) : "—"}</td><td class="r">${fmt(SAL.ALM[d.c])}</td><td class="r">${fmt(SAL.FH[d.c])}</td><td class="r">${fmt(SAL.FCE[d.c])}</td><td class="r">${diasDe(d) ?? "—"}</td><td>${chip(estado(d))}</td></tr>`).join("")}</tbody></table></div>`;
};

V.escalamiento = () => {
  const ab = abiertos().filter((u) => u.origen === "Monitoreo"); const car = NIV.map(() => []); ab.forEach((u) => car[nivelPorDias(u.dsa || 0, u.cr)].push(u));
  EXP.esc = () => ({ titulo: "Anexo de escalamiento N5", cols: ["Clave", "Insumo", "Criticidad", "Días sin abasto", "Cantidad mensual", "Existencia hospital"], filas: car[4].map((u) => [u.c, u.n, u.cr, u.dsa, u.q, exDe(u.c)]) });
  return `<h1>${car[4].length} de ${ab.length} claves sin abasto ya deberían estar en el nivel central</h1>
  <p class="lead">Cada clave avanza de nivel al vencer el plazo del anterior. Con 13 días o más llega a N5, donde se prepara el anexo para el oficio.</p>
  <div class="carriles">${NIV.map((n, i) => `<div class="carril"><h3>${n[0]} · ${esc(n[1])}</h3><div class="q">Plazo: ${esc(n[2])} · ${car[i].length} claves</div>${car[i].map((u) => `<div class="mini"><b>${esc(u.n)}</b>${esc(u.c)} · ${fmt(u.dsa)} días · ${esc(u.cr)}</div>`).join("") || '<div class="q">Sin claves</div>'}</div>`).join("")}</div>
  ${P("escalamiento") ? `<h2>Anexo N5 para oficio</h2>${botonesExp("esc")}` : ""}`;
};

V.escaneo = () => {
  const ubs = UBK.filter((u) => P("mov_" + u)); if (!S.scanUb || !ubs.includes(S.scanUb)) S.scanUb = ubs[0];
  const tipos = TIPOS[S.scanUb].filter((t) => !t.dest && !t.mot && !t.docReq); if (!tipos.find((t) => t.k === S.scanTipo)) S.scanTipo = tipos[0].k;
  return `<h1>Escaneo: cada lectura confirmada mueve la existencia de su ubicación</h1>
  <p class="lead">Lector USB o Bluetooth (funciona como teclado) o captura manual. Acepta claves CNIS y cadenas GS1 con (01) GTIN, (10) lote, (17) caducidad y (21) serie.</p>
  <div class="filtros"><label>Ubicación<select id="scUb">${ubs.map((u) => `<option value="${u}" ${u === S.scanUb ? "selected" : ""}>${esc(UB[u].n)}</option>`).join("")}</select></label>
  <label>Movimiento<select id="scTipo">${tipos.map((t) => `<option value="${t.k}" ${t.k === S.scanTipo ? "selected" : ""}>${esc(t.n)}</option>`).join("")}</select></label></div>
  <input class="scan" id="scan" type="text" autocomplete="off" placeholder="Escanee o escriba y presione Enter" aria-label="Código escaneado"><div class="res" id="scanRes"></div>`;
};
function escanea(v) {
  v = v.trim(); if (!v) return; const now = Date.now();
  if (v === S.lastScan.v && now - S.lastScan.t < 3000) { $("#scanRes").innerHTML = '<div class="warn">Lectura repetida en menos de 3 segundos: se ignoró.</div>'; return; }
  S.lastScan = { v, t: now };
  const g = {}; let m; const re = /\((\d{2})\)([^()]+)/g; while ((m = re.exec(v))) g[m[1]] = m[2];
  if (Object.keys(g).length) { $("#scanRes").innerHTML = `<div class="panel"><b>Código GS1 leído</b><p class="nota">GTIN ${esc(g["01"] || "—")} · lote ${esc(g["10"] || "—")} · caducidad ${esc(g["17"] || "—")}. El GTIN debe estar vinculado a una clave CNIS para mover existencias; capture la clave.</p></div>`; return; }
  const d = D.cat.find((x) => x.c === v || x.c.replace(/\./g, "") === v.replace(/\./g, ""));
  if (!d) { $("#scanRes").innerHTML = '<div class="warn">La clave no está en el catálogo maestro.</div>'; return; }
  const ub = S.scanUb, t = tipoDe(ub, S.scanTipo);
  $("#scanRes").innerHTML = `<div class="panel"><b>${esc(d.n)}</b><div class="nota mono">${esc(d.c)} · saldo en ${esc(UB[ub].n)}: <b>${fmt(SAL[ub][d.c])}</b></div>
   <div class="fm" style="margin-top:10px"><div class="dos"><label>Cantidad<input id="scQ" type="number" min="1" value="1"></label><label>Lote<input id="scL" type="text" placeholder="${esCtrl(d.c) ? "Obligatorio" : "Opcional"}"></label></div>
   <button class="b" type="button" id="scOk">Confirmar: ${esc(t.n)}</button><div id="scMsg"></div></div></div>`;
  $("#scOk").addEventListener("click", async () => { const q = Math.floor(+$("#scQ").value); const lote = $("#scL").value.trim(); const msg = (x) => ($("#scMsg").innerHTML = x);
    if (!(q > 0)) return msg('<div class="warn">Cantidad inválida.</div>'); if (esCtrl(d.c) && !lote) return msg('<div class="warn">Los controlados requieren lote.</div>');
    try { const r = await post("movimiento", { ub, tipo: t.k, ref: "Escaneo", items: [{ c: d.c, q, lote }] }); await sincronizar(); msg(`<div class="ok-msg">${esc(r.folio)} registrado. Nuevo saldo: ${fmt(r.saldos[d.c])}.</div>`); $("#scOk").disabled = true; } catch (e) { msg(`<div class="warn">${esc(e.message)}</div>`); } });
}

/* ---------- Administración ---------- */
V.admin = () => {
  if (!ADM && (P("usuarios_gestionar") || P("perfiles_gestionar"))) { cargarAdmin(); return '<p class="lead">Cargando usuarios y perfiles…</p>'; }
  const tabs = [["usuarios", "Usuarios y contraseñas", P("usuarios_gestionar") || P("atribuciones_usuario")], ["perfiles", "Perfiles y atribuciones", P("perfiles_gestionar")], ["servicios", "Servicios", P("servicios_gestionar")], ["cargas", "Catálogo y CPM", P("catalogo_cargar") || P("cpm_cargar")], ["bitacora", "Bitácora", P("bitacora")]].filter((t) => t[2]);
  if (!tabs.find((t) => t[0] === S.admTab)) S.admTab = tabs[0]?.[0];
  return `<h1>Administración</h1><p class="lead">${SES.perfil === "maestro" ? "Como Administrador maestro gestiona perfiles y atribuciones de todos los usuarios, incluida la Administración." : "Alta de usuarios, asignación de perfil y servicios, y restablecimiento de contraseñas."}</p>
  <div class="tabs">${tabs.map((t) => `<button type="button" data-adm="${t[0]}" class="${S.admTab === t[0] ? "on" : ""}">${t[1]}</button>`).join("")}</div>
  <div id="admBody">${({ usuarios: admUsuarios, perfiles: admPerfiles, servicios: admServicios, cargas: admCargas, bitacora: admBitacora }[S.admTab] || (() => ""))()}</div>`;
};
async function cargarAdmin() { try { ADM = await api("admin/listado"); ruta(true); } catch (e) { alerta(e.message); } }
const perfilNom = (id) => ADM?.perfiles.find((p) => p.id === id)?.nombre || id;
function perfilesAsignables() { return (ADM?.perfiles || []).filter((p) => p.activo && (SES.perfil === "maestro" || !["maestro", "admin"].includes(p.id))); }
function admUsuarios() {
  const u = ADM.usuarios.find((x) => x.id === S.admSel) || null;
  const editable = (x) => SES.perfil === "maestro" || !["maestro", "admin"].includes(x.perfil_id);
  const servs = D.servicios.filter((s) => s.activo);
  return `<div class="grid2" style="grid-template-columns:minmax(0,1.25fr) minmax(0,1fr)"><section>
   <div class="filtros"><button class="b" type="button" id="uNuevo">Dar de alta usuario</button></div>
   <div class="tw"><table><thead><tr><th>Nombre</th><th>Usuario</th><th>Perfil</th><th>Servicios</th><th>Estado</th><th>Último acceso</th></tr></thead><tbody>
   ${ADM.usuarios.map((x) => `<tr><td><a href="#admin" data-usel="${esc(x.id)}">${esc(x.nombre)}</a></td><td class="mono">${esc(x.usuario)}</td><td>${esc(perfilNom(x.perfil_id))}${(x.permisos_bloqueados || []).length ? ' <span class="pill off">atribuciones bloqueadas</span>' : ""}</td><td>${(x.servicios || []).map(nomServ).map(esc).join(", ") || "—"}</td><td>${x.activo ? '<span class="pill">Activo</span>' : '<span class="pill off">Inactivo</span>'}${x.debe_cambiar ? ' <span class="pill off">contraseña temporal</span>' : ""}${x.bloqueado_hasta && new Date(x.bloqueado_hasta) > new Date() ? ' <span class="pill off">bloqueado</span>' : ""}</td><td class="mono">${x.ultimo_acceso ? hora(x.ultimo_acceso) : "—"}</td></tr>`).join("")}</tbody></table></div>
  </section><section class="panel admin-f">
   ${S.admSel === "nuevo" || u ? `<b style="font-size:16px">${u ? "Editar " + esc(u.nombre) : "Alta de usuario"}</b>
   ${u && !editable(u) ? '<div class="warn">Solo el Administrador maestro modifica cuentas de Administración.</div>' : `
   <label>Nombre completo<input id="uN" type="text" value="${esc(u?.nombre || "")}"></label>
   ${u ? `<p class="nota" style="margin:0">Usuario: <b class="mono">${esc(u.usuario)}</b></p>` : '<label>Usuario (sin espacios, ej. ana.lopez)<input id="uU" type="text" autocomplete="off"></label>'}
   <label>Perfil<select id="uP">${perfilesAsignables().concat(u && !perfilesAsignables().find((p) => p.id === u.perfil_id) ? [ADM.perfiles.find((p) => p.id === u.perfil_id)] : []).map((p) => `<option value="${esc(p.id)}" ${u?.perfil_id === p.id ? "selected" : ""}>${esc(p.nombre)}</option>`).join("")}</select></label>
   <div><span class="nota">Servicios asignados (para operar fondo fijo y requerimientos)</span><div class="checks">${servs.map((s) => `<label><input type="checkbox" data-us="${esc(s.id)}" ${(u?.servicios || []).includes(s.id) ? "checked" : ""}>${esc(s.nombre)}</label>`).join("")}</div></div>
   ${u ? `<label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="uA" ${u.activo ? "checked" : ""} style="width:auto;min-height:0"> Cuenta activa</label>` : ""}
   <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="b" type="button" id="uGuardar">${u ? "Guardar cambios" : "Dar de alta y generar contraseña temporal"}</button>${u ? '<button class="b2" type="button" id="uReset">Restablecer contraseña</button>' : ""}</div>`}
   <div id="uMsg"></div>
   ${u && P("atribuciones_usuario") && u.perfil_id !== "maestro" ? `<hr style="border:0;border-top:1px solid var(--line);margin:8px 0"><b>Atribuciones de esta cuenta</b><p class="nota" style="margin:0">Heredadas del perfil ${esc(perfilNom(u.perfil_id))}. Puede permitir una adicional o bloquear una del perfil.</p>
    <div class="tw"><table><thead><tr><th>Atribución</th><th>Del perfil</th><th>Ajuste</th></tr></thead><tbody>${Object.entries(ADM.permisos).filter(([k]) => !ADM.soloMaestro.includes(k)).map(([k, n]) => { const delPerfil = (ADM.perfiles.find((p) => p.id === u.perfil_id)?.permisos || []).includes(k); const v = (u.permisos_bloqueados || []).includes(k) ? "bloq" : (u.permisos_extra || []).includes(k) ? "extra" : ""; return `<tr><td>${esc(n)}</td><td>${delPerfil ? "Sí" : "—"}</td><td><select data-atr="${k}" style="min-height:34px;padding:4px 6px;width:auto;min-width:140px"><option value="">Como el perfil</option><option value="extra" ${v === "extra" ? "selected" : ""}>Permitir</option><option value="bloq" ${v === "bloq" ? "selected" : ""}>Bloquear</option></select></td></tr>`; }).join("")}</tbody></table></div>
    <button class="b" type="button" id="uAtr">Guardar atribuciones</button><div id="atrMsg"></div>` : ""}` : '<p class="nota">Seleccione un usuario o dé de alta uno nuevo.</p>'}
  </section></div>`;
}
function admPerfiles() {
  const p = ADM.perfiles.find((x) => x.id === S.admPerf) || null;
  return `<div class="grid2"><section><div class="filtros"><button class="b" type="button" id="pNuevo">Crear perfil</button></div>
   <div class="tw"><table><thead><tr><th>Perfil</th><th>Atribuciones</th><th>Usuarios</th><th>Estado</th></tr></thead><tbody>${ADM.perfiles.map((x) => `<tr><td><a href="#admin" data-psel="${esc(x.id)}">${esc(x.nombre)}</a><div class="nota" style="margin:0">${esc(x.descripcion)}</div></td><td class="r">${x.permisos.length}</td><td class="r">${ADM.usuarios.filter((u) => u.perfil_id === x.id).length}</td><td>${x.activo ? '<span class="pill">Activo</span>' : '<span class="pill off">Inactivo</span>'}</td></tr>`).join("")}</tbody></table></div></section>
   <section class="panel admin-f">${S.admPerf === "nuevo" || p ? (p?.id === "maestro" ? '<div class="warn">El perfil de Administrador maestro conserva siempre todas las atribuciones.</div>' : `<b style="font-size:16px">${p ? "Editar " + esc(p.nombre) : "Nuevo perfil"}</b>
    ${p ? `<p class="nota" style="margin:0">Identificador: <b class="mono">${esc(p.id)}</b></p>` : '<label>Identificador (minúsculas, sin espacios, ej. jefatura-piso)<input id="pId" type="text"></label>'}
    <label>Nombre<input id="pN" type="text" value="${esc(p?.nombre || "")}"></label><label>Descripción<input id="pD" type="text" value="${esc(p?.descripcion || "")}"></label>
    <div class="checks">${Object.entries(ADM.permisos).filter(([k]) => !ADM.soloMaestro.includes(k)).map(([k, n]) => `<label><input type="checkbox" data-pp="${k}" ${(p?.permisos || []).includes(k) ? "checked" : ""}>${esc(n)}</label>`).join("")}</div>
    <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="pA" ${!p || p.activo ? "checked" : ""} style="width:auto;min-height:0"> Perfil activo</label>
    <button class="b" type="button" id="pGuardar">Guardar perfil</button><div id="pMsg"></div><p class="nota">Al guardar, las sesiones de quienes tienen este perfil se cierran para aplicar los cambios.</p>`) : '<p class="nota">Seleccione un perfil o cree uno nuevo.</p>'}</section></div>`;
}
function admServicios() {
  return `<div class="grid2"><section><div class="tw"><table><thead><tr><th>Servicio</th><th>Claves en dotación</th><th>Usuarios asignados</th><th>Estado</th><th></th></tr></thead><tbody>${D.servicios.map((s) => `<tr><td><input type="text" value="${esc(s.nombre)}" data-sn="${esc(s.id)}" style="min-height:34px;padding:4px 6px"></td><td class="r">${D.ff.filter((f) => f.servicio_id === s.id).length}</td><td class="r">${(ADM?.usuarios || []).filter((u) => (u.servicios || []).includes(s.id)).length}</td><td><select data-sa="${esc(s.id)}" style="min-height:34px;padding:4px 6px"><option value="1" ${s.activo ? "selected" : ""}>Activo</option><option value="0" ${s.activo ? "" : "selected"}>Inactivo</option></select></td><td><button class="b2" type="button" data-sg="${esc(s.id)}" style="min-height:32px;padding:4px 8px">Guardar</button></td></tr>`).join("")}</tbody></table></div></section>
   <section class="panel admin-f"><b>Nuevo servicio</b><label>Nombre<input id="sN" type="text"></label><button class="b" type="button" id="sNuevo">Agregar servicio</button><div id="sMsg"></div></section></div>`;
}
function admCargas() {
  return `<div class="grid2">${P("catalogo_cargar") ? `<section class="panel admin-f"><b>Catálogo por criticidad</b><p class="nota" style="margin:0">Excel con el formato de "Claves por criticidad hospitales CPM": columnas Criticidad, Clave CNIS, Insumo, Descripción, Grupo CNIS y Grupo terapéutico. Agrega claves nuevas y actualiza las existentes; Laboratorio (080) y Radiología (070) se omiten.</p><input type="file" id="catF" accept=".xlsx,.xls,.csv"><div id="catMsg"></div></section>` : ""}
   ${P("cpm_cargar") ? `<section class="panel admin-f"><b>CPM</b><p class="nota" style="margin:0">Excel o CSV con columnas de clave y CPM. Puede cargar el CPM del hospital o un CPM propio de una ubicación; la ubicación sin CPM propio usa el del hospital. La carga reemplaza el CPM anterior de esa ubicación.</p>
    <label>Aplicar a<select id="cpmUb"><option value="*">Hospital (todas las ubicaciones)</option>${UBK.map((u) => `<option value="${u}">${UB[u].n} (CPM propio)</option>`).join("")}</select></label><input type="file" id="cpmF" accept=".xlsx,.xls,.csv"><div id="cpmMsg"></div></section>` : ""}</div>`;
}
const admBitacora = () => `<div class="panel"><p>La bitácora registra inicios de sesión, movimientos, cortes, autorizaciones, altas y cambios de cuentas.</p><button class="b" type="button" id="bitDesc">Descargar bitácora (CSV)</button></div>`;

/* ---------- Eventos por vista ---------- */
function bind(v) {
  if (v === "monitoreo") {
    $("#mGc").value = S.monGc; $("#mUb").value = S.monUb; $("#mEst").value = S.monEst;
    $$("[data-crit]").forEach((b) => b.addEventListener("click", () => { S.monCrit = b.dataset.crit; S.lim = 80; ruta(true); }));
    [["#mGc", "monGc"], ["#mUb", "monUb"], ["#mEst", "monEst"]].forEach(([s, k]) => $(s).addEventListener("change", (e) => { S[k] = e.target.value; S.lim = 80; ruta(true); }));
    $("#masMon")?.addEventListener("click", () => { S.lim += 100; ruta(true); });
    $("#gUm")?.addEventListener("click", async () => { const um = {}; CRITS.forEach((k) => (um[k] = { r: +$(`[data-um="${k}"][data-t="r"]`).value, a: +$(`[data-um="${k}"][data-t="a"]`).value }));
      try { const r = await post("umbrales", um); D.umbrales = r.umbrales; ruta(true); } catch (e) { $("#umMsg").textContent = e.message; } });
  }
  if (v === "existencias") {
    $("#fh").value = S.fh; $("#fe").value = S.fe; $("#fc").value = S.fc;
    const up = () => { S.q = $("#fq").value; S.fh = $("#fh").value; S.fe = $("#fe").value; S.fc = $("#fc").value; S.lim = 80; pintaEx(); };
    ["#fq", "#fh", "#fe", "#fc", "#fg"].forEach((s) => $(s).addEventListener("input", up)); pintaEx();
  }
  const ub = { almacen: "ALM", "farmacia-hospitalaria": "FH", "farmacia-consulta": "FCE" }[v];
  if (ub) {
    if ($("#fMov")) {
      $("#mTipo").addEventListener("change", (e) => { S.ubQ[ub].tipo = e.target.value; ruta(true); });
      $("#mClave").addEventListener("input", () => { const d = IDX[$("#mClave").value.trim()]; $("#mSaldo").innerHTML = d ? `${esc(d.n)} · ${esc(d.p)} · saldo aquí <b>${fmt(SAL[ub][d.c])}</b> · hospital ${fmt(exDe(d.c))}${esCtrl(d.c) ? ' · <b class="c-g">controlado: lote obligatorio</b>' : ""}` : ""; });
      $("#fMov").addEventListener("submit", (e) => { e.preventDefault(); registrar(ub); });
      $("#fCorte").addEventListener("change", async (e) => { const f = e.target.files[0]; if (!f) return; const out = $("#corteRes");
        try { const t = await leeTabla(f, { c: /CLAVE/, e: /EXIST|CANTIDAD|SALDO/ }); const items = {}; let malas = 0;
          t.filas.forEach((r) => { const c = normClave(r[t.idx.c]); if (!c) return; const q = Number(String(r[t.idx.e] ?? "0").replace(/,/g, "")); if (!/^\d{3}\.\d{3}\.\d{4}(\.\d{2})?$/.test(c) || !isFinite(q) || q < 0) { malas++; return; } items[c] = (items[c] || 0) + q; });
          const n = Object.keys(items).length; out.innerHTML = `<div class="panel" style="margin-top:8px">${fmt(n)} claves · ${fmt(Object.values(items).reduce((a, b) => a + b, 0))} piezas · ${malas} renglones con error<br><button class="b" type="button" id="okCorte" ${n ? "" : "disabled"}>Confirmar corte</button></div>`;
          $("#okCorte")?.addEventListener("click", async () => { try { await post("corte", { ub, archivo: f.name, hash: t.hash, items }); await sincronizar(); } catch (err) { out.innerHTML = `<div class="warn">${esc(err.message)}</div>`; } });
        } catch (err) { out.innerHTML = `<div class="warn">${esc(err.message)}</div>`; } });
    }
    $("#ubQ").addEventListener("change", (e) => { S.ubQ[ub].q = e.target.value.trim(); ruta(true); });
    $$("[data-kx]").forEach((b) => b.addEventListener("click", () => { S.kardexC[ub] = b.dataset.kx; ruta(true); }));
    $$("[data-rec]").forEach((b) => b.addEventListener("click", async () => { try { await post("recibir", { id: b.dataset.rec, acepta: true }); await sincronizar(); } catch (e) { alerta(e.message); } }));
    $$("[data-rech]").forEach((b) => b.addEventListener("click", async () => { try { await post("recibir", { id: b.dataset.rech, acepta: false }); await sincronizar(); } catch (e) { alerta(e.message); } }));
  }
  if (v === "fondos") {
    $$("[data-srv]").forEach((b) => b.addEventListener("click", () => { S.ffSel = b.dataset.srv; S.ffCambios = []; ruta(); }));
    const cont = () => { const c = {}; $$("[data-ffc]").forEach((i) => (c[i.dataset.ffc] = Math.min(+i.dataset.max, Math.max(0, +i.value || 0)))); return c; };
    $$("[data-ffc]").forEach((i) => i.addEventListener("input", () => { const it = D.ff.find((f) => f.servicio_id === S.ffSel && f.clave === i.dataset.ffc); const el = $(`[data-rep="${CSS.escape(i.dataset.ffc)}"]`); if (el && it) el.textContent = fmt(Math.max(0, it.cantidad - (+i.value || 0))); }));
    $("#guardaCorte")?.addEventListener("click", async () => { try { await post("fondo-corte", { servicio: S.ffSel, cont: cont() }); await sincronizar(); } catch (e) { $("#solMsg").innerHTML = `<div class="warn">${esc(e.message)}</div>`; } });
    $("#surtir")?.addEventListener("click", async () => {
      const fc = ST.ffc[S.ffSel]?.cont || {}; const c = $$("[data-ffc]").length ? cont() : fc; const disp = { ...SAL.FH }; const items = [], pend = [];
      D.ff.filter((f) => f.servicio_id === S.ffSel).forEach((it) => { const rep = Math.max(0, it.cantidad - (c[it.clave] ?? it.cantidad)); if (!rep) return; const q = Math.min(rep, Math.max(0, disp[it.clave] || 0)); if (q > 0 && !esCtrl(it.clave)) { items.push({ c: it.clave, q }); disp[it.clave] -= q; c[it.clave] = (c[it.clave] ?? it.cantidad) + q; } if (q < rep || esCtrl(it.clave)) pend.push({ c: it.clave, q: rep - (esCtrl(it.clave) ? 0 : q) }); });
      if (!items.length && !pend.length) { $("#solMsg").innerHTML = '<div class="nota">El fondo está completo.</div>'; return; }
      try { if (items.length) await post("movimiento", { ub: "FH", tipo: "SRV", dest: nomServ(S.ffSel), ref: "Reposición de fondo fijo", items }); await sincronizar();
        $("#solMsg").innerHTML = `<div class="${pend.length ? "warn" : "ok-msg"}">${items.length ? `Surtidos ${items.length} renglones; ya se descontaron de la Farmacia hospitalaria. ` : ""}${pend.length ? `Pendientes ${pend.length} renglones (saldo insuficiente o controlados, que se surten uno por uno con lote): ${pend.map((p) => esc(p.c) + " (" + fmt(p.q) + ")").join(", ")}.` : ""}</div>`;
      } catch (e) { $("#solMsg").innerHTML = `<div class="warn">${esc(e.message)}</div>`; } });
    $("#ffAdd")?.addEventListener("click", () => { const c = $("#ffC").value.trim(); const q = Number($("#ffQ").value); if (!IDX[c]) return ($("#ffMsg").innerHTML = '<div class="warn">La clave no está en el catálogo.</div>'); if (!(q >= 0) || $("#ffQ").value === "") return ($("#ffMsg").innerHTML = '<div class="warn">Capture la nueva cantidad (0 para retirar).</div>'); S.ffCambios = S.ffCambios.filter((x) => x.c !== c).concat([{ c, q }]); ruta(true); });
    $$("[data-ffdel]").forEach((b) => b.addEventListener("click", () => { S.ffCambios.splice(+b.dataset.ffdel, 1); ruta(true); }));
    $("#ffEnviar")?.addEventListener("click", async () => { try { await post("ff-solicitud", { srvId: S.ffSel, cambios: S.ffCambios, motivo: $("#ffMot").value }); S.ffCambios = []; await sincronizar(); } catch (e) { $("#ffMsg").innerHTML = `<div class="warn">${esc(e.message)}</div>`; } });
    const resolver = async (id, ok) => { try { await post("ff-resolver", { id, autoriza: ok, nota: $(`[data-nota="${CSS.escape(id)}"]`)?.value || "" }); await cargarDatos(); await sincronizar(); } catch (e) { alerta(e.message); } };
    $$("[data-ffok]").forEach((b) => b.addEventListener("click", () => resolver(b.dataset.ffok, true)));
    $$("[data-ffno]").forEach((b) => b.addEventListener("click", () => resolver(b.dataset.ffno, false)));
  }
  if (v === "requerimientos") {
    $("#nuevoReq")?.addEventListener("click", () => { $("#rSrv").innerHTML = misServicios().map((id) => `<option value="${esc(id)}">${esc(nomServ(id))}</option>`).join(""); $("#rErr").innerHTML = ""; $("#dlg").classList.add("on"); $("#rSrv").focus(); });
    $$("[data-ent]").forEach((b) => b.addEventListener("click", async () => { try { await post("requerimiento-accion", { key: b.dataset.ent, origen: b.dataset.o, accion: "enterado" }); await sincronizar(); } catch (e) { alerta(e.message); } }));
    $$("[data-res]").forEach((b) => b.addEventListener("click", async () => { try { await post("requerimiento-accion", { key: b.dataset.res, origen: b.dataset.o, accion: "resuelto" }); await sincronizar(); } catch (e) { alerta(e.message); } }));
  }
  if (v === "controlados") {
    $("#caOk")?.addEventListener("click", async () => { const t = $("#caT").value; const q = Math.floor(+$("#caQ").value); const c = $("#caC").value.trim(); const msg = (x) => ($("#caMsg").innerHTML = x);
      if (!IDX[c] || !esCtrl(c)) return msg('<div class="warn">Elija una clave de psicotrópicos o estupefacientes.</div>'); if (!(q > 0)) return msg('<div class="warn">Cantidad inválida.</div>');
      try { const r = await post("movimiento", { ub: $("#caUb").value, tipo: t === "MER" ? "MER" : "AJ", mot: $("#caM").value, items: [{ c, q: t === "AJ-" ? -q : q, lote: $("#caL").value }] }); await sincronizar(); } catch (e) { msg(`<div class="warn">${esc(e.message)}</div>`); } });
  }
  if (v === "escaneo") {
    $("#scUb").addEventListener("change", (e) => { S.scanUb = e.target.value; S.scanTipo = null; ruta(); });
    $("#scTipo").addEventListener("change", (e) => { S.scanTipo = e.target.value; });
    $("#scan").addEventListener("keydown", (e) => { if (e.key === "Enter") { escanea(e.target.value); e.target.value = ""; } }); $("#scan").focus();
  }
  if (v === "admin" && ADM) bindAdmin();
}
function bindAdmin() {
  $$("[data-adm]").forEach((b) => b.addEventListener("click", () => { S.admTab = b.dataset.adm; ruta(true); }));
  const recarga = async () => { ADM = await api("admin/listado"); await cargarDatos(); ruta(true); };
  if (S.admTab === "usuarios") {
    $("#uNuevo").addEventListener("click", () => { S.admSel = "nuevo"; ruta(true); });
    $$("[data-usel]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); S.admSel = a.dataset.usel; ruta(true); }));
    const servs = () => $$("[data-us]").filter((x) => x.checked).map((x) => x.dataset.us);
    $("#uGuardar")?.addEventListener("click", async () => { const msg = (x) => ($("#uMsg").innerHTML = x);
      try {
        if (S.admSel === "nuevo") { const r = await post("admin/usuario", { usuario: $("#uU").value, nombre: $("#uN").value, perfil_id: $("#uP").value, servicios: servs() }); S.admSel = r.id; await recarga();
          $("#uMsg").innerHTML = `<div class="ok-msg">Cuenta creada. Entregue al usuario estos datos; la contraseña temporal solo se muestra esta vez y deberá cambiarla al entrar.<br>Usuario: <b class="mono">${esc(r.usuario)}</b><br><span class="temporal mono">${esc(r.temporal)}</span><br><button class="b2" type="button" id="copT">Copiar</button></div>`;
          $("#copT")?.addEventListener("click", () => navigator.clipboard?.writeText(`Usuario: ${r.usuario}  Contraseña temporal: ${r.temporal}`)); }
        else { await post("admin/usuario", { id: S.admSel, nombre: $("#uN").value, perfil_id: $("#uP").value, servicios: servs(), activo: $("#uA").checked }); await recarga(); $("#uMsg").innerHTML = '<div class="ok-msg">Cambios guardados.</div>'; }
      } catch (e) { msg(`<div class="warn">${esc(e.message)}</div>`); } });
    $("#uReset")?.addEventListener("click", async () => { try { const r = await post("admin/reset", { id: S.admSel }); await recarga(); $("#uMsg").innerHTML = `<div class="ok-msg">Contraseña restablecida y cuenta desbloqueada. Contraseña temporal (se muestra solo esta vez):<br><span class="temporal mono">${esc(r.temporal)}</span><br><button class="b2" type="button" id="copT">Copiar</button></div>`; $("#copT")?.addEventListener("click", () => navigator.clipboard?.writeText(r.temporal)); } catch (e) { $("#uMsg").innerHTML = `<div class="warn">${esc(e.message)}</div>`; } });
    $("#uAtr")?.addEventListener("click", async () => { const extra = [], bloqueados = []; $$("[data-atr]").forEach((s) => { if (s.value === "extra") extra.push(s.dataset.atr); if (s.value === "bloq") bloqueados.push(s.dataset.atr); });
      try { await post("admin/atribuciones", { id: S.admSel, extra, bloqueados }); await recarga(); $("#atrMsg").innerHTML = '<div class="ok-msg">Atribuciones guardadas; la sesión de esa cuenta se cerró para aplicarlas.</div>'; } catch (e) { $("#atrMsg").innerHTML = `<div class="warn">${esc(e.message)}</div>`; } });
  }
  if (S.admTab === "perfiles") {
    $("#pNuevo").addEventListener("click", () => { S.admPerf = "nuevo"; ruta(true); });
    $$("[data-psel]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); S.admPerf = a.dataset.psel; ruta(true); }));
    $("#pGuardar")?.addEventListener("click", async () => { try { await post("admin/perfil", { id: S.admPerf === "nuevo" ? $("#pId").value : S.admPerf, nombre: $("#pN").value, descripcion: $("#pD").value, permisos: $$("[data-pp]").filter((x) => x.checked).map((x) => x.dataset.pp), activo: $("#pA").checked }); if (S.admPerf === "nuevo") S.admPerf = $("#pId").value.toLowerCase(); await recarga(); } catch (e) { $("#pMsg").innerHTML = `<div class="warn">${esc(e.message)}</div>`; } });
  }
  if (S.admTab === "servicios") {
    $$("[data-sg]").forEach((b) => b.addEventListener("click", async () => { const id = b.dataset.sg; try { await post("admin/servicio", { id, nombre: $(`[data-sn="${CSS.escape(id)}"]`).value, activo: $(`[data-sa="${CSS.escape(id)}"]`).value === "1" }); await recarga(); } catch (e) { alerta(e.message); } }));
    $("#sNuevo").addEventListener("click", async () => { try { await post("admin/servicio", { nombre: $("#sN").value }); await recarga(); } catch (e) { $("#sMsg").innerHTML = `<div class="warn">${esc(e.message)}</div>`; } });
  }
  if (S.admTab === "cargas") {
    $("#catF")?.addEventListener("change", async (e) => { const f = e.target.files[0]; if (!f) return; const out = $("#catMsg");
      try { const t = await leeTabla(f, { p: /CRITICIDAD/, c: /CLAVE/, n: /^INSUMO/, "d?": /DESCRIPCI/, gc: /GRUPO CNIS/, "g?": /TERAP/, "nm?": /NIVEL/, "o?": /ONCOL/ });
        const items = []; let omit = 0, malas = 0;
        t.filas.forEach((r) => { const c = normClave(r[t.idx.c]); if (!c) return; const gc = String(r[t.idx.gc] ?? ""); if (/^0?(70|80)/.test(gc.trim())) { omit++; return; } if (!/^\d{3}\.\d{3}\.\d{4}(\.\d{2})?$/.test(c)) { malas++; return; }
          items.push({ c, p: String(r[t.idx.p] ?? "").trim(), n: String(r[t.idx.n] ?? ""), desc: t.idx.d >= 0 ? String(r[t.idx.d] ?? "") : "", gc, g: t.idx.g >= 0 ? String(r[t.idx.g] ?? "") : "", nm: t.idx.nm >= 0 ? String(r[t.idx.nm] ?? "") : "", onc: t.idx.o >= 0 && /S[IÍ]/i.test(String(r[t.idx.o] ?? "")) }); });
        out.innerHTML = `<div class="panel">${fmt(items.length)} claves válidas · ${omit} de laboratorio o radiología omitidas · ${malas} con clave mal capturada (no se cargan)<br><button class="b" type="button" id="okCat" ${items.length ? "" : "disabled"}>Confirmar carga</button></div>`;
        $("#okCat")?.addEventListener("click", async () => { try { const r = await post("catalogo", { items, archivo: f.name }); await cargarDatos(); out.innerHTML = `<div class="ok-msg">${fmt(r.claves)} claves cargadas o actualizadas.</div>`; } catch (err) { out.innerHTML = `<div class="warn">${esc(err.message)}</div>`; } });
      } catch (err) { out.innerHTML = `<div class="warn">${esc(err.message)}</div>`; } });
    $("#cpmF")?.addEventListener("change", async (e) => { const f = e.target.files[0]; if (!f) return; const out = $("#cpmMsg"); const ub = $("#cpmUb").value;
      try { const t = await leeTabla(f, { c: /CLAVE/, m: /^CPM|CONSUMO PROMEDIO|\bCPM\b/ }); const items = {}; let malas = 0;
        t.filas.forEach((r) => { const c = normClave(r[t.idx.c]); if (!c) return; const v = Number(String(r[t.idx.m] ?? "").replace(/,/g, "")); if (!/^\d{3}\.\d{3}\.\d{4}(\.\d{2})?$/.test(c) || !isFinite(v) || v < 0) { malas++; return; } items[c] = v; });
        out.innerHTML = `<div class="panel">${fmt(Object.keys(items).length)} claves con CPM · ${malas} renglones con error · se aplicará a: <b>${ub === "*" ? "Hospital" : UB[ub].n}</b><br><button class="b" type="button" id="okCpm">Confirmar carga</button></div>`;
        $("#okCpm")?.addEventListener("click", async () => { try { const r = await post("cpm", { ubicacion: ub, items, archivo: f.name }); await cargarDatos(); calc(); out.innerHTML = `<div class="ok-msg">CPM cargado: ${fmt(r.claves)} claves.</div>`; } catch (err) { out.innerHTML = `<div class="warn">${esc(err.message)}</div>`; } });
      } catch (err) { out.innerHTML = `<div class="warn">${esc(err.message)}</div>`; } });
  }
  if (S.admTab === "bitacora") $("#bitDesc")?.addEventListener("click", async () => { try { const r = await fetch("/api/bitacora", { headers: { authorization: "Bearer " + TOKEN } }); if (!r.ok) throw new Error("Error " + r.status); descargar("bitacora_sifar-h.csv", await r.blob()); } catch (e) { alerta(e.message); } });
}

/* ---------- Diálogo de requerimiento ---------- */
const cierraDlg = () => $("#dlg").classList.remove("on");
$("#rCancel").addEventListener("click", cierraDlg);
$("#dlg").addEventListener("click", (e) => { if (e.target.id === "dlg") cierraDlg(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") cierraDlg(); });
$("#fReq").addEventListener("submit", async (e) => {
  e.preventDefault(); const v = $("#rClave").value.trim(); const c = IDX[v] || D.cat.find((x) => x.n.toLowerCase() === v.toLowerCase());
  if (!c) { $("#rErr").innerHTML = '<div class="warn">Elija una clave del catálogo.</div>'; return; }
  try { await post("requerimiento", { c: c.c, q: +$("#rCant").value, nivel: $("#rNivel").value, srvId: $("#rSrv").value, mot: $("#rMot").value }); cierraDlg(); e.target.reset(); await sincronizar(); location.hash = "requerimientos"; }
  catch (err) { $("#rErr").innerHTML = `<div class="warn">${esc(err.message)}</div>`; }
});
$("#alertaBtn").addEventListener("click", () => { location.hash = "requerimientos"; });
window.addEventListener("hashchange", () => ruta());
arrancar();
})();
