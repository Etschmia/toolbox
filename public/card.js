/* vCard-Generator — rein clientseitig (ToolboxLib.buildVCard + lib/qrcode.js). */
'use strict';

buildTopbar('nav.card');
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

const $ = (id) => document.getElementById(id);
const canvas = $('canvas');
let current = '';   // fertige vCard als Text
let timer;

/* QR auf Canvas zeichnen (wie qr.js) */
function drawQr(text) {
  const qr = qrcode(0, 'M');       // 0 = Typ automatisch wählen
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const margin = 2;
  const total = n + margin * 2;
  const cell = Math.max(1, Math.floor(512 / total));
  const px = cell * total;
  canvas.width = px; canvas.height = px;
  const c = canvas.getContext('2d');
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, px, px);
  c.fillStyle = '#000000';
  for (let r = 0; r < n; r++) {
    for (let col = 0; col < n; col++) {
      if (qr.isDark(r, col)) c.fillRect((col + margin) * cell, (r + margin) * cell, cell, cell);
    }
  }
}

function render() {
  const val = (id) => $(id).value.trim();
  const name = val('name');
  const btns = [$('btn-download'), $('btn-copy')];
  if (!name) {
    current = '';
    canvas.width = canvas.height = 256;
    const c = canvas.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, 256, 256);
    $('meta').textContent = t('card.empty');
    $('preview').hidden = true;
    btns.forEach((b) => b.disabled = true);
    return;
  }
  /* ToolboxLib.buildVCard({name, org, title, phone, email, url, address, note}) */
  current = ToolboxLib.buildVCard({
    name,
    org: val('org'),
    title: val('job'),
    phone: val('phone'),
    email: val('email'),
    url: val('web'),
    address: val('address'),
    note: val('note'),
  });
  $('preview').textContent = current;
  $('preview').hidden = false;
  btns.forEach((b) => b.disabled = false);
  try {
    drawQr(current);
    $('meta').textContent = t('card.qrHint');
  } catch (e) {
    console.warn(e);
    $('meta').textContent = t('card.qrTooLong');
  }
}

function schedule() { clearTimeout(timer); timer = setTimeout(render, 120); }

$('btn-download').addEventListener('click', () => {
  if (!current) return;
  const stem = $('name').value.trim().toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'kontakt';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([current], { type: 'text/vcard;charset=utf-8' }));
  a.download = stem + '.vcf';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$('btn-copy').addEventListener('click', () => current && copyText(current, t('card.copied')));

document.querySelectorAll('input, textarea').forEach((i) => i.addEventListener('input', schedule));
render();
document.addEventListener('langchange', render);
