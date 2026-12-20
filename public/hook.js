/* Webhook-Test: Bin anlegen (mit Schlüssel), Anfragen anzeigen.
   Die Ansicht braucht den viewKey; er bleibt nur in dieser Seite (und im
   URL-Fragment, damit Neuladen geht — Fragmente gehen nie an den Server). */
'use strict';

buildTopbar('nav.hook');
const $ = (id) => document.getElementById(id);
const LS_KEY = 'tools.martuni.shortkey';
let current = null; // { id, viewKey, expiresAt }
let pollTimer = null;

$('key').value = localStorage.getItem(LS_KEY) || '';
function showErr(msg) { const e = $('err'); e.textContent = msg; e.hidden = !msg; }

function showBin() {
  const url = `${location.origin}/h/${current.id}`;
  $('link').textContent = url;
  $('expiry').textContent = t('hook.expires', { date: fmtDateTime(current.expiresAt) });
  $('curl').textContent = `curl -X POST ${url} -H 'Content-Type: application/json' -d '{"test":true}'`;
  $('result').hidden = false;
  history.replaceState(null, '', `#${current.id}.${current.viewKey}`);
  loadRequests();
  clearInterval(pollTimer);
  pollTimer = setInterval(loadRequests, 5000);
}

async function loadRequests() {
  if (!current) return;
  let r;
  try {
    r = await fetch(`/api/hook/${current.id}?key=${encodeURIComponent(current.viewKey)}`, { cache: 'no-store' });
  } catch (e) { return; }
  if (!r.ok) {
    clearInterval(pollTimer);
    $('requests').replaceChildren(el('p', { class: 'hint' }, t('hook.gone')));
    return;
  }
  const j = await r.json();
  const box = $('requests');
  if (!j.requests.length) {
    box.replaceChildren(el('p', { class: 'hint' }, t('hook.empty')));
    return;
  }
  box.replaceChildren(...j.requests.slice().reverse().map((req) => {
    const head = el('summary', {},
      el('strong', { class: 'mono' }, req.method + ' '),
      el('span', { class: 'mono' }, req.path),
      ' · ' + fmtDateTime(req.at) + ' · ' + req.ip);
    const headerText = Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\n');
    const det = el('details', { class: 'hook-req' }, head,
      el('pre', { class: 'mono' }, headerText));
    if (req.body) det.append(el('pre', { class: 'mono' }, req.body));
    return det;
  }));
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
  await fetch(`/api/hook/${current.id}?key=${encodeURIComponent(current.viewKey)}`, { method: 'DELETE' });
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
  current = { id: m[1], viewKey: m[2], expiresAt: Date.now() };
  showBin();
}
