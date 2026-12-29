// Sandy Shades — bibliothèque de polyominos (1 à 5 modules), orientation canonique.
// Chaque forme = liste de [dx, dy] sur la grille de modules. Pas de rotation en jeu.
(function (global) {
  'use strict';

  const SHAPES = {
    // 1 module
    mono1: [[0, 0]],
    // 2 modules
    domino2: [[0, 0], [1, 0]],
    // 3 modules
    trominoI3: [[0, 0], [1, 0], [2, 0]],
    trominoL3: [[0, 0], [1, 0], [0, 1]],
    // 4 modules
    tetrominoI4: [[0, 0], [1, 0], [2, 0], [3, 0]],
    tetrominoO4: [[0, 0], [1, 0], [0, 1], [1, 1]],
    tetrominoL4: [[0, 0], [1, 0], [2, 0], [2, 1]],
    tetrominoT4: [[0, 0], [1, 0], [2, 0], [1, 1]],
    tetrominoS4: [[1, 0], [2, 0], [0, 1], [1, 1]],
    // 5 modules
    pentominoI5: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]],
    pentominoL5: [[0, 0], [1, 0], [2, 0], [3, 0], [3, 1]],
    pentominoP5: [[0, 0], [1, 0], [0, 1], [1, 1], [0, 2]],
    pentominoU5: [[0, 0], [0, 1], [1, 1], [2, 0], [2, 1]],
    pentominoT5: [[0, 0], [1, 0], [2, 0], [1, 1], [1, 2]],
    pentominoW5: [[0, 0], [0, 1], [1, 1], [1, 2], [2, 2]],
  };

  function normalize(cells) {
    const minX = Math.min(...cells.map((c) => c[0]));
    const minY = Math.min(...cells.map((c) => c[1]));
    return cells.map((c) => [c[0] - minX, c[1] - minY]);
  }

  function rotate90(cells) {
    return normalize(cells.map(([x, y]) => [y, -x]));
  }

  function mirrorX(cells) {
    return normalize(cells.map(([x, y]) => [-x, y]));
  }

  const api = { SHAPES, normalize, rotate90, mirrorX };
  global.SandyPolyominoes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
