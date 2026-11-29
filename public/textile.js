/* Textile ⇄ Markdown — Oberfläche. Die Umwandlung selbst steckt in markup.js. */
'use strict';

buildTopbar('nav.textile');

const $ = (id) => document.getElementById(id);
const LS = 'tools.martuni.textile';
const MAX_FILE = 5 * 1024 * 1024;
const src = $('src'), out = $('out'), preview = $('preview');
let fileStem = '';
let extHint = null;          // 'textile' | 'markdown' aus der Dateiendung
let useHtml = false;
let result = null;           // { out, issues, dir, how }
let timer;

const SAMPLE_TEXTILE = `{{toc}}

h1. Projekt-Notizen

h2(#setup). Einrichtung

Das ist *fett*, _kursiv_, -gestrichen-, +eingefügt+ und @inline code@.
Siehe #42, [[Wiki|Startseite]] und "Dokumentation":https://example.com/docs.

p>. Rechtsbündiger Absatz mit %{color:#c00}roter Schrift%.

* Punkt
** Unterpunkt
# erster Schritt
# zweiter Schritt

|_. Name |_. Wert |
| Version |>. 2.4 |
|\\2. zwei Spalten breit |

bq. Ein Zitat.

<pre><code class="ruby">
puts "Hallo"
</code></pre>

!screenshot.png(Bildschirmfoto)!

Mehr dazu in der Fußnote[1].

fn1. Text der Fußnote.`;

const SAMPLE_MD = `# Projekt-Notizen

Das ist **fett**, *kursiv*, ~~gestrichen~~ und \`inline code\`.
Siehe #42, [[Wiki|Startseite]] und [Dokumentation](https://example.com/docs).

- Punkt
  - Unterpunkt
- [x] erledigt

1. erster Schritt
2. zweiter Schritt

| Name | Wert |
|:-----|-----:|
| Version | 2.4 |

> Ein Zitat.

\`\`\`ruby
puts "Hallo"
\`\`\`

H<sub>2</sub>O und E = mc<sup>2</sup>.

Mehr dazu in der Fußnote[^1].

[^1]: Text der Fußnote.`;

const radio = (name) => document.querySelector(`input[name=${name}]:checked`).value;
const setRadio = (name, v) => { const r = document.querySelector(`input[name=${name}][value="${v}"]`); if (r) r.checked = true; };

/* --- Richtung bestimmen --- */
function direction() {
  const mode = radio('dir');
  if (mode !== 'auto') return { dir: mode, how: 'manual' };
  if (!src.value.trim()) return { dir: null, how: 'empty' };
  if (extHint) return { dir: extHint === 'textile' ? 't2m' : 'm2t', how: 'ext' };
  const d = Markup.detect(src.value);
  if (!d.format) return { dir: 't2m', how: 'none' };
  return { dir: d.format === 'textile' ? 't2m' : 'm2t', how: 'detect' };
}

function convert() {
  const d = direction();
  if (!src.value.trim()) result = { out: '', issues: [], dir: d.dir, how: d.how };
  else {
    try {
      const r = d.dir === 'm2t' ? Markup.mdToTextile(src.value) : Markup.textileToMarkdown(src.value, { html: useHtml });
      result = { ...r, dir: d.dir, how: d.how };
    } catch (e) {
      console.error(e);
      result = { out: '', issues: [], dir: d.dir, how: d.how, error: e.message };
    }
  }
  out.value = result.out;
  render();
  save();
}

function schedule() { clearTimeout(timer); timer = setTimeout(convert, 140); }

/* --- Anzeige --- */
function render() {
  const r = result || { out: '', issues: [], dir: null, how: 'empty' };
  const fromTx = r.dir !== 'm2t';
  const inName = r.dir ? (fromTx ? 'Textile' : 'Markdown') : '';
  const outName = r.dir ? (fromTx ? 'Markdown' : 'Textile') : '';

  const badge = $('detected');
  badge.hidden = r.how === 'empty' || r.how === 'manual';
  badge.className = 'badge' + (r.how === 'none' ? ' badge-warn' : '');
  if (r.how === 'detect') badge.textContent = t('tx.detected', { f: inName });
  else if (r.how === 'ext') badge.textContent = t('tx.detectedExt', { f: inName });
  else if (r.how === 'none') badge.textContent = t('tx.detectedNone');

  $('src-label').textContent = t('tx.input') + (inName ? ' · ' + inName : '');
  $('out-label').textContent = t('tx.output') + (outName ? ' · ' + outName : '');
  const lines = src.value ? src.value.split('\n').length : 0;
  $('src-meta').textContent = src.value ? t('tx.meta', { lines, chars: src.value.length }) : '';

  $('btn-copy').textContent = t('tx.copy', { f: outName || 'Text' });
  $('btn-download').textContent = t('tx.download', { ext: fromTx ? '.md' : '.textile' });
  $('btn-copy').disabled = $('btn-download').disabled = !r.out;

  renderPreview();
  renderIssues();
}

function renderPreview() {
  const on = radio('view') === 'preview';
  out.hidden = on;
  preview.hidden = !on;
  $('preview-note').hidden = !on;
  if (!on) return;
  const r = result || {};
  const md = r.dir === 'm2t' ? src.value : r.out || '';
  preview.innerHTML = md.trim()
    ? DOMPurify.sanitize(marked.parse(md, { gfm: true, breaks: true }))
    : `<p class="hint">${t('tx.previewEmpty')}</p>`;
}

function renderIssues() {
  const box = $('issues');
  const r = result;
  if (r && r.error) {
    box.hidden = false;
    box.className = 'alert alert-err tx-issues';
    box.replaceChildren(el('div', {}, t('tx.failed', { msg: r.error })));
    return;
  }
  if (!r || !r.issues.length) { box.hidden = true; box.replaceChildren(); return; }
  const fromTx = r.dir !== 'm2t';
  const resolved = fromTx && useHtml;
  const groups = new Map();
  for (const is of r.issues) {
    if (!groups.has(is.kind)) groups.set(is.kind, []);
    groups.get(is.kind).push(is.line);
  }
  box.hidden = false;
  box.className = 'alert tx-issues ' + (resolved ? 'alert-info' : 'alert-warn');
  const n = r.issues.length;
  const list = el('ul', { class: 'tx-issue-list' });
  for (const [kind, lns] of groups) {
    const refs = [];
    lns.slice(0, 12).forEach((ln, k) => {
      if (k) refs.push(', ');
      refs.push(el('button', { type: 'button', class: 'linkish mono', title: t('tx.jump'), onclick: () => jumpTo(ln) }, String(ln + 1)));
    });
    if (lns.length > 12) refs.push(' …');
    list.append(el('li', {}, el('strong', {}, t('tx.k.' + kind)), ' — ', tn('tx.line', lns.length), ' ', ...refs));
  }
  const actions = el('div', { class: 'btn-row tx-issue-actions' });
  if (fromTx) {
    actions.append(el('button', { type: 'button', class: 'btn ' + (resolved ? 'btn-outline' : 'btn-primary'), onclick: () => { useHtml = !useHtml; convert(); } },
      t(resolved ? 'tx.noHtml' : 'tx.useHtml')));
    actions.append(el('span', { class: 'hint' }, t(resolved ? 'tx.htmlOnHint' : 'tx.htmlHint')));
  } else {
    actions.append(el('span', { class: 'hint' }, t('tx.m2tNote')));
  }
  box.replaceChildren(
    el('span', { html: resolved ? ICONS.info : ICONS.warn }),
    el('div', { class: 'tx-issue-body' },
      el('div', { class: 'tx-issue-title' }, tn(resolved ? 'tx.issuesHtml' : 'tx.issues', n)),
      list, actions));
}

function jumpTo(line) {
  const lines = src.value.split('\n');
  const start = lines.slice(0, line).join('\n').length + (line ? 1 : 0);
  src.focus();
  src.setSelectionRange(start, start + (lines[line] || '').length);
  const lh = parseFloat(getComputedStyle(src).lineHeight) || 20;
  src.scrollTop = Math.max(0, line * lh - src.clientHeight / 3);
}

/* --- Speichern im Browser (nur lokal) --- */
function save() {
  try {
    localStorage.setItem(LS, JSON.stringify({
      src: src.value.length <= 200000 ? src.value : '', dir: radio('dir'), html: useHtml, ext: extHint, stem: fileStem,
    }));
  } catch (e) { /* voll oder gesperrt — egal */ }
}

function restore() {
  try {
    const s = JSON.parse(localStorage.getItem(LS) || '{}');
    if (s.src) src.value = s.src;
    if (s.dir) setRadio('dir', s.dir);
    useHtml = !!s.html;
    extHint = s.src ? s.ext || null : null;
    fileStem = s.src ? s.stem || '' : '';
  } catch (e) { /* kaputt — ignorieren */ }
}

/* --- Dateien --- */
async function loadFile(file) {
  if (!file) return;
  if (file.size > MAX_FILE) { toast(t('tx.tooBig')); return; }
  let text;
  try { text = await file.text(); } catch (e) { toast(t('tx.readFail')); return; }
  if (text.includes('\u0000')) { toast(t('tx.notText')); return; }
  const m = file.name.match(/^(.*?)(?:\.([^.]+))?$/);
  fileStem = m[1] || 'konvertiert';
  const ext = (m[2] || '').toLowerCase();
  extHint = ext === 'textile' ? 'textile' : ['md', 'markdown', 'mdown', 'mkd'].includes(ext) ? 'markdown' : null;
  src.value = text.replace(/^﻿/, '');
  convert();
  toast(t('tx.loaded', { name: file.name }));
}

function download() {
  if (!result || !result.out) return;
  const fromTx = result.dir !== 'm2t';
  const blob = new Blob([result.out], { type: fromTx ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (fileStem || 'konvertiert') + (fromTx ? '.md' : '.textile');
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* --- Ereignisse --- */
src.addEventListener('input', schedule);
src.addEventListener('paste', () => { extHint = null; });
$('dir').addEventListener('change', convert);
$('view').addEventListener('change', renderPreview);
$('file').addEventListener('change', (e) => { loadFile(e.target.files[0]); e.target.value = ''; });
$('btn-copy').addEventListener('click', () => result && copyText(result.out));
$('btn-download').addEventListener('click', download);
$('btn-clear').addEventListener('click', () => { src.value = ''; extHint = null; fileStem = ''; convert(); src.focus(); });
$('btn-sample').addEventListener('click', () => {
  src.value = radio('dir') === 'm2t' ? SAMPLE_MD : SAMPLE_TEXTILE;
  extHint = null; fileStem = '';
  convert();
});

const hasFiles = (ev) => ev.dataTransfer && [...ev.dataTransfer.types].includes('Files');
document.addEventListener('dragover', (ev) => { if (!hasFiles(ev)) return; ev.preventDefault(); document.body.classList.add('dragging'); });
document.addEventListener('dragleave', (ev) => { if (!ev.relatedTarget) document.body.classList.remove('dragging'); });
document.addEventListener('drop', (ev) => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  document.body.classList.remove('dragging');
  const f = ev.dataTransfer && ev.dataTransfer.files[0];
  if (f) loadFile(f);
});

document.addEventListener('langchange', render);

restore();
convert();
