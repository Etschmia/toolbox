/* Toolbox-Library: reine Logik für die neuen Werkzeuge (Cron, Diff, Passwörter,
   Schach-FEN, vCard/ICS, DNS-Prüfungen, Base64/URL/JWT).
   Läuft im Browser als globales `ToolboxLib` und in Node per module.exports
   (gleiches Muster wie markup.js). Keine Abhängigkeiten, kein DOM, kein Netz. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ToolboxLib = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ================================================================
     Cron
     ================================================================ */

  const MONTH_NAMES = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
  const DOW_NAMES = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };
  const CRON_FIELDS = [
    { key: 'minute', label: 'Minute', min: 0, max: 59 },
    { key: 'hour', label: 'Stunde', min: 0, max: 23 },
    { key: 'dom', label: 'Tag des Monats', min: 1, max: 31 },
    { key: 'month', label: 'Monat', min: 1, max: 12, names: MONTH_NAMES },
    { key: 'dow', label: 'Wochentag', min: 0, max: 7, names: DOW_NAMES },
  ];

  function cronValue(token, field) {
    const up = token.toUpperCase();
    if (field.names && Object.prototype.hasOwnProperty.call(field.names, up)) return field.names[up];
    if (!/^\d+$/.test(token)) {
      throw new Error(`Cron: ungültiger Wert „${token}“ im Feld ${field.label}` +
        (field.names ? ` (erlaubt: ${field.min}–${field.max} oder ${Object.keys(field.names).join(', ')})` : ` (erlaubt: ${field.min}–${field.max})`));
    }
    const v = parseInt(token, 10);
    if (v < field.min || v > field.max) {
      throw new Error(`Cron: Wert ${v} im Feld ${field.label} ist außerhalb von ${field.min}–${field.max}`);
    }
    return v;
  }

  function parseCronField(text, field) {
    const values = new Set();
    for (const part of text.split(',')) {
      if (!part) throw new Error(`Cron: leeres Listenelement im Feld ${field.label} („${text}“)`);
      const slash = part.split('/');
      if (slash.length > 2) throw new Error(`Cron: ungültiger Ausdruck „${part}“ im Feld ${field.label}`);
      let step = 1;
      if (slash.length === 2) {
        if (!/^\d+$/.test(slash[1]) || parseInt(slash[1], 10) < 1) {
          throw new Error(`Cron: Schrittweite muss eine positive Zahl sein („${part}“, Feld ${field.label})`);
        }
        step = parseInt(slash[1], 10);
      }
      const base = slash[0];
      let lo, hi;
      if (base === '*') {
        lo = field.min; hi = field.key === 'dow' ? 6 : field.max;
      } else if (base.includes('-')) {
        const ends = base.split('-');
        if (ends.length !== 2 || !ends[0] || !ends[1]) {
          throw new Error(`Cron: ungültiger Bereich „${base}“ im Feld ${field.label}`);
        }
        lo = cronValue(ends[0], field);
        hi = cronValue(ends[1], field);
        if (lo > hi) throw new Error(`Cron: Bereich „${base}“ im Feld ${field.label} läuft rückwärts (${lo} > ${hi})`);
      } else {
        lo = cronValue(base, field);
        hi = slash.length === 2 ? (field.key === 'dow' ? 6 : field.max) : lo; // „a/n“ wie Vixie-Cron: a bis Maximum
      }
      for (let v = lo; v <= hi; v += step) values.add(field.key === 'dow' && v === 7 ? 0 : v);
    }
    if (!values.size) throw new Error(`Cron: Feld ${field.label} („${text}“) ergibt keine Werte`);
    return [...values].sort((a, b) => a - b);
  }

  /* parseCron("30 3 * * MON-FRI") →
     { minute:[30], hour:[3], dom:[1..31], month:[1..12], dow:[1,2,3,4,5],
       domRestricted:false, dowRestricted:true }
     „Restricted“ heißt wie bei Vixie-Cron: Feld beginnt nicht mit „*“. Auch
     „* /2“ gilt also als Stern (UND-Regel unten), „1-31“ als eingeschränkt.
     fixedTime: weder Minute noch Stunde beginnen mit „*“. */
  function parseCron(expr) {
    if (typeof expr !== 'string' || !expr.trim()) throw new Error('Cron: Ausdruck fehlt (5 Felder erwartet: Minute Stunde Tag Monat Wochentag)');
    const parts = expr.trim().split(/\s+/);
    if (parts.length !== 5) {
      throw new Error(`Cron: 5 Felder erwartet (Minute Stunde Tag Monat Wochentag), aber ${parts.length} gefunden: „${expr.trim()}“`);
    }
    const out = {};
    CRON_FIELDS.forEach((field, i) => { out[field.key] = parseCronField(parts[i], field); });
    out.domRestricted = !parts[2].startsWith('*');
    out.dowRestricted = !parts[4].startsWith('*');
    out.fixedTime = !parts[0].startsWith('*') && !parts[1].startsWith('*');
    return out;
  }

  /* Nächste Ausführungen strikt nach fromDate, in lokaler Zeit.
     DOM/DOW-Semantik wie Vixie-Cron: sind Tag und Wochentag beide
     eingeschränkt, genügt eines von beiden (ODER), sonst gilt UND.
     Zeitumstellung: Innerhalb eines Tages wird in absoluter Zeit gerechnet,
     damit eine doppelte Stunde zweimal durchlaufen wird. Jobs mit fester
     Uhrzeit laufen darin wie bei Vixie-Cron nur einmal.
     Suche mit Sprüngen (Monat/Tag/Stunde), Obergrenze 8 Jahre je Treffer
     (deckt auch 29. Februar über eine Nicht-Schaltjahr-Grenze ab). */
  function cronNext(exprOrParsed, fromDate, count) {
    const p = typeof exprOrParsed === 'string' ? parseCron(exprOrParsed) : exprOrParsed;
    if (!p || !Array.isArray(p.minute) || !Array.isArray(p.hour) || !Array.isArray(p.dom) ||
        !Array.isArray(p.month) || !Array.isArray(p.dow)) {
      throw new Error('cronNext: Cron-Ausdruck oder Ergebnis von parseCron erwartet');
    }
    const from = fromDate instanceof Date ? fromDate : new Date(fromDate);
    if (isNaN(from.getTime())) throw new Error('cronNext: ungültiges Startdatum');
    const n = count == null ? 1 : count;
    if (!Number.isInteger(n) || n < 1) throw new Error('cronNext: count muss eine positive ganze Zahl sein');

    const minuteSet = new Set(p.minute), hourSet = new Set(p.hour),
      domSet = new Set(p.dom), monthSet = new Set(p.month), dowSet = new Set(p.dow);
    const nextIn = (sorted, v) => { for (const x of sorted) if (x > v) return x; return null; };

    const results = [];
    const MIN = 60000;
    const d = new Date((Math.floor(from.getTime() / MIN) + 1) * MIN);
    const skip = (minutes) => d.setTime(d.getTime() + minutes * MIN);
    // Zweites Vorkommen einer Uhrzeit? (Der Konstruktor liefert stets das erste.)
    const isRepeat = () => new Date(d.getFullYear(), d.getMonth(), d.getDate(),
      d.getHours(), d.getMinutes()).getTime() < d.getTime();
    let limit = new Date(d.getFullYear() + 8, d.getMonth(), d.getDate());
    let guard = 0;
    while (results.length < n) {
      if (d > limit || ++guard > 5000000) {
        throw new Error('Cron: keine (weitere) Ausführung innerhalb von 8 Jahren gefunden — Ausdruck läuft evtl. nie (z. B. 30. Februar)');
      }
      if (!monthSet.has(d.getMonth() + 1)) { d.setDate(1); d.setHours(0, 0, 0, 0); d.setMonth(d.getMonth() + 1); continue; }
      const domMatch = domSet.has(d.getDate());
      const dowMatch = dowSet.has(d.getDay());
      const dayMatch = (p.domRestricted && p.dowRestricted) ? (domMatch || dowMatch) : (domMatch && dowMatch);
      if (!dayMatch) { d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 1); continue; }
      if (!hourSet.has(d.getHours())) {
        skip(60 - d.getMinutes()); // zur nächsten vollen Stunde
        continue;
      }
      if (!minuteSet.has(d.getMinutes())) {
        const nm = nextIn(p.minute, d.getMinutes());
        skip((nm == null ? 60 : nm) - d.getMinutes());
        continue;
      }
      if (p.fixedTime && isRepeat()) { skip(1); continue; }
      results.push(new Date(d.getTime()));
      limit = new Date(d.getFullYear() + 8, d.getMonth(), d.getDate());
      skip(1);
    }
    return results;
  }

  const DOW_LABELS = {
    de: ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'],
    en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  };
  const MONTH_LABELS = {
    de: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
    en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  };
  const pad2 = (v) => String(v).padStart(2, '0');
  const isFull = (arr, lo, hi) => arr.length === hi - lo + 1 && arr[0] === lo && arr[arr.length - 1] === hi;
  const isContiguous = (arr) => arr.every((v, i) => i === 0 || v === arr[i - 1] + 1);
  /* Schrittweite von „* /n“, aber nur wenn sie glatt aufgeht: Cron beginnt
     jede Stunde bzw. jeden Tag neu, „* /45“ ist also nicht „alle 45 Minuten“. */
  const stepOf = (text, size) => {
    const m = text.match(/^\*\/(\d+)$/);
    const n = m ? parseInt(m[1], 10) : 0;
    return n && size % n === 0 ? n : null;
  };
  const joinList = (items, lang) => items.length <= 1 ? (items[0] || '')
    : items.slice(0, -1).join(', ') + (lang === 'de' ? ' und ' : ' and ') + items[items.length - 1];

  /* Kurze, ehrliche Beschreibung. Nur de/en sind ausformuliert; andere
     Sprachen (z. B. hy, ru) fallen bewusst auf Englisch zurück. */
  function describeCron(expr, lang) {
    const p = parseCron(expr);
    const L = lang === 'de' ? 'de' : 'en'; // Fallback für hy/ru/…: Englisch
    const fields = expr.trim().split(/\s+/);
    const de = L === 'de';

    // Zeit-Teil
    const minStep = stepOf(fields[0], 60), hourStep = stepOf(fields[1], 24);
    const minFull = isFull(p.minute, 0, 59), hourFull = isFull(p.hour, 0, 23);
    let time = null, everyMinute = false;
    if (minFull && hourFull) { time = de ? 'Jede Minute' : 'Every minute'; everyMinute = true; }
    else if (minStep && hourFull) time = de ? `Alle ${minStep} Minuten` : `Every ${minStep} minutes`;
    else if (p.minute.length === 1 && p.hour.length === 1) time = `${pad2(p.hour[0])}:${pad2(p.minute[0])}`;
    else if (p.minute.length === 1 && hourFull) time = de ? `Jede Stunde zur Minute ${p.minute[0]}` : `Every hour at minute ${p.minute[0]}`;
    else if (hourFull) time = (de ? 'Jede Stunde zu den Minuten ' : 'Every hour at minutes ') + joinList(p.minute.map(String), L);
    else if (p.minute.length === 1 && hourStep) time = de ? `Alle ${hourStep} Stunden zur Minute ${p.minute[0]}` : `Every ${hourStep} hours at minute ${p.minute[0]}`;
    else if (minStep && p.hour.length === 1) time = de ? `Alle ${minStep} Minuten in der Stunde ${pad2(p.hour[0])}` : `Every ${minStep} minutes during hour ${pad2(p.hour[0])}`;
    else if (p.hour.length === 1) time = joinList(p.minute.map((m) => `${pad2(p.hour[0])}:${pad2(m)}`), L);
    else if (p.minute.length === 1) time = joinList(p.hour.map((h) => `${pad2(h)}:${pad2(p.minute[0])}`), L);
    else time = (de ? 'Minuten ' : 'Minutes ') + p.minute.join(', ') + (de ? ' der Stunden ' : ' of hours ') + p.hour.join(', ');
    const timeIsClock = /^\d{2}:\d{2}/.test(time);

    // Tages-Teil
    const dowPart = () => {
      if (p.dow.length > 2 && isContiguous(p.dow)) {
        return `${DOW_LABELS[L][p.dow[0]]} ${de ? 'bis' : 'to'} ${DOW_LABELS[L][p.dow[p.dow.length - 1]]}`;
      }
      return joinList(p.dow.map((d) => DOW_LABELS[L][d]), L);
    };
    const domPart = () => de
      ? `Am ${joinList(p.dom.map((d) => d + '.'), L)} Tag des Monats`
      : `On day ${joinList(p.dom.map(String), L)} of the month`;
    let day = null;
    if (p.domRestricted && p.dowRestricted) {
      // ODER-Semantik ehrlich benennen
      day = domPart() + (de ? ' oder ' : ' or ') + dowPart() + 's';
    } else {
      // UND-Semantik (mindestens ein Feld beginnt mit „*“, z. B. „* /2“)
      const domLimited = !isFull(p.dom, 1, 31), dowLimited = !isFull(p.dow, 0, 6);
      if (domLimited && dowLimited) day = domPart() + (de ? ', aber nur ' : ', but only on ') + dowPart();
      else if (dowLimited) day = dowPart();
      else if (domLimited) day = domPart();
    }

    let month = null;
    if (!isFull(p.month, 1, 12)) {
      month = (de ? 'im ' : 'in ') + (p.month.length > 2 && isContiguous(p.month)
        ? `${MONTH_LABELS[L][p.month[0] - 1]} ${de ? 'bis' : 'to'} ${MONTH_LABELS[L][p.month[p.month.length - 1] - 1]}`
        : joinList(p.month.map((m) => MONTH_LABELS[L][m - 1]), L));
    }

    if (!day && !month) {
      if (everyMinute || !timeIsClock) return time;
      return de ? `Täglich um ${time}` : `Every day at ${time}`;
    }
    const parts = [];
    if (day) parts.push(day);
    if (month) parts.push(month);
    let head = parts.join(', ');
    if (timeIsClock) return `${head} ${de ? 'um' : 'at'} ${time}`;
    return `${time.charAt(0).toUpperCase() + time.slice(1)}, ${head.charAt(0).toLowerCase() + head.slice(1)}`;
  }

  /* ================================================================
     Zeilen-Diff (LCS, eigene Implementierung)
     ================================================================ */

  function splitLines(text) {
    const s = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
    if (s === '') return [];
    const lines = s.split('\n');
    if (lines[lines.length - 1] === '') lines.pop(); // abschließender Zeilenumbruch ist keine Extra-Zeile
    return lines;
  }

  /* diffLines(a, b) → { lines: [{type:'same'|'add'|'del', text, aLine?, bLine?}],
                         stats: {added, removed, same} }
     aLine/bLine sind 1-basiert. Obergrenze 2000 Zeilen je Seite (DP-Tabelle). */
  function diffLines(aText, bText) {
    const a = splitLines(aText), b = splitLines(bText);
    if (a.length > 2000 || b.length > 2000) {
      throw new Error(`Diff: höchstens 2000 Zeilen je Seite unterstützt (links ${a.length}, rechts ${b.length})`);
    }
    // Gemeinsames Präfix/Suffix abtrennen: schneller und stabilere Ausgabe
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length, endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    const midA = a.slice(start, endA), midB = b.slice(start, endB);
    const n = midA.length, m = midB.length;

    // LCS-Längen als DP-Tabelle (von hinten)
    const dp = new Uint32Array((n + 1) * (m + 1));
    const at = (i, j) => i * (m + 1) + j;
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[at(i, j)] = midA[i] === midB[j]
          ? dp[at(i + 1, j + 1)] + 1
          : Math.max(dp[at(i + 1, j)], dp[at(i, j + 1)]);
      }
    }
    const lines = [];
    const stats = { added: 0, removed: 0, same: 0 };
    const pushSame = (text, ai, bi) => { lines.push({ type: 'same', text, aLine: ai + 1, bLine: bi + 1 }); stats.same++; };
    for (let i = 0; i < start; i++) pushSame(a[i], i, i);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) { pushSame(midA[i], start + i, start + j); i++; j++; }
      else if (dp[at(i + 1, j)] >= dp[at(i, j + 1)]) {
        lines.push({ type: 'del', text: midA[i], aLine: start + i + 1 }); stats.removed++; i++;
      } else {
        lines.push({ type: 'add', text: midB[j], bLine: start + j + 1 }); stats.added++; j++;
      }
    }
    while (i < n) { lines.push({ type: 'del', text: midA[i], aLine: start + i + 1 }); stats.removed++; i++; }
    while (j < m) { lines.push({ type: 'add', text: midB[j], bLine: start + j + 1 }); stats.added++; j++; }
    for (let k = 0; endA + k < a.length; k++) pushSame(a[endA + k], endA + k, endB + k);
    return { lines, stats };
  }

  /* ================================================================
     Passwörter & Merk-Sätze
     ================================================================ */

  const CHARSETS = {
    lower: 'abcdefghijklmnopqrstuvwxyz',
    upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    digits: '0123456789',
    symbols: '!@#$%^&*()-_=+[]{};:,.<>?/',
  };
  const AMBIGUOUS = 'Il1O0';

  function selectedCharsets(classes, excludeAmbiguous) {
    const chosen = classes || { lower: true, upper: true, digits: true, symbols: true };
    const sets = [];
    for (const key of Object.keys(CHARSETS)) {
      if (!chosen[key]) continue;
      let set = CHARSETS[key];
      if (excludeAmbiguous) set = [...set].filter((c) => !AMBIGUOUS.includes(c)).join('');
      if (set) sets.push(set);
    }
    return sets;
  }

  /* Größe des Zeichenpools für die gewählten Klassen (für passwordEntropy). */
  function passwordPoolSize(opts) {
    const o = opts || {};
    return selectedCharsets(o.classes, o.excludeAmbiguous).join('').length;
  }

  /* Entropie in Bit, ehrlich gerechnet: jede Stelle gleichverteilt aus dem
     Pool → length * log2(poolSize). (Die Klassen-Garantie in generatePassword
     senkt den Wert minimal; das ist hier bewusst nicht eingerechnet.) */
  function passwordEntropy(opts) {
    const o = opts || {};
    if (!Number.isInteger(o.length) || o.length < 1) throw new Error('passwordEntropy: length muss eine positive ganze Zahl sein');
    if (!Number.isInteger(o.poolSize) || o.poolSize < 2) throw new Error('passwordEntropy: poolSize muss eine ganze Zahl ≥ 2 sein');
    return o.length * Math.log2(o.poolSize);
  }

  /* Merk-Satz: words * log2(listSize). Ein festes Trennzeichen trägt keine
     Entropie bei und wird deshalb nicht eingerechnet. */
  function passphraseEntropy(opts) {
    const o = opts || {};
    if (!Number.isInteger(o.words) || o.words < 1) throw new Error('passphraseEntropy: words muss eine positive ganze Zahl sein');
    if (!Number.isInteger(o.listSize) || o.listSize < 2) throw new Error('passphraseEntropy: listSize muss eine ganze Zahl ≥ 2 sein');
    return o.words * Math.log2(o.listSize);
  }

  /* Standard-Zufall: crypto.getRandomValues mit Rejection Sampling,
     damit kein Modulo-Bias entsteht. Liefert gleichverteilt 0..n-1. */
  function cryptoRandomInt(n) {
    const cryptoObj = typeof crypto !== 'undefined' ? crypto : null;
    if (!cryptoObj || !cryptoObj.getRandomValues) throw new Error('Kein kryptografischer Zufall verfügbar (crypto.getRandomValues fehlt)');
    const limit = Math.floor(0x100000000 / n) * n;
    const buf = new Uint32Array(1);
    let v;
    do { cryptoObj.getRandomValues(buf); v = buf[0]; } while (v >= limit);
    return v % n;
  }

  /* generatePassword({length, classes:{lower,upper,digits,symbols},
     excludeAmbiguous}, randomInt?)
     Garantiert mindestens ein Zeichen je gewählter Klasse; Rest aus dem
     Gesamtpool; danach Fisher-Yates mit demselben Zufall, damit die
     garantierten Zeichen nicht vorne stehen. randomInt(n) ist für Tests
     injizierbar und muss 0 ≤ Ergebnis < n liefern. */
  function generatePassword(opts, randomInt) {
    const o = opts || {};
    const length = o.length == null ? 16 : o.length;
    const sets = selectedCharsets(o.classes, o.excludeAmbiguous);
    if (!sets.length) throw new Error('generatePassword: mindestens eine Zeichenklasse auswählen');
    if (!Number.isInteger(length) || length < sets.length) {
      throw new Error(`generatePassword: length muss eine ganze Zahl ≥ ${sets.length} sein (eine Stelle je gewählter Klasse)`);
    }
    const rand = typeof randomInt === 'function' ? randomInt : cryptoRandomInt;
    const pick = (set) => {
      const idx = rand(set.length);
      if (!Number.isInteger(idx) || idx < 0 || idx >= set.length) {
        throw new Error(`generatePassword: randomInt(${set.length}) lieferte ungültigen Wert ${idx}`);
      }
      return set[idx];
    };
    const pool = sets.join('');
    const chars = sets.map(pick);
    while (chars.length < length) chars.push(pick(pool));
    for (let i = chars.length - 1; i > 0; i--) {
      const j = rand(i + 1);
      if (!Number.isInteger(j) || j < 0 || j > i) throw new Error(`generatePassword: randomInt(${i + 1}) lieferte ungültigen Wert ${j}`);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join('');
  }

  /* Eingebettete deutsche Wortliste für Merk-Sätze: einfache, gut merkbare
     Substantive, selbst zusammengestellt (keine externe Quelle).
     384 Wörter → log2(384) ≈ 8,58 Bit pro Wort. */
  const WORDLIST = [
    // Natur & Landschaft
    'apfel', 'baum', 'blume', 'berg', 'fluss', 'see', 'wald', 'wiese',
    'sonne', 'mond', 'stern', 'wolke', 'regen', 'schnee', 'wind', 'feuer',
    'insel', 'strand', 'welle', 'sand', 'stein', 'felsen', 'tal', 'wüste',
    'höhle', 'hügel', 'quelle', 'bach', 'teich', 'moor', 'heide', 'düne',
    'klippe', 'blitz', 'donner', 'nebel', 'frost', 'hitze', 'kälte', 'sturm',
    'hagel', 'tau', 'reif', 'regenbogen', 'horizont', 'galaxie', 'planet', 'komet',
    'mondschein', 'garten', 'balkon', 'zaun', 'weg', 'feld', 'acker', 'wurzel',
    // Tiere
    'hund', 'katze', 'vogel', 'fisch', 'pferd', 'maus', 'wolf', 'fuchs',
    'hase', 'ente', 'frosch', 'biene', 'ameise', 'spinne', 'schlange', 'eule',
    'bär', 'löwe', 'tiger', 'elefant', 'giraffe', 'zebra', 'affe', 'kuh',
    'schwein', 'schaf', 'ziege', 'huhn', 'taube', 'wal', 'hai', 'krebs',
    // Essen & Trinken
    'brot', 'käse', 'milch', 'honig', 'zucker', 'salz', 'reis', 'nudel',
    'suppe', 'kuchen', 'torte', 'pizza', 'salat', 'gurke', 'tomate', 'zwiebel',
    'knoblauch', 'pfeffer', 'butter', 'ei', 'mehl', 'öl', 'essig', 'senf',
    'marmelade', 'schokolade', 'eis', 'kaffee', 'tee', 'saft', 'wasser', 'wein',
    'birne', 'kirsche', 'pflaume', 'pfirsich', 'melone', 'zitrone', 'orange', 'banane',
    'traube', 'erdbeere', 'himbeere', 'kartoffel', 'karotte', 'paprika', 'kohl', 'erbse',
    // Haus & Wohnen
    'haus', 'tür', 'fenster', 'dach', 'wand', 'boden', 'treppe', 'tisch',
    'stuhl', 'bett', 'lampe', 'sofa', 'regal', 'schrank', 'spiegel', 'teppich',
    'küche', 'bad', 'keller', 'garage', 'briefkasten', 'klingel', 'schlüssel', 'vorhang',
    'kissen', 'decke', 'handtuch', 'seife', 'zahnbürste', 'herd', 'ofen', 'kamin',
    // Stadt & Verkehr
    'auto', 'bus', 'zug', 'rad', 'schiff', 'boot', 'flugzeug', 'bahnhof',
    'hafen', 'markt', 'platz', 'park', 'schule', 'laden', 'kino', 'museum',
    'stadt', 'dorf', 'straße', 'brücke', 'tunnel', 'turm', 'schloss', 'kirche',
    'rathaus', 'hotel', 'kneipe', 'bäckerei', 'apotheke', 'krankenhaus', 'bibliothek', 'theater',
    // Körper, Farben, Zeit
    'kopf', 'auge', 'ohr', 'nase', 'mund', 'zahn', 'hals', 'arm',
    'hand', 'finger', 'bein', 'fuß', 'herz', 'blut', 'haut', 'haar',
    'knochen', 'rot', 'blau', 'grün', 'gelb', 'weiß', 'schwarz', 'grau',
    'rosa', 'lila', 'braun', 'silber', 'gold', 'hell', 'dunkel', 'groß',
    'klein', 'morgen', 'mittag', 'abend', 'nacht', 'tag', 'woche', 'monat',
    'jahr', 'sommer', 'winter', 'herbst', 'frühling', 'stunde', 'minute', 'sekunde',
    'heute', 'gestern', 'uhr', 'kalender', 'termin', 'pause', 'urlaub', 'reise',
    // Menschen & Berufe
    'kind', 'mann', 'frau', 'freund', 'lehrer', 'arzt', 'koch', 'fahrer',
    'maler', 'autor', 'dichter', 'musiker', 'pilot', 'richter', 'anwalt', 'baby',
    'gärtner', 'bäcker', 'schmied', 'tischler', 'maurer', 'elektriker', 'mechaniker', 'feuerwehr',
    // Dinge & Werkzeug
    'buch', 'brief', 'papier', 'stift', 'tasche', 'rucksack', 'brille', 'telefon',
    'computer', 'kamera', 'radio', 'hammer', 'nagel', 'schraube', 'seil', 'kette',
    'ring', 'münze', 'geld', 'karte', 'foto', 'bild', 'zeitung', 'heft',
    'lineal', 'schere', 'kleber', 'faden', 'knopf', 'nadel', 'kerze', 'flasche',
    'glas', 'teller', 'tasse', 'löffel', 'gabel', 'messer', 'topf', 'pfanne',
    'holz', 'eisen', 'stahl', 'plastik', 'stoff', 'leder', 'wolle', 'baumwolle',
    'beton', 'ziegel', 'farbe', 'lack', 'draht', 'rohr', 'brett', 'balken',
    // Musik, Sport, Spiel
    'lied', 'musik', 'gitarre', 'klavier', 'trommel', 'geige', 'trompete', 'flöte',
    'pinsel', 'tanz', 'chor', 'oper', 'konzert', 'festival', 'kunst', 'bühne',
    'ball', 'spiel', 'tor', 'lauf', 'sprung', 'wurf', 'sieg', 'pokal',
    'medaille', 'training', 'stadion', 'mannschaft', 'trainer', 'rekord', 'turnier', 'wettkampf',
    // Kleidung
    'hemd', 'hose', 'kleid', 'rock', 'mantel', 'jacke', 'schuh', 'socke',
    'hut', 'mütze', 'schal', 'handschuh', 'gürtel', 'krawatte', 'bluse', 'pullover',
  ];

  /* ================================================================
     Schach: FEN
     ================================================================ */

  const FEN_PIECES = 'pnbrqkPNBRQK';

  /* parseFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1") →
     { board: 8×8 (board[0] = Reihe 8, Figurenbuchstaben oder null),
       turn:'w'|'b', castling:'KQkq'|'-', enPassant:'-'|'e3',
       halfmove:Number, fullmove:Number } */
  function parseFen(fen) {
    if (typeof fen !== 'string' || !fen.trim()) throw new Error('FEN: Eingabe fehlt');
    const fields = fen.trim().split(/\s+/);
    if (fields.length !== 6) {
      throw new Error(`FEN: 6 Felder erwartet (Stellung Zugrecht Rochade En-passant Halbzug Zugnummer), aber ${fields.length} gefunden`);
    }
    const [placement, turn, castlingRaw, enPassant, halfmoveRaw, fullmoveRaw] = fields;
    const ranks = placement.split('/');
    if (ranks.length !== 8) throw new Error(`FEN: Stellung muss 8 Reihen haben, aber ${ranks.length} gefunden`);
    const board = [];
    let whiteKings = 0, blackKings = 0;
    ranks.forEach((rank, r) => {
      const row = [];
      let prevDigit = false;
      for (const ch of rank) {
        if (/[1-8]/.test(ch)) {
          if (prevDigit) throw new Error(`FEN: zwei Ziffern hintereinander in Reihe ${8 - r} („${rank}“) — Leerfelder als eine Zahl schreiben`);
          prevDigit = true;
          for (let k = 0; k < +ch; k++) row.push(null);
        } else if (FEN_PIECES.includes(ch)) {
          prevDigit = false;
          if ((ch === 'p' || ch === 'P') && (r === 0 || r === 7)) {
            throw new Error(`FEN: Bauer kann nicht auf Reihe ${8 - r} stehen`);
          }
          if (ch === 'K') whiteKings++;
          if (ch === 'k') blackKings++;
          row.push(ch);
        } else {
          throw new Error(`FEN: ungültiges Zeichen „${ch}“ in Reihe ${8 - r} (erlaubt: p n b r q k P N B R Q K und 1–8)`);
        }
      }
      if (row.length !== 8) throw new Error(`FEN: Reihe ${8 - r} („${rank}“) ergibt ${row.length} Felder statt 8`);
      board.push(row);
    });
    if (whiteKings !== 1) throw new Error(`FEN: genau ein weißer König (K) nötig, aber ${whiteKings} gefunden`);
    if (blackKings !== 1) throw new Error(`FEN: genau ein schwarzer König (k) nötig, aber ${blackKings} gefunden`);
    if (turn !== 'w' && turn !== 'b') throw new Error(`FEN: Zugrecht muss „w“ oder „b“ sein, nicht „${turn}“`);
    let castling = '-';
    if (castlingRaw !== '-') {
      if (!/^[KQkq]+$/.test(castlingRaw)) throw new Error(`FEN: Rochade muss „-“ oder eine Kombination aus K Q k q sein, nicht „${castlingRaw}“`);
      if (new Set(castlingRaw).size !== castlingRaw.length) throw new Error(`FEN: Rochade-Angabe „${castlingRaw}“ enthält doppelte Buchstaben`);
      castling = 'KQkq'.split('').filter((c) => castlingRaw.includes(c)).join('');
    }
    if (enPassant !== '-') {
      if (!/^[a-h][36]$/.test(enPassant)) throw new Error(`FEN: En-passant-Feld muss „-“ oder z. B. „e3“/„d6“ sein, nicht „${enPassant}“`);
      if (turn === 'w' && enPassant[1] !== '6') throw new Error('FEN: bei Weiß am Zug liegt das En-passant-Feld auf Reihe 6');
      if (turn === 'b' && enPassant[1] !== '3') throw new Error('FEN: bei Schwarz am Zug liegt das En-passant-Feld auf Reihe 3');
    }
    if (!/^\d+$/.test(halfmoveRaw)) throw new Error(`FEN: Halbzug-Zähler muss eine Zahl ≥ 0 sein, nicht „${halfmoveRaw}“`);
    if (!/^\d+$/.test(fullmoveRaw) || parseInt(fullmoveRaw, 10) < 1) throw new Error(`FEN: Zugnummer muss eine Zahl ≥ 1 sein, nicht „${fullmoveRaw}“`);
    return {
      board, turn, castling, enPassant,
      halfmove: parseInt(halfmoveRaw, 10), fullmove: parseInt(fullmoveRaw, 10),
    };
  }

  /* Rückweg: aus parseFen-Ergebnis (oder gleich geformtem Objekt) FEN bauen. */
  function boardToFen(parsed) {
    if (!parsed || !Array.isArray(parsed.board) || parsed.board.length !== 8 ||
        parsed.board.some((row) => !Array.isArray(row) || row.length !== 8)) {
      throw new Error('boardToFen: board muss ein 8×8-Array sein');
    }
    const placement = parsed.board.map((row) => {
      let s = '', empty = 0;
      for (const cell of row) {
        if (cell == null) { empty++; continue; }
        if (!FEN_PIECES.includes(cell)) throw new Error(`boardToFen: ungültige Figur „${cell}“`);
        if (empty) { s += empty; empty = 0; }
        s += cell;
      }
      if (empty) s += empty;
      return s;
    }).join('/');
    return [placement, parsed.turn || 'w', parsed.castling || '-', parsed.enPassant || '-',
      parsed.halfmove == null ? 0 : parsed.halfmove,
      parsed.fullmove == null ? 1 : parsed.fullmove].join(' ');
  }

  /* ================================================================
     vCard 3.0 & iCalendar
     ================================================================ */

  function utf8Length(str) {
    let n = 0;
    for (const ch of str) {
      const cp = ch.codePointAt(0);
      n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    }
    return n;
  }

  /* Zeilenfaltung nach RFC: höchstens 75 Oktette je physischer Zeile,
     Fortsetzung mit CRLF + Leerzeichen (zählt mit). UTF-8-sicher:
     gefaltet wird nur zwischen Zeichen, nie mitten in einem. */
  function foldLine(line) {
    if (utf8Length(line) <= 75) return line;
    const parts = [];
    let cur = '', curBytes = 0, limit = 75;
    for (const ch of line) {
      const b = utf8Length(ch);
      if (curBytes + b > limit) {
        parts.push(cur);
        cur = ' ' + ch;
        curBytes = 1 + b;
        limit = 75;
      } else {
        cur += ch;
        curBytes += b;
      }
    }
    parts.push(cur);
    return parts.join('\r\n');
  }

  /* Escaping für vCard-/ICS-Textwerte: Backslash, Zeilenumbrüche,
     Komma und Semikolon. */
  function escapeTextValue(value) {
    return String(value)
      .replace(/\\/g, '\\\\')
      .replace(/\r\n|\r|\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  const foldAll = (lines) => lines.map(foldLine).join('\r\n') + '\r\n';

  /* buildVCard({name, org, title, phone, email, url, address, note})
     → vCard 3.0 mit CRLF. name ist Pflicht (FN/N). address landet als
     Straßen-Komponente in ADR. Leere Felder werden weggelassen. */
  function buildVCard(opts) {
    const o = opts || {};
    const name = (o.name || '').trim();
    if (!name) throw new Error('vCard: Name ist erforderlich');
    const words = name.split(/\s+/);
    const family = words.length > 1 ? words[words.length - 1] : name;
    const given = words.length > 1 ? words.slice(0, -1).join(' ') : '';
    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `N:${escapeTextValue(family)};${escapeTextValue(given)};;;`,
      `FN:${escapeTextValue(name)}`,
    ];
    if (o.org) lines.push(`ORG:${escapeTextValue(o.org)}`);
    if (o.title) lines.push(`TITLE:${escapeTextValue(o.title)}`);
    if (o.phone) lines.push(`TEL;TYPE=CELL:${escapeTextValue(o.phone)}`);
    if (o.email) lines.push(`EMAIL:${escapeTextValue(o.email)}`);
    if (o.url) lines.push(`URL:${escapeTextValue(o.url)}`);
    if (o.address) lines.push(`ADR;TYPE=HOME:;;${escapeTextValue(o.address)};;;;`);
    if (o.note) lines.push(`NOTE:${escapeTextValue(o.note)}`);
    lines.push('END:VCARD');
    return foldAll(lines);
  }

  function formatUtc(date) {
    return date.getUTCFullYear() + pad2(date.getUTCMonth() + 1) + pad2(date.getUTCDate()) +
      'T' + pad2(date.getUTCHours()) + pad2(date.getUTCMinutes()) + pad2(date.getUTCSeconds()) + 'Z';
  }
  function formatDateOnly(y, m, d) { return `${y}${pad2(m)}${pad2(d)}`; }

  /* Datum aus Date, 'YYYY-MM-DD', 'YYYY-MM-DDTHH:mm' oder mit Sekunden.
     Strings werden als lokale Zeit gelesen. Rückgabe {date, y, m, d}. */
  function parseIcsDate(value, label) {
    if (value instanceof Date) {
      if (isNaN(value.getTime())) throw new Error(`ICS: ungültiges ${label}-Datum`);
      return { date: value, y: value.getFullYear(), m: value.getMonth() + 1, d: value.getDate() };
    }
    const match = typeof value === 'string' &&
      value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (!match) throw new Error(`ICS: ${label} muss ein Date oder 'YYYY-MM-DDTHH:mm' sein, nicht „${value}“`);
    const [, y, m, d, hh, mm, ss] = match;
    const date = new Date(+y, +m - 1, +d, +(hh || 0), +(mm || 0), +(ss || 0));
    if (date.getFullYear() !== +y || date.getMonth() !== +m - 1 || date.getDate() !== +d ||
        date.getHours() !== +(hh || 0) || date.getMinutes() !== +(mm || 0)) {
      throw new Error(`ICS: ungültiges ${label}-Datum „${value}“`);
    }
    return { date, y: +y, m: +m, d: +d };
  }

  function makeUid() {
    let rand;
    try {
      const buf = new Uint8Array(8);
      crypto.getRandomValues(buf);
      rand = [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch (e) {
      rand = Math.random().toString(16).slice(2, 18);
    }
    return `${Date.now().toString(36)}-${rand}@toolbox`;
  }

  /* buildIcs({title, start, end, location, description, allDay, uid?, dtstamp?})
     → iCalendar mit einem VEVENT, CRLF, Faltung, Escaping.
     start/end: Date oder 'YYYY-MM-DDTHH:mm' (lokale Zeit) → Ausgabe in UTC (…Z).
     allDay: DATE-Werte; DTEND ist exklusiv, also end (inklusiv gedacht) + 1 Tag,
     ohne end: start + 1 Tag. Ohne end (nicht ganztägig): start + 1 Stunde.
     uid/dtstamp sind nur für Tests überschreibbar. */
  function buildIcs(opts) {
    const o = opts || {};
    const title = (o.title || '').trim();
    if (!title) throw new Error('ICS: Titel ist erforderlich');
    if (o.start == null) throw new Error('ICS: Start ist erforderlich');
    const start = parseIcsDate(o.start, 'Start');
    const stamp = o.dtstamp != null ? parseIcsDate(o.dtstamp, 'DTSTAMP').date : new Date();
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Toolbox//Werkzeuge//DE',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      `UID:${o.uid || makeUid()}`,
      `DTSTAMP:${formatUtc(stamp)}`,
    ];
    if (o.allDay) {
      const endBase = o.end != null ? parseIcsDate(o.end, 'Ende') : start;
      const endExclusive = new Date(endBase.y, endBase.m - 1, endBase.d + 1);
      if (endExclusive <= new Date(start.y, start.m - 1, start.d)) {
        throw new Error('ICS: Ende liegt vor dem Start');
      }
      lines.push(`DTSTART;VALUE=DATE:${formatDateOnly(start.y, start.m, start.d)}`);
      lines.push(`DTEND;VALUE=DATE:${formatDateOnly(endExclusive.getFullYear(), endExclusive.getMonth() + 1, endExclusive.getDate())}`);
    } else {
      const end = o.end != null ? parseIcsDate(o.end, 'Ende').date : new Date(start.date.getTime() + 3600000);
      if (end <= start.date) throw new Error('ICS: Ende muss nach dem Start liegen');
      lines.push(`DTSTART:${formatUtc(start.date)}`);
      lines.push(`DTEND:${formatUtc(end)}`);
    }
    lines.push(`SUMMARY:${escapeTextValue(title)}`);
    if (o.location) lines.push(`LOCATION:${escapeTextValue(o.location)}`);
    if (o.description) lines.push(`DESCRIPTION:${escapeTextValue(o.description)}`);
    lines.push('END:VEVENT', 'END:VCALENDAR');
    return foldAll(lines);
  }

  /* ================================================================
     Hostname- & IP-Prüfung (fürs DNS-Werkzeug)
     ================================================================ */

  /* Strenge Prüfung: mindestens zwei Labels, nur a-z0-9 und Bindestrich
     (kein Unterstrich, keine Umlaute — Punycode xn--… ist erlaubt),
     kein IP-Literal, kein localhost/*.localhost/*.local/*.internal.
     Ein abschließender Punkt (FQDN-Schreibweise) ist erlaubt. */
  function isValidHostname(name) {
    if (typeof name !== 'string') return false;
    let host = name.trim().toLowerCase();
    if (host.endsWith('.')) host = host.slice(0, -1);
    if (!host || host.length > 253) return false;
    if (host.includes(':') || host.includes('_')) return false;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false; // IPv4-Literal
    const labels = host.split('.');
    if (labels.length < 2) return false;
    for (const label of labels) {
      if (label.length < 1 || label.length > 63) return false;
      if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label)) return false;
    }
    const tld = labels[labels.length - 1];
    if (tld.length < 2 || /^\d+$/.test(tld)) return false;
    if (host === 'localhost' || host.endsWith('.localhost') ||
        host.endsWith('.local') || host.endsWith('.internal')) return false;
    return true;
  }

  function parseIpv4(ip) {
    const parts = ip.split('.');
    if (parts.length !== 4) return null;
    const octets = [];
    for (const part of parts) {
      if (!/^\d{1,3}$/.test(part)) return null;
      if (part.length > 1 && part[0] === '0') return null; // führende Null = mehrdeutig
      const v = parseInt(part, 10);
      if (v > 255) return null;
      octets.push(v);
    }
    return octets;
  }

  function isPrivateIpv4(o) {
    const [a, b, c] = o;
    return a === 10 ||                                   // 10.0.0.0/8
      (a === 172 && b >= 16 && b <= 31) ||               // 172.16.0.0/12
      (a === 192 && b === 168) ||                        // 192.168.0.0/16
      a === 127 ||                                       // 127.0.0.0/8 Loopback
      (a === 169 && b === 254) ||                        // 169.254.0.0/16 Link-Local
      (a === 100 && b >= 64 && b <= 127) ||              // 100.64.0.0/10 CGNAT
      a === 0 ||                                         // 0.0.0.0/8 „dieses Netz“
      (a === 192 && b === 0 && c === 0) ||               // 192.0.0.0/24 IETF-Spezial
      (a === 198 && (b === 18 || b === 19)) ||           // 198.18.0.0/15 Benchmarking
      a >= 240;                                          // 240.0.0.0/4 reserviert, inkl. 255.255.255.255
  }

  /* IPv6 in 8 Gruppen à 16 Bit zerlegen; null bei ungültig.
     Eingebettete IPv4 am Ende (::ffff:192.168.0.1) wird mit aufgelöst. */
  function parseIpv6(ip) {
    let s = ip.toLowerCase();
    if (s.includes('%')) return null; // Zone-ID nicht unterstützt
    const v4match = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
    let v4groups = null;
    if (v4match) {
      const octets = parseIpv4(v4match[1]);
      if (!octets) return null;
      v4groups = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
      s = s.slice(0, s.length - v4match[1].length);
      if (s.endsWith(':') && !s.endsWith('::')) s = s.slice(0, -1);
      else if (!s) return null;
    }
    const halves = s.split('::');
    if (halves.length > 2) return null;
    const parsePart = (part) => {
      if (part === '') return [];
      const groups = part.split(':').map((g) => /^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN);
      return groups.some(isNaN) ? null : groups;
    };
    const left = parsePart(halves[0]);
    const right = halves.length === 2 ? parsePart(halves[1]) : [];
    if (left === null || right === null) return null;
    const tail = v4groups || [];
    let groups;
    if (halves.length === 2) {
      const missing = 8 - left.length - right.length - tail.length;
      if (missing < 1) return null;
      groups = [...left, ...Array(missing).fill(0), ...right, ...tail];
    } else {
      groups = [...left, ...tail];
      if (groups.length !== 8) return null;
    }
    return groups;
  }

  /* true für private/reservierte Adressen (siehe Bereiche oben bzw. unten),
     false für öffentliche und für ungültige Eingaben. */
  function isPrivateIp(ip) {
    if (typeof ip !== 'string') return false;
    const s = ip.trim();
    if (s.includes(':')) {
      const g = parseIpv6(s);
      if (!g) return false;
      if (g.every((v) => v === 0)) return true;                       // :: unspezifiziert
      if (g.slice(0, 7).every((v) => v === 0) && g[7] === 1) return true; // ::1 Loopback
      if ((g[0] & 0xffc0) === 0xfe80) return true;                    // fe80::/10 Link-Local
      if ((g[0] & 0xfe00) === 0xfc00) return true;                    // fc00::/7 Unique-Local
      if (g.slice(0, 5).every((v) => v === 0) && g[5] === 0xffff) {   // ::ffff:a.b.c.d
        return isPrivateIpv4([g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]);
      }
      return false;
    }
    const octets = parseIpv4(s);
    return octets ? isPrivateIpv4(octets) : false;
  }

  /* ================================================================
     Base64 / URL / JWT
     ================================================================ */

  function bytesToBase64(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  function base64EncodeUtf8(text) {
    return bytesToBase64(new TextEncoder().encode(String(text)));
  }

  function base64ToBytes(b64, label) {
    const clean = String(b64).replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) {
      throw new Error(`${label}: ungültiges Base64`);
    }
    const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
    let binary;
    try { binary = atob(padded); } catch (e) { throw new Error(`${label}: ungültiges Base64`); }
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  }

  function base64DecodeUtf8(b64) {
    const bytes = base64ToBytes(b64, 'Base64');
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (e) {
      throw new Error('Base64: dekodierte Daten sind kein gültiges UTF-8');
    }
  }

  function urlEncode(text) {
    try { return encodeURIComponent(String(text)); }
    catch (e) { throw new Error('URL-Encoding: Text enthält ungültige Zeichen (einsames Surrogat)'); }
  }

  function urlDecode(text) {
    try { return decodeURIComponent(String(text)); }
    catch (e) { throw new Error(`URL-Decoding: ungültige Prozent-Kodierung in „${text}“`); }
  }

  /* JWT nur lesen, NICHT verifizieren: {header, payload, signature}.
     signature ist der rohe dritte Teil (Base64url), unverändert. */
  function decodeJwt(token) {
    if (typeof token !== 'string') throw new Error('JWT: Token fehlt');
    const parts = token.trim().split('.');
    if (parts.length !== 3 || parts.some((p) => !p)) {
      throw new Error('JWT: Format muss header.payload.signature sein (drei Base64url-Teile)');
    }
    const decodePart = (part, label) => {
      if (!/^[A-Za-z0-9_-]+$/.test(part)) throw new Error(`JWT: ${label} ist kein gültiges Base64url`);
      const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
      let text;
      try { text = base64DecodeUtf8(b64); }
      catch (e) { throw new Error(`JWT: ${label} lässt sich nicht dekodieren (${e.message})`); }
      let obj;
      try { obj = JSON.parse(text); }
      catch (e) { throw new Error(`JWT: ${label} ist kein gültiges JSON`); }
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        throw new Error(`JWT: ${label} muss ein JSON-Objekt sein`);
      }
      return { obj, text };
    };
    if (!/^[A-Za-z0-9_-]+$/.test(parts[2])) throw new Error('JWT: Signatur ist kein gültiges Base64url');
    const header = decodePart(parts[0], 'Header');
    const payload = decodePart(parts[1], 'Payload');
    return {
      header: header.obj,
      payload: payload.obj,
      headerText: header.text,     // Originaltext: für die Anzeige ohne gerundete Zahlen
      payloadText: payload.text,
      signature: parts[2],
    };
  }

  /* ================================================================
     JSON formatieren, Prüfsummen erkennen
     ================================================================ */

  /* Gültiges JSON neu einrücken (indent '' = minifizieren), ohne Werte zu
     verändern: Zahlen- und String-Literale werden unverändert übernommen.
     JSON.parse + stringify würde z. B. Ganzzahlen über 2^53 runden. */
  function formatJson(text, indent) {
    JSON.parse(text); // wirft bei ungültiger Eingabe; danach reicht einfaches Zerlegen
    const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g);
    const out = [];
    let depth = 0;
    const newline = () => { if (indent) out.push('\n', indent.repeat(depth)); };
    tokens.forEach((tok, i) => {
      if (tok === '{' || tok === '[') {
        out.push(tok);
        depth++;
        if (tokens[i + 1] !== '}' && tokens[i + 1] !== ']') newline();
      } else if (tok === '}' || tok === ']') {
        depth--;
        if (tokens[i - 1] !== '{' && tokens[i - 1] !== '[') newline();
        out.push(tok);
      } else if (tok === ',') { out.push(tok); newline(); }
      else if (tok === ':') out.push(indent ? ': ' : ':');
      else out.push(tok);
    });
    return out.join('');
  }

  /* SHA-256-/SHA-512-Werte (Hex, klein) aus einer Eingabe ziehen — auch aus
     „<hash>  datei.iso“, „SHA256:<hash>“ oder gruppiert („ab:cd:…“). */
  function extractHashes(input) {
    const isHash = (s) => /^(?:[0-9a-f]{64}|[0-9a-f]{128})$/.test(s);
    const s = String(input == null ? '' : input).toLowerCase();
    const found = s.split(/[^0-9a-z]+/).filter(isHash);
    if (!found.length && /^[0-9a-f\s:-]+$/.test(s)) {
      const joined = s.replace(/[^0-9a-f]/g, '');
      if (isHash(joined)) found.push(joined);
    }
    return found;
  }

  return {
    formatJson, extractHashes,
    parseCron, cronNext, describeCron,
    diffLines,
    passwordEntropy, passphraseEntropy, generatePassword, passwordPoolSize, WORDLIST,
    parseFen, boardToFen,
    buildVCard, buildIcs,
    isValidHostname, isPrivateIp,
    base64EncodeUtf8, base64DecodeUtf8, urlEncode, urlDecode, decodeJwt,
  };
});
