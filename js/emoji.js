// Emojis modifiables et nuances de sable. Une couleur logique pilote le jeu ;
// une nuance RVB par grain préserve le rendu sans créer de pièce supplémentaire.
(function (global) {
  'use strict';

  const Palette = global.SandyPalette || require('./palette.js');
  const MAX_SOURCE = 128;
  const MAX_NUANCES = 128;
  const FAMILY_THRESHOLD = 0.36;
  const ACHROMATIC_CHROMA = 0.025;

  function validRgb(rgb) { return Palette.validRgb(rgb); }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }

  function colorDistance(a, b) {
    // Distance redmean pour rapprocher deux nuances d'une même famille.
    const mean = (a[0] + b[0]) / 2;
    const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
    return (2 + mean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - mean) / 256) * db * db;
  }

  function oklab(rgb) {
    if (!validRgb(rgb)) throw new Error('Couleur RVB invalide');
    const linear = rgb.map((value) => {
      const c = value / 255;
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    const r = linear[0], g = linear[1], b = linear[2];
    let l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
    let m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
    let s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
    l = Math.cbrt(l); m = Math.cbrt(m); s = Math.cbrt(s);
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0162040930 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ];
  }

  function familyDistanceLab(a, b) {
    // OKLCh : la teinte et la saturation dominent, la luminosité ne frappe que
    // légèrement. Les clairs et les foncés d'un même violet restent ainsi une
    // seule couleur logique. Les gris sont au contraire séparés par luminosité.
    const ca = Math.hypot(a[1], a[2]), cb = Math.hypot(b[1], b[2]);
    const dl = Math.abs(a[0] - b[0]);
    if (ca < ACHROMATIC_CHROMA && cb < ACHROMATIC_CHROMA) return 2 * dl;
    if (ca < ACHROMATIC_CHROMA || cb < ACHROMATIC_CHROMA) {
      return 0.5 + Math.abs(ca - cb) + 0.1 * dl;
    }
    const ha = Math.atan2(a[2], a[1]), hb = Math.atan2(b[2], b[1]);
    const delta = ha - hb;
    const dh = Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)));
    return 0.85 * dh + 1.2 * Math.abs(ca - cb) + 0.08 * dl;
  }

  function familyDistance(a, b) { return familyDistanceLab(oklab(a), oklab(b)); }

  function validateSource(source, maxSize = MAX_SOURCE) {
    if (!source || !Number.isInteger(source.w) || !Number.isInteger(source.h) ||
        source.w <= 0 || source.h <= 0 || source.w > maxSize || source.h > maxSize ||
        !source.data || source.data.length !== source.w * source.h * 4) {
      throw new Error('Source emoji invalide');
    }
    return source;
  }

  function cropSource(rgba, width, height, alphaThreshold = 16) {
    if (!rgba || rgba.length !== width * height * 4 || width <= 0 || height <= 0) {
      throw new Error('Image emoji invalide');
    }
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (rgba[(y * width + x) * 4 + 3] < alphaThreshold) continue;
        minX = Math.min(minX, x); minY = Math.min(minY, y);
        maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      }
    }
    if (maxX < minX || maxY < minY) throw new Error('Aucun pixel opaque dans l’emoji');
    const w = maxX - minX + 1, h = maxY - minY + 1;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const from = ((minY + y) * width + minX) * 4;
      data.set(rgba.subarray(from, from + w * 4), y * w * 4);
    }
    return { w, h, data, bounds: { x: minX, y: minY, w, h } };
  }

  function sampleBilinear(source, x, y) {
    // Interpolation en alpha prémultiplié : les bords ne héritent pas du noir
    // des pixels entièrement transparents.
    x = clamp(x, 0, source.w - 1); y = clamp(y, 0, source.h - 1);
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = Math.min(source.w - 1, x0 + 1), y1 = Math.min(source.h - 1, y0 + 1);
    const fx = x - x0, fy = y - y0;
    const weights = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
    const points = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]];
    let alpha = 0, r = 0, g = 0, b = 0;
    for (let k = 0; k < 4; k++) {
      const o = (points[k][1] * source.w + points[k][0]) * 4;
      const a = source.data[o + 3] / 255, weight = weights[k];
      alpha += a * weight;
      r += source.data[o] * a * weight;
      g += source.data[o + 1] * a * weight;
      b += source.data[o + 2] * a * weight;
    }
    if (alpha <= 0) return [0, 0, 0, 0];
    return [Math.round(r / alpha), Math.round(g / alpha), Math.round(b / alpha), Math.round(alpha * 255)];
  }

  function resizeSource(source, maxSize = MAX_SOURCE) {
    validateSource(source, 4096); // le glyphe natif peut être croppé en 256 px
    const scale = Math.min(1, maxSize / source.w, maxSize / source.h);
    if (scale === 1) return { w: source.w, h: source.h, data: source.data.slice() };
    const w = Math.max(1, Math.round(source.w * scale));
    const h = Math.max(1, Math.round(source.h * scale));
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const rgba = sampleBilinear(source, (x + 0.5) * source.w / w - 0.5, (y + 0.5) * source.h / h - 0.5);
        data.set(rgba, (y * w + x) * 4);
      }
    }
    return { w, h, data };
  }

  function dominantTints(source, limit = MAX_NUANCES) {
    validateSource(source);
    const buckets = new Map();
    let total = 0;
    for (let i = 0; i < source.w * source.h; i++) {
      const o = i * 4;
      if (source.data[o + 3] < 128) continue;
      const r = source.data[o], g = source.data[o + 1], b = source.data[o + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const bucket = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
      bucket.count++; bucket.r += r; bucket.g += g; bucket.b += b;
      buckets.set(key, bucket); total++;
    }
    if (!total) throw new Error('Aucun pixel opaque dans l’emoji');
    const candidates = Array.from(buckets.values()).map((bucket) => ({
      count: bucket.count,
      rgb: [Math.round(bucket.r / bucket.count), Math.round(bucket.g / bucket.count), Math.round(bucket.b / bucket.count)],
    })).filter((bucket) => bucket.count >= Math.max(1, total * 0.0005))
      .sort((a, b) => b.count - a.count || a.rgb[0] - b.rgb[0] || a.rgb[1] - b.rgb[1] || a.rgb[2] - b.rgb[2]);
    return { tints: candidates.slice(0, limit).map((candidate) => candidate.rgb), truncated: candidates.length > limit };
  }

  function normalizeNuances(input, palette) {
    if (input == null) return [];
    if (!Array.isArray(input) || input.length > MAX_NUANCES) throw new Error('Nuances invalides');
    return input.map((entry, index) => {
      const rgb = Array.isArray(entry) ? entry : entry && entry.rgb;
      const color = Array.isArray(entry) ? 0 : entry && entry.color;
      if (!validRgb(rgb)) throw new Error('Nuance RVB invalide à l’index ' + index);
      if (!Number.isInteger(color) || color <= 0 || color >= palette.length) {
        throw new Error('Couleur logique de nuance invalide à l’index ' + index);
      }
      return { rgb: rgb.slice(), color };
    });
  }

  function prepare(source, inputPalette, inputNuances, options = {}) {
    validateSource(source);
    let palette = Palette.clone(inputPalette || Palette.DEFAULT);
    const nuances = normalizeNuances(inputNuances, palette);
    const maximum = Math.max(1, Math.min(Palette.MAX_COLORS, options.maxColors || Palette.MAX_COLORS));
    const dominant = dominantTints(source, options.maxTints || MAX_NUANCES);
    const families = [], nuanceIds = [];
    const usedNuances = new Set();
    let added = 0, nuancesAdded = 0, truncated = dominant.truncated;

    function useNuance(index) {
      if (!usedNuances.has(index)) {
        usedNuances.add(index);
        const entry = nuances[index];
        nuanceIds.push({ color: entry.color, shade: index + 1, rgb: entry.rgb.slice() });
      }
    }

    for (const rgb of dominant.tints) {
      let bestId = 1, bestDistance = Infinity;
      for (let id = 1; id < palette.length; id++) {
        const distance = familyDistance(rgb, palette[id].rgb);
        if (distance < bestDistance) { bestDistance = distance; bestId = id; }
      }
      if (bestDistance > (options.familyThreshold || FAMILY_THRESHOLD)) {
        if (palette.length - 1 >= maximum) {
          truncated = true;
        } else {
          const result = Palette.addCustomColor(palette, rgb, 'Emoji ' + Palette.rgbToHex(rgb));
          palette = result.palette;
          bestId = result.id;
          if (result.added) added++;
        }
      }
      if (!families.some((family) => family.color === bestId)) {
        families.push({ color: bestId, rgb: palette[bestId].rgb.slice() });
      }

      let nearest = -1, nearestDistance = Infinity;
      for (let i = 0; i < nuances.length; i++) {
        if (nuances[i].color !== bestId) continue;
        const distance = colorDistance(rgb, nuances[i].rgb);
        if (distance < nearestDistance) { nearest = i; nearestDistance = distance; }
      }
      if (nearest >= 0 && nearestDistance < 120) {
        useNuance(nearest);
        continue;
      }
      if (nuances.length >= MAX_NUANCES) {
        truncated = true;
        if (nearest >= 0) useNuance(nearest);
        continue;
      }
      nuances.push({ rgb: rgb.slice(), color: bestId });
      nuancesAdded++;
      useNuance(nuances.length - 1);
    }
    return { palette, nuances, families, nuanceIds, added, nuancesAdded, truncated };
  }

  function dimensions(sourceW, sourceH, size, W = 120, H = 60) {
    if (!(sourceW > 0 && sourceH > 0 && size > 0 && W > 0 && H > 0)) {
      throw new Error('Dimensions emoji invalides');
    }
    const scale = Math.min(size / sourceW, size / sourceH, W / sourceW, H / sourceH);
    return {
      w: Math.max(1, Math.min(W, Math.round(sourceW * scale))),
      h: Math.max(1, Math.min(H, Math.round(sourceH * scale))),
    };
  }

  function placement(layer, W = 120, H = 60) {
    const size = dimensions(layer.source.w, layer.source.h, layer.size, W, H);
    return {
      x: Math.round(layer.cx - size.w / 2), y: Math.round(layer.cy - size.h / 2),
      w: size.w, h: size.h,
    };
  }

  function rasterize(source, size, families, nuanceIds, W = 120, H = 60) {
    validateSource(source);
    if (!Array.isArray(families) || !families.length) throw new Error('Familles emoji absentes');
    const dim = dimensions(source.w, source.h, size, W, H);
    const count = dim.w * dim.h;
    const cells = new Uint8Array(count), shades = new Uint8Array(count), mask = new Uint8Array(count);
    const familyLabs = families.map((family) => ({
      color: family.color, lab: oklab(family.rgb),
    }));
    let opaqueCount = 0;
    for (let y = 0; y < dim.h; y++) {
      for (let x = 0; x < dim.w; x++) {
        const rgba = sampleBilinear(source, (x + 0.5) * source.w / dim.w - 0.5,
          (y + 0.5) * source.h / dim.h - 0.5);
        if (rgba[3] < 128) continue;
        const rgb = [rgba[0], rgba[1], rgba[2]], lab = oklab(rgb);
        let family = familyLabs[0], bestDistance = Infinity;
        for (const candidate of familyLabs) {
          const distance = familyDistanceLab(lab, candidate.lab);
          if (distance < bestDistance) { bestDistance = distance; family = candidate; }
        }
        let shade = 0; bestDistance = Infinity;
        for (const nuance of nuanceIds || []) {
          if (nuance.color !== family.color) continue;
          const distance = colorDistance(rgb, nuance.rgb);
          if (distance < bestDistance) { bestDistance = distance; shade = nuance.shade; }
        }
        const index = y * dim.w + x;
        cells[index] = family.color; shades[index] = shade; mask[index] = 1; opaqueCount++;
      }
    }
    if (!opaqueCount) throw new Error('Aucun pixel opaque dans l’emoji');
    return { w: dim.w, h: dim.h, cells, shades, mask, opaqueCount };
  }

  function composite(baseCells, baseShades, layer, tile, W = 120, H = 60) {
    if (!baseCells || baseCells.length !== W * H || !baseShades || baseShades.length !== W * H) {
      throw new Error('Surface emoji incompatible');
    }
    const pos = layer.placement || placement(layer, W, H);
    const candidateCells = layer.smooth ? baseCells.slice() : baseCells;
    const candidateShades = layer.smooth ? baseShades.slice() : baseShades;
    const opaque = [];
    let opaqueCount = 0;
    for (let y = 0; y < tile.h; y++) {
      const dy = pos.y + y;
      if (dy < 0 || dy >= H) continue;
      for (let x = 0; x < tile.w; x++) {
        const dx = pos.x + x;
        if (dx < 0 || dx >= W) continue;
        const sourceIndex = y * tile.w + x;
        if (!tile.mask[sourceIndex]) continue;
        const index = dy * W + dx;
        candidateCells[index] = tile.cells[sourceIndex];
        candidateShades[index] = tile.shades[sourceIndex];
        opaque.push(index); opaqueCount++;
      }
    }
    if (layer.smooth && opaqueCount) {
      const smoothedCells = candidateCells.slice(), smoothedShades = candidateShades.slice();
      for (const index of opaque) {
        const x = index % W, y = Math.floor(index / W);
        const counts = new Uint16Array(256);
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const nx = x + ox, ny = y + oy;
            if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
            counts[candidateCells[ny * W + nx]]++;
          }
        }
        const current = candidateCells[index];
        let best = current, bestCount = counts[current];
        for (let color = 1; color < counts.length; color++) {
          if (counts[color] > bestCount) { best = color; bestCount = counts[color]; }
        }
        if (bestCount >= 5 && best !== current) {
          smoothedCells[index] = best;
          smoothedShades[index] = 0; // la nuance suit la nouvelle famille logique
        }
      }
      for (const index of opaque) {
        baseCells[index] = smoothedCells[index]; baseShades[index] = smoothedShades[index];
      }
    }
    return opaqueCount;
  }

  function convertImage(source, inputPalette, options = {}) {
    const W = options.W || 120, H = options.H || 60;
    const prepared = prepare(source, inputPalette, [], { maxColors: options.maxColors || 12 });
    const size = options.size || Math.max(W, H);
    const tile = rasterize(source, size, prepared.families, prepared.nuanceIds, W, H);
    const background = options.backgroundColor == null ? 6 : options.backgroundColor;
    if (!Number.isInteger(background) || background < 0 || background >= prepared.palette.length) {
      throw new Error('Couleur de fond d’image invalide');
    }
    const cells = new Uint8Array(W * H), shades = new Uint8Array(W * H);
    cells.fill(background);
    const layer = {
      source, size, cx: W / 2, cy: H / 2, smooth: options.smooth !== false,
      placement: { x: Math.floor((W - tile.w) / 2), y: Math.floor((H - tile.h) / 2) },
    };
    const opaqueCount = composite(cells, shades, layer, tile, W, H);
    return Object.assign({ cells, shades, tile, opaqueCount }, prepared);
  }

  function hitTest(layer, tile, x, y, W = 120, H = 60) {
    const pos = layer.placement || placement(layer, W, H);
    const lx = Math.floor(x - pos.x), ly = Math.floor(y - pos.y);
    return lx >= 0 && ly >= 0 && lx < tile.w && ly < tile.h && !!tile.mask[ly * tile.w + lx];
  }

  function bytesToBase64(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + 0x8000)));
    }
    return btoa(binary);
  }

  function base64ToBytes(text) {
    if (typeof text !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Error('Base64 invalide');
    const binary = atob(text), bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function encodeSource(source) {
    validateSource(source);
    const bytes = [];
    const pixels = source.w * source.h;
    let index = 0;
    while (index < pixels) {
      const o = index * 4;
      const r = source.data[o], g = source.data[o + 1], b = source.data[o + 2], a = source.data[o + 3];
      let count = 1;
      while (count < 255 && index + count < pixels) {
        const p = (index + count) * 4;
        if (source.data[p] !== r || source.data[p + 1] !== g || source.data[p + 2] !== b || source.data[p + 3] !== a) break;
        count++;
      }
      bytes.push(count, r, g, b, a); index += count;
    }
    return bytesToBase64(new Uint8Array(bytes));
  }

  function decodeSource(text, w, h) {
    if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0 || w > MAX_SOURCE || h > MAX_SOURCE) {
      throw new Error('Dimensions de source emoji invalides');
    }
    const bytes = base64ToBytes(text), data = new Uint8ClampedArray(w * h * 4);
    const pixels = w * h;
    let offset = 0, index = 0;
    while (index < pixels) {
      if (offset + 5 > bytes.length) throw new Error('Source emoji RLE incomplète');
      const count = bytes[offset], r = bytes[offset + 1], g = bytes[offset + 2], b = bytes[offset + 3], a = bytes[offset + 4];
      offset += 5;
      if (!count || index + count > pixels) throw new Error('Run de source emoji invalide');
      for (let i = 0; i < count; i++, index++) data.set([r, g, b, a], index * 4);
    }
    if (offset !== bytes.length) throw new Error('Source emoji RLE excédentaire');
    return { w, h, data };
  }

  function encodeChanges(changes) {
    const bytes = new Uint8Array(changes.length * 4);
    changes.forEach((change, i) => {
      if (!Number.isInteger(change.index) || change.index < 0 || change.index > 65535 ||
          !Number.isInteger(change.color) || change.color < 0 || change.color > 255 ||
          !Number.isInteger(change.shade) || change.shade < 0 || change.shade > 255) {
        throw new Error('Modification de calque invalide');
      }
      const o = i * 4;
      bytes[o] = change.index & 255; bytes[o + 1] = change.index >> 8;
      bytes[o + 2] = change.color; bytes[o + 3] = change.shade;
    });
    return bytesToBase64(bytes);
  }

  function decodeChanges(text, cellCount) {
    const bytes = base64ToBytes(text);
    if (bytes.length % 4) throw new Error('Calque RLE invalide');
    const changes = [];
    let previous = -1;
    for (let o = 0; o < bytes.length; o += 4) {
      const index = bytes[o] | (bytes[o + 1] << 8);
      if (index <= previous || index >= cellCount) throw new Error('Index de calque invalide');
      changes.push({ index, color: bytes[o + 2], shade: bytes[o + 3] });
      previous = index;
    }
    return changes;
  }

  const api = {
    MAX_SOURCE, MAX_NUANCES, FAMILY_THRESHOLD, ACHROMATIC_CHROMA,
    colorDistance, oklab, familyDistance, cropSource, resizeSource, dominantTints,
    normalizeNuances, prepare, dimensions, placement, rasterize, composite, convertImage, hitTest,
    encodeSource, decodeSource, encodeChanges, decodeChanges,
  };
  global.SandyEmoji = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
