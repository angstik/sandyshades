/* Calcul du nettoyage et des cibles d'éditeur hors du thread UI. */
'use strict';
importScripts('polyominoes.js', 'palette.js', 'sand.js', 'sand-shapes.js', 'map-codec.js', 'game.js', 'cleaner.js');

self.onmessage = function (ev) {
  const data = ev.data || {};
  try {
    if (data.kind === 'target') {
      // Une cible d'éditeur est toujours mesurée avec les paramètres par défaut
      // du worker, comme les cibles des niveaux intégrés. Le rejeu strict est
      // déjà effectué par solveGame ; seuls ses indicateurs sont transmis à l’UI.
      Object.assign(self.SandyGame.PARAMS, self.SandyGame.DEFAULT_PARAMS);
      const game = new self.SandyGame.Game(data.levelDef);
      const result = self.SandyCleaner.solveGame(game, data.options || {});
      self.postMessage({ ok: true, result: {
        won: result.won, remaining: result.remaining,
        moveCount: result.moveCount, pathSteps: result.pathSteps,
        elapsedTicks: result.elapsedTicks, rounds: result.rounds,
        alternatives: result.alternatives,
      } });
      return;
    }
    const params = data.params || {};
    for (const key of Object.keys(self.SandyGame.PARAMS)) {
      if (Object.prototype.hasOwnProperty.call(params, key)) {
        self.SandyGame.PARAMS[key] = params[key];
      }
    }
    const game = new self.SandyGame.Game(data.levelDef);
    self.SandyCleaner.restore(game, data.snapshot);
    const result = self.SandyCleaner.solveGame(game, data.options || {});
    self.postMessage({ ok: true, result });
  } catch (e) {
    self.postMessage({ ok: false, error: e && e.message ? e.message : String(e) });
  }
};
