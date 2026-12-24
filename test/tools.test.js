/* Tests für public/toolbox-lib.js — ausführen mit: node --test test/tools.test.js */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../public/toolbox-lib.js');

const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi);
const fmt = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];

/* ---------------- Cron ---------------- */

test('Cron: Parse mit Listen, Bereichen, Schritten, Namen', () => {
  const p = L.parseCron('*/15 9-17 1,15 JAN,MAR MON-FRI');
  assert.deepEqual(p.minute, [0, 15, 30, 45]);
  assert.deepEqual(p.hour, [9, 10, 11, 12, 13, 14, 15, 16, 17]);
  assert.deepEqual(p.dom, [1, 15]);
  assert.deepEqual(p.month, [1, 3]);
  assert.deepEqual(p.dow, [1, 2, 3, 4, 5]);
  assert.equal(p.domRestricted, true);
  assert.equal(p.dowRestricted, true);

  const q = L.parseCron('30 3 * * *');
  assert.deepEqual(q.minute, [30]);
  assert.equal(q.dom.length, 31);
  assert.equal(q.dow.length, 7);
  assert.equal(q.domRestricted, false);
  assert.equal(q.dowRestricted, false);

  assert.deepEqual(L.parseCron('0 0 * * 7').dow, [0]);        // 7 = Sonntag
  assert.deepEqual(L.parseCron('0 0 * * 0,7').dow, [0]);
  assert.deepEqual(L.parseCron('0 0 * * 5-7').dow, [0, 5, 6]);
  assert.deepEqual(L.parseCron('0-30/10 * * * *').minute, [0, 10, 20, 30]);
  assert.deepEqual(L.parseCron('0 9 * jan mon').month, [1]);  // Namen case-insensitiv
});

test('Cron: ungültige Ausdrücke werfen Fehler', () => {
  for (const bad of [
    '', '* * * *', '* * * * * *', '61 * * * *', '* 24 * * *', '0 0 0 * *',
    '0 0 32 * *', '0 0 * 13 *', '0 0 * * 8', '0 0 * FOO *', '0 0 * * XYZ',
    '*/0 * * * *', '*/x * * * *', '5-2 * * * *', '1,,2 * * * *', 'a * * * *',
    '1- * * * *', '-5 * * * *',
  ]) {
    assert.throws(() => L.parseCron(bad), Error, bad);
  }
});

test('Cron: nächste Ausführungen (*/15, täglich, strikt nach Start)', () => {
  assert.deepEqual(L.cronNext('*/15 * * * *', local(2026, 1, 1, 10, 7), 3).map(fmt),
    [[2026, 1, 1, 10, 15], [2026, 1, 1, 10, 30], [2026, 1, 1, 10, 45]]);
  // genau auf einem Treffer: der nächste zählt, nicht der aktuelle
  assert.deepEqual(L.cronNext('30 3 * * *', local(2026, 1, 1, 3, 30), 1).map(fmt),
    [[2026, 1, 2, 3, 30]]);
  assert.deepEqual(L.cronNext('0 9 * * MON-FRI', local(2026, 1, 2, 10, 0), 1).map(fmt),
    [[2026, 1, 5, 9, 0]]); // Freitag 10 Uhr → Montag 9 Uhr
});

test('Cron: DOM/DOW-ODER-Semantik', () => {
  // 13. des Monats ODER Freitag: 1.1.2026 ist Donnerstag
  assert.deepEqual(L.cronNext('0 0 13 * 5', local(2026, 1, 1), 4).map(fmt),
    [[2026, 1, 2, 0, 0], [2026, 1, 9, 0, 0], [2026, 1, 13, 0, 0], [2026, 1, 16, 0, 0]]);
  // nur Wochentag eingeschränkt: nur Freitage
  assert.deepEqual(L.cronNext('0 0 * * 5', local(2026, 1, 1), 2).map(fmt),
    [[2026, 1, 2, 0, 0], [2026, 1, 9, 0, 0]]);
  // nur Tag eingeschränkt: nur der 13.
  assert.deepEqual(L.cronNext('0 0 13 * *', local(2026, 1, 1), 2).map(fmt),
    [[2026, 1, 13, 0, 0], [2026, 2, 13, 0, 0]]);
});

test('Cron: Wochentag 7, Schalttag, Monatswechsel, geparstes Objekt', () => {
  assert.deepEqual(L.cronNext('0 12 * * 7', local(2026, 1, 3), 1).map(fmt),
    [[2026, 1, 4, 12, 0]]); // Samstag → Sonntag
  assert.deepEqual(L.cronNext('0 0 29 2 *', local(2025, 3, 1), 1).map(fmt),
    [[2028, 2, 29, 0, 0]]);
  assert.deepEqual(L.cronNext('0 0 31 * *', local(2026, 1, 31), 2).map(fmt),
    [[2026, 3, 31, 0, 0], [2026, 5, 31, 0, 0]]); // Monate ohne 31. werden übersprungen
  const parsed = L.parseCron('0 6 * * *');
  assert.deepEqual(L.cronNext(parsed, local(2026, 6, 1, 7, 0), 1).map(fmt),
    [[2026, 6, 2, 6, 0]]);
  assert.throws(() => L.cronNext('0 0 30 2 *', local(2026, 1, 1), 1), /keine/);
});

test('Cron: Beschreibung de/en, Fallback auf en', () => {
  assert.equal(L.describeCron('30 3 * * *', 'de'), 'Täglich um 03:30');
  assert.equal(L.describeCron('30 3 * * *', 'en'), 'Every day at 03:30');
  assert.equal(L.describeCron('0 9 * * 1-5', 'de'), 'Montag bis Freitag um 09:00');
  assert.equal(L.describeCron('0 9 * * 1-5', 'en'), 'Monday to Friday at 09:00');
  assert.equal(L.describeCron('*/15 * * * *', 'de'), 'Alle 15 Minuten');
  assert.equal(L.describeCron('*/15 * * * *', 'en'), 'Every 15 minutes');
  assert.equal(L.describeCron('* * * * *', 'de'), 'Jede Minute');
  assert.equal(L.describeCron('0 0 1 * *', 'de'), 'Am 1. Tag des Monats um 00:00');
  assert.equal(L.describeCron('0 0 1 * *', 'en'), 'On day 1 of the month at 00:00');
  assert.match(L.describeCron('0 0 13 * 5', 'de'), /oder Freitags/);
  assert.equal(L.describeCron('30 3 * * *', 'hy'), 'Every day at 03:30');
  assert.equal(L.describeCron('30 3 * * *', 'ru'), 'Every day at 03:30');
  assert.throws(() => L.describeCron('99 * * * *', 'de'), Error);
});

/* ---------------- Diff ---------------- */

test('Diff: gleich, add/del, Statistiken, Zeilennummern', () => {
  const same = L.diffLines('a\nb\nc', 'a\nb\nc\n');
  assert.deepEqual(same.stats, { added: 0, removed: 0, same: 3 });
  assert.ok(same.lines.every((l) => l.type === 'same'));

  const d = L.diffLines('a\nb\nc\nd', 'a\nx\nc\nd\ne');
  assert.deepEqual(d.stats, { added: 2, removed: 1, same: 3 });
  assert.deepEqual(d.lines.map((l) => l.type + ':' + l.text),
    ['same:a', 'del:b', 'add:x', 'same:c', 'same:d', 'add:e']);
  assert.equal(d.lines[1].aLine, 2);
  assert.equal(d.lines[2].bLine, 2);
  assert.equal(d.lines[5].bLine, 5);

  assert.deepEqual(L.diffLines('', '').stats, { added: 0, removed: 0, same: 0 });
  assert.deepEqual(L.diffLines('', 'neu').stats, { added: 1, removed: 0, same: 0 });
  assert.deepEqual(L.diffLines('alt', '').stats, { added: 0, removed: 1, same: 0 });
  // CRLF wird normalisiert
  assert.deepEqual(L.diffLines('a\r\nb', 'a\nb').stats, { added: 0, removed: 0, same: 2 });
  assert.throws(() => L.diffLines('x\n'.repeat(2001), ''), /2000/);
});

/* ---------------- Passwörter ---------------- */

// Deterministischer Zufall für Tests (LCG), liefert 0..n-1
function seededRandom(seed) {
  let s = seed >>> 0;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return Math.floor((s / 0x100000000) * n);
  };
}

test('Passwort: Klassen garantiert, Länge, excludeAmbiguous', () => {
  const classes = { lower: true, upper: true, digits: true, symbols: true };
  for (let seed = 1; seed <= 50; seed++) {
    const pw = L.generatePassword({ length: 12, classes }, seededRandom(seed));
    assert.equal(pw.length, 12);
    assert.match(pw, /[a-z]/);
    assert.match(pw, /[A-Z]/);
    assert.match(pw, /[0-9]/);
    assert.match(pw, /[^a-zA-Z0-9]/);
  }
  // Mindestlänge = Anzahl Klassen, jede Klasse genau einmal
  const pw4 = L.generatePassword({ length: 4, classes }, seededRandom(7));
  assert.equal(pw4.length, 4);
  assert.match(pw4, /[a-z]/); assert.match(pw4, /[A-Z]/);
  assert.match(pw4, /[0-9]/); assert.match(pw4, /[^a-zA-Z0-9]/);

  for (let seed = 1; seed <= 50; seed++) {
    const pw = L.generatePassword(
      { length: 20, classes: { lower: true, upper: true, digits: true }, excludeAmbiguous: true },
      seededRandom(seed));
    assert.doesNotMatch(pw, /[Il1O0]/);
  }
  const digitsOnly = L.generatePassword({ length: 8, classes: { digits: true } }, seededRandom(3));
  assert.match(digitsOnly, /^[0-9]{8}$/);

  assert.throws(() => L.generatePassword({ length: 3, classes }, seededRandom(1)), Error);
  assert.throws(() => L.generatePassword({ length: 8, classes: {} }, seededRandom(1)), Error);
  assert.throws(() => L.generatePassword({ length: 8, classes }, () => 999), Error);
  // ohne injizierten Zufall (crypto) geht es auch
  assert.equal(L.generatePassword({ length: 16, classes }).length, 16);
});

test('Entropie: ehrliche Werte', () => {
  assert.equal(L.passwordEntropy({ length: 10, poolSize: 64 }), 60);
  assert.ok(Math.abs(L.passwordEntropy({ length: 16, poolSize: 94 }) - 16 * Math.log2(94)) < 1e-9);
  assert.equal(L.passphraseEntropy({ words: 6, listSize: 256 }), 48);
  assert.equal(L.passphraseEntropy({ words: 5, listSize: 384, separator: '-' }), 5 * Math.log2(384));
  assert.equal(L.passwordPoolSize({ classes: { lower: true, digits: true } }), 36);
  assert.equal(L.passwordPoolSize({ classes: { lower: true, upper: true, digits: true, symbols: true } }), 26 + 26 + 10 + 26);
  assert.equal(L.passwordPoolSize({ classes: { digits: true }, excludeAmbiguous: true }), 8);
  assert.throws(() => L.passwordEntropy({ length: 0, poolSize: 64 }), Error);
  assert.throws(() => L.passphraseEntropy({ words: 4, listSize: 1 }), Error);
});

test('Wortliste: mindestens 256, eindeutig, einfache Wörter', () => {
  assert.ok(L.WORDLIST.length >= 256, `nur ${L.WORDLIST.length} Wörter`);
  assert.equal(new Set(L.WORDLIST).size, L.WORDLIST.length);
  for (const w of L.WORDLIST) assert.match(w, /^[a-zäöüß]+$/, w);
});

/* ---------------- FEN ---------------- */

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('FEN: Startstellung und Roundtrip', () => {
  const p = L.parseFen(START_FEN);
  assert.equal(p.board.length, 8);
  assert.deepEqual(p.board[0], ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r']);
  assert.deepEqual(p.board[3], [null, null, null, null, null, null, null, null]);
  assert.equal(p.board[7][4], 'K');
  assert.equal(p.turn, 'w');
  assert.equal(p.castling, 'KQkq');
  assert.equal(p.enPassant, '-');
  assert.equal(p.halfmove, 0);
  assert.equal(p.fullmove, 1);
  assert.equal(L.boardToFen(p), START_FEN);

  const mid = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
  assert.equal(L.boardToFen(L.parseFen(mid)), mid);
  const ep = L.parseFen('rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3');
  assert.equal(ep.enPassant, 'd6');
  assert.equal(L.boardToFen(ep), 'rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3');
  // Rochade-Reihenfolge wird normalisiert
  assert.equal(L.parseFen(START_FEN.replace('KQkq', 'qkQK')).castling, 'KQkq');
});

test('FEN: Fehlerfälle', () => {
  for (const bad of [
    '',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0',          // Feld fehlt
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP w KQkq - 0 1',                  // 7 Reihen
    'rnbqkbnr/ppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',          // Summe 7
    'rnbqkbnr/ppppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',        // Summe 9
    'rnbqkbnr/ppppxppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',         // ungültige Figur
    'rnbqkbnr/pppppppp/44/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',        // Ziffern hintereinander
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQ1BNR w KQkq - 0 1',         // kein weißer König
    'rnbq1bnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',         // kein schwarzer König
    'Pnbqkbnr/pppppppp/8/8/8/8/1PPPPPPP/RNBQKBNR w KQkq - 0 1',         // Bauer auf Reihe 8
    START_FEN.replace(' w ', ' x '),                                    // Zugrecht
    START_FEN.replace('KQkq', 'KQKq'),                                  // Rochade doppelt
    START_FEN.replace('KQkq', 'KQx'),                                   // Rochade ungültig
    START_FEN.replace(' - ', ' e4 '),                                   // En-passant-Reihe
    START_FEN.replace(' - ', ' i3 '),                                   // En-passant-Linie
    START_FEN.replace(' - 0 1', ' - -1 1'),                             // Halbzug negativ
    START_FEN.replace(' - 0 1', ' - 0 0'),                              // Zugnummer 0
  ]) {
    assert.throws(() => L.parseFen(bad), Error, bad);
  }
  assert.throws(() => L.boardToFen({ board: [[null]] }), Error);
});

/* ---------------- vCard / ICS ---------------- */

const physicalLines = (s) => s.split('\r\n').filter((l) => l.length > 0);
const assertFolded = (s) => {
  for (const line of physicalLines(s)) {
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `Zeile zu lang (${Buffer.byteLength(line, 'utf8')} Oktette): ${line}`);
  }
};
const unfold = (s) => s.replace(/\r\n /g, '');

test('vCard: Aufbau und Escaping', () => {
  const v = L.buildVCard({
    name: 'Hans Müller, Dr.; Sohn',
    org: 'Firma; GmbH',
    title: 'Chef, Stellvertreter',
    phone: '+49 30 123',
    email: 'hans@example.de',
    url: 'https://example.de',
    address: 'Hauptstr. 1, 10115 Berlin',
    note: 'Zeile 1\nZeile 2 \\ Ende',
  });
  assert.ok(v.startsWith('BEGIN:VCARD\r\nVERSION:3.0\r\n'));
  assert.ok(v.endsWith('END:VCARD\r\n'));
  assert.ok(v.includes('FN:Hans Müller\\, Dr.\\; Sohn'));
  assert.ok(v.includes('ORG:Firma\\; GmbH'));
  assert.ok(v.includes('TITLE:Chef\\, Stellvertreter'));
  assert.ok(v.includes('ADR;TYPE=HOME:;;Hauptstr. 1\\, 10115 Berlin;;;;'));
  assert.ok(v.includes('NOTE:Zeile 1\\nZeile 2 \\\\ Ende'));
  assertFolded(v);
  assert.throws(() => L.buildVCard({}), Error);
  assert.throws(() => L.buildVCard({ name: '  ' }), Error);
});

test('vCard: Faltung ≤ 75 Oktette, UTF-8-sicher, verlustfrei', () => {
  const note = 'Ümläute und ß '.repeat(20) + 'Ende, mit; Zeichen';
  const v = L.buildVCard({ name: 'Erika Mustermann', note });
  assertFolded(v);
  assert.ok(unfold(v).includes('NOTE:' + note.replace(/,/g, '\\,').replace(/;/g, '\\;')));
  // kein Ersatzzeichen / kaputtes UTF-8 an Faltstellen
  assert.doesNotMatch(v, /�/);
});

test('ICS: Termin in UTC, Escaping, Faltung', () => {
  const ics = L.buildIcs({
    title: 'Besprechung, wichtig; Teil 1',
    start: '2026-01-15T10:00',
    end: '2026-01-15T11:30',
    location: 'Büro, Raum 3',
    description: 'Agenda:\n- Punkt 1\n- Punkt 2',
    uid: 'test-123@toolbox',
    dtstamp: new Date(Date.UTC(2026, 0, 1, 12, 0, 0)),
  });
  const utc = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  assert.ok(ics.includes('BEGIN:VCALENDAR\r\nVERSION:2.0'));
  assert.ok(ics.includes('UID:test-123@toolbox'));
  assert.ok(ics.includes('DTSTAMP:20260101T120000Z'));
  assert.ok(ics.includes(`DTSTART:${utc(local(2026, 1, 15, 10, 0))}`));
  assert.ok(ics.includes(`DTEND:${utc(local(2026, 1, 15, 11, 30))}`));
  assert.ok(ics.includes('SUMMARY:Besprechung\\, wichtig\\; Teil 1'));
  assert.ok(ics.includes('LOCATION:Büro\\, Raum 3'));
  assert.ok(ics.includes('DESCRIPTION:Agenda:\\n- Punkt 1\\n- Punkt 2'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assertFolded(ics);

  // ohne end: +1 Stunde; ohne uid/dtstamp werden sie erzeugt
  const auto = L.buildIcs({ title: 'X', start: local(2026, 5, 1, 9, 0) });
  assert.match(auto, /UID:.+@toolbox/);
  assert.match(auto, /DTSTAMP:\d{8}T\d{6}Z/);
  assert.ok(auto.includes(`DTEND:${utc(local(2026, 5, 1, 10, 0))}`));

  assert.throws(() => L.buildIcs({ start: '2026-01-15T10:00' }), Error);
  assert.throws(() => L.buildIcs({ title: 'X', start: '15.01.2026' }), Error);
  assert.throws(() => L.buildIcs({ title: 'X', start: '2026-02-30T10:00' }), Error);
  assert.throws(() => L.buildIcs({ title: 'X', start: '2026-01-15T11:00', end: '2026-01-15T10:00' }), Error);
});

test('ICS: ganztägig, DTEND exklusiv (+1 Tag)', () => {
  const one = L.buildIcs({ title: 'Feiertag', start: '2026-01-31', allDay: true, uid: 'a@b' });
  assert.ok(one.includes('DTSTART;VALUE=DATE:20260131'));
  assert.ok(one.includes('DTEND;VALUE=DATE:20260201')); // Monatswechsel
  const multi = L.buildIcs({ title: 'Urlaub', start: '2026-12-24', end: '2026-12-26', allDay: true, uid: 'a@b' });
  assert.ok(multi.includes('DTSTART;VALUE=DATE:20261224'));
  assert.ok(multi.includes('DTEND;VALUE=DATE:20261227')); // Ende inklusiv gedacht → +1
  assertFolded(multi);
});

/* ---------------- Hostname / IP ---------------- */

test('Hostname: gültig und ungültig', () => {
  for (const ok of ['example.de', 'www.example.co.uk', 'a-b.sub-domain.example.com',
    'xn--mnchen-3ya.de', 'example.de.', '123.example.de', 'a.bc']) {
    assert.equal(L.isValidHostname(ok), true, ok);
  }
  for (const bad of ['', 'localhost', 'foo.localhost', 'drucker.local', 'server.internal',
    '192.168.1.1', '::1', 'foo_bar.example.de', '-foo.example.de', 'foo-.example.de',
    'foo..example.de', '.example.de', 'example', 'example.123', 'example.d',
    'münchen.de', 'foo bar.de', 'a.b', 'a'.repeat(64) + '.de', ('a.'.repeat(130)) + 'de',
    null, 42, undefined]) {
    assert.equal(L.isValidHostname(bad), false, String(bad));
  }
});

test('IP: private Bereiche IPv4', () => {
  for (const ip of ['10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.1',
    '192.168.1.1', '127.0.0.1', '127.5.0.1', '169.254.1.1', '100.64.0.1', '100.127.0.1',
    '0.0.0.0', '0.1.2.3', '192.0.0.1', '198.18.0.1', '198.19.255.1', '240.0.0.1',
    '255.255.255.255']) {
    assert.equal(L.isPrivateIp(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '192.167.1.1',
    '100.63.0.1', '100.128.0.1', '198.17.0.1', '198.20.0.1', '223.255.255.1',
    '999.1.1.1', '1.2.3', '1.2.3.4.5', 'abc', '', null]) {
    assert.equal(L.isPrivateIp(ip), false, String(ip));
  }
});

test('IP: private Bereiche IPv6 inkl. eingebetteter IPv4', () => {
  for (const ip of ['::1', '::', 'fe80::1', 'fe9a::abcd', 'febf::1', 'fc00::1',
    'fd12:3456::1', '::ffff:192.168.0.1', '::ffff:10.0.0.5', '::ffff:c0a8:101',
    'FE80::1', '::ffff:0:0']) {
    assert.equal(L.isPrivateIp(ip), true, ip);
  }
  for (const ip of ['2001:4860:4860::8888', '::ffff:8.8.8.8', 'fec0::1', 'fe70::1',
    'fbff::1', 'gggg::1', '1:2:3', 'fe80::1%eth0', '12345::']) {
    assert.equal(L.isPrivateIp(ip), false, ip);
  }
});

/* ---------------- Base64 / URL / JWT ---------------- */

test('Base64 und URL: Roundtrip und Fehler', () => {
  assert.equal(L.base64EncodeUtf8('Grüße ✓'), Buffer.from('Grüße ✓', 'utf8').toString('base64'));
  assert.equal(L.base64DecodeUtf8(L.base64EncodeUtf8('Grüße ✓ ß')), 'Grüße ✓ ß');
  assert.equal(L.base64DecodeUtf8('SGVsbG8='), 'Hello');
  assert.equal(L.base64DecodeUtf8('SGVsbG8'), 'Hello'); // Padding darf fehlen
  assert.throws(() => L.base64DecodeUtf8('!!!'), Error);
  assert.throws(() => L.base64DecodeUtf8('A'), Error);
  assert.throws(() => L.base64DecodeUtf8('/w=='), Error); // kein gültiges UTF-8

  assert.equal(L.urlEncode('a b&c=ü'), 'a%20b%26c%3D%C3%BC');
  assert.equal(L.urlDecode('a%20b%26c%3D%C3%BC'), 'a b&c=ü');
  assert.throws(() => L.urlDecode('%E0%A4%A'), Error);
  assert.throws(() => L.urlDecode('%zz'), Error);
});

test('JWT: dekodieren ohne Verifikation, Fehler bei falschem Format', () => {
  const b64url = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = { sub: '123', name: 'Jürgen', admin: true };
  const token = `${b64url(header)}.${b64url(payload)}.dGVzdHNpZw`;
  const decoded = L.decodeJwt(token);
  assert.deepEqual(decoded.header, header);
  assert.deepEqual(decoded.payload, payload);
  assert.equal(decoded.signature, 'dGVzdHNpZw');
  // Originaltext bleibt erhalten, damit große Zahlen nicht gerundet angezeigt werden
  const big = '{"id":12345678901234567890}';
  assert.equal(L.decodeJwt(`${b64url(header)}.${Buffer.from(big).toString('base64url')}.sig`).payloadText, big);

  for (const bad of ['', 'nur.ein', 'a.b.c.d', '..', `${b64url(header)}..sig`,
    '!!!.eyJhIjoxfQ.sig', `${Buffer.from('kein json').toString('base64url')}.${b64url(payload)}.sig`,
    `${b64url([1, 2])}.${b64url(payload)}.sig`, null]) {
    assert.throws(() => L.decodeJwt(bad), Error, String(bad));
  }
});

/* ---------------- Regressionen aus dem Code-Review ---------------- */

test('Cron: Feld mit führendem * zählt als Stern (UND-Regel wie Vixie)', () => {
  assert.deepEqual(L.cronNext('0 0 */2 * 1', local(2026, 12, 1), 2).map(fmt),
    [[2026, 12, 7, 0, 0], [2026, 12, 21, 0, 0]]);
  assert.match(L.describeCron('0 0 */2 * 1', 'de'), /aber nur Montag um 00:00$/);
  assert.match(L.describeCron('0 0 */10 * *', 'de'), /^Am 1\., 11\., 21\. und 31\. Tag des Monats/);
});

test('Cron: Beschreibung bei nicht glatt teilbaren Schritten', () => {
  assert.equal(L.describeCron('*/45 * * * *', 'de'), 'Jede Stunde zu den Minuten 0 und 45');
  assert.equal(L.describeCron('*/90 * * * *', 'en'), 'Every hour at minute 0');
  assert.equal(L.describeCron('0 */5 * * *', 'de'), 'Täglich um 00:00, 05:00, 10:00, 15:00 und 20:00');
  assert.equal(L.describeCron('0 */6 * * *', 'de'), 'Alle 6 Stunden zur Minute 0');
});

test('Cron: Zeitumstellung', () => {
  const old = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  try {
    const iso = (e, from, n) => L.cronNext(e, new Date(from), n).map((d) => d.toISOString().slice(0, 16));
    assert.deepEqual(iso('*/30 * * * *', '2026-10-25T01:10:00Z', 2), ['2026-10-25T01:30', '2026-10-25T02:00']);
    assert.deepEqual(iso('*/30 * * * *', '2026-10-24T23:59:00Z', 5),
      ['2026-10-25T00:00', '2026-10-25T00:30', '2026-10-25T01:00', '2026-10-25T01:30', '2026-10-25T02:00']);
    // feste Uhrzeit läuft in der doppelten Stunde nur einmal
    assert.deepEqual(iso('30 2 * * *', '2026-10-24T22:00:00Z', 2), ['2026-10-25T00:30', '2026-10-26T01:30']);
    assert.deepEqual(iso('0 * * * *', '2026-03-29T00:30:00Z', 2), ['2026-03-29T01:00', '2026-03-29T02:00']);
  } finally {
    if (old === undefined) delete process.env.TZ; else process.env.TZ = old;
  }
});

test('JSON: Formatieren verändert keine Werte', () => {
  assert.equal(L.formatJson('{"id":12345678901234567890, "x":1.10}', ''), '{"id":12345678901234567890,"x":1.10}');
  const v = { a: [1, -2.5e3, { b: 'x, "y": {[\\' }], leer: {}, l: [], n: null, t: true, 'ü:': '' };
  for (const indent of ['  ', '\t', '']) {
    assert.equal(L.formatJson(JSON.stringify(v, null, 3), indent), JSON.stringify(v, null, indent));
  }
  assert.equal(L.formatJson(' 42 ', '  '), '42');
  assert.throws(() => L.formatJson('{a:1}', '  '), SyntaxError);
});

test('Prüfsummen aus üblichen Schreibweisen', () => {
  const h = 'ab12'.repeat(16), h512 = 'cd34'.repeat(32);
  for (const s of [h, h.toUpperCase(), `${h}  debian.iso`, `SHA256:${h}`, `SHA256 (debian.iso) = ${h}`,
    h.match(/../g).join(':'), h.slice(0, 32) + '\n' + h.slice(32)]) {
    assert.deepEqual(L.extractHashes(s), [h], s);
  }
  assert.deepEqual(L.extractHashes(h512 + ' *a.iso'), [h512]);
  assert.deepEqual(L.extractHashes(h.slice(1)), []);
  assert.deepEqual(L.extractHashes(''), []);
});
