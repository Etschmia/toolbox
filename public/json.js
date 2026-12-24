/* JSON / JWT / Base64 / URL — rein clientseitig (ToolboxLib).
   Nutzerdaten landen ausschließlich per textContent im DOM. */
'use strict';

buildTopbar('nav.json');

const $ = (id) => document.getElementById(id);
const input = $('input');

let lastAction = null;   // für langchange: letzte Aktion still wiederholen
let outputText = '';
let jwtTexts = { header: '', payload: '' };

function mode() { return document.querySelector('input[name=mode]:checked').value; }

function showError(text) {
  $('err').hidden = !text;
  $('err').textContent = text || '';
  if (text) showOk(null);
}
function showOk(text) {
  $('ok').hidden = !text;
  $('ok').textContent = text || '';
}

function showSingle(text) {
  outputText = text;
  $('output').textContent = text;
  $('result').hidden = false;
  $('result-single').hidden = false;
  $('result-jwt').hidden = true;
}

function needInput() {
  if (input.value.trim()) return true;
  showError(t('json.emptyInput'));
  return false;
}

function lib() {
  if (window.ToolboxLib) return window.ToolboxLib;
  showError(t('json.libMissing'));
  return null;
}

/* --- JSON --- */

/* Position aus der Parser-Fehlermeldung ziehen („… at position 42"),
   in Zeile/Spalte umrechnen und die Stelle in der Eingabe markieren. */
function jsonError(e, text, silent) {
  const m = /position (\d+)/i.exec(e.message || '');
  if (!m) { showError(t('json.err', { msg: e.message })); return; }
  const pos = Math.min(Number(m[1]), text.length);
  const before = text.slice(0, pos);
  const line = before.split('\n').length;
  const col = pos - before.lastIndexOf('\n');
  showError(t('json.errPos', { line, col, msg: e.message }));
  if (!silent) {
    input.focus();
    input.setSelectionRange(pos, Math.min(pos + 1, text.length));
  }
}

function parseJson(silent) {
  try {
    return { ok: true, value: JSON.parse(input.value) };
  } catch (e) {
    jsonError(e, input.value, silent);
    return { ok: false };
  }
}

function typeKey(v) {
  if (v === null) return 'json.typeNull';
  if (Array.isArray(v)) return 'json.typeArray';
  const s = typeof v;
  return 'json.type' + s[0].toUpperCase() + s.slice(1);
}

function runJson(action, silent) {
  if (!needInput()) return;
  const { ok, value } = parseJson(silent);
  if (!ok) return;
  showError(null);
  if (action === 'validate') {
    showOk(t('json.valid', { type: t(typeKey(value)) }));
    return;
  }
  const L = lib();
  if (!L) return;
  showOk(null);
  const indent = $('indent').value === 'tab' ? '\t' : ' '.repeat(Number($('indent').value));
  // Auf Textebene formatieren: JSON.stringify(value) würde große Zahlen runden.
  showSingle(L.formatJson(input.value, action === 'minify' ? '' : indent));
}

/* --- JWT (nur dekodieren, keine Signaturprüfung!) --- */

function asPrettyJson(v) {
  if (typeof v === 'string') {
    try { return JSON.stringify(JSON.parse(v), null, 2); } catch (e) { return v; }
  }
  return JSON.stringify(v, null, 2);
}

function runJwt() {
  const L = lib();
  if (!L || !needInput()) return;
  let decoded;
  try {
    decoded = L.decodeJwt(input.value.trim());
  } catch (e) {
    showError(t('json.err', { msg: e.message }));
    return;
  }
  showError(null);
  showOk(null);
  jwtTexts = { header: asPrettyJson(decoded.header), payload: asPrettyJson(decoded.payload) };
  $('jwt-header').textContent = jwtTexts.header;
  $('jwt-payload').textContent = jwtTexts.payload;
  $('result').hidden = false;
  $('result-single').hidden = true;
  $('result-jwt').hidden = false;
  renderClaims(decoded.payload);
}

/* iat/exp/nbf als lesbare Zeiten zeigen (rein informativ, ungeprüft). */
function renderClaims(payload) {
  const box = $('jwt-claims');
  box.textContent = '';
  const rows = [];
  if (payload && typeof payload === 'object') {
    for (const [claim, key] of [['iat', 'json.claimIat'], ['nbf', 'json.claimNbf'], ['exp', 'json.claimExp']]) {
      if (typeof payload[claim] === 'number') rows.push([key, payload[claim]]);
    }
  }
  box.hidden = !rows.length;
  for (const [key, sec] of rows) {
    const dt = el('dt', {}, t(key));
    const dd = el('dd', { class: 'mono' },
      new Date(sec * 1000).toLocaleString(I18N.locale, { dateStyle: 'medium', timeStyle: 'medium' }));
    box.append(dt, dd);
  }
  if (payload && typeof payload.exp === 'number') {
    const expired = payload.exp * 1000 < Date.now();
    box.append(el('dt', {}, t('json.claimStatus')),
      el('dd', {}, t(expired ? 'json.expired' : 'json.notExpired')));
  }
}

/* --- Base64 / URL --- */

function runCodec(action) {
  const L = lib();
  if (!L || !needInput()) return;
  const m = mode();
  try {
    const fn = m === 'base64'
      ? (action === 'encode' ? L.base64EncodeUtf8 : L.base64DecodeUtf8)
      : (action === 'encode' ? L.urlEncode : L.urlDecode);
    showError(null);
    showOk(null);
    // Beim Dekodieren umgebende Leerzeichen/Zeilenumbrüche ignorieren.
    showSingle(fn(action === 'decode' ? input.value.trim() : input.value));
  } catch (e) {
    showError(t('json.err', { msg: e.message }));
  }
}

/* --- Verdrahtung --- */

const PLACEHOLDERS = { json: 'json.phJson', jwt: 'json.phJwt', base64: 'json.phBase64', url: 'json.phUrl' };
const HINTS = { base64: 'json.base64Hint', url: 'json.urlHint' };

function syncMode() {
  const m = mode();
  $('actions-json').hidden = m !== 'json';
  $('actions-jwt').hidden = m !== 'jwt';
  $('actions-codec').hidden = m !== 'base64' && m !== 'url';
  $('jwt-warn').hidden = m !== 'jwt';
  input.placeholder = t(PLACEHOLDERS[m]);
  const hint = $('mode-hint');
  hint.hidden = !HINTS[m];
  hint.textContent = HINTS[m] ? t(HINTS[m]) : '';
  showError(null);
  showOk(null);
  $('result').hidden = true;
  lastAction = null;
}

function run(action, silent) {
  lastAction = action;
  if (mode() === 'json') runJson(action, silent);
  else if (mode() === 'jwt') runJwt();
  else runCodec(action);
}

document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', syncMode));
$('btn-format').addEventListener('click', () => run('format'));
$('btn-minify').addEventListener('click', () => run('minify'));
$('btn-validate').addEventListener('click', () => run('validate'));
$('btn-jwt').addEventListener('click', () => run('jwt'));
$('btn-encode').addEventListener('click', () => run('encode'));
$('btn-decode').addEventListener('click', () => run('decode'));
$('indent').addEventListener('change', () => { if (lastAction === 'format') run('format', true); });
$('btn-copy').addEventListener('click', () => copyText(outputText));
$('btn-copy-header').addEventListener('click', () => copyText(jwtTexts.header));
$('btn-copy-payload').addEventListener('click', () => copyText(jwtTexts.payload));

syncMode();
document.addEventListener('langchange', () => {
  const keep = lastAction;
  const hadResult = !$('result').hidden;
  syncMode();
  // Ergebnis in der neuen Sprache neu erzeugen (ohne Fokus zu stehlen).
  if (keep && input.value.trim()) run(keep, true);
  else if (!hadResult) $('result').hidden = true;
});
