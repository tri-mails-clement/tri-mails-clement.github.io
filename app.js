'use strict';
(() => {
  // Anti-clickjacking : l'appli refuse de tourner dans un cadre (iframe).
  if (window.top !== window.self) { document.documentElement.textContent = ''; return; }

  /* ------------------------------------------------------------------ */
  /* Configuration                                                       */
  /* ------------------------------------------------------------------ */
  const CFG = window.TRI_CONFIG || {};
  const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
  const SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
  const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

  const CATS = [
    { key: 'important', label: 'Tri/Important', name: 'Important', color: '#ff3b30', icon: 'exclaim', desc: 'Banque, CAF, assurance maladie, santé, assurances, impôts.' },
    { key: 'perso', label: 'Tri/Perso & études', name: 'Perso & études', color: '#34c759', icon: 'person', desc: 'Mails de vraies personnes, ILIS, université, alternance.' },
    { key: 'billets', label: 'Tri/Billets', name: 'Billets', color: '#ff9500', icon: 'ticket', desc: 'Trains, concerts, festivals, cinéma, réservations.' },
    { key: 'commandes', label: 'Tri/Commandes', name: 'Commandes', color: '#007aff', icon: 'box', desc: 'Confirmations, colis, livraisons, reçus, remboursements.' },
    { key: 'abos', label: 'Tri/Abonnements', name: 'Abonnements', color: '#5856d6', icon: 'repeat', desc: 'Services que tu paies : renouvellements, prélèvements, fins d’essai.' },
    { key: 'promos', label: 'Tri/Promotions', name: 'Promotions', color: '#ff2d55', icon: 'tag', desc: 'Codes promo des newsletters où tu es inscrit.', deletable: true },
    { key: 'pubs', label: 'Tri/Pubs', name: 'Pubs', color: '#8e8e93', icon: 'trash', desc: 'Tout le reste du marketing.', deletable: true },
    { key: 'autres', label: 'Tri/Autres', name: 'Autres', color: '#a2845e', icon: 'dots', desc: 'Codes de connexion, notifications diverses.' }
  ];
  const FLAG = { todo: 'Tri/À traiter', train: 'Tri/Train à confirmer' };
  const PROTECTED = CATS.filter(c => !c.deletable).map(c => c.label).concat(['Tri/Infos', FLAG.todo, FLAG.train]);
  // Filet de sécurité : ce que la suppression ne touche JAMAIS.
  const SAFE = PROTECTED.map(l => '-label:"' + l + '"').join(' ') +
    ' -is:starred -is:important -has:attachment -subject:(billet OR billets OR ticket OR tickets OR place OR places OR confirmation OR confirmé OR confirmée OR réservation OR booking OR commande OR order OR colis OR livraison OR expédié OR expédiée OR expédition OR remboursement OR retour OR échange OR facture OR reçu OR receipt OR invoice OR paiement OR payment OR achat OR "jour J" OR rappel OR course OR compte OR account OR inscription OR "mot de passe" OR password OR sécurité OR security OR remplacement)' +
    ' -"QR code" -"code QR" -"numéro de commande" -"n° de commande" -"order number" -"numéro de réservation" -"référence de réservation" -"booking reference" -"e-billet"';
  const PROMO = '(category:promotions OR label:"Tri/Pubs" OR label:"Tri/Promotions") ' + SAFE;

  /* ------------------------------------------------------------------ */
  /* Utilitaires sûrs (aucun innerHTML : tout passe par textContent)      */
  /* ------------------------------------------------------------------ */
  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const fmt = n => new Intl.NumberFormat('fr-FR').format(n || 0);
  const ADDR = /^[A-Za-z0-9._%+=-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
  const store = {
    get(k, d) { try { const v = localStorage.getItem('tri.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('tri.' + k, JSON.stringify(v)); } catch (e) { /* stockage indisponible */ } },
    del(k) { try { localStorage.removeItem('tri.' + k); } catch (e) { /* rien */ } }
  };
  const sess = {
    get(k) { try { return sessionStorage.getItem('tri.' + k); } catch (e) { return null; } },
    set(k, v) { try { sessionStorage.setItem('tri.' + k, v); } catch (e) { /* rien */ } },
    del(k) { try { sessionStorage.removeItem('tri.' + k); } catch (e) { /* rien */ } }
  };
  function safeUrl(u) {
    try { const x = new URL(String(u)); return x.protocol === 'https:' && !x.username && !x.password ? x.href : ''; } catch (e) { return ''; }
  }
  function randHex(n) { const a = new Uint8Array(n); crypto.getRandomValues(a); return Array.from(a, b => b.toString(16).padStart(2, '0')).join(''); }

  const SVGNS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    tray: 'M3 13h5l2 3h4l2-3h5M5 5h14l2 8v6H3v-6z',
    broom: 'M4 20l9-9M14 3l1.6 3.4L19 8l-3.4 1.6L14 13l-1.6-3.4L9 8l3.4-1.6z',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    exclaim: 'M12 5v9M12 18.5v.5',
    person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-4 4.5-5 8-5s6.5 1 8 5',
    ticket: 'M4 6h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4zM10 6v12',
    box: 'M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10',
    repeat: 'M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4',
    tag: 'M20 12l-8 8-9-9V3h8zM7.5 7.5h.01',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
    dots: 'M5 12h.01M12 12h.01M19 12h.01',
    check: 'M5 12l5 5 9-10',
    train: 'M6 3h12v11a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3zM6 10h12M8 21l2-4M16 21l-2-4M9 13.5h.01M15 13.5h.01',
    refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
    back: 'M15 18l-6-6 6-6'
  };
  function icon(name, size) {
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', name === 'exclaim' || name === 'dots' ? '3' : '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    if (size) { s.setAttribute('width', size); s.setAttribute('height', size); }
    const p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', ICONS[name] || ''); s.append(p);
    return s;
  }
  // Construction DOM : clés d'attributs fixées dans le code, valeurs toujours traitées comme du texte.
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = String(v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'href') { const u = safeUrl(v); if (u) { el.setAttribute('href', u); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); } }
        else if (k === 'disabled') el.disabled = !!v;
        else if (!k.startsWith('on')) el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const k of kids.flat(Infinity)) { if (k == null || k === false) continue; el.append(k instanceof Node ? k : document.createTextNode(String(k))); }
    return el;
  }
  function toast(msg, ms) {
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, ms || 3200);
  }
  function confirmSheet(title, text, okLabel) {
    return new Promise(resolve => {
      const s = $('sheet'); $('sheetTitle').textContent = title; $('sheetText').textContent = text; $('sheetOk').textContent = okLabel;
      s.hidden = false; $('sheetNo').focus();
      const done = v => { s.hidden = true; $('sheetOk').onclick = null; $('sheetNo').onclick = null; s.onclick = null; resolve(v); };
      $('sheetOk').onclick = () => done(true);
      $('sheetNo').onclick = () => done(false);
      s.onclick = e => { if (e.target === s) done(false); };
    });
  }

  /* ------------------------------------------------------------------ */
  /* Mails : en-têtes, corps, trains                                      */
  /* ------------------------------------------------------------------ */
  const dec2047 = s => String(s || '').replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (m, cs, enc, txt) => {
    try {
      const bin = enc.toLowerCase() === 'b' ? atob(txt) : txt.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (x, hx) => String.fromCharCode(parseInt(hx, 16)));
      return new TextDecoder(cs).decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
    } catch (e) { return m; }
  });
  function parseFrom(v) {
    const s = dec2047(v).trim(); const m = s.match(/^(.*?)<([^>]+)>\s*$/);
    const email = (m ? m[2] : s).trim().toLowerCase();
    let name = m ? m[1].trim().replace(/^"+|"+$/g, '').trim() : '';
    if (!name) name = labelFor(email);
    return { name: name.slice(0, 80), email: ADDR.test(email) ? email : '' };
  }
  const SUBD = /^(news|newsletters?|mails?|emails?|e|em|m|t|info|infos|notifs?|notifications?|go|click|marketing|comms|hello|contact|bonjour|send|mailing|lists?|reply|offres|promo|mkt|crm|edm|mg|sg|connect|accounts?|service|services|noreply|no-reply|www|app|mailer|campaign|alerts?|communications?|official|nl)$/i;
  function labelFor(a) {
    const d = (String(a).split('@')[1] || a).toLowerCase(); const p = d.split('.'); const tld = p.pop() || '';
    if (p.length > 1 && /^(co|com|org|gouv|ac|net)$/.test(p[p.length - 1])) p.pop();
    while (p.length > 1 && SUBD.test(p[0])) p.shift();
    let n = p[p.length - 1] || tld; if (SUBD.test(n) && tld.length > 3) n = tld; n = n.replace(/[-_]+/g, ' ');
    return n.length <= 4 ? n.toUpperCase() : n.charAt(0).toUpperCase() + n.slice(1);
  }
  function headerMap(msg) { const o = {}; for (const x of ((msg && msg.payload && msg.payload.headers) || [])) { const k = String(x.name || '').toLowerCase(); if (!(k in o)) o[k] = String(x.value || ''); } return o; }
  function b64urlBytes(s) { const b = atob(String(s || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '')); return Uint8Array.from(b, c => c.charCodeAt(0)); }
  function bodyText(payload) {
    let plain = '', html = '';
    (function walk(p) {
      if (!p) return;
      const mt = String(p.mimeType || '').toLowerCase();
      if (p.body && p.body.data && (mt === 'text/plain' || mt === 'text/html')) {
        let txt = ''; try { txt = new TextDecoder('utf-8').decode(b64urlBytes(p.body.data)); } catch (e) { txt = ''; }
        if (mt === 'text/plain' && !plain) plain = txt; if (mt === 'text/html' && !html) html = txt;
      }
      for (const c of p.parts || []) walk(c);
    })(payload);
    return plain || html;
  }
  function stripStyles(s) {
    // Suppression linéaire des blocs <style> (pas d'expression régulière à retour arrière).
    let out = '', i = 0; const low = s.toLowerCase();
    while (i < s.length) {
      const a = low.indexOf('<style', i); if (a < 0) { out += s.slice(i); break; }
      out += s.slice(i, a) + ' '; const b = low.indexOf('</style>', a); if (b < 0) break; i = b + 8;
    }
    return out;
  }
  const clean = s => stripStyles(String(s || '').slice(0, 300000)).replace(/\[[^\]\n]{0,300}\]\([^)\s]{0,1000}\)/g, ' ').replace(/<[^<>]{0,2000}>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/[|*]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 20000);
  function parseTrain(subject, body) {
    const t = clean(body), s = String(subject || ''), r = {}; let m;
    m = t.match(/R[ée]f[ée]rence(?: Dossier Voyage)?\s*:?\s*([A-Z0-9]{6})\b/) || s.match(/r[ée]servation\s+([A-Z0-9]{6})\b/i); if (m) r.ref = m[1].toUpperCase();
    m = t.match(/au d[ée]part de (.{1,80}?) le (\d{2}\/\d{2}\/\d{4}) à (\d{1,2}:\d{2}).{0,6}?et à destination de (.{1,80}?) arriv[ée]e pr[ée]vue à (\d{1,2}:\d{2})/i);
    if (m) { r.from = m[1].trim(); r.date = m[2]; r.dep = m[3]; r.to = m[4].trim(); r.arr = m[5]; }
    else { m = t.match(/D[ée]part à (\d{1,2}:\d{2}) de (.{1,80}?) Arriv[ée]e à (\d{1,2}:\d{2}) à (.{1,80}?)(?= R[ée]f[ée]rence| Pensez| \.|\.|$)/i); if (m) { r.dep = m[1]; r.from = m[2].trim(); r.arr = m[3]; r.to = m[4].trim(); } }
    m = t.match(/annul[ée]e le (\d{2}\/\d{2}\/\d{4}) à (\d{1,2}) ?h/i); if (m) r.dl = m[1] + ' ' + m[2];
    if (!r.date) { m = s.match(/du (\d{2}\/\d{2}\/\d{4})/); if (m) r.date = m[1]; }
    if (!r.to) { m = s.match(/voyage à (.{1,80}?) du \d{2}\//i); if (m) r.to = m[1].trim(); }
    return r;
  }
  const dmy = x => { const m = String(x || '').match(/(\d{2})\/(\d{2})\/(\d{4})(?: (\d{1,2}))?/); return m ? new Date(+m[3], +m[2] - 1, +m[1], m[4] ? +m[4] : 0) : null; };
  const station = s => String(s || '').toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (a, b, c) => b + c.toUpperCase());
  const dFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  function whenFmt(ms) {
    const d = new Date(ms); if (isNaN(d)) return '';
    const now = new Date(); const day = 864e5;
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    if (now - d < 2 * day && new Date(now - day).toDateString() === d.toDateString()) return 'Hier';
    if (now - d < 6 * day) return d.toLocaleDateString('fr-FR', { weekday: 'long' });
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: d.getFullYear() === now.getFullYear() ? undefined : '2-digit' });
  }
  function leftFmt(d) {
    const ms = d - Date.now(); if (ms <= 0) return 'échéance passée';
    const hrs = Math.floor(ms / 36e5), mn = Math.round((ms % 36e5) / 6e4);
    return hrs >= 48 ? 'dans ' + Math.round(hrs / 24) + ' jours' : hrs >= 1 ? 'dans ' + hrs + ' h' : 'dans ' + mn + ' min';
  }

  /* ------------------------------------------------------------------ */
  /* Connexion Google (OAuth 2.0, jeton gardé en mémoire uniquement)       */
  /* ------------------------------------------------------------------ */
  const auth = { token: null, exp: 0, email: '' };
  class AuthPending extends Error {}
  class ApiError extends Error { constructor(status, msg) { super(msg || ('HTTP ' + status)); this.status = status; } }

  function redirectUri() { const u = new URL('./', location.href); u.hash = ''; u.search = ''; return u.href; }
  function configured() { return typeof CFG.clientId === 'string' && /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(CFG.clientId); }
  function startAuth(silent) {
    if (!configured()) { renderLogin('L’appli n’est pas encore configurée (identifiant Google manquant).'); return; }
    const state = randHex(16);
    sess.set('state', state); sess.set('view', JSON.stringify({ tab: view.tab, cat: view.cat }));
    if (silent) sess.set('silent', String(Date.now()));
    const p = new URLSearchParams({ client_id: CFG.clientId, redirect_uri: redirectUri(), response_type: 'token', scope: SCOPE, state: state, include_granted_scopes: 'false' });
    if (silent) p.set('prompt', 'none');
    const hint = store.get('hint', ''); if (typeof hint === 'string' && ADDR.test(hint)) p.set('login_hint', hint);
    location.assign(AUTH_URL + '?' + p.toString());
  }
  function reauth() { auth.token = null; startAuth(true); }
  function readAuthFromHash() {
    if (!location.hash || location.hash.length < 2) return null;
    const p = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname + location.search); // le jeton disparaît de l'URL immédiatement
    if (!p.has('state') && !p.has('access_token') && !p.has('error')) return null;
    const expected = sess.get('state'); sess.del('state');
    if (!expected || p.get('state') !== expected) return { error: 'state_mismatch' };
    if (p.get('error')) return { error: String(p.get('error')) };
    const tok = p.get('access_token'); const exp = parseInt(p.get('expires_in') || '0', 10);
    if (!tok || p.get('token_type') && p.get('token_type').toLowerCase() !== 'bearer') return { error: 'no_token' };
    if (!String(p.get('scope') || '').split(' ').includes(SCOPE)) return { error: 'scope_missing' };
    return { token: tok, exp: Date.now() + Math.max(0, (isFinite(exp) ? exp : 0) - 120) * 1000 };
  }
  async function verifyToken(tok) {
    // Vérifie que le jeton a bien été émis pour CETTE appli (protection contre l'injection de jeton).
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(tok), { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) return false;
    const j = await r.json();
    return j && j.aud === CFG.clientId && String(j.scope || '').split(' ').includes(SCOPE);
  }
  async function signOut() {
    const tok = auth.token; auth.token = null; auth.exp = 0;
    try { for (const k of Object.keys(localStorage)) if (k.startsWith('tri.')) localStorage.removeItem(k); for (const k of Object.keys(sessionStorage)) if (k.startsWith('tri.')) sessionStorage.removeItem(k); } catch (e) { /* rien */ }
    ui.clean.status = {}; ui.clean.kept = new Set();
    if (tok) { try { await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=' + encodeURIComponent(tok), credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch (e) { /* hors ligne : le jeton expirera seul en moins d'une heure */ } }
    data.reset(); renderLogin('Déconnecté. L’accès de l’appli à ton Gmail est révoqué.');
  }

  /* ------------------------------------------------------------------ */
  /* API Gmail                                                           */
  /* ------------------------------------------------------------------ */
  async function api(path, opts) {
    const o = opts || {};
    if (!auth.token || Date.now() > auth.exp) { reauth(); throw new AuthPending(); }
    const url = new URL(API + path);
    if (o.query) for (const [k, v] of Object.entries(o.query)) { if (Array.isArray(v)) v.forEach(x => url.searchParams.append(k, x)); else if (v != null && v !== '') url.searchParams.set(k, String(v)); }
    const tries = o.noRetry ? 1 : 3;
    for (let i = 0; i < tries; i++) {
      let r;
      try {
        r = await fetch(url.href, { method: o.method || 'GET', headers: Object.assign({ Authorization: 'Bearer ' + auth.token }, o.body ? { 'Content-Type': 'application/json' } : {}), body: o.body ? JSON.stringify(o.body) : undefined, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      } catch (e) { if (i < tries - 1) { await sleep(700 * (i + 1)); continue; } throw new ApiError(0, 'Pas de connexion internet.'); }
      if (r.status === 401) { reauth(); throw new AuthPending(); }
      if ((r.status === 429 || r.status >= 500) && i < tries - 1) { await sleep(900 * (i + 1) + Math.random() * 600); continue; }
      if (!r.ok) { let msg = ''; try { const j = await r.json(); msg = (j && j.error && j.error.message) || ''; } catch (e) { /* rien */ } throw new ApiError(r.status, msg); }
      if (r.status === 204) return {};
      const txt = await r.text(); return txt ? JSON.parse(txt) : {};
    }
    throw new ApiError(0, 'Gmail ne répond pas.');
  }
  function errText(e) {
    if (e instanceof AuthPending) return 'Reconnexion…';
    if (e instanceof ApiError) {
      if (e.status === 0) return e.message;
      if (e.status === 403) return 'Accès refusé par Google (' + String(e.message).slice(0, 120) + ').';
      if (e.status === 429) return 'Trop de requêtes d’un coup : réessaie dans une minute.';
      if (e.status === 404) return 'Mail introuvable (déjà supprimé ?).';
      return 'Erreur Gmail ' + e.status + (e.message ? ' : ' + String(e.message).slice(0, 120) : '');
    }
    return 'Erreur : ' + String((e && e.message) || e).slice(0, 140);
  }
  async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const it = items[i++]; await fn(it); } })); }
  function ensureTime(minutes) { if (auth.exp - Date.now() < minutes * 6e4) { toast('Reconnexion rapide à Google avant de commencer…'); setTimeout(reauth, 900); return false; } return true; }

  /* ------------------------------------------------------------------ */
  /* Données                                                             */
  /* ------------------------------------------------------------------ */
  const data = {
    labels: null, counts: {}, meta: new Map(), trips: null, todos: null, lists: {}, scan: null,
    reset() { this.labels = null; this.counts = {}; this.meta.clear(); this.trips = null; this.todos = null; this.lists = {}; this.scan = null; }
  };
  async function loadLabels() {
    const j = await api('/labels'); const map = {};
    for (const l of j.labels || []) map[l.name] = l.id;
    data.labels = map; return map;
  }
  const lid = name => (data.labels || {})[name] || '';
  async function threadMeta(id) {
    if (data.meta.has(id)) return data.meta.get(id);
    const j = await api('/threads/' + encodeURIComponent(id), { query: { format: 'metadata', metadataHeaders: ['From', 'Subject', 'List-Unsubscribe'], fields: 'id,messages(id,internalDate,labelIds,payload/headers)' } });
    const msgs = j.messages || []; const last = msgs[msgs.length - 1] || {}; const hd = headerMap(last); const f = parseFrom(hd.from);
    const m = { id: id, msgId: last.id || '', subject: dec2047(hd.subject || '(sans objet)').slice(0, 200), from: f.name, email: f.email, when: +last.internalDate || 0, unsub: hd['list-unsubscribe'] || '', unread: (last.labelIds || []).includes('UNREAD') };
    data.meta.set(id, m); return m;
  }
  async function listThreads(params, max) {
    let out = [], token = '';
    do {
      const j = await api('/threads', { query: Object.assign({ maxResults: Math.min(500, max) }, params, token ? { pageToken: token } : {}) });
      out = out.concat((j.threads || []).map(t => t.id)); token = j.nextPageToken || '';
    } while (token && out.length < max);
    return out.slice(0, max);
  }
  async function loadCounts() {
    await Promise.all(CATS.map(async c => {
      const id = lid(c.label); if (!id) { data.counts[c.key] = null; return; }
      try { const j = await api('/labels/' + encodeURIComponent(id), { query: { fields: 'threadsTotal,threadsUnread' } }); data.counts[c.key] = j.threadsTotal || 0; } catch (e) { if (e instanceof AuthPending) throw e; data.counts[c.key] = null; }
    }));
  }
  async function loadTodos() {
    const id = lid(FLAG.todo); if (!id) { data.todos = []; return; }
    const ids = await listThreads({ labelIds: [id], q: 'in:inbox newer_than:30d' }, 30);
    const metas = []; await pool(ids, 6, async t => { metas.push(await threadMeta(t)); });
    data.todos = metas.sort((a, b) => b.when - a.when);
  }
  async function loadTrips() {
    const id = lid(FLAG.train); if (!id) { data.trips = []; return; }
    const ids = await listThreads({ labelIds: [id], q: 'in:inbox' }, 20);
    const groups = new Map();
    await pool(ids, 4, async tid => {
      const j = await api('/threads/' + encodeURIComponent(tid), { query: { format: 'full', fields: 'id,messages(id,payload)' } });
      const g0 = {};
      for (const m of j.messages || []) { const hd = headerMap(m); const r = parseTrain(dec2047(hd.subject), bodyText(m.payload)); for (const k in r) if (r[k] && !g0[k]) g0[k] = r[k]; }
      const key = g0.ref || tid; const g = groups.get(key) || { key: key, threads: [] };
      for (const k in g0) if (g0[k] && !g[k]) g[k] = g0[k];
      g.threads.push(tid); groups.set(key, g);
    });
    data.trips = [...groups.values()].map(g => {
      let d = dmy(g.date), dl = dmy(g.dl);
      if (!d && dl) { d = new Date(dl); d.setDate(d.getDate() + 1); d.setHours(0); }
      if (!dl && d) { dl = new Date(d); dl.setDate(dl.getDate() - 1); dl.setHours(17); }
      return Object.assign(g, { day: d, deadline: dl });
    }).sort((a, b) => (a.deadline || Infinity) - (b.deadline || Infinity));
  }
  async function loadHome(force) {
    if (force) { data.meta.clear(); data.trips = null; data.todos = null; data.lists = {}; }
    if (!data.labels || force) await loadLabels();
    await Promise.all([loadCounts(), loadTodos(), loadTrips()]);
  }
  async function loadCat(c, more) {
    const st = data.lists[c.key] || (data.lists[c.key] = { ids: [], token: '', done: false, sel: new Set(), err: '' });
    const id = lid(c.label); if (!id) { st.done = true; return st; }
    if (st.done && more) return st;
    const j = await api('/threads', { query: Object.assign({ labelIds: [id], maxResults: 30 }, c.deletable ? { q: SAFE } : {}, more && st.token ? { pageToken: st.token } : {}) });
    const ids = (j.threads || []).map(t => t.id);
    await pool(ids, 6, async t => { await threadMeta(t); });
    st.ids = more ? st.ids.concat(ids) : ids; st.token = j.nextPageToken || ''; st.done = !st.token;
    return st;
  }

  /* ------------------------------------------------------------------ */
  /* Actions                                                             */
  /* ------------------------------------------------------------------ */
  async function relabel(ids, add, remove) {
    for (const id of ids) await api('/threads/' + encodeURIComponent(id) + '/modify', { method: 'POST', body: { addLabelIds: add.filter(Boolean), removeLabelIds: remove.filter(Boolean) } });
  }
  async function listMessages(q, max, labelIds) {
    let out = [], token = '';
    do {
      const j = await api('/messages', { query: Object.assign({ maxResults: Math.min(500, max), q: q }, labelIds ? { labelIds: labelIds } : {}, token ? { pageToken: token } : {}) });
      out = out.concat((j.messages || []).map(m => ({ id: m.id, threadId: m.threadId }))); token = j.nextPageToken || '';
    } while (token && out.length < max);
    return out.slice(0, max);
  }
  function protectedIds() {
    // Double vérification côté appli : les étiquettes protégées sont contrôlées par leur identifiant, message par message.
    const ids = new Set(['STARRED', 'IMPORTANT', 'SENT', 'DRAFT', 'CATEGORY_PERSONAL']);
    for (const n of PROTECTED) { const id = lid(n); if (id) ids.add(id); }
    return ids;
  }
  async function safeTrash(msgs, onTick) {
    if (!data.labels) await loadLabels();
    const prot = protectedIds(); let ok = 0, fail = 0, skipped = 0, fatal = null;
    await pool(msgs, 5, async m => {
      if (fatal) return;
      try {
        const j = await api('/messages/' + encodeURIComponent(m.id), { query: { format: 'minimal', fields: 'id,labelIds' } });
        if ((j.labelIds || []).some(l => prot.has(l))) skipped++;
        else { await api('/messages/' + encodeURIComponent(m.id) + '/trash', { method: 'POST' }); ok++; }
      } catch (e) { fail++; if (e instanceof AuthPending || (e instanceof ApiError && (e.status === 403 || e.status === 0))) fatal = e; }
      if (onTick) onTick(ok, fail, skipped);
    });
    data.meta.clear();
    if (fatal) throw fatal;
    return { ok: ok, fail: fail, skipped: skipped };
  }
  function b64urlUtf8(str) { const bytes = new TextEncoder().encode(str); let bin = ''; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function encHeader(s) { if (/^[\x20-\x7e]*$/.test(s)) return s; const bytes = new TextEncoder().encode(s); let bin = ''; for (const b of bytes) bin += String.fromCharCode(b); return '=?UTF-8?B?' + btoa(bin) + '?='; }
  function baseDomain(emailOrHost) {
    const p = String(emailOrHost || '').split('@').pop().toLowerCase().split('.').filter(Boolean);
    if (p.length >= 3 && p[p.length - 1].length === 2 && /^(co|com|org|gouv|ac|net|asso|nom|edu|gov|ne|or)$/.test(p[p.length - 2])) return p.slice(-3).join('.');
    return p.slice(-2).join('.');
  }
  // Messageries grand public : n'importe qui peut y créer une adresse, donc jamais de désabonnement automatique vers elles.
  const CONSUMER = /^(gmail\.com|googlemail\.com|outlook\.[a-z.]+|hotmail\.[a-z.]+|live\.[a-z.]+|msn\.com|yahoo\.[a-z.]+|ymail\.com|icloud\.com|me\.com|mac\.com|aol\.[a-z.]+|gmx\.[a-z.]+|proton\.me|protonmail\.[a-z.]+|pm\.me|yandex\.[a-z.]+|mail\.ru|orange\.fr|wanadoo\.fr|free\.fr|sfr\.fr|neuf\.fr|laposte\.net|bbox\.fr|numericable\.fr|zoho\.com|tutanota\.[a-z.]+|hey\.com|fastmail\.[a-z.]+)$/;
  function parseUnsub(v, fromEmail) {
    const links = [...String(v || '').matchAll(/<([^>]+)>/g)].map(m => m[1].trim());
    const mt = links.find(l => /^mailto:/i.test(l)) || ''; const web = links.map(safeUrl).find(Boolean) || '';
    let mail = null;
    if (mt) {
      const s = mt.replace(/^mailto:/i, ''); const q = s.indexOf('?');
      const dec = x => { try { return decodeURIComponent(x); } catch (e) { return x; } };
      const to = dec(q < 0 ? s : s.slice(0, q)).trim(); const p = {};
      if (q >= 0) for (const kv of s.slice(q + 1).split('&')) { const j = kv.indexOf('='); if (j > 0) p[kv.slice(0, j).toLowerCase()] = dec(kv.slice(j + 1)); }
      const strip = x => String(x || '').replace(/[\r\n\u2028\u2029]+/g, ' ').slice(0, 150);
      // Envoi seulement vers le domaine de l'expéditeur, avec un texte fixe : impossible de faire envoyer un mail arbitraire.
      const dom = baseDomain(to); const subj = strip(p.subject);
      if (ADDR.test(to) && fromEmail && dom === baseDomain(fromEmail) && !CONSUMER.test(dom) && !CONSUMER.test(String(to).split('@').pop().toLowerCase()))
        mail = { to: to, subject: /^[\w.+=:-]{1,64}$/.test(subj) ? subj : 'unsubscribe', body: 'unsubscribe' };
    }
    return { mail: mail, web: web };
  }
  async function unsubscribe(sender) {
    const u = parseUnsub(sender.unsub, sender.email);
    if (u.mail) {
      const raw = 'To: ' + u.mail.to + '\r\nSubject: ' + encHeader(u.mail.subject) + '\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n' + u.mail.body + '\r\n';
      await api('/messages/send', { method: 'POST', body: { raw: b64urlUtf8(raw) }, noRetry: true });
      return { kind: 'ok', text: 'Désabonné (demande envoyée)', href: '' };
    }
    if (u.web) return { kind: 'link', text: 'Termine sur le site :', href: u.web };
    return { kind: 'none', text: 'Pas de lien de désabonnement', href: '' };
  }

  /* ------------------------------------------------------------------ */
  /* Vues                                                                */
  /* ------------------------------------------------------------------ */
  const view = { tab: 'home', cat: null, busy: false, loading: false, err: '' };
  const ui = { trip: {}, todo: {}, clean: { months: 3, sel: new Set(), open: new Set(), status: store.get('done', {}), kept: new Set(store.get('kept', [])), progress: null } };
  const app = () => $('app');
  function mount(...nodes) { app().replaceChildren(...nodes); }
  function setTab(tab) {
    view.tab = tab; view.cat = null; view.err = '';
    for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
    render(); window.scrollTo(0, 0);
  }
  function render() {
    $('tabs').hidden = !auth.token;
    if (!auth.token) return;
    if (view.tab === 'home') return view.cat ? renderCat(CATS.find(c => c.key === view.cat)) : renderHome();
    if (view.tab === 'clean') return renderClean();
    return renderSettings();
  }
  function header(title, sub, right) {
    return [h('div', { class: 'top' }, h('span'), right || null), h('h1', { text: title }), sub ? h('p', { class: 'sub', text: sub }) : null];
  }
  function refreshBtn(fn) { return h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Actualiser', disabled: view.loading || view.busy, onclick: fn }, icon('refresh', 22)); }
  const gmailUrl = id => 'https://mail.google.com/mail/u/0/#all/' + encodeURIComponent(id);
  function mailRow(m, extra) {
    return h('div', { class: 'row mail plain' },
      m.unread ? h('span', { class: 'dot', 'aria-label': 'Non lu' }) : null,
      h('a', { class: 'lab', href: gmailUrl(m.id) }, h('b', { text: m.from }), h('small', { text: m.subject })),
      extra || h('span', { class: 'when', text: whenFmt(m.when) }));
  }

  async function guard(fn) {
    try { await fn(); } catch (e) { if (e instanceof AuthPending) return; view.err = errText(e); }
    view.loading = false; render();
  }

  function renderHome() {
    const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    const nodes = header('Tri', today.charAt(0).toUpperCase() + today.slice(1), refreshBtn(() => { view.loading = true; view.err = ''; render(); guard(() => loadHome(true)); }));
    if (view.err) nodes.push(h('p', { class: 'err', text: view.err }));
    // Trains
    for (const g of data.trips || []) {
      const st = ui.trip[g.key] || {};
      const hot = g.deadline && g.deadline - Date.now() < 26 * 36e5;
      if (st.done) { nodes.push(h('div', { class: 'alert-card' }, h('div', { class: 'kicker' }, icon('check', 14), 'Train ' + st.done), h('div', { class: 'times', text: station(g.from) + ' → ' + station(g.to) + (g.day ? ' · ' + dFmt.format(g.day) : '') }))); continue; }
      nodes.push(h('div', { class: 'alert-card' + (hot ? ' hot' : '') },
        h('div', { class: 'kicker' }, icon('train', 15), 'Train à confirmer'),
        h('div', { class: 'route', text: (station(g.from) || 'Départ ?') + ' → ' + (station(g.to) || 'Arrivée ?') }),
        h('div', { class: 'times', text: [g.day ? dFmt.format(g.day) : 'Date à vérifier', g.dep ? g.dep + (g.arr ? ' – ' + g.arr : '') : '', g.ref ? 'réf. ' + g.ref : ''].filter(Boolean).join(' · ') }),
        h('div', { class: 'deadline', text: g.deadline ? 'À confirmer avant ' + dFmt.format(g.deadline) + ' ' + g.deadline.getHours() + 'h (' + leftFmt(g.deadline) + ')' : 'Échéance à vérifier dans le mail' }),
        h('div', { class: 'acts' },
          h('button', { class: 'pill primary', type: 'button', disabled: st.work, onclick: () => tripDone(g, 'confirmé') }, st.work ? '…' : 'C’est confirmé'),
          h('a', { class: 'pill', href: gmailUrl(g.threads[0]) }, 'Ouvrir le mail'),
          h('button', { class: 'pill', type: 'button', disabled: st.work, onclick: () => tripDone(g, 'annulé') }, 'Annulé')),
        st.err ? h('p', { class: 'err', text: st.err }) : null));
    }
    // À traiter
    const todos = (data.todos || []).filter(m => !(ui.todo[m.id] && ui.todo[m.id].done));
    nodes.push(h('h2', { text: 'À TRAITER' }));
    nodes.push(h('div', { class: 'group' }, data.todos == null ? h('div', { class: 'empty', text: 'Chargement…' }) : todos.length ? todos.map(m => {
      const st = ui.todo[m.id] || {};
      return mailRow(m, h('button', { class: 'mini', type: 'button', disabled: st.work, onclick: () => todoDone(m) }, st.work ? '…' : 'Traité'));
    }) : h('div', { class: 'empty', text: 'Rien à traiter.' })));
    // Catégories
    nodes.push(h('h2', { text: 'CATÉGORIES' }));
    nodes.push(h('div', { class: 'group' }, CATS.map(c => h('button', { class: 'row', type: 'button', onclick: () => { view.cat = c.key; view.err = ''; render(); window.scrollTo(0, 0); guard(() => loadCat(c, false)); } },
      badge(c), h('span', { class: 'lab' }, h('b', { text: c.name })), h('span', { class: 'val', text: data.counts[c.key] == null ? '' : fmt(data.counts[c.key]) }), h('span', { class: 'chev', text: '›' })))));
    nodes.push(h('p', { class: 'note', text: 'Tes mails sont classés automatiquement 3 fois par jour (8h12, 14h12, 18h12). Rien n’est supprimé sans ta confirmation.' }));
    mount(...nodes);
  }
  function badge(c) { const b = h('span', { class: 'badge' }, icon(c.icon)); b.style.background = c.color; return b; }

  async function tripDone(g, word) {
    ui.trip[g.key] = { work: true }; render();
    try { await relabel(g.threads, [lid('Tri/Billets')], [lid(FLAG.train)]); ui.trip[g.key] = { done: word }; toast('Noté : plus de rappel pour ce train.'); }
    catch (e) { if (e instanceof AuthPending) return; ui.trip[g.key] = { err: errText(e) }; }
    render();
  }
  async function todoDone(m) {
    ui.todo[m.id] = { work: true }; render();
    try { await relabel([m.id], [], [lid(FLAG.todo)]); ui.todo[m.id] = { done: true }; }
    catch (e) { if (e instanceof AuthPending) return; ui.todo[m.id] = {}; toast(errText(e)); }
    render();
  }

  function renderCat(c) {
    const st = data.lists[c.key];
    const backBtn = h('button', { class: 'back', type: 'button', onclick: () => { view.cat = null; render(); } }, icon('back', 22), 'Tri');
    const nodes = [h('div', { class: 'top' }, backBtn, refreshBtn(() => { delete data.lists[c.key]; data.meta.clear(); view.loading = true; render(); guard(() => loadCat(c, false)); })), h('h1', { text: c.name }), h('p', { class: 'sub', text: c.desc })];
    if (view.err) nodes.push(h('p', { class: 'err', text: view.err }));
    if (!lid(c.label)) { nodes.push(h('div', { class: 'group' }, h('div', { class: 'empty', text: 'Cette catégorie sera remplie au prochain tri automatique.' }))); return mount(...nodes); }
    if (!st) { nodes.push(h('div', { class: 'group' }, h('div', { class: 'empty', text: 'Chargement…' }))); return mount(...nodes); }
    const metas = st.ids.map(id => data.meta.get(id)).filter(Boolean);
    if (c.deletable) {
      const all = metas.length > 0 && metas.every(m => st.sel.has(m.id));
      nodes.push(h('div', { class: 'top' }, h('span', { class: 'sub', text: metas.length ? fmt(metas.length) + ' affichés' : '' }), metas.length ? h('button', { class: 'mini', type: 'button', disabled: view.busy, onclick: () => { if (all) st.sel.clear(); else metas.forEach(m => st.sel.add(m.id)); render(); } }, all ? 'Tout désélectionner' : 'Tout sélectionner') : null));
    }
    const rows = metas.map(m => {
      if (!c.deletable) return mailRow(m);
      const on = st.sel.has(m.id);
      return h('button', { class: 'row mail pick', type: 'button', 'aria-pressed': on ? 'true' : 'false', disabled: view.busy, onclick: () => { on ? st.sel.delete(m.id) : st.sel.add(m.id); render(); } },
        h('span', { class: 'check' + (on ? ' on' : '') }, on ? icon('check') : null),
        h('span', { class: 'lab' }, h('b', { text: m.from }), h('small', { text: m.subject })),
        h('span', { class: 'when', text: whenFmt(m.when) }));
    });
    nodes.push(h('div', { class: 'group' }, rows.length ? rows : h('div', { class: 'empty', text: c.deletable ? 'Aucune pub à supprimer.' : 'Rien ici pour l’instant.' }),
      !st.done ? h('button', { class: 'more', type: 'button', disabled: view.loading, onclick: () => { view.loading = true; render(); guard(() => loadCat(c, true)); } }, view.loading ? 'Chargement…' : 'Afficher plus') : null));
    if (c.deletable) {
      const bulk = c.key === 'pubs'
        ? h('button', { class: 'row plain', type: 'button', disabled: view.busy, onclick: () => bulkDelete(c, '', 'toutes les pubs') }, h('span', { class: 'lab' }, h('b', { text: 'Supprimer toutes les pubs' }), h('small', { text: 'Y compris celles qui ne sont pas affichées' })))
        : h('button', { class: 'row plain', type: 'button', disabled: view.busy, onclick: () => bulkDelete(c, 'older_than:30d', 'les promos de plus d’un mois') }, h('span', { class: 'lab' }, h('b', { text: 'Supprimer les promos de plus d’un mois' }), h('small', { text: 'Les codes ont souvent expiré' })));
      nodes.push(h('h2', { text: 'NETTOYAGE' }), h('div', { class: 'group' }, bulk));
      nodes.push(h('p', { class: 'note', text: 'Ne sont jamais supprimés : billets, réservations, commandes, colis, factures, paiements, mails avec pièce jointe, étoile ou marqués importants par Gmail. Chaque mail est vérifié un par un avant la corbeille (30 jours pour récupérer).' }));
      if (ui.clean.progress && ui.clean.progress.cat === c.key) nodes.push(progressBar(ui.clean.progress));
      if (st.sel.size) nodes.push(h('div', { class: 'spacer' }), selBar(fmt(st.sel.size) + ' sélectionné' + (st.sel.size > 1 ? 's' : ''), [h('button', { class: 'pill danger', type: 'button', disabled: view.busy, onclick: () => deleteSelected(c) }, 'Mettre à la corbeille')]));
    }
    mount(...nodes);
  }
  function progressBar(p) { const i = h('i'); i.style.width = Math.round(p.done / Math.max(1, p.total) * 100) + '%'; return h('div', null, h('div', { class: 'progress' }, i), h('p', { class: 'note', text: p.label })); }
  function selBar(info, btns) { return h('div', { class: 'selbar' }, h('div', { class: 'in' }, h('span', { class: 'info', text: info }), h('div', { class: 'btns' }, btns))); }

  async function deleteSelected(c) {
    const st = data.lists[c.key]; const sel = new Set(st.sel); if (!sel.size) return;
    view.busy = true; render();
    let msgs = [];
    try { msgs = (await listMessages(SAFE, 5000, [lid(c.label)])).filter(m => sel.has(m.threadId)); }
    catch (e) { view.busy = false; if (!(e instanceof AuthPending)) toast(errText(e)); render(); return; }
    view.busy = false; render();
    if (!msgs.length) { toast('Rien à supprimer : ces mails sont protégés.'); return; }
    if (!(await confirmSheet('Mettre ' + fmt(msgs.length) + ' mail' + (msgs.length > 1 ? 's' : '') + ' à la corbeille ?', 'Récupérables 30 jours dans la corbeille Gmail. Les mails protégés (billets, commandes, importants…) sont ignorés.', 'Mettre à la corbeille'))) return;
    if (!ensureTime(5)) return;
    await runTrash(c, msgs);
  }
  async function bulkDelete(c, extra, what) {
    view.busy = true; render();
    let ids = [];
    try { ids = await listMessages(SAFE + (extra ? ' ' + extra : ''), 5000, [lid(c.label)]); }
    catch (e) { view.busy = false; if (!(e instanceof AuthPending)) toast(errText(e)); render(); return; }
    view.busy = false; render();
    if (!ids.length) { toast('Rien à supprimer.'); return; }
    if (!(await confirmSheet('Supprimer ' + what + ' (' + fmt(ids.length) + ') ?', 'Seuls les mails qui passent le filet de sécurité sont concernés. Récupérables 30 jours dans la corbeille Gmail.', 'Mettre à la corbeille'))) return;
    if (!ensureTime(Math.min(30, 3 + ids.length / 300))) return;
    await runTrash(c, ids);
  }
  async function runTrash(c, msgs) {
    view.busy = true; ui.clean.progress = { cat: c.key, done: 0, total: msgs.length, label: 'Corbeille : 0 / ' + fmt(msgs.length) }; render();
    let res = null;
    try { res = await safeTrash(msgs, (ok, fail, skip) => { ui.clean.progress.done = ok + fail + skip; ui.clean.progress.label = 'Corbeille : ' + fmt(ok) + ' / ' + fmt(msgs.length); throttle(); }); }
    catch (e) { if (e instanceof AuthPending) return; toast(errText(e)); }
    view.busy = false; ui.clean.progress = null;
    if (res) toast(fmt(res.ok) + ' mail' + (res.ok > 1 ? 's' : '') + ' à la corbeille' + (res.skipped ? ', ' + fmt(res.skipped) + ' protégé' + (res.skipped > 1 ? 's' : '') + ' gardé' + (res.skipped > 1 ? 's' : '') : '') + (res.fail ? ', ' + fmt(res.fail) + ' en échec' : '') + '.');
    delete data.lists[c.key]; render(); guard(async () => { await loadCat(c, false); await loadCounts(); });
  }
  let thr = 0; function throttle() { if (!thr) thr = requestAnimationFrame(() => { thr = 0; render(); }); }

  /* --- Nettoyer --- */
  async function scan() {
    const cl = ui.clean; view.busy = true; cl.sel.clear(); cl.open.clear();
    const months = cl.months; const q = PROMO + ' newer_than:' + months + 'm -in:sent';
    cl.progress = { cat: 'clean', done: 0, total: 1, label: 'Recherche des pubs…' }; render();
    try {
      const ids = await listThreads({ q: q }, months >= 12 ? 3000 : 1500);
      cl.progress.total = ids.length; const senders = new Map(); let n = 0;
      await pool(ids, 8, async id => {
        const m = await threadMeta(id); n++;
        if (m.email) {
          let s = senders.get(m.email);
          if (!s) { s = { email: m.email, name: m.from, items: [], unsub: '', latest: 0 }; senders.set(m.email, s); }
          s.items.push({ id: m.id, subject: m.subject, when: m.when });
          if (m.when >= s.latest) { s.latest = m.when; if (m.unsub) s.unsub = m.unsub; s.name = m.from; } else if (!s.unsub && m.unsub) s.unsub = m.unsub;
        }
        cl.progress.done = n; cl.progress.label = 'Analyse : ' + fmt(n) + ' / ' + fmt(ids.length) + ' mails'; throttle();
      });
      for (const s of senders.values()) s.items.sort((a, b) => b.when - a.when);
      data.scan = { at: Date.now(), months: months, total: ids.length, senders: [...senders.values()].sort((a, b) => b.items.length - a.items.length) };
    } catch (e) { if (e instanceof AuthPending) return; toast(errText(e)); }
    view.busy = false; cl.progress = null; render();
  }
  function setStatus(email, part, val) { const s = ui.clean.status; s[email] = Object.assign({}, s[email], { [part]: val, at: Date.now() }); store.set('done', s); }
  async function cleanRun(act) {
    const cl = ui.clean; const list = data.scan.senders.filter(s => cl.sel.has(s.email)); if (!list.length) return;
    const n = list.length, mails = list.reduce((a, s) => a + s.items.length, 0);
    const title = act === 'unsub' ? 'Te désabonner de ' + n + ' expéditeur' + (n > 1 ? 's' : '') + ' ?' : act === 'trash' ? 'Supprimer les pubs de ' + n + ' expéditeur' + (n > 1 ? 's' : '') + ' ?' : 'Te désabonner de ' + n + ' expéditeur' + (n > 1 ? 's' : '') + ' et supprimer leurs pubs ?';
    const dests = act === 'trash' ? [] : list.map(s => parseUnsub(s.unsub, s.email).mail).filter(Boolean).map(m => m.to);
    const text = (act !== 'trash' ? (dests.length ? 'Un mail « unsubscribe » partira de ton Gmail vers : ' + dests.join(', ') + '. ' : 'Aucun mail ne sera envoyé : des liens de désabonnement s’afficheront. ') : '') + (act !== 'unsub' ? 'Environ ' + fmt(mails) + ' pubs sur la période, plus les anciennes, vont à la corbeille (30 jours pour les récupérer). Billets, commandes et factures ne sont jamais touchés.' : '');
    if (!(await confirmSheet(title, text, act === 'unsub' ? 'Me désabonner' : 'Confirmer'))) return;
    if (!ensureTime(act === 'unsub' ? 2 : 8)) return;
    view.busy = true; cl.sel.clear(); let i = 0; let fatal = null;
    for (const s of list) {
      i++; cl.progress = { cat: 'clean', done: i - 1, total: n, label: i + '/' + n + ' · ' + s.name }; render();
      if (act !== 'trash') {
        try { const r = await unsubscribe(s); setStatus(s.email, 'u', r); }
        catch (e) { if (e instanceof AuthPending) return; setStatus(s.email, 'u', { kind: 'err', text: errText(e) }); }
      }
      if (act !== 'unsub') {
        try {
          const msgs = await listMessages('from:' + s.email + ' ' + PROMO, 3000);
          const r = await safeTrash(msgs, ok => { cl.progress.label = i + '/' + n + ' · ' + s.name + ' · ' + fmt(ok) + ' à la corbeille'; throttle(); });
          setStatus(s.email, 'd', { kind: 'ok', text: fmt(r.ok) + ' pub' + (r.ok > 1 ? 's' : '') + ' à la corbeille' }); s.items = [];
        } catch (e) { if (e instanceof AuthPending) return; setStatus(s.email, 'd', { kind: 'err', text: errText(e) }); if (e instanceof ApiError && (e.status === 403 || e.status === 0)) { fatal = e; } }
      }
      if (fatal) break;
    }
    view.busy = false; cl.progress = null; render();
    toast(fatal ? errText(fatal) : 'Terminé : ' + fmt(i) + ' expéditeur' + (i > 1 ? 's' : '') + ' traité' + (i > 1 ? 's' : '') + '.');
  }
  function renderClean() {
    const cl = ui.clean;
    const nodes = header('Nettoyer', 'Désabonne-toi des marques dont tu ne veux plus. Seules les pubs partent : billets, commandes, factures et mails importants ne sont jamais touchés.');
    const seg = h('div', { class: 'seg', role: 'tablist' }, [[3, '3 mois'], [6, '6 mois'], [12, '12 mois']].map(([m, l]) => h('button', { class: cl.months === m ? 'on' : '', type: 'button', disabled: view.busy, onclick: () => { cl.months = m; render(); } }, l)));
    nodes.push(seg, h('button', { class: 'pill primary', type: 'button', disabled: view.busy, onclick: scan }, data.scan ? 'Scanner à nouveau' : 'Scanner mes pubs'));
    if (cl.progress && cl.progress.cat === 'clean') nodes.push(progressBar(cl.progress));
    if (data.scan) {
      const list = data.scan.senders.filter(s => !cl.kept.has(s.email));
      nodes.push(h('h2', { text: fmt(list.length) + ' EXPÉDITEURS · ' + fmt(list.reduce((a, s) => a + s.items.length, 0)) + ' PUBS SUR ' + data.scan.months + ' MOIS' }));
      const allOn = list.length > 0 && list.every(s => cl.sel.has(s.email));
      nodes.push(h('div', { class: 'top' }, h('span'), list.length ? h('button', { class: 'mini', type: 'button', disabled: view.busy, onclick: () => { if (allOn) cl.sel.clear(); else list.forEach(s => cl.sel.add(s.email)); render(); } }, allOn ? 'Tout désélectionner' : 'Tout sélectionner') : null));
      const rows = [];
      for (const s of list) {
        const on = cl.sel.has(s.email); const st = cl.status[s.email] || {}; const open = cl.open.has(s.email);
        const stat = [st.u, st.d].filter(Boolean).map(x => h('small', { text: (x.kind === 'ok' ? '✓ ' : '') + x.text }, x.kind === 'link' && safeUrl(x.href) ? h('a', { href: x.href, onclick: () => setStatus(s.email, 'u', { kind: 'ok', text: 'Lien ouvert : confirme sur la page' }) }, ' Ouvrir le site ' + baseDomain(new URL(safeUrl(x.href)).hostname)) : null));
        rows.push(h('div', { class: 'row mail sel', role: 'group' },
          h('button', { class: 'check' + (on ? ' on' : ''), type: 'button', 'aria-pressed': on ? 'true' : 'false', 'aria-label': 'Sélectionner ' + s.name, disabled: view.busy, onclick: () => { on ? cl.sel.delete(s.email) : cl.sel.add(s.email); render(); } }, on ? icon('check') : null),
          h('span', { class: 'lab' }, h('b', { text: s.name }), h('small', { text: s.email }), stat,
            h('span', null, h('button', { class: 'mini', type: 'button', onclick: () => { open ? cl.open.delete(s.email) : cl.open.add(s.email); render(); } }, open ? 'Masquer' : 'Voir les pubs'), h('button', { class: 'mini', type: 'button', disabled: view.busy, onclick: () => { cl.kept.add(s.email); cl.sel.delete(s.email); store.set('kept', [...cl.kept]); render(); } }, 'Garder'))),
          h('span', { class: 'when', text: fmt(s.items.length) })));
        if (open) rows.push(h('div', { class: 'preview' }, s.items.length ? s.items.slice(0, 12).map(x => h('div', { text: x.subject })) : h('div', { text: 'Plus aucune pub de cet expéditeur.' }), s.items.length > 12 ? h('div', { text: '… et ' + fmt(s.items.length - 12) + ' autres' }) : null));
      }
      nodes.push(h('div', { class: 'group' }, rows.length ? rows : h('div', { class: 'empty', text: 'Aucune pub trouvée sur la période.' })));
      if (cl.sel.size) {
        const n = cl.sel.size;
        nodes.push(h('div', { class: 'spacer' }), selBar(fmt(n) + ' expéditeur' + (n > 1 ? 's' : ''), [
          h('button', { class: 'pill danger', type: 'button', disabled: view.busy, onclick: () => cleanRun('both') }, 'Désabonner + supprimer'),
          h('button', { class: 'pill', type: 'button', disabled: view.busy, onclick: () => cleanRun('trash') }, 'Supprimer'),
          h('button', { class: 'pill', type: 'button', disabled: view.busy, onclick: () => cleanRun('unsub') }, 'Désabonner')]));
      }
    }
    nodes.push(h('p', { class: 'note', text: 'Le scan couvre l’onglet Promotions et tes catégories Pubs et Promotions. Jamais touchés : billets, commandes, factures, mails avec pièce jointe, étoile ou marqués importants par Gmail. Désabonnement : un mail « unsubscribe » part vers l’expéditeur quand il le permet (adresse affichée avant envoi), sinon un lien s’affiche avec le nom du site.' }));
    mount(...nodes);
  }

  /* --- Réglages --- */
  function renderSettings() {
    const cl = ui.clean;
    const repo = location.hostname.endsWith('.github.io') ? 'https://github.com/' + location.hostname.split('.')[0] + '/' + (location.pathname.split('/')[1] || location.hostname) : '';
    const nodes = header('Réglages');
    nodes.push(h('h2', { text: 'COMPTE' }), h('div', { class: 'group' },
      h('div', { class: 'row plain' }, h('span', { class: 'lab' }, h('b', { text: auth.email || 'Gmail' }), h('small', { text: 'Session valide encore ' + Math.max(0, Math.round((auth.exp - Date.now()) / 6e4)) + ' min' }))),
      h('button', { class: 'row plain', type: 'button', onclick: async () => { if (await confirmSheet('Se déconnecter ?', 'L’accès de l’appli à ton Gmail sera révoqué sur ce téléphone.', 'Se déconnecter')) signOut(); } }, h('span', { class: 'lab' }, h('b', { text: 'Se déconnecter' }))),
      h('a', { class: 'row plain', href: 'https://myaccount.google.com/connections' }, h('span', { class: 'lab' }, h('b', { text: 'Gérer les accès Google' }), h('small', { text: 'Pour retirer définitivement l’accès de l’appli' })), h('span', { class: 'chev', text: '›' }))));
    nodes.push(h('h2', { text: 'EXPÉDITEURS GARDÉS' }), h('div', { class: 'group' }, cl.kept.size ? [...cl.kept].map(e => h('div', { class: 'row plain' }, h('span', { class: 'lab' }, h('b', { text: labelFor(e) }), h('small', { text: e })), h('button', { class: 'mini', type: 'button', onclick: () => { cl.kept.delete(e); store.set('kept', [...cl.kept]); render(); } }, 'Remettre'))) : h('div', { class: 'empty', text: 'Aucun pour l’instant.' })));
    nodes.push(h('h2', { text: 'SÉCURITÉ' }), h('div', { class: 'group' }, [
      'Aucun serveur : l’appli parle directement à Gmail depuis ton téléphone.',
      'L’accès à ton Gmail est gardé en mémoire seulement, jamais enregistré, et expire tout seul en moins d’une heure.',
      'Aucun script externe, aucune publicité, aucun traceur.',
      'Rien n’est supprimé sans ta confirmation, et tout passe par la corbeille (30 jours).'
    ].map(t => h('div', { class: 'row plain' }, h('span', { class: 'lab' }, h('small', { text: t }))))),
    repo ? h('p', { class: 'note' }, 'Code source public : ', h('a', { href: repo }, repo.replace('https://', ''))) : null);
    nodes.push(h('p', { class: 'note', text: 'Tri des mails · v1.0' }));
    mount(...nodes);
  }

  function renderLogin(msg) {
    $('tabs').hidden = true;
    const logo = h('img', { class: 'logo', src: 'icons/icon-192.png', alt: '' });
    mount(h('div', { class: 'login' }, logo, h('h1', { text: 'Tri des mails' }),
      h('p', { text: msg || 'Connecte ton compte Gmail pour voir tes trains à confirmer, tes mails à traiter et nettoyer tes pubs.' }),
      configured() ? h('button', { class: 'pill primary', type: 'button', onclick: () => startAuth(false) }, 'Se connecter avec Google') : null,
      h('p', { class: 'note', text: 'Aucun serveur, aucun stockage de ton accès : la connexion reste sur ce téléphone.' })));
  }

  /* ------------------------------------------------------------------ */
  /* Démarrage                                                           */
  /* ------------------------------------------------------------------ */
  for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => setTab(b.dataset.tab));
  for (const s of document.querySelectorAll('#tabs .ti')) s.append(icon(s.dataset.icon));

  async function boot() {
    const res = readAuthFromHash();
    if (res && res.token) {
      let ok = false; try { ok = await verifyToken(res.token); } catch (e) { ok = false; }
      if (!ok) { renderLogin('La connexion n’a pas pu être vérifiée. Réessaie.'); return; }
      auth.token = res.token; auth.exp = res.exp; sess.del('silent'); store.set('signedIn', true);
      try { const v = JSON.parse(sess.get('view') || '{}'); if (['home', 'clean', 'settings'].includes(v.tab)) view.tab = v.tab; if (CATS.some(c => c.key === v.cat)) view.cat = v.cat; } catch (e) { /* rien */ }
      sess.del('view');
      for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === view.tab);
      try { const p = await api('/profile', { query: { fields: 'emailAddress' } }); if (p && ADDR.test(p.emailAddress || '')) { auth.email = p.emailAddress; store.set('hint', p.emailAddress); } } catch (e) { if (e instanceof AuthPending) return; }
      view.loading = true; render();
      await guard(async () => { await loadHome(false); if (view.cat) await loadCat(CATS.find(c => c.key === view.cat), false); });
      return;
    }
    if (res && res.error) {
      const msgs = { access_denied: 'Connexion annulée.', state_mismatch: 'Connexion refusée pour raison de sécurité (réponse inattendue). Réessaie.', scope_missing: 'Il faut cocher l’accès à Gmail pour que l’appli fonctionne.' };
      renderLogin(msgs[res.error] || (['login_required', 'consent_required', 'interaction_required'].includes(res.error) ? '' : 'Connexion impossible (' + res.error.slice(0, 40) + ').'));
      return;
    }
    const last = parseInt(sess.get('silent') || '0', 10);
    if (store.get('signedIn', false) && configured() && Date.now() - last > 60000) { startAuth(true); return; }
    renderLogin();
  }
  boot();
})();
