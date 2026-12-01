'use strict';
(() => {
  // Anti-clickjacking : l'appli refuse de tourner dans un cadre (iframe).
  if (window.top !== window.self) { document.documentElement.textContent = ''; return; }

  /* ------------------------------------------------------------------ */
  /* Configuration                                                       */
  /* ------------------------------------------------------------------ */
  const CFG = window.TRI_CONFIG || {};
  const NAME = typeof CFG.firstName === 'string' ? CFG.firstName.slice(0, 30) : '';
  const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
  const SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
  const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
  const VERSION = 'v3.2';
  // Relais de notifications (Cloudflare Worker) : seule adresse autorisée en plus de Google.
  const RELAY = (() => { try { const u = new URL(String(CFG.relay || '')); return u.protocol === 'https:' && !u.username && !u.password && !u.port && /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(u.hostname) ? u.origin : ''; } catch (e) { return ''; } })();

  const CATS = [
    { key: 'important', label: 'Administratif', old: 'Tri/Important', name: 'Administratif', emo: '❗', desc: 'CAF, ameli, impôts, administrations, logement, paie, assurances.' },
    { key: 'banque', label: 'Banque', old: 'Tri/Banque', name: 'Banque', emo: '🏦', desc: 'Virements, paiements, infos et conditions de tes comptes.' },
    { key: 'perso', label: 'Perso & études', old: 'Tri/Perso & études', name: 'Perso & études', emo: '💬', desc: 'Vraies personnes, ILIS, université, alternance.' },
    { key: 'pro', label: 'Pro', old: 'Tri/Pro', name: 'Pro', emo: '💼', desc: 'LinkedIn, offres d’emploi, réseau pro.' },
    { key: 'billets', label: 'Billets', old: 'Tri/Billets', name: 'Billets', emo: '🎟️', desc: 'Trains, concerts, cinéma, festivals, réservations.' },
    { key: 'commandes', label: 'Commandes', old: 'Tri/Commandes', name: 'Commandes', emo: '📦', desc: 'Confirmations, colis, livraisons, reçus, remboursements.' },
    { key: 'abos', label: 'Abonnements', old: 'Tri/Abonnements', name: 'Abonnements', emo: '🔁', desc: 'Services que tu paies : renouvellements, prélèvements, fins d’essai.' },
    { key: 'securite', label: 'Sécurité', old: 'Tri/Sécurité', name: 'Sécurité', emo: '🔐', desc: 'Codes, connexions, alertes et accès à tes comptes.' },
    { key: 'promos', label: 'Bons plans', old: 'Tri/Promotions', name: 'Bons plans', emo: '🏷️', desc: 'Toute réduction : code promo, -30 %, 15 € offerts…', deletable: true },
    { key: 'pubs', label: 'Pubs', old: 'Tri/Pubs', name: 'Pubs', emo: '📣', desc: 'Tout le reste du marketing.', deletable: true },
    { key: 'autres', label: 'Autres', old: 'Tri/Autres', name: 'Autres', emo: '🗂️', desc: 'Changements de CGU, mails système, divers.' }
  ];
  const FLAG = { todo: 'À traiter', train: 'Train à confirmer' };
  // Anciens noms (avant le retrait du préfixe « Tri/ ») : l'appli les reconnaît encore.
  const OLD_NAMES = Object.assign({ 'À traiter': 'Tri/À traiter', 'Train à confirmer': 'Tri/Train à confirmer' }, ...CATS.map(c => ({ [c.label]: c.old })));
  const PROTECTED = CATS.filter(c => !c.deletable).map(c => c.label).concat(['Tri/Infos', FLAG.todo, FLAG.train]);
  // Étiquettes système jamais touchées par une suppression (contrôle exact par identifiant).
  const PROT_SYS = ['STARRED', 'IMPORTANT', 'SENT', 'DRAFT', 'CATEGORY_PERSONAL', 'CATEGORY_UPDATES'];
  // Premier filtre côté recherche Gmail. La vraie garantie est le contrôle par identifiant d'étiquette (trashIds).
  const SAFE = PROTECTED.map(l => '-label:"' + l + '"').join(' ') +
    ' -is:starred -is:important -category:updates -category:primary -has:attachment -subject:(billet OR billets OR ticket OR tickets OR place OR places OR confirmation OR confirmé OR confirmée OR réservation OR booking OR commande OR order OR colis OR livraison OR expédié OR expédiée OR expédition OR remboursement OR retour OR échange OR facture OR reçu OR receipt OR invoice OR paiement OR payment OR achat OR "jour J" OR rappel OR course OR compte OR account OR inscription OR "mot de passe" OR password OR sécurité OR security OR remplacement)' +
    ' -"QR code" -"code QR" -"numéro de commande" -"n° de commande" -"order number" -"numéro de réservation" -"référence de réservation" -"booking reference" -"e-billet"';
  const PROMO_SCOPE = '(category:promotions OR label:"Pubs" OR label:"Bons plans")';
  const PROMO = PROMO_SCOPE + ' ' + SAFE;

  /* ------------------------------------------------------------------ */
  /* Utilitaires sûrs (aucun innerHTML : tout passe par textContent)      */
  /* ------------------------------------------------------------------ */
  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const fmt = n => new Intl.NumberFormat('fr-FR').format(n || 0);
  const plural = (n, w, ws) => fmt(n) + ' ' + (n > 1 ? (ws || w + 's') : w);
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
  const cleanQuery = s => String(s || '').replace(/[\r\n(){}"]+/g, ' ').trim().slice(0, 200);

  const SVGNS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    home: 'M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
    broom: 'M4 20l9-9M14 3l1.6 3.4L19 8l-3.4 1.6L14 13l-1.6-3.4L9 8l3.4-1.6z',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    check: 'M5 12l5 5 9-10',
    train: 'M6 3h12v11a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3zM6 10h12M8 21l2-4M16 21l-2-4M9 13.5h.01M15 13.5h.01',
    refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
    back: 'M15 18l-6-6 6-6',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
    x: 'M6 6l12 12M18 6L6 18',
    mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13'
  };
  function icon(name) {
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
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
  function hideToast() { $('toast').hidden = true; $('toastBtn').onclick = null; }
  function toast(msg, opt) {
    const o = opt || {}; const b = $('toastBtn');
    $('toastText').textContent = msg; $('toast').hidden = false;
    if (o.btn) { b.textContent = o.btn; b.hidden = false; b.onclick = () => { hideToast(); o.onBtn(); }; } else { b.hidden = true; b.onclick = null; }
    clearTimeout(toast.t); toast.t = setTimeout(hideToast, o.ms || 3200);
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
  const dec2047 = s => String(s || '').replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]{1,40})\?([bq])\?([^?]{0,2000})\?=/gi, (m, cs, enc, txt) => {
    try {
      const bin = enc.toLowerCase() === 'b' ? atob(txt) : txt.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (x, hx) => String.fromCharCode(parseInt(hx, 16)));
      return new TextDecoder(cs).decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
    } catch (e) { return m; }
  });
  function parseFrom(v) {
    const s = dec2047(v).trim().slice(0, 500); const m = s.match(/^(.*?)<([^<>]{1,320})>\s*$/);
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
  function partHeader(p, name) { for (const x of (p && p.headers) || []) if (String(x.name || '').toLowerCase() === name) return String(x.value || ''); return ''; }
  function b64urlBytes(s) { const b = atob(String(s || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '')); return Uint8Array.from(b, c => c.charCodeAt(0)); }
  function decodePart(p) {
    let bytes; try { bytes = b64urlBytes(String(p.body.data || '').slice(0, 1000000)); } catch (e) { return ''; }
    const m = partHeader(p, 'content-type').match(/charset="?([\w.:-]{1,40})/i);
    try { return new TextDecoder(m ? m[1] : 'utf-8').decode(bytes); } catch (e) { try { return new TextDecoder('utf-8').decode(bytes); } catch (e2) { return ''; } }
  }
  function bodyParts(payload) {
    const r = { plain: '', html: '', files: 0 }; let seen = 0;
    const stack = payload ? [payload] : [];
    while (stack.length && seen++ < 300) {
      const p = stack.pop(); const mt = String(p.mimeType || '').toLowerCase();
      const disp = partHeader(p, 'content-disposition').toLowerCase();
      if (p.filename) { if (disp.startsWith('attachment') || !partHeader(p, 'content-id')) r.files++; }
      else if (p.body && p.body.data && mt === 'text/plain' && !r.plain) r.plain = decodePart(p);
      else if (p.body && p.body.data && mt === 'text/html' && !r.html) r.html = decodePart(p);
      const kids = p.parts || []; for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
    }
    return r;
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
  const fullFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  function whenFmt(ms) {
    const d = new Date(ms); if (isNaN(d)) return '';
    const now = new Date(); const day = 864e5;
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    if (now - d < 2 * day && new Date(now - day).toDateString() === d.toDateString()) return 'Hier';
    if (now - d < 6 * day) return d.toLocaleDateString('fr-FR', { weekday: 'short' });
    return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : '2-digit' });
  }
  function leftFmt(d) {
    const ms = d - Date.now(); if (ms <= 0) return 'échéance passée';
    const hrs = Math.floor(ms / 36e5), mn = Math.round((ms % 36e5) / 6e4);
    return hrs >= 48 ? 'dans ' + Math.round(hrs / 24) + ' jours' : hrs >= 1 ? 'dans ' + hrs + ' h' : 'dans ' + mn + ' min';
  }
  function hostOf(u) { try { return baseDomain(new URL(u).hostname); } catch (e) { return ''; } }

  /* Corps lisible : le HTML est analysé dans un document inerte (rien n'est exécuté ni chargé),
     on n'en garde que le texte et les liens https, réaffichés via textContent. */
  const SKIP = new Set(['MATH', 'SCRIPT', 'STYLE', 'HEAD', 'TITLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'OBJECT', 'EMBED', 'META', 'LINK', 'IMG', 'PICTURE', 'VIDEO', 'AUDIO', 'CANVAS', 'SELECT', 'MAP', 'FORM']);
  const BLOCK = new Set(['P', 'DIV', 'TR', 'TABLE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'UL', 'OL', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'BLOCKQUOTE', 'PRE', 'CENTER', 'HR', 'DL', 'DT', 'DD', 'ADDRESS', 'FIGURE']);
  const LIMIT = 60000;
  function hiddenEl(n) {
    if (n.hasAttribute('hidden') || String(n.getAttribute('aria-hidden')) === 'true') return true;
    const st = String(n.getAttribute('style') || '').slice(0, 600).toLowerCase().replace(/\s+/g, '');
    return st.includes('display:none') || st.includes('visibility:hidden') || (st.includes('max-height:0') && st.includes('overflow:hidden')) || st.includes('font-size:0') || st.includes('opacity:0;');
  }
  function htmlSegments(html) {
    // Précaution supplémentaire : on neutralise les attributs d'événement et les images avant l'analyse.
    const src = String(html).slice(0, 600000).replace(/\son[a-z]{1,30}\s*=/gi, ' data-x=').replace(/<(img|image|iframe|frame|object|embed|video|audio|source|link|meta|base)\b/gi, '<x-$1');
    // Le temps d'analyse du HTML croît vite avec le nombre de balises imbriquées : au-delà, lecture en texte simple.
    let tags = 0; for (let i = src.indexOf('<'); i >= 0 && tags <= 12000; i = src.indexOf('<', i + 1)) tags++;
    if (tags > 12000) return textSegments(clean(src));
    let doc; try { doc = new DOMParser().parseFromString(src, 'text/html'); } catch (e) { return textSegments(clean(html)); }
    const segs = []; let len = 0, visited = 0;
    const text = s => { const t = String(s).replace(/[\s\u00a0]+/g, ' '); if (t) { segs.push({ t: t }); len += t.length; } };
    const nl = () => { segs.push({ t: '\n' }); };
    const stack = [[doc.body || doc.documentElement, 0]];
    while (stack.length && visited++ < 40000 && len < LIMIT) {
      const [n, phase] = stack.pop();
      if (!n) continue;
      if (n.nodeType === 3) { text(n.nodeValue); continue; }
      if (n.nodeType !== 1) continue;
      const tag = String(n.nodeName).toUpperCase();
      if (phase === 1) { if (BLOCK.has(tag)) nl(); continue; }
      if (SKIP.has(tag) || hiddenEl(n)) continue;
      if (tag === 'BR') { nl(); continue; }
      if (tag === 'A') {
        const href = safeUrl(n.getAttribute('href')); const t = href ? String(n.textContent || '').slice(0, 1000).replace(/[\s\u00a0]+/g, ' ').trim().slice(0, 200) : '';
        if (href && t) { segs.push({ link: href, t: t }); len += t.length; continue; }
      }
      if (tag === 'TD' || tag === 'TH') text(' ');
      if (BLOCK.has(tag)) nl();
      stack.push([n, 1]);
      const kids = n.childNodes; for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], 0]);
    }
    return tidy(segs);
  }
  function textSegments(s) {
    const src = String(s || '').slice(0, LIMIT); const segs = []; const re = /https:\/\/[^\s<>"'()[\]{}]{1,2000}/g; let last = 0, m;
    while ((m = re.exec(src))) {
      let url = m[0]; const trail = url.match(/[.,;:!?]+$/); if (trail) url = url.slice(0, -trail[0].length);
      segs.push({ t: src.slice(last, m.index) });
      const u = safeUrl(url); if (u) segs.push({ link: u, t: url.length > 60 ? url.slice(0, 57) + '…' : url }); else segs.push({ t: url });
      last = m.index + url.length; re.lastIndex = last;
    }
    segs.push({ t: src.slice(last) });
    return tidy(segs.map(x => x.link ? x : { t: x.t.replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+/g, ' ') }));
  }
  function tidy(segs) {
    const out = [];
    for (const s of segs) { const p = out[out.length - 1]; if (!s.link && p && !p.link) p.t += s.t; else out.push({ link: s.link, t: s.t }); }
    for (const s of out) if (!s.link) s.t = s.t.replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n');
    if (out.length && !out[0].link) out[0].t = out[0].t.trimStart();
    if (out.length && !out[out.length - 1].link) out[out.length - 1].t = out[out.length - 1].t.trimEnd();
    return out.filter(x => x.link || x.t);
  }

  /* ------------------------------------------------------------------ */
  /* Connexion Google (OAuth 2.0, jeton gardé en mémoire uniquement)       */
  /* ------------------------------------------------------------------ */
  const auth = { token: null, exp: 0, email: '', signedOut: false, reauthing: false };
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
  function reauth() { auth.token = null; if (auth.signedOut || auth.reauthing) return; auth.reauthing = true; startAuth(true); }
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
    const tok = auth.token; auth.signedOut = true; auth.token = null; auth.exp = 0; if (pend) { clearTimeout(pend.timer); pend = null; }
    if (store.get('push', false)) { try { await pushOff(); } catch (e) { /* hors ligne : l'abonnement expirera */ } }
    try { for (const k of Object.keys(localStorage)) if (k.startsWith('tri.')) localStorage.removeItem(k); for (const k of Object.keys(sessionStorage)) if (k.startsWith('tri.')) sessionStorage.removeItem(k); } catch (e) { /* rien */ }
    ui.clean.status = {}; ui.clean.kept = new Set();
    if (tok) { try { await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=' + encodeURIComponent(tok), credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch (e) { /* hors ligne : le jeton expirera seul en moins d'une heure */ } }
    data.reset(); closeReader(); renderLogin('Déconnecté. L’accès de l’appli à ton Gmail est révoqué.');
  }

  /* ------------------------------------------------------------------ */
  /* API Gmail, avec limiteur de débit                                    */
  /* Google autorise 6 000 unités par minute et par utilisateur ; chaque  */
  /* appel coûte entre 1 et 100 unités. L'appli reste sous ~5 400/min.    */
  /* ------------------------------------------------------------------ */
  const limiter = {
    cap: 1200, rate: 70, tokens: 1200, last: Date.now(), until: 0, chain: Promise.resolve(),
    restore() { try { const s = store.get('lim', null); if (s && isFinite(s.t) && isFinite(s.l) && s.l <= Date.now() + 60000) { this.tokens = Math.min(this.cap, s.t); this.last = s.l; this.until = isFinite(s.u) ? s.u : 0; } } catch (e) { /* rien */ } },
    save() { store.set('lim', { t: Math.round(this.tokens), l: this.last, u: this.until }); },
    take(n) { const p = this.chain.then(() => this.wait(n)); this.chain = p.catch(() => {}); return p; },
    async wait(n) {
      for (;;) {
        const now = Date.now();
        if (now < this.until) { await sleep(this.until - now); continue; }
        this.tokens = Math.min(this.cap, this.tokens + (now - this.last) / 1000 * this.rate); this.last = now;
        if (this.tokens >= n) { this.tokens -= n; this.save(); return; }
        await sleep(Math.ceil((n - this.tokens) / this.rate * 1000));
      }
    },
    penalize(ms) { this.until = Math.max(this.until, Date.now() + ms); this.tokens = 0; this.last = this.until; this.save(); }
  };
  limiter.restore();

  async function api(path, opts) {
    const o = opts || {};
    if (auth.signedOut) throw new AuthPending();
    if (!auth.token || Date.now() > auth.exp) { reauth(); throw new AuthPending(); }
    const url = new URL(API + path);
    if (o.query) for (const [k, v] of Object.entries(o.query)) { if (Array.isArray(v)) v.forEach(x => url.searchParams.append(k, x)); else if (v != null && v !== '') url.searchParams.set(k, String(v)); }
    let net = 0, srv = 0, rate = 0;
    for (;;) {
      await limiter.take(o.cost || 10);
      if (auth.signedOut || !auth.token) throw new AuthPending();
      let r;
      try {
        r = await fetch(url.href, { method: o.method || 'GET', headers: Object.assign({ Authorization: 'Bearer ' + auth.token }, o.body ? { 'Content-Type': 'application/json' } : {}), body: o.body ? JSON.stringify(o.body) : undefined, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      } catch (e) { if (!o.noRetry && net++ < 2) { await sleep(800 * net); continue; } throw new ApiError(0, 'Pas de connexion internet.'); }
      if (r.status === 401) { if (!auth.signedOut) reauth(); throw new AuthPending(); }
      let j = null; const txt = r.status === 204 ? '' : await r.text();
      try { j = txt ? JSON.parse(txt) : {}; } catch (e) { j = null; }
      if (r.ok) { if (!j) throw new ApiError(r.status, 'Réponse illisible'); return j; }
      const err = (j && j.error) || {}; const reason = String(((err.errors || [])[0] || {}).reason || err.status || '');
      const msg = String(err.message || '');
      // Trop de requêtes : on ralentit tout et on réessaie (pas pour un envoi de mail, jamais renvoyé deux fois).
      if ((r.status === 429 || (r.status === 403 && /rate|quota|limit|exhausted/i.test(reason + ' ' + msg))) && !o.noRetry && rate < 5) {
        const wait = Math.min(32000, 2000 * Math.pow(2, rate++)) + Math.random() * 1000;
        limiter.penalize(wait); continue;
      }
      if (r.status >= 500 && !o.noRetry && srv++ < 2) { await sleep(1000 * srv + Math.random() * 500); continue; }
      throw new ApiError(r.status === 403 && /rate|quota|limit|exhausted/i.test(reason + ' ' + msg) ? 429 : r.status, msg);
    }
  }
  function errText(e) {
    if (e instanceof AuthPending) return 'Reconnexion…';
    if (e instanceof ApiError) {
      if (e.status === 0) return e.message;
      if (e.status === 429) return 'Gmail limite le nombre de requêtes par minute : réessaie dans une minute.';
      if (e.status === 403) return 'Accès refusé par Google (' + String(e.message).slice(0, 120) + ').';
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
    labels: null, userProt: [], counts: {}, meta: new Map(), trips: null, todos: null, pubs: null, lists: {}, search: null, scan: null,
    reset() { this.labels = null; this.userProt = []; this.counts = {}; this.meta.clear(); this.trips = null; this.todos = null; this.pubs = null; this.lists = {}; this.search = null; this.scan = null; }
  };
  const cache = store.get('cache', null);
  async function loadLabels() {
    const j = await api('/labels', { cost: 1, query: { fields: 'labels(id,name,type)' } }); const map = Object.create(null); const user = [];
    for (const l of j.labels || []) { if (!l || typeof l.id !== 'string') continue; map[normName(l.name)] = l.id; if (l.type !== 'system') user.push(l); }
    // Toute étiquette perso (ex. « Voyages ») protège aussi un mail, sauf Pubs et Promotions.
    const del = new Set(['Pubs', 'Bons plans', 'Tri/Pubs', 'Tri/Promotions', 'Tri'].map(normName));
    data.userProt = user.filter(l => !del.has(normName(l.name)) && !/^(CATEGORY_|CHAT$|SPAM$|TRASH$|UNREAD$)/.test(l.id)).map(l => l.id);
    data.labels = map; return map;
  }
  const normName = n => String(n || '').normalize('NFC').toLowerCase().trim();
  const lid = name => (data.labels || {})[normName(name)] || (OLD_NAMES[name] ? (data.labels || {})[normName(OLD_NAMES[name])] || '' : '');
  async function msgMeta(id) {
    if (data.meta.has(id)) return data.meta.get(id);
    const j = await api('/messages/' + encodeURIComponent(id), { cost: 20, query: { format: 'metadata', metadataHeaders: ['From', 'Subject', 'List-Unsubscribe'], fields: 'id,threadId,internalDate,labelIds,payload/headers' } });
    const hd = headerMap(j); const f = parseFrom(hd.from);
    const m = { id: id, threadId: j.threadId || '', subject: dec2047(hd.subject || '(sans objet)').slice(0, 200), from: f.name, email: f.email, when: +j.internalDate || 0, unsub: String(hd['list-unsubscribe'] || '').slice(0, 2000), unread: (j.labelIds || []).includes('UNREAD'), labels: (j.labelIds || []).filter(x => typeof x === 'string').slice(0, 50) };
    data.meta.set(id, m); return m;
  }
  async function listIds(q, max, labelIds, strict) {
    let out = [], token = '';
    do {
      const j = await api('/messages', { cost: 5, query: Object.assign({ maxResults: Math.max(1, Math.min(500, max - out.length)), fields: 'messages(id,threadId),nextPageToken' }, q ? { q: q } : {}, labelIds && labelIds.length ? { labelIds: labelIds } : {}, token ? { pageToken: token } : {}) });
      out = out.concat((j.messages || []).filter(m => m && typeof m.id === 'string')); token = j.nextPageToken || '';
    } while (token && out.length < max);
    if (strict && token) throw new ApiError(0, 'Trop de mails à vérifier d’un coup : rien n’a été supprimé, par sécurité.');
    return out.slice(0, max);
  }

  // Fil de mails : une ligne par conversation (le mail le plus récent), métadonnées seulement.
  function newFeed(labelIds, q, safeQ) { return { at: Date.now(), labelIds: labelIds.filter(Boolean), q: q || '', safeQ: safeQ || '', safe: null, rows: [], byThread: new Map(), token: '', done: false, loaded: false, loading: false, sel: new Set(), selecting: false, blocked: false }; }
  async function feedMore(f, n) {
    if (f.loading || f.blocked) return; f.loading = true;
    try {
      // Catégories supprimables : on liste aussi les mails qui passent le filet de sécurité.
      // Les autres restent affichés, mais verrouillés (jamais supprimables depuis la liste).
      if (f.safeQ && !f.safe) f.safe = new Set((await listIds(f.safeQ, 5000, f.labelIds)).map(m => m.id));
      const j = await api('/messages', { cost: 5, query: Object.assign({ maxResults: n || 30, fields: 'messages(id,threadId),nextPageToken' }, f.q ? { q: f.q } : {}, f.labelIds.length ? { labelIds: f.labelIds } : {}, f.token ? { pageToken: f.token } : {}) });
      const fresh = [];
      for (const m of j.messages || []) {
        if (!m || typeof m.id !== 'string') continue;
        let r = f.byThread.get(m.threadId);
        if (r) { if (!r.msgIds.includes(m.id)) r.msgIds.push(m.id); continue; }
        r = { threadId: m.threadId, msgId: m.id, msgIds: [m.id], meta: null, gone: false };
        f.byThread.set(m.threadId, r); f.rows.push(r); fresh.push(r);
      }
      await pool(fresh, 6, async r => { try { r.meta = await msgMeta(r.msgId); } catch (e) { if (e instanceof ApiError && e.status === 404) r.gone = true; else throw e; } });
      f.token = j.nextPageToken || ''; f.done = !f.token; f.loaded = true;
    } finally { f.loading = false; }
  }
  const catOf = row => { const ls = (row && row.meta && row.meta.labels) || []; return CATS.find(c => !c.deletable && lid(c.label) && ls.includes(lid(c.label))) || null; };
  const safeIdsOf = (f, r) => f && f.safe ? r.msgIds.filter(id => f.safe.has(id)) : [];
  const visibleRows = f => f ? f.rows.filter(r => r.meta && !r.gone && !ui.hidden.has(r.threadId)) : [];
  function dropRows(f, threadIds) { if (!f) return; const s = new Set(threadIds); f.rows = f.rows.filter(r => !s.has(r.threadId)); for (const t of s) f.byThread.delete(t); for (const t of s) f.sel.delete(t); }

  async function loadCounts() {
    await Promise.all(CATS.map(async c => {
      const id = lid(c.label); if (!id) { data.counts[c.key] = null; return; }
      try { const j = await api('/labels/' + encodeURIComponent(id), { cost: 1, query: { fields: 'threadsTotal' } }); data.counts[c.key] = j.threadsTotal || 0; } catch (e) { if (e instanceof AuthPending) throw e; data.counts[c.key] = null; }
    }));
  }
  async function loadTodos() {
    const id = lid(FLAG.todo); if (!id) { data.todos = newFeed([], ''); data.todos.loaded = true; data.todos.done = true; return; }
    const f = newFeed([id], 'in:inbox newer_than:30d'); await feedMore(f, 20); data.todos = f;
  }
  async function loadPubs() {
    const ids = CATS.filter(c => c.deletable).map(c => lid(c.label)).filter(Boolean); let n = 0, more = false;
    for (const id of ids) { const l = await listIds(SAFE, 500, [id]); n += l.length; if (l.length >= 500) more = true; }
    data.pubs = { n: n, more: more };
  }
  async function loadTrips() {
    const id = lid(FLAG.train); if (!id) { data.trips = []; return; }
    const msgs = await listIds('in:inbox', 40, [id]);
    const byThread = new Map(); for (const m of msgs) { const a = byThread.get(m.threadId) || []; if (a.length < 2) a.push(m.id); byThread.set(m.threadId, a); }
    const groups = new Map();
    await pool([...byThread.entries()].slice(0, 8), 3, async ([tid, mids]) => {
      const g0 = { msgId: mids[0] };
      for (const mid of mids) {
        let j; try { j = await api('/messages/' + encodeURIComponent(mid), { cost: 60, query: { format: 'full', fields: 'id,payload' } }); } catch (e) { if (e instanceof ApiError && e.status === 404) continue; throw e; }
        const hd = headerMap(j); const b = bodyParts(j.payload); const r = parseTrain(dec2047(hd.subject), b.plain || b.html);
        for (const k in r) if (r[k] && !g0[k]) g0[k] = r[k];
      }
      const key = g0.ref || tid; const g = groups.get(key) || { key: key, threads: [], msgId: g0.msgId, threadId: tid };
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
  function saveCache() {
    store.set('cache', { at: Date.now(), counts: data.counts, todo: data.todos ? visibleRows(data.todos).length : null, trains: data.trips ? data.trips.length : null, pubs: data.pubs });
  }
  async function loadHome(force) {
    if (force) { data.meta.clear(); data.lists = {}; }
    if (!data.labels || force) await loadLabels();
    await Promise.all([loadCounts(), loadTodos(), loadTrips(), loadPubs()]);
    data.loadedAt = Date.now(); saveCache();
  }
  function catFeed(c, reset) {
    if (!reset && data.lists[c.key]) return data.lists[c.key];
    if (!lid(c.label)) { const b = newFeed([], ''); b.blocked = true; b.loaded = true; b.done = true; return (data.lists[c.key] = b); }
    const uq = cleanQuery(ui.catQ[c.key]); const uqq = uq ? '(' + uq + ')' : '';
    return (data.lists[c.key] = newFeed([lid(c.label)], uqq, c.deletable ? [uqq, SAFE].filter(Boolean).join(' ') : ''));
  }

  /* ------------------------------------------------------------------ */
  /* Actions                                                             */
  /* ------------------------------------------------------------------ */
  async function threadModify(ids, add, remove) {
    for (const id of ids) await api('/threads/' + encodeURIComponent(id) + '/modify', { cost: 10, method: 'POST', body: { addLabelIds: add.filter(Boolean), removeLabelIds: remove.filter(Boolean) } });
  }
  function protectedLabelIds() { return [...new Set(PROT_SYS.concat(PROTECTED.map(lid).filter(Boolean), data.userProt || []))]; }
  async function protectedIn(scope) {
    // Liste exacte (par identifiant d'étiquette) des mails protégés dans le périmètre visé.
    // Même requête que pour les candidats : tout candidat portant une étiquette protégée y figure forcément.
    const out = new Set();
    await pool(protectedLabelIds(), 3, async P => { const l = await listIds(scope.q, 20000, (scope.labelIds || []).concat([P]), true); for (const m of l) out.add(m.id); });
    return out;
  }
  let batchTrashOk = true;
  async function trashIds(ids, scope, onTick) {
    ids = [...new Set(ids)];
    if (!ids.length) return { ok: 0, skipped: 0 };
    if ((scope.labelIds || []).some(x => !x)) throw new ApiError(0, 'Catégorie introuvable : rien n’a été supprimé.');
    if (!data.labels) await loadLabels();
    let keep = [];
    if (ids.length <= 3) {
      // Petit nombre : chaque mail est relu et ses étiquettes vérifiées une par une.
      const prot = new Set(protectedLabelIds());
      for (const id of ids) {
        try {
          const j = await api('/messages/' + encodeURIComponent(id), { cost: 20, query: { format: 'minimal', fields: 'id,labelIds' } }); const ls = j.labelIds || [];
          if (!ls.some(l => prot.has(l)) && (scope.labelIds || []).every(l => ls.includes(l))) keep.push(id);
        }
        catch (e) { if (!(e instanceof ApiError && e.status === 404)) throw e; }
      }
    } else {
      // Relecture au dernier moment : le mail doit toujours être dans le périmètre (ex. encore dans Pubs) et passer le filtre,
      // et ne porter aucune étiquette protégée. Un mail déplacé entre-temps (vers Commandes…) est donc gardé.
      const live = new Set((await listIds([scope.q, SAFE].filter(Boolean).join(' '), 20000, scope.labelIds, true)).map(m => m.id));
      const prot = await protectedIn(scope); keep = ids.filter(id => live.has(id) && !prot.has(id));
    }
    let done = 0;
    if (batchTrashOk) {
      for (let i = 0; i < keep.length; i += 500) {
        const chunk = keep.slice(i, i + 500);
        try { await api('/messages/batchModify', { cost: 50, method: 'POST', body: { ids: chunk, addLabelIds: ['TRASH'] } }); done += chunk.length; if (onTick) onTick(done, keep.length); }
        catch (e) { if (e instanceof ApiError && e.status === 400 && i === 0) { batchTrashOk = false; break; } throw e; }
      }
    }
    if (!batchTrashOk) {
      // Repli : mise à la corbeille mail par mail (plus lent, même résultat).
      await pool(keep.slice(done), 3, async id => { try { await api('/messages/' + encodeURIComponent(id) + '/trash', { cost: 20, method: 'POST' }); } catch (e) { if (!(e instanceof ApiError && e.status === 404)) throw e; } done++; if (onTick) onTick(done, keep.length); });
    }
    for (const id of keep) data.meta.delete(id);
    return { ok: keep.length, skipped: ids.length - keep.length };
  }
  async function markRead(m) {
    if (!m || !m.unread) return;
    m.unread = false;
    try { await api('/messages/' + encodeURIComponent(m.id) + '/modify', { cost: 5, method: 'POST', body: { removeLabelIds: ['UNREAD'] } }); } catch (e) { /* sans gravité */ }
  }
  function b64urlUtf8(str) { const bytes = new TextEncoder().encode(str); let bin = ''; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function encHeader(s) { if (/^[\x20-\x7e]*$/.test(s)) return s; const bytes = new TextEncoder().encode(s); let bin = ''; for (const b of bytes) bin += String.fromCharCode(b); return '=?UTF-8?B?' + btoa(bin) + '?='; }
  function baseDomain(emailOrHost) {
    const p = String(emailOrHost || '').split('@').pop().toLowerCase().split('.').filter(Boolean);
    if (p.length >= 3 && p[p.length - 1].length === 2 && /^(co|com|org|gouv|ac|net|asso|nom|edu|gov|ne|or)$/.test(p[p.length - 2])) return p.slice(-3).join('.');
    return p.slice(-2).join('.');
  }
  // Messageries grand public : n'importe qui peut y créer une adresse, donc jamais de désabonnement automatique vers elles.
  const CONSUMER = /^(gmail\.com|googlemail\.com|outlook\.[a-z.]+|hotmail\.[a-z.]+|live\.[a-z.]+|msn\.com|yahoo\.[a-z.]+|ymail\.com|icloud\.com|me\.com|mac\.com|aol\.[a-z.]+|gmx\.[a-z.]+|proton\.me|protonmail\.[a-z.]+|pm\.me|yandex\.[a-z.]+|mail\.ru|orange\.fr|wanadoo\.fr|free\.fr|sfr\.fr|neuf\.fr|laposte\.net|bbox\.fr|numericable\.fr|zoho\.com|tutanota\.[a-z.]+|tuta\.io|tuta\.com|hey\.com|fastmail\.[a-z.]+|yopmail\.[a-z.]+|mail\.com|email\.com|web\.de|t-online\.de|posteo\.[a-z.]+|duck\.com|mailbox\.org|aim\.com|rocketmail\.com|qq\.com|163\.com|naver\.com)$/;
  function parseUnsub(v, fromEmail) {
    const links = [...String(v || '').slice(0, 2000).matchAll(/<([^<>]{1,1000})>/g)].map(m => m[1].trim());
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
      await api('/messages/send', { cost: 100, method: 'POST', body: { raw: b64urlUtf8(raw) }, noRetry: true });
      return { kind: 'ok', text: 'Désabonné (demande envoyée)', href: '' };
    }
    if (u.web) return { kind: 'link', text: 'Termine sur le site :', href: u.web };
    return { kind: 'none', text: 'Pas de lien de désabonnement', href: '' };
  }

  /* Action différée avec « Annuler » : rien ne part vers Gmail avant la fin du délai. */
  let pend = null;
  function deferAction(p) {
    if (pend) flushPending();
    pend = p; for (const t of p.hide) ui.hidden.add(t); render();
    toast(p.label, { btn: 'Annuler', ms: 4500, onBtn: () => { if (pend !== p) return; clearTimeout(p.timer); pend = null; for (const t of p.hide) ui.hidden.delete(t); render(); } });
    p.timer = setTimeout(flushPending, 4600);
  }
  async function flushPending() {
    const p = pend; if (!p) return; pend = null; clearTimeout(p.timer);
    if ($('toastText').textContent === p.label) hideToast();
    try { await p.commit(); }
    catch (e) { if (e instanceof AuthPending) return; toast(errText(e)); }
    for (const t of p.hide) ui.hidden.delete(t);
    saveCache(); render();
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden && pend) flushPending(); });

  // Petit menu « Ranger dans… » (catégories utiles seulement) quand un mail traité n'a pas encore de catégorie.
  function pickCategory(title) {
    return new Promise(resolve => {
      const opts = CATS.filter(c => !c.deletable && lid(c.label));
      let box = null;
      const done = v => { if (box) box.remove(); resolve(v); };
      box = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', onclick: e => { if (e.target === box) done(null); } },
        h('div', { class: 'sheet-card' }, h('p', { class: 'sheet-title', text: title }), h('p', { class: 'sheet-text', text: 'Il sortira de la boîte de réception et restera rangé dans ce libellé Gmail.' }),
          opts.map(c => h('button', { class: 'sheet-btn', type: 'button', onclick: () => done(c) }, c.emo + ' ' + c.name)),
          h('button', { class: 'sheet-btn danger', type: 'button', onclick: () => done(null) }, 'Annuler')));
      document.body.append(box);
    });
  }
  async function actDone(row) {
    // « Traité » : retire le drapeau, marque comme lu et sort le mail de la boîte de réception.
    // Il reste rangé dans sa catégorie (libellé Gmail), comme un « Déplacer vers » dans Gmail.
    const labels = (row.meta && row.meta.labels) || [];
    let cat = catOf(row); void labels;
    if (!cat) { cat = await pickCategory('Ranger ce mail dans…'); if (!cat) return; }
    const legacy = lid('Tri/Infos');
    deferAction({
      hide: [row.threadId], label: 'Traité · rangé dans ' + cat.name,
      commit: async () => {
        await threadModify([row.threadId], [lid(cat.label)], [lid(FLAG.todo), 'INBOX', 'UNREAD', legacy].filter(Boolean));
        dropRows(data.todos, [row.threadId]); delete data.lists[cat.key]; updateBadge();
        try { await loadCounts(); } catch (e) { /* compteurs mis à jour au prochain chargement */ }
      }
    });
  }
  async function actMove(from, to, row) {
    const f = data.lists[from.key];
    try {
      await threadModify([row.threadId], [lid(to.label)], [lid(from.label)]);
      dropRows(f, [row.threadId]); delete data.lists[to.key];
      if (data.counts[from.key]) data.counts[from.key]--; if (data.counts[to.key] != null) data.counts[to.key]++;
      toast('Déplacé dans ' + to.name + '.'); saveCache();
    } catch (e) { if (!(e instanceof AuthPending)) toast(errText(e)); }
    render();
  }
  function actTrash(c, row) {
    const f = data.lists[c.key];
    deferAction({
      hide: [row.threadId], label: 'Mis à la corbeille',
      commit: async () => {
        const ids = safeIdsOf(f, row); if (!ids.length) { toast('Mail protégé : il ne peut pas être supprimé ici.'); return; }
        const r = await trashIds(ids, { labelIds: [lid(c.label)], q: '' });
        dropRows(f, [row.threadId]); dropRows(data.search && data.search.feed, [row.threadId]);
        if (data.counts[c.key]) data.counts[c.key]--;
        if (data.pubs && r.ok) data.pubs.n = Math.max(0, data.pubs.n - r.ok);
        if (r.skipped) toast('Mail protégé (billet, commande, important…) : gardé.');
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Vues                                                                */
  /* ------------------------------------------------------------------ */
  const view = { tab: 'home', cat: null, busy: false, loading: false, err: '' };
  const ui = { trip: {}, hidden: new Set(), catQ: {}, homeQ: '', reader: null, progress: null,
    clean: { months: 3, sel: new Set(), open: new Set(), status: store.get('done', {}), kept: new Set(store.get('kept', [])) } };
  const app = () => $('app');
  function mount(...nodes) { app().replaceChildren(...nodes); }
  function setTab(tab) {
    if (pend) flushPending();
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
  let thr = 0; function throttle() { if (!thr) thr = requestAnimationFrame(() => { thr = 0; render(); }); }
  async function guard(fn) {
    try { await fn(); } catch (e) { if (e instanceof AuthPending) return; view.err = errText(e); }
    view.loading = false; render();
  }

  // Petits éléments
  function avatar(m) {
    const k = String((m && (m.email || m.from)) || '?'); let x = 0; for (let i = 0; i < k.length; i++) x = (x * 31 + k.charCodeAt(i)) >>> 0;
    const ch = (String((m && m.from) || '?').match(/\p{L}|\p{N}/u) || ['?'])[0].toUpperCase();
    return h('span', { class: 'avatar av' + (x % 8), 'aria-hidden': 'true', text: ch });
  }
  function glassBtn(label, ic, fn, dis) { return h('button', { class: 'glass', type: 'button', 'aria-label': label, disabled: dis, onclick: fn }, icon(ic)); }
  function searchBar(value, placeholder, onSubmit, onClear) {
    const input = h('input', { type: 'search', placeholder: placeholder, value: value || '', enterkeyhint: 'search', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': placeholder, maxlength: '200' });
    const form = h('form', { class: 'search', role: 'search', onsubmit: e => { e.preventDefault(); input.blur(); onSubmit(cleanQuery(input.value)); } }, icon('search'), input,
      value ? h('button', { type: 'button', onclick: onClear }, 'Effacer') : null);
    return form;
  }
  function progressBar(p) { const i = h('i'); i.style.width = Math.round(p.done / Math.max(1, p.total) * 100) + '%'; return h('div', null, h('div', { class: 'progress' }, i), h('p', { class: 'note', text: p.label })); }
  function emptyCard(t) { return h('div', { class: 'card' }, h('div', { class: 'empty', text: t })); }

  /* Ligne de mail, avec glissement vers la gauche pour l'action principale */
  function mailRow(row, o) {
    const m = row.meta; const opt = o || {};
    if (opt.locked) { opt.selecting = false; opt.swipe = null; }
    const lead = opt.selecting
      ? h('button', { class: 'check' + (opt.selected ? ' on' : ''), type: 'button', 'aria-pressed': opt.selected ? 'true' : 'false', 'aria-label': 'Sélectionner', onclick: opt.onToggle }, opt.selected ? icon('check') : null)
      : avatar(m);
    const body = h('button', { class: 'mbody', type: 'button', onclick: opt.selecting ? opt.onToggle : () => openReader(row, opt.ctx || {}) },
      h('span', { class: 'mtop' }, h('span', { class: 'mfrom', text: m.from }), h('span', { class: 'mwhen', text: (opt.locked ? '🔒 ' : '') + whenFmt(m.when) })),
      h('span', { class: 'msubj', text: m.subject }),
      opt.chip ? h('span', { class: 'catchip c-' + opt.chip.key, text: opt.chip.emo + ' ' + opt.chip.name }) : null);
    const fg = h('div', { class: 'srow-fg' + (m.unread ? ' unread' : '') }, lead, body);
    const wrap = h('div', { class: 'srow item' }, opt.swipe && !opt.selecting ? h('div', { class: 'srow-bg ' + opt.swipe.kind, 'aria-hidden': 'true', text: opt.swipe.label }) : null, fg);
    if (opt.swipe && !opt.selecting) attachSwipe(wrap, fg, opt.swipe.run);
    return wrap;
  }
  function attachSwipe(wrap, fg, run) {
    let x0 = 0, y0 = 0, dx = 0, mode = '', pid = null, moved = false;
    fg.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' && e.button !== 0) return; x0 = e.clientX; y0 = e.clientY; dx = 0; mode = ''; pid = e.pointerId; moved = false; });
    fg.addEventListener('pointermove', e => {
      if (pid !== e.pointerId) return;
      const ddx = e.clientX - x0, ddy = e.clientY - y0;
      if (!mode) { if (Math.abs(ddx) > 10 && Math.abs(ddx) > Math.abs(ddy) * 1.3) { mode = 'h'; wrap.classList.add('dragging'); try { fg.setPointerCapture(pid); } catch (err) { /* rien */ } } else if (Math.abs(ddy) > 10) { mode = 'v'; } }
      if (mode === 'h') { dx = Math.min(0, ddx); moved = true; fg.style.transform = 'translateX(' + dx + 'px)'; }
    });
    const end = e => {
      if (pid !== e.pointerId) return; pid = null; wrap.classList.remove('dragging');
      if (mode === 'h' && dx < -Math.min(110, wrap.offsetWidth * 0.33)) { fg.style.transform = 'translateX(-110%)'; setTimeout(run, 180); }
      else fg.style.transform = '';
      mode = '';
    };
    fg.addEventListener('pointerup', end); fg.addEventListener('pointercancel', end);
    fg.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  }

  /* Pastille rouge sur l'icône de l'appli = nombre de mails « À traiter », mise à jour au fil des « Traité ». */
  let lastBadge = -1;
  function updateBadge() {
    if (!data.todos || !data.todos.loaded) return;
    const n = visibleRows(data.todos).length; if (n === lastBadge) return; lastBadge = n;
    try { const p = n ? navigator.setAppBadge && navigator.setAppBadge(n) : navigator.clearAppBadge && navigator.clearAppBadge(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* pastille non gérée par ce navigateur */ }
  }

  /* --- Accueil --- */
  function renderHome() {
    updateBadge();
    const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    const c0 = cache || {};
    const nTodo = data.todos ? visibleRows(data.todos).length : c0.todo;
    const nTrain = data.trips ? data.trips.filter(g => !(ui.trip[g.key] || {}).done).length : c0.trains;
    const pubs = data.pubs || c0.pubs;
    const chips = [];
    if (nTrain) chips.push(h('span', { class: 'chip', text: '🚆 ' + plural(nTrain, 'train') + ' à confirmer' }));
    if (nTodo != null) chips.push(h('span', { class: 'chip', text: '📌 ' + fmt(nTodo) + ' à traiter' }));
    if (pubs) chips.push(h('span', { class: 'chip', text: '🗑️ ' + fmt(pubs.n) + (pubs.more ? '+' : '') + ' pub' + (pubs.n > 1 ? 's' : '') + ' à supprimer' }));
    const nodes = [h('div', { class: 'hero' },
      h('div', { class: 'row1' }, h('span', { class: 'date', text: today.charAt(0).toUpperCase() + today.slice(1) }), glassBtn('Actualiser', 'refresh', refresh, view.loading || view.busy)),
      h('h1', { text: 'Salut' + (NAME ? ' ' + NAME : '') + ' 👋' }),
      h('div', { class: 'sum' }, chips.length ? chips : h('span', { class: 'chip', text: view.loading ? 'Chargement…' : 'Tout est calme' })))];
    nodes.push(searchBar(ui.homeQ, 'Rechercher dans tes mails', q => { ui.homeQ = q; if (!q) { data.search = null; render(); return; } data.search = { q: q, feed: newFeed([], q) }; view.err = ''; render(); guard(() => feedMore(data.search.feed, 20)); }, () => { ui.homeQ = ''; data.search = null; render(); }));
    if (view.err) nodes.push(h('p', { class: 'err', text: view.err }));
    if (data.search) { nodes.push(...searchResults(data.search)); return mount(...nodes); }

    // Trains
    for (const g of data.trips || []) {
      const st = ui.trip[g.key] || {};
      if (st.done) continue;
      const hot = g.deadline && g.deadline - Date.now() < 26 * 36e5;
      nodes.push(h('div', { class: 'trip' + (hot ? ' hot' : '') },
        h('div', { class: 'k' }, '🚆 Train à confirmer'),
        h('div', { class: 'route', text: (station(g.from) || 'Départ ?') + ' → ' + (station(g.to) || 'Arrivée ?') }),
        h('div', { class: 'meta', text: [g.day ? dFmt.format(g.day) : 'Date à vérifier', g.dep ? g.dep + (g.arr ? ' – ' + g.arr : '') : '', g.ref ? 'réf. ' + g.ref : ''].filter(Boolean).join(' · ') }),
        h('div', { class: 'dl', text: g.deadline ? 'Avant ' + dFmt.format(g.deadline) + ' ' + g.deadline.getHours() + 'h · ' + leftFmt(g.deadline) : 'Échéance à vérifier dans le mail' }),
        h('div', { class: 'acts' },
          h('button', { class: 'btn primary', type: 'button', disabled: st.work, onclick: () => tripDone(g, 'confirmé') }, st.work ? '…' : 'C’est confirmé'),
          h('button', { class: 'btn', type: 'button', onclick: () => openReader({ msgId: g.msgId, threadId: g.threadId, meta: null }, {}) }, 'Voir le mail'),
          h('button', { class: 'btn ghost', type: 'button', disabled: st.work, onclick: () => tripDone(g, 'annulé') }, 'Annulé')),
        st.err ? h('p', { class: 'err', text: st.err }) : null));
    }

    // À traiter
    const todos = visibleRows(data.todos);
    nodes.push(h('h2', null, 'À traiter', todos.length ? h('small', { text: fmt(todos.length) }) : null));
    if (!data.todos) nodes.push(emptyCard('Chargement…'));
    else if (!todos.length) nodes.push(emptyCard('Rien à traiter 🎉'));
    else {
      nodes.push(h('div', { class: 'card list' }, todos.map(r => { const c = catOf(r); return mailRow(r, { chip: c, swipe: { kind: 'ok', label: c ? 'Traité → ' + c.name : 'Traité ✓', run: () => actDone(r) }, ctx: { done: true } }); })));
      nodes.push(h('p', { class: 'hint', text: 'Glisse un mail vers la gauche quand c’est traité : il sort de la boîte de réception et reste rangé dans son libellé Gmail.' }));
    }

    // Catégories
    nodes.push(h('h2', { text: 'Catégories' }));
    const counts = Object.keys(data.counts).length ? data.counts : (c0.counts || {});
    nodes.push(h('div', { class: 'tiles' }, CATS.map(c => h('button', { class: 'tile c-' + c.key, type: 'button', onclick: () => openCat(c) },
      h('span', { class: 'emo', 'aria-hidden': 'true', text: c.emo }),
      h('span', null, h('b', { text: c.name }), h('span', { class: 'n', text: counts[c.key] == null ? '–' : fmt(counts[c.key]) }))))));
    nodes.push(h('p', { class: 'note', text: 'Tes mails sont triés automatiquement 3 fois par jour (8h12, 14h12, 18h12). Rien n’est supprimé sans ton geste.' }));
    mount(...nodes);
  }
  function searchResults(s) {
    const rows = visibleRows(s.feed);
    const out = [h('h2', null, 'Résultats', h('small', { text: s.feed.loaded ? fmt(rows.length) + (s.feed.done ? '' : '+') : '' }))];
    if (!s.feed.loaded) out.push(emptyCard('Recherche…'));
    else if (!rows.length) out.push(emptyCard('Aucun mail trouvé.'));
    else out.push(h('div', { class: 'card list' }, rows.map(r => mailRow(r, {})),
      !s.feed.done ? h('button', { class: 'more', type: 'button', disabled: s.feed.loading, onclick: () => { guard(() => feedMore(s.feed, 20)); render(); } }, s.feed.loading ? 'Chargement…' : 'Afficher plus') : null));
    return out;
  }
  function refresh() {
    if (view.busy) return Promise.resolve();
    if (pend) flushPending();
    view.err = '';
    if (view.tab === 'home' && view.cat) { const c = CATS.find(x => x.key === view.cat); catFeed(c, true); view.loading = true; render(); return guard(async () => { await feedMore(data.lists[c.key], 20); await loadCounts(); saveCache(); }); }
    if (view.tab === 'home' && data.search) { data.search.feed = newFeed([], data.search.q); render(); return guard(() => feedMore(data.search.feed, 20)); }
    if (view.tab === 'home') { view.loading = true; render(); return guard(() => loadHome(true)); }
    render(); return Promise.resolve();
  }
  async function tripDone(g, word) {
    ui.trip[g.key] = { work: true }; render();
    try {
      await threadModify(g.threads, [lid(CATS.find(c => c.key === 'billets').label)], [lid(FLAG.train)]); ui.trip[g.key] = { done: word }; toast('Noté : plus de rappel pour ce train.');
      const dk = store.get('devkey', '');
      if (RELAY && store.get('push', false) && dk) relayCall('/train-done', { auth: dk, body: { keys: [g.ref, g.key].filter(x => typeof x === 'string' && x), threads: g.threads } }).catch(() => {});
    }
    catch (e) { if (e instanceof AuthPending) return; ui.trip[g.key] = { err: errText(e) }; }
    saveCache(); render();
  }

  /* --- Catégorie --- */
  function openCat(c) {
    if (pend) flushPending();
    view.cat = c.key; view.err = ''; render(); window.scrollTo(0, 0);
    let f = catFeed(c, false);
    if (f.loaded && Date.now() - f.at > 120000) { f = catFeed(c, true); render(); }
    if (!f.loaded && lid(c.label)) guard(() => feedMore(f, 20));
  }
  // Retour sur l'appli après un moment : on recharge (le tri automatique a pu ranger des mails entre-temps).
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !auth.token || view.busy || view.loading || ui.reader || !$('sheet').hidden) return;
    if (Date.now() - (data.loadedAt || 0) < 120000) return;
    if (view.tab === 'home' && !data.search) refresh();
    else { data.loadedAt = Date.now(); guard(async () => { await loadCounts(); saveCache(); }); }
  });
  function renderCat(c) {
    const f = data.lists[c.key];
    const nodes = [h('div', { class: 'cathero c-' + c.key },
      h('div', { class: 'row1' }, h('button', { class: 'back', type: 'button', onclick: () => { if (pend) flushPending(); view.cat = null; render(); window.scrollTo(0, 0); } }, icon('back'), 'Accueil'), glassBtn('Actualiser', 'refresh', refresh, view.loading || view.busy)),
      h('h1', null, h('span', { 'aria-hidden': 'true', text: c.emo }), c.name),
      h('p', { text: c.desc }))];
    if (!lid(c.label)) { nodes.push(h('div', { class: 'info', text: 'Cette catégorie sera remplie au prochain tri automatique.' })); return mount(...nodes); }
    nodes.push(searchBar(ui.catQ[c.key], 'Rechercher dans ' + c.name, q => { ui.catQ[c.key] = q; const nf = catFeed(c, true); render(); guard(() => feedMore(nf, 20)); }, () => { ui.catQ[c.key] = ''; const nf = catFeed(c, true); render(); guard(() => feedMore(nf, 20)); }));
    if (view.err) nodes.push(h('p', { class: 'err', text: view.err }));
    if (!f || !f.loaded) { nodes.push(h('div', { class: 'spacer' }), emptyCard('Chargement…')); return mount(...nodes); }
    const rows = visibleRows(f);
    if (c.deletable) {
      const nl = rows.filter(r => !safeIdsOf(f, r).length).length;
      nodes.push(h('div', { class: 'toolbar' }, h('span', { text: rows.length ? fmt(rows.length) + (f.done ? '' : '+') + ' mails' + (nl ? ' · ' + fmt(nl) + ' protégé' + (nl > 1 ? 's' : '') + ' 🔒' : '') : '' }),
        rows.length ? h('button', { class: 'link', type: 'button', disabled: view.busy, onclick: () => { f.selecting = !f.selecting; f.sel.clear(); render(); } }, f.selecting ? 'Terminer' : 'Sélectionner') : null));
    } else nodes.push(h('div', { class: 'toolbar' }, h('span', { text: rows.length ? fmt(rows.length) + (f.done ? '' : '+') + ' mails' : '' })));
    const list = rows.map(r => {
      if (!c.deletable) return mailRow(r, {});
      if (!safeIdsOf(f, r).length) return mailRow(r, { locked: true, ctx: { cat: c, locked: true } });
      const on = f.sel.has(r.threadId);
      return mailRow(r, { selecting: f.selecting, selected: on, onToggle: () => { on ? f.sel.delete(r.threadId) : f.sel.add(r.threadId); render(); }, swipe: { kind: 'del', label: 'Corbeille', run: () => actTrash(c, r) }, ctx: { cat: c } });
    });
    const nLocked = c.deletable ? rows.filter(r => !safeIdsOf(f, r).length).length : 0;
    nodes.push(rows.length || !f.done
      ? h('div', { class: 'card list' }, list.length ? list : h('div', { class: 'empty', text: 'Rien de plus ici.' }),
        !f.done ? h('button', { class: 'more', type: 'button', disabled: f.loading, onclick: () => { guard(() => feedMore(f, 20)); render(); } }, f.loading ? 'Chargement…' : 'Afficher plus') : null)
      : emptyCard(c.deletable ? 'Aucune pub à supprimer 🎉' : 'Rien ici pour l’instant.'));
    if (c.deletable) {
      if (rows.length && !f.selecting) nodes.push(h('p', { class: 'hint', text: 'Glisse un mail vers la gauche pour le mettre à la corbeille (tu peux annuler).' + (nLocked ? ' 🔒 = protégé, jamais supprimé. Ouvre un mail pour le déplacer vers ' + (c.key === 'pubs' ? 'Promotions' : 'Pubs') + '.' : ' Ouvre un mail pour le déplacer vers ' + (c.key === 'pubs' ? 'Promotions' : 'Pubs') + '.') }));
      const bulk = c.key === 'pubs'
        ? h('button', { class: 'btn danger', type: 'button', disabled: view.busy, onclick: () => bulkDelete(c, '', 'toutes les pubs') }, 'Supprimer toutes les pubs')
        : h('button', { class: 'btn danger', type: 'button', disabled: view.busy, onclick: () => bulkDelete(c, 'older_than:30d', 'les promos de plus d’un mois') }, 'Supprimer les promos de plus d’un mois');
      nodes.push(h('div', { class: 'acts' }, bulk));
      if (ui.progress && ui.progress.cat === c.key) nodes.push(progressBar(ui.progress));
      nodes.push(h('p', { class: 'note', text: 'Jamais supprimés : billets, réservations, commandes, colis, factures, paiements, mails avec pièce jointe, étoile, marqués importants ou rangés dans « Notifications » par Gmail. Tout passe par la corbeille Gmail (30 jours pour récupérer).' }));
      if (f.selecting && f.sel.size) {
        const n = f.sel.size;
        nodes.push(h('div', { class: 'spacer' }), h('div', { class: 'selbar' }, h('span', { class: 'lbl', text: plural(n, 'mail') + ' sélectionné' + (n > 1 ? 's' : '') }),
          h('div', { class: 'btns' },
            h('button', { class: 'btn', type: 'button', disabled: view.busy, onclick: () => { const ok = rows.filter(r => safeIdsOf(f, r).length); const all = ok.every(r => f.sel.has(r.threadId)); if (all) f.sel.clear(); else ok.forEach(r => f.sel.add(r.threadId)); render(); } }, 'Tout'),
            h('button', { class: 'btn danger', type: 'button', disabled: view.busy, onclick: () => deleteSelected(c) }, 'Corbeille'))));
      }
    }
    mount(...nodes);
  }
  async function deleteSelected(c) {
    const f = data.lists[c.key]; const rows = f.rows.filter(r => f.sel.has(r.threadId) && safeIdsOf(f, r).length); if (!rows.length) return;
    const ids = rows.flatMap(r => safeIdsOf(f, r));
    if (!(await confirmSheet('Mettre ' + plural(rows.length, 'mail') + ' à la corbeille ?', 'Récupérables 30 jours dans la corbeille Gmail. Les mails protégés (billets, commandes, importants…) sont ignorés.', 'Mettre à la corbeille'))) return;
    if (!ensureTime(3)) return;
    await runTrash(c, ids, rows.map(r => r.threadId));
  }
  async function bulkDelete(c, extra, what) {
    if (pend) flushPending();
    view.busy = true; ui.progress = { cat: c.key, done: 0, total: 1, label: 'Recherche…' }; render();
    let ids = [];
    try { ids = (await listIds(SAFE + (extra ? ' ' + extra : ''), 5000, [lid(c.label)])).map(m => m.id); }
    catch (e) { view.busy = false; ui.progress = null; if (!(e instanceof AuthPending)) toast(errText(e)); render(); return; }
    view.busy = false; ui.progress = null; render();
    if (!ids.length) { toast('Rien à supprimer.'); return; }
    if (!(await confirmSheet('Supprimer ' + what + ' (' + fmt(ids.length) + ') ?', 'Seuls les mails qui passent le filet de sécurité sont concernés. Récupérables 30 jours dans la corbeille Gmail.', 'Mettre à la corbeille'))) return;
    if (!ensureTime(5)) return;
    await runTrash(c, ids, null);
  }
  async function runTrash(c, ids, threadIds) {
    view.busy = true; ui.progress = { cat: c.key, done: 0, total: ids.length, label: 'Vérification des mails protégés…' }; render();
    let res = null;
    try { res = await trashIds(ids, { labelIds: [lid(c.label)], q: '' }, (d, t) => { ui.progress.total = t; ui.progress.done = d; ui.progress.label = 'Corbeille : ' + fmt(d) + ' / ' + fmt(t); throttle(); }); }
    catch (e) { if (e instanceof AuthPending) return; toast(errText(e)); }
    view.busy = false; ui.progress = null;
    if (res) toast(plural(res.ok, 'mail') + ' à la corbeille' + (res.skipped ? ', ' + plural(res.skipped, 'protégé') + ' gardé' + (res.skipped > 1 ? 's' : '') : '') + '.');
    const f = catFeed(c, true); f.selecting = false; render();
    guard(async () => { await feedMore(f, 20); await Promise.all([loadCounts(), loadPubs()]); saveCache(); });
  }

  /* --- Archivage des vieux mails (retire seulement « Boîte de réception », rien n'est supprimé) --- */
  const ARCH_Q = 'in:inbox older_than:1y -is:starred';
  const ARCH_MAX = 60000;
  const arch = { msg: '', last: null };
  async function archiveOld() {
    if (view.busy) return;
    if (pend) flushPending();
    if (!data.labels) await loadLabels();
    view.busy = true; arch.msg = 'Je compte les mails de plus d’un an…'; render();
    let ids = [], more = false;
    try {
      const all = await listIds(ARCH_Q, ARCH_MAX + 1); more = all.length > ARCH_MAX;
      // Contrôle exact par identifiant : les mails étoilés ou suivis par l'appli (À traiter, train) restent dans la boîte.
      const keep = new Set();
      for (const P of ['STARRED', lid(FLAG.todo), lid(FLAG.train)].filter(Boolean)) for (const m of await listIds(ARCH_Q.replace(' -is:starred', ''), ARCH_MAX, [P])) keep.add(m.id);
      ids = all.slice(0, ARCH_MAX).map(m => m.id).filter(id => !keep.has(id));
    } catch (e) { view.busy = false; arch.msg = ''; if (!(e instanceof AuthPending)) toast(errText(e)); render(); return; }
    view.busy = false; arch.msg = ''; render();
    if (!ids.length) { toast('Aucun mail de plus d’un an dans ta boîte de réception.'); return; }
    if (!(await confirmSheet('Archiver ' + plural(ids.length, 'mail') + ' de plus d’un an ?',
      'Ils sortent seulement de la boîte de réception : rien n’est supprimé. Tu les retrouves dans « Tous les messages », dans leurs libellés et avec la recherche Gmail. Les mails avec une étoile restent.' + (more ? ' Il en restera : relance ensuite pour finir.' : ''),
      'Archiver'))) return;
    if (!ensureTime(5)) return;
    const done = await runArchive(ids, true);
    if (done) arch.last = ids.slice(0, done);
    if (done && done === ids.length) toast(plural(done, 'mail') + ' archivé' + (done > 1 ? 's' : '') + '.', { btn: 'Annuler', onBtn: undoArchive, ms: 10000 });
    render();
  }
  async function undoArchive() {
    if (view.busy || !arch.last) return;
    if (!ensureTime(5)) return;
    const ids = arch.last; const done = await runArchive(ids, false);
    if (done === ids.length) arch.last = null; else if (done) arch.last = ids.slice(done);
    if (done) toast(plural(done, 'mail') + ' remis dans la boîte de réception.');
    render();
  }
  async function runArchive(ids, out) {
    view.busy = true; let done = 0;
    const tick = () => { arch.msg = (out ? 'Archivage : ' : 'Retour dans la boîte : ') + fmt(done) + ' / ' + fmt(ids.length); throttle(); };
    tick();
    try {
      for (let i = 0; i < ids.length; i += 1000) {
        const chunk = ids.slice(i, i + 1000);
        await api('/messages/batchModify', { cost: 50, method: 'POST', body: out ? { ids: chunk, removeLabelIds: ['INBOX'] } : { ids: chunk, addLabelIds: ['INBOX'] } });
        done += chunk.length; tick();
      }
    } catch (e) { if (!(e instanceof AuthPending)) toast(errText(e) + (done ? ' (' + fmt(done) + ' déjà faits)' : '')); }
    view.busy = false; arch.msg = '';
    return done;
  }

  /* --- Lecture d'un mail dans l'appli --- */
  function closeReader() {
    const R = $('reader'); if (!R) return;
    R.hidden = true; R.replaceChildren(); document.body.classList.remove('noscroll'); ui.reader = null;
  }
  function openGmail(threadId) {
    // L'appli Gmail sur iPhone s'ouvre sur la boîte de réception (Google ne permet pas d'ouvrir un mail précis).
    location.href = 'googlegmail://';
    setTimeout(() => { if (!document.hidden && threadId) window.open('https://mail.google.com/mail/' + (auth.email ? '?authuser=' + encodeURIComponent(auth.email) : 'u/0/') + '#all/' + encodeURIComponent(threadId), '_blank', 'noopener,noreferrer'); }, 1500);
  }
  async function openReader(row, ctx) {
    if (pend) flushPending();
    const R = $('reader'); const token = {}; ui.reader = token;
    document.body.classList.add('noscroll'); R.hidden = false;
    const draw = (m, bodyNode, extra) => {
      const acts = [h('button', { class: 'btn primary', type: 'button', onclick: () => openGmail(row.threadId) }, icon('mail'), 'Ouvrir l’appli Gmail')];
      if (ctx.done) { const c = catOf(row); acts.push(h('button', { class: 'btn', type: 'button', onclick: () => { closeReader(); actDone(row); } }, icon('check'), c ? 'Traité → ' + c.name : 'Traité')); }
      if (ctx.cat && !ctx.locked) acts.push(h('button', { class: 'btn danger', type: 'button', onclick: () => { closeReader(); actTrash(ctx.cat, row); } }, icon('trash'), 'Corbeille'));
      const other = ctx.cat && CATS.find(x => x.key === (ctx.cat.key === 'pubs' ? 'promos' : ctx.cat.key === 'promos' ? 'pubs' : ''));
      if (other && lid(other.label)) acts.push(h('button', { class: 'btn', type: 'button', onclick: () => { closeReader(); actMove(ctx.cat, other, row); } }, '→ ' + other.name));
      if (ctx.locked) acts.push(h('span', { class: 'lockinfo', text: '🔒 Protégé : jamais supprimé (pièce jointe, étoile, important, ou mot comme « commande » ou « billet »).' }));
      R.replaceChildren(h('div', { class: 'in' },
        h('div', { class: 'top' }, h('button', { class: 'back dark', type: 'button', onclick: () => { closeReader(); render(); } }, icon('back'), 'Retour')),
        h('h1', { text: m ? m.subject : '…' }),
        m ? h('div', { class: 'who' }, avatar(m), h('div', null, h('b', { text: m.from }), h('small', { text: (m.email || '') + (m.when ? ' · ' + fullFmt.format(new Date(m.when)) : '') }))) : null,
        h('div', { class: 'acts' }, acts),
        extra || null,
        bodyNode));
    };
    draw(row.meta, h('div', { class: 'body', text: 'Chargement…' }));
    R.scrollTop = 0; const back = R.querySelector('.back'); if (back) back.focus();
    try {
      const j = await api('/messages/' + encodeURIComponent(row.msgId), { cost: 60, query: { format: 'full', fields: 'id,threadId,internalDate,labelIds,payload' } });
      if (ui.reader !== token) return;
      const hd = headerMap(j); const f = parseFrom(hd.from);
      const m = row.meta || { id: row.msgId, threadId: j.threadId, subject: dec2047(hd.subject || '(sans objet)').slice(0, 200), from: f.name, email: f.email, when: +j.internalDate || 0, unread: (j.labelIds || []).includes('UNREAD'), labels: (j.labelIds || []).filter(x => typeof x === 'string').slice(0, 50) };
      if (!row.meta) row.meta = m;
      const b = bodyParts(j.payload);
      const segs = b.html ? htmlSegments(b.html) : textSegments(b.plain);
      const body = h('div', { class: 'body' }, segs.length ? segs.map(s => s.link ? [h('a', { href: s.link }, s.t), h('span', { class: 'host', text: ' ↗ ' + hostOf(s.link) })] : s.t) : 'Ce mail ne contient pas de texte lisible.');
      const notes = [];
      if (b.files) notes.push('📎 ' + plural(b.files, 'pièce jointe', 'pièces jointes') + ' : ouvre le mail dans Gmail pour les voir.');
      if (b.html) notes.push('Images masquées pour ta sécurité.');
      draw(m, body, notes.length ? h('p', { class: 'note', text: notes.join(' ') }) : null);
      markRead(m).then(() => { if (!ui.reader) render(); });
    } catch (e) {
      if (e instanceof AuthPending || ui.reader !== token) return;
      draw(row.meta, h('div', { class: 'body' }, errText(e)));
    }
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.reader) { closeReader(); render(); } });

  /* --- Nettoyer --- */
  function pickUncovered(sc, n) {
    const out = [], th = new Set();
    for (const m of sc.pool) { if (out.length >= n) break; if (sc.covered.has(m.id) || sc.triedThreads.has(m.threadId) || th.has(m.threadId)) continue; th.add(m.threadId); out.push(m); }
    return out;
  }
  async function analyse(sc, budget) {
    let used = 0; const cl = ui.progress;
    while (used < budget) {
      const wave = pickUncovered(sc, Math.min(12, budget - used)); if (!wave.length) break;
      used += wave.length; const fresh = [];
      await pool(wave, 6, async x => {
        sc.triedThreads.add(x.threadId);
        let m; try { m = await msgMeta(x.id); } catch (e) { if (e instanceof ApiError && e.status === 404) return; throw e; }
        sc.covered.add(x.id); if (!m.email) return;
        let s = sc.senders.get(m.email);
        if (!s) { s = { email: m.email, name: m.from, unsub: '', latest: 0, subjects: [], count: 0, more: false, sample: [] }; sc.senders.set(m.email, s); fresh.push(s); }
        if (s.subjects.length < 6) s.subjects.push(m.subject);
        if (m.when >= s.latest) { s.latest = m.when; if (m.unsub) s.unsub = m.unsub; s.name = m.from; } else if (!s.unsub && m.unsub) s.unsub = m.unsub;
      });
      await pool(fresh, 4, async s => {
        const ids = await listIds('from:' + s.email + ' ' + sc.q, 1000);
        s.count = Math.max(1, ids.length); s.more = ids.length >= 1000; s.sample = ids.slice(0, 6).map(x => x.id);
        for (const x of ids) sc.covered.add(x.id);
      });
      if (cl) { cl.done = Math.min(sc.total, sc.covered.size); cl.total = sc.total; cl.label = 'Analyse : ' + fmt(cl.done) + ' / ' + fmt(sc.total) + ' pubs classées par expéditeur'; throttle(); }
    }
  }
  async function scan(more) {
    const cl = ui.clean; view.busy = true; if (!more) { cl.sel.clear(); cl.open.clear(); }
    ui.progress = { cat: 'clean', done: 0, total: 1, label: more ? 'Analyse…' : 'Recherche des pubs…' }; render();
    try {
      if (!more) {
        const q = PROMO + ' newer_than:' + cl.months + 'm -in:sent';
        const all = await listIds(q, 3000);
        data.scan = { at: Date.now(), months: cl.months, q: q, total: all.length, pool: all, covered: new Set(), triedThreads: new Set(), senders: new Map() };
      }
      await analyse(data.scan, 60);
    } catch (e) { if (!(e instanceof AuthPending)) toast(errText(e)); else return; }
    view.busy = false; ui.progress = null; render();
  }
  async function showExamples(s) {
    const cl = ui.clean; if (cl.open.has(s.email)) { cl.open.delete(s.email); render(); return; }
    cl.open.add(s.email); render();
    if (s.subjects.length >= 4 || s.loadedEx) return;
    s.loadedEx = true;
    try { await pool(s.sample.slice(0, 4), 2, async id => { const m = await msgMeta(id); if (!s.subjects.includes(m.subject) && s.subjects.length < 6) s.subjects.push(m.subject); }); } catch (e) { /* exemples facultatifs */ }
    render();
  }
  function setStatus(email, part, val) {
    const s = ui.clean.status; s[email] = Object.assign({}, s[email], { [part]: val, at: Date.now() });
    // Les liens de désabonnement (souvent personnels) restent en mémoire, jamais enregistrés sur le téléphone.
    const saved = {}; for (const [k, v] of Object.entries(s)) { saved[k] = { at: v.at }; for (const x of ['u', 'd']) if (v[x]) saved[k][x] = { kind: v[x].kind === 'link' ? 'none' : v[x].kind, text: v[x].kind === 'link' ? 'Lien de désabonnement affiché' : String(v[x].text || '') }; }
    store.set('done', saved);
  }
  async function cleanRun(act) {
    const cl = ui.clean; const list = [...data.scan.senders.values()].filter(s => cl.sel.has(s.email)); if (!list.length) return;
    const n = list.length, mails = list.reduce((a, s) => a + s.count, 0);
    const title = act === 'unsub' ? 'Te désabonner de ' + plural(n, 'expéditeur') + ' ?' : act === 'trash' ? 'Supprimer les pubs de ' + plural(n, 'expéditeur') + ' ?' : 'Te désabonner de ' + plural(n, 'expéditeur') + ' et supprimer leurs pubs ?';
    const dests = act === 'trash' ? [] : list.map(s => parseUnsub(s.unsub, s.email).mail).filter(Boolean).map(m => m.to);
    const text = (act !== 'trash' ? (dests.length ? 'Un mail « unsubscribe » partira de ton Gmail vers : ' + dests.join(', ') + '. ' : 'Aucun mail ne sera envoyé : des liens de désabonnement s’afficheront. ') : '') + (act !== 'unsub' ? 'Environ ' + fmt(mails) + ' pubs sur la période, plus les anciennes, vont à la corbeille (30 jours pour les récupérer). Billets, commandes et factures ne sont jamais touchés.' : '');
    if (!(await confirmSheet(title, text, act === 'unsub' ? 'Me désabonner' : 'Confirmer'))) return;
    if (!ensureTime(act === 'unsub' ? 2 : 8)) return;
    view.busy = true; cl.sel.clear(); let i = 0; let fatal = null;
    for (const s of list) {
      i++; ui.progress = { cat: 'clean', done: i - 1, total: n, label: i + '/' + n + ' · ' + s.name }; render();
      if (act !== 'trash') {
        try { const r = await unsubscribe(s); setStatus(s.email, 'u', r); }
        catch (e) { if (e instanceof AuthPending) return; setStatus(s.email, 'u', { kind: 'err', text: errText(e) }); if (e instanceof ApiError && (e.status === 403 || e.status === 0 || e.status === 429)) fatal = e; }
      }
      if (act !== 'unsub' && !fatal) {
        try {
          const scopeQ = 'from:' + s.email + ' ' + PROMO_SCOPE;
          const ids = (await listIds(scopeQ + ' ' + SAFE, 5000)).map(m => m.id);
          const r = await trashIds(ids, { q: scopeQ, labelIds: [] }, d => { ui.progress.label = i + '/' + n + ' · ' + s.name + ' · ' + fmt(d) + ' à la corbeille'; throttle(); });
          setStatus(s.email, 'd', { kind: 'ok', text: plural(r.ok, 'pub') + ' à la corbeille' }); s.count = 0;
        } catch (e) { if (e instanceof AuthPending) return; setStatus(s.email, 'd', { kind: 'err', text: errText(e) }); if (e instanceof ApiError && (e.status === 403 || e.status === 0 || e.status === 429)) fatal = e; }
      }
      if (fatal) break;
    }
    view.busy = false; ui.progress = null; data.pubs = null; render();
    toast(fatal ? errText(fatal) : 'Terminé : ' + plural(i, 'expéditeur') + ' traité' + (i > 1 ? 's' : '') + '.');
  }
  function renderClean() {
    const cl = ui.clean; const sc = data.scan;
    const nodes = [h('div', { class: 'cathero c-clean' },
      h('h1', null, h('span', { 'aria-hidden': 'true', text: '🧹' }), 'Nettoyer'),
      h('p', { text: 'Désabonne-toi des marques dont tu ne veux plus. Seules les pubs partent : billets, commandes et factures ne sont jamais touchés.' }))];
    nodes.push(h('div', { class: 'seg', role: 'tablist' }, [[3, '3 mois'], [6, '6 mois'], [12, '12 mois']].map(([m, l]) => h('button', { class: cl.months === m ? 'on' : '', type: 'button', disabled: view.busy, onclick: () => { cl.months = m; render(); } }, l))));
    nodes.push(h('div', { class: 'acts' }, h('button', { class: 'btn primary', type: 'button', disabled: view.busy, onclick: () => scan(false) }, sc ? 'Scanner à nouveau' : 'Scanner mes pubs')));
    if (ui.progress && ui.progress.cat === 'clean') nodes.push(progressBar(ui.progress));
    if (sc) {
      const list = [...sc.senders.values()].filter(s => !cl.kept.has(s.email)).sort((a, b) => b.count - a.count);
      const left = Math.max(0, sc.total - sc.covered.size);
      nodes.push(h('h2', null, plural(list.length, 'expéditeur'), h('small', { text: fmt(sc.total) + ' pubs sur ' + sc.months + ' mois' })));
      const allOn = list.length > 0 && list.every(s => cl.sel.has(s.email));
      if (list.length) nodes.push(h('div', { class: 'toolbar' }, h('span', { text: 'Coche ceux dont tu ne veux plus' }), h('button', { class: 'link', type: 'button', disabled: view.busy, onclick: () => { if (allOn) cl.sel.clear(); else list.forEach(s => cl.sel.add(s.email)); render(); } }, allOn ? 'Aucun' : 'Tous')));
      const rows = [];
      for (const s of list) {
        const on = cl.sel.has(s.email); const st = cl.status[s.email] || {}; const open = cl.open.has(s.email);
        const stat = [st.u, st.d].filter(Boolean).map(x => h('span', { class: 'st' }, (x.kind === 'ok' ? '✓ ' : '') + x.text,
          x.kind === 'link' && safeUrl(x.href) ? h('a', { href: x.href, onclick: () => setStatus(s.email, 'u', { kind: 'ok', text: 'Lien ouvert : confirme sur la page' }) }, ' Ouvrir ' + hostOf(x.href)) : null));
        rows.push(h('div', { class: 'item sender' }, h('div', { class: 'srow-fg' },
          h('button', { class: 'check' + (on ? ' on' : ''), type: 'button', 'aria-pressed': on ? 'true' : 'false', 'aria-label': 'Sélectionner ' + s.name, disabled: view.busy, onclick: () => { on ? cl.sel.delete(s.email) : cl.sel.add(s.email); render(); } }, on ? icon('check') : null),
          avatar({ from: s.name, email: s.email }),
          h('div', { class: 'mbody' }, h('span', { class: 'mtop' }, h('span', { class: 'mfrom', text: s.name }), h('span', { class: 'count', text: fmt(s.count) + (s.more ? '+' : '') })),
            h('span', { class: 'msubj', text: s.email }), stat,
            h('span', { class: 'lnk' }, h('button', { type: 'button', onclick: () => showExamples(s) }, open ? 'Masquer' : 'Voir des exemples'), h('button', { type: 'button', disabled: view.busy, onclick: () => { cl.kept.add(s.email); cl.sel.delete(s.email); store.set('kept', [...cl.kept]); render(); } }, 'Garder')))),
          open ? h('div', { class: 'preview' }, s.subjects.length ? s.subjects.map(x => h('div', { text: x })) : h('div', { text: 'Chargement…' })) : null));
      }
      nodes.push(rows.length ? h('div', { class: 'card list' }, rows) : emptyCard(sc.total ? 'Tous les expéditeurs trouvés sont gardés.' : 'Aucune pub trouvée sur la période 🎉'));
      if (left > 0 && !view.busy) nodes.push(h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', onclick: () => scan(true) }, 'Analyser plus (' + fmt(left) + ' pubs restantes)')));
      if (cl.sel.size) {
        const n = cl.sel.size;
        nodes.push(h('div', { class: 'spacer' }), h('div', { class: 'selbar' }, h('span', { class: 'lbl', text: plural(n, 'expéditeur') }), h('div', { class: 'btns' },
          h('button', { class: 'btn danger', type: 'button', disabled: view.busy, onclick: () => cleanRun('both') }, 'Désabonner + supprimer'),
          h('button', { class: 'btn', type: 'button', disabled: view.busy, onclick: () => cleanRun('trash') }, 'Supprimer'),
          h('button', { class: 'btn', type: 'button', disabled: view.busy, onclick: () => cleanRun('unsub') }, 'Désabonner'))));
      }
    }
    nodes.push(h('p', { class: 'note', text: 'Le scan couvre l’onglet Promotions de Gmail et tes catégories Pubs et Bons plans. Jamais touchés : billets, commandes, factures, mails avec pièce jointe, étoile ou marqués importants. Désabonnement : un mail « unsubscribe » part vers l’expéditeur quand il le permet (adresse affichée avant envoi), sinon un lien s’affiche avec le nom du site.' }));
    mount(...nodes);
  }

  /* --- Réglages --- */
  function renderSettings() {
    const cl = ui.clean;
    const repo = location.hostname.endsWith('.github.io') ? 'https://github.com/' + location.hostname.split('.')[0] + '/' + (location.pathname.split('/')[1] || location.hostname) : '';
    const nodes = [h('div', { class: 'cathero c-settings' }, h('h1', null, h('span', { 'aria-hidden': 'true', text: '⚙️' }), 'Réglages'), h('p', { text: auth.email || 'Gmail' }))];
    nodes.push(h('h2', { text: 'Compte' }), h('div', { class: 'card set' },
      h('div', { class: 'item' }, h('div', null, h('b', { text: auth.email || 'Gmail' }), h('small', { text: 'Session valide encore ' + Math.max(0, Math.round((auth.exp - Date.now()) / 6e4)) + ' min' }))),
      h('div', { class: 'item' }, h('div', null, h('b', { text: 'Se déconnecter' }), h('small', { text: 'Révoque l’accès de l’appli sur ce téléphone' })), h('button', { class: 'btn', type: 'button', disabled: view.busy, onclick: async () => { if (view.busy) return; if (await confirmSheet('Se déconnecter ?', 'L’accès de l’appli à ton Gmail sera révoqué sur ce téléphone.', 'Se déconnecter')) signOut(); } }, 'Déconnexion')),
      h('div', { class: 'item' }, h('div', null, h('b', { text: 'Accès Google' }), h('small', { text: 'Pour retirer définitivement l’accès' })), h('a', { class: 'btn', href: 'https://myaccount.google.com/connections' }, 'Gérer'))));
    if (RELAY) nodes.push(...pushSection());
    nodes.push(h('h2', { text: 'Boîte de réception' }), h('div', { class: 'card set' },
      h('div', { class: 'item' }, h('div', null, h('b', { text: 'Archiver les mails de plus d’un an' }), h('small', { text: arch.msg || 'Ils quittent la boîte de réception mais restent dans leurs libellés et dans la recherche. Rien n’est supprimé. Les mails avec une étoile restent.' })),
        h('button', { class: 'btn', type: 'button', disabled: view.busy, onclick: archiveOld }, 'Archiver')),
      arch.last ? h('div', { class: 'item' }, h('div', null, h('b', { text: 'Annuler l’archivage' }), h('small', { text: 'Remet ' + plural(arch.last.length, 'mail') + ' dans la boîte de réception' })),
        h('button', { class: 'btn', type: 'button', disabled: view.busy, onclick: undoArchive }, 'Remettre')) : null));
    nodes.push(h('h2', { text: 'Expéditeurs gardés' }), h('div', { class: 'card set' }, cl.kept.size ? [...cl.kept].map(e => h('div', { class: 'item' }, h('div', null, h('b', { text: labelFor(e) }), h('small', { text: e })), h('button', { class: 'btn', type: 'button', onclick: () => { cl.kept.delete(e); store.set('kept', [...cl.kept]); render(); } }, 'Remettre'))) : h('div', { class: 'empty', text: 'Aucun pour l’instant.' })));
    nodes.push(h('h2', { text: 'Sécurité' }), h('div', { class: 'card set' }, [
      'Aucun serveur : l’appli parle directement à Gmail depuis ton téléphone.',
      'L’accès à ton Gmail reste en mémoire seulement, jamais enregistré, et expire seul en moins d’une heure.',
      'Aucun script externe, aucune publicité, aucun traceur. Les images des mails ne sont jamais chargées.',
      'Rien n’est supprimé sans ton geste, et tout passe par la corbeille (30 jours).'
    ].map(t => h('div', { class: 'item' }, h('small', { text: t })))));
    if (repo) nodes.push(h('p', { class: 'note' }, 'Code source public : ', h('a', { href: repo }, repo.replace('https://', ''))));
    nodes.push(h('p', { class: 'note', text: 'Tri des mails · ' + VERSION }));
    mount(...nodes);
  }

  function renderLogin(msg) {
    $('tabs').hidden = true;
    mount(h('div', { class: 'login' }, h('img', { class: 'logo', src: 'icons/icon-192.png', alt: '' }), h('h1', { text: 'Tri des mails' }),
      h('p', { text: msg || 'Connecte ton compte Gmail pour voir tes trains à confirmer, tes mails à traiter et nettoyer tes pubs.' }),
      configured() ? h('button', { class: 'btn primary', type: 'button', onclick: () => startAuth(false) }, 'Se connecter avec Google') : null,
      h('p', { class: 'note', text: 'Aucun serveur, aucun stockage de ton accès : la connexion reste sur ce téléphone.' })));
  }


  /* ------------------------------------------------------------------ */
  /* Notifications (Web Push via le relais Cloudflare)                   */
  /* ------------------------------------------------------------------ */
  const pushUi = { busy: false, msg: '', needCode: false, pub: '' };
  const validDevKey = () => { const k = store.get('devkey', ''); return typeof k === 'string' && /^[A-Za-z0-9_-]{43}$/.test(k) ? k : ''; };
  // Clé publique du relais chargée à l'avance : sur iPhone, l'abonnement doit suivre de près le geste.
  function prefetchRelayKey() { if (pushUi.pub || pushUi.fetching) return; pushUi.fetching = true; relayCall('/config', { method: 'GET' }).then(c => { if (typeof c.publicKey === 'string' && /^[A-Za-z0-9_-]{80,100}$/.test(c.publicKey)) pushUi.pub = c.publicKey; }).catch(() => {}).finally(() => { pushUi.fetching = false; }); }
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const isStandalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  function b64uBytes(s) { const t = String(s || '').replace(/-/g, '+').replace(/_/g, '/'); const b = atob(t + '==='.slice((t.length + 3) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); }
  function bytesB64u(a) { let s = ''; for (const x of a) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function sameBytes(buf, arr) { if (!buf) return false; const a = new Uint8Array(buf); return a.length === arr.length && a.every((x, i) => x === arr[i]); }
  async function relayCall(path, o) {
    const opt = o || {};
    const r = await fetch(RELAY + path, { method: opt.method || 'POST', headers: Object.assign({}, opt.body ? { 'Content-Type': 'application/json' } : {}, opt.auth ? { Authorization: 'Bearer ' + opt.auth } : {}), body: opt.body ? JSON.stringify(opt.body) : undefined, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    let j = {}; try { j = await r.json(); } catch (e) { j = {}; }
    if (!r.ok) { const err = new Error(String(j.error || ('HTTP ' + r.status)).slice(0, 40)); err.code = String(j.error || ''); err.status = r.status; err.data = j; throw err; }
    return j;
  }
  async function pushOn(code) {
    pushUi.msg = '';
    // Sur iPhone, la demande d'autorisation doit partir directement du geste (aucune attente avant).
    let perm = 'default'; try { perm = await Notification.requestPermission(); } catch (e) { perm = 'denied'; }
    if (perm !== 'granted') { pushUi.msg = 'Autorisation refusée. Pour l’accorder : Réglages de l’iPhone → Notifications → Tri.'; render(); return; }
    pushUi.busy = true; render();
    try {
      const reg = await navigator.serviceWorker.register('sw.js', { scope: './' });
      await navigator.serviceWorker.ready;
      let pub = pushUi.pub;
      if (!pub) { const cfg = await relayCall('/config', { method: 'GET' }); pub = String(cfg.publicKey || ''); }
      if (!/^[A-Za-z0-9_-]{80,100}$/.test(pub)) throw new Error('clé du relais invalide');
      const cfg = { publicKey: pub };
      const appKey = b64uBytes(cfg.publicKey);
      let sub = await reg.pushManager.getSubscription();
      if (sub && !sameBytes(sub.options && sub.options.applicationServerKey, appKey)) { try { await sub.unsubscribe(); } catch (e) { /* rien */ } sub = null; }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
      let dk = validDevKey();
      if (!dk) { dk = bytesB64u(crypto.getRandomValues(new Uint8Array(32))); store.set('devkey', dk); } // gardée avant l'envoi : pas de blocage si la réponse se perd
      const c = String(code || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 64);
      await relayCall('/register', { body: { subscription: sub.toJSON(), deviceKey: dk, publicKey: cfg.publicKey, code: c || undefined } });
      store.set('push', true); pushUi.needCode = false; pushUi.draft = '';
      pushUi.msg = 'Notifications activées ✓ Appuie sur « Tester » pour vérifier.';
    } catch (e) {
      if (e.code === 'need_code') { pushUi.needCode = true; pushUi.msg = 'Entre ton code d’activation (celui enregistré chez Cloudflare sous le nom ENROLL_CODE).'; }
      else if (e.code === 'enroll_not_configured') pushUi.msg = 'Le code d’activation n’est pas encore enregistré chez Cloudflare (secret ENROLL_CODE, 10 caractères minimum).';
      else if (e.code === 'bad_code') {
        pushUi.needCode = true; const d = e.data || {};
        pushUi.msg = !d.v ? 'Code refusé par une ANCIENNE version du relais : recolle le code du relais dans Cloudflare puis clique sur Deploy.'
          : d.got !== d.want ? 'Code incorrect : le relais attend ' + d.want + ' lettres ou chiffres, tu en as tapé ' + d.got + ' (espaces, accents et symboles ne comptent pas).'
            : 'Code incorrect : la longueur est bonne (' + d.got + ' lettres ou chiffres) mais au moins un caractère diffère.';
      }
      else if (e.code === 'key_changed') { pushUi.pub = ''; pushUi.msg = 'Le relais a changé de clé : réessaie.'; }
      else pushUi.msg = 'Activation impossible (' + String(e.code || e.message || e).slice(0, 60) + ').';
    }
    pushUi.busy = false; render();
  }
  async function pushTest() {
    pushUi.busy = true; pushUi.msg = ''; render();
    try { const r = await relayCall('/test', { auth: store.get('devkey', '') }); pushUi.msg = r.ok ? 'Notification envoyée : elle arrive dans quelques secondes.' : 'Apple a refusé l’envoi (code ' + r.status + '). Désactive puis réactive.'; }
    catch (e) { if (e.status === 401) { store.del('push'); pushUi.msg = 'Cet iPhone n’est plus inscrit : réactive les notifications.'; } else pushUi.msg = 'Relais injoignable (' + String(e.code || e.message).slice(0, 40) + ').'; }
    pushUi.busy = false; render();
  }
  async function pushOff() {
    // La clé de l'iPhone est gardée : il pourra réactiver sans code. (La déconnexion, elle, efface tout.)
    const dk = validDevKey();
    try { if (dk) await relayCall('/unregister', { auth: dk }); }
    catch (e) { if (e.status !== 401) throw e; }
    finally {
      try { const reg = await navigator.serviceWorker.getRegistration('./'); const sub = reg && await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch (e) { /* rien */ }
      store.del('push');
    }
  }
  function pushSection() {
    const on = !!store.get('push', false); const perm = pushSupported() ? Notification.permission : 'unsupported';
    if (!on && pushSupported()) prefetchRelayKey();
    const askCode = !on && (pushUi.needCode || !validDevKey());
    const status = !pushSupported() ? (isStandalone() ? 'Ton iPhone doit être en iOS 16.4 ou plus.' : 'Ouvre Tri depuis son icône sur l’écran d’accueil pour activer les notifications.')
      : perm === 'denied' ? 'Bloquées dans les réglages de l’iPhone : Réglages → Notifications → Tri.'
        : on ? 'Activées : bilans 3 fois par jour et rappels de trains.' : 'Bilans 3 fois par jour et rappels 3 h puis 1 h avant l’échéance d’un train.';
    const items = [h('div', { class: 'item' }, h('div', null, h('b', { text: 'Sur cet iPhone' }), h('small', { text: status })),
      pushSupported() && perm !== 'denied' ? (on
        ? h('button', { class: 'btn', type: 'button', disabled: pushUi.busy, onclick: pushTest }, 'Tester')
        : askCode ? null : h('button', { class: 'btn primary', type: 'button', disabled: pushUi.busy, onclick: () => pushOn('') }, 'Activer')) : null)];
    if (askCode && pushSupported() && perm !== 'denied') {
      const input = h('input', { class: 'code', type: 'text', autocapitalize: 'none', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', maxlength: '100', placeholder: 'Code d’activation', 'aria-label': 'Code d’activation', value: pushUi.draft || '', oninput: e => { pushUi.draft = e.target.value; } });
      items.push(h('form', { class: 'item', onsubmit: e => { e.preventDefault(); const c = String(input.value || '').trim(); if (c.replace(/[^A-Za-z0-9]/g, '').length >= 10) pushOn(c); else { pushUi.msg = c ? 'Code trop court : il faut au moins 10 lettres ou chiffres (les espaces et symboles ne comptent pas).' : 'Tape d’abord ton code dans le champ, puis appuie sur Activer.'; render(); } } }, input, h('button', { class: 'btn primary', type: 'submit', disabled: pushUi.busy }, 'Activer')));
    }
    if (on) items.push(h('div', { class: 'item' }, h('div', null, h('b', { text: 'Désactiver' }), h('small', { text: 'Plus aucune notification sur cet iPhone' })),
      h('button', { class: 'btn', type: 'button', disabled: pushUi.busy, onclick: async () => { pushUi.busy = true; render(); try { await pushOff(); pushUi.msg = 'Notifications désactivées.'; } catch (e) { pushUi.msg = 'Relais injoignable : réessaie.'; } pushUi.busy = false; render(); } }, 'Désactiver')));
    return [h('h2', { text: 'Notifications' }), h('div', { class: 'card set' }, items), pushUi.msg ? h('p', { class: 'note', text: pushUi.msg }) : null].filter(Boolean);
  }
  if (RELAY && store.get('push', false) && pushSupported()) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});

  /* --- Tirer pour actualiser --- */
  (function pullToRefresh() {
    const el = $('ptr'); let y0 = null, dist = 0, busy = false;
    const can = () => auth.token && !ui.reader && $('sheet').hidden && !view.busy && !busy && window.scrollY <= 0 && (view.tab === 'home');
    window.addEventListener('touchstart', e => { y0 = can() && e.touches.length === 1 ? e.touches[0].clientY : null; dist = 0; }, { passive: true });
    window.addEventListener('touchmove', e => {
      if (y0 == null) return; dist = Math.max(0, (e.touches[0].clientY - y0) * 0.5);
      if (window.scrollY > 0) { dist = 0; }
      el.style.transform = 'translateY(' + (Math.min(dist, 70) - 60) + 'px) rotate(' + dist * 4 + 'deg)'; el.style.opacity = String(Math.min(1, dist / 60));
    }, { passive: true });
    window.addEventListener('touchend', async () => {
      if (y0 == null) return; y0 = null;
      if (dist >= 60) {
        busy = true; el.classList.add('spin'); el.style.transform = 'translateY(10px)'; el.style.opacity = '1';
        try { await refresh(); } finally { busy = false; el.classList.remove('spin'); }
      }
      el.style.transform = ''; el.style.opacity = ''; dist = 0;
    }, { passive: true });
  })();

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
      auth.token = res.token; auth.exp = res.exp; auth.signedOut = false; sess.del('silent'); store.set('signedIn', true);
      try { const v = JSON.parse(sess.get('view') || '{}'); if (['home', 'clean', 'settings'].includes(v.tab)) view.tab = v.tab; if (CATS.some(c => c.key === v.cat)) view.cat = v.cat; } catch (e) { /* rien */ }
      sess.del('view');
      for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === view.tab);
      view.loading = true; render();
      try { const p = await api('/profile', { cost: 1, query: { fields: 'emailAddress' } }); if (p && ADDR.test(p.emailAddress || '')) { auth.email = p.emailAddress; store.set('hint', p.emailAddress); } } catch (e) { if (e instanceof AuthPending) return; }
      await guard(async () => {
        await loadLabels();
        if (view.cat) { const c = CATS.find(x => x.key === view.cat); const f = catFeed(c, false); await feedMore(f, 20); render(); }
        await loadHome(false);
      });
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
