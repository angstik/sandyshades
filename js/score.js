// Score de mouvements et étoiles, partagé par le HUD et l'historique.
(function (global) {
  'use strict';

  function validMoves(value) {
    return Number.isInteger(value) && value >= 0;
  }

  function validTarget(value) {
    return Number.isInteger(value) && value > 0;
  }

  // Vert : strictement moins de +10 %. Jaune : de +10 % à +30 % inclus.
  // Rouge : strictement au-delà de +30 %. Les produits entiers évitent les
  // erreurs d'arrondi aux frontières.
  function moveState(moves, target) {
    if (!validMoves(moves)) throw new Error('Nombre de mouvements invalide');
    if (!validTarget(target)) {
      return { moves, target: null, state: 'none', deltaPercent: null };
    }
    const state = moves * 100 < target * 110 ? 'green'
      : moves * 100 <= target * 130 ? 'yellow' : 'red';
    return {
      moves, target, state,
      deltaPercent: Math.round((moves / target - 1) * 100),
    };
  }

  // Étoiles demandées : 3 jusqu'à la cible, 2 jusqu'à +30 % inclus,
  // 1 au-delà. Une victoire reste donc toujours récompensée.
  function starsFor(moves, target) {
    if (!validMoves(moves) || !validTarget(target)) return null;
    if (moves <= target) return 3;
    return moves * 100 <= target * 130 ? 2 : 1;
  }

  function starText(stars) {
    if (!Number.isInteger(stars) || stars < 0 || stars > 3) return '';
    return '★'.repeat(stars) + '☆'.repeat(3 - stars);
  }

  const api = { moveState, starsFor, starText };
  global.SandyScore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
