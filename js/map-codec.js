// Codec de cartes de sable à la résolution du grain, partagé par le jeu,
// l'éditeur et les tests. Les codes sont G/R/Y/B/P/K, avec '.' pour vide.
(function (global) {
  'use strict';

  const CODES = 'GRYBPK.';
  const CODE_TO_COLOR = { G: 1, R: 2, Y: 3, B: 4, P: 5, K: 6, '.': 0 };
  const COLOR_TO_CODE = ['.', 'G', 'R', 'Y', 'B', 'P', 'K'];

  function validCode(code) {
    return typeof code === 'string' && code.length === 1 && CODES.includes(code);
  }

  function cellsToFineMap(cells, W, H) {
    if (!cells || cells.length !== W * H || !Number.isInteger(W) || !Number.isInteger(H) || W <= 0 || H <= 0) {
      throw new Error('Dimensions de carte invalides');
    }
    const rows = [];
    for (let y = 0; y < H; y++) {
      let row = '';
      for (let x = 0; x < W; x++) {
        const color = cells[y * W + x];
        if (!Number.isInteger(color) || color < 0 || color > 6) throw new Error('Couleur de grain invalide');
        row += COLOR_TO_CODE[color];
      }
      rows.push(row);
    }
    return rows;
  }

  function fineMapToCells(rows, W, H) {
    if (!Array.isArray(rows) || rows.length !== H) throw new Error('Hauteur de carte invalide');
    const cells = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      const row = rows[y];
      if (typeof row !== 'string' || row.length !== W) throw new Error('Largeur de carte invalide à la ligne ' + y);
      for (let x = 0; x < W; x++) {
        const code = row[x];
        if (!validCode(code)) throw new Error('Code de couleur invalide : ' + code);
        cells[y * W + x] = CODE_TO_COLOR[code];
      }
    }
    return cells;
  }

  // Une ligne est une suite de nombre décimal + code, par exemple 12K3G5K.
  // Le format reste lisible et surtout beaucoup plus court que 120 caractères
  // pour les grandes régions produites par l'éditeur.
  function encodeFineMap(rows) {
    if (!Array.isArray(rows)) throw new Error('Carte invalide');
    return rows.map((row, y) => {
      if (typeof row !== 'string') throw new Error('Ligne invalide à l’index ' + y);
      if (!row.length) return '';
      let out = '', previous = row[0], count = 0;
      for (let i = 0; i < row.length; i++) {
        const code = row[i];
        if (!validCode(code)) throw new Error('Code de couleur invalide : ' + code);
        if (code === previous) {
          count++;
        } else {
          out += String(count) + previous;
          previous = code;
          count = 1;
        }
      }
      return out + String(count) + previous;
    }).join('|');
  }

  function decodeFineMap(text, maxRows = 160, maxCols = 160) {
    if (typeof text !== 'string') throw new Error('Carte RLE invalide');
    const encodedRows = text.split('|');
    if (encodedRows.length > maxRows) throw new Error('Trop de lignes de carte');
    return encodedRows.map((encoded, y) => {
      let row = '', offset = 0;
      const pattern = /(\d+)([GRYBPK.])/g;
      let match;
      while ((match = pattern.exec(encoded)) !== null) {
        if (match.index !== offset) throw new Error('Encodage RLE invalide à la ligne ' + y);
        offset = pattern.lastIndex;
        const count = Number(match[1]);
        if (!Number.isSafeInteger(count) || count <= 0 || row.length + count > maxCols) {
          throw new Error('Longueur RLE invalide à la ligne ' + y);
        }
        row += match[2].repeat(count);
      }
      if (offset !== encoded.length) throw new Error('Encodage RLE incomplet à la ligne ' + y);
      return row;
    });
  }

  function encodeCells(cells, W, H) {
    return encodeFineMap(cellsToFineMap(cells, W, H));
  }

  function decodeCells(text, W, H) {
    return fineMapToCells(decodeFineMap(text, H, W), W, H);
  }

  function countColors(cells) {
    // Les six indices historiques sont toujours présents. Les niveaux enrichis
    // étendent le tableau jusqu'à leur identifiant maximal (12 dans l'éditeur).
    let maxColor = 6;
    for (const color of cells || []) {
      if (Number.isInteger(color) && color > maxColor && color <= 255) maxColor = color;
    }
    const counts = new Array(maxColor + 1).fill(0);
    for (const color of cells || []) {
      if (Number.isInteger(color) && color >= 0 && color < counts.length) counts[color]++;
    }
    return counts;
  }

  // Codec numérique pour les palettes étendues. Chaque run est `nombre.couleur,`
  // et les lignes sont séparées par `|`. La virgule lève toute ambiguïté entre
  // runs consécutifs. Il ne remplace pas le codec historique
  // G/R/Y/B/P/K : les anciens `fm` et `fr` restent donc strictement inchangés.
  function encodeNumericCells(cells, W, H) {
    if (!cells || cells.length !== W * H || !Number.isInteger(W) || !Number.isInteger(H) || W <= 0 || H <= 0) {
      throw new Error('Dimensions de carte numérique invalides');
    }
    const rows = [];
    for (let y = 0; y < H; y++) {
      let out = '', previous = -1, count = 0;
      for (let x = 0; x < W; x++) {
        const color = cells[y * W + x];
        if (!Number.isInteger(color) || color < 0 || color > 255) throw new Error('Couleur numérique invalide');
        if (color === previous) count++;
        else {
          if (count) out += count + '.' + previous + ',';
          previous = color; count = 1;
        }
      }
      rows.push(out + count + '.' + previous + ',');
    }
    return rows.join('|');
  }

  function decodeNumericCells(text, W, H, maxColor = 255) {
    if (typeof text !== 'string' || !Number.isInteger(W) || !Number.isInteger(H) || W <= 0 || H <= 0) {
      throw new Error('Carte numérique invalide');
    }
    const encodedRows = text.split('|');
    if (encodedRows.length !== H) throw new Error('Hauteur de carte numérique invalide');
    const cells = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      const encoded = encodedRows[y];
      const pattern = /(\d+)\.(\d+),/g;
      let match, offset = 0, x = 0;
      while ((match = pattern.exec(encoded)) !== null) {
        if (match.index !== offset) throw new Error('Encodage numérique invalide à la ligne ' + y);
        offset = pattern.lastIndex;
        const count = Number(match[1]), color = Number(match[2]);
        if (!Number.isSafeInteger(count) || count <= 0 || x + count > W ||
            !Number.isInteger(color) || color < 0 || color > maxColor || color > 255) {
          throw new Error('Run numérique invalide à la ligne ' + y);
        }
        cells.fill(color, y * W + x, y * W + x + count);
        x += count;
      }
      if (offset !== encoded.length || x !== W) throw new Error('Encodage numérique incomplet à la ligne ' + y);
    }
    return cells;
  }

  const api = {
    CODES, CODE_TO_COLOR, COLOR_TO_CODE, validCode,
    cellsToFineMap, fineMapToCells, encodeFineMap, decodeFineMap,
    encodeCells, decodeCells, encodeNumericCells, decodeNumericCells, countColors,
  };
  global.SandyMapCodec = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
