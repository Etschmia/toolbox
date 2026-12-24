/* DNS- und SSL-Check: Abfrage über /api/dns (Server prüft öffentliche Ziele). */
'use strict';

buildTopbar('nav.dns');
const $ = (id) => document.getElementById(id);
let last = null;

function showErr(msg) { const e = $('err'); e.textContent = msg; e.hidden = !msg; }

function rows(pairs) {
  const table = el('table', { class: 'dns-records' });
  for (const [label, values] of pairs) {
    if (!values || !values.length) continue;
    const td = el('td', { class: 'mono' });
    values.forEach((v, i) => { if (i) td.append(el('br')); td.append(String(v)); });
    table.append(el('tr', {}, el('th', {}, label), td));
  }
  return table;
}

function render(j) {
  last = j;
  $('result-host').textContent = j.host;
  const body = $('result-body');
  body.replaceChildren();
  const table = rows([
    ['A', j.a], ['AAAA', j.aaaa], ['CNAME', j.cname],
    ['MX', (j.mx || []).map((m) => `${m.priority} ${m.exchange}`)],
    ['NS', j.ns], ['TXT', j.txt], ['SPF', j.spf], ['DMARC', j.dmarc],
  ]);
  const failed = j.failed || [];
  if (table.rows.length) body.append(table);
  else if (!failed.length) body.append(el('p', { class: 'hint' }, t('dns.none')));
  if (failed.length) {
    body.append(el('div', { class: 'alert alert-warn', style: 'margin-top:14px' },
      el('span', {}, t('dns.failed', { types: failed.join(', ') }))));
  }
  if (j.privateIps && j.privateIps.length) {
    body.append(el('div', { class: 'alert alert-warn', style: 'margin-top:14px' },
      el('span', {}, t('dns.private', { ips: j.privateIps.join(', ') }))));
  }
  const tlsBox = el('div', { style: 'margin-top:18px' });
  tlsBox.append(el('h2', {}, t('dns.tls')));
  if (j.tls) {
    const c = j.tls;
    const dl = el('dl', { class: 'kv' });
    const add = (k, v) => { if (v != null && v !== '') dl.append(el('dt', {}, k), el('dd', { class: 'mono' }, String(v))); };
    add(t('dns.tlsSubject'), c.subject);
    add(t('dns.tlsIssuer'), c.issuer);
    add(t('dns.tlsValid'), `${fmtDateTime(new Date(c.validFrom))} – ${fmtDateTime(new Date(c.validTo))}`);
    add(t('dns.tlsDays'), c.daysLeft);
    add('SAN', c.san);
    add('SHA-256', c.fingerprint256);
    tlsBox.append(dl);
    tlsBox.append(el('div', { class: 'alert ' + (c.authorized ? 'alert-ok' : 'alert-err') },
      el('span', {}, c.authorized ? t('dns.tlsOk') : t('dns.tlsBad', { err: c.authError || '' }))));
    if (c.daysLeft < 30) {
      tlsBox.append(el('div', { class: 'alert alert-warn' }, el('span', {}, t('dns.tlsSoon', { n: c.daysLeft }))));
    }
  } else {
    // Ohne Adresse wegen fehlgeschlagener Abfrage wurde TLS gar nicht geprüft
    const unchecked = !j.a.length && !j.aaaa.length && (failed.includes('A') || failed.includes('AAAA'));
    tlsBox.append(el('p', { class: 'hint' }, t(unchecked ? 'dns.tlsUnchecked' : 'dns.tlsNone')));
  }
  body.append(tlsBox);
  $('result').hidden = false;
}

$('form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  showErr('');
  let host = $('host').value.trim();
  host = host.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0];
  if (!host) return;
  const btn = $('btn-check');
  btn.disabled = true;
  try {
    const r = await fetch('/api/dns', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host }),
    });
    if (!r.ok) throw new Error(await apiError(r));
    render(await r.json());
  } catch (e) {
    showErr(e.message || t('unknownErr'));
  } finally { btn.disabled = false; }
});

document.addEventListener('langchange', () => { if (last) render(last); });
