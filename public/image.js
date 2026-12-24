/* Bild bereinigen — rein clientseitig. Das Bild wird per Canvas neu
   gezeichnet; EXIF/Metadaten werden dabei nicht übernommen. Kein Upload. */
'use strict';

buildTopbar('nav.image');

const $ = (id) => document.getElementById(id);

let source = null;      // ImageBitmap oder HTMLImageElement (bereits ausgerichtet)
let fileInfo = null;    // { name, size, type, width, height }
let origUrl = null;     // Object-URL für die Originalvorschau
let resultBlob = null;
let resultUrl = null;
let resultInfo = null;  // { width, height, size, type, wantedType }
let lastError = null;   // { key, params } für langchange
let renderSeq = 0;      // verwirft überholte Render-Ergebnisse

function fmtBytes(n) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = n, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  const num = new Intl.NumberFormat(I18N.locale, { maximumFractionDigits: i ? 1 : 0 }).format(v);
  return num + ' ' + units[i];
}

function showError(key, params) {
  lastError = key ? { key, params } : null;
  const box = $('err');
  box.hidden = !key;
  box.textContent = key ? t(key, params) : '';
}

/* Bild dekodieren und dabei die EXIF-Ausrichtung anwenden, damit
   Hochformat-Fotos nicht seitlich liegen. Fallbacks für ältere Browser. */
async function decode(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { /* Option evtl. nicht unterstützt -> unten weiter */ }
    try { return await createImageBitmap(file); }
    catch (e) { /* z. B. SVG in manchen Browsern -> Image-Element */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    // URL erst nach dem Zeichnen freigeben wäre nötig, wenn das Bild sie
    // noch braucht; dekodierte Bilder halten ihre Bitmap aber selbst.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

async function loadFile(file) {
  if (!file) return;
  if (file.type && !file.type.startsWith('image/')) { showError('image.notImage'); return; }
  let decoded;
  try {
    decoded = await decode(file);
  } catch (e) {
    console.warn(e);
    showError('image.loadFail');
    return;
  }
  const width = decoded.naturalWidth || decoded.width;
  const height = decoded.naturalHeight || decoded.height;
  if (!width || !height) { showError('image.loadFail'); return; }

  if (source && source.close) source.close();
  source = decoded;
  fileInfo = { name: file.name || 'bild', size: file.size, type: file.type || '—', width, height };
  showError(null);
  clearResult();   // gehört noch zur vorigen Datei

  if (origUrl) URL.revokeObjectURL(origUrl);
  origUrl = URL.createObjectURL(file);
  $('orig-img').src = origUrl;
  $('width').placeholder = String(width);
  $('orig').hidden = false;
  $('settings').hidden = false;
  $('empty').hidden = true;
  renderOrigMeta();
  render();
}

function clearResult() {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultBlob = resultUrl = resultInfo = null;
  $('result-img').removeAttribute('src');
  $('result').hidden = true;
}

function renderOrigMeta() {
  if (!fileInfo) return;
  $('orig-name').textContent = fileInfo.name;
  $('orig-dims').textContent = fileInfo.width + ' × ' + fileInfo.height + ' px';
  $('orig-size').textContent = fmtBytes(fileInfo.size);
  $('orig-type').textContent = fileInfo.type;
}

function format() { return document.querySelector('input[name=format]:checked').value; }

function syncSettings() {
  const f = format();
  $('quality-field').hidden = f === 'image/png';
  $('bg-field').hidden = f !== 'image/jpeg';
}

async function render() {
  syncSettings();
  if (!source || !fileInfo) return;
  const seq = ++renderSeq;

  const wanted = parseInt($('width').value, 10);
  const width = Number.isFinite(wanted) && wanted > 0
    ? Math.min(wanted, 16384)
    : fileInfo.width;
  const height = Math.max(1, Math.round(fileInfo.height * width / fileInfo.width));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const f = format();
  if (f === 'image/jpeg') {
    ctx.fillStyle = $('bg').value;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);

  const quality = f === 'image/png' ? undefined : Number($('quality').value) / 100;
  const blob = await new Promise((ok) => canvas.toBlob(ok, f, quality));
  if (seq !== renderSeq) return;   // inzwischen neu gerendert
  if (!blob) { clearResult(); showError('image.exportFail'); return; }
  showError(null);

  resultBlob = blob;
  resultInfo = { width, height, size: blob.size, type: blob.type, wantedType: f };
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = URL.createObjectURL(blob);
  $('result-img').src = resultUrl;
  $('result').hidden = false;
  renderResultMeta();
}

function renderResultMeta() {
  if (!resultInfo) return;
  $('result-dims').textContent = resultInfo.width + ' × ' + resultInfo.height + ' px';
  $('result-size').textContent = fmtBytes(resultInfo.size) +
    (fileInfo && fileInfo.size ? ' (' + Math.round(resultInfo.size / fileInfo.size * 100) + ' %)' : '');
  const fb = $('format-fallback');
  // Browser ohne WebP-Export liefern still PNG — das sagen wir ehrlich dazu.
  fb.hidden = resultInfo.type === resultInfo.wantedType;
  if (!fb.hidden) {
    fb.textContent = t('image.formatFallback', {
      wanted: resultInfo.wantedType.replace('image/', '').toUpperCase(),
      got: resultInfo.type.replace('image/', '').toUpperCase(),
    });
  }
}

function downloadName() {
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[resultBlob.type] || 'png';
  const stem = (fileInfo.name.replace(/\.[^.]*$/, '') || 'bild')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-');
  return stem + '-bereinigt.' + ext;
}

$('btn-download').addEventListener('click', () => {
  if (!resultBlob) return;
  const a = document.createElement('a');
  a.href = resultUrl;
  a.download = downloadName();
  document.body.append(a);
  a.click();
  a.remove();
});

/* --- Datei wählen / ziehen / einfügen --- */
const dropzone = $('dropzone');
dropzone.addEventListener('click', () => $('file').click());
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); }
});
$('file').addEventListener('change', (e) => {
  loadFile(e.target.files[0]);
  e.target.value = '';   // gleiche Datei erneut wählbar machen
});
for (const ev of ['dragenter', 'dragover']) {
  dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add('dragging'); });
}
for (const ev of ['dragleave', 'drop']) {
  dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove('dragging'); });
}
dropzone.addEventListener('drop', (e) => loadFile(e.dataTransfer.files[0]));
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => e.preventDefault());
document.addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (item) loadFile(item.getAsFile());
});

/* --- Einstellungen --- */
let renderTimer;
function scheduleRender() { clearTimeout(renderTimer); renderTimer = setTimeout(render, 120); }
$('width').addEventListener('input', scheduleRender);
document.querySelectorAll('input[name=format]').forEach((r) => r.addEventListener('change', render));
$('quality').addEventListener('input', () => {
  $('quality-out').textContent = $('quality').value + ' %';
  scheduleRender();
});
$('bg').addEventListener('input', scheduleRender);

document.addEventListener('langchange', () => {
  renderOrigMeta();
  renderResultMeta();
  if (lastError) showError(lastError.key, lastError.params);
});
