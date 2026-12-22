'use strict';
// Klotzwelt-Server: liefert das Spiel aus und kümmert sich um Konten, Freunde, Gruppen und Mehrspieler.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { nameProblem } = require('./namefilter');
const db = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(__dirname, '..');
const FILES = { '/index.html': 'text/html; charset=utf-8', '/sw.js': 'text/javascript; charset=utf-8', '/manifest.webmanifest': 'application/manifest+json', '/icon-192.png': 'image/png', '/icon-512.png': 'image/png', '/apple-touch-icon.png': 'image/png' };
const GAMES = { obby: 'Himmelsparcours', build: 'Baukasten', race: 'Klotz-Rennen', moto: 'Turbo-Rennen', skate: 'Skatepark', fight: 'Box-Ring', blaster: 'Blaster-Arena', horror: 'Gruselvilla',
  lava: 'Lava-Flucht', colors: 'Farb-Stopp', rush: 'Münzrausch', tag: 'Fangen', fall: 'Fallende Felder', tower: 'Himmelsturm', maze: 'Labyrinth', sumo: 'Schubs-Arena', soccer: 'Klotz-Fußball',
  ochs: 'Ochs am Berg', potato: 'Heiße Kartoffel', targets: 'Zielschießen', stack: 'Stapel-Turm', treasure: 'Schatzsuche', trampo: 'Trampolin-Park', snow: 'Schneeballschlacht', sprint: 'Hürdenlauf', moon: 'Mond-Hüpfer', balloon: 'Ballon-Jagd',
  zombie: 'Zombie-Flucht', chairs: 'Reise nach Jerusalem', pirate: 'Piraten-Kanonen', duel: 'Wildwest-Duell', dino: 'Dino-Flucht', pumpkin: 'Kürbis-Jagd', keys: 'Tasten-Rausch' };
const GAME_AGE = { horror: 8, fight: 8, blaster: 10 };
const ROOM_MAX = 10;
const TOKEN_DAYS = 30;
// Der Erfinder-Code steht NICHT im Code, sondern als Umgebungsvariable CREATOR_CODE bei Render.
const CREATOR_CODE = String(process.env.CREATOR_CODE || '').trim();
// Private Website: Ist SITE_CODE gesetzt, kommt nur rein, wer diesen Zugangscode kennt.
const SITE_CODE = String(process.env.SITE_CODE || '').trim();
const ACCESS_TOKEN = SITE_CODE ? crypto.createHmac('sha256', SITE_CODE).update('klotzwelt-zugang').digest('hex') : '';
const OPEN_FILES = new Set(['/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png']);
function hasAccess(req) {
  if (!SITE_CODE) return true;
  const m = /(?:^|;\s*)kz_zugang=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  return !!m && crypto.timingSafeEqual(Buffer.from(m[1]), Buffer.from(ACCESS_TOKEN));
}
const gateTries = new Map();
function gatePage(res, error) {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Klotzwelt</title>
<link rel="apple-touch-icon" href="apple-touch-icon.png"><meta name="theme-color" content="#8fd0f5">
<style>
:root{--sky:#8fd0f5;--ink:#1d2a44;--paper:#fffdf6;--accent:#ff6b3d;--bad:#c8362b;color-scheme:light}
html,body{height:100%;margin:0}body{background:var(--sky);color:var(--ink);font:600 16px system-ui,-apple-system,'Segoe UI',sans-serif;display:grid;place-items:center;padding:16px;box-sizing:border-box}
form{background:var(--paper);border:3px solid var(--ink);border-radius:16px;box-shadow:5px 5px 0 var(--ink);padding:24px;width:min(360px,100%);box-sizing:border-box;display:flex;flex-direction:column;gap:12px}
h1{margin:0;font:900 34px/1 'Arial Black',Impact,sans-serif;color:var(--accent);-webkit-text-stroke:1.5px var(--ink)}
p{margin:0;color:#5a6a88;font-size:14px}input{border:3px solid var(--ink);border-radius:10px;padding:10px;font:inherit;font-weight:800}
button{border:3px solid var(--ink);border-radius:10px;background:var(--accent);color:var(--paper);padding:10px;font:inherit;font-weight:800;box-shadow:3px 3px 0 var(--ink);cursor:pointer}
.err{color:var(--bad);font-weight:800}
</style></head><body>
<form method="post" action="/zugang"><h1>Klotzwelt</h1><p>Diese Klotzwelt ist privat. Gib den Zugangscode ein, den du von den Erfindern bekommen hast.</p>
<label for="code">Zugangscode</label><input id="code" name="code" type="password" autocomplete="off" autofocus>
${error ? '<p class="err">' + error + '</p>' : ''}<button type="submit">Reinkommen</button></form></body></html>`);
}

// ---------- Webseite ----------
const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { res.writeHead(400); return res.end(); }
  if (p === '/') p = '/index.html';
  if (p === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  if (SITE_CODE && p === '/zugang' && req.method === 'POST') {
    let body = '';
    req.on('data', ch => { body += ch; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      const list = (gateTries.get(ip) || []).filter(t => Date.now() - t < 600e3); gateTries.set(ip, list);
      if (list.length >= 10) return gatePage(res, 'Zu viele Versuche. Warte 10 Minuten.');
      const code = String(new URLSearchParams(body).get('code') || '').trim(), a = Buffer.from(code), b = Buffer.from(SITE_CODE);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { list.push(Date.now()); return gatePage(res, 'Der Zugangscode stimmt nicht.'); }
      const secure = /^localhost|^127\./.test(req.headers.host || '') ? '' : '; Secure';
      res.writeHead(303, { location: '/', 'set-cookie': 'kz_zugang=' + ACCESS_TOKEN + '; Path=/; Max-Age=15552000; HttpOnly; SameSite=Lax' + secure });
      res.end();
    });
    return;
  }
  if (SITE_CODE && !OPEN_FILES.has(p) && !hasAccess(req)) {
    if (p === '/' || p === '/index.html') return gatePage(res, '');
    res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Privat');
  }
  if (!FILES[p]) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Nicht gefunden'); }
  fs.readFile(path.join(ROOT, p), (err, buf) => {
    if (err) { res.writeHead(404); return res.end(); }
    // Seite und Service Worker nie zwischenspeichern, damit Updates sofort ankommen
    res.writeHead(200, { 'content-type': FILES[p], 'cache-control': /html|javascript/.test(FILES[p]) ? 'no-store' : 'no-cache', 'x-content-type-options': 'nosniff' });
    res.end(buf);
  });
});

// ---------- Hilfsfunktionen ----------
const D = () => db.data;
const low = n => String(n || '').trim().toLowerCase();
const now = () => Date.now();
const clients = new Set();
// Angemeldete Verbindungen: ein Konto darf auf mehreren Geräten gleichzeitig angemeldet sein.
// online.get(u) liefert alle Geräte eines Kontos zusammen: send() geht dann an alle.
const online = {
  m: new Map(),
  get(u) {
    const set = this.m.get(u); if (!set || !set.size) return undefined;
    const all = [...set];
    return { all, user: u, primary: all[all.length - 1], get room() { const x = all.find(a => a.room); return x ? x.room : null; }, get party() { const x = all.find(a => a.party); return x ? x.party : null; } };
  },
  add(u, c) { if (!this.m.has(u)) this.m.set(u, new Set()); this.m.get(u).add(c); },
  remove(u, c) { const set = this.m.get(u); if (set) { set.delete(c); if (!set.size) this.m.delete(u); } },
  *[Symbol.iterator]() { for (const u of this.m.keys()) yield [u, this.get(u)]; }
};
const rooms = new Map();    // raum-id -> { key, game, players: Set }
const parties = new Map();  // gruppen-id -> { id, leader, members: Set, invited: Set }
let nextId = 1;

function send(c, msg) { if (c.all) { for (const x of c.all) send(x, msg); return; } if (c.ws.readyState === 1) c.ws.send(JSON.stringify(msg)); }
const err = (c, msg) => send(c, { t: 'error', msg });
const notice = (c, msg) => send(c, { t: 'notice', msg });

function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex') };
}
function checkPw(pw, rec) {
  const h = crypto.scryptSync(pw, rec.salt, 64);
  const want = Buffer.from(rec.hash, 'hex');
  return h.length === want.length && crypto.timingSafeEqual(h, want);
}
function ageGroup(year) {
  const a = new Date().getFullYear() - year;
  return a < 13 ? 'u13' : a < 18 ? '13-17' : '18+';
}
const num = (v, a, b, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : d; };
const str = (v, max) => typeof v === 'string' ? v.slice(0, max) : null;

// Nur bekannte, kleine Profilfelder speichern
function cleanProfile(p) {
  p = p && typeof p === 'object' ? p : {};
  const out = { coins: Math.round(num(p.coins, 0, 1e7, 150)), gems: Math.round(num(p.gems, 0, 1e7, 0)), owned: [], wear: {}, body: {}, shape: {} };
  if (Array.isArray(p.owned)) out.owned = p.owned.map(x => str(x, 30)).filter(Boolean).slice(0, 400);
  if (p.wear && typeof p.wear === 'object') for (const k of ['face', 'hair', 'shirt', 'pants', 'shoes', 'hat', 'acc', 'neck', 'back', 'weapon', 'board', 'wskin']) out.wear[k] = str(p.wear[k], 30);
  if (p.body && typeof p.body === 'object') for (const k of ['head', 'torso', 'arms', 'legs']) out.body[k] = Math.round(num(p.body[k], 0, 15, 0));
  const s = p.shape || {};
  out.shape = { height: num(s.height, 0.85, 1.2, 1), width: num(s.width, 0.85, 1.35, 1), head: num(s.head, 0.85, 1.3, 1) };
  out.gender = p.gender === 'girl' || p.gender === 'boy' ? p.gender : null;
  if (p.boardCustom && typeof p.boardCustom === 'object') {
    const bc = p.boardCustom, col = v => Math.round(num(v, 0, 0xffffff, 0));
    out.boardCustom = { deck: col(bc.deck), grip: col(bc.grip), wheels: col(bc.wheels), accent: col(bc.accent), pattern: ['none', 'stripes', 'flames', 'stars', 'checker', 'dots'].includes(bc.pattern) ? bc.pattern : 'none' };
  }
  return out;
}
const roleOf = u => (D().users[u] && D().users[u].role) || null;
const isAdminU = u => roleOf(u) === 'creator' || roleOf(u) === 'admin';
// Bannen darf nur der Gründer und wem er die Bannerlaubnis gibt.
const canBanU = u => !!u && (D().owner === u || !!(D().users[u] && D().users[u].banPerm));
// Haupt-Erfinder = Rolle 'creator' (höchstens 10). Der Gründer (D().owner) darf als Einziger Haupt-Erfinder löschen.
const MAX_MAIN = 10;
const PRIV_COINS = 3000, PRIV_GEMS = 30;
const mainCount = () => Object.values(D().users).filter(x => x.role === 'creator').length;
const ownerOk = () => !!(D().owner && D().users[D().owner] && D().users[D().owner].role === 'creator');
const bansOf = u => Object.keys(GAMES).filter(g => (D().bans[g] || []).some(b => b.u === u));
const banInfoOf = u => { const o = {}; for (const g of Object.keys(GAMES)) { const b = (D().bans[g] || []).find(x => x.u === u); if (b) o[g] = { by: b.by || null, reason: b.reason || '' }; } return o; };
function adminData() {
  const admins = Object.entries(D().users).filter(([, x]) => x.role).map(([u, x]) => ({ name: x.name, role: x.role, owner: D().owner === u }));
  const bans = {};
  for (const g of Object.keys(GAMES)) bans[g] = (D().bans[g] || []).map(b => ({ name: D().users[b.u] ? D().users[b.u].name : b.u, by: b.by, at: b.at, reason: b.reason || '' }));
  const banners = Object.values(D().users).filter(x => x.banPerm).map(x => x.name);
  return { t: 'adminData', admins, bans, banners };
}
// Abstimmung vom Gründer: läuft nur im Speicher (höchstens 10 Minuten), jeder hat eine Stimme
let poll = null, pollSendT = null, pollEndT = null;
const pollMsg = () => poll && { t: 'poll', id: poll.id, q: poll.q, opts: poll.opts, counts: poll.counts, end: poll.end, by: poll.by, done: !!poll.done, now: now() };
function pollBroadcast(soon) {
  if (soon) { if (!pollSendT) pollSendT = setTimeout(() => { pollSendT = null; pollBroadcast(); }, 400); return; }
  const m = pollMsg() || { t: 'poll', id: 0 }; for (const x of clients) send(x, m);
}
function pollFinish() {
  if (!poll || poll.done) return;
  poll.done = true; clearTimeout(pollEndT); pollBroadcast();
  const id = poll.id; setTimeout(() => { if (poll && poll.id === id) poll = null; }, 12000);
}
function pushAdmins() { for (const [u, c] of online) if (isAdminU(u) || canBanU(u)) send(c, adminData()); }
function meOf(u) {
  const usr = D().users[u];
  return { name: usr.name, age: ageGroup(usr.year), years: new Date().getFullYear() - usr.year, role: usr.role || null, owner: D().owner === u, canBan: canBanU(u), priv: Object.entries(D().priv || {}).filter(([, v]) => v.owner === u && v.end > now()).map(([code, v]) => ({ code, game: v.game, end: v.end })), noOwner: !ownerOk(), bans: bansOf(u), banInfo: banInfoOf(u), mail: (usr.mail || []).filter(m => !m.read).map(m => m.text), profile: usr.profile };
}
const lookOf = u => { const usr = D().users[u], p = usr.profile || {}; return { name: usr.name, role: usr.role || null, owner: D().owner === u, body: p.body, wear: p.wear, shape: p.shape, boardCustom: p.boardCustom || null }; };

// ---------- Freunde & Gruppen ----------
function partyInfo(p) { return { id: p.id, leader: D().users[p.leader].name, members: [...p.members].map(m => D().users[m].name) }; }
function socialOf(u) {
  const usr = D().users[u], c = online.get(u);
  const friends = usr.friends.filter(f => D().users[f]).map(f => {
    const oc = online.get(f);
    return { name: D().users[f].name, role: D().users[f].role || null, online: !!oc, game: oc && oc.room ? oc.room.game : null, room: oc && oc.room ? oc.room.key : null };
  }).sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
  const requests = usr.requests.filter(r => D().users[r]).map(r => D().users[r].name);
  const invites = [...parties.values()].filter(p => p.invited.has(u)).map(p => ({ id: p.id, from: D().users[p.leader].name }));
  return { t: 'social', friends, requests, invites, party: c && c.party ? partyInfo(c.party) : null };
}
function pushSocial(u) { const c = online.get(u); if (c) send(c, socialOf(u)); }
function pushFriends(u) { const usr = D().users[u]; if (usr) for (const f of usr.friends) pushSocial(f); }
function pushParty(p) { for (const m of p.members) pushSocial(m); for (const i of p.invited) pushSocial(i); }
function leaveParty(c) {
  const p = c.party; if (!p) return;
  p.members.delete(c.user); c.party = null;
  if (!p.members.size) parties.delete(p.id);
  else if (p.leader === c.user) p.leader = [...p.members][0];
  pushParty(p); pushSocial(c.user);
}

// ---------- Räume (Mehrspieler) ----------
function leaveRoom(c) {
  const r = c.room; if (!r) return;
  r.players.delete(c); c.room = null; c.state = null;
  for (const o of r.players) send(o, { t: 'playerLeave', id: c.id });
  if (!r.players.size) rooms.delete(r.key);
  if (c.user) pushFriends(c.user);
}
function enterRoom(c, r) {
  r.players.add(c); c.room = r; c.state = null;
  send(c, { t: 'roomJoined', game: r.game, room: r.key, you: c.id, players: [...r.players].filter(o => o !== c).map(o => ({ id: o.id, name: D().users[o.user].name, look: lookOf(o.user) })) });
  for (const o of r.players) if (o !== c) send(o, { t: 'playerJoin', id: c.id, name: D().users[c.user].name, look: lookOf(c.user) });
  pushFriends(c.user);
}
// 10-mal pro Sekunde: Positionen an alle im Raum
setInterval(() => {
  for (const r of rooms.values()) {
    const list = [...r.players].filter(o => o.state).map(o => [o.id, o.state]);
    if (list.length) for (const o of r.players) send(o, { t: 'states', list: list.filter(x => x[0] !== o.id) });
  }
}, 100);

// ---------- Anmelden ----------
function loginAs(c, u) {
  if (c.user && c.user !== u) logoutConn(c);
  c.user = u; online.add(u, c); // andere Geräte bleiben angemeldet
  const token = crypto.randomBytes(24).toString('hex');
  D().tokens[token] = { u, exp: now() + TOKEN_DAYS * 864e5 };
  for (const [k, v] of Object.entries(D().tokens)) if (v.exp < now()) delete D().tokens[k];
  db.save();
  const usr = D().users[u];
  send(c, { t: 'auth', token, me: meOf(u) });
  if (usr && usr.keysPending) { send(c, Object.assign({ t: 'keysGift' }, usr.keysPending)); delete usr.keysPending; db.save(); }
  pushSocial(u); pushFriends(u);
}
function logoutConn(c) {
  if (!c.user) return;
  const u = c.user;
  leaveRoom(c); leaveParty(c);
  for (const p of parties.values()) p.invited.delete(u);
  online.remove(u, c);
  c.user = null;
  pushFriends(u);
}

// Schutz vor zu vielen Versuchen
const regByIp = new Map(), failByName = new Map(), codeTries = new Map();
function tooMany(map, key, limit, ms) {
  const list = (map.get(key) || []).filter(t => now() - t < ms);
  map.set(key, list);
  return list.length >= limit;
}

// ---------- Nachrichten ----------
function handle(c, m) {
  const users = D().users;
  if (m.t !== 'state' && m.t !== 'shot' && m.t !== 'hit') { c.count = (c.count || 0) + 1; if (c.count > 40) return err(c, 'Zu viele Anfragen, bitte kurz warten.'); }
  if (!c.user && !['register', 'login', 'resume'].includes(m.t)) return;
  switch (m.t) {
    case 'register': {
      const name = String(m.name || '').trim(), u = low(name), pw = String(m.password || '');
      const year = Math.round(Number(m.birthYear)), yNow = new Date().getFullYear();
      if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) return err(c, 'Benutzernamen: 3 bis 16 Zeichen, nur Buchstaben ohne Umlaute, Zahlen und _.');
      const pr = nameProblem(name); if (pr) return err(c, pr);
      if (users[u]) return err(c, 'Diesen Benutzernamen gibt es schon.');
      if (pw.length < 8 || pw.length > 100) return err(c, 'Das Passwort braucht mindestens 8 Zeichen.');
      if (!(year >= yNow - 100 && year <= yNow - 5)) return err(c, 'Bitte gib dein echtes Geburtsjahr ein.');
      if (tooMany(regByIp, c.ip, 5, 3600e3)) return err(c, 'Von hier wurden gerade zu viele Konten erstellt. Versuch es später nochmal.');
      regByIp.get(c.ip).push(now());
      users[u] = { name, pw: hashPw(pw), year, created: now(), profile: cleanProfile(m.profile), friends: [], requests: [] };
      db.save();
      return loginAs(c, u);
    }
    case 'login': {
      const u = low(m.name), usr = users[u];
      if (tooMany(failByName, u, 8, 600e3)) return err(c, 'Zu viele falsche Versuche. Warte 10 Minuten.');
      if (!usr || !checkPw(String(m.password || ''), usr.pw)) { failByName.get(u).push(now()); return err(c, 'Benutzername oder Passwort stimmt nicht.'); }
      return loginAs(c, u);
    }
    case 'resume': {
      const tk = D().tokens[String(m.token || '')];
      if (!tk || tk.exp < now() || !users[tk.u]) return send(c, { t: 'loggedOut' });
      delete D().tokens[String(m.token)];
      return loginAs(c, tk.u);
    }
    case 'logout': {
      if (m.token) delete D().tokens[String(m.token)];
      db.save(); logoutConn(c); return send(c, { t: 'loggedOut' });
    }
    case 'profile': {
      users[c.user].profile = cleanProfile(m.profile); db.save();
      if (c.room) for (const o of c.room.players) if (o !== c) send(o, { t: 'look', id: c.id, look: lookOf(c.user) });
      return;
    }
    case 'friendRequest': {
      const t = low(m.name), me = users[c.user], other = users[t];
      if (!other) return err(c, 'Diesen Benutzernamen gibt es nicht.');
      if (t === c.user) return err(c, 'Dich selbst kannst du nicht hinzufügen.');
      if (me.friends.includes(t)) return err(c, other.name + ' ist schon dein Freund.');
      if (me.requests.includes(t)) { // die andere Person hat schon gefragt: direkt Freunde
        me.requests = me.requests.filter(x => x !== t); me.friends.push(t); other.friends.push(c.user);
        db.save(); pushSocial(c.user); pushSocial(t); return notice(c, 'Ihr seid jetzt Freunde!');
      }
      if (!other.requests.includes(c.user)) { other.requests.push(c.user); other.requests = other.requests.slice(-50); }
      db.save(); pushSocial(t);
      const oc = online.get(t); if (oc) notice(oc, me.name + ' möchte dein Freund sein.');
      return notice(c, 'Anfrage an ' + other.name + ' geschickt.');
    }
    case 'friendAnswer': {
      const t = low(m.name), me = users[c.user], other = users[t];
      if (!me.requests.includes(t)) return;
      me.requests = me.requests.filter(x => x !== t);
      if (m.accept && other && me.friends.length < 300) {
        me.friends.push(t); if (!other.friends.includes(c.user)) other.friends.push(c.user);
        const oc = online.get(t); if (oc) notice(oc, me.name + ' hat deine Anfrage angenommen.');
      }
      db.save(); pushSocial(c.user); return pushSocial(t);
    }
    case 'friendRemove': {
      const t = low(m.name), me = users[c.user], other = users[t];
      me.friends = me.friends.filter(x => x !== t);
      if (other) other.friends = other.friends.filter(x => x !== c.user);
      db.save(); pushSocial(c.user); return pushSocial(t);
    }
    case 'partyCreate': {
      leaveParty(c);
      const p = { id: nextId++, leader: c.user, members: new Set([c.user]), invited: new Set() };
      parties.set(p.id, p); c.party = p; return pushSocial(c.user);
    }
    case 'partyInvite': {
      const p = c.party, t = low(m.name);
      if (!p) return err(c, 'Gründe zuerst eine Gruppe.');
      if (!users[c.user].friends.includes(t)) return err(c, 'Du kannst nur Freunde einladen.');
      if (p.members.has(t)) return;
      if (p.members.size >= 8) return err(c, 'Die Gruppe ist voll (8 Leute).');
      p.invited.add(t); pushSocial(t);
      const oc = online.get(t); if (oc) notice(oc, users[c.user].name + ' lädt dich in eine Gruppe ein.');
      return notice(c, 'Einladung an ' + users[t].name + ' geschickt.');
    }
    case 'partyAnswer': {
      const p = parties.get(Number(m.id));
      if (!p || !p.invited.has(c.user)) return err(c, 'Diese Einladung gibt es nicht mehr.');
      p.invited.delete(c.user);
      if (m.accept) { if (c.party !== p) leaveParty(c); p.members.add(c.user); c.party = p; }
      return pushParty(p), pushSocial(c.user);
    }
    case 'partyLeave': return leaveParty(c);
    case 'claimCreator': {
      if (tooMany(codeTries, c.user, 5, 600e3)) return err(c, 'Zu viele Versuche. Warte 10 Minuten.');
      codeTries.get(c.user).push(now());
      if (!CREATOR_CODE) return err(c, 'Auf dem Server ist noch kein Erfinder-Code eingestellt (CREATOR_CODE bei Render).');
      // Groß- und Kleinschreibung egal, weil Handy-Tastaturen oft den ersten Buchstaben groß machen
      const a = Buffer.from(String(m.code || '').trim().toLowerCase()), b = Buffer.from(CREATOR_CODE.toLowerCase());
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return err(c, 'Der Code stimmt nicht.');
      if (users[c.user].role !== 'creator' && mainCount() >= MAX_MAIN) return err(c, 'Es gibt schon ' + MAX_MAIN + ' Haupt-Erfinder. Mehr geht nicht.');
      users[c.user].role = 'creator';
      if (!ownerOk()) D().owner = c.user; // der Erste wird Gründer
      db.save();
      send(c, { t: 'me', me: meOf(c.user) }); send(c, adminData());
      return notice(c, D().owner === c.user ? 'Du bist jetzt Haupt-Erfinder (Gründer)!' : 'Du bist jetzt Haupt-Erfinder!');
    }
    case 'giftCoins': {
      if (roleOf(c.user) !== 'creator') return err(c, 'Münzen schenken können nur Haupt-Erfinder.');
      const t = low(m.name), other = users[t], n = Math.round(num(m.coins, 0, 1e6, 0)), take = !!m.take;
      if (!other) return err(c, 'Diesen Benutzernamen gibt es nicht.');
      if (n < 1) return err(c, 'Gib eine Anzahl zwischen 1 und 1000000 ein.');
      other.profile = cleanProfile(other.profile);
      const had = other.profile.coins, delta = take ? -Math.min(n, had) : n;
      other.profile.coins = Math.min(1e7, had + delta);
      const oc = online.get(t);
      if (oc) send(oc, { t: 'gift', coins: take ? -n : n, from: users[c.user].name });
      else if (!take) { other.mail = other.mail || []; other.mail.push({ text: users[c.user].name + ' hat dir ' + n + ' Münzen geschenkt!', at: now(), read: false }); }
      db.save(); return notice(c, take ? other.name + ' wurden ' + n + ' Münzen weggenommen.' : other.name + ' hat ' + n + ' Münzen bekommen.');
    }
    case 'acctList': {
      if (!D().owner || D().owner !== c.user) return err(c, 'Konten verwalten darf nur der Gründer.');
      const list = Object.entries(users).map(([u, x]) => ({ name: x.name, online: !!online.get(u), role: x.role || null })).sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
      return send(c, { t: 'acctList', list: list.slice(0, 1000), total: list.length });
    }
    case 'acctInfo': {
      if (!D().owner || D().owner !== c.user) return err(c, 'Konten verwalten darf nur der Gründer.');
      const u = low(m.name), x = users[u]; if (!x) return err(c, 'Diesen Spieler gibt es nicht.');
      const p = x.profile || {}, oc = online.get(u);
      return send(c, { t: 'acctInfo', acct: { name: x.name, created: x.created || null, year: x.year, age: new Date().getFullYear() - x.year, role: x.role || null, owner: D().owner === u,
        coins: p.coins || 0, owned: (p.owned || []).length, wear: p.wear || {}, friends: (x.friends || []).filter(f => users[f]).map(f => users[f].name),
        online: !!oc, game: oc && oc.room ? oc.room.game : null, bans: banInfoOf(u) } });
    }
    case 'acctSet': {
      if (!D().owner || D().owner !== c.user) return err(c, 'Konten verwalten darf nur der Gründer.');
      const u = low(m.name), x = users[u]; if (!x) return err(c, 'Diesen Spieler gibt es nicht.');
      const done = [];
      if (m.coins != null) { x.profile = x.profile || cleanProfile({}); x.profile.coins = Math.round(num(m.coins, 0, 1e7, x.profile.coins || 0)); done.push('Münzen auf ' + x.profile.coins + ' gesetzt'); }
      if (m.password != null) {
        const pw = String(m.password); if (pw.length < 8 || pw.length > 100) return err(c, 'Das neue Passwort braucht mindestens 8 Zeichen.');
        x.pw = hashPw(pw);
        // alle alten Anmeldungen dieses Kontos beenden (außer es ist der Gründer selbst)
        if (u !== c.user) { for (const [k, v] of Object.entries(D().tokens)) if (v.u === u) delete D().tokens[k]; const oc = online.get(u); if (oc) { notice(oc, 'Der Gründer hat dein Passwort geändert. Bitte melde dich neu an.'); for (const y of [...oc.all]) { send(y, { t: 'loggedOut' }); logoutConn(y); } } }
        x.mail = (x.mail || []).slice(-20); x.mail.push({ text: 'Der Gründer hat dein Passwort geändert.', at: now(), read: false });
        done.push('neues Passwort gesetzt');
      }
      if (!done.length) return;
      db.save();
      const oc = online.get(u); if (oc) send(oc, { t: 'me', me: meOf(u), setCoins: m.coins != null ? x.profile.coins : undefined });
      send(c, { t: 'acctInfo', acct: null, refresh: x.name });
      return notice(c, x.name + ': ' + done.join(', ') + '.');
    }
    case 'renameUser': {
      // Nur der Gründer darf Konten umbenennen. Alles, was auf den alten Namen zeigt, wird mit umgestellt.
      if (!D().owner || D().owner !== c.user) return err(c, 'Konten umbenennen darf nur der Gründer.');
      const ou = low(m.name), usr = users[ou], newName = String(m.newName || '').trim(), nu = low(newName);
      if (!usr) return err(c, 'Diesen Spieler gibt es nicht.');
      if (!/^[A-Za-z0-9_]{3,16}$/.test(newName)) return err(c, 'Neuer Name: 3 bis 16 Zeichen, nur Buchstaben ohne Umlaute, Zahlen und _.');
      const pr = nameProblem(newName); if (pr) return err(c, pr);
      if (nu !== ou && users[nu]) return err(c, 'Den Namen „' + newName + '“ gibt es schon.');
      const oldName = usr.name;
      usr.name = newName;
      if (nu !== ou) {
        users[nu] = usr; delete users[ou];
        const fix = list => Array.isArray(list) ? list.map(x => x === ou ? nu : x) : list;
        for (const x of Object.values(users)) { x.friends = fix(x.friends); x.requests = fix(x.requests); }
        for (const g of Object.keys(D().bans || {})) for (const b of D().bans[g]) if (b.u === ou) b.u = nu;
        if (D().owner === ou) D().owner = nu;
        for (const tk of Object.values(D().tokens || {})) if (tk.u === ou) tk.u = nu;
        const set = online.m.get(ou);
        if (set) { online.m.delete(ou); online.m.set(nu, set); for (const x of set) x.user = nu; }
        for (const p of parties.values()) {
          if (p.leader === ou) p.leader = nu;
          if (p.members.has(ou)) { p.members.delete(ou); p.members.add(nu); }
          if (p.invited.has(ou)) { p.invited.delete(ou); p.invited.add(nu); }
        }
        failByName.delete(ou);
      }
      db.save();
      const oc = online.get(nu);
      if (oc) { send(oc, { t: 'me', me: meOf(nu) }); if (nu !== c.user) notice(oc, 'Der Gründer hat deinen Namen in „' + newName + '“ geändert. Melde dich ab jetzt mit diesem Namen an.'); }
      pushSocial(nu); pushFriends(nu); pushAdmins();
      return notice(c, '„' + oldName + '“ heißt jetzt „' + newName + '“.');
    }
    case 'adminList': if (isAdminU(c.user) || canBanU(c.user)) send(c, adminData()); return;
    case 'giveAll': {
      // Geschenke an alle, die gerade online sind (auch Gäste)
      if (!D().owner || D().owner !== c.user) return err(c, 'Das darf nur der Gründer.');
      const coins = Math.round(num(m.coins, 0, 1e6, 0)), gems = Math.round(num(m.gems, 0, 1e5, 0)), wins = Math.round(num(m.wins, 0, 1e6, 0)), speed = Math.round(num(m.speed, 0, 1e9, 0));
      if (!coins && !gems && !wins && !speed) return err(c, 'Gib mindestens eine Zahl ein.');
      const from = users[c.user].name;
      for (const x of clients) {
        if (coins) send(x, { t: 'gift', coins, from, all: true });
        if (gems) send(x, { t: 'gemGift', gems, from });
        if (wins || speed) send(x, { t: 'keysGift', speed, wins, all: true });
      }
      return notice(c, 'Alle ' + clients.size + ' Spieler online haben ihr Geschenk bekommen.');
    }
    case 'evPowers': {
      // Kräfte für alle (Fliegen, Unsterblich, Bauen) für eine Zeit, Bannen nie
      if (!D().owner || D().owner !== c.user) return err(c, 'Das darf nur der Gründer.');
      const pw = { fly: !!m.fly, god: !!m.god, build: !!m.build }, min = num(m.minutes, 1, 240, 10);
      if (m.off || (!pw.fly && !pw.god && !pw.build)) delete D().evPowers;
      else D().evPowers = { pw, end: now() + Math.round(min * 60e3), by: users[c.user].name };
      db.save();
      const msg = Object.assign({ t: 'evPowers', now: now() }, D().evPowers || { pw: {}, end: 0 });
      for (const x of clients) send(x, msg);
      return notice(c, D().evPowers ? 'Alle haben jetzt die Kräfte für ' + Math.round(min) + ' Minuten.' : 'Die Kräfte für alle sind aus.');
    }
    case 'gemRain': {
      // Kristall-Regen: auf allen Servern fallen Kristalle in die Welt
      if (!D().owner || D().owner !== c.user) return err(c, 'Das darf nur der Gründer.');
      const n = Math.round(num(m.n, 5, 60, 25)), msg = { t: 'gemRain', id: now(), n, by: users[c.user].name };
      for (const x of clients) send(x, msg);
      return notice(c, 'Kristall-Regen mit ' + n + ' Kristallen gestartet.');
    }
    case 'privCreate': {
      // Privaten Server kaufen: 3000 Münzen oder 30 Kristalle, gilt 24 Stunden
      if (!c.user) return err(c, 'Melde dich zuerst an.');
      const g = String(m.game), usr = users[c.user], prof = usr.profile || (usr.profile = cleanProfile({}));
      if (!GAMES[g]) return err(c, 'Dieses Spiel gibt es nicht.');
      D().priv = D().priv || {};
      for (const [k, v] of Object.entries(D().priv)) if (v.end < now()) delete D().priv[k];
      const mine = Object.values(D().priv).filter(v => v.owner === c.user);
      if (mine.length >= 3) return err(c, 'Du hast schon 3 private Server. Warte, bis einer abläuft.');
      const free = roleOf(c.user) === 'creator';
      if (!free) {
        if (m.pay === 'gems') { if ((prof.gems || 0) < PRIV_GEMS) return err(c, 'Du brauchst ' + PRIV_GEMS + ' Kristalle.'); prof.gems -= PRIV_GEMS; }
        else { if ((prof.coins || 0) < PRIV_COINS) return err(c, 'Du brauchst ' + PRIV_COINS + ' Münzen.'); prof.coins -= PRIV_COINS; }
      }
      const AB = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let code; do { code = ''; for (let i = 0; i < 6; i++) code += AB[crypto.randomInt(AB.length)]; } while (D().priv[code]);
      D().priv[code] = { game: g, owner: c.user, end: now() + 24 * 3600e3 };
      db.save();
      send(c, { t: 'me', me: meOf(c.user), setWallet: { coins: prof.coins, gems: prof.gems || 0 } });
      send(c, { t: 'privMade', code, game: g });
      return notice(c, 'Dein privater Server ist fertig. Code: ' + code);
    }
    case 'privJoin': {
      const code = String(m.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6), pv = (D().priv || {})[code];
      if (!pv || pv.end < now()) return err(c, 'Diesen Code gibt es nicht (oder er ist abgelaufen).');
      if (bansOf(c.user).includes(pv.game)) return err(c, 'Du bist aus ' + GAMES[pv.game] + ' gebannt.');
      return send(c, { t: 'privGo', code, game: pv.game, owner: users[pv.owner] ? users[pv.owner].name : '' });
    }
    case 'pollStart': {
      if (!D().owner || D().owner !== c.user) return err(c, 'Abstimmungen darf nur der Gründer starten.');
      const q = (str(m.q, 80) || '').replace(/\s+/g, ' ').trim();
      const opts = (Array.isArray(m.opts) ? m.opts : []).map(o => (str(o, 24) || '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 4);
      if (!q) return err(c, 'Schreib eine Frage.');
      if (opts.length < 2) return err(c, 'Es braucht mindestens 2 Antworten.');
      const sec = Math.round(num(m.seconds, 10, 600, 60));
      clearTimeout(pollEndT);
      poll = { id: now(), q, opts, counts: opts.map(() => 0), votes: new Map(), end: now() + sec * 1000, by: users[c.user].name };
      pollEndT = setTimeout(pollFinish, sec * 1000);
      pollBroadcast();
      return notice(c, 'Die Abstimmung läuft jetzt bei allen.');
    }
    case 'pollStop': {
      if (!D().owner || D().owner !== c.user) return err(c, 'Das darf nur der Gründer.');
      if (!poll) return;
      if (m.remove) { clearTimeout(pollEndT); poll = null; pollBroadcast(); return notice(c, 'Die Abstimmung wurde entfernt.'); }
      pollFinish(); return notice(c, 'Die Abstimmung wurde beendet.');
    }
    case 'pollVote': {
      if (!poll || poll.done || m.id !== poll.id || now() > poll.end) return;
      const i = Math.round(Number(m.i)); if (!(i >= 0 && i < poll.opts.length)) return;
      const key = c.user || 'gast-' + c.id, old = poll.votes.get(key);
      if (old === i) return;
      if (old != null) poll.counts[old]--;
      poll.votes.set(key, i); poll.counts[i]++;
      send(c, { t: 'pollMine', id: poll.id, i });
      return pollBroadcast(true);
    }
    case 'countdown': {
      // Countdown vom Gründer (z. B. „Admin Abuse in 1h 38m“), alle sehen ihn klein oben im Bild
      if (!D().owner || D().owner !== c.user) return err(c, 'Einen Countdown darf nur der Gründer starten.');
      const title = (str(m.title, 40) || '').replace(/\s+/g, ' ').trim(), min = num(m.minutes, 0, 7 * 24 * 60, 0);
      if (m.off || !title) delete D().countdown;
      else { if (!(min >= 1)) return err(c, 'Gib an, in wie vielen Minuten es losgeht.'); D().countdown = { title, end: now() + Math.round(min * 60e3), by: users[c.user].name }; }
      db.save();
      const msg = D().countdown ? Object.assign({ t: 'countdown', now: now() }, D().countdown) : { t: 'countdown', title: '', now: now() };
      for (const x of clients) send(x, msg);
      return notice(c, D().countdown ? 'Der Countdown läuft jetzt bei allen.' : 'Der Countdown wurde beendet.');
    }
    case 'announce': {
      // Nachricht vom Gründer an alle (auch an alle, die später online kommen, 3 Tage lang)
      if (!D().owner || D().owner !== c.user) return err(c, 'Nachrichten an alle darf nur der Gründer schreiben.');
      const text = (str(m.text, 200) || '').replace(/\s+/g, ' ').trim();
      if (text) D().announce = { text, by: users[c.user].name, at: now() }; else delete D().announce;
      db.save();
      const msg = text ? Object.assign({ t: 'announce', look: lookOf(c.user) }, D().announce) : { t: 'announce', text: '' };
      for (const x of clients) send(x, msg);
      return notice(c, text ? 'Deine Nachricht wurde an alle geschickt.' : 'Die Nachricht wurde entfernt.');
    }
    case 'banPerm': {
      // Nur der Gründer vergibt oder entzieht die Bannerlaubnis.
      if (!D().owner || D().owner !== c.user) return err(c, 'Die Bannerlaubnis vergibt nur der Gründer.');
      const t = low(m.name), other = users[t];
      if (!other) return err(c, 'Diesen Spieler gibt es nicht.');
      if (t === c.user) return err(c, 'Du darfst als Gründer sowieso bannen.');
      const on = !!m.on;
      if (on === !!other.banPerm) return notice(c, other.name + (on ? ' hat die Bannerlaubnis schon.' : ' hat keine Bannerlaubnis.'));
      if (on) other.banPerm = true; else delete other.banPerm;
      const txt = on ? 'Der Gründer hat dir die Bannerlaubnis gegeben. Bitte nutze sie fair!' : 'Der Gründer hat dir die Bannerlaubnis weggenommen.';
      other.mail = (other.mail || []).slice(-20); other.mail.push({ text: txt, at: now(), read: false });
      db.save();
      const oc = online.get(t); if (oc) { send(oc, { t: 'me', me: meOf(t) }); notice(oc, txt); if (on) send(oc, adminData()); }
      pushAdmins(); return notice(c, other.name + (on ? ' darf jetzt bannen.' : ' darf nicht mehr bannen.'));
    }
    case 'keysGive': {
      // Nur der Gründer: Tasten-Rausch Speed und Siege (Shop-Münzen) geben oder wegnehmen.
      if (!D().owner || D().owner !== c.user) return err(c, 'Das darf nur der Gründer.');
      const t = low(m.name), other = users[t];
      if (!other) return err(c, 'Diesen Spieler gibt es nicht.');
      const sg = m.take ? -1 : 1;
      const speed = Math.round(num(m.speed, 0, 1e9, 0)) * sg, wins = Math.round(num(m.wins, 0, 1e7, 0)) * sg;
      if (!speed && !wins) return err(c, 'Gib eine Zahl ein.');
      const oc = online.get(t);
      if (oc) send(oc, { t: 'keysGift', speed, wins });
      else { const pd = other.keysPending || { speed: 0, wins: 0 }; pd.speed += speed; pd.wins += wins; other.keysPending = pd; db.save(); }
      const part = [speed ? Math.abs(speed) + ' Speed' : '', wins ? Math.abs(wins) + ' Siege' : ''].filter(Boolean).join(' und ');
      return notice(c, other.name + (sg > 0 ? ' bekommt ' : ' verliert ') + part + (oc ? '.' : ' (beim nächsten Anmelden).'));
    }
    case 'adminAdd': {
      if (!isAdminU(c.user)) return err(c, 'Das dürfen nur Admins.');
      const t = low(m.name), other = users[t];
      if (!other) return err(c, 'Diesen Benutzernamen gibt es nicht.');
      if (m.main) {
        if (roleOf(c.user) !== 'creator') return err(c, 'Haupt-Erfinder machen können nur Haupt-Erfinder.');
        if (other.role === 'creator') return err(c, other.name + ' ist schon Haupt-Erfinder.');
        if (mainCount() >= MAX_MAIN) return err(c, 'Es gibt schon ' + MAX_MAIN + ' Haupt-Erfinder. Mehr geht nicht.');
        other.role = 'creator'; db.save();
        const oc = online.get(t); if (oc) { send(oc, { t: 'me', me: meOf(t) }); notice(oc, users[c.user].name + ' hat dich zum Haupt-Erfinder gemacht!'); }
        pushAdmins(); return notice(c, other.name + ' ist jetzt Haupt-Erfinder.');
      }
      if (other.role) return err(c, other.name + ' ist schon Admin.');
      other.role = 'admin'; db.save();
      const oc = online.get(t); if (oc) { send(oc, { t: 'me', me: meOf(t) }); notice(oc, users[c.user].name + ' hat dich zum Admin gemacht!'); }
      pushAdmins(); return notice(c, other.name + ' ist jetzt Admin.');
    }
    case 'adminRemove': {
      if (roleOf(c.user) !== 'creator') return err(c, 'Admins löschen können nur Haupt-Erfinder.');
      const t = low(m.name), other = users[t];
      if (!other) return err(c, 'Diesen Benutzernamen gibt es nicht.');
      if (t === c.user) return err(c, 'Dich selbst kannst du nicht löschen.');
      // Der Haupt-Erfinder darf auch andere Erfinder löschen
      if (other.role === 'creator' && D().owner !== c.user) return err(c, 'Haupt-Erfinder löschen kann nur der Gründer.');
      if (other.role === 'creator') { delete other.role; db.save(); const oc = online.get(t); if (oc) { send(oc, { t: 'me', me: meOf(t) }); notice(oc, 'Du bist kein Haupt-Erfinder mehr.'); } pushAdmins(); return notice(c, other.name + ' ist kein Haupt-Erfinder mehr.'); }
      if (other.role !== 'admin') return err(c, other.name + ' ist kein Admin.');
      delete other.role; db.save();
      const oc = online.get(t); if (oc) { send(oc, { t: 'me', me: meOf(t) }); notice(oc, 'Du bist kein Admin mehr.'); }
      pushAdmins(); return notice(c, other.name + ' ist kein Admin mehr.');
    }
    case 'ban': {
      if (!canBanU(c.user)) return err(c, 'Bannen darf nur der Gründer oder wer seine Bannerlaubnis hat.');
      const t = low(m.name), other = users[t], g = String(m.game);
      if (!other || !GAMES[g]) return err(c, 'Diesen Spieler gibt es nicht.');
      if (t === D().owner) return err(c, 'Den Gründer kann man nicht bannen.');
      if (isAdminU(t) && D().owner !== c.user) return err(c, 'Admins und Haupt-Erfinder kann nur der Gründer bannen.');
      const reason = (str(m.reason, 140) || '').replace(/\s+/g, ' ').trim();
      D().bans[g] = D().bans[g] || [];
      const old = D().bans[g].find(b => b.u === t);
      if (old) { if (reason) old.reason = reason; } else D().bans[g].push({ u: t, by: users[c.user].name, at: now(), reason });
      const why = old ? old.reason || '' : reason;
      db.save();
      const oc = online.get(t);
      if (oc) { send(oc, { t: 'banned', game: g, by: users[c.user].name, reason: why }); send(oc, { t: 'me', me: meOf(t) }); for (const x of oc.all) if (x.room && x.room.game === g) leaveRoom(x); }
      else { other.mail = (other.mail || []).slice(-20); other.mail.push({ text: '!! Du wurdest aus „' + GAMES[g] + '“ gebannt.' + (why ? ' Grund: ' + why : '') + ' Alle anderen Spiele kannst du weiter spielen.', at: now(), read: false }); }
      pushAdmins(); return notice(c, other.name + ' wurde aus ' + GAMES[g] + ' gebannt.');
    }
    case 'unban': {
      if (!canBanU(c.user)) return err(c, 'Zurückholen darf nur der Gründer oder wer seine Bannerlaubnis hat.');
      const t = low(m.name), g = String(m.game), list = D().bans[g] || [];
      if (!list.some(b => b.u === t)) return;
      D().bans[g] = list.filter(b => b.u !== t);
      if (users[t]) {
        users[t].mail = (users[t].mail || []).slice(-20);
        users[t].mail.push({ text: 'Gute Nachricht! Du darfst wieder in „' + GAMES[g] + '“ spielen. Viel Spaß und bleib fair!', at: now(), read: false });
        const oc = online.get(t); if (oc) send(oc, { t: 'me', me: meOf(t) });
      }
      db.save(); pushAdmins(); return notice(c, (users[t] ? users[t].name : t) + ' darf wieder in ' + GAMES[g] + '.');
    }
    case 'mailRead': { for (const ml of users[c.user].mail || []) ml.read = true; db.save(); return; }
    case 'join': {
      if (!GAMES[m.game]) return;
      if (bansOf(c.user).includes(m.game)) { const bi = banInfoOf(c.user)[m.game] || {}; return send(c, { t: 'banned', game: m.game, by: bi.by || null, reason: bi.reason || '' }); }
      { const usr = D().users[c.user]; if (usr && GAME_AGE[m.game] && !usr.role && new Date().getFullYear() - usr.year < GAME_AGE[m.game]) return err(c, GAMES[m.game] + ' ist erst ab ' + GAME_AGE[m.game] + ' Jahren.'); }
      leaveRoom(c);
      let r = null;
      if (typeof m.room === 'string' && m.room.startsWith('priv-')) {
        // Privater Server: nur mit gültigem Code, nie mit Fremden gemischt
        const code = m.room.slice(5), pv = (D().priv || {})[code];
        if (!pv || pv.end < now() || pv.game !== m.game) return err(c, 'Diesen privaten Server gibt es nicht mehr.');
        r = rooms.get(m.room);
        if (r && r.players.size >= ROOM_MAX) return err(c, 'Der private Server ist voll.');
        if (!r) { r = { key: m.room, game: m.game, players: new Set(), priv: code }; rooms.set(r.key, r); }
      }
      if (!r) r = m.room ? rooms.get(String(m.room)) : null;
      if (!r || r.game !== m.game || r.players.size >= ROOM_MAX) r = [...rooms.values()].find(x => x.game === m.game && !x.priv && x.players.size < ROOM_MAX);
      if (!r) { r = { key: m.game + '-' + (nextId++), game: m.game, players: new Set() }; rooms.set(r.key, r); }
      enterRoom(c, r);
      // Die Gruppe kommt mit, wenn der Gruppenleiter ein Spiel startet
      const p = c.party;
      if (p && p.leader === c.user) for (const mu of p.members) {
        const mc = online.get(mu);
        if (mu !== c.user && mc && (!mc.room || mc.room.key !== r.key)) send(mc.primary, { t: 'partyGo', game: m.game, room: r.key, from: users[c.user].name });
      }
      return;
    }
    case 'leave': return leaveRoom(c);
    case 'state': {
      if (!c.room || !m.s || typeof m.s !== 'object') return;
      const s = m.s, st = { x: num(s.x, -500, 500, 0), y: num(s.y, -100, 200, 0), z: num(s.z, -500, 500, 0), f: num(s.f, -50, 50, 0), m: s.m ? 1 : 0, a: s.a ? 1 : 0, d: s.d ? 1 : 0 };
      if (s.c !== undefined && s.c !== null) { st.c = num(s.c, -1e4, 1e4, 0); st.v = Math.round(num(s.v, 0, 9, 0)); st.w = num(s.w, 0, 1, 0); }
      if (s.p) st.p = Math.round(num(s.p, 0, 9, 0));
      c.state = st; return;
    }
    // Kämpfen gegen andere Spieler im selben Raum (Box-Ring, Blaster-Arena)
    case 'hit': case 'ko': case 'shot': {
      const r = c.room;
      if (!r || !['fight', 'blaster'].includes(r.game)) return;
      const name = D().users[c.user].name;
      if (m.t === 'shot') {
        const v = a => Array.isArray(a) && a.length === 3 ? a.map(x => num(x, -500, 500, 0)) : null, a = v(m.a), b = v(m.b);
        if (!a || !b) return;
        const t1 = now(); if (t1 - (c.lastShot || 0) < 50) return; c.lastShot = t1;
        for (const o of r.players) if (o !== c) send(o, { t: 'shot', a, b, col: Math.round(num(m.col, 0, 0xffffff, 0xffffff)) });
        return;
      }
      const target = [...r.players].find(o => o.id === Number(m.id) && o !== c);
      if (!target) return;
      if (m.t === 'hit') {
        const t0 = now(); if (t0 - (c.lastHit || 0) < 60) return; c.lastHit = t0;
        return send(target, { t: 'hit', from: name, id: c.id, dmg: Math.round(num(m.dmg, 1, 25, 5)), up: m.up ? 1 : 0 });
      }
      return send(target, { t: 'ko', from: name });
    }
  }
}

// ---------- Verbindungen ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32 * 1024, verifyClient: info => hasAccess(info.req) });
wss.on('connection', (ws, req) => {
  const c = { ws, id: nextId++, user: null, room: null, state: null, party: null, count: 0, alive: true, ip: String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim() };
  clients.add(c);
  if (poll) send(c, pollMsg());
  const ev = dbReady && D().evPowers; if (ev && ev.end > now()) send(c, Object.assign({ t: 'evPowers', now: now() }, ev));
  const cd = dbReady && D().countdown; if (cd && now() < cd.end + 15 * 60e3) send(c, Object.assign({ t: 'countdown', now: now() }, cd));
  const an = dbReady && D().announce; if (an && now() - an.at < 3 * 864e5) send(c, Object.assign({ t: 'announce', look: D().users[D().owner] ? lookOf(D().owner) : null }, an));
  ws.on('pong', () => { c.alive = true; });
  ws.on('message', raw => { let m; try { m = JSON.parse(raw); } catch (e) { return; } if (!m || typeof m.t !== 'string') return; if (!dbReady) return err(c, 'Der Server startet noch. Bitte kurz warten und neu laden.'); handle(c, m); });
  ws.on('close', () => { logoutConn(c); clients.delete(c); });
});
setInterval(() => { for (const c of clients) c.count = 0; }, 1000);
setInterval(() => {
  for (const c of clients) {
    if (!c.alive) { c.ws.terminate(); continue; }
    c.alive = false; try { c.ws.ping(); } catch (e) {}
  }
}, 30000);

// Erst die Website starten (damit Render sofort „Live“ meldet), dann die Datenbank verbinden.
// Antwortet die Datenbank nicht gleich (z. B. weil Neon schläft), wird es immer wieder versucht, statt abzustürzen.
let dbReady = false;
server.listen(PORT, () => console.log('Klotzwelt läuft auf Port ' + PORT));
(async function connectDb(tries = 1) {
  try { await db.load(); dbReady = true; console.log('Bereit.'); }
  catch (e) {
    console.error('Datenbank noch nicht erreichbar (Versuch ' + tries + '):', e.message);
    setTimeout(() => connectDb(tries + 1), Math.min(30000, 2000 * tries));
  }
})();

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { await db.flush(); process.exit(0); });
