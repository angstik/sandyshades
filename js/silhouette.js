// Sandy Shades — contours de polyominos façon cadre, sans dépendance DOM.
// Seuls les angles convexes sont chanfreinés. Les angles rentrants restent à
// 90°. Les sommets sont exposés pour tracer les jonctions à 45° entre les
// contours extérieur et intérieur, avec une lumière venant du haut-gauche.
(function (global) {
  'use strict';

  const key = (x, y) => x + ',' + y;

  function signedArea(points) {
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      area += a.x * b.y - b.x * a.y;
    }
    return area / 2;
  }

  function simplify(loop) {
    const out = [];
    for (let i = 0; i < loop.length; i++) {
      const prev = loop[(i - 1 + loop.length) % loop.length];
      const cur = loop[i];
      const next = loop[(i + 1) % loop.length];
      const cross = (cur.x - prev.x) * (next.y - cur.y) -
        (cur.y - prev.y) * (next.x - cur.x);
      if (cross !== 0) out.push(cur);
    }
    return out;
  }

  // Arêtes orientées dans le sens horaire écran : l'intérieur est à droite.
  // Les formes actuelles sont connexes par les côtés ; les boucles multiples
  // restent gérées pour de futures formes avec trous.
  function outlineLoops(cells) {
    const set = new Set(cells.map(([x, y]) => key(x, y)));
    const has = (x, y) => set.has(key(x, y));
    const next = new Map();
    const add = (a, b) => next.set(key(a[0], a[1]), { from: a, to: b });

    for (const [x, y] of cells) {
      if (!has(x, y - 1)) add([x, y], [x + 1, y]);
      if (!has(x + 1, y)) add([x + 1, y], [x + 1, y + 1]);
      if (!has(x, y + 1)) add([x + 1, y + 1], [x, y + 1]);
      if (!has(x - 1, y)) add([x, y + 1], [x, y]);
    }

    const used = new Set(), loops = [];
    for (const [startKey] of next) {
      if (used.has(startKey)) continue;
      const loop = [];
      let currentKey = startKey;
      while (currentKey && !used.has(currentKey)) {
        used.add(currentKey);
        const edge = next.get(currentKey);
        loop.push({ x: edge.from[0], y: edge.from[1] });
        currentKey = key(edge.to[0], edge.to[1]);
      }
      if (currentKey === startKey) loops.push(simplify(loop));
    }
    return loops;
  }

  // Décale chaque arête vers l'intérieur puis intersecte les arêtes
  // consécutives. Cela produit un vrai contour intérieur, y compris dans
  // les angles rentrants, au lieu de réduire chaque module indépendamment.
  function offsetLoop(loop, amount) {
    const orientation = signedArea(loop) >= 0 ? 1 : -1;
    const out = [];
    const line = (a, b) => {
      const dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
      const nx = orientation > 0 ? -dy : dy;
      const ny = orientation > 0 ? dx : -dx;
      return { nx, ny, c: nx * a.x + ny * a.y + amount };
    };

    for (let i = 0; i < loop.length; i++) {
      const prev = loop[(i - 1 + loop.length) % loop.length];
      const cur = loop[i];
      const next = loop[(i + 1) % loop.length];
      const a = line(prev, cur), b = line(cur, next);
      const det = a.nx * b.ny - a.ny * b.nx;
      if (Math.abs(det) < 1e-9) {
        out.push({ x: cur.x, y: cur.y });
        continue;
      }
      out.push({
        x: (a.c * b.ny - a.ny * b.c) / det,
        y: (a.nx * b.c - a.c * b.nx) / det,
      });
    }
    return out;
  }

  // Sur un angle convexe, A et B coupent la pointe à 45°. Sur un angle
  // rentrant, A = B = sommet : l'angle reste vif et aucun chanfrein n'est
  // créé. Les corners servent ensuite à relier les deux bords du cadre par
  // des jonctions en biseau, elles aussi à 45°.
  function chamferLoop(loop, px, py, scale, chamferPx) {
    const orientation = signedArea(loop) >= 0 ? 1 : -1;
    const ch = chamferPx / scale;
    const segments = [], bevels = [], corners = [];

    for (let i = 0; i < loop.length; i++) {
      const prev = loop[(i - 1 + loop.length) % loop.length];
      const cur = loop[i];
      const next = loop[(i + 1) % loop.length];
      const ix = Math.sign(cur.x - prev.x), iy = Math.sign(cur.y - prev.y);
      const ox = Math.sign(next.x - cur.x), oy = Math.sign(next.y - cur.y);
      const cross = ix * oy - iy * ox;
      const convex = cross * orientation > 0;
      const a = convex ? { x: cur.x - ix * ch, y: cur.y - iy * ch } : { x: cur.x, y: cur.y };
      const b = convex ? { x: cur.x + ox * ch, y: cur.y + oy * ch } : { x: cur.x, y: cur.y };
      const sa = { x: px + a.x * scale, y: py + a.y * scale };
      const sb = { x: px + b.x * scale, y: py + b.y * scale };
      segments.push({ a: sa, b: sb, convex });
      corners.push({
        x: px + cur.x * scale, y: py + cur.y * scale,
        a: sa, b: sb, convex,
      });
      if (!convex) continue;

      // Normale extérieure du chanfrein et produit scalaire avec la lumière
      // directionnelle (-1, -1), normalisée. Les biseaux nord-est et sud-ouest
      // sont ainsi neutres, au lieu d'être arbitrairement clairs ou sombres.
      const dx = sb.x - sa.x, dy = sb.y - sa.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = orientation > 0 ? dy / len : -dy / len;
      const ny = orientation > 0 ? -dx / len : dx / len;
      const exposure = (nx + ny) * -Math.SQRT1_2;
      bevels.push({
        x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y,
        light: exposure > 0,
        exposure,
        convex,
      });
    }
    return { segments, bevels, corners };
  }

  function geometry(cells, px, py, scale, inset, chamferRatio) {
    const ratio = chamferRatio == null ? 0.28 : chamferRatio;
    const outerChamfer = Math.max(4, Math.round(scale * ratio));
    const chamfer = Math.max(1, outerChamfer - inset);
    return outlineLoops(cells).map((loop) => {
      const inner = offsetLoop(loop, inset / scale);
      return chamferLoop(inner, px, py, scale, chamfer);
    });
  }

  const api = { geometry, outlineLoops, offsetLoop, signedArea };
  global.SandySilhouette = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
