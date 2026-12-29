// Loupe pixel-perfect de la ligne médiane. Le module est indépendant du DOM
// pour permettre des tests Node de la géométrie et des appels de rendu.
(function (global) {
  'use strict';

  const ZOOM = 3;
  const SOURCE_W = 160; // 32 grains à SCALE = 5
  const SOURCE_H = 120; // 24 grains, à cheval sur la ligne médiane

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function geometry(canvasW, canvasH, midY, centerX) {
    if (![canvasW, canvasH, midY, centerX].every(Number.isFinite) ||
      canvasW <= 0 || canvasH <= 0) {
      throw new Error('Géométrie de loupe invalide');
    }
    const sw = Math.min(SOURCE_W, canvasW);
    const sh = Math.min(SOURCE_H, canvasH);
    const cx = clamp(centerX, 0, canvasW);
    const my = clamp(midY, 0, canvasH);
    const sx = clamp(cx - sw / 2, 0, canvasW - sw);
    const sy = clamp(my - sh / 2, 0, canvasH - sh);
    return {
      sx, sy, sw, sh,
      dw: sw * ZOOM, dh: sh * ZOOM,
      zoom: ZOOM,
      lineY: (my - sy) * ZOOM,
      markerX: (cx - sx) * ZOOM,
    };
  }

  // Arbitrage du geste près de la médiane : un appui immobile reste en attente
  // puis devient une loupe ; un mouvement suffit à commencer le drag si le
  // pointerdown a touché une pièce. Sans pièce, le mouvement annule simplement.
  function resolvePressMove(press, clientX, clientY, tolerance) {
    if (!press) return null;
    if (press.long) return { type: 'magnifier' };
    const distance = Math.hypot(clientX - press.clientX, clientY - press.clientY);
    if (distance <= tolerance) return { type: 'pending' };
    return press.hit ? { type: 'drag', hit: press.hit } : { type: 'cancel' };
  }

  function render(ctx, source, midY, centerX) {
    const g = geometry(source.width, source.height, midY, centerX);
    if (ctx.canvas.width !== g.dw) ctx.canvas.width = g.dw;
    if (ctx.canvas.height !== g.dh) ctx.canvas.height = g.dh;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, g.dw, g.dh);
    ctx.drawImage(source, g.sx, g.sy, g.sw, g.sh, 0, 0, g.dw, g.dh);

    // Repère horizontal de la ligne médiane et vertical du point inspecté.
    const lineY = clamp(Math.round(g.lineY) - 1, 0, Math.max(0, g.dh - 2));
    const markerX = clamp(Math.round(g.markerX), 0, Math.max(0, g.dw - 1));
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillRect(0, lineY, g.dw, 2);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(markerX, 0, 1, g.dh);
    return g;
  }

  const api = { ZOOM, SOURCE_W, SOURCE_H, geometry, resolvePressMove, render };
  global.SandyMagnifier = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
