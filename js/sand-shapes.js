// Sandy Shades — rasterisation de formes libres à la résolution du grain.
// Les coordonnées sont exprimées en grains, pas en modules. Les formes sont
// peintes dans l'ordre de la liste : la dernière forme qui couvre un grain
// gagne. Types supportés : rect, ellipse (ou anneau), polygon et arc.
(function (global) {
  'use strict';

  const COLOR_TO_INDEX = { G: 1, R: 2, Y: 3, B: 4, P: 5, K: 6 };
  const TAU = Math.PI * 2;

  function colorIndex(color) {
    if (Number.isInteger(color)) return color > 0 && color <= 255 ? color : 0;
    return COLOR_TO_INDEX[String(color || '').toUpperCase()] || 0;
  }

  function pointInPolygon(x, y, points) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i], b = points[j];
      const ax = a[0], ay = a[1], bx = b[0], by = b[1];
      if ((ay > y) !== (by > y) &&
        x < (bx - ax) * (y - ay) / ((by - ay) || 1e-12) + ax) inside = !inside;
    }
    return inside;
  }

  function positiveAngle(a) {
    a %= TAU;
    return a < 0 ? a + TAU : a;
  }

  function angleInArc(a, start, end) {
    if (end > start && Math.abs(end - start) >= TAU) return true;
    const span = positiveAngle(end - start);
    const relative = positiveAngle(a - start);
    return span > 0 && relative <= span;
  }

  function bounds(shape) {
    if (shape.type === 'polygon') {
      const xs = shape.points.map((p) => p[0]);
      const ys = shape.points.map((p) => p[1]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }
    if (shape.type === 'rect') return [shape.x, shape.y, shape.x + shape.w, shape.y + shape.h];
    const rx = shape.rx || 0, ry = shape.ry || 0;
    return [shape.cx - rx, shape.cy - ry, shape.cx + rx, shape.cy + ry];
  }

  function contains(shape, x, y) {
    if (shape.type === 'rect') {
      return x >= shape.x && x < shape.x + shape.w && y >= shape.y && y < shape.y + shape.h;
    }
    if (shape.type === 'polygon') return pointInPolygon(x, y, shape.points);
    const dx = (x - shape.cx) / (shape.rx || 1e-12);
    const dy = (y - shape.cy) / (shape.ry || 1e-12);
    const radius = Math.sqrt(dx * dx + dy * dy);
    if (radius > 1) return false;
    if (shape.type === 'ellipse') {
      let innerRx = shape.innerRx, innerRy = shape.innerRy;
      if (shape.width != null) {
        innerRx = Math.max(0, shape.rx - shape.width);
        innerRy = Math.max(0, shape.ry - shape.width);
      }
      if (innerRx != null && innerRy != null && innerRx > 0 && innerRy > 0) {
        const ix = (x - shape.cx) / innerRx;
        const iy = (y - shape.cy) / innerRy;
        return ix * ix + iy * iy >= 1;
      }
      return true;
    }
    if (shape.type === 'arc') {
      const width = shape.width == null ? 1 : shape.width;
      const inner = Math.max(0, 1 - width / Math.max(0.0001, Math.min(shape.rx, shape.ry)));
      return radius >= inner && angleInArc(Math.atan2(dy, dx),
        shape.start || 0, shape.end == null ? TAU : shape.end);
    }
    return false;
  }

  // Retourne un tableau de couleurs W × H, sans dépendance au DOM ni au moteur.
  function rasterize(shapes, W, H) {
    const cell = new Uint8Array(W * H);
    for (const shape of shapes || []) {
      const color = colorIndex(shape.color);
      if (!color) continue;
      const b = bounds(shape);
      const x0 = Math.max(0, Math.floor(b[0]));
      const y0 = Math.max(0, Math.floor(b[1]));
      const x1 = Math.min(W - 1, Math.ceil(b[2]));
      const y1 = Math.min(H - 1, Math.ceil(b[3]));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (contains(shape, x + 0.5, y + 0.5)) cell[y * W + x] = color;
        }
      }
    }
    return { cell };
  }

  const api = { rasterize, colorIndex, pointInPolygon, COLOR_TO_INDEX };
  global.SandySandShapes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
