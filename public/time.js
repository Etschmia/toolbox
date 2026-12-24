/* Zeit umrechnen — rein clientseitig. Zeitzonen über Intl,
   Cron über ToolboxLib (parseCron/describeCron/cronNext). */
'use strict';

buildTopbar('nav.time');

const $ = (id) => document.getElementById(id);

/* Fehler je Box merken, damit langchange sie neu übersetzen kann. */
const errors = {};
function showErr(id, key, params) {
  errors[id] = key ? { key, params } : null;
  const box = $(id);
  box.hidden = !key;
  box.textContent = key ? t(key, params) : '';
}

/* Einzelfelder statt dateStyle/timeStyle: Intl wirft einen TypeError, wenn
   man diese mit weekday oder timeZoneName kombiniert. */
const DATE_TIME_FIELDS = {
  year: 'numeric', month: 'short', day: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
};
function fmtInZone(date, timeZone) {
  return new Intl.DateTimeFormat(I18N.locale, {
    ...DATE_TIME_FIELDS, timeZone, timeZoneName: 'shortOffset',
  }).format(date);
}
function fmtLocal(date) {
  return date.toLocaleString(I18N.locale, { ...DATE_TIME_FIELDS, weekday: 'short' });
}

/* --- Unix-Zeitstempel ⇄ Datum --- */

let tsState = null;   // { ms, unit: 's' | 'ms' }

function renderTs() {
  if (!tsState) return;
  const d = new Date(tsState.ms);
  $('ts-result').hidden = false;
  $('ts-unit').textContent = t(tsState.unit === 's' ? 'time.unitSeconds' : 'time.unitMs');
  $('ts-local').textContent = fmtLocal(d);
  $('ts-utc').textContent = fmtInZone(d, 'UTC');
  $('ts-iso').textContent = d.toISOString();
  $('ts-sec').textContent = String(tsState.ms / 1000);
  $('ts-ms').textContent = String(Math.round(tsState.ms));
}

function convertTs() {
  const raw = $('ts').value.trim().replace(/\s+/g, '').replace(',', '.');
  if (!/^[+-]?\d+(\.\d+)?$/.test(raw)) {
    tsState = null;
    $('ts-result').hidden = true;
    showErr('ts-err', 'time.invalidTs');
    return;
  }
  const v = Number(raw);
  // Erkennung: Aktuelle Zeitstempel haben 10 Stellen (s) oder 13 (ms).
  // Unter 10^11 sind es Sekunden, darüber Millisekunden.
  const unit = Math.abs(v) < 1e11 ? 's' : 'ms';
  const ms = unit === 's' ? v * 1000 : v;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) {
    tsState = null;
    $('ts-result').hidden = true;
    showErr('ts-err', 'time.invalidTs');
    return;
  }
  showErr('ts-err', null);
  tsState = { ms, unit };
  renderTs();
}

function parseDateTimeLocal(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value || '');
  if (!m) return null;
  return { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0) };
}

function toLocalInputValue(date) {
  const p = (n) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate()) +
    'T' + p(date.getHours()) + ':' + p(date.getMinutes()) + ':' + p(date.getSeconds());
}

function convertDate() {
  const parts = parseDateTimeLocal($('date').value);
  if (!parts) { showErr('date-err', 'time.invalidDate'); return; }
  const d = new Date(parts.y, parts.mo - 1, parts.d, parts.h, parts.mi, parts.s);
  showErr('date-err', null);
  $('ts').value = String(Math.floor(d.getTime() / 1000));
  convertTs();
}

$('btn-to-date').addEventListener('click', convertTs);
$('ts').addEventListener('keydown', (e) => { if (e.key === 'Enter') convertTs(); });
$('btn-now').addEventListener('click', () => {
  $('ts').value = String(Math.floor(Date.now() / 1000));
  convertTs();
});
$('btn-to-unix').addEventListener('click', convertDate);
$('btn-copy-sec').addEventListener('click', () => tsState && copyText(String(tsState.ms / 1000)));
$('btn-copy-ms').addEventListener('click', () => tsState && copyText(String(Math.round(tsState.ms))));

/* --- Zeitzonen --- */

const FALLBACK_ZONES = [
  'UTC', 'Europe/Berlin', 'Europe/London', 'Europe/Paris', 'Europe/Madrid',
  'Europe/Rome', 'Europe/Vienna', 'Europe/Zurich', 'Europe/Amsterdam',
  'Europe/Warsaw', 'Europe/Prague', 'Europe/Athens', 'Europe/Moscow',
  'Atlantic/Canary', 'Africa/Cairo', 'Africa/Johannesburg', 'Asia/Dubai',
  'Asia/Karachi', 'Asia/Kolkata', 'Asia/Dhaka', 'Asia/Bangkok',
  'Asia/Singapore', 'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Sydney',
  'Pacific/Auckland', 'America/New_York', 'America/Chicago',
  'America/Denver', 'America/Los_Angeles', 'America/Mexico_City',
  'America/Sao_Paulo', 'America/Argentina/Buenos_Aires',
];

function zoneList() {
  try {
    if (Intl.supportedValuesOf) {
      const zones = Intl.supportedValuesOf('timeZone');
      return zones.includes('UTC') ? zones : ['UTC', ...zones];   // V8 lässt UTC aus
    }
  } catch (e) { /* Fallback unten */ }
  return FALLBACK_ZONES;
}

/* Offset einer Zeitzone zu einem Zeitpunkt (ms, positiv östlich von UTC),
   aus den Intl-Teilen berechnet. */
function tzOffsetMs(timeZone, date) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date)) parts[p.type] = p.value;
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day,
    +parts.hour % 24, +parts.minute, +parts.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/* Wanduhrzeit in einer Zeitzone -> absoluter Zeitpunkt. Zweimal iteriert,
   damit der Offset auch rund um Sommerzeit-Wechsel stimmt. */
function zonedToUtc(parts, timeZone) {
  const guess = Date.UTC(parts.y, parts.mo - 1, parts.d, parts.h, parts.mi, parts.s);
  let utc = guess - tzOffsetMs(timeZone, new Date(guess));
  const offset2 = tzOffsetMs(timeZone, new Date(utc));
  if (guess - offset2 !== utc) utc = guess - offset2;
  return new Date(utc);
}

let tzState = null;   // { instant: Date, from, to }

function renderTz() {
  if (!tzState) return;
  $('tz-result').hidden = false;
  $('tz-from-out').textContent = fmtInZone(tzState.instant, tzState.from) + ' · ' + tzState.from;
  $('tz-to-out').textContent = fmtInZone(tzState.instant, tzState.to) + ' · ' + tzState.to;
  $('tz-utc-out').textContent = fmtInZone(tzState.instant, 'UTC');
  $('tz-iso-out').textContent = tzState.instant.toISOString();
}

function convertTz() {
  const parts = parseDateTimeLocal($('tz-date').value);
  if (!parts) { showErr('tz-err', 'time.invalidDate'); return; }
  showErr('tz-err', null);
  tzState = {
    instant: zonedToUtc(parts, $('tz-from').value),
    from: $('tz-from').value,
    to: $('tz-to').value,
  };
  renderTz();
}

function initZones() {
  const zones = zoneList();
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (const id of ['tz-from', 'tz-to']) {
    const sel = $(id);
    for (const z of zones) sel.append(el('option', { value: z }, z));
    if (local && !zones.includes(local)) sel.append(el('option', { value: local }, local));
  }
  $('tz-from').value = local && [...$('tz-from').options].some((o) => o.value === local) ? local : 'Europe/Berlin';
  $('tz-to').value = $('tz-from').value === 'UTC' ? 'Europe/Berlin' : 'UTC';
}

$('btn-tz').addEventListener('click', convertTz);
$('btn-swap').addEventListener('click', () => {
  const from = $('tz-from').value;
  $('tz-from').value = $('tz-to').value;
  $('tz-to').value = from;
  if (tzState) convertTz();
});

/* --- Cron --- */

let cronState = null;   // { desc, next: Date[] }

function renderCron() {
  if (!cronState) return;
  $('cron-result').hidden = false;
  $('cron-desc').textContent = cronState.desc;
  const list = $('cron-list');
  list.textContent = '';
  for (const d of cronState.next) list.append(el('li', {}, fmtLocal(d)));
}

function explainCron() {
  const expr = $('cron').value.trim();
  if (!window.ToolboxLib) {
    cronState = null;
    $('cron-result').hidden = true;
    showErr('cron-err', 'time.libMissing');
    return;
  }
  const L = window.ToolboxLib;
  try {
    const parsed = L.parseCron(expr);
    const desc = L.describeCron(expr, I18N.lang);
    const next0 = L.cronNext(parsed, new Date(), 5);
    let next = next0;
    if (!Array.isArray(next)) next = [next];
    next = next.map((x) => (x instanceof Date ? x : new Date(x)))
      .filter((d) => !Number.isNaN(d.getTime())).slice(0, 5);
    showErr('cron-err', null);
    cronState = { desc: String(desc), next };
    renderCron();
  } catch (e) {
    cronState = null;
    $('cron-result').hidden = true;
    showErr('cron-err', 'time.cronErr', { msg: e.message });
  }
}

$('btn-cron').addEventListener('click', explainCron);
$('cron').addEventListener('keydown', (e) => { if (e.key === 'Enter') explainCron(); });

/* --- Start --- */
const now = new Date();
$('date').value = toLocalInputValue(now);
$('tz-date').value = toLocalInputValue(now);
initZones();
$('ts').value = String(Math.floor(Date.now() / 1000));
convertTs();
convertTz();
explainCron();

document.addEventListener('langchange', () => {
  for (const [id, err] of Object.entries(errors)) if (err) showErr(id, err.key, err.params);
  renderTs();
  renderTz();
  if (cronState) explainCron();
});
