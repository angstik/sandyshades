// Algorithmes de l'éditeur de sable : pinceau, lissage, reconnaissance de
// formes, quantisation d'image et construction d'un niveau jouable. Ce module
// ne touche pas au DOM et est testé directement sous Node.
(function (global) {
  'use strict';

  const Codec = global.SandyMapCodec || require('./map-codec.js');
  const ShapeRaster = global.SandySandShapes || require('./sand-shapes.js');
  const Palette = global.SandyPalette || require('./palette.js');

  const W = 120, H = 60;
  const MAX_COLORS = Palette.MAX_COLORS;
  const PALETTE = Palette.clone();

  function createBlackCells() {
    const cells = new Uint8Array(W * H);
    cells.fill(6);
    return cells;
  }

  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function distance(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
  function paletteIds(palette) {
    const ids = [];
    for (let i = 1; i < palette.length; i++) if (palette[i]) ids.push(i);
    return ids;
  }

  function pathLength(points) {
    let length = 0;
    for (let i = 1; i < points.length; i++) length += distance(points[i - 1], points[i]);
    return length;
  }

  function pointBounds(points) {
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    return { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };
  }

  function paintDisc(cells, cx, cy, color, brush) {
    const radius = Math.max(0.5, brush / 2);
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(W - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(H - 1, Math.ceil(cy + radius));
    let changed = 0, touched = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        if (dx * dx + dy * dy > radius * radius) continue;
        touched++;
        const index = y * W + x;
        if (cells[index] !== color) { cells[index] = color; changed++; }
      }
    }
    // Un disque d'un grain centré sur une coordonnée entière peut ne contenir
    // aucun centre de cellule (les centres sont à x + 0,5). On garantit alors
    // le grain le plus proche, y compris sur le bord droit ou inférieur.
    if (!touched && cx >= 0 && cx <= W && cy >= 0 && cy <= H) {
      const x = Math.min(W - 1, Math.floor(cx));
      const y = Math.min(H - 1, Math.floor(cy));
      const index = y * W + x;
      if (cells[index] !== color) { cells[index] = color; changed++; }
    }
    return changed;
  }

  function paintStroke(cells, points, color, brush) {
    if (!Array.isArray(points) || !points.length) return 0;
    const width = clamp(Number(brush) || 1, 1, 24);
    let changed = paintDisc(cells, points[0][0], points[0][1], color, width);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const length = distance(a, b);
      const steps = Math.max(1, Math.ceil(length * 2));
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        changed += paintDisc(cells, a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t, color, width);
      }
    }
    return changed;
  }

  function perpendicularDistance(point, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    if (dx === 0 && dy === 0) return distance(point, a);
    return Math.abs(dy * point[0] - dx * point[1] + b[0] * a[1] - b[1] * a[0]) /
      Math.hypot(dx, dy);
  }

  function rdp(points, epsilon) {
    if (points.length <= 2) return points.map((p) => p.slice());
    let index = -1, maxDistance = epsilon;
    for (let i = 1; i < points.length - 1; i++) {
      const d = perpendicularDistance(points[i], points[0], points[points.length - 1]);
      if (d > maxDistance) { index = i; maxDistance = d; }
    }
    if (index < 0) return [points[0].slice(), points[points.length - 1].slice()];
    const left = rdp(points.slice(0, index + 1), epsilon);
    const right = rdp(points.slice(index), epsilon);
    return left.slice(0, -1).concat(right);
  }

  function chaikin(points, closed, iterations = 2) {
    let out = points.map((p) => p.slice());
    if (out.length < 3) return out;
    for (let iteration = 0; iteration < iterations; iteration++) {
      const next = [];
      const limit = closed ? out.length : out.length - 1;
      if (!closed) next.push(out[0].slice());
      for (let i = 0; i < limit; i++) {
        const a = out[i], b = out[(i + 1) % out.length];
        next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
        next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      }
      if (!closed) next.push(out[out.length - 1].slice());
      out = next;
    }
    return out;
  }

  function smoothOpen(points) {
    if (points.length <= 2) return points.map((p) => p.slice());
    const diagonal = Math.hypot(W, H);
    const simplified = rdp(points, Math.max(0.65, diagonal * 0.004));
    return chaikin(simplified, false, 2);
  }

  function cross(a, b, c) {
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  }

  function convexHull(points) {
    const sorted = points.map((p) => [p[0], p[1]])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (sorted.length <= 3) return sorted;
    const lower = [], upper = [];
    for (const p of sorted) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    for (let i = sorted.length - 1; i >= 0; i--) {
      const p = sorted[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }

  function simplifyClosed(points, epsilon) {
    if (points.length <= 3) return points.map((p) => p.slice());
    let opposite = 1, best = -1;
    for (let i = 1; i < points.length; i++) {
      const d = distance(points[0], points[i]);
      if (d > best) { best = d; opposite = i; }
    }
    const first = points.slice(0, opposite + 1);
    const second = points.slice(opposite).concat([points[0]]);
    const a = rdp(first, epsilon), b = rdp(second, epsilon);
    return a.slice(0, -1).concat(b.slice(0, -1));
  }

  function polygonCandidate(points) {
    return { type: 'polygon', points: points.map((p) => [p[0], p[1]]), color: 'K' };
  }

  function rotatedRectangle(points) {
    const n = points.length;
    const center = points.reduce((acc, p) => [acc[0] + p[0] / n, acc[1] + p[1] / n], [0, 0]);
    let xx = 0, yy = 0, xy = 0;
    for (const p of points) {
      const dx = p[0] - center[0], dy = p[1] - center[1];
      xx += dx * dx; yy += dy * dy; xy += dx * dy;
    }
    const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
    const u = [Math.cos(angle), Math.sin(angle)], v = [-u[1], u[0]];
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of points) {
      const dx = p[0] - center[0], dy = p[1] - center[1];
      const pu = dx * u[0] + dy * u[1], pv = dx * v[0] + dy * v[1];
      minU = Math.min(minU, pu); maxU = Math.max(maxU, pu);
      minV = Math.min(minV, pv); maxV = Math.max(maxV, pv);
    }
    const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
    const hu = (maxU - minU) / 2, hv = (maxV - minV) / 2;
    const c = [center[0] + cu * u[0] + cv * v[0], center[1] + cu * u[1] + cv * v[1]];
    const point = (su, sv) => [
      c[0] + su * hu * u[0] + sv * hv * v[0],
      c[1] + su * hu * u[1] + sv * hv * v[1],
    ];
    return polygonCandidate([point(-1, -1), point(1, -1), point(1, 1), point(-1, 1)]);
  }

  // Rectangle de surface minimale du convex hull (rotating calipers). Contrairement
  // à une PCA sur tous les points, il n'est pas biaisé quand les côtés sont
  // échantillonnés irrégulièrement au doigt. Chaque arête du hull fournit un
  // repère candidate ; le plus petit rectangle englobant est conservé.
  function minimumAreaRectangle(points) {
    const hull = convexHull(points);
    if (hull.length < 3) return rotatedRectangle(points);
    let best = null;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i], b = hull[(i + 1) % hull.length];
      const length = distance(a, b);
      if (length < 0.0001) continue;
      const u = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      const v = [-u[1], u[0]];
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      for (const p of hull) {
        const pu = p[0] * u[0] + p[1] * u[1];
        const pv = p[0] * v[0] + p[1] * v[1];
        minU = Math.min(minU, pu); maxU = Math.max(maxU, pu);
        minV = Math.min(minV, pv); maxV = Math.max(maxV, pv);
      }
      const area = (maxU - minU) * (maxV - minV);
      if (best && area >= best.area) continue;
      const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
      const hu = (maxU - minU) / 2, hv = (maxV - minV) / 2;
      const center = [cu * u[0] + cv * v[0], cu * u[1] + cv * v[1]];
      const point = (su, sv) => [
        center[0] + su * hu * u[0] + sv * hv * v[0],
        center[1] + su * hu * u[1] + sv * hv * v[1],
      ];
      best = { area, shape: polygonCandidate([
        point(-1, -1), point(1, -1), point(1, 1), point(-1, 1),
      ]) };
    }
    return best ? best.shape : rotatedRectangle(points);
  }

  function scalePolygon(shape, factor) {
    if (!shape || shape.type !== 'polygon' || !shape.points.length) return shape;
    const center = shape.points.reduce((acc, p) => [acc[0] + p[0] / shape.points.length,
      acc[1] + p[1] / shape.points.length], [0, 0]);
    return polygonCandidate(shape.points.map((p) => [
      center[0] + (p[0] - center[0]) * factor,
      center[1] + (p[1] - center[1]) * factor,
    ]));
  }

  function ellipseFromRectangle(shape, factor = 1) {
    if (!shape || shape.type !== 'polygon' || shape.points.length !== 4) return null;
    const p = shape.points;
    const center = p.reduce((acc, point) => [acc[0] + point[0] / 4, acc[1] + point[1] / 4], [0, 0]);
    const u = [p[1][0] - p[0][0], p[1][1] - p[0][1]];
    const v = [p[3][0] - p[0][0], p[3][1] - p[0][1]];
    const uLength = Math.hypot(u[0], u[1]), vLength = Math.hypot(v[0], v[1]);
    const rx = uLength / 2 * factor, ry = vLength / 2 * factor;
    if (!(rx > 0 && ry > 0)) return null;
    const uu = [u[0] / uLength, u[1] / uLength];
    const vv = [v[0] / vLength, v[1] / vLength];
    const points = [];
    for (let i = 0; i < 72; i++) {
      const angle = i / 72 * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle);
      points.push([center[0] + c * rx * uu[0] + s * ry * vv[0],
        center[1] + c * rx * uu[1] + s * ry * vv[1]]);
    }
    return { shape: polygonCandidate(points), circle: Math.abs(rx - ry) <= Math.max(1, Math.max(rx, ry) * 0.04) };
  }

  function shapeScore(source, shape) {
    const candidate = ShapeRaster.rasterize([shape], W, H).cell;
    let intersection = 0, union = 0;
    for (let i = 0; i < source.length; i++) {
      const a = source[i] !== 0, b = candidate[i] !== 0;
      if (a && b) intersection++;
      if (a || b) union++;
    }
    return union ? intersection / union : 0;
  }

  function recognizeClosedShape(points, includeAnalysis = false) {
    if (points.length < 8) return null;
    const b = pointBounds(points);
    if (b.width < 3 || b.height < 3) return null;
    const closed = points.concat([points[0]]);
    const source = ShapeRaster.rasterize([polygonCandidate(closed)], W, H).cell;
    const candidates = [];
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    candidates.push({ kind: 'ellipse', shape: {
      type: 'ellipse', cx, cy, rx: b.width / 2, ry: b.height / 2, color: 'K',
    } });
    const aspect = b.width / b.height;
    if (aspect >= 0.75 && aspect <= 1.33) {
      const radius = Math.min(b.width, b.height) / 2;
      candidates.push({ kind: 'cercle', shape: {
        type: 'ellipse', cx, cy, rx: radius, ry: radius, color: 'K',
      } });
    }
    candidates.push({ kind: 'rectangle', shape: {
      type: 'rect', x: b.minX, y: b.minY, w: b.width, h: b.height, color: 'K',
    } });

    const hull = convexHull(points);
    // Le rectangle de surface minimale englobe les arrondis du doigt. Quelques
    // variantes homologues maximisent l'IoU réel : sur un rectangle arrondi, elles
    // retranchent les coins ; sur une ellipse, la version englobante reste meilleure.
    for (const shape of [rotatedRectangle(points), minimumAreaRectangle(hull)]) {
      for (const factor of [0.90, 0.95, 1, 1.05]) {
        candidates.push({ kind: 'rectangle', shape: scalePolygon(shape, factor) });
      }
      for (const factor of [0.95, 1, 1.05]) {
        const ellipse = ellipseFromRectangle(shape, factor);
        if (ellipse) candidates.push({ kind: ellipse.circle ? 'cercle' : 'ellipse', shape: ellipse.shape });
      }
    }
    const diagonal = Math.hypot(b.width, b.height);
    const simplifications = [];
    for (const factor of [0.015, 0.025, 0.04, 0.06, 0.085]) {
      const simplified = simplifyClosed(hull, Math.max(0.8, diagonal * factor));
      simplifications.push({ factor, points: simplified });
      if (simplified.length === 3) candidates.push({ kind: 'triangle', shape: polygonCandidate(simplified) });
      if (simplified.length === 4) {
        // Un quadrilatère simplifié fournit un second hull, moins sensible aux
        // arrondis et aux petits accrocs du tracer que le hull brut.
        candidates.push({ kind: 'rectangle', shape: minimumAreaRectangle(simplified) });
      }
    }

    let best = null;
    for (const candidate of candidates) {
      const score = shapeScore(source, candidate.shape);
      if (!best || score > best.score) best = { kind: candidate.kind, shape: candidate.shape, score };
    }
    // À géométrie presque carrée, le cercle est préféré s'il est quasiment
    // aussi bon que l'ellipse, afin de ne pas dépendre du bruit du tracer.
    const ellipse = candidates.find((c) => c.kind === 'ellipse');
    const circle = candidates.find((c) => c.kind === 'cercle');
    if (ellipse && circle && best && best.kind === 'ellipse') {
      const circleScore = shapeScore(source, circle.shape);
      const ellipseScore = shapeScore(source, ellipse.shape);
      if (circleScore >= ellipseScore - 0.025) best = { kind: 'cercle', shape: circle.shape, score: circleScore };
    }
    return includeAnalysis ? { best, candidates, hull, simplifications } : best;
  }

  function isClosedStroke(points, brush) {
    if (points.length < 8) return false;
    const b = pointBounds(points);
    const closeGap = Math.max(4, Math.min(10, brush * 1.5));
    return distance(points[0], points[points.length - 1]) <= closeGap &&
      pathLength(points) >= Math.max(12, brush * 4) && b.width >= 3 && b.height >= 3;
  }

  function paintRecognizedShape(cells, shape, color) {
    // L'identifiant numérique évite toute dépendance aux six anciens codes.
    const raster = ShapeRaster.rasterize([Object.assign({}, shape, { color })], W, H).cell;
    let changed = 0;
    for (let i = 0; i < cells.length; i++) {
      if (raster[i] && cells[i] !== color) { cells[i] = color; changed++; }
    }
    return changed;
  }

  function applyGeometryStroke(cells, points, color, brush, threshold = 0.72) {
    if (!points || !points.length) return { kind: 'aucun', score: 0, changed: 0 };
    if (!isClosedStroke(points, brush)) {
      const smoothed = smoothOpen(points);
      return { kind: 'lissé', score: 0, changed: paintStroke(cells, smoothed, color, brush) };
    }
    const recognized = recognizeClosedShape(points);
    // Les rectangles ont quatre longs côtés : quelques arrondis de doigt font
    // vite perdre plusieurs points d'IoU. Le seuil dédié reste rejeté pour les
    // formes non rectangulaires par la concurrence des autres candidats.
    const required = recognized && recognized.kind === 'rectangle' ? Math.min(threshold, 0.68) : threshold;
    if (recognized && recognized.score >= required) {
      return {
        kind: recognized.kind, score: recognized.score,
        changed: paintRecognizedShape(cells, recognized.shape, color),
      };
    }
    const closed = points.concat([points[0]]);
    const simplified = rdp(closed, 0.8);
    const smoothed = chaikin(simplified, true, 2);
    return {
      kind: 'libre', score: recognized ? recognized.score : 0,
      changed: paintStroke(cells, smoothed, color, brush),
    };
  }

  function colorDistance(r, g, b, palette) {
    // Distance « redmean » : simple, déterministe et plus perceptuelle qu'une
    // distance RGB non pondérée, sans dithering qui fragmenterait les régions.
    const pr = palette[0], pg = palette[1], pb = palette[2];
    const mean = (r + pr) / 2;
    const dr = r - pr, dg = g - pg, db = b - pb;
    return (2 + mean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - mean) / 256) * db * db;
  }

  function nearestColor(r, g, b, alpha, palette = PALETTE) {
    const ids = paletteIds(palette);
    if (!ids.length) throw new Error('Palette vide');
    if (alpha < 128) return palette[6] ? 6 : ids[0];
    let best = ids[0], bestDistance = Infinity;
    for (const color of ids) {
      const d = colorDistance(r, g, b, palette[color].rgb);
      if (d < bestDistance) { best = color; bestDistance = d; }
    }
    return best;
  }

  function majoritySmooth(cells, palette = PALETTE) {
    const out = cells.slice();
    const ids = paletteIds(palette);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const counts = new Array(Math.max(7, palette.length)).fill(0);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
            counts[cells[ny * W + nx]]++;
          }
        }
        const current = cells[y * W + x];
        let best = current, bestCount = counts[current];
        for (const color of ids) {
          if (counts[color] > bestCount) { best = color; bestCount = counts[color]; }
        }
        // Cinq voix dans le voisinage : le bruit isolé diminue, tandis que les
        // frontières nettes sont préservées et que le résultat reste déterministe.
        if (bestCount >= 5) out[y * W + x] = best;
      }
    }
    return out;
  }

  function quantizeRGBA(rgba, width, height, options = {}) {
    if (width !== W || height !== H || !rgba || rgba.length !== W * H * 4) {
      throw new Error('Image RGBA 120 × 60 requise');
    }
    const palette = options.palette || PALETTE;
    const cells = new Uint8Array(W * H);
    for (let i = 0; i < cells.length; i++) {
      const o = i * 4;
      cells[i] = nearestColor(rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3], palette);
    }
    return options.smooth ? majoritySmooth(cells, palette) : cells;
  }

  function dominantRgbColors(rgba, limit = 12) {
    // Histogramme RVB 4 bits par canal : assez fin pour les aplats d'emoji,
    // assez compact pour rester déterministe et peu coûteux sur mobile.
    const buckets = new Map();
    let total = 0;
    for (let i = 0; i < W * H; i++) {
      const o = i * 4;
      if (rgba[o + 3] < 128) continue;
      const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bucket = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
      bucket.count++; bucket.r += r; bucket.g += g; bucket.b += b;
      buckets.set(key, bucket); total++;
    }
    const candidates = Array.from(buckets.values()).map((bucket) => ({
      count: bucket.count,
      rgb: [Math.round(bucket.r / bucket.count), Math.round(bucket.g / bucket.count), Math.round(bucket.b / bucket.count)],
    })).filter((bucket) => bucket.count >= Math.max(1, total * 0.002))
      .sort((a, b) => b.count - a.count || a.rgb[0] - b.rgb[0] || a.rgb[1] - b.rgb[1] || a.rgb[2] - b.rgb[2]);
    const selected = [];
    for (const candidate of candidates) {
      if (selected.some((rgb) => colorDistance(candidate.rgb[0], candidate.rgb[1], candidate.rgb[2], rgb) < 2200)) continue;
      selected.push(candidate.rgb);
      if (selected.length >= limit) break;
    }
    return selected;
  }

  function extendPaletteForEmoji(rgba, inputPalette, maxColors = MAX_COLORS) {
    let palette = Palette.clone(inputPalette);
    const maximum = Math.max(1, Math.min(MAX_COLORS, maxColors | 0 || MAX_COLORS));
    const dominant = dominantRgbColors(rgba, maximum * 2);
    let added = 0, truncated = false;
    for (const rgb of dominant) {
      const near = paletteIds(palette).some((id) =>
        colorDistance(rgb[0], rgb[1], rgb[2], palette[id].rgb) < 1800);
      if (near) continue;
      if (palette.length - 1 >= maximum) { truncated = true; continue; }
      const result = Palette.addCustomColor(palette, rgb, 'Emoji ' + Palette.rgbToHex(rgb));
      palette = result.palette;
      if (result.added) added++;
    }
    return { palette, added, truncated };
  }

  function quantizeEmoji(rgba, baseCells, inputPalette, options = {}) {
    if (!rgba || rgba.length !== W * H * 4 || !baseCells || baseCells.length !== W * H) {
      throw new Error('Emoji RGBA 120 × 60 et surface de base requis');
    }
    const extended = extendPaletteForEmoji(rgba, inputPalette, options.maxColors || MAX_COLORS);
    const cells = baseCells.slice();
    const opaque = new Uint8Array(W * H);
    let opaqueCount = 0;
    for (let i = 0; i < cells.length; i++) {
      const o = i * 4;
      if (rgba[o + 3] < 128) continue; // la transparence préserve le dessin existant
      opaque[i] = 1; opaqueCount++;
      cells[i] = nearestColor(rgba[o], rgba[o + 1], rgba[o + 2], 255, extended.palette);
    }
    if (!opaqueCount) throw new Error('Aucun pixel opaque dans l’emoji');
    if (options.smooth) {
      // Hors glyphe, le dessin existant participe au voisinage : le lissage ne
      // doit pas créer une auréole noire le long d'une transparence.
      const isolated = baseCells.slice();
      for (let i = 0; i < cells.length; i++) if (opaque[i]) isolated[i] = cells[i];
      const smoothed = majoritySmooth(isolated, extended.palette);
      for (let i = 0; i < cells.length; i++) if (opaque[i]) cells[i] = smoothed[i];
    }
    return { cells, palette: extended.palette, added: extended.added,
      truncated: extended.truncated, opaqueCount };
  }

  function containRect(srcW, srcH, dstW = W, dstH = H) {
    if (!(srcW > 0 && srcH > 0 && dstW > 0 && dstH > 0)) throw new Error('Dimensions d’image invalides');
    const scale = Math.min(dstW / srcW, dstH / srcH);
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));
    return {
      x: Math.floor((dstW - width) / 2), y: Math.floor((dstH - height) / 2), width, height,
    };
  }

  function buildLevel(name, cells, options = {}) {
    if (!cells || cells.length !== W * H) throw new Error('Carte d’éditeur invalide');
    const inputPalette = Palette.clone(options.palette || PALETTE);
    const inputShades = options.shades || new Uint8Array(W * H);
    if (inputShades.length !== W * H) throw new Error('Carte de nuances invalide');
    const inputNuances = options.nuances || [];
    if (!Array.isArray(inputNuances) || inputNuances.length > 128) throw new Error('Nuances invalides');
    const nuances = inputNuances.map((entry, index) => {
      const rgb = entry && entry.rgb, color = entry && entry.color;
      if (!Palette.validRgb(rgb) || !Number.isInteger(color) || color <= 0 || color >= inputPalette.length) {
        throw new Error('Nuance invalide à l’index ' + index);
      }
      return { rgb: rgb.slice(), color };
    });
    for (let i = 0; i < cells.length; i++) {
      const value = cells[i], shade = inputShades[i];
      if (!Number.isInteger(value) || value < 0 || value >= inputPalette.length) {
        throw new Error('Couleur de grain absente de la palette');
      }
      if (!Number.isInteger(shade) || shade < 0 || shade > nuances.length) {
        throw new Error('Indice de nuance absent à la case ' + i);
      }
      if (shade && (!value || nuances[shade - 1].color !== value)) {
        throw new Error('Nuance associée à une autre couleur à la case ' + i);
      }
    }
    const counts = Codec.countColors(cells);
    const used = paletteIds(inputPalette).filter((id) => counts[id] > 0);
    if (!used.length) throw new Error('La carte ne contient aucun grain');
    if (used.length > MAX_COLORS) throw new Error('Maximum de ' + MAX_COLORS + ' couleurs logiques par niveau');
    const hasNuances = nuances.length > 0 && inputShades.some((shade) => shade > 0);

    // Les niveaux strictement historiques conservent leur ancien fineMap. Les
    // couleurs personnelles et les nuances utilisent une grainMap numérique ;
    // les nuances voyagent séparément et ne créent aucune couleur logique.
    const needsNumeric = hasNuances || used.some((id) => id > 6 || !PALETTE[id] ||
      !Palette.sameRgb(inputPalette[id].rgb, PALETTE[id].rgb) || inputPalette[id].code !== PALETTE[id].code);
    const remap = new Map(used.map((oldId, index) => [oldId, index + 1]));
    const outputIds = needsNumeric ? used.map((_, index) => index + 1) : used;
    let outputCells = cells, outputShades = null, outputPalette = null;
    const outputNuances = [];
    if (needsNumeric) {
      outputCells = new Uint8Array(W * H);
      for (let i = 0; i < cells.length; i++) outputCells[i] = cells[i] ? remap.get(cells[i]) : 0;
      outputPalette = [null];
      used.forEach((oldId, index) => {
        const entry = inputPalette[oldId];
        outputPalette.push(Object.assign({}, entry, {
          code: oldId > 6 ? 'C' + (index + 1) : entry.code,
          rgb: entry.rgb.slice(), dark: entry.dark.slice(), fill: entry.fill.slice(),
        }));
      });
      outputPalette = Palette.clone(outputPalette);
    }
    if (hasNuances) {
      const shadeRemap = new Map();
      nuances.forEach((entry, index) => {
        if (!remap.has(entry.color)) return;
        shadeRemap.set(index + 1, outputNuances.length + 1);
        outputNuances.push({ rgb: entry.rgb.slice(), color: remap.get(entry.color) });
      });
      outputShades = new Uint8Array(W * H);
      for (let i = 0; i < cells.length; i++) {
        const shade = inputShades[i];
        if (!shade || !cells[i]) continue;
        const mapped = shadeRemap.get(shade);
        if (!mapped) throw new Error('Nuance inutilisable après compaction à la case ' + i);
        outputShades[i] = mapped;
      }
    }

    // Les six premiers emplacements sont inchangés pour préserver les niveaux
    // v0.11. Six autres permettent les palettes enrichies sans chevauchement.
    const slots = [[0, 12], [7, 12], [0, 9], [7, 9], [0, 7], [7, 7],
      [0, 11], [7, 11], [0, 10], [7, 10], [0, 8], [7, 8]];
    const pieces = outputIds.map((id, index) => {
      const slot = slots[index];
      return ['pentominoI5', needsNumeric ? id : inputPalette[id].code, slot[0], slot[1]];
    });
    const def = {
      name: String(name || 'Niveau personnalisé').trim().slice(0, 40) || 'Niveau personnalisé',
      cols: 12, rows: 14, midRow: 6, autoCapacity: true,
      mapPpm: 1, pieces,
    };
    if (needsNumeric) {
      def.palette = Palette.serialize(outputPalette);
      def.grainMap = { w: W, h: H, data: Codec.encodeNumericCells(outputCells, W, H) };
    } else {
      def.fineMap = Codec.cellsToFineMap(cells, W, H);
    }
    if (outputShades) {
      def.nuances = outputNuances.map((entry) => entry.rgb);
      def.shadeMap = { w: W, h: H, data: Codec.encodeNumericCells(outputShades, W, H) };
    }
    return def;
  }

  const api = {
    W, H, MAX_COLORS, PALETTE, Palette,
    clonePalette: (palette) => Palette.clone(palette || PALETTE),
    serializePalette: (palette) => Palette.serialize(palette || PALETTE),
    createBlackCells, paintDisc, paintStroke, rdp, chaikin,
    smoothOpen, convexHull, minimumAreaRectangle, recognizeClosedShape, isClosedStroke,
    applyGeometryStroke, nearestColor, majoritySmooth, quantizeRGBA,
    dominantRgbColors, extendPaletteForEmoji, quantizeEmoji,
    containRect, buildLevel,
  };
  global.SandyEditor = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
