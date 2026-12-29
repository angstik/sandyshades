// Historique local des victoires. Les entrées existantes sont rechargées et
// complétées, jamais réinitialisées lors de l'ajout d'un nouveau résultat.
(function (global) {
  'use strict';

  const Score = global.SandyScore || require('./score.js');
  const STORAGE_KEY = 'sandyshades.history.v1';

  function emptyHistory() {
    return { version: 1, levels: {} };
  }

  function normalizeEntry(raw) {
    if (!raw || !Number.isInteger(raw.moves) || raw.moves < 0 ||
        !Number.isInteger(raw.stars) || raw.stars < 1 || raw.stars > 3) return null;
    let at = null;
    if (typeof raw.at === 'string' && raw.at) {
      const date = new Date(raw.at);
      if (!Number.isNaN(date.getTime())) at = date.toISOString();
    }
    return { moves: raw.moves, stars: raw.stars, at };
  }

  function normalizeHistory(raw) {
    const out = emptyHistory();
    if (!raw || raw.version !== 1 || !raw.levels || typeof raw.levels !== 'object') return out;
    for (const [name, value] of Object.entries(raw.levels)) {
      // Le format courant est un tableau. « completions » est accepté pour
      // préserver une éventuelle enveloppe de même version.
      const entries = Array.isArray(value) ? value
        : value && Array.isArray(value.completions) ? value.completions : [];
      const clean = entries.map(normalizeEntry).filter(Boolean);
      if (clean.length) out.levels[name] = clean;
    }
    return out;
  }

  function loadHistory(storage) {
    if (!storage || typeof storage.getItem !== 'function') return emptyHistory();
    try {
      const raw = storage.getItem(STORAGE_KEY);
      return raw ? normalizeHistory(JSON.parse(raw)) : emptyHistory();
    } catch (e) {
      return emptyHistory();
    }
  }

  function saveHistory(storage, history) {
    if (!storage || typeof storage.setItem !== 'function') return false;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(normalizeHistory(history)));
      return true;
    } catch (e) {
      return false;
    }
  }

  function appendCompletion(history, levelName, moves, targetMoves, at) {
    if (typeof levelName !== 'string' || !levelName.trim()) {
      throw new Error('Nom de niveau invalide pour l’historique');
    }
    const stars = Score.starsFor(moves, targetMoves);
    if (stars === null) throw new Error('Score invalide pour l’historique');
    const date = at == null ? new Date() : new Date(at);
    if (Number.isNaN(date.getTime())) throw new Error('Date de victoire invalide');
    const next = normalizeHistory(history);
    const entry = { moves, stars, at: date.toISOString() };
    const name = levelName.trim();
    next.levels[name] = (next.levels[name] || []).concat(entry);
    return { history: next, entry };
  }

  function bestEntry(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return null;
    return entries.reduce((best, entry) =>
      !best || entry.moves < best.moves ? entry : best, null);
  }

  const api = {
    STORAGE_KEY, emptyHistory, normalizeHistory, loadHistory, saveHistory,
    appendCompletion, bestEntry,
  };
  global.SandyHistory = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
