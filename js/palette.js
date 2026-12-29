// Palette de niveau : six couleurs historiques et jusqu'à six couleurs
// personnelles. Les identifiants numériques restent stables dans une partie ;
// les anciens niveaux sans palette conservent exactement leurs six couleurs.
(function (global) {
  'use strict';

  const MAX_COLORS = 12;
  const DEFAULT = [
    null,
    { code: 'G', name: 'Vert', rgb: [86, 204, 122], dark: [48, 130, 74], fill: [104, 214, 138] },
    { code: 'R', name: 'Rouge', rgb: [235, 87, 87], dark: [150, 48, 48], fill: [241, 108, 96] },
    { code: 'Y', name: 'Jaune', rgb: [245, 200, 82], dark: [168, 130, 40], fill: [248, 211, 108] },
    { code: 'B', name: 'Bleu', rgb: [96, 155, 255], dark: [52, 92, 175], fill: [120, 173, 255] },
    { code: 'P', name: 'Violet', rgb: [181, 123, 238], dark: [116, 74, 165], fill: [195, 143, 240] },
    { code: 'K', name: 'Noir', rgb: [42, 42, 52], dark: [16, 16, 24], fill: [62, 62, 74] },
  ];

  function validRgb(value) {
    return Array.isArray(value) && value.length === 3 && value.every((v) =>
      Number.isInteger(v) && v >= 0 && v <= 255);
  }

  function sameRgb(a, b) {
    return validRgb(a) && validRgb(b) && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  }

  function defaultEntry(entry) {
    return DEFAULT.slice(1).find((candidate) => candidate.code === entry.code && sameRgb(candidate.rgb, entry.rgb));
  }

  function normalizeEntry(entry, index) {
    if (!entry || typeof entry !== 'object' || !validRgb(entry.rgb)) {
      throw new Error('Couleur de palette invalide à l’index ' + index);
    }
    const historical = defaultEntry(entry);
    const rgb = entry.rgb.slice();
    const dark = validRgb(entry.dark) ? entry.dark.slice() : historical ? historical.dark.slice() :
      rgb.map((v) => Math.round(v * 0.58));
    const fill = validRgb(entry.fill) ? entry.fill.slice() : historical ? historical.fill.slice() :
      rgb.map((v) => Math.min(255, Math.round(v * 1.10 + 8)));
    return {
      code: String(entry.code || (historical ? historical.code : 'C' + index)).slice(0, 8),
      name: String(entry.name || (historical ? historical.name : 'Couleur ' + index)).slice(0, 40),
      rgb, main: rgb, dark, fill,
      custom: !historical,
    };
  }

  function normalize(input) {
    if (input == null) input = DEFAULT;
    if (!Array.isArray(input) || input.length < 2 || input.length > MAX_COLORS + 1) {
      throw new Error('Palette invalide : 1 à ' + MAX_COLORS + ' couleurs requises');
    }
    const out = [null];
    for (let i = 1; i < input.length; i++) out.push(normalizeEntry(input[i], i));
    return out;
  }

  function clone(input) { return normalize(input == null ? DEFAULT : input); }

  function serialize(input) {
    return normalize(input).map((entry) => entry ? {
      code: entry.code, name: entry.name, rgb: entry.rgb.slice(),
      dark: entry.dark.slice(), fill: entry.fill.slice(),
    } : null);
  }

  function forLevel(levelDef) {
    return clone(levelDef && levelDef.palette ? levelDef.palette : DEFAULT);
  }

  // Accepte les anciens codes G/R/Y/B/P/K et les identifiants numériques des
  // niveaux enrichis. Zéro signifie absence de couleur ou valeur invalide.
  function colorIndex(value, palette) {
    const p = palette || DEFAULT;
    if (Number.isInteger(value)) return value > 0 && value < p.length ? value : 0;
    if (typeof value !== 'string') return 0;
    const text = value.trim();
    if (/^\d+$/.test(text)) {
      const number = Number(text);
      return Number.isInteger(number) && number > 0 && number < p.length ? number : 0;
    }
    const upper = text.toUpperCase();
    for (let i = 1; i < p.length; i++) {
      if (p[i] && String(p[i].code || '').toUpperCase() === upper) return i;
    }
    return 0;
  }

  function hexToRgb(value) {
    const text = String(value || '').trim();
    const match = text.match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!match) throw new Error('Couleur hexadécimale invalide');
    let hex = match[1];
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    return [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
  }

  function rgbToHex(rgb) {
    if (!validRgb(rgb)) throw new Error('Couleur RVB invalide');
    return '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  function addCustomColor(input, rgb, name) {
    const palette = clone(input);
    if (!validRgb(rgb)) throw new Error('Couleur RVB invalide');
    for (let i = 1; i < palette.length; i++) {
      if (sameRgb(palette[i].rgb, rgb)) return { palette, id: i, added: false };
    }
    if (palette.length - 1 >= MAX_COLORS) throw new Error('Maximum de ' + MAX_COLORS + ' couleurs atteint');
    const id = palette.length;
    palette.push(normalizeEntry({ code: 'C' + id, name: name || 'Couleur ' + id, rgb: rgb.slice() }, id));
    return { palette, id, added: true };
  }

  function replaceColor(input, id, rgb) {
    const palette = clone(input);
    if (!Number.isInteger(id) || id <= 6 || id >= palette.length) {
      throw new Error('Seule une couleur personnelle peut être remplacée');
    }
    if (!validRgb(rgb)) throw new Error('Couleur RVB invalide');
    palette[id] = normalizeEntry({
      code: palette[id].code, name: palette[id].name, rgb: rgb.slice(),
    }, id);
    return palette;
  }

  const api = {
    MAX_COLORS, DEFAULT, validRgb, sameRgb, normalize, clone, serialize, forLevel,
    colorIndex, hexToRgb, rgbToHex, addCustomColor, replaceColor,
  };
  global.SandyPalette = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
