// Aide au partage : mesure les URL sans modifier leur contenu ni leurs nuances.
(function (global) {
  'use strict';

  const STORAGE_KEY = 'sandyshades.share-url-limit.v1';
  const DEFAULT_LIMIT = 8000;
  const MIN_LIMIT = 2000;
  const MAX_LIMIT = 80000;

  function normalizeLimit(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return DEFAULT_LIMIT;
    return Math.round(Math.max(MIN_LIMIT, Math.min(MAX_LIMIT, number)));
  }

  function loadLimit(storage) {
    try {
      const raw = storage && storage.getItem(STORAGE_KEY);
      return raw == null ? DEFAULT_LIMIT : normalizeLimit(raw);
    } catch (e) {
      return DEFAULT_LIMIT;
    }
  }

  function saveLimit(storage, value) {
    const limit = normalizeLimit(value);
    try {
      if (!storage) return false;
      storage.setItem(STORAGE_KEY, String(limit));
      return true;
    } catch (e) {
      return false;
    }
  }

  function inspectUrl(url, value) {
    const limit = normalizeLimit(value);
    const length = typeof url === 'string' ? url.length : 0;
    return { length, limit, warning: length > limit };
  }

  function confirmationMessage(url, value) {
    const info = inspectUrl(url, value);
    return 'Ce lien fait ' + info.length + ' caractères, au-dessus du seuil de ' + info.limit +
      '. Il peut être tronqué par certains navigateurs ou applications. Veux-tu le partager quand même, sans réduire les nuances ?';
  }

  const api = { STORAGE_KEY, DEFAULT_LIMIT, MIN_LIMIT, MAX_LIMIT,
    normalizeLimit, loadLimit, saveLimit, inspectUrl, confirmationMessage };
  global.SandyShare = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
