/* Kalender-Generator — rein clientseitig (ToolboxLib.buildIcs + lib/qrcode.js). */
'use strict';

buildTopbar('nav.ics');
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

const $ = (id) => document.getElementById(id);
const canvas = $('canvas');
let current = '';   // fertige ICS als Text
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

function clearQr(msg) {
  current = '';
  canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, 256, 256);
  $('meta').textContent = msg;
  $('preview').hidden = true;
  $('btn-download').disabled = true;
  $('btn-copy').disabled = true;
}

/* ToolboxLib.buildIcs({title,start,end,location,description,allDay}):
   start/end als lokale Eingabe-Strings ('YYYY-MM-DDTHH:mm' bzw. ganztägig
   'YYYY-MM-DD', Ende inklusiv) — die Lib liest sie als lokale Zeit. */

function render() {
  const title = $('title').value.trim();
  const allDay = $('allday').checked;
  const start = $('start').value ? new Date($('start').value) : null;
  const end = $('end').value ? new Date($('end').value) : null;
  $('err').hidden = true;

  if (!title || !start || !end || isNaN(start) || isNaN(end)) {
    clearQr(t('ics.empty'));
    return;
  }
  /* Mit Uhrzeit muss das Ende strikt nach dem Beginn liegen; ganztägig
     darf Ende = Beginn sein (ein einzelner Tag). */
  if (allDay ? end < start : end <= start) {
    $('err').textContent = t('ics.errOrder');
    $('err').hidden = false;
    clearQr(t('ics.errOrder'));
    return;
  }
  try {
    current = ToolboxLib.buildIcs({
      title, allDay,
      start: $('start').value,
      end: $('end').value,
      location: $('location').value.trim(),
      description: $('description').value.trim(),
    });
  } catch (e) {
    console.warn(e);
    clearQr(t('ics.err'));
    return;
  }
  $('preview').textContent = current;
  $('preview').hidden = false;
  $('btn-download').disabled = false;
  $('btn-copy').disabled = false;
  try {
    drawQr(current);
    $('meta').textContent = t('ics.qrHint');
  } catch (e) {
    console.warn(e);
    $('meta').textContent = t('ics.qrTooLong');
  }
}

function schedule() { clearTimeout(timer); timer = setTimeout(render, 120); }

/* Ganztägig: Eingabefelder zwischen datetime-local und date umschalten */
const savedTimes = { start: '09:00', end: '10:00' };   // Uhrzeiten während „ganztägig“
$('allday').addEventListener('change', () => {
  const allDay = $('allday').checked;
  for (const id of ['start', 'end']) {
    const input = $(id);
    const v = input.value;
    if (allDay && v) savedTimes[id] = v.slice(11);
    input.type = allDay ? 'date' : 'datetime-local';
    input.value = allDay ? v.slice(0, 10) : (v ? v + 'T' + savedTimes[id] : v);
  }
  // Wurde das Datum zwischendurch geändert, kann das Ende vor dem Beginn liegen
  if (!allDay && $('start').value && $('end').value.slice(0, 10) === $('start').value.slice(0, 10) &&
      $('end').value <= $('start').value) {
    $('end').value = localValue(new Date(new Date($('start').value).getTime() + 3600e3));
  }
  render();
});

$('btn-download').addEventListener('click', () => {
  if (!current) return;
  const stem = $('title').value.trim().toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'termin';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([current], { type: 'text/calendar;charset=utf-8' }));
  a.download = stem + '.ics';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$('btn-copy').addEventListener('click', () => current && copyText(current, t('ics.copied')));

/* Vorbelegung: nächste volle Stunde, eine Stunde Dauer (lokale Zeit) */
function localValue(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const start0 = new Date();
start0.setMinutes(0, 0, 0);
start0.setHours(start0.getHours() + 1);
$('start').value = localValue(start0);
$('end').value = localValue(new Date(start0.getTime() + 3600e3));

document.querySelectorAll('input, textarea').forEach((i) => i.addEventListener('input', schedule));
render();
document.addEventListener('langchange', render);
