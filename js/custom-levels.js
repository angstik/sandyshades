// Collection locale « Mes niveaux ». Seuls les niveaux validés par l'éditeur y
// sont ajoutés ; les niveaux reçus par un lien de partage ne sont jamais enregistrés.
(function (global) {
  'use strict';

  const STORAGE_KEY = 'sandyshades.custom-levels.v1';
  const MAX_LEVELS = 50;

  function emptyData() { return { version: 1, levels: [] }; }

  function load(storage, decodeLevel) {
    const data = emptyData();
    let warning = '';
    if (!storage) return { data, warning: 'Stockage local indisponible : Mes niveaux reste limité à cette session.' };
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return { data, warning };
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.levels)) throw new Error('version');
      const ids = new Set();
      for (const item of parsed.levels.slice(0, MAX_LEVELS)) {
        if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id) || typeof item.code !== 'string') continue;
        const def = decodeLevel(item.code);
        if (!def || !Number.isInteger(def.targetMoves) || def.targetMoves <= 0) {
          warning = 'Certains niveaux locaux illisibles ou sans cible validée ont été ignorés.';
          continue;
        }
        ids.add(item.id);
        data.levels.push({
          id: item.id,
          code: item.code,
          def,
          createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
        });
      }
      if (parsed.levels.length > MAX_LEVELS) warning = 'Seuls les ' + MAX_LEVELS + ' premiers niveaux locaux sont chargés.';
    } catch (e) {
      warning = 'La collection Mes niveaux est illisible ; une collection vide a été ouverte.';
    }
    return { data, warning };
  }

  function save(storage, data, encodeLevel) {
    if (!storage) return false;
    try {
      const payload = {
        version: 1,
        levels: data.levels.map((entry) => ({
          id: entry.id,
          createdAt: entry.createdAt,
          code: encodeLevel(entry.def),
        })),
      };
      storage.setItem(STORAGE_KEY, JSON.stringify(payload));
      return true;
    } catch (e) {
      return false;
    }
  }

  function createId(now) {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    return 'n' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function add(data, def, encodeLevel, options = {}) {
    const code = encodeLevel(def);
    const existing = data.levels.find((entry) => entry.code === code);
    if (existing) return { data, entry: existing, created: false };
    if (data.levels.length >= MAX_LEVELS) throw new Error('Mes niveaux est limité à ' + MAX_LEVELS + ' niveaux');
    const now = options.now == null ? Date.now() : options.now;
    const entry = {
      id: options.id || createId(now),
      code,
      def,
      createdAt: new Date(now).toISOString(),
    };
    return { data: { version: 1, levels: data.levels.concat([entry]) }, entry, created: true };
  }

  function remove(data, id) {
    return { version: 1, levels: data.levels.filter((entry) => entry.id !== id) };
  }

  const api = { STORAGE_KEY, MAX_LEVELS, emptyData, load, save, add, remove };
  global.SandyCustomLevels = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
