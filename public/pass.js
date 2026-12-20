/* Passwortgenerator — rein clientseitig (ToolboxLib). Das erzeugte
   Passwort wird nirgends gespeichert (kein localStorage, kein Netz). */
'use strict';

buildTopbar('nav.pass');

const $ = (id) => document.getElementById(id);

let current = '';        // aktuelles Passwort (nur im Arbeitsspeicher)
let currentBits = null;  // Entropie in Bit
let lastError = null;    // { key, params } für langchange

function mode() { return document.querySelector('input[name=mode]:checked').value; }

function showError(key, params) {
  lastError = key ? { key, params } : null;
  $('err').hidden = !key;
  $('err').textContent = key ? t(key, params) : '';
}

/* Gleichverteilter Zufallsindex in [0, n) ohne Modulo-Verzerrung. */
function randomIndex(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  let v;
  do {
    crypto.getRandomValues(buf);
    v = buf[0];
  } while (v >= limit);
  return v % n;
}

function generateChars(L) {
  const classes = {
    lower: $('opt-lower').checked,
    upper: $('opt-upper').checked,
    digits: $('opt-digits').checked,
    symbols: $('opt-symbols').checked,
  };
  if (!classes.lower && !classes.upper && !classes.digits && !classes.symbols) {
    showError('pass.noClass');
    return null;
  }
  const length = Number($('length').value);
  const excludeAmbiguous = $('opt-unambiguous').checked;
  const password = L.generatePassword({ length, classes, excludeAmbiguous });
  const poolSize = L.passwordPoolSize({ classes, excludeAmbiguous });
  const bits = L.passwordEntropy({ length, poolSize });
  return { password: String(password), bits };
}

function generatePhrase(L) {
  const list = L.WORDLIST;
  if (!Array.isArray(list) || !list.length) throw new Error('WORDLIST');
  const words = Number($('words').value);
  const capitalize = $('opt-capitalize').checked;
  const digit = $('opt-digit').checked;
  const picked = [];
  for (let i = 0; i < words; i++) {
    let w = String(list[randomIndex(list.length)]);
    if (capitalize) w = w.charAt(0).toUpperCase() + w.slice(1);
    picked.push(w);
  }
  let password = picked.join($('separator').value);
  if (digit) password += String(randomIndex(10));
  // Trennzeichen und Großschreibung sind fest gewählt -> keine Entropie.
  // Die angehängte Ziffer dagegen schon: +log2(10) Bit.
  const bits = L.passphraseEntropy({ words, listSize: list.length }) +
    (digit ? Math.log2(10) : 0);
  return { password, bits };
}

function ratingKey(bits) {
  if (bits < 45) return 'pass.rateWeak';
  if (bits < 65) return 'pass.rateFair';
  if (bits < 90) return 'pass.rateStrong';
  return 'pass.rateVeryStrong';
}

function renderEntropy() {
  $('entropy').textContent = currentBits == null ? '' :
    t('pass.entropy', { bits: Math.round(currentBits), rating: t(ratingKey(currentBits)) });
}

function generate() {
  if (!window.ToolboxLib) {
    current = '';
    currentBits = null;
    $('output').textContent = '';
    renderEntropy();
    showError('pass.libMissing');
    return;
  }
  try {
    const result = mode() === 'chars'
      ? generateChars(window.ToolboxLib)
      : generatePhrase(window.ToolboxLib);
    if (!result) {   // z. B. keine Zeichenklasse gewählt
      current = '';
      currentBits = null;
      $('output').textContent = '';
      renderEntropy();
      return;
    }
    showError(null);
    current = result.password;
    currentBits = result.bits;
    $('output').textContent = current;
    renderEntropy();
  } catch (e) {
    console.warn(e);
    current = '';
    currentBits = null;
    $('output').textContent = '';
    renderEntropy();
    showError('pass.failed', { msg: e.message });
  }
}

function syncMode() {
  $('pane-chars').hidden = mode() !== 'chars';
  $('pane-phrase').hidden = mode() !== 'phrase';
}

document.querySelectorAll('input[name=mode]').forEach((r) =>
  r.addEventListener('change', () => { syncMode(); generate(); }));
$('length').addEventListener('input', () => {
  $('length-out').textContent = $('length').value;
  generate();
});
$('words').addEventListener('input', () => {
  $('words-out').textContent = $('words').value;
  generate();
});
for (const id of ['opt-lower', 'opt-upper', 'opt-digits', 'opt-symbols',
                  'opt-unambiguous', 'opt-capitalize', 'opt-digit', 'separator']) {
  $(id).addEventListener('change', generate);
}
$('btn-regen').addEventListener('click', generate);
$('btn-copy').addEventListener('click', () => current && copyText(current));

syncMode();
generate();

/* Beim Sprachwechsel nur die Beschriftung erneuern — das Passwort bleibt. */
document.addEventListener('langchange', () => {
  renderEntropy();
  if (lastError) showError(lastError.key, lastError.params);
});
