// Formatage compact des couleurs résiduelles, sans dépendance au DOM.
(function (global) {
  'use strict';

  function percentRemaining(count, initialCount) {
    if (!Number.isFinite(count) || !Number.isFinite(initialCount) || initialCount <= 0) {
      throw new Error('Stock initial de couleur invalide');
    }
    return Math.max(0, Math.min(100, count * 100 / initialCount));
  }

  // Deux chiffres toujours : 100 % est volontairement représenté par 00.
  // Le plancher évite d'afficher 00 pour un stock encore inférieur à 100 %.
  function formatPercent(count, initialCount) {
    const percent = percentRemaining(count, initialCount);
    const integer = Math.min(100, Math.floor(percent + 1e-9));
    return String(integer % 100).padStart(2, '0');
  }

  function formatGrains(count) {
    if (!Number.isInteger(count) || count < 0 || count >= 50) {
      throw new Error('Le format grains compact est réservé à 0..49');
    }
    return String(count).padStart(2, '0');
  }

  // Le compromis validé pour conserver deux caractères : le pourcentage reste
  // affiché sous 10 % tant qu'il y a au moins 50 grains ; le compte en grains
  // prend le relais à 49 grains et moins. Le tri utilise le vrai nombre de
  // grains, seule grandeur commune aux deux modes d'affichage.
  function colorItems(counts, initialCounts) {
    const items = [];
    for (let color = 1; color < counts.length; color++) {
      const count = Number(counts[color]) || 0;
      if (count <= 0) continue;
      const initialCount = Number(initialCounts[color]) || 0;
      const percent = percentRemaining(count, initialCount);
      const grains = count < 50;
      const value = grains ? formatGrains(count) : formatPercent(count, initialCount);
      if (value.length !== 2) throw new Error('Valeur de couleur non compacte');
      items.push({ color, count, initialCount, percent, value,
        mode: grains ? 'grains' : 'percent' });
    }
    items.sort((a, b) => b.count - a.count || b.percent - a.percent || a.color - b.color);
    return items;
  }

  const api = { percentRemaining, formatPercent, formatGrains, colorItems };
  global.SandyHud = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
