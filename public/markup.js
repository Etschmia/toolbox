/* Textile (Redmine-Dialekt) ⇄ Markdown (GFM) — läuft komplett im Browser.
   Textile → Markdown: eigener Parser (Blöcke + Inline) → Markdown, wahlweise mit
   HTML für alles, was Markdown nicht kennt (Hoch-/Tiefstellung, Stile, Zellverbund …).
   Markdown → Textile: Tokenbaum von marked (lib/marked.umd.js, nur der Lexer) → Textile.
   Redmine-Eigenheiten (Wiki-Links [[…]], Makros {{…}}, #123, r123, commit:…,
   attachment:…) sind in beiden Formaten gleich und werden unverändert durchgereicht.
   Beide Richtungen liefern { out, issues: [{ kind, line }] } — issues sind die
   Stellen, die sich nicht sauber übertragen ließen (line 0-basiert). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./lib/marked.umd.js'));
  else root.Markup = factory(root.marked);
})(typeof self !== 'undefined' ? self : this, function (markedLib) {
  'use strict';

  /* ================================================================
     Gemeinsames
     ================================================================ */

  const ATTR = String.raw`(?:\([^()\n]*\)|\{[^{}\n]*\}|\[[^\[\]\n]*\]|<>|<|>|=)*`;
  const CELL_ATTR = String.raw`(?:\\\d+|\/\d+|\([^()\n]*\)|\{[^{}\n]*\}|\[[^\[\]\n]*\]|<>|<|>|=|\^|~|-)*`;
  const WORD = /[\p{L}\p{N}]/u;
  const BLOCK_SIG = new RegExp(String.raw`^(h[1-6]|p|bq|bc|pre|notextile|fn\d+)(${ATTR})(\.\.?)(?:\s(.*)|$)`);

  function parseAttrs(s) {
    const a = {};
    if (!s) return a;
    const re = /\(([^()\n]*)\)|\{([^{}\n]*)\}|\[([^\[\]\n]*)\]|(<>|<|>|=)|\\(\d+)|\/(\d+)|([\^~-])/g;
    let m;
    while ((m = re.exec(s))) {
      if (m[1] != null) {
        const [cls, id] = m[1].split('#');
        if (cls.trim()) a.cls = cls.trim();
        if (id && id.trim()) a.id = id.trim();
      } else if (m[2] != null) { if (m[2].trim()) a.style = m[2].trim(); }
      else if (m[3] != null) { if (m[3].trim()) a.lang = m[3].trim(); }
      else if (m[4]) a.align = { '<': 'left', '>': 'right', '=': 'center', '<>': 'justify' }[m[4]];
      else if (m[5]) a.colspan = +m[5];
      else if (m[6]) a.rowspan = +m[6];
      else if (m[7]) a.valign = { '^': 'top', '~': 'bottom', '-': 'middle' }[m[7]];
    }
    return a;
  }

  const hasStyle = (a) => !!(a && (a.cls || a.id || a.style || a.lang));

  function escHtml(s) {
    return String(s).replace(/&(?!#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function escAttr(s) { return escHtml(s).replace(/"/g, '&quot;'); }

  function attrHtml(a) {
    if (!a) return '';
    const styles = [];
    if (a.align) styles.push('text-align:' + a.align);
    if (a.valign) styles.push('vertical-align:' + a.valign);
    if (a.style) styles.push(a.style.replace(/;\s*$/, ''));
    let s = '';
    if (a.cls) s += ` class="${escAttr(a.cls)}"`;
    if (a.id) s += ` id="${escAttr(a.id)}"`;
    if (a.lang) s += ` lang="${escAttr(a.lang)}"`;
    if (a.colspan > 1) s += ` colspan="${a.colspan}"`;
    if (a.rowspan > 1) s += ` rowspan="${a.rowspan}"`;
    if (styles.length) s += ` style="${escAttr(styles.join('; '))}"`;
    return s;
  }

  function normalize(text) { return String(text || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    '); }

  function makeCtx(opts, srcLines) {
    const issues = [];
    return {
      html: !!(opts && opts.html),
      issues,
      issue(kind, line) {
        if (!issues.some((i) => i.kind === kind && i.line === line)) issues.push({ kind, line: line || 0 });
      },
      src: srcLines,
    };
  }

  /* ================================================================
     Formaterkennung
     ================================================================ */

  function detect(text) {
    const s = normalize(text);
    const c = (re) => (s.match(re) || []).length;
    let tx = 0, md = 0;
    tx += 3 * c(/^h[1-6](?:\([^)\n]*\)|\{[^}\n]*\}|[<>=])*\. /gm);
    tx += 3 * c(/^(?:bq|bc|p|pre|fn\d+)(?:\([^)\n]*\)|\{[^}\n]*\}|[<>=])*\.\.? /gm);
    tx += 2 * c(/"[^"\n]+":(?:https?:\/\/|\/|#|[\w-]+\.)\S*/g);
    tx += 1 * c(/(?<![\p{L}\p{N}@])@[^@\s][^@\n]*?[^@\s]@(?![\p{L}\p{N}])/gu);
    tx += 3 * c(/^\|_\. /gm) + c(/\|(?:[<>=]|_)\. /g);
    tx += 1 * c(/^<pre>/gm);
    tx += 2 * c(/!(?:[<>=])?[^\s!()]+\.(?:png|jpe?g|gif|svg|webp)(?:\([^)\n]*\))?!/gi);
    tx += 2 * c(/^(?:\*{2,}|#{2,}[*#]*|#\*|\*#)[*#]* \S/gm) - c(/^#{2,6} \S/gm) * 2;
    tx += 2 * c(/^# \S.*\n# \S/gm);
    md += 3 * c(/^\s{0,3}(?:```|~~~)/gm);
    md += 3 * c(/!?\[[^\]\n]*\]\([^)\s]+(?:\s+"[^"]*")?\)/g);
    md += 3 * c(/^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/gm);
    md += 1 * c(/\*\*[^*\n]+\*\*/g) + c(/~~[^~\n]+~~/g);
    md += 2 * c(/(?<!`)`[^`\n]+`(?!`)/g);
    md += 1 * c(/^\s*[-+] \S/gm) + c(/^\s*\d+[.)] \S/gm);
    md += 2 * c(/^\s*[-*+] \[[ xX]\] /gm) + 2 * c(/^ {2,}[-*+] \S/gm);
    // Überschriften mit # zählen nur, wenn sie nicht wie eine Textile-Nummernliste gestapelt sind
    const lines = s.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (/^#{1,6} \S/.test(lines[i]) && !/^#/.test(lines[i - 1] || '') && !/^#/.test(lines[i + 1] || '')) md += 2;
    }
    if (tx <= 0 && md <= 0) return { format: null, textile: 0, markdown: 0 };
    return { format: tx > md ? 'textile' : 'markdown', textile: Math.max(tx, 0), markdown: md };
  }

  /* ================================================================
     Textile: Inline-Parser
     ================================================================ */

  const B = String.raw`(?<![\p{L}\p{N}])`;        // Wortgrenze vor dem Öffner
  const E = String.raw`(?![\p{L}\p{N}])`;         // Wortgrenze nach dem Schließer
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const PHRASES = [
    ['**', 'strong', 'b'], ['*', 'strong', 's'], ['__', 'em', 'i'], ['_', 'em', 'e'],
    ['??', 'cite'], ['-', 'del'], ['+', 'ins'], ['^', 'sup'], ['~', 'sub'], ['%', 'span'],
  ];
  const PHRASE_BY_MOD = Object.fromEntries(PHRASES.map((p) => [p[0], p]));

  function stripUrlTail(url) {
    // Satzzeichen am Ende gehören nicht zur Adresse; ')' nur, wenn keine '(' offen ist
    let tail = '';
    for (;;) {
      const ch = url[url.length - 1];
      if (/[.,;:!?'"]/.test(ch)) { tail = ch + tail; url = url.slice(0, -1); continue; }
      if (ch === ')' && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length) { tail = ch + tail; url = url.slice(0, -1); continue; }
      return [url, tail];
    }
  }

  function linkNode(text, url, aliases) {
    let title = '';
    const tm = text.match(/^([\s\S]*?\S)\s*\(([^()]+)\)$/);
    if (tm) { text = tm[1]; title = tm[2]; }
    if (aliases && Object.prototype.hasOwnProperty.call(aliases, url)) url = aliases[url];
    return { t: 'link', href: url, title, c: parseInline(text, aliases) };
  }

  function phraseNode(mod, attrStr, content, aliases) {
    const [, t, kind] = PHRASE_BY_MOD[mod];
    const attrs = parseAttrs(attrStr || '');
    return { t, kind, attrs, c: parseInline(content, aliases) };
  }

  const PH_ATTR = String.raw`((?:\{[^{}\n]*\})*)`;
  const PH_ATTR_SPAN = String.raw`((?:\([^()\n]*\)|\{[^{}\n]*\}|\[[^\[\]\n]*\])*)`;
  const CONTENT = String.raw`(\S(?:[^]*?\S)??)`;

  const RULES = [
    // ==notextile== und <notextile>…</notextile>: wörtlich
    { re: /==(?!=)([^\n]+?)==/gu, make: (m) => ({ node: { t: 'text', v: m[1] } }) },
    { re: /<notextile>([^]*?)<\/notextile>/giu, make: (m) => ({ node: { t: 'text', v: m[1] } }) },
    { re: /<code>([^]*?)<\/code>/giu, make: (m) => ({ node: { t: 'code', v: m[1] } }) },
    { re: /<kbd>[^<\n]*<\/kbd>/giu, make: (m) => ({ node: { t: 'raw', v: m[0] } }) },
    // Redmine: Wiki-Links, Makros, URLs, Verweise — in beiden Formaten gleich
    { re: /\[\[[^\[\]\n]+\]\]/gu, make: (m) => ({ node: { t: 'raw', v: m[0] } }) },
    { re: /\{\{[^\n]*?\}\}/gu, make: (m) => ({ node: { t: 'raw', v: m[0] } }) },
    // [@code@], [*fett*] usw. — Klammerform, auch mitten im Wort
    { re: /\[(@|\*\*|\*|__|_|\?\?|-|\+|\^|~|%)(\S(?:[^\n]*?\S)??)\1\]/gu, make: (m, s, al) => {
      if (m[1] === '@') return { node: { t: 'code', v: m[2] } };
      const am = m[1] === '%' ? m[2].match(new RegExp('^' + PH_ATTR_SPAN + '(\\S[^]*)$', 'u')) : m[2].match(new RegExp('^' + PH_ATTR + '(\\S[^]*)$', 'u'));
      return { node: phraseNode(m[1], am ? am[1] : '', am ? am[2] : m[2], al) };
    } },
    { re: new RegExp(String.raw`${B}@(?!@)([^\s@](?:[^@\n]*?[^\s@])??)@${E}`, 'gu'), make: (m) => ({ node: { t: 'code', v: m[1] } }) },
    // Bild: !(Ausrichtung/Stil)url(alt)!:link
    { re: new RegExp(String.raw`(?<![\p{L}\p{N}!])!((?:\{[^{}\n]*\}|\([^()\n]*\)(?=[^\s!])|<>|<|>|=)*)([^\s!()]+)(?:\(([^()\n]*)\))?!(?::([^\s<>"]+))?`, 'gu'),
      make: (m) => {
        let href = m[4] || '', end;
        if (href) {
          const [u, tail] = stripUrlTail(href);
          href = u; end = m.index + m[0].length - tail.length;
        }
        return { node: { t: 'img', attrs: parseAttrs(m[1]), src: m[2], alt: m[3] || '', href }, end };
      } },
    // Links: ["Text":url] und "Text(Titel)":url
    { re: /\["([^"\n]+?)":([^\]\s]+)\]/gu, make: (m, s, al) => ({ node: linkNode(m[1], m[2], al) }) },
    { re: new RegExp(String.raw`${B}"([^"\n]+?)":([^\s<>"]+)`, 'gu'), make: (m, s, al) => {
      const [url, tail] = stripUrlTail(m[2]);
      if (!url) return null;
      return { node: linkNode(m[1], url, al), end: m.index + m[0].length - tail.length };
    } },
    { re: /(?<![\p{L}\p{N}"'=\/])(?:https?|ftps?|sftp|file):\/\/[^\s<>"]+/gu, make: (m) => {
      const [url, tail] = stripUrlTail(m[0]);
      return { node: { t: 'raw', v: url }, end: m.index + m[0].length - tail.length };
    } },
    { re: /(?<![\p{L}\p{N}&])!?(?:##?\d+(?:#note-\d+)?|r\d+(?![\p{L}\p{N}])|(?:[\w-]+:)?(?:attachment|document|version|forum|news|message|project|user|commit|source|export|issue)(?:#\d+|:(?:"[^"\n]+"|[^\s,;)\]]+)))/gu,
      make: (m) => ({ node: { t: 'raw', v: m[0] } }) },
    // Formatierungen *fett* _kursiv_ -durch- +ein+ ^hoch^ ~tief~ ??Zitat?? %span%
    ...PHRASES.map(([mod]) => {
      const q = reEsc(mod);
      const attr = mod === '%' ? PH_ATTR_SPAN : PH_ATTR;
      return {
        re: new RegExp(`${B}${q}(?!${reEsc(mod[0])})${attr}${CONTENT}${q}(?!${reEsc(mod[0])})${E}`, 'gu'),
        make: (m, s, al) => ({ node: phraseNode(mod, m[1], m[2], al) }),
      };
    }),
    // Fußnotenverweis Wort[1]
    { re: /(?<=[^\s\[])\[(\d+)\](?![\[(:])/gu, make: (m) => ({ node: { t: 'fnref', id: m[1] } }) },
    // Akronym ABC(Erklärung)
    { re: /(?<![\p{L}\p{N}])(\p{Lu}[\p{Lu}\p{N}]+)\(([^()\n]+)\)/gu, make: (m) => ({ node: { t: 'abbr', v: m[1], title: m[2] } }) },
    { re: /\n/gu, make: () => ({ node: { t: 'br' } }) },
  ];

  function parseInline(s, aliases) {
    const nodes = [];
    const cache = new Array(RULES.length);
    let pos = 0;
    const pushText = (v) => {
      if (!v) return;
      const last = nodes[nodes.length - 1];
      if (last && last.t === 'text' && last.start == null) last.v += v;
      else nodes.push({ t: 'text', v });
    };
    while (pos < s.length) {
      let best = null, bi = -1;
      for (let k = 0; k < RULES.length; k++) {
        let m = cache[k];
        if (m === undefined || (m && m.index < pos)) {
          const re = RULES[k].re;
          re.lastIndex = pos;
          m = re.exec(s);
          cache[k] = m;
        }
        if (m && (!best || m.index < best.index)) { best = m; bi = k; }
      }
      if (!best) break;
      const res = RULES[bi].make(best, s, aliases);
      if (!res) {                                        // Treffer verworfen: Regel ab nächster Stelle neu suchen
        const re = RULES[bi].re;
        re.lastIndex = best.index + 1;
        cache[bi] = re.exec(s);
        continue;
      }
      pushText(s.slice(pos, best.index));
      res.node.start = best.index;
      nodes.push(res.node);
      pos = res.end != null ? res.end : best.index + best[0].length;
    }
    pushText(s.slice(pos));
    return nodes;
  }

  /* ================================================================
     Textile: Block-Parser
     ================================================================ */

  const isBlank = (l) => l == null || !l.trim();
  const LIST_RE = new RegExp(String.raw`^([*#]+)(${ATTR}) (.*)$`);
  const ROW_ATTR_RE = new RegExp(String.raw`^(${ATTR})\.\s*(\|.*)$`);
  const TABLE_SIG = new RegExp(String.raw`^table(${ATTR})\.\s*$`);
  const HR_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
  const isTableLine = (l) => /^\s*\|/.test(l) || ROW_ATTR_RE.test(l);

  function parseTextileDoc(text) {
    const lines = normalize(text).split('\n');
    const aliases = {};
    // Link-Aliase: [name]http://… — werden im Text aufgelöst und entfallen als Zeile
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\[([^\[\]\s]+)\]((?:https?|ftp|mailto):\S+|\/\S*)\s*$/);
      if (m) { aliases[m[1]] = m[2]; lines[i] = ''; }
    }
    return { blocks: parseBlocks(lines, 0, aliases), lines };
  }

  function splitParas(body) {
    const out = [];
    let cur = [];
    for (const l of body) {
      if (isBlank(l)) { if (cur.length) out.push(cur.join('\n')); cur = []; } else cur.push(l);
    }
    if (cur.length) out.push(cur.join('\n'));
    return out;
  }

  function parseBlocks(lines, base, aliases) {
    const out = [];
    let i = 0;
    const inl = (s) => parseInline(s, aliases);
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) { i++; continue; }
      const ln = base + i;
      let m;

      // <pre> / <pre><code class="ruby"> … </pre>
      if (/^\s*<pre\b[^>]*>/i.test(line)) {
        let j = i;
        while (!/<\/pre>/i.test(lines[j]) && j + 1 < lines.length) j++;
        const raw = lines.slice(i, j + 1).join('\n');
        const mm = raw.match(/^\s*<pre\b[^>]*>([^]*?)(?:<\/pre>([^]*))?$/i);
        let body = mm[1], lang = '';
        const cm = body.match(/^\s*<code(?:\s+class=["']?(?:language-)?([\w+#.-]+)["']?)?[^>]*>([^]*?)(?:<\/code>)?\s*$/i);
        if (cm) { lang = cm[1] || ''; body = cm[2]; }
        out.push({ t: 'code', lang, text: body.replace(/^\n/, '').replace(/\n\s*$/, ''), line: ln });
        if (mm[2] && mm[2].trim()) out.push({ t: 'p', attrs: {}, c: inl(mm[2].trim()), line: base + j });
        i = j + 1;
        continue;
      }
      // <notextile> … </notextile> als eigener Block
      if (/^\s*<notextile>\s*$/i.test(line)) {
        let j = i + 1;
        while (j < lines.length && !/^\s*<\/notextile>\s*$/i.test(lines[j])) j++;
        out.push({ t: 'notextile', text: lines.slice(i + 1, j).join('\n'), line: ln });
        i = j + 1;
        continue;
      }
      // Mehrzeiliges Makro {{collapse(Titel) … }}: Inhalt ist selbst Textile
      if (/^\s*\{\{\w+(?:\([^\n]*\))?\s*$/.test(line) && !line.includes('}}')) {
        let j = i + 1, depth = 1;
        for (; j < lines.length; j++) {
          if (/^\s*\{\{\w+(?:\([^\n]*\))?\s*$/.test(lines[j]) && !lines[j].includes('}}')) depth++;
          else if (/^\s*\}\}\s*$/.test(lines[j]) && --depth === 0) break;
        }
        if (j < lines.length) {
          out.push({ t: 'macro', head: line.trim(), children: parseBlocks(lines.slice(i + 1, j), base + i + 1, aliases), line: ln });
          i = j + 1;
          continue;
        }
      }
      // Blocksignatur h1. p. bq. bc. pre. fn1. notextile. (mit .. = erweiterter Block)
      if ((m = line.match(BLOCK_SIG))) {
        const [, tag, attrStr, dots, first] = m;
        const ext = dots === '..';
        const body = [first || ''];
        let j = i + 1;
        if (!ext) while (j < lines.length && !isBlank(lines[j])) body.push(lines[j++]);
        else {
          while (j < lines.length) {
            if (isBlank(lines[j]) && j + 1 < lines.length && BLOCK_SIG.test(lines[j + 1])) break;
            body.push(lines[j++]);
          }
          while (body.length > 1 && isBlank(body[body.length - 1])) body.pop();
        }
        i = j;
        const attrs = parseAttrs(attrStr);
        if (tag[0] === 'h') out.push({ t: 'h', level: +tag[1], attrs, c: inl(body.join('\n').trim()), line: ln });
        else if (tag === 'p') for (const p of splitParas(body)) out.push({ t: 'p', attrs, c: inl(p), line: ln });
        else if (tag === 'bq') out.push({ t: 'quote', attrs, children: splitParas(body).map((p) => ({ t: 'p', attrs: {}, c: inl(p), line: ln })), line: ln });
        else if (tag === 'bc' || tag === 'pre') out.push({ t: 'code', lang: attrs.cls || attrs.lang || '', text: body.join('\n'), line: ln });
        else if (tag === 'notextile') out.push({ t: 'notextile', text: body.join('\n'), line: ln });
        else out.push({ t: 'fn', id: tag.slice(2), attrs, c: inl(body.join('\n')), line: ln });
        continue;
      }
      // Tabelle
      if (TABLE_SIG.test(line) || isTableLine(line)) {
        let tableAttrs = {};
        let j = i;
        if ((m = line.match(TABLE_SIG))) { tableAttrs = parseAttrs(m[1]); j++; }
        const rows = [];
        let pending = null;
        for (; j < lines.length && !isBlank(lines[j]); j++) {
          const l = lines[j];
          if (pending) pending.text += '\n' + l;
          else if (isTableLine(l)) {
            const rm = l.match(ROW_ATTR_RE);
            pending = { attrs: rm ? parseAttrs(rm[1]) : {}, text: (rm ? rm[2] : l).trim(), line: base + j };
          } else break;
          if (/\|\s*$/.test(pending.text)) { rows.push(parseRow(pending, aliases)); pending = null; }
        }
        if (pending) rows.push(parseRow(pending, aliases));
        if (rows.length) {
          out.push({ t: 'table', attrs: tableAttrs, rows, line: ln });
          i = j;
          continue;
        }
      }
      // Liste (* / # / gemischt, Tiefe = Anzahl Zeichen)
      if (LIST_RE.test(line)) {
        const items = [];
        let j = i;
        for (; j < lines.length && !isBlank(lines[j]); j++) {
          const lm = lines[j].match(LIST_RE);
          if (lm) items.push({ marks: lm[1], text: lm[3], line: base + j });
          else if (isTableLine(lines[j]) || HR_RE.test(lines[j])) break;
          else items[items.length - 1].text += '\n' + lines[j].trim();
        }
        // Wechsel zwischen * und # auf oberster Ebene beginnt eine neue Liste
        let run = [];
        for (const it of items) {
          if (run.length && it.marks.length === 1 && it.marks !== run[0].marks.slice(0, 1)) { out.push(buildList(run, aliases)); run = []; }
          run.push(it);
        }
        out.push(buildList(run, aliases));
        i = j;
        continue;
      }
      // Redmine-Zitat mit >
      if (/^\s*>/.test(line)) {
        let j = i;
        const inner = [];
        while (j < lines.length && /^\s*>/.test(lines[j])) inner.push(lines[j++].replace(/^\s*> ?/, ''));
        out.push({ t: 'quote', attrs: {}, children: parseBlocks(inner, ln, aliases), line: ln });
        i = j;
        continue;
      }
      if (HR_RE.test(line)) { out.push({ t: 'hr', line: ln }); i++; continue; }
      // Definitionsliste - Begriff := Erklärung
      if (/^- .+? := /.test(line)) {
        const items = [];
        let j = i;
        for (; j < lines.length && (m = lines[j].match(/^- (.+?) := (.*)$/)); j++) items.push({ term: inl(m[1]), def: inl(m[2]) });
        out.push({ t: 'dl', items, line: ln });
        i = j;
        continue;
      }
      // Absatz: bis Leerzeile oder bis eine Liste/Tabelle/<pre> beginnt
      const body = [line.replace(/^\s+/, '')];
      let j = i + 1;
      while (j < lines.length && !isBlank(lines[j]) && !LIST_RE.test(lines[j]) && !isTableLine(lines[j]) && !/^\s*<pre\b/i.test(lines[j])) {
        body.push(lines[j++].replace(/^\s+/, ''));
      }
      out.push({ t: 'p', attrs: {}, c: inl(body.join('\n')), line: ln });
      i = j;
    }
    return out;
  }

  function parseRow(row, aliases) {
    let s = row.text.replace(/^\|/, '').replace(/\|\s*$/, '');
    // an | trennen, aber nicht innerhalb von [[Wiki|Link]]
    const parts = [];
    let cur = '', depth = 0;
    for (let k = 0; k < s.length; k++) {
      if (s.startsWith('[[', k)) { depth++; cur += '[['; k++; continue; }
      if (s.startsWith(']]', k) && depth) { depth--; cur += ']]'; k++; continue; }
      if (s[k] === '|' && !depth) { parts.push(cur); cur = ''; continue; }
      cur += s[k];
    }
    parts.push(cur);
    const cellRe = new RegExp(String.raw`^(_?)(${CELL_ATTR})\.\s([^]*)$`);
    const cells = parts.map((p) => {
      const t = p.trim();
      const m = t.match(cellRe);
      if (m && (m[1] || m[2])) return { h: !!m[1], attrs: parseAttrs(m[2]), c: parseInline(m[3].trim(), aliases) };
      if (t === '_.') return { h: true, attrs: {}, c: [] };
      return { h: false, attrs: {}, c: parseInline(t, aliases) };
    });
    return { attrs: row.attrs, cells, line: row.line };
  }

  function buildList(items, aliases) {
    const root = { t: 'list', ordered: items[0].marks.slice(-1) === '#', items: [], line: items[0].line };
    const stack = [{ list: root, depth: 1 }];
    for (const it of items) {
      const depth = it.marks.length;
      const ordered = it.marks.slice(-1) === '#';
      while (stack.length > 1 && stack[stack.length - 1].depth > depth) stack.pop();
      let top = stack[stack.length - 1];
      while (top.depth < depth) {
        const parentItems = top.list.items;
        let parent = parentItems[parentItems.length - 1];
        if (!parent) { parent = { c: [], line: it.line }; parentItems.push(parent); }
        const sub = { t: 'list', ordered, items: [], line: it.line };
        parent.sub = sub;
        top = { list: sub, depth: top.depth + 1 };
        stack.push(top);
      }
      top.list.items.push({ c: parseInline(it.text, aliases), line: it.line });
    }
    return root;
  }

  /* ================================================================
     Textile-AST → Markdown
     ================================================================ */

  function escMd(s, lineStart, inTable) {
    let r = s.replace(/\\/g, '\\\\')
      .replace(/[`*[\]~]/g, '\\$&')
      .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
      .replace(/<(?=[A-Za-z\/!?])/g, '&lt;');
    if (inTable) r = r.replace(/\|/g, '\\|');
    if (lineStart) {
      r = r.replace(/^\s+/, '')
        .replace(/^(#{1,6})(?=\s|$)/, '\\$1')
        .replace(/^>/, '\\>')
        .replace(/^([+-])(?=\s|$)/, '\\$1')
        .replace(/^(-{3,}|={2,})(?=\s*$)/, '\\$1')
        .replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2');
    }
    return r;
  }

  function codeSpan(v) {
    const runs = v.match(/`+/g) || [];
    const n = runs.reduce((a, r) => Math.max(a, r.length), 0) + 1;
    const fence = '`'.repeat(n);
    const pad = /^`|`$|^ .* $/.test(v) ? ' ' : '';
    return fence + pad + v + pad + fence;
  }

  function mdUrl(u) {
    u = u.replace(/ /g, '%20');
    const open = (u.match(/\(/g) || []).length, close = (u.match(/\)/g) || []).length;
    return open !== close || /[<>]/.test(u) ? '<' + u.replace(/>/g, '%3E') + '>' : u;
  }

  const plainText = (nodes) => nodes.map((n) => n.v != null ? n.v : n.c ? plainText(n.c) : n.t === 'br' ? ' ' : n.alt || '').join('');

  function inlHtml(nodes) {
    let out = '';
    for (const n of nodes) {
      const tag = (name) => `<${name}${attrHtml(n.attrs)}>${inlHtml(n.c)}</${name}>`;
      switch (n.t) {
        case 'text': out += escHtml(n.v); break;
        case 'raw': out += n.v; break;
        case 'br': out += '<br>\n'; break;
        case 'strong': out += tag(n.kind === 'b' ? 'b' : 'strong'); break;
        case 'em': out += tag(n.kind === 'i' ? 'i' : 'em'); break;
        case 'del': case 'ins': case 'sup': case 'sub': case 'cite': case 'span': out += tag(n.t); break;
        case 'code': out += `<code>${escHtml(n.v)}</code>`; break;
        case 'link': out += `<a href="${escAttr(n.href)}"${n.title ? ` title="${escAttr(n.title)}"` : ''}>${inlHtml(n.c)}</a>`; break;
        case 'img': {
          const a = { ...n.attrs, align: undefined };
          const pos = { left: 'float:left', right: 'float:right', center: 'display:block;margin:0 auto' }[n.attrs.align];
          if (pos) a.style = a.style ? pos + ';' + a.style : pos;
          const img = `<img src="${escAttr(n.src)}" alt="${escAttr(n.alt)}"${n.alt ? ` title="${escAttr(n.alt)}"` : ''}${attrHtml(a)}>`;
          out += n.href ? `<a href="${escAttr(n.href)}">${img}</a>` : img;
          break;
        }
        case 'fnref': out += `<sup>${escHtml(n.id)}</sup>`; break;
        case 'abbr': out += `<abbr title="${escAttr(n.title)}">${escHtml(n.v)}</abbr>`; break;
      }
    }
    return out;
  }

  function inlMd(nodes, ctx, line, mode) {
    // mode: '' | 'table' | 'heading'
    let out = '';
    const html = ctx.html;
    for (const n of nodes) {
      const atStart = out === '' || out.endsWith('\n');
      const inner = () => inlMd(n.c, ctx, line, mode);
      const wrapped = (d) => { const x = inner(); return x ? d + x + d : ''; };
      const styled = (mdOut, tagName) => {
        if (!hasStyle(n.attrs) && !n.attrs.align) return mdOut;
        ctx.issue('styled', line);
        return html ? `<${tagName}${attrHtml(n.attrs)}>${inlHtml(n.c)}</${tagName}>` : mdOut;
      };
      switch (n.t) {
        case 'text': out += escMd(n.v, atStart, mode === 'table'); break;
        case 'raw': out += mode === 'table' ? n.v.replace(/\|/g, '\\|') : n.v; break;
        case 'br':
          if (mode === 'table') { ctx.issue('tableBreak', line); out += html ? '<br>' : ' '; }
          else out += mode === 'heading' ? ' ' : '\n';
          break;
        case 'strong': out += styled(wrapped('**'), n.kind === 'b' ? 'b' : 'strong'); break;
        case 'em': out += styled(wrapped('*'), n.kind === 'i' ? 'i' : 'em'); break;
        case 'del': out += styled(wrapped('~~'), 'del'); break;
        case 'ins': case 'sup': case 'sub': case 'cite':
          ctx.issue(n.t, line);
          out += html ? `<${n.t}${attrHtml(n.attrs)}>${inner()}</${n.t}>` : inner();
          break;
        case 'span':
          if (hasStyle(n.attrs)) { ctx.issue('span', line); out += html ? `<span${attrHtml(n.attrs)}>${inner()}</span>` : inner(); }
          else out += inner();
          break;
        case 'code': out += codeSpan(n.v); break;
        case 'link': {
          const text = inner() || escMd(n.href, false, mode === 'table');
          const title = n.title ? ` "${n.title.replace(/"/g, '\\"')}"` : '';
          out += `[${text}](${mdUrl(n.href)}${title})`;
          break;
        }
        case 'img': {
          if (hasStyle(n.attrs) || n.attrs.align) {
            ctx.issue('imgAttrs', line);
            if (html) { out += inlHtml([n]); break; }
          }
          const alt = n.alt.replace(/[[\]\\]/g, '\\$&');
          const img = `![${alt}](${mdUrl(n.src)})`;
          out += n.href ? `[${img}](${mdUrl(n.href)})` : img;
          break;
        }
        case 'fnref': out += `[^${n.id}]`; break;
        case 'abbr':
          ctx.issue('abbr', line);
          out += html ? `<abbr title="${escAttr(n.title)}">${escHtml(n.v)}</abbr>` : `${n.v} (${escMd(n.title)})`;
          break;
      }
    }
    return out;
  }

  function blockAttrIssue(b, ctx) {
    if (b.attrs && b.attrs.align) ctx.issue('align', b.line);
    if (hasStyle(b.attrs)) ctx.issue('attrs', b.line);
    return !!(b.attrs && (b.attrs.align || hasStyle(b.attrs)));
  }

  const prefixLines = (s, p, pEmpty = p.trimEnd()) => s.split('\n').map((l) => (l ? p + l : pEmpty)).join('\n');

  function blocksMd(blocks, ctx) {
    return blocks.map((b) => blockMd(b, ctx)).filter((s) => s !== '').join('\n\n');
  }

  function blockMd(b, ctx) {
    switch (b.t) {
      case 'p': {
        const md = inlMd(b.c, ctx, b.line, '');   // sammelt auch die Inline-Hinweise
        if (blockAttrIssue(b, ctx) && ctx.html) return `<p${attrHtml(b.attrs)}>${inlHtml(b.c)}</p>`;
        return md;
      }
      case 'h': {
        const md = inlMd(b.c, ctx, b.line, 'heading');
        if (blockAttrIssue(b, ctx) && ctx.html) return `<h${b.level}${attrHtml(b.attrs)}>${inlHtml(b.c)}</h${b.level}>`;
        return '#'.repeat(b.level) + ' ' + md;
      }
      case 'quote':
        blockAttrIssue(b, ctx);
        return prefixLines(blocksMd(b.children, ctx), '> ');
      case 'code': {
        const runs = b.text.match(/^`{3,}/gm) || [];
        const fence = '`'.repeat(Math.max(3, ...runs.map((r) => r.length + 1)));
        return fence + (b.lang || '') + '\n' + b.text + '\n' + fence;
      }
      case 'list': return listMd(b, ctx);
      case 'table': return tableMd(b, ctx);
      case 'hr': return '---';
      case 'fn': return `[^${b.id}]: ` + inlMd(b.c, ctx, b.line, '');
      case 'notextile': return b.text.split('\n').map((l) => escMd(l, true)).join('\n');
      case 'macro': {
        const inner = blocksMd(b.children, ctx);
        return b.head + '\n' + (inner ? inner + '\n' : '') + '}}';
      }
      case 'dl':
        ctx.issue('dl', b.line);
        for (const it of b.items) { inlMd(it.term, ctx, b.line, 'heading'); inlMd(it.def, ctx, b.line, ''); }
        if (ctx.html) return '<dl>\n' + b.items.map((it) => `<dt>${inlHtml(it.term)}</dt>\n<dd>${inlHtml(it.def)}</dd>`).join('\n') + '\n</dl>';
        return b.items.map((it) => `**${inlMd(it.term, ctx, b.line, 'heading')}**: ${inlMd(it.def, ctx, b.line, '')}`).join('\n\n');
    }
    return '';
  }

  function listMd(list, ctx) {
    const lines = [];
    list.items.forEach((it, k) => {
      const marker = list.ordered ? `${k + 1}. ` : '- ';
      const ind = ' '.repeat(marker.length);
      const text = inlMd(it.c, ctx, it.line, '');
      lines.push(marker + text.split('\n').join('\n' + ind));
      if (it.sub) lines.push(prefixLines(listMd(it.sub, ctx), ind, ''));
    });
    return lines.join('\n');
  }

  function tableMd(tb, ctx) {
    const rows = tb.rows;
    const ln = tb.line;
    const lossy = new Set();
    if (hasStyle(tb.attrs) || tb.attrs.align) lossy.add('tableAttrs');
    rows.forEach((r, ri) => {
      if (hasStyle(r.attrs) || r.attrs.align) lossy.add('tableAttrs');
      for (const c of r.cells) {
        if (c.attrs.colspan > 1 || c.attrs.rowspan > 1) lossy.add('tableSpan');
        if (hasStyle(c.attrs) || c.attrs.valign) lossy.add('tableAttrs');
        if (ri > 0 && c.h) lossy.add('tableMidHeader');
      }
    });
    const headerOk = rows[0].cells.every((c) => c.h);
    if (!headerOk) lossy.add('tableNoHeader');
    const ncol = Math.max(...rows.map((r) => r.cells.reduce((a, c) => a + (c.attrs.colspan || 1), 0)));
    // Ausrichtung je Spalte (GFM kennt nur spaltenweise Ausrichtung)
    const align = [];
    for (let col = 0; col < ncol; col++) {
      const count = new Map();
      rows.forEach((r, ri) => {
        let x = 0;
        for (const c of r.cells) {
          if (x === col && !(ri === 0 && headerOk && !c.attrs.align)) {
            const a = c.attrs.align || r.attrs.align || '';
            count.set(a, (count.get(a) || 0) + 1);
          }
          x += c.attrs.colspan || 1;
        }
      });
      if (count.size > 1) lossy.add('tableAlign');
      align.push([...count].sort((a, b) => b[1] - a[1])[0]?.[0] || '');
    }
    for (const k of lossy) ctx.issue(k, ln);
    for (const r of rows) for (const c of r.cells) inlMd(c.c, ctx, r.line, 'table');
    if (ctx.html && lossy.size) {
      const body = rows.map((r) => '<tr' + attrHtml(r.attrs) + '>' + r.cells.map((c) => {
        const tag = c.h ? 'th' : 'td';
        return `<${tag}${attrHtml(c.attrs)}>${inlHtml(c.c)}</${tag}>`;
      }).join('') + '</tr>');
      return `<table${attrHtml(tb.attrs)}>\n` + body.join('\n') + '\n</table>';
    }
    const cellsMd = (r) => {
      const out = [];
      for (const c of r.cells) {
        out.push(inlMd(c.c, ctx, r.line, 'table'));
        for (let k = 1; k < (c.attrs.colspan || 1); k++) out.push('');
      }
      while (out.length < ncol) out.push('');
      return '| ' + out.join(' | ') + ' |';
    };
    const sep = '| ' + align.map((a) => ({ left: ':---', right: '---:', center: ':---:' }[a] || '---')).join(' | ') + ' |';
    return [cellsMd(rows[0]), sep, ...rows.slice(1).map(cellsMd)].join('\n');
  }

  function textileToMarkdown(text, opts) {
    const { blocks, lines } = parseTextileDoc(text);
    const ctx = makeCtx(opts, lines);
    const out = blocksMd(blocks, ctx);
    ctx.issues.sort((a, b) => a.line - b.line);
    return { out: out ? out + '\n' : '', issues: ctx.issues };
  }

  /* ================================================================
     Markdown → Textile
     ================================================================ */

  const lexer = markedLib && (markedLib.lexer || (markedLib.marked && markedLib.marked.lexer));
  const SAFE_NODES = new Set(['text', 'raw', 'br']);
  const ent = (ch) => '&#' + ch.codePointAt(0) + ';';

  /* Klartext so maskieren, dass Textile darin keine Formatierung erkennt:
     den eigenen Parser fragen und jeweils das erste Zeichen des Treffers ersetzen. */
  function escTextilePlain(s) {
    for (let guard = 0; guard < 500; guard++) {
      const bad = parseInline(s).find((n) => !SAFE_NODES.has(n.t));
      if (!bad) return s;
      const at = bad.t === 'abbr' ? bad.start + bad.v.length : bad.start;
      s = s.slice(0, at) + ent(s[at]) + s.slice(at + 1);
    }
    return s;
  }

  function escLineStarts(s) {
    return s.split('\n').map((l) => {
      if (new RegExp(String.raw`^(?:h[1-6]|p|bq|bc|pre|notextile|fn\d+|table)${ATTR}\.\.?(?:\s|$)`).test(l) ||
          LIST_RE.test(l) || /^\s*\|/.test(l) || HR_RE.test(l) || /^- .+? := /.test(l) ||
          /^\[[^\[\]\s]+\](?:(?:https?|ftp|mailto):\S+|\/\S*)\s*$/.test(l)) return ent(l[0]) + l.slice(1);
      if (/^\s*>/.test(l)) return l.replace('>', '&gt;');
      if (/^\s*<pre/i.test(l)) return l.replace('<', '&lt;');
      return l;
    }).join('\n');
  }

  function mdToTextile(text, opts) {
    const src = normalize(text);
    const ctx = makeCtx(opts, src.split('\n'));
    ctx.fn = new Map();
    const out = mdSegments(src, 0, ctx);
    ctx.issues.sort((a, b) => a.line - b.line);
    return { out: out ? out + '\n' : '', issues: ctx.issues };
  }

  const fnNum = (ctx, id) => {
    if (/^\d+$/.test(id) && ![...ctx.fn.values()].includes(+id) && !ctx.fn.has(id)) ctx.fn.set(id, +id);
    if (!ctx.fn.has(id)) ctx.fn.set(id, Math.max(0, ...ctx.fn.values()) + 1);
    return ctx.fn.get(id);
  };

  /* Mehrzeilige Redmine-Makros ({{collapse(…) … }}) abtrennen, Fußnoten-Definitionen markieren */
  function mdSegments(src, base, ctx) {
    const lines = src.split('\n');
    const parts = [];
    let buf = [], bufStart = 0, fence = null;
    const flush = () => {
      if (buf.length) parts.push(mdChunk(buf.join('\n'), base + bufStart, ctx));
      buf = [];
    };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const fm = l.match(/^\s{0,3}(`{3,}|~{3,})/);
      if (fence) { if (fm && fm[1][0] === fence[0] && fm[1].length >= fence.length) fence = null; }
      else if (fm) fence = fm[1];
      else if (/^\s*\{\{\w+(?:\([^\n]*\))?\s*$/.test(l) && !l.includes('}}')) {
        let j = i + 1, depth = 1;
        for (; j < lines.length; j++) {
          if (/^\s*\{\{\w+(?:\([^\n]*\))?\s*$/.test(lines[j]) && !lines[j].includes('}}')) depth++;
          else if (/^\s*\}\}\s*$/.test(lines[j]) && --depth === 0) break;
        }
        if (j < lines.length) {
          flush();
          const inner = mdSegments(lines.slice(i + 1, j).join('\n'), base + i + 1, ctx);
          parts.push(l.trim() + '\n' + (inner ? inner + '\n' : '') + '}}');
          i = j;
          bufStart = i + 1;
          continue;
        }
      } else {
        const fd = l.match(/^\[\^([^\]\s]+)\]:\s?(.*)$/);
        if (fd) {
          if (!buf.length) bufStart = i;
          buf.push('', `${fnNum(ctx, fd[1])} ${fd[2]}`);
          continue;
        }
      }
      if (!buf.length) bufStart = i;
      buf.push(l);
    }
    flush();
    return parts.filter(Boolean).join('\n\n');
  }

  function mdChunk(src, base, ctx) {
    if (!lexer) throw new Error('marked fehlt');
    const tokens = lexer(src, { gfm: true });
    const out = [];
    let line = base;
    for (const tk of tokens) {
      const s = blockT(tk, ctx, line);
      if (s) out.push(s);
      line += (tk.raw.match(/\n/g) || []).length;
    }
    return out.join('\n\n');
  }

  function blockT(tk, ctx, line) {
    switch (tk.type) {
      case 'space': case 'def': return '';
      case 'heading': return `h${tk.depth}. ` + inlT(tk.tokens, ctx, line, 'heading');
      case 'paragraph': {
        const toks = tk.tokens.slice();
        if (toks[0] && toks[0].type === 'text' && toks[0].text.startsWith('')) {
          const m = toks[0].text.match(/^(\d+) ?/);
          toks[0] = { ...toks[0], text: toks[0].text.slice(m[0].length), tokens: undefined };
          return `fn${m[1]}. ` + inlT(toks, ctx, line, 'heading');
        }
        return escLineStarts(inlT(toks, ctx, line, ''));
      }
      case 'text': return escLineStarts(inlT(tk.tokens || [{ type: 'text', text: tk.text }], ctx, line, ''));
      case 'code': {
        const body = tk.text.replace(/\n$/, '');
        const lang = (tk.lang || '').trim().split(/\s+/)[0];
        return lang ? `<pre><code class="${lang}">\n${body}\n</code></pre>` : `<pre>\n${body}\n</pre>`;
      }
      case 'blockquote': {
        const kids = tk.tokens.filter((t) => t.type !== 'space');
        if (kids.length === 1 && kids[0].type === 'paragraph') return 'bq. ' + inlT(kids[0].tokens, ctx, line, '');
        return prefixLines(kids.map((k) => blockT(k, ctx, line)).filter(Boolean).join('\n\n'), '> ', '>');
      }
      case 'list': return listT(tk, '', ctx, line);
      case 'table': return tableT(tk, ctx, line);
      case 'hr': return '---';
      case 'html': {
        if (/^\s*<pre[\s>]/i.test(tk.text)) return tk.text.trim();
        if (/^\s*<!--[^]*-->\s*$/.test(tk.text)) return '';
        ctx.issue('html', line);
        const txt = tk.text.replace(/<[^>]*>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
        return txt ? escLineStarts(escTextilePlain(txt)) : '';
      }
    }
    return '';
  }

  function listT(tk, prefix, ctx, line) {
    const marks = prefix + (tk.ordered ? '#' : '*');
    if (tk.ordered && tk.start !== '' && tk.start !== 1 && !prefix) ctx.issue('listStart', line);
    const lines = [];
    for (const item of tk.items) {
      let text = '';
      const sub = [];
      let blocks = 0;
      for (const t of item.tokens) {
        if (t.type === 'checkbox') { ctx.issue('task', line); text += t.checked ? '[x] ' : '[ ] '; continue; }
        if (t.type === 'list') { sub.push(listT(t, marks, ctx, line)); continue; }
        if (t.type === 'space') continue;
        let s;
        if (t.type === 'text' || t.type === 'paragraph') s = inlT(t.tokens || [{ type: 'text', text: t.text }], ctx, line, 'list');
        else if (t.type === 'code') s = t.text.replace(/\n$/, '').split('\n').map((l) => (l ? `@${l}@` : '')).join('\n');
        else s = escTextilePlain((t.text || t.raw || '').replace(/<[^>]*>/g, '').trim());
        if (t.type !== 'text' && t.type !== 'paragraph' || blocks > 0) ctx.issue('listBlocks', line);
        blocks++;
        text += (text && !/\] $/.test(text) ? '\n' : '') + s;
      }
      const lines0 = escLineStarts(text).split('\n');
      lines.push(`${marks} ${lines0[0]}` + (lines0.length > 1 ? '\n' + lines0.slice(1).join('\n') : ''));
      lines.push(...sub);
    }
    return lines.join('\n');
  }

  function tableT(tk, ctx, line) {
    const al = (a) => ({ right: '>', center: '=' }[a] || '');
    const cell = (c, i, h) => {
      const a = al(tk.align[i]);
      const pre = (h ? '_' : '') + a;
      return (pre ? pre + '. ' : '') + inlT(c.tokens, ctx, line, 'table');
    };
    const row = (cells, h) => '|' + cells.map((c, i) => cell(c, i, h)).join('|') + '|';
    return [row(tk.header, true), ...tk.rows.map((r) => row(r, false))].join('\n');
  }

  const HTML_MAP = { sup: '^', sub: '~', ins: '+', u: '+', del: '-', s: '-', strike: '-', strong: '*', b: '*', em: '_', i: '_', cite: '??' };

  function inlT(tokens, ctx, line, mode) {
    let out = '';
    let plain = '';
    const flush = () => {
      if (!plain) return;
      // Fußnotenverweise [^x] → [n]
      let s = '';
      let last = 0;
      plain.replace(/\[\^([^\]\s]+)\]/g, (m, id, off) => {
        s += escTextilePlain(plain.slice(last, off)) + `[${fnNum(ctx, id)}]`;
        last = off + m.length;
      });
      s += escTextilePlain(plain.slice(last));
      if (mode === 'table') s = s.replace(/\|/g, '&#124;');
      out += s;
      plain = '';
    };
    const prevChar = () => (plain || out).slice(-1);
    const nextChar = (i) => {
      const t = tokens[i + 1];
      return t && (t.type === 'text' || t.type === 'escape') ? (t.text || '')[0] : '';
    };
    for (let i = 0; i < tokens.length; i++) {
      const tk = tokens[i];
      if (tk.type === 'text' && !tk.tokens || tk.type === 'escape') { plain += tk.text; continue; }
      if (tk.type === 'text') { flush(); out += inlT(tk.tokens, ctx, line, mode); continue; }
      const pc = prevChar();
      flush();
      switch (tk.type) {
        case 'strong': out += wrapWith(pc, '*', inlT(tk.tokens, ctx, line, mode), nextChar(i)); break;
        case 'em': out += wrapWith(pc, '_', inlT(tk.tokens, ctx, line, mode), nextChar(i)); break;
        case 'del': out += wrapWith(pc, '-', inlT(tk.tokens, ctx, line, mode), nextChar(i)); break;
        case 'codespan': {
          const v = tk.text;
          if (/@/.test(v) || /^\s|\s$/.test(v)) out += `<code>${escHtml(v)}</code>`;
          else out += wrapWith(pc, '@', v, nextChar(i));
          break;
        }
        case 'br':
          if (mode === 'table' || mode === 'heading') { if (mode === 'table') ctx.issue('tableBreak', line); out += ' '; }
          else out += '\n';
          break;
        case 'link': {
          if (tk.autolink || (tk.text === tk.href && !tk.title)) { out += tk.href.replace(/^mailto:/, ''); break; }
          const only = tk.tokens.length === 1 && tk.tokens[0].type === 'image' ? tk.tokens[0] : null;
          if (only) { out += imgT(only) + ':' + tk.href; break; }
          const inner = inlT(tk.tokens, ctx, line, mode).replace(/"/g, '&quot;');
          const title = tk.title ? `(${tk.title.replace(/[()]/g, '')})` : '';
          const nc = nextChar(i);
          const bracket = WORD.test(pc || '') || (nc && !/[\s.,;:!?)\]'"]/.test(nc));
          out += bracket ? `["${inner}${title}":${tk.href}]` : `"${inner}${title}":${tk.href}`;
          break;
        }
        case 'image': out += imgT(tk); break;
        case 'html': {
          const raw = tk.text.trim();
          if (/^<br\s*\/?>$/i.test(raw)) { out += mode === 'table' || mode === 'heading' ? ' ' : '\n'; break; }
          if (/^<!--/.test(raw)) break;
          const om = raw.match(/^<([a-z]+)(\s[^>]*)?>$/i);
          if (om) {
            const name = om[1].toLowerCase();
            let depth = 0, j = i + 1;
            for (; j < tokens.length; j++) {
              const t = tokens[j];
              if (t.type !== 'html') continue;
              if (new RegExp(`^<${name}[\\s>]`, 'i').test(t.text.trim())) depth++;
              else if (new RegExp(`^</${name}\\s*>$`, 'i').test(t.text.trim())) { if (depth-- === 0) break; }
            }
            if (j < tokens.length) {
              const innerToks = tokens.slice(i + 1, j);
              const attrs = om[2] || '';
              const nc = (() => { const t = tokens[j + 1]; return t && (t.type === 'text' || t.type === 'escape') ? (t.text || '')[0] : ''; })();
              let s = null;
              if (HTML_MAP[name]) s = wrapWith(pc, HTML_MAP[name], inlT(innerToks, ctx, line, mode), nc);
              else if (name === 'code') s = wrapWith(pc, '@', innerToks.map((t) => t.raw).join(''), nc);
              else if (name === 'kbd') s = `<kbd>${innerToks.map((t) => t.raw).join('')}</kbd>`;
              else if (name === 'span') {
                const st = attrs.match(/style\s*=\s*"([^"]*)"/i), cl = attrs.match(/class\s*=\s*"([^"]*)"/i);
                const inner = inlT(innerToks, ctx, line, mode);
                s = st || cl ? wrapWith(pc, '%', (cl ? `(${cl[1]})` : '') + (st ? `{${st[1]}}` : '') + inner, nc) : inner;
              } else if (name === 'abbr') {
                const tt = attrs.match(/title\s*=\s*"([^"]*)"/i);
                const inner = innerToks.map((t) => t.raw).join('');
                if (tt && /^\p{Lu}[\p{Lu}\p{N}]+$/u.test(inner)) s = `${inner}(${tt[1]})`;
                else s = inlT(innerToks, ctx, line, mode);
              } else if (name === 'a') {
                const hm = attrs.match(/href\s*=\s*"([^"]*)"/i);
                const inner = inlT(innerToks, ctx, line, mode);
                s = hm ? `"${inner}":${hm[1]}` : inner;
              }
              if (s != null) { out += s; i = j; break; }
            }
          }
          ctx.issue('html', line);
          break;
        }
        default:
          if (tk.tokens) out += inlT(tk.tokens, ctx, line, mode);
          else if (tk.text) { plain += tk.text; }
      }
    }
    flush();
    return out;

    function wrapWith(before, mod, inner, after) {
      const lead = inner.match(/^\s*/)[0], trail = inner.match(/\s*$/)[0];
      const core = inner.trim();
      if (!core) return inner;
      if (lead) before = ' ';
      if (trail) after = ' ';
      const bracket = WORD.test(before || '') || WORD.test(after || '') || (after && !/[\s.,;:!?)\]'"]/.test(after));
      return lead + (bracket ? `[${mod}${core}${mod}]` : `${mod}${core}${mod}`) + trail;
    }
  }

  function imgT(tk) {
    const alt = (tk.text || tk.title || '').replace(/[()]/g, '');
    return `!${tk.href}${alt ? `(${alt})` : ''}!`;
  }

  return { detect, textileToMarkdown, mdToTextile, parseInline, _parseTextileDoc: parseTextileDoc };
});
