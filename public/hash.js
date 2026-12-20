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

async function compute(bytes) {
  const mine = ++seq;
  $('err').hidden = true;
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
    if (mine !== seq) return;
    console.warn(e);
    hashes = null;
    $('results').hidden = true;
    $('err').textContent = t('hash.err');
    $('err').hidden = false;
  }
  verdict();
}

function fromText() {
  source = { kind: 'text' };
  $('warn').hidden = true;
  showSource();
  compute(new TextEncoder().encode($('text').value));
}

async function fromFile(file) {
  if (!file) return;
  source = { kind: 'file', name: file.name, size: file.size };
  showSource();
  if (file.size > WARN_BYTES) {
    $('warn').textContent = t('hash.tooBig', { size: fmtSize(file.size) });
    $('warn').hidden = false;
  } else {
    $('warn').hidden = true;
  }
  try {
    compute(await file.arrayBuffer());
  } catch (e) {
    console.warn(e);
    $('err').textContent = t('hash.err');
    $('err').hidden = false;
  }
}

function verdict() {
  const box = $('verdict');
  const want = $('expected').value.toLowerCase().replace(/[^0-9a-f]/g, '');
  if (!want || !hashes) { box.hidden = true; return; }
  const algo = Object.keys(hashes).find((k) => hashes[k] === want);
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
