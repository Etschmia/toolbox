/* Server für tools.martuni.de (Toolbox)
   Einzige serverseitige Funktion: "Geheimnisse" (Burn-after-read).
   Der Browser verschlüsselt den Text (AES-GCM, WebCrypto) — hier landet nur
   Chiffrat + Metadaten als JSON in data/. Der Schlüssel steckt im URL-Fragment
   (#...), das der Browser nie mitsendet: Der Server kann nichts lesen.

   Ablauf-Regeln:
     mode "once"   → beim ersten Öffnen ausgeliefert und sofort gelöscht
     mode "hours"  → beim ersten Öffnen startet die Uhr; nach N Stunden gelöscht
     ungeöffnet    → nach MAX_UNOPENED_DAYS gelöscht

   Lokal dient der Server auch als statischer Fallback (Produktion: Caddy). */

'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dns = require('node:dns');
const net = require('node:net');
const tls = require('node:tls');

const PORT = process.env.PORT || 8341;
const HOST = '127.0.0.1';
const DATA_DIR = path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const DESIGN_DIR = path.join(__dirname, 'design');
const MAX_BODY = 256 * 1024;                     // 256 KB Chiffrat
const MAX_UNOPENED_DAYS = 7;
const MAX_HOURS = 24 * 7;                        // längste Lesefrist nach 1. Öffnen
const CREATE_LIMIT_PER_HOUR = 60;                // pro IP
const SHORT_DIR = path.join(DATA_DIR, 'short');
const HOOK_DIR = path.join(DATA_DIR, 'hook');
const HOOK_TTL_MS = 24 * 3600000;                // Webhook-Bins leben 24 Stunden
const HOOK_MAX_REQUESTS = 50;                    // gespeicherte Anfragen pro Bin
const HOOK_MAX_BODY = 64 * 1024;                 // 64 KB pro Anfrage
const DNS_LIMIT_PER_HOUR = 120;                  // pro IP
const RESERVED_CODES = ['s', 'h', 'qr', 'scan', 'secret', 'short', 'textile', 'markup',
  'lib', 'api', 'design', 'index', 'open', 'style', 'common', 'crypto', 'i18n',
  'image', 'dns', 'json', 'time', 'pass', 'diff', 'hash', 'card', 'ics', 'fen', 'hook',
  'toolbox-lib', 'favicon', 'robots', 'ip'];
const TOOLS_KEY = process.env.TOOLS_KEY || '';    // Schlüssel fürs Anlegen von Kurzlinks

fs.mkdirSync(SHORT_DIR, { recursive: true });
fs.mkdirSync(HOOK_DIR, { recursive: true });
if (!TOOLS_KEY) console.warn('WARNUNG: TOOLS_KEY nicht gesetzt — Kurzlinks anlegen ist gesperrt');

const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
function newId(len = 12) {
  let id = '';
  for (let i = 0; i < len; i++) id += ID_ALPHABET[crypto.randomInt(ID_ALPHABET.length)];
  return id;
}

function filePath(id) { return path.join(DATA_DIR, id + '.json'); }

function readRecord(id) {
  try { return JSON.parse(fs.readFileSync(filePath(id), 'utf8')); } catch (e) { return null; }
}

function burn(id) {
  try { fs.unlinkSync(filePath(id)); } catch (e) { /* schon weg */ }
}

/* Ist der Datensatz noch gültig? Wenn nicht: löschen und null zurückgeben. */
function liveRecord(id) {
  const rec = readRecord(id);
  if (!rec) return null;
  const now = Date.now();
  if (rec.expiresAt && now >= rec.expiresAt) { burn(id); return null; }
  if (!rec.firstRead && now >= rec.created + MAX_UNOPENED_DAYS * 86400000) { burn(id); return null; }
  return rec;
}

function cleanup() {
  for (const f of fs.readdirSync(DATA_DIR)) {
    if (f.endsWith('.json')) liveRecord(f.slice(0, -5));
  }
  for (const f of fs.readdirSync(HOOK_DIR)) {
    if (!f.endsWith('.json')) continue;
    const rec = readHook(f.slice(0, -5));
    if (!rec || Date.now() >= rec.expiresAt) {
      try { fs.unlinkSync(path.join(HOOK_DIR, f)); } catch (e) { /* schon weg */ }
    }
  }
}
cleanup();
setInterval(cleanup, 15 * 60 * 1000).unref();

/* Einfaches Rate-Limit (pro IP und Zweck, gleitende Stunde) */
const createHits = new Map();
function rateLimited(ip, bucket = 'create', limit = CREATE_LIMIT_PER_HOUR) {
  const key = bucket + '|' + ip;
  const now = Date.now();
  const arr = (createHits.get(key) || []).filter((t) => t > now - 3600000);
  if (arr.length >= limit) { createHits.set(key, arr); return true; }
  arr.push(now);
  createHits.set(key, arr);
  return false;
}
setInterval(() => {
  const cut = Date.now() - 3600000;
  for (const [key, arr] of createHits) {
    const keep = arr.filter((t) => t > cut);
    if (keep.length) createHits.set(key, keep); else createHits.delete(key);
  }
}, 10 * 60 * 1000).unref();

function clientIp(req) {
  /* Hinter Caddy ist remoteAddress 127.0.0.1; Caddy hängt die echte
     Client-IP ans Ende von X-Forwarded-For an. Der erste Eintrag wäre
     vom Client fälschbar, deshalb der letzte. */
  const xff = req.headers['x-forwarded-for'];
  const parts = xff ? String(xff).split(',').map((x) => x.trim()).filter(Boolean) : [];
  return ((parts.length ? parts[parts.length - 1] : req.socket.remoteAddress) || '?').replace(/^::ffff:/, '');
}

function keyOk(given) {
  if (!TOOLS_KEY || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(TOOLS_KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* Kein Browser (curl, wget, httpie …)? Alle Browser senden „Mozilla/…“. */
function isCli(req) { return !/Mozilla\//.test(req.headers['user-agent'] || ''); }

/* Eigene IP als Text — für curl/wget auf / und für /ip */
function sendIpText(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : clientIp(req) + '\n');
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

function readBody(req, res, cb) {
  let size = 0;
  let done = false;
  const chunks = [];
  req.on('data', (c) => {
    if (done) return;
    size += c.length;
    if (size > MAX_BODY) {
      done = true;
      sendJson(res, 413, { error: 'Zu groß (max. 256 KB)', code: 'too_large' });
      req.destroy();
      return;
    }
    chunks.push(c);
  });
  req.on('error', () => { done = true; });
  req.on('end', () => {
    if (done || res.writableEnded) return;
    done = true;
    let payload;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'); } catch (e) {
      return sendJson(res, 400, { error: 'Ungültiges JSON', code: 'bad_json' });
    }
    cb(payload);
  });
}

const B64 = /^[A-Za-z0-9+/=_-]+$/;


/* ---------- DNS- und SSL-Check ---------- */

/* Nur öffentliche Hostnamen: kein IP-Literal, kein localhost, keine
   internen Endungen. Der TLS-Check verbindet sich ausschließlich mit der
   zuvor aufgelösten, als öffentlich geprüften IP (kein SSRF auf interne
   Ziele, kein DNS-Rebinding zwischen Prüfung und Verbindung). */
function validHostname(name) {
  if (typeof name !== 'string') return false;
  const h = name.trim().toLowerCase().replace(/\.$/, '');
  if (h.length < 4 || h.length > 253 || !h.includes('.')) return false;
  if (net.isIP(h)) return false;
  if (h === 'localhost' || /\.(local|internal|lan|home|corp|intranet)$/.test(h)) return false;
  return h.split('.').every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l)) &&
    /[a-z]/.test(h.split('.').pop());
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 240 ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) ||
      (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) ||
      ip === '255.255.255.255';
  }
  if (net.isIPv6(ip)) {
    const h = ip.toLowerCase();
    if (h === '::' || h === '::1') return true;
    if (h.startsWith('::ffff:')) return isPrivateIp(h.slice(7));
    const first = parseInt(h.split(':')[0] || '0', 16);
    return (first & 0xffc0) === 0xfe80 || (first & 0xfe00) === 0xfc00 || (first & 0xff00) === 0xff00;
  }
  return true; // unbekannt = nicht verbinden
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms).unref())]);
}

async function dnsLookup(host) {
  /* Nur „gibt es nicht“ zählt als leer. Timeouts, SERVFAIL usw. werden je
     Typ gemeldet; schlägt alles fehl, wirft die Funktion (→ dns_failed). */
  const failed = [];
  const q = async (type, fn) => {
    try { return await withTimeout(fn(), 4000); } catch (e) {
      if (e.code !== 'ENODATA' && e.code !== 'ENOTFOUND') failed.push(type);
      return null;
    }
  };
  const [a, aaaa, mx, txt, cname, ns, dmarc] = await Promise.all([
    q('A', () => dns.promises.resolve4(host)),
    q('AAAA', () => dns.promises.resolve6(host)),
    q('MX', () => dns.promises.resolveMx(host)),
    q('TXT', () => dns.promises.resolveTxt(host)),
    q('CNAME', () => dns.promises.resolveCname(host)),
    q('NS', () => dns.promises.resolveNs(host)),
    q('DMARC', () => dns.promises.resolveTxt('_dmarc.' + host)),
  ]);
  if (failed.length === 7) throw new Error('DNS-Abfrage fehlgeschlagen');
  const txtFlat = (txt || []).map((r) => r.join(''));
  return {
    host,
    a: a || [], aaaa: aaaa || [],
    mx: (mx || []).sort((x, y) => x.priority - y.priority),
    txt: txtFlat,
    spf: txtFlat.filter((r) => /^v=spf1/i.test(r)),
    dmarc: (dmarc || []).map((r) => r.join('')).filter((r) => /^v=DMARC1/i.test(r)),
    cname: cname || [], ns: ns || [],
    failed,
  };
}

function tlsCheck(host, ip) {
  return new Promise((resolve) => {
    const sock = tls.connect({
      host: ip, port: 443, servername: host, rejectUnauthorized: false, timeout: 4000,
    }, () => {
      const cert = sock.getPeerCertificate();
      const authorized = sock.authorized;
      sock.destroy();
      if (!cert || !cert.subject) return resolve(null);
      resolve({
        authorized,
        authError: authorized ? null : String(sock.authorizationError || ''),
        subject: cert.subject.CN || null,
        issuer: cert.issuer && (cert.issuer.O || cert.issuer.CN) || null,
        validFrom: cert.valid_from, validTo: cert.valid_to,
        daysLeft: Math.floor((new Date(cert.valid_to) - Date.now()) / 86400000),
        san: cert.subjectaltname || null,
        fingerprint256: cert.fingerprint256 || null,
      });
    });
    sock.on('timeout', () => { sock.destroy(); resolve(null); });
    sock.on('error', () => resolve(null));
  });
}

/* ---------- Webhook-Test (Bins) ---------- */

function hookPath(id) { return path.join(HOOK_DIR, id + '.json'); }
function readHook(id) {
  try { return JSON.parse(fs.readFileSync(hookPath(id), 'utf8')); } catch (e) { return null; }
}
function writeHook(id, rec) {
  fs.writeFileSync(hookPath(id), JSON.stringify(rec), { mode: 0o600 });
}
function hookKeyOk(rec, given) {
  if (!rec || typeof given !== 'string' || !given) return false;
  const hash = crypto.createHash('sha256').update(given).digest();
  const stored = Buffer.from(rec.keyHash, 'hex');
  return stored.length === hash.length && crypto.timingSafeEqual(stored, hash);
}

/* Ansichtsschlüssel aus „Authorization: Bearer <viewKey>“. Bewusst nicht aus
   der URL: Die steht im Access-Log; diesen Header schwärzt Caddy dort. */
function hookViewKey(req) {
  const h = /^Bearer (\S+)$/i.exec(req.headers.authorization || '');
  return h ? h[1] : null;
}

/* Header, deren Wert vermutlich Zugangsdaten enthält */
const SECRET_HEADER = /cookie|authoriz|authentic|(^|[-_])auth([-_]|$)|token|secret|passw|credential|(api|access|private)[-_]?key/i;

/* Eingehende Anfrage an /h/<id> aufzeichnen. Antwortet immer schlicht mit
   200 (oder 404/413), leitet nichts weiter und führt nichts aus. */
function handleHookCapture(req, res, id) {
  const rec = readHook(id);
  if (!rec || Date.now() >= rec.expiresAt) {
    if (rec) { try { fs.unlinkSync(hookPath(id)); } catch (e) { /* egal */ } }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Unbekannt oder abgelaufen');
  }
  if (rateLimited(clientIp(req), 'hook-capture', 600)) {
    res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Zu viele Anfragen');
  }
  let size = 0;
  let done = false;
  const chunks = [];
  req.on('data', (c) => {
    if (done) return;
    size += c.length;
    if (size > HOOK_MAX_BODY) {
      done = true;
      res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Zu groß (max. 64 KB)');
      req.destroy();
      return;
    }
    chunks.push(c);
  });
  req.on('error', () => { done = true; });
  req.on('end', () => {
    if (done || res.writableEnded) return;
    done = true;
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) {
      // Zugangsdaten nicht im Klartext speichern
      headers[k] = SECRET_HEADER.test(k) ? '•••' : String(v).slice(0, 1024);
    }
    const fresh = readHook(id);
    if (!fresh || Date.now() >= fresh.expiresAt) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Unbekannt oder abgelaufen');
    }
    fresh.requests.push({
      at: Date.now(),
      method: req.method,
      path: String(req.url).slice(0, 2048),
      ip: clientIp(req),
      headers,
      body: Buffer.concat(chunks).toString('utf8').slice(0, HOOK_MAX_BODY),
    });
    fresh.requests = fresh.requests.slice(-HOOK_MAX_REQUESTS);
    try { writeHook(id, fresh); } catch (e) { /* best effort */ }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('OK');
  });
}

function handleApi(req, res) {
  const url = req.url.split('?')[0];

  // GET /api/ip — eigene IP + Adressfamilie (für die Statuszeile)
  if (req.method === 'GET' && url === '/api/ip') {
    const ip = clientIp(req);
    return sendJson(res, 200, { ip, family: ip.includes(':') ? 6 : 4 });
  }

  // POST /api/secret — Chiffrat ablegen
  if (req.method === 'POST' && url === '/api/secret') {
    if (rateLimited(clientIp(req))) return sendJson(res, 429, { error: 'Zu viele Anfragen — später erneut versuchen', code: 'rate_limited' });
    return readBody(req, res, (p) => {
      if (!p || typeof p.ct !== 'string' || typeof p.iv !== 'string' || !B64.test(p.ct) || !B64.test(p.iv) ||
          p.ct.length > MAX_BODY || p.iv.length < 12 || p.iv.length > 32 ||
          (p.salt !== undefined && (typeof p.salt !== 'string' || p.salt.length > 64))) {
        return sendJson(res, 400, { error: 'Erwartet: { ct, iv, mode, hours? }', code: 'bad_payload' });
      }
      const mode = p.mode === 'hours' ? 'hours' : 'once';
      let hours = 0;
      if (mode === 'hours') {
        hours = Number(p.hours);
        if (!Number.isFinite(hours) || hours < 0.25 || hours > MAX_HOURS) {
          return sendJson(res, 400, { error: `Frist zwischen 0,25 und ${MAX_HOURS} Stunden`, code: 'bad_hours', params: { max: MAX_HOURS } });
        }
      }
      let id = newId();
      while (fs.existsSync(filePath(id))) id = newId();
      const rec = {
        version: 1,
        created: Date.now(),
        mode,
        hours,
        pass: !!p.pass,            // zusätzlich passphrasengeschützt (nur Anzeige-Hinweis)
        salt: typeof p.salt === 'string' && B64.test(p.salt) ? p.salt : undefined,
        iv: p.iv,
        ct: p.ct,
        firstRead: null,
        expiresAt: null,
      };
      fs.writeFileSync(filePath(id), JSON.stringify(rec), { mode: 0o600 });
      return sendJson(res, 201, { id, maxUnopenedDays: MAX_UNOPENED_DAYS });
    });
  }

  // GET /api/secret/<id> — Metadaten (für die Bestätigungsseite; kein Chiffrat)
  let m = req.method === 'GET' && url.match(/^\/api\/secret\/([A-Za-z0-9]{12})$/);
  if (m) {
    const rec = liveRecord(m[1]);
    if (!rec) return sendJson(res, 404, { error: 'Unbekannt, abgelaufen oder bereits gelesen', code: 'gone' });
    return sendJson(res, 200, {
      mode: rec.mode, hours: rec.hours, pass: rec.pass,
      opened: !!rec.firstRead, expiresAt: rec.expiresAt,
    });
  }

  // POST /api/secret/<id>/open — Chiffrat ausliefern; "once" wird dabei gelöscht,
  // "hours" startet beim ersten Öffnen die Frist
  m = req.method === 'POST' && url.match(/^\/api\/secret\/([A-Za-z0-9]{12})\/open$/);
  if (m) {
    const id = m[1];
    const rec = liveRecord(id);
    if (!rec) return sendJson(res, 404, { error: 'Unbekannt, abgelaufen oder bereits gelesen', code: 'gone' });
    if (rec.mode === 'once') {
      burn(id);
    } else if (!rec.firstRead) {
      rec.firstRead = Date.now();
      rec.expiresAt = rec.firstRead + rec.hours * 3600000;
      fs.writeFileSync(filePath(id), JSON.stringify(rec), { mode: 0o600 });
    }
    return sendJson(res, 200, {
      ct: rec.ct, iv: rec.iv, salt: rec.salt, pass: rec.pass,
      mode: rec.mode, expiresAt: rec.expiresAt,
    });
  }

  // DELETE /api/secret/<id> — Absender/Empfänger vernichtet vorzeitig
  m = req.method === 'DELETE' && url.match(/^\/api\/secret\/([A-Za-z0-9]{12})$/);
  if (m) { burn(m[1]); return sendJson(res, 200, { ok: true }); }

  /* ---------- Kurzlinks ---------- */

  // POST /api/short { url, key, code? } — anlegen (nur mit Schlüssel)
  if (req.method === 'POST' && url === '/api/short') {
    if (rateLimited(clientIp(req))) return sendJson(res, 429, { error: 'Zu viele Anfragen', code: 'rate_limited' });
    return readBody(req, res, (p) => {
      if (!p || !keyOk(p.key)) {
        return sendJson(res, 403, { error: 'Schlüssel fehlt oder ist falsch', code: 'bad_key' });
      }
      let target;
      try { target = new URL(String(p.url)); } catch (e) { target = null; }
      if (!target || !/^https?:$/.test(target.protocol) || target.username || target.password ||
          String(p.url).length > 4096) {
        return sendJson(res, 400, { error: 'Bitte eine http(s)-Adresse angeben', code: 'bad_url' });
      }
      let code = newId(6);
      while (fs.existsSync(path.join(SHORT_DIR, code + '.json'))) code = newId(6);
      if (p.code) {
        if (!/^[A-Za-z0-9_-]{3,32}$/.test(p.code)) return sendJson(res, 400, { error: 'Wunschkürzel: 3–32 Zeichen, a–z A–Z 0–9 _ -', code: 'bad_code' });
        if (RESERVED_CODES.includes(p.code.toLowerCase()) ||
            fs.existsSync(path.join(SHORT_DIR, p.code + '.json'))) {
          return sendJson(res, 409, { error: 'Kürzel ist schon vergeben', code: 'code_taken' });
        }
        code = p.code;
      }
      fs.writeFileSync(path.join(SHORT_DIR, code + '.json'),
        JSON.stringify({ url: target.href, created: Date.now(), hits: 0 }), { mode: 0o600 });
      return sendJson(res, 201, { code });
    });
  }

  // GET /api/short/<code> — Ziel + Zähler (für die Vorschau/Statistik)
  m = req.method === 'GET' && url.match(/^\/api\/short\/([A-Za-z0-9_-]{3,32})$/);
  if (m) {
    const rec = readShort(m[1]);
    if (!rec) return sendJson(res, 404, { error: 'Unbekanntes Kürzel', code: 'unknown_code' });
    return sendJson(res, 200, rec);
  }


  /* ---------- DNS- und SSL-Check ---------- */

  // POST /api/dns { host } — öffentliche DNS-Einträge + TLS-Zertifikat
  if (req.method === 'POST' && url === '/api/dns') {
    if (rateLimited(clientIp(req), 'dns', DNS_LIMIT_PER_HOUR)) {
      return sendJson(res, 429, { error: 'Zu viele Anfragen — später erneut versuchen', code: 'rate_limited' });
    }
    return readBody(req, res, async (p) => {
      const host = p && typeof p.host === 'string' ? p.host.trim().toLowerCase().replace(/\.$/, '') : '';
      if (!validHostname(host)) {
        return sendJson(res, 400, { error: 'Bitte einen öffentlichen Hostnamen angeben (z. B. example.org)', code: 'bad_host' });
      }
      try {
        const result = await dnsLookup(host);
        const ips = [...result.a, ...result.aaaa];
        result.privateIps = ips.filter(isPrivateIp);
        const publicIp = ips.find((ip) => !isPrivateIp(ip));
        result.tls = publicIp ? await tlsCheck(host, publicIp) : null;
        return sendJson(res, 200, result);
      } catch (e) {
        return sendJson(res, 502, { error: 'Abfrage fehlgeschlagen', code: 'dns_failed' });
      }
    });
  }

  /* ---------- Webhook-Test ---------- */

  // POST /api/hook { key } — Bin anlegen (nur mit Schlüssel, wie Kurzlinks)
  if (req.method === 'POST' && url === '/api/hook') {
    if (rateLimited(clientIp(req))) return sendJson(res, 429, { error: 'Zu viele Anfragen', code: 'rate_limited' });
    return readBody(req, res, (p) => {
      if (!p || !keyOk(p.key)) return sendJson(res, 403, { error: 'Schlüssel fehlt oder ist falsch', code: 'bad_key' });
      let id = newId();
      while (fs.existsSync(hookPath(id))) id = newId();
      const viewKey = crypto.randomBytes(24).toString('base64url');
      const rec = {
        version: 1,
        created: Date.now(),
        expiresAt: Date.now() + HOOK_TTL_MS,
        keyHash: crypto.createHash('sha256').update(viewKey).digest('hex'),
        requests: [],
      };
      writeHook(id, rec);
      return sendJson(res, 201, { id, viewKey, expiresAt: rec.expiresAt });
    });
  }

  // GET /api/hook/<id> (Authorization: Bearer <viewKey>) — aufgezeichnete Anfragen
  m = req.method === 'GET' && url.match(/^\/api\/hook\/([A-Za-z0-9]{12})$/);
  if (m) {
    const rec = readHook(m[1]);
    if (!rec || Date.now() >= rec.expiresAt || !hookKeyOk(rec, hookViewKey(req))) {
      return sendJson(res, 404, { error: 'Unbekannt, abgelaufen oder falscher Schlüssel', code: 'gone' });
    }
    return sendJson(res, 200, { created: rec.created, expiresAt: rec.expiresAt, requests: rec.requests });
  }

  // DELETE /api/hook/<id> (Authorization: Bearer <viewKey>) — Bin löschen
  m = req.method === 'DELETE' && url.match(/^\/api\/hook\/([A-Za-z0-9]{12})$/);
  if (m) {
    const rec = readHook(m[1]);
    if (!rec || !hookKeyOk(rec, hookViewKey(req))) {
      return sendJson(res, 404, { error: 'Unbekannt oder falscher Schlüssel', code: 'gone' });
    }
    try { fs.unlinkSync(hookPath(m[1])); } catch (e) { /* schon weg */ }
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { error: 'Unbekannte API-Route' });
}

function readShort(code) {
  try { return JSON.parse(fs.readFileSync(path.join(SHORT_DIR, code + '.json'), 'utf8')); } catch (e) { return null; }
}

/* GET /<code> — Weiterleitung. Zähler wird best-effort hochgezählt. */
function handleRedirect(req, res) {
  const code = req.url.split('?')[0].slice(1);
  const rec = readShort(code);
  if (!rec) return false;
  rec.hits = (rec.hits || 0) + 1;
  rec.lastHit = Date.now();
  try { fs.writeFileSync(path.join(SHORT_DIR, code + '.json'), JSON.stringify(rec), { mode: 0o600 }); } catch (e) { /* egal */ }
  res.writeHead(302, { Location: rec.url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.end();
  return true;
}

/* ---------- statischer Fallback (nur lokal relevant) ---------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.md': 'text/markdown; charset=utf-8',
};

function serveStatic(req, res) {
  let urlPath;
  try { urlPath = decodeURIComponent(req.url.split('?')[0]); } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Ungültige Adresse');
  }
  if (/^\/s\/[A-Za-z0-9]+$/.test(urlPath)) urlPath = '/open.html';   // Geheimnis-Links
  let file;
  if (urlPath.startsWith('/design/')) {
    file = path.join(DESIGN_DIR, urlPath.slice('/design/'.length));
    if (!file.startsWith(DESIGN_DIR + path.sep)) file = null;
  } else {
    let rel = urlPath === '/' ? 'index.html' : urlPath.slice(1);
    file = path.join(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR + path.sep)) file = null;
    // /qr → qr.html, /secret → secret.html
    if (file && !fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html';
  }
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Nicht gefunden');
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  });
  fs.createReadStream(file).pipe(res);
}

http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) return handleApi(req, res);
  const hookMatch = req.url.split('?')[0].match(/^\/h\/([A-Za-z0-9]{12})$/);
  if (hookMatch) return handleHookCapture(req, res, hookMatch[1]);
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  const p = req.url.split('?')[0];
  if (p === '/ip' || (p === '/' && isCli(req))) return sendIpText(req, res);
  if (/^\/[A-Za-z0-9_-]{3,32}$/.test(req.url.split('?')[0]) && handleRedirect(req, res)) return;
  serveStatic(req, res);
}).listen(PORT, HOST, () => {
  console.log(`toolbox-Server läuft auf http://${HOST}:${PORT}`);
});
