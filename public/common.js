/* Gemeinsames für alle Toolbox-Seiten: Menüleiste, Statuszeile, Theme, Toast, Clipboard. */
'use strict';

const LS_THEME = 'tools.martuni.theme';

const ICONS = {
  logo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0 5 5L22 9l-1-3-3-1zM12.5 8.5 4 17a2.1 2.1 0 0 0 3 3l8.5-8.5"/></svg>',
  moon: '<svg class="ic-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/></svg>',
  sun: '<svg class="ic-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M4.9 4.9l1.7 1.7M17.4 17.4l1.7 1.7M19.1 4.9l-1.7 1.7M6.6 17.4l-1.7 1.7"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M4 19h16"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2.5 20h19z"/><path d="M12 9.5v5M12 17.5v.5"/></svg>',
  flame: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22c4.4 0 7-3 7-6.5 0-3.6-2.5-5.5-3.5-8.5-1 1.5-1.5 2.5-1.5 4-1.5-2-1.6-4.5-1-7C9.5 6 5 9.5 5 15.5 5 19 7.6 22 12 22z"/></svg>',
};

const PAGES = [
  { href: '/qr', key: 'nav.qr' },
  { href: '/scan', key: 'nav.scan' },
  { href: '/secret', key: 'nav.secret' },
  { href: '/short', key: 'nav.short' },
  { href: '/textile', key: 'nav.textile' },
  { href: '/image', key: 'nav.image' },
  { href: '/dns', key: 'nav.dns' },
  { href: '/json', key: 'nav.json' },
  { href: '/time', key: 'nav.time' },
  { href: '/pass', key: 'nav.pass' },
  { href: '/diff', key: 'nav.diff' },
  { href: '/hash', key: 'nav.hash' },
  { href: '/card', key: 'nav.card' },
  { href: '/ics', key: 'nav.ics' },
  { href: '/fen', key: 'nav.fen' },
  { href: '/hook', key: 'nav.hook' },
];

/* Menüleiste aufbauen; `crumbKey` ist ein i18n-Schlüssel (z. B. 'nav.qr').
   Befüllt anschließend alle data-i18n-Texte der Seite. */
function buildTopbar(crumbKey) {
  const path = location.pathname.replace(/\/$/, '') || '/';
  const bar = document.createElement('header');
  bar.className = 'topbar';
  bar.innerHTML =
    `<a class="brand" href="/">${ICONS.logo}Toolbox</a>` +
    (crumbKey ? `<span class="crumb" data-i18n="${crumbKey}"></span>` : '') +
    '<div class="topbar-spacer"></div>' +
    '<nav class="topnav">' + PAGES.map((p) =>
      `<a href="${p.href}"${path === p.href ? ' aria-current="page"' : ''} data-i18n="${p.key}"></a>`).join('') + '</nav>' +
    '<select class="lang-select" data-i18n-aria="language" data-i18n-title="language">' +
      I18N.LANGS.map((l) => `<option value="${l}" lang="${l}">${I18N.NAMES[l]}</option>`).join('') + '</select>' +
    `<button class="icon-btn" id="btn-theme" data-i18n-title="theme">${ICONS.moon}${ICONS.sun}</button>`;
  document.body.prepend(bar);
  bar.querySelector('.lang-select').addEventListener('change', (e) => I18N.set(e.target.value));
  I18N.apply();
  bar.querySelector('#btn-theme').addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    if (dark) { delete document.documentElement.dataset.theme; localStorage.setItem(LS_THEME, 'light'); }
    else { document.documentElement.dataset.theme = 'dark'; localStorage.setItem(LS_THEME, 'dark'); }
  });
  buildStatusLine();
}

/* Browser + Betriebssystem kurz aus dem User-Agent („Firefox 143 · Linux“) */
function browserLabel(ua = navigator.userAgent) {
  const m = (re) => (ua.match(re) || [])[1];
  let name;
  if (m(/Edg(?:e|A|iOS)?\/(\d+)/)) name = 'Edge ' + m(/Edg(?:e|A|iOS)?\/(\d+)/);
  else if (m(/(?:OPR|Opera)\/(\d+)/)) name = 'Opera ' + m(/(?:OPR|Opera)\/(\d+)/);
  else if (m(/SamsungBrowser\/(\d+)/)) name = 'Samsung Internet ' + m(/SamsungBrowser\/(\d+)/);
  else if (m(/(?:Firefox|FxiOS)\/(\d+)/)) name = 'Firefox ' + m(/(?:Firefox|FxiOS)\/(\d+)/);
  else if (m(/(?:Chrome|CriOS)\/(\d+)/)) name = 'Chrome ' + m(/(?:Chrome|CriOS)\/(\d+)/);
  else if (/Safari\//.test(ua) && m(/Version\/(\d+(?:\.\d+)?)/)) name = 'Safari ' + m(/Version\/(\d+(?:\.\d+)?)/);
  else name = ua.split(/[\s/]/)[0] || '?';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
    : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${name} · ${os}` : name;
}

/* Statuszeile im Footer: IPv4, IPv6 (je über eine Subdomain mit nur A- bzw.
   AAAA-Eintrag) und Browserkennung. Klick auf eine IP kopiert sie. */
function buildStatusLine() {
  const foot = document.querySelector('footer.foot');
  if (!foot) return;
  const line = el('div', { class: 'statusline' });
  const ipEl = { 4: el('span', { class: 'mono' }, '…'), 6: el('span', { class: 'mono' }, '…') };
  for (const v of [4, 6]) {
    ipEl[v].addEventListener('click', () => { if (ipEl[v].dataset.ip) copyText(ipEl[v].dataset.ip); });
    line.append(el('span', {}, `IPv${v} `, ipEl[v]), ' · ');
  }
  line.append(el('span', { title: navigator.userAgent }, browserLabel()));
  foot.append(line);

  const show = (v, ip) => {
    if (ipEl[v].dataset.ip) return;
    if (ip) { ipEl[v].textContent = ip; ipEl[v].dataset.ip = ip; ipEl[v].title = t('copy'); ipEl[v].classList.add('copyable'); }
    else { ipEl[v].textContent = '–'; ipEl[v].title = t('status.noIp'); }
  };
  const get = (url) => fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const onMain = location.hostname === 'tools.martuni.de';
  Promise.all([
    get('/api/ip'),
    onMain ? get('https://ipv4.tools.martuni.de/api/ip') : null,
    onMain ? get('https://ipv6.tools.martuni.de/api/ip') : null,
  ]).then(([same, v4, v6]) => {
    if (same) show(same.family, same.ip);
    show(4, v4 && v4.family === 4 ? v4.ip : null);
    show(6, v6 && v6.family === 6 ? v6.ip : null);
  });
}

(function initTheme() {
  const t = localStorage.getItem(LS_THEME);
  if (t === 'dark' || (!t && matchMedia('(prefers-color-scheme: dark)').matches)) {
    document.documentElement.dataset.theme = 'dark';
  }
})();

let toastTimer;
function toast(msg) {
  let el = document.querySelector('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.append(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

async function copyText(text, msg = t('copied')) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
    return true;
  } catch (e) {
    // Fallback (unsichere Kontexte / alte Browser)
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.append(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    toast(ok ? msg : t('copyFail'));
    return ok;
  }
}

function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...children.flat().filter((c) => c != null));
  return n;
}

/* Base64url <-> Bytes */
const b64u = {
  enc(bytes) {
    let s = '';
    for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(str) {
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  },
};

function fmtDateTime(ms) {
  return new Date(ms).toLocaleString(I18N.locale, { dateStyle: 'medium', timeStyle: 'short' });
}

/* Fehlermeldung aus einer fetch-Antwort (Body als JSON, kann fehlen) */
async function apiError(r) {
  const j = await r.json().catch(() => ({}));
  return I18N.apiError(j, r.status);
}
