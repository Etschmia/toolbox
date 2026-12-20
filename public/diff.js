/* Textvergleich — rein clientseitig (ToolboxLib.diffLines). */
'use strict';

buildTopbar('nav.diff');

const $ = (id) => document.getElementById(id);
let timer;

/* ToolboxLib.diffLines(a, b) → { lines:[{type:'same'|'add'|'del', text,
   aLine?, bLine?}], stats:{added, removed, same} } (toolbox-lib.js).
   Wirft z. B. bei mehr als 2000 Zeilen je Seite. */
function computeDiff(a, b) {
  const r = ToolboxLib.diffLines(a, b);
  const rows = r && (r.lines || r.rows);
  if (!Array.isArray(rows)) throw new Error('diffLines: unerwartete Rückgabe');
  const stats = r.stats || { added: 0, removed: 0, same: 0 };
  if (!r.stats) {
    for (const row of rows) {
      if (row.type === 'add') stats.added++;
      else if (row.type === 'del') stats.removed++;
      else stats.same++;
    }
  }
  return { rows, stats };
}

function render() {
  const a = $('left').value;
  const b = $('right').value;
  const tbody = $('rows');
  tbody.replaceChildren();

  if (!a && !b) {
    $('result').hidden = true;
    $('identical').hidden = true;
    $('empty').hidden = false;
    $('stats').textContent = '';
    return;
  }
  $('empty').hidden = true;

  let diff;
  try {
    diff = computeDiff(a, b);
  } catch (e) {
    console.warn(e);
    $('result').hidden = true;
    $('identical').hidden = true;
    $('stats').textContent = t('diff.err', { msg: e && e.message ? e.message : '' });
    return;
  }

  const { added, removed, same } = diff.stats;
  $('stats').textContent = t('diff.stats', { added, removed, same });
  const identical = added === 0 && removed === 0;
  $('identical').hidden = !identical;

  const onlyDiff = $('only-diff').checked;
  let oldNo = 0;
  let newNo = 0;
  const frag = document.createDocumentFragment();
  for (const row of diff.rows) {
    const type = row.type === 'add' || row.type === 'del' ? row.type : 'same';
    if (type !== 'add') oldNo++;
    if (type !== 'del') newNo++;
    if (onlyDiff && type === 'same') continue;
    const tr = document.createElement('tr');
    tr.className = type;
    const tdOld = document.createElement('td');
    tdOld.className = 'ln';
    tdOld.textContent = type === 'add' ? '' : String(row.aLine != null ? row.aLine : oldNo);
    const tdNew = document.createElement('td');
    tdNew.className = 'ln';
    tdNew.textContent = type === 'del' ? '' : String(row.bLine != null ? row.bLine : newNo);
    const tdSign = document.createElement('td');
    tdSign.className = 'sign';
    tdSign.textContent = type === 'add' ? '+' : type === 'del' ? '−' : '';
    const tdText = document.createElement('td');
    tdText.className = 'txt';
    tdText.textContent = row.text == null ? '' : String(row.text);
    tr.append(tdOld, tdNew, tdSign, tdText);
    frag.append(tr);
  }
  tbody.append(frag);
  $('result').hidden = !(frag.childNodes.length || tbody.childNodes.length);
  if (onlyDiff && identical) $('result').hidden = true;
}

function schedule() { clearTimeout(timer); timer = setTimeout(render, 120); }

for (const side of ['left', 'right']) {
  $(side).addEventListener('input', schedule);
  $('btn-file-' + side).addEventListener('click', () => $('file-' + side).click());
  $('file-' + side).addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    $(side).value = await file.text();
    $('name-' + side).textContent = file.name;
    render();
  });
}
$('only-diff').addEventListener('change', render);
$('btn-swap').addEventListener('click', () => {
  [$('left').value, $('right').value] = [$('right').value, $('left').value];
  [$('name-left').textContent, $('name-right').textContent] =
    [$('name-right').textContent, $('name-left').textContent];
  render();
});

render();
document.addEventListener('langchange', render);
