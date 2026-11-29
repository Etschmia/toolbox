/* Tests für public/markup.js — ausführen mit: node --test */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../public/markup.js');

const t2m = (s, o) => M.textileToMarkdown(s, o).out.trim();
const m2t = (s) => M.mdToTextile(s).out.trim();
const kinds = (r) => [...new Set(r.issues.map((i) => i.kind))].sort();

test('Erkennung', () => {
  assert.equal(M.detect('h1. Titel\n\nText mit *fett* und "Link":http://a.b').format, 'textile');
  assert.equal(M.detect('# Titel\n\nText mit **fett** und [Link](http://a.b)').format, 'markdown');
  assert.equal(M.detect('|_. A |_. B |\n| 1 | 2 |').format, 'textile');
  assert.equal(M.detect('| A | B |\n|---|---|\n| 1 | 2 |').format, 'markdown');
  assert.equal(M.detect('```js\nx\n```').format, 'markdown');
  assert.equal(M.detect('# eins\n# zwei\n# drei').format, 'textile');
  assert.equal(M.detect('nur Text').format, null);
});

test('Textile → Markdown: Blöcke', () => {
  assert.equal(t2m('h1. Titel'), '# Titel');
  assert.equal(t2m('h3. Drei'), '### Drei');
  assert.equal(t2m('bq. Zitat'), '> Zitat');
  assert.equal(t2m('> a\n> b'), '> a\n> b');
  assert.equal(t2m('* a\n** b\n* c'), '- a\n  - b\n- c');
  assert.equal(t2m('# a\n## b\n# c'), '1. a\n   1. b\n2. c');
  assert.equal(t2m('# a\n#* b'), '1. a\n   - b');
  assert.equal(t2m('* a\n# b'), '- a\n\n1. b');
  assert.equal(t2m('<pre><code class="ruby">\nputs 1\n</code></pre>'), '```ruby\nputs 1\n```');
  assert.equal(t2m('<pre>\n*kein* _md_\n</pre>'), '```\n*kein* _md_\n```');
  assert.equal(t2m('bc. code'), '```\ncode\n```');
  assert.equal(t2m('---'), '---');
  assert.equal(t2m('Text[1]\n\nfn1. Fuß'), 'Text[^1]\n\n[^1]: Fuß');
  assert.equal(t2m('{{toc}}'), '{{toc}}');
  assert.equal(t2m('{{collapse(Mehr)\n* _a_\n}}'), '{{collapse(Mehr)\n- *a*\n}}');
});

test('Textile → Markdown: Inline', () => {
  assert.equal(t2m('*f* **b** _k_ __i__ -d- @c@'), '**f** **b** *k* *i* ~~d~~ `c`');
  assert.equal(t2m('Wort[*mitten*]drin'), 'Wort**mitten**drin');
  assert.equal(t2m('"Text":https://a.b/c_d.'), '[Text](https://a.b/c_d).');
  assert.equal(t2m('"Text(Titel)":http://x'), '[Text](http://x "Titel")');
  assert.equal(t2m('["Text":http://x]y'), '[Text](http://x)y');
  assert.equal(t2m('!bild.png(Alt)!'), '![Alt](bild.png)');
  assert.equal(t2m('!bild.png!:http://x'), '[![](bild.png)](http://x)');
  assert.equal(t2m('@a`b@'), '``a`b``');
  assert.equal(t2m('==*wörtlich*=='), '\\*wörtlich\\*');
});

test('Textile → Markdown: Redmine-Eigenheiten bleiben', () => {
  const s = 'Siehe #123, ##45, r99, commit:abc_def, [[Wiki|Seite_x]], source:"a_b/c.rb" und https://x.org/a_b_c.';
  assert.equal(t2m(s), s);
});

test('Textile → Markdown: Maskierung', () => {
  assert.equal(t2m('2 * 3 * 4 und foo_bar_baz'), '2 \\* 3 \\* 4 und foo_bar_baz');
  assert.equal(t2m('a <b> c'), 'a &lt;b> c');
  assert.equal(t2m('1. kein Listenpunkt'), '1\\. kein Listenpunkt');
  assert.equal(t2m('Zeile\n- kein Punkt'), 'Zeile\n\\- kein Punkt');
  assert.equal(t2m('x - y - z, -5 und 2015-01-02'), 'x - y - z, -5 und 2015-01-02');
});

test('Textile → Markdown: verlustbehaftet → Hinweise und HTML', () => {
  let r = M.textileToMarkdown('+neu+ ^hoch^ ~tief~');
  assert.equal(r.out.trim(), 'neu hoch tief');
  assert.deepEqual(kinds(r), ['ins', 'sub', 'sup']);
  r = M.textileToMarkdown('+neu+ ^hoch^ ~tief~', { html: true });
  assert.equal(r.out.trim(), '<ins>neu</ins> <sup>hoch</sup> <sub>tief</sub>');

  r = M.textileToMarkdown('p>. rechts');
  assert.equal(r.out.trim(), 'rechts');
  assert.deepEqual(kinds(r), ['align']);
  assert.equal(t2m('p>. rechts', { html: true }), '<p style="text-align:right">rechts</p>');

  r = M.textileToMarkdown('h2(#anker). Titel');
  assert.deepEqual(kinds(r), ['attrs']);
  assert.equal(t2m('h2(#anker). Titel', { html: true }), '<h2 id="anker">Titel</h2>');

  assert.equal(t2m('%{color:red}rot%', { html: true }), '<span style="color:red">rot</span>');
  assert.equal(t2m('NASA(Raumfahrt)'), 'NASA (Raumfahrt)');
  assert.equal(t2m('!>r.png!', { html: true }), '<img src="r.png" alt="" style="float:right">');
});

test('Textile → Markdown: Tabellen', () => {
  assert.equal(t2m('|_. A |_. B |\n| 1 | 2 |'), '| A | B |\n| --- | --- |\n| 1 | 2 |');
  assert.equal(t2m('|_. A |_. B |\n|>. 1 |=. 2 |'), '| A | B |\n| ---: | :---: |\n| 1 | 2 |');
  assert.equal(t2m('|_. A |\n| x[[W|y]] |'), '| A |\n| --- |\n| x[[W\\|y]] |');
  let r = M.textileToMarkdown('| a | b |\n| c | d |');
  assert.equal(r.out.trim(), '| a | b |\n| --- | --- |\n| c | d |');
  assert.deepEqual(kinds(r), ['tableNoHeader']);
  r = M.textileToMarkdown('|_. A |_. B |\n|\\2. breit |', { html: true });
  assert.deepEqual(kinds(r), ['tableSpan']);
  assert.match(r.out, /<td colspan="2">breit<\/td>/);
});

test('Markdown → Textile: Blöcke', () => {
  assert.equal(m2t('# T'), 'h1. T');
  assert.equal(m2t('> q'), 'bq. q');
  assert.equal(m2t('- a\n  - b\n- c'), '* a\n** b\n* c');
  assert.equal(m2t('1. a\n   - b'), '# a\n#* b');
  assert.equal(m2t('```ruby\nputs 1\n```'), '<pre><code class="ruby">\nputs 1\n</code></pre>');
  assert.equal(m2t('    eingerückt'), '<pre>\neingerückt\n</pre>');
  assert.equal(m2t('| A | B |\n|:--|--:|\n| 1 | 2 |'), '|_. A|_>. B|\n|1|>. 2|');
  assert.equal(m2t('Text[^x]\n\n[^x]: Fuß'), 'Text[1]\n\nfn1. Fuß');
  assert.equal(m2t('***'), '---');
});

test('Markdown → Textile: Inline', () => {
  assert.equal(m2t('**f** *k* ~~d~~ `c`'), '*f* _k_ -d- @c@');
  assert.equal(m2t('Wort**mitten**drin'), 'Wort[*mitten*]drin');
  assert.equal(m2t('[T](http://x "Tip").'), '"T(Tip)":http://x.');
  assert.equal(m2t('[a](http://b)c'), '["a":http://b]c');
  assert.equal(m2t('![Alt](b.png)'), '!b.png(Alt)!');
  assert.equal(m2t('[![A](b.png)](http://x)'), '!b.png(A)!:http://x');
  assert.equal(m2t('<https://a.b/c_d>'), 'https://a.b/c_d');
  assert.equal(m2t('`a@b`'), '<code>a@b</code>');
  assert.equal(m2t('H<sub>2</sub>O x<sup>2</sup>'), 'H[~2~]O x[^2^]');
  assert.equal(m2t('<span style="color:red">rot</span>'), '%{color:red}rot%');
});

test('Markdown → Textile: Maskierung', () => {
  assert.equal(m2t('2 \\* 3 \\* 4'), '2 * 3 * 4');
  assert.equal(m2t('\\*nicht fett\\*'), '&#42;nicht fett*');
  assert.equal(m2t('h1. kein Titel'), '&#104;1. kein Titel');
  assert.equal(m2t('a "zitiert":x b'), 'a &#34;zitiert":x b');
  assert.equal(m2t('Siehe #123, [[Wiki|Seite]], {{toc}}'), 'Siehe #123, [[Wiki|Seite]], {{toc}}');
});

test('Markdown → Textile: Hinweise', () => {
  assert.deepEqual(kinds(M.mdToTextile('- [ ] offen')), ['task']);
  assert.deepEqual(kinds(M.mdToTextile('- a\n\n  zweiter Absatz')), ['listBlocks']);
  assert.deepEqual(kinds(M.mdToTextile('<div>x</div>')), ['html']);
  assert.deepEqual(kinds(M.mdToTextile('3. drei')), ['listStart']);
  assert.equal(M.mdToTextile('<div>x</div>').issues[0].line, 0);
  assert.equal(M.mdToTextile('a\n\nb\n\n<div>x</div>').issues[0].line, 4);
});

test('Rundreise Textile → Markdown → Textile', () => {
  const src = [
    'h1. Titel', '', 'Text mit *fett*, _kursiv_, -weg- und @code@.', 'Zweite Zeile mit "Link":https://ex.com/x.', '',
    '* a', '** b', '# c', '', '|_. A|_>. B|', '|1|>. 2|', '', 'bq. Zitat', '', '<pre><code class="js">', 'let x;', '</code></pre>',
  ].join('\n');
  assert.equal(m2t(t2m(src)), src.replace('* a\n** b\n# c', '* a\n** b\n\n# c'));
});

test('Rundreise Markdown → Textile → Markdown', () => {
  const src = [
    '## Titel', '', 'Text mit **fett**, *kursiv*, ~~weg~~ und `code`.', '', '- a', '  - b', '', '1. c', '2. d', '',
    '| A | B |', '| --- | ---: |', '| 1 | 2 |', '', '> Zitat', '', '```py', 'x = 1', '```',
  ].join('\n');
  assert.equal(t2m(m2t(src)), src);
});
