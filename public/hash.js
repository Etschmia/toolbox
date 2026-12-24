/* SHA-256 / SHA-512 — rein clientseitig per WebCrypto.
   crypto.subtle.digest braucht den ganzen Buffer am Stück (kein Streaming),
   deshalb die Größenwarnung bei großen Dateien. */
'use strict';

buildTopbar('nav.hash');

const $ = (id) => document.getElementById(id);
const WARN_BYTES = 100 * 1024 * 1024;
let hashes = null;        // { 'SHA-256': hex, 'SHA-512': hex }
let source = null;        // { kind:'text' } | { kind:'file', name, size }
let timer;
let seq = 0;              // verwirft veraltete Ergebnisse bei schnellem Tippen

function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fmtSize(n) {
  if (n < 1024) return n + ' B';
  const units = ['KB', 'MB', 'GB'];
  let v = n;
  let i = -1;
  do { v /= 1024; i++; } while (v >= 1024 && i < units.length - 1);
  return v.toLocaleString(I18N.locale, { maximumFractionDigits: 1 }) + ' ' + units[i];
}

function showSource() {
  if (!source) { $('source').textContent = ''; return; }
  $('source').textContent = source.kind === 'file'
    ? t('hash.sourceFile', { name: source.name, size: fmtSize(source.size) })
    : t('hash.sourceText', { size: fmtSize(new TextEncoder().encode($('text').value).length) });
}

/* Neue Berechnung beginnen: macht alle laufenden ungültig. */
function begin() {
  clearTimeout(timer);
  $('err').hidden = true;
  return ++seq;
}

function clearHashes() {
  hashes = null;
  $('results').hidden = true;
  verdict();
}

function fail(e) {
  console.warn(e);
  clearHashes();
  $('err').textContent = t('hash.err');
  $('err').hidden = false;
}

async function compute(bytes, mine) {
  try {
    const [h256, h512] = await Promise.all([
      crypto.subtle.digest('SHA-256', bytes),
      crypto.subtle.digest('SHA-512', bytes),
    ]);
    if (mine !== seq) return;
    hashes = { 'SHA-256': toHex(h256), 'SHA-512': toHex(h512) };
    $('out-256').textContent = hashes['SHA-256'];
    $('out-512').textContent = hashes['SHA-512'];
    $('results').hidden = false;
  } catch (e) {
    if (mine === seq) fail(e);
    return;
  }
  verdict();
}

function fromText() {
  const mine = begin();
  source = { kind: 'text' };
  $('warn').hidden = true;
  showSource();
  compute(new TextEncoder().encode($('text').value), mine);
}

async function fromFile(file) {
  if (!file) return;
  const mine = begin();
  clearHashes();
  source = { kind: 'file', name: file.name, size: file.size };
  showSource();
  if (file.size > WARN_BYTES) {
    $('warn').textContent = t('hash.tooBig', { size: fmtSize(file.size) });
    $('warn').hidden = false;
  } else {
    $('warn').hidden = true;
  }
  let bytes;
  try {
    bytes = await file.arrayBuffer();
  } catch (e) {
    if (mine === seq) fail(e);
    return;
  }
  if (mine === seq) compute(bytes, mine);
}

function verdict() {
  const box = $('verdict');
  const input = $('expected').value;
  if (!input.trim() || !hashes) { box.hidden = true; return; }
  const want = ToolboxLib.extractHashes(input);
  const algo = Object.keys(hashes).find((k) => want.includes(hashes[k]));
  box.className = 'alert ' + (algo ? 'alert-ok' : 'alert-err');
  box.textContent = algo ? t('hash.match', { algo }) : t('hash.noMatch');
  box.hidden = false;
}

$('text').addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(fromText, 150);
});
$('expected').addEventListener('input', verdict);
$('copy-256').addEventListener('click', () => hashes && copyText(hashes['SHA-256']));
$('copy-512').addEventListener('click', () => hashes && copyText(hashes['SHA-512']));

const drop = $('drop');
drop.addEventListener('click', () => $('file').click());
drop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); }
});
$('file').addEventListener('change', (e) => { fromFile(e.target.files[0]); e.target.value = ''; });
for (const ev of ['dragenter', 'dragover']) {
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('dragging'); });
}
for (const ev of ['dragleave', 'drop']) {
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('dragging'); });
}
drop.addEventListener('drop', (e) => fromFile(e.dataTransfer.files[0]));

fromText();
document.addEventListener('langchange', () => { showSource(); verdict(); });
