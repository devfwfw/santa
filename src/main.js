import { createStage } from './stage.js';
import colasLogo from './assets/colas.png';
import { seal, open as unseal, randomToken, ID_LEN, KEY_LEN } from './vault.js';
import { defaultRepo, checkRepo, publishFile, waitOnline, explain } from './publish.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
const first = (n) => n.trim().split(/\s+/)[0];
const initials = (n) => { const p = n.trim().split(/\s+/); return ((p[0] || '')[0] || '').toUpperCase() + (p.length > 1 ? (p[p.length - 1][0] || '').toUpperCase() : ''); };
const app = $('#app');
const APP = 'Mystère de Noël', TEAM = 'Team RH Colas';
const DEFAULT_BASE = (window.__BASE_URL__ || location.href.split('#')[0]);

/* ---------- Encodage compact des liens (lettres + chiffres uniquement) ---------- */
function pack(meta, photo) {
  const j = new TextEncoder().encode(JSON.stringify(meta));
  const out = new Uint8Array(4 + j.length + (photo ? photo.length : 0));
  new DataView(out.buffer).setUint32(0, j.length); out.set(j, 4); if (photo) out.set(photo, 4 + j.length);
  return out;
}
const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', BIG62 = 62n ** 10n;
const bytesToBig = (bytes) => { let hex = '01'; for (const b of bytes) hex += b.toString(16).padStart(2, '0'); return BigInt('0x' + hex); };
const bigToBytes = (n) => { let hex = n.toString(16); if (hex.length % 2) hex = '0' + hex; const out = new Uint8Array(hex.length / 2); for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16); return out.slice(1); };
function toB62(bytes) {
  let n = bytesToBig(bytes); const parts = [];
  while (n > 0n) { let r = n % BIG62; n /= BIG62; let c = ''; for (let i = 0; i < 10; i++) { c = B62[Number(r % 62n)] + c; r /= 62n; } parts.push(c); }
  return parts.reverse().join('').replace(/^0+/, '');
}
function fromB62(s) {
  let n = 0n, pos = 0, len = s.length % 10 || 10;
  while (pos < s.length) { const c = s.slice(pos, pos + len); pos += len; len = 10; let v = 0n; for (const ch of c) { const k = B62.indexOf(ch); if (k < 0) throw new Error('b62'); v = v * 62n + BigInt(k); } n = n * BIG62 + v; }
  return bigToBytes(n);
}
// anciens liens (#s-…) : base 36
function fromB36(s) {
  let n = 0n; const CH = 10;
  for (let i = 0; i < s.length; i += CH) { const c = s.slice(i, i + CH); n = n * (36n ** BigInt(c.length)) + BigInt(parseInt(c, 36)); }
  return bigToBytes(n);
}
function unpack(bytes) {
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  const meta = JSON.parse(new TextDecoder().decode(bytes.slice(4, 4 + len)));
  const rest = bytes.slice(4 + len);
  if (rest.length) meta.photoUrl = URL.createObjectURL(new Blob([rest], { type: 'image/jpeg' }));
  return meta;
}
const dataUrlToBytes = (u) => Uint8Array.from(atob(u.split(',')[1]), (c) => c.charCodeAt(0));

async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (e) {
    const ta = document.createElement('textarea'); ta.value = t; ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (_) {}
    ta.remove(); return ok;
  }
}
let toastT;
function toast(msg) {
  let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600);
}

/* ---------- Marque ---------- */
function brand(extra = '') {
  return `<header class="brand"><img class="logo" src="${colasLogo}" alt="Colas — We open the way">${extra}</header>
  <div class="theme"><b>${APP}</b><small>${TEAM} · 2026</small></div>`;
}

const EXAMPLE = `Camille > Mehdi
Mehdi > Inès
Inès > Julien
Julien > Sofia
Sofia > Hugo
Hugo > Camille`;

/* ---------- ADMIN ---------- */
const QUAL = { leger: { label: 'Léger', size: 176, q: 0.6 }, standard: { label: 'Standard', size: 240, q: 0.66 }, fin: { label: 'Fin', size: 320, q: 0.72 } };
const photos = new Map();   // nom normalisé → photo d'origine réduite (360 px), sert à fabriquer les miniatures
const thumbs = new Map();   // nom|qualité → miniature carrée envoyée dans le lien
const DEFAULT_RULES = 'Budget maximum : 10 €\nMets le nom de ton ami secret dans le cadeau';
const adminState = { text: '', rules: DEFAULT_RULES, base: DEFAULT_BASE, quality: 'standard', mode: 'court' };
const secrets = new Map();  // duo (donneur|receveur) → { id, k } : générés une fois, gardés pour que les liens ne changent jamais
let fromAdminFlag = false;

/* Sauvegarde locale (navigateur de l'organisateur uniquement, rien n'est envoyé à un serveur) */
const STORE = 'santa-magica-atelier-v1';
function saveAtelier() {
  const d = { t: adminState.text, r: adminState.rules, b: adminState.base === DEFAULT_BASE ? '' : adminState.base, q: adminState.quality, m: adminState.mode, s: Object.fromEntries(secrets) };
  try { localStorage.setItem(STORE, JSON.stringify({ ...d, p: Object.fromEntries(photos) })); }
  catch (e) { try { localStorage.setItem(STORE, JSON.stringify(d)); toast('Photos trop lourdes pour la sauvegarde : le texte est enregistré, pas les photos.'); } catch (_) {} }
}
function loadAtelier() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE) || 'null'); if (!d) return;
    adminState.text = d.t || ''; adminState.rules = typeof d.r === 'string' ? d.r : DEFAULT_RULES; if (d.b) adminState.base = d.b; if (QUAL[d.q]) adminState.quality = d.q; if (d.m === 'long') adminState.mode = 'long';
    Object.entries(d.s || {}).forEach(([k, v]) => secrets.set(k, v));
    Object.entries(d.p || {}).forEach(([k, v]) => photos.set(k, v));
  } catch (e) {}
}
function clearAtelier() { try { localStorage.removeItem(STORE); } catch (e) {} photos.clear(); thumbs.clear(); secrets.clear(); Object.assign(adminState, { text: '', rules: DEFAULT_RULES, base: DEFAULT_BASE, quality: 'standard', mode: 'court' }); }
loadAtelier();

/* « NOM, Prénom » devient « Prénom NOM » pour l'affichage */
const displayName = (s) => { const i = s.indexOf(','); return i < 0 ? s : `${s.slice(i + 1).trim()} ${s.slice(0, i).trim()}`.trim(); };
function parseMap(text) {
  const pairs = [], errors = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const l = line.trim(); if (!l || l.startsWith('#')) return;
    const sep = /(?:->|→|=>|>)/.test(l) ? /\s*(?:->|→|=>|>)\s*/ : /\s*(?:;|\t|,)\s*/;
    const parts = l.split(sep).map((s) => s.trim()).filter(Boolean).map(displayName);
    if (parts.length !== 2) { errors.push(`Ligne ${i + 1} : « ${l} » — format attendu : Celui qui offre > Celui qui reçoit`); return; }
    pairs.push({ g: parts[0], r: parts[1], line: i + 1 });
  });
  const gs = new Map(), rs = new Map();
  pairs.forEach((p) => {
    if (norm(p.g) === norm(p.r)) errors.push(`Ligne ${p.line} : « ${p.g} » est associé(e) à lui/elle-même.`);
    if (gs.has(norm(p.g))) errors.push(`« ${p.g} » apparaît deux fois comme donneur (lignes ${gs.get(norm(p.g))} et ${p.line}).`); else gs.set(norm(p.g), p.line);
    if (rs.has(norm(p.r))) errors.push(`« ${p.r} » reçoit deux cadeaux (lignes ${rs.get(norm(p.r))} et ${p.line}).`); else rs.set(norm(p.r), p.line);
  });
  const people = new Map();
  pairs.forEach((p) => [p.g, p.r].forEach((n) => { if (!people.has(norm(n))) people.set(norm(n), n); }));
  return { pairs, errors, people: [...people.values()] };
}

async function fileToMaster(file) {
  const bmp = await createImageBitmap(file); const s = Math.min(bmp.width, bmp.height), size = Math.min(360, s);
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.82);
}
async function makeThumb(master, size, q) {
  const im = new Image(); im.src = master; await im.decode();
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  g.drawImage(im, 0, 0, im.width, im.height, 0, 0, size, size);
  return c.toDataURL('image/jpeg', q);
}
async function ensureThumbs() {
  const Q = QUAL[adminState.quality];
  for (const [k, master] of photos) { const key = k + '|' + adminState.quality; if (!thumbs.has(key)) { try { thumbs.set(key, await makeThumb(master, Q.size, Q.q)); } catch (e) {} } }
}

const metaFor = (p) => { const meta = { v: 2, g: p.g, r: p.r }; const rules = adminState.rules.trim(); if (rules) meta.m = rules; return meta; };
const bytesFor = (p) => { const ph = thumbs.get(norm(p.r) + '|' + adminState.quality); return pack(metaFor(p), ph ? dataUrlToBytes(ph) : null); };
const baseUrl = () => (adminState.base || DEFAULT_BASE).split('#')[0];
const longLink = (p) => baseUrl() + '#t-' + toB62(bytesFor(p));
function secretFor(p) {
  const key = norm(p.g) + '|' + norm(p.r);
  if (!secrets.has(key)) secrets.set(key, { id: randomToken(ID_LEN), k: randomToken(KEY_LEN) });
  return secrets.get(key);
}
const shortLink = (p) => { const s = secretFor(p); return baseUrl() + '#k-' + s.id + s.k; };
// Liens courts seulement sur l'appareil connecté à GitHub (sinon personne ne pourrait publier cadeaux.json) :
// ailleurs, l'atelier passe tout seul en liens autonomes, qui marchent sans rien publier.
const modeNow = () => (ghConf.token ? adminState.mode : 'long');
const ghSetup = () => location.hash === '#github';
const linkFor = (p) => (modeNow() === 'court' ? shortLink(p) : longLink(p));
async function buildVault(pairs) {
  const vault = {};
  for (const p of pairs) { const s = secretFor(p); vault[s.id] = await seal(bytesFor(p), s.k); }
  return JSON.stringify(vault);
}
/* ---------- Publication automatique de cadeaux.json ----------
   Une fois GitHub connecté, chaque changement (duo, photo, règle, qualité) est publié tout seul
   quelques secondes après la dernière modification, puis l'atelier vérifie que le site est à jour. */
const GH_STORE = 'santa-magica-github-v1';
const ghConf = { token: '', repo: defaultRepo(), branch: 'main', last: '' };
try { Object.assign(ghConf, JSON.parse(localStorage.getItem(GH_STORE) || '{}')); } catch (e) {}
const saveGh = () => { try { localStorage.setItem(GH_STORE, JSON.stringify(ghConf)); } catch (e) {} };
const pub = { state: ghConf.last ? 'online' : 'idle', msg: '', at: '', busy: false, again: null, timer: 0, run: 0 };
const hhmm = () => new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

// Empreinte des données en clair : change seulement si un duo, une photo ou une règle change
async function fingerprint(pairs) {
  const chunks = pairs.flatMap((p) => [new TextEncoder().encode('|' + secretFor(p).id + ':'), bytesFor(p)]);
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0)); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  const h = await crypto.subtle.digest('SHA-256', all);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function renderPub() {
  const el = $('#pub'); if (!el) return;
  const T = {
    idle: 'Pas encore publié.',
    wait: 'Modification détectée : publication dans quelques secondes…',
    send: 'Envoi de cadeaux.json sur GitHub…',
    build: 'Envoyé. Mise en ligne par GitHub Pages en cours (1 à 3 min)…',
    online: `Liens en ligne${pub.at ? ' depuis ' + pub.at : ''} : vous pouvez les envoyer.`,
    slow: 'Envoyé sur GitHub, mais le site n’est pas encore à jour. Regardez l’onglet Actions du dépôt.',
    error: 'Publication impossible : ' + pub.msg,
  };
  el.textContent = T[pub.state] || '';
  el.dataset.s = pub.state;
}
function schedulePublish(pairs, now = false) {
  if (modeNow() !== 'court' || !pairs.length) return;
  clearTimeout(pub.timer);
  pub.timer = setTimeout(() => runPublish(pairs), now ? 0 : 5000);
}
async function runPublish(pairs, force = false) {
  if (pub.busy) { pub.again = pairs; return; }
  pub.busy = true; const run = ++pub.run;
  try {
    const fp = await fingerprint(pairs);
    if (!force && fp === ghConf.last) { if (pub.state !== 'build') { pub.state = 'online'; renderPub(); } return; }
    pub.state = 'send'; renderPub();
    const text = await buildVault(pairs);
    await publishFile({ token: ghConf.token, repo: ghConf.repo, branch: ghConf.branch, path: 'cadeaux.json', text, message: `Mise à jour des cadeaux (${pairs.length} duos)` });
    ghConf.last = fp; saveGh();
    pub.state = 'build'; renderPub();
    pub.busy = false;
    const ok = await waitOnline(new URL('cadeaux.json', baseUrl()).href, text, { stop: () => run !== pub.run });
    if (run !== pub.run) return;
    pub.state = ok ? 'online' : 'slow'; if (ok) pub.at = hhmm(); renderPub();
    if (ok) toast('Les liens sont en ligne.');
  } catch (e) {
    pub.state = 'error'; pub.msg = explain(e); renderPub();
  } finally {
    pub.busy = false;
    if (pub.again) { const p = pub.again; pub.again = null; runPublish(p); }
  }
}
function markDirty(pairs) {
  if (modeNow() !== 'court' || !pairs.length) return;
  fingerprint(pairs).then((fp) => { if (fp !== ghConf.last && !pub.busy) { pub.state = 'wait'; renderPub(); schedulePublish(pairs); } });
}

function downloadText(name, text) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function renderAdmin() {
  app.innerHTML = `${brand()}
  <div class="snow" aria-hidden="true"></div>
  <main class="admin">
    <section class="hero">
      <p class="eyebrow">Atelier de l'organisateur · ${TEAM}</p>
      <h1><span class="spark">${APP}</span></h1>
      <p class="lead">Le Secret Santa de la ${TEAM}. Collez la carte des duos : chaque collègue reçoit un lien personnel, le Père Noël accourt et lui révèle son ami secret.</p>
    </section>

    <section class="paper">
      <h2><span class="num">01</span>La carte des duos</h2>
      <p class="hint">Une ligne par duo : <code>NOM, Prénom &gt; NOM, Prénom</code> (celui qui offre &gt; celui qui reçoit)</p>
      <textarea id="map" rows="8" spellcheck="false" placeholder="Camille > Mehdi&#10;Mehdi > Inès&#10;…"></textarea>
      <div class="row"><button class="btn ghost small" id="ex">Charger un exemple</button><button class="btn ghost small" id="wipe">Tout effacer</button><span id="status" class="status"></span></div>
      <div id="errors"></div>
    </section>

    <section class="paper">
      <h2><span class="num">02</span>Règles du jeu <small>(facultatif)</small></h2>
      <p class="hint">Affichées sur la page de chaque collègue, dans un popup à la révélation et via le bouton « Règles du jeu ». Une règle par ligne.</p>
      <textarea id="rules" rows="3" placeholder="Budget, date de l'échange…"></textarea>
    </section>

    <section class="paper">
      <h2><span class="num">03</span>Les photos <small>(facultatif)</small></h2>
      <p class="hint">La photo de celui qui <b>reçoit</b> s'affiche à la révélation. Sans photo, ses initiales.</p>
      <div class="seg" id="qual" role="group" aria-label="Qualité des photos">${Object.entries(QUAL).map(([k, v]) => `<button type="button" class="btn ghost small" data-q="${k}">${v.label}</button>`).join('')}</div>
      <p class="hint" id="qualhint"></p>
      <div id="people" class="people"></div>
    </section>

    <section class="paper">
      <h2><span class="num">04</span>Les liens</h2>
      <p class="hint">Chaque lien est personnel et ne révèle que <b>la personne à offrir</b>. À envoyer en privé.</p>
      <label class="field">Adresse de l'application<input id="base" type="text" spellcheck="false"></label>
      <div id="links"></div>
    </section>
    <footer class="foot">L'atelier est enregistré sur cet appareil, dans ce navigateur : rien n'est envoyé à un serveur. Les données des duos vivent dans les liens.</footer>
  </main>`;
  const map = $('#map'), rules = $('#rules'), base = $('#base');
  map.value = adminState.text; rules.value = adminState.rules; base.value = adminState.base;
  let tm, seq = 0;
  const refresh = async () => {
    const my = ++seq;
    adminState.text = map.value; adminState.rules = rules.value; adminState.base = base.value.trim() || DEFAULT_BASE;
    const parsed = parseMap(map.value); renderStatus(parsed);
    await ensureThumbs(); if (my !== seq) return;
    renderPeople(parsed); renderLinks(parsed); renderQual(); saveAtelier();
  };
  [map, rules, base].forEach((el) => el.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(refresh, 200); }));
  $('#ex').addEventListener('click', () => { map.value = EXAMPLE; refresh(); });
  let armed = 0;
  $('#wipe').addEventListener('click', (e) => {
    if (!armed) { armed = 1; e.target.textContent = 'Confirmer l’effacement'; setTimeout(() => { armed = 0; e.target.textContent = 'Tout effacer'; }, 4000); return; }
    clearAtelier(); armed = 0; e.target.textContent = 'Tout effacer'; map.value = ''; rules.value = DEFAULT_RULES; base.value = adminState.base; refresh(); toast('Atelier vidé.');
  });
  $('#qual').querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => { adminState.quality = b.dataset.q; refresh(); }));
  refresh();
}

let lastLens = [];
function renderQual() {
  document.querySelectorAll('#qual [data-q]').forEach((b) => { const on = b.dataset.q === adminState.quality; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  const Q = QUAL[adminState.quality];
  const withPhoto = lastLens.filter((x) => x.ph).map((x) => x.n);
  $('#qualhint').textContent = `Photo envoyée en ${Q.size} px : plus elle est fine, plus le lien est long.` + (withPhoto.length ? ` Lien moyen avec photo : ${Math.round(withPhoto.reduce((a, b) => a + b, 0) / withPhoto.length).toLocaleString('fr-FR')} caractères.` : '');
}

function renderStatus(parsed) {
  const s = $('#status'), e = $('#errors');
  s.textContent = parsed.pairs.length && !parsed.errors.length ? `${parsed.pairs.length} duo${parsed.pairs.length > 1 ? 's' : ''} · ${parsed.people.length} personnes` : '';
  e.innerHTML = parsed.errors.length ? `<ul class="errs">${parsed.errors.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
}

function renderPeople(parsed) {
  const el = $('#people');
  if (!parsed.people.length) { el.innerHTML = '<p class="empty">Les participants apparaîtront ici dès que la carte sera remplie.</p>'; return; }
  el.innerHTML = parsed.people.map((n) => {
    const ph = photos.get(norm(n));
    return `<div class="person"><div class="thumb">${ph ? `<img src="${ph}" alt="">` : `<span>${esc(initials(n))}</span>`}</div><b>${esc(n)}</b>
      <label class="btn ghost small">${ph ? 'Changer' : 'Ajouter une photo'}<input type="file" accept="image/*" data-n="${esc(n)}" hidden></label>
      ${ph ? `<button class="x" data-rm="${esc(n)}" aria-label="Retirer la photo de ${esc(n)}">×</button>` : ''}</div>`;
  }).join('');
  el.querySelectorAll('input[type=file]').forEach((inp) => inp.addEventListener('change', async () => {
    const f = inp.files[0]; if (!f) return;
    try { photos.set(norm(inp.dataset.n), await fileToMaster(f)); } catch (e) { toast("Cette image n'a pas pu être lue."); return; }
    await ensureThumbs(); const p = parseMap($('#map').value); renderPeople(p); renderLinks(p); saveAtelier();
  }));
  el.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { photos.delete(norm(b.dataset.rm)); const p = parseMap($('#map').value); renderPeople(p); renderLinks(p); saveAtelier(); }));
}

function renderLinks(parsed) {
  const el = $('#links'), court = modeNow() === 'court', linked = !!ghConf.token;
  if (parsed.errors.length || !parsed.pairs.length) { el.innerHTML = `<p class="empty">${parsed.errors.length ? 'Corrigez la carte pour faire apparaître les liens.' : 'Les liens apparaîtront ici.'}</p>`; return; }
  const rows = parsed.pairs.map((p) => ({ p, url: linkFor(p) }));
  lastLens = rows.map((r) => ({ n: r.url.length, ph: thumbs.has(norm(r.p.r) + '|' + adminState.quality) }));
  const lenTxt = (n) => (court ? 'lien court chiffré' : n <= 3000 ? 'lien autonome court' : n <= 6500 ? 'lien autonome moyen (photo)' : 'lien autonome long (photo)') + ' · ' + n.toLocaleString('fr-FR') + ' caractères';
  el.innerHTML = `${linked ? `<div class="seg" id="mode" role="group" aria-label="Type de lien">
      <button type="button" class="btn ghost small${court ? ' on' : ''}" data-m="court">Liens courts chiffrés</button>
      <button type="button" class="btn ghost small${court ? '' : ' on'}" data-m="long">Liens autonomes (longs)</button></div>` : ''}
    ${ghSetup() && !linked ? `<div class="notice"><b>Une seule fois : connecter GitHub.</b> L'atelier publiera ensuite <code>cadeaux.json</code> tout seul à chaque changement, sans téléchargement.
        <ol class="steps"><li>Créer un jeton sur <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">github.com/settings/personal-access-tokens/new</a> (type « Fine-grained »).</li>
        <li>« Repository access » : <i>Only select repositories</i> → le dépôt de l'appli. « Permissions » → <i>Contents</i> : <i>Read and write</i>. Expiration : après l'échange des cadeaux.</li>
        <li>Coller le jeton ci-dessous. Il reste dans ce navigateur, sur cet appareil.</li></ol></div>
      <label class="field">Dépôt GitHub<input id="ghrepo" type="text" spellcheck="false" value="${esc(ghConf.repo)}"></label>
      <label class="field">Jeton GitHub<input id="ghtok" type="password" spellcheck="false" autocomplete="off" placeholder="github_pat_…"></label>
      <div class="row"><button class="btn small" id="ghon">Connecter GitHub</button><button class="btn ghost small" id="dl">Télécharger cadeaux.json (sans connexion)</button><span id="ghmsg" class="status"></span></div>` : ''}
    ${court ? `<div class="notice pubbox"><b>Publication automatique</b> · dépôt <code>${esc(ghConf.repo)}</code><br><span id="pub" class="pubstate"></span></div>
      <div class="row"><button class="btn ghost small" id="pubnow">Republier maintenant</button><button class="btn ghost small" id="dl">Télécharger cadeaux.json</button><button class="btn ghost small" id="ghoff">Déconnecter GitHub</button></div>`
      : '<p class="hint">Ces liens contiennent toutes leurs données : aucun fichier à publier, mais ils sont longs (mail ou Teams, pas SMS).</p>'}
    <div class="row"><button class="btn small" id="all">Copier tous les liens</button></div>
  <ul class="links">${rows.map((r, i) => `<li><div><b>${esc(r.p.g)}</b><small>${lenTxt(r.url.length)}</small></div>
    <div class="acts"><button class="btn small" data-c="${i}">Copier le lien</button><button class="btn ghost small" data-v="${i}">Aperçu</button></div></li>`).join('')}</ul>`;
  el.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => { adminState.mode = b.dataset.m; renderLinks(parsed); saveAtelier(); }));
  const dl = $('#dl'); if (dl) dl.addEventListener('click', async () => { downloadText('cadeaux.json', await buildVault(parsed.pairs)); toast('cadeaux.json téléchargé : à ajouter au dépôt GitHub.'); });
  const on = $('#ghon'); if (on) on.addEventListener('click', async () => {
    const token = $('#ghtok').value.trim(), repo = $('#ghrepo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/+$/, '');
    const msg = $('#ghmsg'); if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repo)) { msg.textContent = 'Renseignez le dépôt (compte/depot) et le jeton.'; return; }
    msg.textContent = 'Vérification…';
    try { ghConf.branch = await checkRepo(token, repo); } catch (e) { msg.textContent = 'Connexion refusée : ' + explain(e); return; }
    Object.assign(ghConf, { token, repo, last: '' }); saveGh(); adminState.mode = 'court'; saveAtelier(); history.replaceState(null, '', location.pathname + location.search); renderLinks(parsed); schedulePublish(parsed.pairs, true); toast('GitHub connecté sur cet appareil.');
  });
  const off = $('#ghoff'); if (off) off.addEventListener('click', () => { Object.assign(ghConf, { token: '', last: '' }); saveGh(); pub.run++; pub.state = 'idle'; renderLinks(parsed); toast('GitHub déconnecté de cet appareil.'); });
  const now = $('#pubnow'); if (now) now.addEventListener('click', () => { clearTimeout(pub.timer); runPublish(parsed.pairs, true); });
  if (court && ghConf.token) { renderPub(); markDirty(parsed.pairs); }
  el.querySelectorAll('[data-c]').forEach((b) => b.addEventListener('click', async () => { const r = rows[+b.dataset.c]; await copyText(r.url); toast(court && ghConf.token && pub.state !== 'online' ? `Lien copié, mais attendez « Liens en ligne » avant de l'envoyer à ${first(r.p.g)}` : `Lien copié — à envoyer en privé à ${first(r.p.g)}`); }));
  el.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => { fromAdminFlag = true; location.hash = longLink(rows[+b.dataset.v].p).split('#')[1]; }));
  $('#all').addEventListener('click', async () => { await copyText(rows.map((r) => `${r.p.g} : ${r.url}`).join('\n')); toast('Tous les liens sont copiés (un par ligne).'); });
}

/* ---------- RÉVÉLATION ---------- */
let stage = null;
function renderReveal(data) {
  const isAdmin = fromAdminFlag; fromAdminFlag = false;
  document.title = `${APP} — ${TEAM}`;
  const rules = (data.m || DEFAULT_RULES).trim();
  const items = rules.split(/\n+/).map((l) => l.trim()).filter(Boolean).map((l) => `<li>${esc(l)}</li>`).join('');
  app.innerHTML = `${brand(isAdmin ? '<a class="back" href="#">← Atelier</a>' : '')}
  <button class="info" id="info" aria-haspopup="dialog"><i>i</i><span>Règles du jeu</span></button>
  <div class="modal" id="rules" role="dialog" aria-modal="true" aria-labelledby="rt" hidden>
    <div class="modal-bg" data-close></div>
    <div class="modal-card"><button class="close" data-close aria-label="Fermer">×</button>
      <p class="eyebrow">${TEAM}</p><h2 id="rt">Règles du jeu</h2>
      <ul class="rules-list">${items}</ul>
      <p class="friend">Ton ami secret : <b>${esc(data.r)}</b></p>
      <button class="btn" data-close>J'ai compris</button></div></div>
  <section class="reveal">
    <div class="canvas-wrap" id="cv"></div><div class="flash" id="flash"></div>
    <div class="ui">
      <div class="greet" id="greet" hidden>
        <p class="eyebrow">${TEAM} · Secret Santa</p>
        <h1><span class="spark">Bonjour ${esc(first(data.g))}, le Père Noël a une mission pour toi&nbsp;!</span></h1>
        <p class="lead">Tu fais partie des lutins de la ${TEAM} : quelqu'un compte sur toi pour son cadeau. Prêt(e) à découvrir ton ami secret&nbsp;?</p>
        <button class="btn big" id="go">Découvrir mon ami secret</button>
      </div>
      <div class="result" id="result" hidden>
        <p class="eyebrow">Tu offres un cadeau à</p>
        <div class="frame">${data.photoUrl ? `<img src="${data.photoUrl}" alt="Photo de ${esc(data.r)}">` : `<div class="mono">${esc(initials(data.r))}</div>`}</div>
        <h1 class="name spark">${esc(data.r)}</h1>
        <div class="after" id="after" hidden>
          <p class="note">Chut… garde le secret jusqu'à l'échange des cadeaux de la ${TEAM}.</p>
          <div class="row center"><button class="btn ghost small" id="again">Rejouer la magie</button><button class="btn ghost small" id="veil">Cacher</button></div>
        </div>
      </div>
    </div>
  </section>`;
  const greet = $('#greet'), result = $('#result'), flash = $('#flash'), rulesEl = $('#rules'), info = $('#info');
  let rtimer = 0;
  const setRules = (open) => {
    clearTimeout(rtimer); rulesEl.hidden = !open; info.setAttribute('aria-expanded', String(open));
    if (open) { void rulesEl.offsetWidth; rulesEl.classList.add('open'); $('.btn', rulesEl).focus(); } else { rulesEl.classList.remove('open'); info.focus({ preventScroll: true }); }
  };
  info.addEventListener('click', () => setRules(true));
  rulesEl.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) setRules(false); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !rulesEl.hidden) setRules(false); });
  $('#go').addEventListener('click', () => stage.magic());
  $('#again').addEventListener('click', () => { result.hidden = true; result.classList.remove('in', 'veil'); $('#after').hidden = true; stage.restart(); });
  $('#veil').addEventListener('click', (e) => { result.classList.toggle('veil'); e.target.textContent = result.classList.contains('veil') ? 'Révéler' : 'Cacher'; });

  stage = createStage($('#cv'), {
    onClick() {},
    frameRect() { const f = $('.frame, .mono', result); return f ? f.getBoundingClientRect() : null; },
    onPhase(p) {
      if (p === 'run') { greet.hidden = true; result.hidden = true; clearTimeout(rtimer); }
      if (p === 'greet') { greet.hidden = false; greet.classList.remove('out'); void greet.offsetWidth; greet.classList.add('in'); }
      if (p === 'magic') { greet.classList.add('out'); setTimeout(() => (greet.hidden = true), 400); }
      if (p === 'flash') { flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go'); }
      if (p === 'reveal') { result.hidden = false; void result.offsetWidth; result.classList.add('in'); }
      if (p === 'done') { $('#after').hidden = false; rtimer = setTimeout(() => setRules(true), 900); }
    },
  });
}

/* ---------- Routage ---------- */
const errorPage = (msg, title = 'Ce lien est incomplet') => { document.body.className = ''; app.innerHTML = `${brand()}<main class="admin"><section class="paper"><h2>${title}</h2><p>${msg}</p><a class="btn" href="#">Aller à l'atelier</a></section></main>`; };
let routeSeq = 0;
async function readVault(url, id) {
  try { const res = await fetch(url, { cache: 'no-cache' }); if (!res.ok) return null; return (await res.json())[id] || null; } catch (e) { return null; }
}
async function route() {
  const my = ++routeSeq;
  if (stage) { stage.dispose(); stage = null; }
  const m = location.hash.match(/^#([stk])-([0-9A-Za-z]+)$/);
  if (m) {
    let data = null;
    try {
      if (m[1] === 'k') {
        document.body.className = 'is-reveal'; app.innerHTML = `${brand()}<main class="admin"><p class="empty">Le Père Noël prépare ta surprise…</p></main>`;
        const id = m[2].slice(0, ID_LEN), secret = m[2].slice(ID_LEN);
        let sealed = await readVault(new URL('cadeaux.json', location.href.split('#')[0]).href, id);
        if (!sealed) sealed = await readVault(`https://raw.githubusercontent.com/${defaultRepo()}/main/cadeaux.json?v=${Date.now()}`, id);
        if (!sealed) { if (my === routeSeq) errorPage("Le Père Noël n'a pas encore livré ce lien. Réessayez dans quelques minutes.", 'Encore un peu de patience'); return; }
        data = unpack(await unseal(sealed, secret));
      } else data = unpack(m[1] === 't' ? fromB62(m[2]) : fromB36(m[2]));
    } catch (e) {}
    if (my !== routeSeq) return;
    if (data && data.g && data.r) { document.body.className = 'is-reveal'; renderReveal(data); return; }
    errorPage("Le lien n'a pas pu être lu. Vérifiez qu'il est complet et réessayez, ou demandez à l'organisateur de vous le renvoyer.");
    return;
  }
  document.body.className = ''; document.title = `${APP} — Atelier`;
  renderAdmin();
}
window.addEventListener('hashchange', route);
route();
