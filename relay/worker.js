// Relais de notifications de « Tri des mails » : Cloudflare Worker, un seul fichier, aucun secret dedans.
// - Envoie les notifications Web Push à l'iPhone (chiffrement RFC 8291 + signature VAPID).
// - Garde la liste des trains à confirmer et envoie des rappels 3 h puis 1 h avant l'échéance (déclencheur toutes les 15 min).
// - N'a AUCUN accès à Gmail : il ne reçoit que le texte des notifications.
// Stockage : un espace KV relié sous le nom SUBS (clés « vapid », « device », « trains », « done », « log »).

const APP_ORIGIN = 'https://tri-mails-clement.github.io';
const VAPID_SUB = 'https://tri-mails-clement.github.io/';
// Empreinte SHA-256 de la clé d'envoi de la tâche planifiée Claude (la clé elle-même n'est pas ici).
const SEND_KEY_SHA256 = '1a7eafb9aa2abcf4b208da1b892794b56675657432d4b3dea3ab7fe8cb28a6d2';
// Le code d'activation (inscrire un nouvel iPhone) est choisi par Clément et enregistré comme secret Cloudflare
// sous le nom ENROLL_CODE : il n'est ni dans ce code, ni dans la conversation, ni connu de la tâche planifiée.
const normCode = c => String(c || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 64);
// Seuls les vrais services de notification sont joignables (empêche d'utiliser le relais pour appeler n'importe quel site).
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];
const REMIND_HOURS = [3, 1];
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/;
const enc = new TextEncoder();
const VERSION = 4;

export default {
  async fetch(req, env) {
    const logs = [];
    let res;
    try { res = await route(req, env, logs); }
    catch (e) { res = json(Object.assign({ error: e && e.code ? e.code : 'internal', v: VERSION }, e && e.extra ? e.extra : {}), e && e.status ? e.status : 500, req); }
    await flushLog(env, logs);
    return res;
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => { const logs = []; try { await reminders(env, logs); } catch (e) { logs.push({ kind: 'cron-error', status: String(e && e.message || e).slice(0, 80) }); } await flushLog(env, logs); })());
  }
};

/* ---------- Outils ---------- */
class HttpError extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
const b64u = bytes => { let s = ''; const b = new Uint8Array(bytes); for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
function b64ud(str) {
  const s = String(str || '').replace(/=+$/, '');
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length > 2000 || s.length % 4 === 1) throw new HttpError(400, 'bad_base64');
  let bin; try { bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); } catch (e) { throw new HttpError(400, 'bad_base64'); }
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
async function sha256hex(s) { const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(s)))); return [...d].map(x => x.toString(16).padStart(2, '0')).join(''); }
function sameHex(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
const str = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';
// Les références SNCF ne sont jamais stockées en clair : seulement une empreinte courte.
const trainId = async raw => (await sha256hex('train:' + String(raw).trim().toUpperCase())).slice(0, 20);

function corsHeaders(req) {
  return req.headers.get('Origin') === APP_ORIGIN
    ? { 'Access-Control-Allow-Origin': APP_ORIGIN, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '600', Vary: 'Origin' }
    : { Vary: 'Origin' };
}
function json(obj, status, req) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, corsHeaders(req)) });
}
async function body(req) {
  const MAX = 16384; const cl = req.headers.get('Content-Length');
  if (cl != null && !(/^\d{1,9}$/.test(cl) && parseInt(cl, 10) <= MAX)) throw new HttpError(413, 'too_large');
  // Lecture plafonnée, même sans longueur annoncée (on s'arrête dès que ça dépasse).
  const chunks = []; let n = 0;
  if (req.body) {
    const rd = req.body.getReader();
    for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > MAX) { try { await rd.cancel(); } catch (e) { /* rien */ } throw new HttpError(413, 'too_large'); } chunks.push(value); }
  }
  const t = new TextDecoder().decode(concat(...chunks));
  try { const j = JSON.parse(t || '{}'); if (!j || typeof j !== 'object' || Array.isArray(j)) throw 0; return j; } catch (e) { throw new HttpError(400, 'bad_json'); }
}
const bearer = req => { const m = String(req.headers.get('Authorization') || '').match(/^Bearer ([A-Za-z0-9_-]{20,200})$/); return m ? m[1] : ''; };
async function needSend(req) { const k = bearer(req); if (!k || !sameHex(await sha256hex(k), SEND_KEY_SHA256)) throw new HttpError(401, 'unauthorized'); }
async function needDevice(req, env) {
  const k = bearer(req); const dev = await env.SUBS.get('device', 'json');
  if (!k || !dev || !sameHex(await sha256hex(k), dev.keyHash)) throw new HttpError(401, 'unauthorized');
  return dev;
}
async function flushLog(env, logs) {
  if (!logs.length) return;
  try {
    const log = ((await env.SUBS.get('log', 'json')) || []).concat(logs.map(l => Object.assign({ at: new Date().toISOString() }, l))).slice(-10);
    await env.SUBS.put('log', JSON.stringify(log));
  } catch (e) { /* le journal ne doit jamais faire échouer un envoi */ }
}

/* ---------- Routes ---------- */
async function route(req, env, logs) {
  const url = new URL(req.url); const p = url.pathname;
  if (req.method === 'OPTIONS') return new Response(null, { status: req.headers.get('Origin') === APP_ORIGIN ? 204 : 403, headers: corsHeaders(req) });
  if (req.method === 'GET' && p === '/config') { const v = await vapid(env); return json({ publicKey: v.publicKey, v: VERSION, enroll: normCode(env.ENROLL_CODE).length >= 10 }, 200, req); }
  if (req.method !== 'POST') return json({ error: 'not_found' }, 404, req);

  if (p === '/register') {
    const b = await body(req);
    const deviceKey = str(b.deviceKey, 200);
    if (!/^[A-Za-z0-9_-]{40,100}$/.test(deviceKey)) throw new HttpError(400, 'bad_device_key');
    const keyHash = await sha256hex(deviceKey);
    const dev = await env.SUBS.get('device', 'json');
    if (!(dev && sameHex(keyHash, dev.keyHash))) {
      // Nouvel appareil (ou aucun) : le code d'activation personnel est TOUJOURS exigé.
      const ref = normCode(env.ENROLL_CODE);
      if (ref.length < 10) throw new HttpError(503, 'enroll_not_configured');
      const code = normCode(str(b.code, 100));
      if (!code) throw new HttpError(409, 'need_code');
      // En cas d'erreur, seules les longueurs sont renvoyées (jamais le code) pour aider à repérer une faute de frappe.
      if (!sameHex(await sha256hex(code), await sha256hex(ref))) { const e = new HttpError(403, 'bad_code'); e.extra = { got: code.length, want: ref.length }; throw e; }
    }
    const sub = await checkSubscription(b.subscription);
    const v = await vapid(env);
    if (b.publicKey !== v.publicKey) throw new HttpError(409, 'key_changed');
    await env.SUBS.put('device', JSON.stringify({ sub: sub, keyHash: keyHash, at: Date.now() }));
    return json({ ok: true }, 200, req);
  }
  if (p === '/unregister') {
    const dev = await needDevice(req, env);
    // On garde l'empreinte de la clé de l'iPhone : il pourra se réinscrire sans code, personne d'autre ne le pourra.
    if (dev.sub) await env.SUBS.put('device', JSON.stringify({ sub: null, keyHash: dev.keyHash, at: Date.now() }));
    return json({ ok: true }, 200, req);
  }
  if (p === '/test') {
    const dev = await needDevice(req, env);
    const st = await push(env, dev, { title: 'Tri des mails', body: 'Les notifications marchent 🎉', tag: 'test' }, 'test', logs);
    return json({ ok: st >= 200 && st < 300, status: st }, 200, req);
  }
  if (p === '/train-done') {
    await needDevice(req, env); const b = await body(req);
    const raw = [].concat(b.keys || []).filter(x => typeof x === 'string' && x && x.length <= 100).slice(0, 10);
    const ids = new Set(await Promise.all(raw.map(trainId)));
    const threads = new Set([].concat(b.threads || []).filter(x => typeof x === 'string' && /^[A-Za-z0-9]{1,40}$/.test(x)).slice(0, 20));
    const trains = (await env.SUBS.get('trains', 'json')) || [];
    const gone = trains.filter(t => ids.has(t.key) || (t.threads || []).some(x => threads.has(x)));
    for (const t of gone) ids.add(t.key);
    if (ids.size) {
      const done = ((await env.SUBS.get('done', 'json')) || []).filter(d => d.exp > Date.now());
      for (const k of ids) if (!done.some(d => d.k === k)) done.push({ k: k, exp: Date.now() + 7 * 864e5 });
      await env.SUBS.put('done', JSON.stringify(done.slice(-100)));
    }
    if (gone.length) await env.SUBS.put('trains', JSON.stringify(trains.filter(t => !gone.includes(t))));
    return json({ ok: true, removed: gone.length }, 200, req);
  }
  if (p === '/notify') {
    await needSend(req); const b = await body(req);
    let tr = null;
    if (Array.isArray(b.trains)) tr = await replaceTrains(env, b.trains);
    let status = null; const dev = await env.SUBS.get('device', 'json');
    const title = str(b.title, 120), text = str(b.body, 400);
    if (title || text) status = dev && dev.sub ? await push(env, dev, { title: title || 'Tri des mails', body: text, tag: str(b.tag, 32).replace(/[^a-z0-9-]/gi, '') || 'digest', badge: Number.isInteger(b.badge) && b.badge >= 0 && b.badge < 1000 ? b.badge : undefined }, 'notify', logs) : 'no_device';
    return json({ ok: true, pushed: status, trains: tr ? tr.kept : null, rejected: tr ? tr.rejected : null }, 200, req);
  }
  if (p === '/status') {
    await needSend(req);
    const dev = await env.SUBS.get('device', 'json'); const trains = (await env.SUBS.get('trains', 'json')) || [];
    return json({ device: dev ? { since: new Date(dev.at).toISOString(), active: !!dev.sub, service: dev.sub ? new URL(dev.sub.endpoint).hostname : null } : null, trains: trains.map(t => ({ label: t.label, deadline: t.deadline, sent: t.sent })), log: (await env.SUBS.get('log', 'json')) || [] }, 200, req);
  }
  return json({ error: 'not_found' }, 404, req);
}

async function checkSubscription(s) {
  if (!s || typeof s !== 'object') throw new HttpError(400, 'bad_subscription');
  let u; try { u = new URL(str(s.endpoint, 1000)); } catch (e) { throw new HttpError(400, 'bad_endpoint'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !PUSH_HOSTS.some(r => r.test(u.hostname))) throw new HttpError(400, 'bad_endpoint');
  const keys = s.keys || {}; const p = b64ud(keys.p256dh), a = b64ud(keys.auth);
  if (p.length !== 65 || p[0] !== 4 || a.length !== 16) throw new HttpError(400, 'bad_keys');
  try { await crypto.subtle.importKey('raw', p, { name: 'ECDH', namedCurve: 'P-256' }, false, []); } catch (e) { throw new HttpError(400, 'bad_keys'); }
  return { endpoint: u.href, keys: { p256dh: b64u(p), auth: b64u(a) } };
}

/* ---------- Trains et rappels ---------- */
async function replaceTrains(env, list) {
  const now = Date.now();
  const doneSet = new Set(((await env.SUBS.get('done', 'json')) || []).filter(d => d.exp > now).map(d => d.k));
  const old = new Map(((await env.SUBS.get('trains', 'json')) || []).map(t => [t.key, t]));
  const out = []; let rejected = 0;
  for (const t of list.slice(0, 20)) {
    if (!t || typeof t !== 'object') { rejected++; continue; }
    const rawKey = str(t.key, 64).trim(); const deadline = str(t.deadline, 40);
    // Échéance obligatoirement en ISO 8601 AVEC fuseau (ex. 2026-12-02T17:00:00+01:00) : jamais d'ambiguïté d'heure.
    if (!rawKey || !ISO.test(deadline) || !isFinite(Date.parse(deadline))) { rejected++; continue; }
    const dl = Date.parse(deadline); if (dl < now - 3600e3) continue;
    const key = await trainId(rawKey);
    if (out.some(x => x.key === key)) continue;
    const threads = (Array.isArray(t.threads) ? t.threads : []).filter(x => typeof x === 'string' && /^[A-Za-z0-9]{1,40}$/.test(x)).slice(0, 10);
    if (doneSet.has(key) || threads.some(x => doneSet.has(x))) continue;
    const prev = old.get(key);
    // Un rappel dont l'heure est déjà passée à l'ajout n'est pas envoyé : la tâche vient déjà de prévenir.
    const sent = prev && prev.deadline === new Date(dl).toISOString() ? prev.sent : REMIND_HOURS.filter(h => now >= dl - h * 3600e3);
    out.push({ key: key, label: str(t.label, 120) || 'Train MAX JEUNE', deadline: new Date(dl).toISOString(), threads: threads, sent: sent });
  }
  await env.SUBS.put('trains', JSON.stringify(out));
  return { kept: out.length, rejected: rejected };
}
const hourFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
async function reminders(env, logs) {
  const trains = (await env.SUBS.get('trains', 'json')) || []; if (!trains.length) return;
  const dev = await env.SUBS.get('device', 'json'); const now = Date.now(); const marks = new Map(); let expired = false;
  for (const t of trains) {
    const dl = Date.parse(t.deadline);
    if (!isFinite(dl) || now > dl + 3600e3) { expired = true; continue; }
    const due = REMIND_HOURS.filter(h => !(t.sent || []).includes(h) && now >= dl - h * 3600e3 && now < dl);
    if (!due.length || !dev || !dev.sub) continue;
    marks.set(t.key, due); // marqué AVANT l'envoi : en cas d'erreur, pas de rafale de doublons
    const left = Math.max(1, Math.round((dl - now) / 60000));
    const leftTxt = left >= 90 ? Math.round(left / 60) + ' h' : left + ' min';
    try { await push(env, dev, { title: '⏰ Train à confirmer', body: t.label + ' : à confirmer avant ' + hourFmt.format(new Date(dl)).replace(':', 'h') + ' (reste ' + leftTxt + ').', tag: 'train-' + t.key }, 'reminder', logs, Math.max(60, Math.floor((dl - now) / 1000))); }
    catch (e) { logs.push({ kind: 'reminder-error', status: String(e && e.message || e).slice(0, 80) }); }
  }
  if (!marks.size && !expired) return;
  // Relecture juste avant d'écrire : on ne réécrase pas un train confirmé ou une liste mise à jour pendant ce passage.
  const fresh = (await env.SUBS.get('trains', 'json')) || [];
  const doneSet = new Set(((await env.SUBS.get('done', 'json')) || []).filter(d => d.exp > now).map(d => d.k));
  const out = fresh.filter(t => isFinite(Date.parse(t.deadline)) && now <= Date.parse(t.deadline) + 3600e3 && !doneSet.has(t.key))
    .map(t => marks.has(t.key) ? Object.assign({}, t, { sent: [...new Set((t.sent || []).concat(marks.get(t.key)))] }) : t);
  await env.SUBS.put('trains', JSON.stringify(out));
}

/* ---------- Web Push ---------- */
async function vapid(env) {
  let v = await env.SUBS.get('vapid', { type: 'json', cacheTtl: 3600 });
  if (!v) v = await env.SUBS.get('vapid', 'json');
  if (!v) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    v = { publicKey: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)), privateJwk: await crypto.subtle.exportKey('jwk', kp.privateKey) };
    await env.SUBS.put('vapid', JSON.stringify(v));
  }
  return v;
}
async function vapidJwt(v, audience) {
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: VAPID_SUB })));
  const key = await crypto.subtle.importKey('jwk', v.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + claims));
  return head + '.' + claims + '.' + b64u(sig);
}
async function hmac(keyBytes, data) {
  const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}
async function encryptPayload(keys, plaintext) {
  const uaPublic = b64ud(keys.p256dh), authSecret = b64ud(keys.auth);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const prkKey = await hmac(authSecret, shared);
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(plaintext, new Uint8Array([2]))));
  const header = new Uint8Array(21); header.set(salt, 0); new DataView(header.buffer).setUint32(16, 4096); header[20] = 65;
  return concat(header, asPublic, ct);
}
async function push(env, dev, msg, kind, logs, ttl) {
  if (!dev || !dev.sub) return 'no_device';
  const v = await vapid(env);
  const clean = {}; for (const [k, val] of Object.entries(msg)) if (val !== undefined) clean[k] = val;
  const payload = enc.encode(JSON.stringify(clean)); if (payload.length > 3000) throw new HttpError(400, 'too_long');
  const bodyBytes = await encryptPayload(dev.sub.keys, payload);
  const ep = new URL(dev.sub.endpoint);
  if (ep.protocol !== 'https:' || !PUSH_HOSTS.some(r => r.test(ep.hostname))) throw new HttpError(400, 'bad_endpoint');
  let status = 0;
  try {
    const r = await fetch(ep.href, { method: 'POST', headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl || 43200), Urgency: 'high', Authorization: 'vapid t=' + (await vapidJwt(v, ep.origin)) + ', k=' + v.publicKey }, body: bodyBytes });
    status = r.status;
  } catch (e) { status = 0; }
  // Abonnement expiré côté iPhone : on le retire mais on garde l'empreinte de sa clé (réinscription sans code pour lui seul).
  if (status === 404 || status === 410) { try { await env.SUBS.put('device', JSON.stringify({ sub: null, keyHash: dev.keyHash, at: Date.now() })); } catch (e) { /* rien */ } }
  logs.push({ kind: kind, status: status });
  return status;
}
