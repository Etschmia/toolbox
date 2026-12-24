/* Webhook-Test: Bin anlegen (mit Schlüssel), Anfragen anzeigen.
   Die Ansicht braucht den viewKey; er bleibt nur in dieser Seite (und im
   URL-Fragment, damit Neuladen geht — Fragmente gehen nie an den Server). */
'use strict';

buildTopbar('nav.hook');
const $ = (id) => document.getElementById(id);
const LS_KEY = 'tools.martuni.shortkey';
let current = null; // { id, viewKey, expiresAt }
let pollTimer = null;
const shown = new Map(); // Anfrage (als JSON) -> <details>, damit Aufgeklapptes offen bleibt

$('key').value = localStorage.getItem(LS_KEY) || '';
function showErr(msg) { const e = $('err'); e.textContent = msg; e.hidden = !msg; }

/* Schlüssel im Authorization-Header statt in der URL: URLs landen im
   Access-Log, diesen Header schwärzt Caddy dort. */
function binFetch(bin, options = {}) {
  return fetch(`/api/hook/${bin.id}`, {
    ...options, cache: 'no-store', headers: { Authorization: `Bearer ${bin.viewKey}` },
  });
}

function showExpiry() {
  $('expiry').textContent = current.expiresAt
    ? t('hook.expires', { date: fmtDateTime(current.expiresAt) }) : '';
}

function showBin() {
  const url = `${location.origin}/h/${current.id}`;
  $('link').textContent = url;
  showExpiry();
  $('curl').textContent = `curl -X POST ${url} -H 'Content-Type: application/json' -d '{"test":true}'`;
  $('result').hidden = false;
  history.replaceState(null, '', `#${current.id}.${current.viewKey}`);
  shown.clear();
  $('requests').replaceChildren();
  loadRequests();
  clearInterval(pollTimer);
  pollTimer = setInterval(loadRequests, 5000);
}

async function loadRequests() {
  if (!current) return;
  const bin = current;
  let r, j;
  try {
    r = await binFetch(bin);
    if (r.ok) j = await r.json();
  } catch (e) { return; }
  if (bin !== current) return;             // inzwischen gelöscht oder neu angelegt
  if (!r.ok) {
    if (r.status !== 404) return;          // vorübergehender Fehler: weiter pollen
    clearInterval(pollTimer);
    shown.clear();
    $('requests').replaceChildren(el('p', { class: 'hint' }, t('hook.gone')));
    return;
  }
  current.expiresAt = j.expiresAt;
  showExpiry();
  renderRequests(j.requests);
}

/* Nur Unterschiede ins DOM bringen: vorhandene Einträge bleiben unberührt
   (Aufklappzustand, Textauswahl, Scrollposition). */
function renderRequests(requests) {
  const box = $('requests');
  if (!requests.length) {
    shown.clear();
    box.replaceChildren(el('p', { class: 'hint' }, t('hook.empty')));
    return;
  }
  if (!shown.size) box.replaceChildren();  // Hinweistext entfernen
  const wanted = new Map();
  for (const req of requests) {
    const json = JSON.stringify(req);
    let key = json;
    for (let i = 1; wanted.has(key); i++) key = json + '#' + i;
    wanted.set(key, req);
  }
  for (const [key, node] of shown) {
    if (!wanted.has(key)) { node.remove(); shown.delete(key); }
  }
  for (const [key, req] of wanted) {       // älteste zuerst, neue kommen nach oben
    if (shown.has(key)) continue;
    const head = el('summary', {},
      el('strong', { class: 'mono' }, req.method + ' '),
      el('span', { class: 'mono' }, req.path),
      ' · ' + fmtDateTime(req.at) + ' · ' + req.ip);
    const headerText = Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\n');
    const det = el('details', { class: 'hook-req' }, head,
      el('pre', { class: 'mono' }, headerText));
    if (req.body) det.append(el('pre', { class: 'mono' }, req.body));
    shown.set(key, det);
    box.prepend(det);
  }
}

$('form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  showErr('');
  const key = $('key').value;
  if (!key) return showErr(t('short.noKey'));
  const btn = $('btn-create');
  btn.disabled = true;
  try {
    const r = await fetch('/api/hook', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    if (!r.ok) throw new Error(await apiError(r));
    localStorage.setItem(LS_KEY, key);
    current = await r.json();
    showBin();
    copyText($('link').textContent, t('hook.copied'));
  } catch (e) {
    showErr(e.message || t('unknownErr'));
  } finally { btn.disabled = false; }
});

$('btn-copy').addEventListener('click', () => copyText($('link').textContent, t('hook.copied')));
$('btn-refresh').addEventListener('click', loadRequests);
$('btn-delete').addEventListener('click', async () => {
  if (!current) return;
  showErr('');
  const bin = current;
  try {
    const r = await binFetch(bin, { method: 'DELETE' });
    if (!r.ok && r.status !== 404) throw new Error(await apiError(r));   // 404: schon weg
  } catch (e) {
    showErr(t('hook.deleteFail', { msg: e.message }));
    return;
  }
  if (bin !== current) return;
  clearInterval(pollTimer);
  current = null;
  history.replaceState(null, '', location.pathname);
  $('result').hidden = true;
  toast(t('hook.deleted'));
});
document.addEventListener('langchange', () => { if (current) { showBin(); } });

// Aus dem Fragment wiederherstellen (#<id>.<viewKey>)
const m = location.hash.slice(1).match(/^([A-Za-z0-9]{12})\.([A-Za-z0-9_-]+)$/);
if (m) {
  current = { id: m[1], viewKey: m[2], expiresAt: null };   // kommt mit loadRequests
  showBin();
}
