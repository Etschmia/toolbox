/* Schach-FEN anzeigen — rein clientseitig (ToolboxLib.parseFen).
   Keine Engine, keine externen Assets: Unicode-Figuren auf CSS-Grid. */
'use strict';

buildTopbar('nav.fen');

const $ = (id) => document.getElementById(id);
const GLYPHS = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟',
};
let flipped = false;   // false: Weiß unten, true: Schwarz unten
let timer;

/* ToolboxLib.parseFen(fen) → { board: 8×8 (Figurenbuchstabe oder null,
   board[0] = Reihe 8), turn, castling, enPassant, halfmove, fullmove }.
   Wirft bei ungültiger FEN. Zeilen als Strings werden ebenfalls akzeptiert. */
function normalizeBoard(board) {
  if (!Array.isArray(board) || board.length !== 8) throw new Error('parseFen: board fehlt');
  return board.map((row) => {
    const cells = typeof row === 'string' ? [...row] : row;
    if (!Array.isArray(cells) || cells.length !== 8) throw new Error('parseFen: Zeile ungültig');
    return cells.map((c) => (c && GLYPHS[c] ? c : null));
  });
}

function render() {
  const fen = $('fen').value.trim();
  let pos;
  try {
    pos = ToolboxLib.parseFen(fen);
    pos = { ...pos, board: normalizeBoard(pos.board) };
  } catch (e) {
    $('err').textContent = t('fen.err', { msg: e && e.message ? e.message : '' });
    $('err').hidden = false;
    return;   // letztes gültiges Brett stehen lassen
  }
  $('err').hidden = true;

  const boardEl = $('board');
  boardEl.replaceChildren();
  const ranks = flipped ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const files = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  /* board[0] ist Reihe 8 → Anzeigereihe r (0 = unten bei Weiß) = board[7-r] */
  ranks.forEach((rank, ri) => {
    files.forEach((file, fi) => {
      const sq = document.createElement('div');
      sq.className = 'fen-sq ' + ((rank + file) % 2 === 0 ? 'dark' : 'light');
      const piece = pos.board[7 - rank][file];
      if (piece) {
        const span = document.createElement('span');
        span.className = piece === piece.toUpperCase() ? 'piece-w' : 'piece-b';
        span.textContent = GLYPHS[piece];
        sq.append(span);
      }
      if (fi === 0) {
        const c = document.createElement('span');
        c.className = 'coord rank';
        c.textContent = String(rank + 1);
        sq.append(c);
      }
      if (ri === 7) {
        const c = document.createElement('span');
        c.className = 'coord file';
        c.textContent = 'abcdefgh'[file];
        sq.append(c);
      }
      boardEl.append(sq);
    });
  });

  $('info-turn').textContent = pos.turn === 'b' ? t('fen.black') : t('fen.white');
  const castling = Array.isArray(pos.castling) ? pos.castling.join('') : pos.castling;
  $('info-castling').textContent = castling && castling !== '-' ? castling : t('fen.none');
  $('info-ep').textContent = pos.enPassant && pos.enPassant !== '-' ? pos.enPassant : t('fen.none');
  $('info-half').textContent = pos.halfmove == null ? '–' : String(pos.halfmove);
  $('info-full').textContent = pos.fullmove == null ? '–' : String(pos.fullmove);
}

function schedule() { clearTimeout(timer); timer = setTimeout(render, 120); }

$('fen').addEventListener('input', schedule);
$('btn-flip').addEventListener('click', () => { flipped = !flipped; render(); });
$('btn-copy').addEventListener('click', () => copyText($('fen').value.trim(), t('fen.copied')));
document.querySelectorAll('[data-example]').forEach((b) => {
  b.addEventListener('click', () => { $('fen').value = b.dataset.example; render(); });
});

render();
document.addEventListener('langchange', render);
