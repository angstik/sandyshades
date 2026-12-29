// Interface de l'éditeur. Les emojis sont des calques modifiables ; les traits
// sont des changements parcimonieux ordonnés pour permettre leur recomposition.
(function (global) {
  'use strict';

  const Core = global.SandyEditor;
  const Codec = global.SandyMapCodec;
  const Cleaner = global.SandyCleaner;
  const GameApi = global.SandyGame;
  const Emoji = global.SandyEmoji;
  const STORAGE_KEY = 'sandyshades.editor.v1';
  const SCALE = 5;
  const TOOLS = ['brush', 'geometry', 'emoji', 'eraser'];

  let el = null;
  let buffer = null, bufferCtx = null, image = null;
  let cells = Core.createBlackCells();
  let shades = new Uint8Array(Core.W * Core.H);
  let palette = Core.clonePalette();
  let nuances = [];
  let layers = [];
  let color = 1, brush = 4, tool = 'brush', emojiSize = 28;
  let selectedEmojiId = null, nextEmojiId = 1;
  let undoStack = [], redoStack = [], stroke = null, emojiSliderBefore = null;
  let callbacks = {};
  let targetWorker = null, targetRequest = 0, targetPending = false;
  let storageWarning = false, draftWarning = '', proposedNameValue = '';

  function rgb(values) { return `rgb(${values[0]},${values[1]},${values[2]})`; }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function cloneNuances(input) { return input.map((entry) => ({ rgb: entry.rgb.slice(), color: entry.color })); }
  function sameArray(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  function snapshot(includeUi = false) {
    const state = {
      cells: cells.slice(), shades: shades.slice(), palette: Core.clonePalette(palette),
      nuances: cloneNuances(nuances), layers: layers.slice(), selectedEmojiId, nextEmojiId,
    };
    if (includeUi) state.ui = {
      color, brush, tool, emojiSize, proposedNameValue,
      name: el ? el.name.value : '', smooth: el ? el.smooth.checked : true,
    };
    return state;
  }
  function restore(state) {
    cells = state.cells.slice(); shades = state.shades.slice();
    palette = Core.clonePalette(state.palette); nuances = cloneNuances(state.nuances);
    layers = state.layers.slice(); selectedEmojiId = state.selectedEmojiId;
    nextEmojiId = state.nextEmojiId;
    if (!palette[color]) color = 1;
    if (selectedEmojiId && !emojiById(selectedEmojiId)) selectedEmojiId = null;
    // Seul un import capture son interface : une annulation de tracé ne doit pas
    // effacer un renommage ou un réglage saisi après le début du geste.
    if (state.ui) {
      color = state.ui.color; brush = state.ui.brush; tool = state.ui.tool; emojiSize = state.ui.emojiSize;
      proposedNameValue = state.ui.proposedNameValue || '';
      if (!palette[color]) color = 1;
      if (!TOOLS.includes(tool)) tool = 'brush';
      if (el) {
        el.name.value = state.ui.name || '';
        el.brush.value = String(brush); el.brushOutput.textContent = String(brush);
        el.emojiSize.value = String(emojiSize); el.emojiSizeOutput.textContent = String(emojiSize);
        el.smooth.checked = state.ui.smooth !== false;
      }
    }
  }
  function emojiById(id) { return layers.find((layer) => layer.type === 'emoji' && layer.id === id) || null; }
  function selectedEmoji() { return selectedEmojiId == null ? null : emojiById(selectedEmojiId); }

  function setStatus(message, error = false) {
    if (!el) return;
    el.status.textContent = message;
    el.status.classList.toggle('error', !!error);
  }

  function updateToolButtons() {
    if (!el) return;
    const buttons = { brush: el.brushTool, geometry: el.geometryTool, emoji: el.emojiTool, eraser: el.eraserTool };
    for (const name of TOOLS) {
      const active = tool === name, button = buttons[name];
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('active', active);
    }
    el.canvas.style.cursor = tool === 'emoji' ? 'move' : 'crosshair';
  }

  function updatePalette() {
    if (!el) return;
    for (let c = 1; c <= 6; c++) {
      const button = el.colors[c];
      button.setAttribute('aria-pressed', String(c === color));
      button.classList.toggle('active', c === color);
    }
    for (const id of Object.keys(el.customButtons)) {
      const button = el.customButtons[id];
      button.setAttribute('aria-pressed', String(Number(id) === color));
      button.classList.toggle('active', Number(id) === color);
    }
    const full = palette.length - 1 >= Core.MAX_COLORS;
    el.colorAdd.title = full && color > 6
      ? 'Remplacer la couleur personnelle sélectionnée avec le sélecteur natif'
      : full ? '12 couleurs logiques maximum : sélectionne une couleur personnelle à remplacer'
        : 'Ajouter une couleur logique avec le sélecteur natif';
  }

  function rebuildPalette() {
    if (!el) return;
    el.customColors.innerHTML = '';
    el.customButtons = {};
    for (let id = 7; id < palette.length; id++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'editor-color editor-color-custom';
      button.title = palette[id].name + ' · ' + Core.Palette.rgbToHex(palette[id].rgb);
      button.setAttribute('aria-label', 'Couleur logique personnalisée ' + palette[id].name);
      button.setAttribute('aria-pressed', 'false');
      const swatch = document.createElement('span');
      swatch.style.background = rgb(palette[id].rgb);
      button.appendChild(swatch);
      button.addEventListener('click', () => {
        color = id; if (tool === 'eraser') tool = 'brush';
        updatePalette(); updateToolButtons(); saveDraft();
      });
      el.customColors.appendChild(button);
      el.customButtons[id] = button;
    }
    updatePalette();
  }

  function updateHistoryButtons() {
    if (!el) return;
    el.undo.disabled = targetPending || !!stroke || !!emojiSliderBefore || undoStack.length === 0;
    el.redo.disabled = targetPending || !!stroke || !!emojiSliderBefore || redoStack.length === 0;
    el.newButton.disabled = targetPending;
    el.importButton.disabled = targetPending;
    el.emojiInsert.disabled = targetPending;
    el.emoji.disabled = targetPending;
    el.emojiSize.disabled = targetPending;
    el.colorAdd.disabled = targetPending;
    el.colorInput.disabled = targetPending;
    for (const name of TOOLS) {
      const button = name === 'brush' ? el.brushTool : name === 'geometry' ? el.geometryTool : name === 'emoji' ? el.emojiTool : el.eraserTool;
      button.disabled = targetPending;
    }
    for (let c = 1; c <= 6; c++) el.colors[c].disabled = targetPending;
    for (const id of Object.keys(el.customButtons)) el.customButtons[id].disabled = targetPending;
  }

  function updatePlayButton() {
    if (!el) return;
    const compact = landscapeMode();
    el.play.textContent = targetPending ? (compact ? 'Annuler' : 'Annuler le calcul') :
      compact ? '▶ Jouer' : '▶ Enregistrer et jouer';
    el.play.setAttribute('aria-pressed', String(targetPending));
    el.play.setAttribute('aria-label', targetPending ? 'Annuler le calcul de la cible' :
      'Valider la cible, enregistrer dans Mes niveaux et jouer');
    updateHistoryButtons();
  }

  function syncEmojiControls() {
    if (!el) return;
    const selected = tool === 'emoji' ? selectedEmoji() : null;
    if (selected) emojiSize = clamp(Math.round(selected.size), 6, 60);
    el.emojiSize.value = String(emojiSize);
    el.emojiSizeOutput.textContent = String(emojiSize);
    el.emojiSize.setAttribute('aria-label', selected ? 'Taille de l’emoji sélectionné en grains' : 'Taille du prochain emoji en grains');
  }

  function tileFor(layer) {
    if (!layer.cache) layer.cache = new Map();
    const key = String(layer.size);
    if (!layer.cache.has(key)) {
      layer.cache.set(key, Emoji.rasterize(layer.source, layer.size, layer.families, layer.nuanceIds, Core.W, Core.H));
    }
    return layer.cache.get(key);
  }

  function validateComposite(candidateCells, candidateShades) {
    for (let i = 0; i < candidateCells.length; i++) {
      const colorId = candidateCells[i], shade = candidateShades[i];
      if (!Number.isInteger(colorId) || colorId < 0 || colorId >= palette.length ||
          !Number.isInteger(shade) || shade < 0 || shade > nuances.length) {
        throw new Error('Calque incompatible avec la palette ou les nuances');
      }
      if (shade && (!colorId || nuances[shade - 1].color !== colorId)) {
        throw new Error('Nuance associée à une autre couleur logique');
      }
    }
  }

  function recompose() {
    const nextCells = Core.createBlackCells(), nextShades = new Uint8Array(Core.W * Core.H);
    for (const layer of layers) {
      if (layer.type === 'base') {
        nextCells.set(layer.cells); nextShades.set(layer.shades);
      } else if (layer.type === 'raster') {
        for (const change of layer.changes) {
          nextCells[change.index] = change.color; nextShades[change.index] = change.shade;
        }
      } else if (layer.type === 'emoji') {
        Emoji.composite(nextCells, nextShades, layer, tileFor(layer), Core.W, Core.H);
      } else throw new Error('Type de calque inconnu');
    }
    validateComposite(nextCells, nextShades);
    cells = nextCells; shades = nextShades;
  }

  function render() {
    if (!el) return;
    const data = image.data;
    for (let i = 0; i < cells.length; i++) {
      const c = palette[cells[i]] || palette[6];
      const nuance = shades[i] > 0 ? nuances[shades[i] - 1] : null;
      const tint = nuance && nuance.color === cells[i] ? nuance.rgb : c.rgb;
      const o = i * 4;
      data[o] = tint[0]; data[o + 1] = tint[1]; data[o + 2] = tint[2]; data[o + 3] = 255;
    }
    bufferCtx.putImageData(image, 0, 0);
    const ctx = el.canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, el.canvas.width, el.canvas.height);
    ctx.drawImage(buffer, 0, 0, el.canvas.width, el.canvas.height);
    if (tool === 'geometry' && stroke && stroke.points && stroke.points.length) {
      ctx.save();
      ctx.scale(el.canvas.width / Core.W, el.canvas.height / Core.H);
      ctx.strokeStyle = rgb(palette[color].rgb);
      ctx.lineWidth = brush;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      stroke.points.forEach((p, i) => { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
      ctx.stroke();
      ctx.restore();
    }
    const selected = tool === 'emoji' ? selectedEmoji() : null;
    if (selected) {
      const tile = tileFor(selected), pos = Emoji.placement(selected, Core.W, Core.H);
      ctx.save();
      ctx.scale(el.canvas.width / Core.W, el.canvas.height / Core.H);
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1;
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(pos.x + 0.5, pos.y + 0.5, Math.max(0, pos.w - 1), Math.max(0, pos.h - 1));
      ctx.restore();
    }
    const counts = Codec.countColors(cells);
    const present = counts.slice(1).filter((count) => count > 0).length;
    el.counts.textContent = (cells.length - (counts[0] || 0)) + ' grains · ' + present + ' couleur' + (present > 1 ? 's' : '') +
      (nuances.length ? ' · ' + nuances.length + ' nuance' + (nuances.length > 1 ? 's' : '') : '');
    updateHistoryButtons();
  }

  function serializeLayer(layer) {
    if (layer.type === 'base') {
      return { type: 'base', cells: Codec.encodeNumericCells(layer.cells, Core.W, Core.H),
        shades: Codec.encodeNumericCells(layer.shades, Core.W, Core.H) };
    }
    if (layer.type === 'raster') return { type: 'raster', changes: Emoji.encodeChanges(layer.changes) };
    if (layer.type === 'emoji') {
      return {
        type: 'emoji', id: layer.id, text: layer.text, size: layer.size, cx: layer.cx, cy: layer.cy,
        smooth: !!layer.smooth, truncated: !!layer.truncated,
        source: { w: layer.source.w, h: layer.source.h, data: Emoji.encodeSource(layer.source) },
        families: layer.families.map((family) => ({ color: family.color, rgb: family.rgb.slice() })),
        nuanceIds: layer.nuanceIds.map((entry) => ({ color: entry.color, shade: entry.shade, rgb: entry.rgb.slice() })),
      };
    }
    throw new Error('Calque impossible à sérialiser');
  }

  function deserializeLayer(data) {
    if (!data || typeof data !== 'object') throw new Error('Calque invalide');
    if (data.type === 'base') {
      return { type: 'base',
        cells: Codec.decodeNumericCells(data.cells, Core.W, Core.H, palette.length - 1),
        shades: Codec.decodeNumericCells(data.shades, Core.W, Core.H, nuances.length) };
    }
    if (data.type === 'raster') {
      return { type: 'raster', changes: Emoji.decodeChanges(data.changes, Core.W * Core.H) };
    }
    if (data.type !== 'emoji') throw new Error('Type de calque inconnu');
    if (!Number.isInteger(data.id) || data.id <= 0) throw new Error('Identifiant emoji invalide');
    const source = Emoji.decodeSource(data.source && data.source.data, data.source && data.source.w, data.source && data.source.h);
    if (!Array.isArray(data.families) || !data.families.length || !Array.isArray(data.nuanceIds)) {
      throw new Error('Correspondances emoji absentes');
    }
    const families = data.families.map((family) => {
      if (!family || !Number.isInteger(family.color) || family.color <= 0 || family.color >= palette.length ||
          !Core.Palette.validRgb(family.rgb)) throw new Error('Famille emoji invalide');
      return { color: family.color, rgb: family.rgb.slice() };
    });
    const nuanceIds = data.nuanceIds.map((entry) => {
      if (!entry || !Number.isInteger(entry.shade) || entry.shade <= 0 || entry.shade > nuances.length) {
        throw new Error('Nuance emoji invalide');
      }
      const globalEntry = nuances[entry.shade - 1];
      if (entry.color !== globalEntry.color || !Core.Palette.sameRgb(entry.rgb, globalEntry.rgb)) {
        throw new Error('Nuance emoji incohérente avec le brouillon');
      }
      return { color: entry.color, shade: entry.shade, rgb: entry.rgb.slice() };
    });
    return {
      type: 'emoji', id: data.id, text: String(data.text || 'Emoji').slice(0, 16),
      size: clamp(Math.round(Number(data.size) || 28), 6, 60), cx: clamp(Number(data.cx) || 0, 0, Core.W),
      cy: clamp(Number(data.cy) || 0, 0, Core.H), smooth: data.smooth !== false,
      truncated: !!data.truncated, source, families, nuanceIds, cache: new Map(),
    };
  }

  function saveDraft() {
    if (!el) return;
    const editable = nuances.length > 0 || layers.some((layer) => layer.type === 'emoji');
    const data = {
      version: editable ? 3 : 2, name: el.name.value, color, brush,
      geometry: tool === 'geometry', tool, emojiSize,
      smooth: el.smooth.checked, palette: Core.serializePalette(palette),
      cells: Codec.encodeNumericCells(cells, Core.W, Core.H),
    };
    if (editable) {
      data.nuances = cloneNuances(nuances);
      data.shades = Codec.encodeNumericCells(shades, Core.W, Core.H);
      data.layers = layers.map(serializeLayer);
      data.selectedEmojiId = selectedEmojiId;
      data.nextEmojiId = nextEmojiId;
    }
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      if (!storageWarning) {
        storageWarning = true;
        setStatus('Stockage local indisponible ou plein : le brouillon reste en mémoire pour cette session.', true);
      }
    }
  }

  function loadDraft() {
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data || ![1, 2, 3].includes(data.version)) throw new Error('version');
      if (data.version === 1) {
        cells = Codec.decodeCells(data.cells, Core.W, Core.H);
        palette = Core.clonePalette(); shades = new Uint8Array(Core.W * Core.H); nuances = [];
      } else if (data.version === 2) {
        palette = Core.clonePalette(data.palette);
        cells = Codec.decodeNumericCells(data.cells, Core.W, Core.H, palette.length - 1);
        shades = new Uint8Array(Core.W * Core.H); nuances = [];
      } else {
        palette = Core.clonePalette(data.palette);
        nuances = Emoji.normalizeNuances(data.nuances, palette);
        layers = Array.isArray(data.layers) ? data.layers.map(deserializeLayer) : [];
        recompose();
        const savedCells = Codec.decodeNumericCells(data.cells, Core.W, Core.H, palette.length - 1);
        const savedShades = Codec.decodeNumericCells(data.shades, Core.W, Core.H, nuances.length);
        if (!sameArray(cells, savedCells) || !sameArray(shades, savedShades)) {
          throw new Error('Les calques ne correspondent pas à la surface sauvegardée');
        }
        selectedEmojiId = Number.isInteger(data.selectedEmojiId) ? data.selectedEmojiId : null;
        nextEmojiId = Math.max(1, Number(data.nextEmojiId) || 1);
      }
      if (data.version !== 3) {
        layers = [{ type: 'base', cells: cells.slice(), shades: shades.slice() }];
        selectedEmojiId = null; nextEmojiId = 1;
      }
      color = Number.isInteger(data.color) && palette[data.color] ? data.color : 1;
      brush = Number.isInteger(data.brush) ? clamp(data.brush, 1, 24) : 4;
      emojiSize = Number.isInteger(data.emojiSize) ? clamp(data.emojiSize, 6, 60) : 28;
      tool = TOOLS.includes(data.tool) ? data.tool : data.geometry ? 'geometry' : 'brush';
      if (selectedEmojiId && !emojiById(selectedEmojiId)) selectedEmojiId = null;
      for (const layer of layers) if (layer.type === 'emoji') nextEmojiId = Math.max(nextEmojiId, layer.id + 1);
      el.name.value = typeof data.name === 'string' ? data.name.slice(0, 40) : 'Niveau personnalisé';
      el.brush.value = String(brush); el.brushOutput.textContent = String(brush);
      el.emojiSize.value = String(emojiSize); el.emojiSizeOutput.textContent = String(emojiSize);
      el.smooth.checked = data.smooth !== false;
      validateComposite(cells, shades);
    } catch (e) {
      cells = Core.createBlackCells(); shades = new Uint8Array(Core.W * Core.H);
      palette = Core.clonePalette(); nuances = []; layers = []; selectedEmojiId = null; nextEmojiId = 1;
      color = 1; brush = 4; emojiSize = 28; tool = 'brush';
      if (el) {
        el.brush.value = '4'; el.brushOutput.textContent = '4';
        el.emojiSize.value = '28'; el.emojiSizeOutput.textContent = '28';
      }
      draftWarning = 'Le brouillon local est illisible ; une surface noire neuve a été ouverte.';
    }
  }

  function difference(before) {
    const changes = [];
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === before.cells[i] && shades[i] === before.shades[i]) continue;
      changes.push({ index: i, color: cells[i], shade: shades[i] });
    }
    return changes;
  }

  function commit(before, changed, layer = null) {
    if (!changed) return false;
    if (layer) layers.push(layer);
    undoStack.push(before);
    if (undoStack.length > 40) undoStack.shift();
    redoStack = [];
    saveDraft(); render();
    return true;
  }

  function undo() {
    if (targetPending || stroke || emojiSliderBefore || !undoStack.length) return;
    const state = undoStack[undoStack.length - 1];
    redoStack.push(snapshot(!!state.ui));
    restore(undoStack.pop());
    rebuildPalette(); syncEmojiControls(); updateToolButtons(); saveDraft(); render();
    setStatus('Dernière modification annulée.');
  }

  function redo() {
    if (targetPending || stroke || emojiSliderBefore || !redoStack.length) return;
    const state = redoStack[redoStack.length - 1];
    undoStack.push(snapshot(!!state.ui));
    restore(redoStack.pop());
    rebuildPalette(); syncEmojiControls(); updateToolButtons(); saveDraft(); render();
    setStatus('Modification rétablie.');
  }

  function canvasPos(ev, clampToCanvas = true) {
    const rect = el.canvas.getBoundingClientRect();
    const x = (ev.clientX - rect.left) * Core.W / rect.width;
    const y = (ev.clientY - rect.top) * Core.H / rect.height;
    return clampToCanvas ? [clamp(x, 0, Core.W), clamp(y, 0, Core.H)] : [x, y];
  }

  function addPoint(pos) {
    const points = stroke.points;
    const previous = points[points.length - 1];
    if (!previous || Math.hypot(pos[0] - previous[0], pos[1] - previous[1]) >= 0.35) points.push(pos);
  }

  function paintFlatStroke(points, paintColor, width) {
    const mask = new Uint8Array(Core.W * Core.H);
    Core.paintStroke(mask, points, 1, width);
    let changed = 0;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || (cells[i] === paintColor && shades[i] === 0)) continue;
      cells[i] = paintColor; shades[i] = 0; changed++;
    }
    return changed;
  }

  function applyGeometryFlat(points, paintColor, width) {
    const mask = new Uint8Array(Core.W * Core.H);
    const result = Core.applyGeometryStroke(mask, points, 1, width);
    let changed = 0;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || (cells[i] === paintColor && shades[i] === 0)) continue;
      cells[i] = paintColor; shades[i] = 0; changed++;
    }
    result.changed = changed;
    return result;
  }

  function hitEmoji(pos) {
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i];
      if (layer.type === 'emoji' && Emoji.hitTest(layer, tileFor(layer), pos[0], pos[1], Core.W, Core.H)) return layer;
    }
    return null;
  }

  function selectEmoji(id) {
    selectedEmojiId = id;
    syncEmojiControls(); saveDraft(); updateHistoryButtons();
  }

  function transformEmoji(id, patch) {
    layers = layers.map((layer) => {
      if (layer.type !== 'emoji' || layer.id !== id) return layer;
      const next = Object.assign({}, layer, patch);
      next.size = clamp(Math.round(next.size), 6, 60);
      next.cx = clamp(next.cx, 0, Core.W); next.cy = clamp(next.cy, 0, Core.H);
      next.cache = layer.cache;
      return next;
    });
    recompose();
  }

  function emojiPointerDown(ev, pos) {
    const hit = hitEmoji(pos);
    const layer = hit || selectedEmoji();
    if (!layer) {
      setStatus('Touche un emoji pour le sélectionner, ou insères-en un nouveau.', true);
      return;
    }
    if (hit && hit.id !== selectedEmojiId) selectEmoji(hit.id);
    const current = emojiById(layer.id);
    stroke = {
      type: 'emoji', id: ev.pointerId, emojiId: current.id, before: snapshot(),
      start: pos, offset: hit ? [current.cx - pos[0], current.cy - pos[1]] : [0, 0],
      centerOnPointer: !hit, moved: false,
    };
    el.canvas.setPointerCapture(ev.pointerId);
    if (!hit) {
      transformEmoji(current.id, { cx: pos[0], cy: pos[1] });
      render();
    }
    ev.preventDefault();
  }

  function moveEmojiStroke(ev) {
    const pos = canvasPos(ev, false), current = stroke;
    const layer = emojiById(current.emojiId);
    if (!layer) return;
    if (Math.hypot(pos[0] - current.start[0], pos[1] - current.start[1]) >= 0.35) current.moved = true;
    transformEmoji(current.emojiId, {
      cx: clamp(pos[0] + current.offset[0], 0, Core.W),
      cy: clamp(pos[1] + current.offset[1], 0, Core.H),
    });
    render(); ev.preventDefault();
  }

  function pointerDown(ev) {
    if (targetPending || stroke || ev.isPrimary === false || (ev.button != null && ev.button !== 0)) return;
    const pos = canvasPos(ev);
    if (tool === 'emoji') { emojiPointerDown(ev, pos); return; }
    stroke = { type: tool, id: ev.pointerId, points: [pos], before: snapshot(), changed: 0 };
    el.canvas.setPointerCapture(ev.pointerId);
    if (tool === 'brush' || tool === 'eraser') {
      stroke.changed = paintFlatStroke(stroke.points, tool === 'eraser' ? 6 : color, brush);
    }
    render(); ev.preventDefault();
  }

  function pointerMove(ev) {
    if (!stroke || ev.pointerId !== stroke.id || targetPending) return;
    if (stroke.type === 'emoji') { moveEmojiStroke(ev); return; }
    const pos = canvasPos(ev);
    const previous = stroke.points[stroke.points.length - 1];
    if (previous && Math.hypot(pos[0] - previous[0], pos[1] - previous[1]) < 0.35) return;
    if (stroke.type === 'brush' || stroke.type === 'eraser') {
      stroke.changed += paintFlatStroke([previous, pos], stroke.type === 'eraser' ? 6 : color, brush);
    }
    addPoint(pos); render(); ev.preventDefault();
  }

  function pointerUp(ev) {
    if (!stroke || ev.pointerId !== stroke.id) return;
    const current = stroke;
    if (current.type === 'emoji') {
      const pos = canvasPos(ev, false);
      if (current.centerOnPointer || current.moved) {
        transformEmoji(current.emojiId, {
          cx: clamp(pos[0] + current.offset[0], 0, Core.W),
          cy: clamp(pos[1] + current.offset[1], 0, Core.H),
        });
      }
      stroke = null;
      const changed = difference(current.before).length;
      commit(current.before, changed);
      const layer = emojiById(current.emojiId);
      if (layer) {
        const outside = layer.cx === 0 || layer.cy === 0 || layer.cx === Core.W || layer.cy === Core.H;
        const action = !current.centerOnPointer && !current.moved ? 'sélectionné' : current.moved ? 'déplacé' : 'centré';
        setStatus('Emoji ' + action + ' en ' + Math.round(layer.cx) + ' × ' + Math.round(layer.cy) +
          ' grains, taille ' + layer.size + '.' + (outside ? ' Une partie dépasse du canvas.' : ''));
      }
      try { el.canvas.releasePointerCapture(ev.pointerId); } catch (e) { /* déjà libéré */ }
      ev.preventDefault(); return;
    }
    const finalPos = canvasPos(ev);
    if (current.type === 'brush' || current.type === 'eraser') {
      const previous = current.points[current.points.length - 1];
      if (previous) current.changed += paintFlatStroke([previous, finalPos], current.type === 'eraser' ? 6 : color, brush);
    }
    addPoint(finalPos); stroke = null;
    let geometryResult = null;
    if (current.type === 'geometry') geometryResult = applyGeometryFlat(current.points, color, brush);
    if (geometryResult) current.changed = geometryResult.changed;
    const changes = difference(current.before);
    commit(current.before, changes.length, changes.length ? { type: 'raster', changes } : null);
    if (geometryResult) {
      const score = geometryResult.score ? ' (' + Math.round(geometryResult.score * 100) + ' % de resemblance)' : '';
      const labels = { cercle: 'Cercle régularisé', ellipse: 'Ellipse régularisée', rectangle: 'Rectangle régularisé',
        triangle: 'Triangle régularisé', lissé: 'Tracé ouvert lissé', libre: 'Forme non reconnue, tracé fermé lissé' };
      setStatus((labels[geometryResult.kind] || 'Tracé appliqué') + score + '.', geometryResult.kind === 'libre');
    } else {
      setStatus(current.type === 'eraser' ? 'Gomme de ' + brush + ' grain' + (brush > 1 ? 's' : '') + ' : noir appliqué.' :
        'Trait de ' + brush + ' grain' + (brush > 1 ? 's' : '') + ' appliqué.');
    }
    render();
    try { el.canvas.releasePointerCapture(ev.pointerId); } catch (e) { /* déjà libéré */ }
    ev.preventDefault();
  }

  function pointerCancel(ev) {
    if (!stroke || ev.pointerId !== stroke.id) return;
    restore(stroke.before); stroke = null;
    rebuildPalette(); syncEmojiControls(); updateToolButtons(); render();
    setStatus('Geste annulé, aucune modification conservée.');
  }

  function proposeName() {
    if (!el) return 'Niveau personnalisé';
    const current = el.name.value.trim();
    if (current && current !== 'Niveau personnalisé' && current !== proposedNameValue) return current;
    let suggestion = 'Niveau personnalisé';
    if (typeof callbacks.suggestName === 'function') {
      try { suggestion = String(callbacks.suggestName() || suggestion).slice(0, 40); } catch (e) { /* nom par défaut */ }
    }
    el.name.value = suggestion; proposedNameValue = suggestion;
    return suggestion;
  }

  function newDraft() {
    if (targetPending || stroke) return;
    const nonBlack = cells.some((value) => value !== 6) || palette.length > 7 || nuances.length > 0;
    if (nonBlack && typeof global.confirm === 'function' &&
        !global.confirm('Remplacer le dessin actuel par une surface noire ? Tu pourras annuler ensuite.')) return;
    const before = snapshot();
    cells = Core.createBlackCells(); shades = new Uint8Array(Core.W * Core.H);
    palette = Core.clonePalette(); nuances = []; layers = [];
    color = 1; selectedEmojiId = null; nextEmojiId = 1;
    el.name.value = 'Niveau personnalisé'; proposedNameValue = '';
    proposeName(); rebuildPalette(); syncEmojiControls();
    commit(before, 1);
    setStatus('Nouvelle surface noire. La gomme et le noir de la palette effacent en peignant du noir.');
  }

  function chooseCustomColor(value) {
    if (targetPending || stroke) return;
    let rgbValue;
    try { rgbValue = Core.Palette.hexToRgb(value); }
    catch (e) { setStatus(e.message, true); return; }
    const existing = palette.findIndex((entry, id) => id > 0 && Core.Palette.sameRgb(entry.rgb, rgbValue));
    if (existing > 0) {
      color = existing; if (tool === 'eraser') tool = 'brush';
      updatePalette(); updateToolButtons(); saveDraft();
      setStatus('Couleur déjà présente dans la palette, sélectionnée.'); return;
    }
    const before = snapshot();
    let changed = false;
    if (palette.length - 1 >= Core.MAX_COLORS) {
      if (color <= 6) {
        setStatus('12 couleurs maximum (couleurs logiques). Sélectionne une couleur personnelle à remplacer.', true); return;
      }
      palette = Core.Palette.replaceColor(palette, color, rgbValue);
      // Une replacement historique repeignait les grains de l'indice. Les
      // nuances explicites de cette couleur sont donc retirées et remappées.
      const kept = [], shadeRemap = new Map();
      nuances.forEach((entry, index) => {
        if (entry.color === color) return;
        shadeRemap.set(index + 1, kept.length + 1); kept.push(entry);
      });
      nuances = kept;
      const remapShade = (shade) => shade ? shadeRemap.get(shade) || 0 : 0;
      layers = layers.map((layer) => {
        if (layer.type === 'base') {
          const nextShades = new Uint8Array(layer.shades.length);
          for (let i = 0; i < layer.shades.length; i++) nextShades[i] = remapShade(layer.shades[i]);
          return { type: 'base', cells: layer.cells.slice(), shades: nextShades };
        }
        if (layer.type === 'raster') {
          return { type: 'raster', changes: layer.changes.map((change) =>
            ({ index: change.index, color: change.color, shade: remapShade(change.shade) })) };
        }
        if (layer.type === 'emoji') {
          return Object.assign({}, layer, {
            nuanceIds: layer.nuanceIds.filter((entry) => entry.color !== color).map((entry) =>
              ({ color: entry.color, shade: remapShade(entry.shade), rgb: entry.rgb.slice() })),
            cache: new Map(),
          });
        }
        return layer;
      });
      recompose();
      changed = true;
      setStatus('Couleur personnelle remplacée. Ses anciennes nuances sont retirées et ses grains reprennent la teinte unie.');
    } else {
      const result = Core.Palette.addCustomColor(palette, rgbValue);
      palette = result.palette; color = result.id; changed = result.added;
      setStatus('Couleur personnelle ajoutée à la palette logique (' + (palette.length - 1) + '/12).');
    }
    const changes = difference(before);
    rebuildPalette();
    // Les calques existants ont déjà été remappés, sans muter le snapshot
    // d'annulation. Ne pas ajouter une seconde copie des mêmes changements.
    commit(before, changed || changes.length);
  }

  function importFile(file) {
    if (!file || targetPending || stroke) return;
    if (file.size > 20 * 1024 * 1024) {
      setStatus('Image refusée : taille maximale de 20 Mo.', true); return;
    }
    setStatus('Conversion de l’image en cours…');
    const reader = new FileReader();
    reader.onerror = () => { setStatus('Impossible de lire ce fichier image.', true); el.file.value = ''; };
    reader.onload = () => {
      const imageFile = new Image();
      imageFile.onerror = () => { setStatus('Format image non pris en charge par ce navigateur.', true); el.file.value = ''; };
      imageFile.onload = () => {
        let before = null, previousName = el.name.value, previousProposedName = proposedNameValue;
        let undoLength = 0, redoBackup = [];
        try {
          const rect = Core.containRect(imageFile.naturalWidth, imageFile.naturalHeight);
          const source = document.createElement('canvas');
          source.width = Core.W; source.height = Core.H;
          const ctx = source.getContext('2d', { willReadFrequently: true });
          ctx.fillStyle = '#000'; ctx.fillRect(0, 0, Core.W, Core.H);
          ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(imageFile, rect.x, rect.y, rect.width, rect.height);
          const rgba = ctx.getImageData(0, 0, Core.W, Core.H).data;
          before = snapshot(true);
          undoLength = undoStack.length; redoBackup = redoStack.slice();
          // L’import remplace toute la scène : ne pas laisser d’anciennes couleurs
          // personnelles saturer la palette ou attirer les nouvelles familles.
          const converted = Emoji.convertImage({ w: Core.W, h: Core.H, data: rgba }, Core.clonePalette(), {
            smooth: el.smooth.checked, maxColors: Core.MAX_COLORS,
          });
          cells = converted.cells; shades = converted.shades;
          palette = converted.palette; nuances = converted.nuances;
          color = converted.families.length ? converted.families[0].color : 1;
          layers = [{ type: 'base', cells: cells.slice(), shades: shades.slice() }];
          selectedEmojiId = null;
          if (!el.name.value.trim() || el.name.value === 'Niveau personnalisé' || el.name.value === proposedNameValue) {
            el.name.value = (file.name || 'Image importée').replace(/\.[^.]+$/, '').slice(0, 40) || 'Image importée';
            proposedNameValue = '';
          }
          rebuildPalette(); syncEmojiControls(); updateToolButtons(); commit(before, 1);
          setStatus('Image convertie sans recadrage : ' + converted.families.length + ' couleur(s) logique(s) et ' +
            nuances.length + ' nuances RVB (' + converted.added + ' couleur(s) et ' + converted.nuancesAdded +
            ' nuance(s) ajoutée(s)), ' + (el.smooth.checked ? 'avec lissage' : 'sans lissage') +
            '. La scène précédente est remplacée et cet import est annulable.' +
            (converted.truncated ? ' Limites atteintes : certaines teintes ont été rapprochées.' : ''), converted.truncated);
        } catch (e) {
          if (before) {
            restore(before); el.name.value = previousName; proposedNameValue = previousProposedName;
            undoStack.length = undoLength; redoStack = redoBackup;
            rebuildPalette(); syncEmojiControls(); updateToolButtons(); saveDraft(); render();
          }
          setStatus('Conversion impossible : ' + (e && e.message ? e.message : String(e)) +
            (before ? '. État précédent restauré.' : '.'), true);
        } finally { el.file.value = ''; }
      };
      imageFile.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function insertEmoji() {
    if (targetPending || stroke) return;
    const text = el.emoji.value.trim();
    if (!text) { setStatus('Saisis un emoji avec le clavier de ton appareil.', true); return; }
    if (Array.from(text).length > 8) { setStatus('Limites l’insertion à huit caractères Unicode.', true); return; }
    let before = null, previousTool = tool, previousName = el.name.value;
    let previousProposedName = proposedNameValue, undoLength = 0, redoBackup = [];
    try {
      setStatus('Rendu et conversion de l’emoji…');
      const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 256;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, 256, 256);
      ctx.font = '180px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#000';
      ctx.fillText(text, 128, 128);
      const rgba = ctx.getImageData(0, 0, 256, 256).data;
      const cropped = Emoji.cropSource(rgba, 256, 256);
      const source = Emoji.resizeSource(cropped, Emoji.MAX_SOURCE);
      before = snapshot();
      undoLength = undoStack.length; redoBackup = redoStack.slice();
      const prepared = Emoji.prepare(source, palette, nuances, { maxColors: Core.MAX_COLORS });
      palette = prepared.palette; nuances = prepared.nuances;
      const layer = {
        type: 'emoji', id: nextEmojiId++, text, source, size: emojiSize,
        cx: Core.W / 2, cy: Core.H / 2, smooth: el.smooth.checked,
        families: prepared.families, nuanceIds: prepared.nuanceIds,
        truncated: prepared.truncated, cache: new Map(),
      };
      layers.push(layer); selectedEmojiId = layer.id; tool = 'emoji';
      recompose();
      if (!el.name.value.trim() || el.name.value === 'Niveau personnalisé' || el.name.value === proposedNameValue) {
        el.name.value = ('Emoji ' + text).slice(0, 40); proposedNameValue = '';
      }
      const pos = Emoji.placement(layer, Core.W, Core.H);
      rebuildPalette(); updateToolButtons(); syncEmojiControls();
      commit(before, 1);
      setStatus('Emoji centré sur ' + pos.w + ' × ' + pos.h + ' grains, ' + prepared.added +
        ' couleur(s) logique(s) et ' + prepared.nuancesAdded + ' nuance(s) ajoutée(s). ' +
        'Curseur : redimensionne. Canvas : touche une destination ou glisse. ' +
        (prepared.truncated ? ' Limite atteinte : certaines teintes ont été rapprochées.' : ''), prepared.truncated);
    } catch (e) {
      if (before) {
        restore(before); tool = previousTool;
        el.name.value = previousName; proposedNameValue = previousProposedName;
        undoStack.length = undoLength; redoStack = redoBackup;
        rebuildPalette(); updateToolButtons(); syncEmojiControls(); saveDraft(); render();
      }
      setStatus('Insertion impossible : ' + (e && e.message ? e.message : String(e)) +
        (before ? '. État précédent restauré.' : '.'), true);
    }
  }

  function finishEmojiSlider() {
    if (!emojiSliderBefore) return;
    const before = emojiSliderBefore; emojiSliderBefore = null;
    const changed = difference(before).length;
    commit(before, changed);
    const layer = selectedEmoji();
    if (layer) setStatus('Emoji redimensionné à ' + layer.size + ' grains maximum, autour de son centre.');
  }

  function solveLocally(def) {
    const previous = Object.assign({}, GameApi.PARAMS);
    Object.assign(GameApi.PARAMS, GameApi.DEFAULT_PARAMS);
    try { return Cleaner.solveLevel(def); } finally { Object.assign(GameApi.PARAMS, previous); }
  }

  function cancelTarget() {
    targetRequest++; targetPending = false;
    if (targetWorker) { targetWorker.terminate(); targetWorker = null; }
    updatePlayButton();
  }

  function finishTarget(request, def, result, error) {
    if (request !== targetRequest) return;
    targetPending = false;
    if (targetWorker) { targetWorker.terminate(); targetWorker = null; }
    updatePlayButton();
    if (error || !result || result.won !== true || result.remaining !== 0) {
      const remaining = result && Number.isFinite(result.remaining) ? ' Il reste ' + result.remaining + ' grains.' : '';
      setStatus('Cible non calculée : l’heuristique n’a pas validé ce niveau.' + remaining +
        ' Simplifie les régions ou modifie le dessin puis réessaie.', true); return;
    }
    if (!Number.isInteger(result.moveCount) || result.moveCount <= 0) {
      setStatus('Cible invalide retournée par le solveur. Aucune ouverture du niveau.', true); return;
    }
    def.targetMoves = result.moveCount;
    setStatus('Cible validée par rejeu strict : ' + result.moveCount + ' coups. Enregistrement dans Mes niveaux…');
    closeDialog();
    if (typeof callbacks.onPlay === 'function') callbacks.onPlay(def);
  }

  function play() {
    if (targetPending) { cancelTarget(); setStatus('Calcul de la cible annulé.'); return; }
    if (stroke) return;
    finishEmojiSlider();
    let def;
    try {
      proposeName();
      def = Core.buildLevel(el.name.value, cells, { palette, shades, nuances });
    } catch (e) { setStatus(e.message, true); return; }
    const request = ++targetRequest;
    targetPending = true; updatePlayButton(); saveDraft();
    setStatus('Calcul de la cible avec les réglages par défaut. Le rejeu strict doit terminer à zéro grain…');
    if (typeof Worker === 'undefined') {
      setTimeout(() => {
        if (request !== targetRequest) return;
        try { finishTarget(request, def, solveLocally(def), null); }
        catch (e) { finishTarget(request, def, null, e); }
      }, 30); return;
    }
    try {
      const worker = new Worker('js/cleaner-worker.js'); targetWorker = worker;
      worker.onmessage = (ev) => {
        const data = ev.data || {};
        finishTarget(request, def, data.ok ? data.result : null, data.ok ? null : new Error(data.error || 'worker'));
      };
      worker.onerror = (ev) => finishTarget(request, def, null, new Error(ev.message || 'worker'));
      worker.postMessage({ kind: 'target', levelDef: def, options: {} });
    } catch (e) {
      if (targetWorker) { targetWorker.terminate(); targetWorker = null; }
      setTimeout(() => {
        if (request !== targetRequest) return;
        try { finishTarget(request, def, solveLocally(def), null); }
        catch (error) { finishTarget(request, def, null, error); }
      }, 30);
    }
  }

  function landscapeMode() {
    return typeof global.matchMedia === 'function' &&
      global.matchMedia('(orientation: landscape) and (max-height: 540px)').matches;
  }

  function fitEditorCanvas() {
    if (!el) return;
    updatePlayButton();
    if (!landscapeMode()) { el.canvas.style.width = '100%'; el.canvas.style.height = 'auto'; return; }
    const rect = el.canvasWrap.getBoundingClientRect();
    const width = rect.width || el.canvasWrap.clientWidth;
    const height = rect.height || el.canvasWrap.clientHeight;
    if (!(width > 0 && height > 0)) return;
    const scale = Math.min(width / Core.W, height / Core.H);
    el.canvas.style.width = Math.max(1, Math.floor(Core.W * scale)) + 'px';
    el.canvas.style.height = Math.max(1, Math.floor(Core.H * scale)) + 'px';
  }

  function handleClose() {
    finishEmojiSlider();
    document.body.classList.remove('editor-open'); document.documentElement.classList.remove('editor-open');
    cancelTarget(); saveDraft();
    if (typeof callbacks.onClose === 'function') callbacks.onClose();
  }

  function closeDialog() {
    if (!el || !el.dialog.open) return;
    if (typeof el.dialog.close === 'function') el.dialog.close();
    else { el.dialog.removeAttribute('open'); handleClose(); }
  }

  function setTool(next) {
    if (targetPending || stroke || !TOOLS.includes(next)) return;
    finishEmojiSlider(); tool = next; updateToolButtons(); syncEmojiControls(); saveDraft(); render();
    const messages = {
      brush: 'Pinceau : dessine avec la couleur logique sélectionnée.',
      geometry: 'Géométrie : referme le tracé près de son départ. Les rectangles tolèrent mieux les arrondis et les côtés inégaux.',
      emoji: selectedEmoji() ? 'Emoji sélectionné : curseur pour la taille, toucher une destination pour le centrer, ou glisser pour le déplacer.' :
        'Mode Emoji : insère un glyphe ou touche un emoji existant pour le sélectionner.',
      eraser: 'Gomme : le pinceau applique du noir sans changer la couleur sélectionnée.',
    };
    setStatus(messages[next]);
  }

  function ensure() {
    if (el) return;
    const byId = (id) => document.getElementById(id);
    el = {
      dialog: byId('editor-dialog'), canvas: byId('editor-canvas'), canvasWrap: byId('editor-canvas-wrap'),
      name: byId('editor-name'), status: byId('editor-status'), counts: byId('editor-counts'),
      brush: byId('editor-brush'), brushOutput: byId('editor-brush-output'),
      brushTool: byId('editor-tool-brush'), geometryTool: byId('editor-tool-geometry'),
      emojiTool: byId('editor-tool-emoji'), eraserTool: byId('editor-tool-eraser'),
      smooth: byId('editor-smooth'), undo: byId('editor-undo'), redo: byId('editor-redo'),
      newButton: byId('editor-new'), importButton: byId('editor-import'), file: byId('editor-file'),
      play: byId('editor-play'), close: byId('editor-close'), colors: {}, customButtons: {},
      customColors: byId('editor-custom-colors'), colorAdd: byId('editor-color-add'), colorInput: byId('editor-color-input'),
      emoji: byId('editor-emoji'), emojiInsert: byId('editor-emoji-insert'),
      emojiSize: byId('editor-emoji-size'), emojiSizeOutput: byId('editor-emoji-size-output'),
    };
    for (let c = 1; c <= 6; c++) el.colors[c] = byId('editor-color-' + c);
    el.canvas.width = Core.W * SCALE; el.canvas.height = Core.H * SCALE;
    buffer = document.createElement('canvas'); buffer.width = Core.W; buffer.height = Core.H;
    bufferCtx = buffer.getContext('2d'); image = bufferCtx.createImageData(Core.W, Core.H);

    for (let c = 1; c <= 6; c++) {
      el.colors[c].addEventListener('click', () => {
        color = c; if (tool === 'eraser') tool = 'brush';
        updatePalette(); updateToolButtons(); saveDraft();
      });
    }
    el.colorAdd.addEventListener('click', () => {
      const preview = palette[color] || palette[1];
      el.colorInput.value = Core.Palette.rgbToHex(preview.rgb); el.colorInput.click();
    });
    el.colorInput.addEventListener('change', () => chooseCustomColor(el.colorInput.value));
    el.brushTool.addEventListener('click', () => setTool('brush'));
    el.geometryTool.addEventListener('click', () => setTool('geometry'));
    el.emojiTool.addEventListener('click', () => setTool('emoji'));
    el.eraserTool.addEventListener('click', () => setTool('eraser'));
    el.brush.addEventListener('input', () => {
      brush = clamp(parseInt(el.brush.value, 10) || 1, 1, 24);
      el.brushOutput.textContent = String(brush); saveDraft();
    });
    el.emojiSize.addEventListener('input', () => {
      emojiSize = clamp(parseInt(el.emojiSize.value, 10) || 28, 6, 60);
      el.emojiSizeOutput.textContent = String(emojiSize);
      const layer = tool === 'emoji' ? selectedEmoji() : null;
      if (layer) {
        if (!emojiSliderBefore) emojiSliderBefore = snapshot();
        transformEmoji(layer.id, { size: emojiSize }); render();
      }
      saveDraft(); updateHistoryButtons();
    });
    el.emojiSize.addEventListener('change', finishEmojiSlider);
    el.emojiInsert.addEventListener('click', insertEmoji);
    el.emoji.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return; ev.preventDefault(); insertEmoji();
    });
    el.smooth.addEventListener('change', saveDraft);
    el.name.addEventListener('input', () => { proposedNameValue = ''; saveDraft(); });
    el.undo.addEventListener('click', undo); el.redo.addEventListener('click', redo);
    el.newButton.addEventListener('click', newDraft);
    el.importButton.addEventListener('click', () => el.file.click());
    el.file.addEventListener('change', () => importFile(el.file.files && el.file.files[0]));
    el.play.addEventListener('click', play); el.close.addEventListener('click', closeDialog);
    el.canvas.addEventListener('pointerdown', pointerDown);
    el.canvas.addEventListener('pointermove', pointerMove);
    el.canvas.addEventListener('pointerup', pointerUp);
    el.canvas.addEventListener('pointercancel', pointerCancel);
    el.dialog.addEventListener('close', handleClose);
    el.dialog.addEventListener('click', (ev) => { if (ev.target === el.dialog) closeDialog(); });
    el.dialog.addEventListener('keydown', (ev) => {
      if (!(ev.ctrlKey || ev.metaKey) || ev.key.toLowerCase() !== 'z') return;
      ev.preventDefault(); if (ev.shiftKey) redo(); else undo();
    });
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('resize', fitEditorCanvas); global.addEventListener('orientationchange', fitEditorCanvas);
    }
    if (typeof global.ResizeObserver === 'function') {
      const observer = new global.ResizeObserver(fitEditorCanvas); observer.observe(el.canvasWrap);
    }
    loadDraft(); rebuildPalette(); updateToolButtons(); syncEmojiControls(); updatePlayButton();
  }

  function open(options = {}) {
    callbacks = options; ensure();
    document.body.classList.add('editor-open'); document.documentElement.classList.add('editor-open');
    if (!el.dialog.open) {
      if (typeof el.dialog.showModal === 'function') el.dialog.showModal();
      else el.dialog.setAttribute('open', '');
    }
    proposeName(); render(); fitEditorCanvas();
    const warning = draftWarning; draftWarning = '';
    setStatus(warning || 'Pinceau, Forme, Emoji et Gomme. Après insertion : le curseur redimensionne l’emoji sélectionné ; toucher le canvas le centre, le glisser le déplace. Les nuances groupent les couleurs logiques sans aplatir leur teinte.');
  }

  const api = { open, close: closeDialog, fitCanvas: fitEditorCanvas, STORAGE_KEY };
  global.SandyEditorUI = api;
})(typeof window !== 'undefined' ? window : globalThis);
