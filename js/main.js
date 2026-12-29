// Sandy Shades — interface, boucle de jeu, rendu et interactions.
(function () {
  'use strict';

  const LEVELS = window.SandyLevels;
  const { Game, encodeLevel, decodeLevel, PARAMS } = window.SandyGame;
  const Magnifier = window.SandyMagnifier;
  const Update = window.SandyUpdate;
  const Cleaner = window.SandyCleaner;
  const Hud = window.SandyHud;
  const Score = window.SandyScore;
  const History = window.SandyHistory;
  const EditorUI = window.SandyEditorUI;
  const Palette = window.SandyPalette;
  const CustomLevels = window.SandyCustomLevels;
  const Share = window.SandyShare;

  // Palette active du niveau. Les entrées historiques conservent main/dark/fill ;
  // Palette.forLevel ajoute les couleurs RVB personnelles des niveaux enrichis.
  let COLORS = Palette.clone();

  const SCALE = 5; // pixels internes par particule
  // Deux réglages distincts : seuls les coins convexes sont coupés à 28 % ;
  // le cadre large occupe 24 % d'un module, avec des jonctions à 45°.
  const CORNER_CHAMFER_RATIO = 0.28;
  const CONTOUR_EDGE_RATIO = 0.24;
  const MAGNIFIER_LONG_PRESS_MS = 550;
  const MAGNIFIER_MOVE_TOLERANCE = 12;
  const MAGNIFIER_EDGE_TOLERANCE_CSS = 32;

  let game = null;
  let levelIndex = 0;
  let currentLevelDef = null;
  let sharedMode = false;
  let customMode = false;
  let activeCustomId = null;
  let customData = CustomLevels.emptyData();
  let customLoadWarning = '';
  let editorActive = false;
  let splashHidden = false;
  let magnifierX = null;
  let magnifierPress = null;
  let cleanerPlayer = null;
  let cleanerWorker = null;
  let cleanerPending = false;
  let cleanerRequest = 0;
  let cleanerNotice = '';
  let cleanerNoticeTimer = null;
  let historyStorage = null;
  let historyData = History.emptyHistory();
  let shareUrlLimit = Share.DEFAULT_LIMIT;

  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const sandCanvas = document.createElement('canvas');
  const sandCtx = sandCanvas.getContext('2d');
  let sandImage = null;
  const magnifierEl = document.getElementById('magnifier');
  const magnifierCanvas = document.getElementById('magnifier-canvas');
  const magnifierCtx = magnifierCanvas.getContext('2d');
  const magnifierBtn = document.getElementById('btn-magnifier');
  const magnifierCloseBtn = document.getElementById('magnifier-close');

  const moveStatusEl = document.getElementById('move-status');
  const colorStatusEl = document.getElementById('color-status');
  const gameStatusEl = document.getElementById('game-status');
  const overlayEl = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const overlayActions = document.getElementById('overlay-actions');
  const levelDialog = document.getElementById('level-dialog');
  const levelList = document.getElementById('level-list');
  const levelsBtn = document.getElementById('btn-levels');
  const editorBtn = document.getElementById('btn-editor');
  const shareBtn = document.getElementById('btn-share');
  const shareLimitInput = document.getElementById('param-share-limit');
  const shareLimitOutput = document.getElementById('out-share-limit');
  const restartBtn = document.getElementById('btn-restart');
  const cleanBtn = document.getElementById('btn-clean');
  const versionBtn = document.getElementById('version');
  let availableUpdate = null;

  let dragging = null; // { piece, mx, my, valid }

  function modulePx() { return game.ppm * SCALE; }

  // Utilise la place libérée par le footer sans déformer le plateau :
  // largeur disponible et hauteur restante sont converties avec le ratio
  // réel du niveau. Le HUD ouvert ou une rotation réajustent la taille.
  function fitBoard() {
    if (!game) return;
    const mainEl = document.querySelector('main');
    const headerEl = document.querySelector('header');
    const hudEl = document.getElementById('hud');
    const wrap = document.getElementById('board-wrap');
    const bodyStyle = getComputedStyle(document.body);
    const padding = parseFloat(bodyStyle.paddingTop) + parseFloat(bodyStyle.paddingBottom);
    const reserved = headerEl.offsetHeight + hudEl.offsetHeight + padding + 34;
    const availableHeight = Math.max(180, window.innerHeight - reserved);
    const aspect = game.sand.W / game.sand.H;
    const width = Math.max(1, Math.floor(Math.min(
      mainEl.clientWidth, 680, availableHeight * aspect)));
    wrap.style.width = width + 'px';
  }

  // ---------- initialisation niveau ----------
  function loadLevel(def, index, isShared, isCustom = false, customId = null) {
    stopCleaner();
    currentLevelDef = def;
    levelIndex = index;
    sharedMode = !!isShared;
    customMode = !!isCustom;
    activeCustomId = customMode ? customId : null;
    editorActive = false;
    COLORS = Palette.forLevel(def);
    game = new Game(def);

    canvas.width = game.sand.W * SCALE;
    canvas.height = game.sand.H * SCALE;
    sandCanvas.width = game.sand.W;
    sandCanvas.height = game.sand.MID;
    sandImage = sandCtx.createImageData(game.sand.W, game.sand.MID);
    dragging = null;
    closeMagnifier();
    overlayEl.classList.add('hidden');
    updateStatus();
    document.getElementById('level-name').textContent =
      (sharedMode ? '🌍 ' : customMode ? '✎ ' : '') + def.name;
    refreshLevelDialog();

    game.on('win', showWin);
    requestAnimationFrame(fitBoard);
  }

  function formatHistoryDate(value) {
    if (!value) return 'Date inconnue';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'Date inconnue'
      : date.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  }

  function refreshLevelDialog() {
    if (!levelList) return;
    levelList.innerHTML = '';
    LEVELS.forEach((lv, i) => {
      const entries = historyData.levels[lv.name] || [];
      const best = History.bestEntry(entries);
      const item = document.createElement('div');
      item.className = 'level-item' + (!sharedMode && !customMode && i === levelIndex ? ' current' : '');

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'level-choice';
      button.setAttribute('aria-label',
        'Jouer ' + (i + 1) + '. ' + lv.name + ', cible ' + lv.targetMoves + ' mouvements');
      if (!sharedMode && !customMode && i === levelIndex) button.setAttribute('aria-current', 'true');

      const name = document.createElement('span');
      name.className = 'level-name';
      name.textContent = (i + 1) + '. ' + lv.name;
      const target = document.createElement('span');
      target.className = 'level-target';
      target.textContent = 'Cible heuristique : ' + lv.targetMoves + ' coups';
      const bestEl = document.createElement('span');
      bestEl.className = 'level-best';
      const bestStars = document.createElement('span');
      bestStars.className = 'level-stars';
      bestStars.textContent = best ? Score.starText(best.stars) : '☆☆☆';
      bestStars.setAttribute('role', 'img');
      bestStars.setAttribute('aria-label', best ? best.stars + ' étoiles sur 3' : 'Aucune étoile');
      bestEl.appendChild(bestStars);
      bestEl.appendChild(document.createTextNode(best ? 'Meilleur : ' + best.moves + ' coups' : 'Non terminé'));
      button.appendChild(name);
      button.appendChild(target);
      button.appendChild(bestEl);
      button.addEventListener('click', () => {
        closeLevelDialog();
        loadLevel(LEVELS[i], i, false);
      });
      item.appendChild(button);

      if (entries.length) {
        const details = document.createElement('details');
        details.className = 'level-history';
        const summary = document.createElement('summary');
        summary.textContent = 'Historique (' + entries.length + ')';
        const list = document.createElement('ol');
        entries.slice().reverse().forEach((entry) => {
          const li = document.createElement('li');
          const label = document.createElement('span');
          label.textContent = formatHistoryDate(entry.at) + ' · ' + entry.moves + ' coups · ';
          const stars = document.createElement('span');
          stars.className = 'history-stars';
          stars.textContent = Score.starText(entry.stars);
          stars.setAttribute('role', 'img');
          stars.setAttribute('aria-label', entry.stars + ' étoiles sur 3');
          li.appendChild(label);
          li.appendChild(stars);
          list.appendChild(li);
        });
        details.appendChild(summary);
        details.appendChild(list);
        item.appendChild(details);
      } else {
        const empty = document.createElement('div');
        empty.className = 'level-empty';
        empty.textContent = 'Aucune réalisation enregistrée.';
        item.appendChild(empty);
      }
      levelList.appendChild(item);
    });
    appendCustomLevels();
  }

  function appendCustomLevels() {
    const section = document.createElement('section');
    section.className = 'custom-levels';
    const title = document.createElement('h3');
    title.textContent = 'Mes niveaux';
    section.appendChild(title);
    const help = document.createElement('p');
    help.className = 'custom-levels-help';
    help.textContent = 'Niveaux validés par l’éditeur et enregistrés sur cet appareil. Ils restent hors de l’historique intégré et du niveau suivant.';
    section.appendChild(help);
    if (customLoadWarning) {
      const warning = document.createElement('p');
      warning.className = 'custom-levels-warning';
      warning.textContent = customLoadWarning;
      section.appendChild(warning);
    }
    if (!customData.levels.length) {
      const empty = document.createElement('p');
      empty.className = 'level-empty';
      empty.textContent = 'Aucun niveau personnel pour le moment. Crée-en un avec « ✎ Éditeur ».';
      section.appendChild(empty);
    }
    for (const entry of customData.levels) {
      const current = customMode && activeCustomId === entry.id;
      const item = document.createElement('div');
      item.className = 'level-item custom-level-item' + (current ? ' current' : '');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'level-choice custom-level-choice';
      button.setAttribute('aria-label', 'Jouer mon niveau ' + entry.def.name + ', cible ' + entry.def.targetMoves + ' mouvements');
      if (current) button.setAttribute('aria-current', 'true');
      const name = document.createElement('span');
      name.className = 'level-name';
      name.textContent = '✎ ' + entry.def.name;
      const target = document.createElement('span');
      target.className = 'level-target';
      const colorCount = entry.def.palette ? entry.def.palette.length - 1 : 6;
      target.textContent = 'Cible heuristique : ' + entry.def.targetMoves + ' coups · ' + colorCount + ' couleur' + (colorCount > 1 ? 's' : '');
      const local = document.createElement('span');
      local.className = 'level-best';
      local.textContent = 'Local';
      button.appendChild(name); button.appendChild(target); button.appendChild(local);
      button.addEventListener('click', () => {
        closeLevelDialog();
        loadLevel(entry.def, -1, false, true, entry.id);
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'custom-level-delete';
      remove.textContent = 'Supprimer';
      remove.setAttribute('aria-label', 'Supprimer le niveau ' + entry.def.name);
      remove.addEventListener('click', () => {
        if (typeof window.confirm === 'function' &&
            !window.confirm('Supprimer définitivement « ' + entry.def.name + ' » de Mes niveaux ?')) return;
        const wasActive = customMode && activeCustomId === entry.id;
        customData = CustomLevels.remove(customData, entry.id);
        const stored = CustomLevels.save(historyStorage, customData, encodeLevel);
        if (wasActive) loadLevel(LEVELS[0], 0, false);
        else refreshLevelDialog();
        notifyCleaner('Niveau supprimé de Mes niveaux' + (stored ? '.' : ' pour cette session seulement.'));
      });
      item.appendChild(button); item.appendChild(remove);
      section.appendChild(item);
    }
    levelList.appendChild(section);
  }

  function openLevelDialog() {
    refreshLevelDialog();
    if (levelDialog.open) return;
    if (typeof levelDialog.showModal === 'function') levelDialog.showModal();
    else levelDialog.setAttribute('open', '');
  }

  function closeLevelDialog() {
    if (!levelDialog.open) return;
    if (typeof levelDialog.close === 'function') levelDialog.close();
    else levelDialog.removeAttribute('open');
    levelsBtn.focus();
  }

  // ---------- helpers ----------
  function rgb(c, a) {
    return a == null ? `rgb(${c[0]},${c[1]},${c[2]})` : `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  }

  function setHtml(el, html) {
    if (el._sandyHtml === html) return;
    el._sandyHtml = html;
    el.innerHTML = html;
  }

  function escapeHtml(value) {
    const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return String(value).replace(/[&<>"']/g, (character) => entities[character]);
  }

  function updateStatus() {
    if (!game) return;
    const score = Score.moveState(game.moveCount, currentLevelDef.targetMoves);
    const scoreValue = score.target === null ? String(score.moves) : score.moves + ' / ' + score.target;
    const delta = score.target === null ? '' : ' · ' +
      (score.deltaPercent > 0 ? '+' : '') + score.deltaPercent + ' %';
    setHtml(moveStatusEl,
      '<span class="score score-' + score.state + '">' + scoreValue + '</span>' +
      '<span class="target-label">' + (score.target === null ? 'coups' : 'coups / cible') + delta + '</span>');

    const items = Hud.colorItems(game.sand.counts, game.initialCounts);
    colorStatusEl.classList.toggle('many-colors', items.length > 6);
    setHtml(colorStatusEl, items.map((item) => {
      const color = COLORS[item.color] || COLORS[1];
      const detail = item.mode === 'grains'
        ? item.count + ' grains restants sur ' + item.initialCount
        : Math.floor(item.percent + 1e-9) + ' % du stock initial, ' +
          item.count + ' grains sur ' + item.initialCount;
      const label = color.name + ' : ' + detail;
      return '<span class="color-item" data-mode="' + item.mode + '" title="' + escapeHtml(label) +
        '" aria-label="' + escapeHtml(label) + '"><span class="dot" style="background:' +
        rgb(color.main) + '"></span><span class="count">' + item.value + '</span></span>';
    }).join(''));

    let html = '<span>' + game.sand.sandCount + ' / ' + game.initialSand + ' grains</span>' +
      '<span class="sep">·</span><span>' + Math.round(game.progress() * 100) + ' %</span>' +
      '<span class="sep">·</span><span class="legend">% du stock initial · 00 = 100 · soulsignés = grains &lt; 50</span>';
    if (cleanerPending) {
      html += '<span class="sep">·</span><span>Préparation du nettoyage…</span>';
    } else if (cleanerActive()) {
      html += '<span class="sep">·</span><span>Nettoyage automatique…</span>';
    }
    if (cleanerNotice) {
      html += '<span class="sep">·</span><span>' + escapeHtml(cleanerNotice) + '</span>';
    }
    setHtml(gameStatusEl, html);
    updateCleanButton();
  }

  // Les coins convexes conservent leur chanfrein de 28 %. Le paramètre
  // `inset` contrôle séparément la largeur du cadre. Les corners alignés des
  // contours extérieur et intérieur permettent de tracer les jonctions à 45°.
  function silhouetteGeometry(piece, px, py, s, inset) {
    const path = new Path2D(), bevels = [], corners = [];
    const loops = window.SandySilhouette.geometry(
      piece.cells, px, py, s, inset, CORNER_CHAMFER_RATIO);
    for (const loop of loops) {
      loop.segments.forEach((segment, i) => {
        if (i === 0) path.moveTo(segment.a.x, segment.a.y);
        else path.lineTo(segment.a.x, segment.a.y);
        if (segment.a.x !== segment.b.x || segment.a.y !== segment.b.y) {
          path.lineTo(segment.b.x, segment.b.y);
        }
      });
      path.closePath();
      bevels.push(...loop.bevels);
      corners.push(...loop.corners);
    }
    return { path, bevels, corners };
  }

  function silhouettePath(piece, px, py, s, inset) {
    return silhouetteGeometry(piece, px, py, s, inset).path;
  }

  // Lumière directionnelle depuis le haut-gauche. L'exposition est le produit
  // scalaire entre la normale du biseau et la direction de la lumière : les
  // diagonales perpendiculaires à cette lumière restent neutres.
  function strokeBevels(bevels, s) {
    ctx.save();
    ctx.lineWidth = Math.max(1.25, s * 0.045);
    for (const b of bevels) {
      const exposure = b.exposure == null ? (b.light ? 1 : -1) : b.exposure;
      if (Math.abs(exposure) < 0.08) continue;
      const alpha = 0.12 + 0.30 * Math.abs(exposure);
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.lineTo(b.x2, b.y2);
      ctx.strokeStyle = exposure > 0
        ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
      ctx.stroke();
    }
    ctx.restore();
  }

  function mixColor(a, b, t) {
    return [
      Math.round(a[0] + (b[0] - a[0]) * t),
      Math.round(a[1] + (b[1] - a[1]) * t),
      Math.round(a[2] + (b[2] - a[2]) * t),
    ];
  }

  // Jonctions de cadre à 45° et double liseré. Le bord extérieur reçoit la
  // lumière en haut à gauche ; le puits intérieur a l'ombre inverse, comme
  // sur un cadre en relief. Les angles rentrants restent des angles droits.
  function strokeFrameDetails(outer, inner, px, py, w, h, s) {
    ctx.save();
    const jointPaint = ctx.createLinearGradient(px, py, px + w, py + h);
    jointPaint.addColorStop(0, 'rgba(255,255,255,0.46)');
    jointPaint.addColorStop(0.48, 'rgba(255,255,255,0.08)');
    jointPaint.addColorStop(1, 'rgba(0,0,0,0.40)');
    ctx.strokeStyle = jointPaint;
    ctx.lineWidth = Math.max(1, s * 0.025);
    ctx.beginPath();
    const count = Math.min(outer.corners.length, inner.corners.length);
    for (let i = 0; i < count; i++) {
      const a = outer.corners[i], b = inner.corners[i];
      const ax = a.convex ? (a.a.x + a.b.x) / 2 : a.a.x;
      const ay = a.convex ? (a.a.y + a.b.y) / 2 : a.a.y;
      const bx = b.convex ? (b.a.x + b.b.x) / 2 : b.a.x;
      const by = b.convex ? (b.a.y + b.b.y) / 2 : b.a.y;
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();

    const outerPaint = ctx.createLinearGradient(px, py, px + w, py + h);
    outerPaint.addColorStop(0, 'rgba(255,255,255,0.52)');
    outerPaint.addColorStop(0.46, 'rgba(255,255,255,0.04)');
    outerPaint.addColorStop(1, 'rgba(0,0,0,0.44)');
    ctx.strokeStyle = outerPaint;
    ctx.lineWidth = Math.max(1.25, s * 0.035);
    ctx.stroke(outer.path);

    const innerPaint = ctx.createLinearGradient(px, py, px + w, py + h);
    innerPaint.addColorStop(0, 'rgba(0,0,0,0.42)');
    innerPaint.addColorStop(0.52, 'rgba(0,0,0,0.04)');
    innerPaint.addColorStop(1, 'rgba(255,255,255,0.32)');
    ctx.strokeStyle = innerPaint;
    ctx.lineWidth = Math.max(1, s * 0.028);
    ctx.stroke(inner.path);
    ctx.restore();
  }

  // Dessine une pièce comme un cadre large en relief : dégradé du haut-gauche
  // vers le bas-droit, puits intérieur plus sombre, jonctions à 45° et sable
  // absorbé montant depuis le bas. Aucun trait ne subdivise les modules.
  function drawPiece(piece, px, py, s, col, alpha) {
    const inset = Math.max(3, Math.round(s * CONTOUR_EDGE_RATIO));
    const outer = silhouetteGeometry(piece, px, py, s, 0);
    const inner = silhouetteGeometry(piece, px, py, s, inset);
    const maxDx = Math.max(...piece.cells.map((c) => c[0]));
    const maxDy = Math.max(...piece.cells.map((c) => c[1]));
    const w = (maxDx + 1) * s, h = (maxDy + 1) * s;
    ctx.save();
    ctx.globalAlpha = alpha;

    const framePaint = ctx.createLinearGradient(px, py, px + w, py + h);
    framePaint.addColorStop(0, rgb(mixColor(col.main, [255, 255, 255], 0.30)));
    framePaint.addColorStop(0.46, rgb(col.main));
    framePaint.addColorStop(1, rgb(mixColor(col.main, [0, 0, 0], 0.32)));
    ctx.fillStyle = framePaint;
    ctx.fill(outer.path);

    const wellPaint = ctx.createLinearGradient(px, py, px + w, py + h);
    wellPaint.addColorStop(0, rgb(mixColor(col.dark, [0, 0, 0], 0.20)));
    wellPaint.addColorStop(0.55, rgb(col.dark));
    wellPaint.addColorStop(1, rgb(mixColor(col.dark, [255, 255, 255], 0.10)));
    ctx.fillStyle = wellPaint;
    ctx.fill(inner.path);

    // Remplissage : niveau global montant depuis le bas de la forme.
    let filled = 0, cap = 0;
    for (const m of piece.mods) { filled += m.filled; cap += m.cap; }
    if (filled > 0 && cap > 0) {
      ctx.save();
      ctx.clip(inner.path);
      const fh = (h - 2 * inset) * (filled / cap);
      ctx.fillStyle = rgb(col.fill || col.main);
      ctx.fillRect(px, py + h - inset - fh, w, fh);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(px, py + h - inset - fh, w, 1.5);
      ctx.restore();
    }
    strokeBevels(outer.bevels, s);
    strokeFrameDetails(outer, inner, px, py, w, h, s);
    ctx.restore();
  }

  // Sable : teinte aléatoire historique, ou nuance RVB explicite transportée
  // avec chaque grain. Les nuances ne changent ni la physique ni les stocks.
  function renderSand() {
    const { W, MID, cell, shade } = game.sand;
    const data = sandImage.data;
    const explicitNuances = Array.isArray(game.nuances) && game.nuances.length > 0;
    for (let c = 1; c < COLORS.length; c++) {
      const base = COLORS[c].main, dark = COLORS[c].dark;
      // 5 niveaux de teinte précalculés : du sombre au clair
      const lums = [];
      for (let t = 0; t < 5; t++) {
        const f = t / 4; // 0 = sombre, 1 = clair
        lums.push([
          Math.round(dark[0] + (base[0] * 1.15 - dark[0]) * f),
          Math.round(dark[1] + (base[1] * 1.15 - dark[1]) * f),
          Math.round(dark[2] + (base[2] * 1.15 - dark[2]) * f),
        ]);
      }
      COLORS[c]._lums = lums;
    }
    for (let i = 0; i < W * MID; i++) {
      const o = i * 4;
      const c = cell[i];
      if (c === 0) {
        data[o] = 26; data[o + 1] = 18; data[o + 2] = 42; data[o + 3] = 255;
      } else {
        const lum = explicitNuances
          ? (shade[i] > 0 ? game.nuances[shade[i] - 1] : COLORS[c].main)
          : COLORS[c]._lums[Math.min(4, shade[i])];
        data[o] = lum[0]; data[o + 1] = lum[1]; data[o + 2] = lum[2];
        data[o + 3] = 255;
      }
    }
    sandCtx.putImageData(sandImage, 0, 0);
  }

  function renderPieces() {
    const p = game.ppm;
    const s = p * SCALE;
    for (const piece of game.pieces) {
      if (piece.state !== 'board' || (dragging && dragging.piece === piece)) continue;
      drawPiece(piece, piece.x * s, piece.y * s, s, COLORS[piece.color], 1);
    }
  }

  // Bloc en mouvement : couleurs inchangées, brillance directionnelle clippée
  // à la silhouette, toujours avec la même lumière venant du haut-gauche.
  function renderDrag() {
    if (!dragging) return;
    const { piece, mx, my } = dragging;
    const s = game.ppm * SCALE;
    const px = mx * s, py = my * s;
    drawPiece(piece, px, py, s, COLORS[piece.color], 1);
    const outer = silhouettePath(piece, px, py, s, 0);
    const w = (Math.max(...piece.cells.map((c) => c[0])) + 1) * s;
    const h = (Math.max(...piece.cells.map((c) => c[1])) + 1) * s;
    const shine = ctx.createLinearGradient(px, py, px + w, py + h);
    shine.addColorStop(0, 'rgba(255,255,255,0.34)');
    shine.addColorStop(0.55, 'rgba(255,255,255,0.10)');
    shine.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.save();
    ctx.clip(outer);
    ctx.fillStyle = shine;
    ctx.fill(outer);
    ctx.restore();
  }

  function render() {
    // moitié haute
    renderSand();
    ctx.fillStyle = '#1a1228';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sandCanvas, 0, 0, canvas.width, game.sand.MID * SCALE);
    // moitié basse : fond légèrement différent
    ctx.fillStyle = '#221636';
    ctx.fillRect(0, game.sand.MID * SCALE, canvas.width, canvas.height - game.sand.MID * SCALE);
    // ligne médiane
    ctx.fillStyle = 'rgba(239, 233, 255, 0.55)';
    ctx.fillRect(0, game.sand.MID * SCALE - 2, canvas.width, 3);
    renderPieces();
    renderDrag();
    renderMagnifier();
  }

  function renderMagnifier() {
    if (!game || magnifierX === null) return;
    Magnifier.render(magnifierCtx, canvas, game.sand.MID * SCALE, magnifierX);
  }

  // ---------- boucle ----------
  let lastTime = 0;
  let acc = 0;
  const STEP_MS = 1000 / 60;

  function hideSplashAfterFirstRender() {
    if (splashHidden) return;
    splashHidden = true;
    setTimeout(() => {
      if (window.hideSandySplash) window.hideSandySplash();
    }, 220);
  }

  function loop(t) {
    requestAnimationFrame(loop);
    if (!game) return;
    if (!lastTime) lastTime = t;
    acc += Math.min(t - lastTime, 250);
    lastTime = t;
    while (acc >= STEP_MS) {
      if (cleanerActive()) cleanerPlayer.tick();
      else if (!cleanerPending && !editorActive) game.update();
      acc -= STEP_MS;
    }
    render();
    updateStatus();
    hideSplashAfterFirstRender();
  }

  // ---------- nettoyage automatique ----------
  function cleanerActive() {
    return !!(cleanerPlayer && cleanerPlayer.active);
  }

  function updateCleanButton() {
    if (!cleanBtn || !game) return;
    const active = cleanerActive();
    const available = Cleaner.canStartCleaning(game);
    // Bouton temporaire permanent ; seule une partie terminée le désactive.
    cleanBtn.classList.remove('hidden');
    cleanBtn.disabled = !active && !cleanerPending && !available;
    cleanBtn.textContent = active ? 'Arrêter' : (cleanerPending ? 'Annuler' : 'Nettoyer');
    cleanBtn.setAttribute('aria-pressed', active || cleanerPending ? 'true' : 'false');
  }

  function notifyCleaner(message) {
    cleanerNotice = message;
    if (cleanerNoticeTimer) clearTimeout(cleanerNoticeTimer);
    cleanerNoticeTimer = setTimeout(() => {
      cleanerNotice = '';
      cleanerNoticeTimer = null;
    }, 2600);
  }

  function stopCleaner() {
    cleanerRequest++;
    cleanerPending = false;
    if (cleanerWorker) {
      cleanerWorker.terminate();
      cleanerWorker = null;
    }
    if (cleanerPlayer) {
      cleanerPlayer.stop();
      cleanerPlayer = null;
    }
    cleanerNotice = '';
    if (cleanerNoticeTimer) {
      clearTimeout(cleanerNoticeTimer);
      cleanerNoticeTimer = null;
    }
  }

  function completeCleaner(request, target, result, failed) {
    if (request !== cleanerRequest || game !== target) return;
    cleanerRequest++; // invalide toute réponse tardive du worker
    cleanerPending = false;
    if (cleanerWorker) {
      cleanerWorker.terminate();
      cleanerWorker = null;
    }
    if (failed || !result) {
      notifyCleaner('Nettoyage automatique indisponible.');
      updateCleanButton();
      return;
    }
    try {
      const player = new Cleaner.CleanerPlayer(target, {
        moveDelayTicks: 3,
        settlePerTick: 3, // lecture accélérée, ordre des updates inchangé
        onError: () => notifyCleaner('Nettoyage interrompu : état inattendu.'),
      });
      const started = player.start(result);
      if (started.started) {
        cleanerPlayer = player;
        cleanerNotice = '';
      } else if (started.reason === 'unsolved') {
        notifyCleaner('Aucune solution automatique trouvée.');
      } else if (started.reason === 'ineligible') {
        notifyCleaner('La partie est terminée.');
      } else {
        notifyCleaner('Nettoyage automatique indisponible.');
      }
    } catch (e) {
      console.warn('Nettoyage automatique', e);
      cleanerPlayer = null;
      notifyCleaner('Nettoyage automatique indisponible.');
    }
    updateCleanButton();
  }

  function planCleanerSync(request, target) {
    // Laisse le libellé « Annuler » se peindre avant le calcul de secours.
    setTimeout(() => {
      if (request !== cleanerRequest || game !== target) return;
      let result = null, failed = false;
      try {
        result = Cleaner.planCleaning(target);
      } catch (e) {
        failed = true;
        console.warn('Nettoyage automatique', e);
      }
      completeCleaner(request, target, result, failed);
    }, 30);
  }

  function beginCleaner() {
    if (!game || dragging || cleanerPending || cleanerActive() || !Cleaner.canStartCleaning(game)) return;
    cancelMagnifierPress();
    const target = game;
    const request = ++cleanerRequest;
    const snapshot = Cleaner.snap(target);
    cleanerPending = true;
    cleanerNotice = '';
    updateCleanButton();
    if (typeof Worker === 'undefined') {
      planCleanerSync(request, target);
      return;
    }
    let worker;
    try {
      worker = new Worker('js/cleaner-worker.js');
      cleanerWorker = worker;
      worker.onmessage = (ev) => {
        if (request !== cleanerRequest || game !== target) return;
        const data = ev.data || {};
        completeCleaner(request, target, data.ok ? data.result : null, !data.ok);
      };
      worker.onerror = (ev) => {
        if (request !== cleanerRequest || game !== target) return;
        console.warn('Worker Nettoyer', ev.message || ev);
        completeCleaner(request, target, null, true);
      };
      worker.postMessage({
        levelDef: target.level,
        snapshot,
        params: Object.assign({}, PARAMS),
        options: {},
      });
    } catch (e) {
      console.warn('Worker Nettoyer indisponible', e);
      if (cleanerWorker) {
        cleanerWorker.terminate();
        cleanerWorker = null;
      }
      planCleanerSync(request, target);
    }
  }

  cleanBtn.addEventListener('click', () => {
    if (cleanerPending || cleanerActive()) {
      stopCleaner();
      notifyCleaner('Nettoyage interrompu.');
      updateCleanButton();
      return;
    }
    beginCleaner();
  });

  // ---------- interactions ----------
  function openMagnifier(x) {
    if (!game) return;
    magnifierX = Math.max(0, Math.min(canvas.width, x));
    magnifierEl.classList.remove('hidden');
    magnifierBtn.setAttribute('aria-pressed', 'true');
    renderMagnifier();
  }

  function closeMagnifier() {
    const restoreFocus = document.activeElement === magnifierCloseBtn;
    magnifierX = null;
    magnifierEl.classList.add('hidden');
    magnifierBtn.setAttribute('aria-pressed', 'false');
    cancelMagnifierPress();
    if (restoreFocus) magnifierBtn.focus();
  }

  function canvasInternalPos(ev) {
    const r = canvas.getBoundingClientRect();
    return [
      (ev.clientX - r.left) * (canvas.width / r.width),
      (ev.clientY - r.top) * (canvas.height / r.height),
    ];
  }

  function canvasModulePos(ev) {
    const [px, py] = canvasInternalPos(ev);
    return [Math.floor(px / modulePx()), Math.floor(py / modulePx())];
  }

  function isNearMidline(pos) {
    const r = canvas.getBoundingClientRect();
    const tolerance = MAGNIFIER_EDGE_TOLERANCE_CSS * (canvas.height / r.height);
    return Math.abs(pos[1] - game.sand.MID * SCALE) <= tolerance;
  }

  function cancelMagnifierPress() {
    if (magnifierPress && magnifierPress.timer !== null) {
      clearTimeout(magnifierPress.timer);
    }
    magnifierPress = null;
  }

  function beginMagnifierPress(ev, pos, hit) {
    cancelMagnifierPress();
    const press = {
      pointerId: ev.pointerId,
      x: pos[0],
      clientX: ev.clientX,
      clientY: ev.clientY,
      long: false,
      hit: hit || null,
      timer: null,
    };
    press.timer = setTimeout(() => {
      if (magnifierPress !== press) return;
      press.long = true;
      openMagnifier(press.x);
    }, MAGNIFIER_LONG_PRESS_MS);
    magnifierPress = press;
    canvas.setPointerCapture(ev.pointerId);
    ev.preventDefault();
  }

  function updateMagnifierPress(ev) {
    if (cleanerPending || cleanerActive()) return false;
    const press = magnifierPress;
    if (!press || ev.pointerId !== press.pointerId) return false;
    const action = Magnifier.resolvePressMove(
      press, ev.clientX, ev.clientY, MAGNIFIER_MOVE_TOLERANCE);
    if (action.type === 'pending') {
      ev.preventDefault();
      return true;
    }
    if (action.type === 'magnifier') {
      const pos = canvasInternalPos(ev);
      magnifierX = Math.max(0, Math.min(canvas.width, pos[0]));
      renderMagnifier();
      ev.preventDefault();
      return true;
    }

    // Le seuil est franchi avant l'appui long : on abandonne la loupe et on
    // transforme le même pointeur en drag si une pièce avait été touchée.
    const hit = action.hit;
    cancelMagnifierPress();
    if (action.type === 'drag' && hit.piece.state === 'board') {
      beginPieceDrag(ev, hit.piece, hit.grabDx, hit.grabDy);
    }
    return false;
  }

  function endMagnifierPress(ev) {
    const press = magnifierPress;
    if (!press || ev.pointerId !== press.pointerId) return false;
    if (press.timer !== null) clearTimeout(press.timer);
    magnifierPress = null;
    if (press.long) {
      const pos = canvasInternalPos(ev);
      magnifierX = Math.max(0, Math.min(canvas.width, pos[0]));
      renderMagnifier();
    }
    ev.preventDefault();
    return true;
  }

  function hitPiece(internal) {
    const mx = Math.floor(internal[0] / modulePx());
    const my = Math.floor(internal[1] / modulePx());
    const piece = game.pieceAt(mx, my);
    return piece ? {
      piece,
      grabDx: mx - piece.x,
      grabDy: my - piece.y,
    } : null;
  }

  function beginPieceDrag(ev, piece, grabDx, grabDy) {
    dragging = {
      piece, grabDx, grabDy,
      mx: piece.x, my: piece.y, // position courante validée
    };
    ev.preventDefault();
    canvas.setPointerCapture(ev.pointerId);
    document.body.classList.add('dragging');
  }

  canvas.addEventListener('pointerdown', (ev) => {
    if (!game || dragging || cleanerPending || cleanerActive() || ev.isPrimary === false) return;
    const internal = canvasInternalPos(ev);
    const hit = hitPiece(internal);
    if (isNearMidline(internal)) {
      // La loupe reste accessible sur une pièce, mais le hit est conservé :
      // un mouvement avant 550 ms transformera ce geste en déplacement.
      beginMagnifierPress(ev, internal, hit);
      return;
    }
    if (!hit) return;
    beginPieceDrag(ev, hit.piece, hit.grabDx, hit.grabDy);
    updateDragPos(ev);
  });

  // Le déplacement se fait PAS À PAS depuis la dernière position validée :
  // chaque module franchi doit être libre (ni autre pièce, ni bord, ni
  // ligne médiane), et aucun pas n'est diagonal. La pièce s'arrête donc
  // contre le premier obstacle rencontré sur son chemin.
  function updateDragPos(ev) {
    if (!dragging || cleanerPending || cleanerActive()) return;
    const [mx, my] = canvasModulePos(ev);
    const tx = mx - dragging.grabDx;
    const ty = my - dragging.grabDy;
    const r = game.tryMove(dragging.piece, tx, ty, dragging.mx, dragging.my);
    dragging.mx = r.x;
    dragging.my = r.y;
  }

  canvas.addEventListener('pointermove', (ev) => {
    if (updateMagnifierPress(ev)) return;
    if (dragging) updateDragPos(ev);
  });

  canvas.addEventListener('pointerup', (ev) => {
    if (endMagnifierPress(ev)) return;
    if (!dragging) return;
    const { piece, mx, my } = dragging;
    document.body.classList.remove('dragging');
    dragging = null;
    // la position courante a déjà été validée pas à pas
    game.place(piece, mx, my);
  });

  canvas.addEventListener('pointercancel', (ev) => {
    if (magnifierPress && ev.pointerId === magnifierPress.pointerId) {
      cancelMagnifierPress();
    }
    if (dragging) { document.body.classList.remove('dragging'); dragging = null; }
  });

  // ---------- sliders de réglages ----------
  // Les trois paramètres de simulation sont modifiables en direct :
  // - MOMENTUM_SPAN : facteur d'élan selon la hauteur d'origine du grain
  //   (px de chute par point d'élan ; petit = beaucoup d'élan)
  // - MOMENTUM_DECAY : vitesse de consommation de l'élan latéral
  // - DEPTH : hauteur (lignes) de propagation d'un trou avant de rejouer
  //   le ruissellement
  function applyParams() {
    if (cleanerPending || cleanerActive()) stopCleaner();
    if (game && game.sand) {
      game.sand.momSpan = PARAMS.MOMENTUM_SPAN;
      game.sand.momDecay = PARAMS.MOMENTUM_DECAY;
      game.sand.momMax = PARAMS.MOMENTUM_MAX;
    }
  }

  function bindSlider(inputId, outputId, key, parse) {
    const el = document.getElementById(inputId);
    const out = document.getElementById(outputId);
    el.value = String(PARAMS[key]);
    out.textContent = el.value;
    el.addEventListener('input', () => {
      PARAMS[key] = parse(el.value);
      out.textContent = el.value;
      applyParams();
    });
  }

  bindSlider('param-span', 'out-span', 'MOMENTUM_SPAN', (v) => parseInt(v, 10));
  bindSlider('param-decay', 'out-decay', 'MOMENTUM_DECAY', (v) => parseFloat(v));
  bindSlider('param-depth', 'out-depth', 'DEPTH', (v) => parseInt(v, 10));

  function syncShareLimitInput(sessionOnly = false) {
    shareLimitInput.value = String(shareUrlLimit);
    shareLimitOutput.textContent = shareUrlLimit.toLocaleString('fr-FR') + (sessionOnly ? ' (session)' : '');
    shareLimitInput.title = sessionOnly ?
      'Stockage indisponible : ce seuil est conservé seulement pour la session.' :
      'Au-dessus de ce nombre de caractères, une confirmation est demandée avant le partage.';
  }
  shareLimitInput.addEventListener('input', () => {
    shareUrlLimit = Share.normalizeLimit(shareLimitInput.value);
    const stored = Share.saveLimit(historyStorage, shareUrlLimit);
    syncShareLimitInput(!stored);
  });

  function openEditor() {
    if (!game) return;
    stopCleaner();
    closeMagnifier();
    dragging = null;
    document.body.classList.remove('dragging');
    editorActive = true;
    try {
      EditorUI.open({
        suggestName: () => 'Mon niveau ' + (customData.levels.length + 1),
        onClose: () => { editorActive = false; },
        onPlay: (def) => {
          editorActive = false;
          let entry = { id: null, def }, created = true, stored = false, saveError = '';
          try {
            const added = CustomLevels.add(customData, def, encodeLevel);
            customData = added.data;
            entry = added.entry;
            created = added.created;
            stored = CustomLevels.save(historyStorage, customData, encodeLevel);
          } catch (e) {
            saveError = e && e.message ? e.message : String(e);
          }
          loadLevel(entry.def, -1, false, true, entry.id);
          if (saveError) notifyCleaner('Niveau jouable mais non enregistré : ' + saveError);
          else notifyCleaner((created ? 'Niveau ajouté à Mes niveaux.' : 'Niveau déjà présent dans Mes niveaux.') +
            (stored ? '' : ' Stockage indisponible : session seulement.'));
        },
      });
    } catch (e) {
      editorActive = false;
      console.warn('Éditeur indisponible', e);
      showOverlay('Éditeur indisponible',
        'Le module de dessin n’a pas pu démarrer. ' + (e && e.message ? e.message : String(e)),
        [['Fermer', closeOverlay]]);
    }
  }

  editorBtn.addEventListener('click', openEditor);
  levelsBtn.addEventListener('click', openLevelDialog);
  document.getElementById('level-dialog-close').addEventListener('click', closeLevelDialog);
  levelDialog.addEventListener('click', (ev) => {
    if (ev.target === levelDialog) closeLevelDialog();
  });
  levelDialog.addEventListener('close', () => levelsBtn.focus());

  restartBtn.addEventListener('click', () => {
    if (game) loadLevel(currentLevelDef, levelIndex, sharedMode, customMode, activeCustomId);
  });

  magnifierBtn.addEventListener('click', () => {
    if (magnifierX === null) {
      openMagnifier(canvas.width / 2);
      magnifierCloseBtn.focus();
    } else {
      closeMagnifier();
    }
  });
  magnifierCloseBtn.addEventListener('click', closeMagnifier);
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && (cleanerPending || cleanerActive())) {
      stopCleaner();
      notifyCleaner('Nettoyage interrompu.');
      return;
    }
    if (ev.key === 'Escape' && magnifierX !== null) closeMagnifier();
  });

  shareBtn.addEventListener('click', async () => {
    if (!currentLevelDef) return;
    const url = location.origin + location.pathname + '#lvl=' + encodeLevel(currentLevelDef);
    const info = Share.inspectUrl(url, shareUrlLimit);
    if (info.warning && !window.confirm(Share.confirmationMessage(url, shareUrlLimit))) {
      shareBtn.textContent = 'Partage annulé';
      setTimeout(() => (shareBtn.textContent = '🔗 Partager le niveau'), 1800);
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      shareBtn.textContent = info.warning ? 'Lien long copié ✓' : 'Lien copié ✓';
      setTimeout(() => (shareBtn.textContent = '🔗 Partager le niveau'), info.warning ? 2600 : 1800);
    } catch (e) {
      location.hash = 'lvl=' + encodeLevel(currentLevelDef);
    }
  });

  // ---------- overlays ----------
  function showOverlay(title, text, actions) {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    overlayActions.innerHTML = '';
    for (const [label, fn] of actions) {
      const b = document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', fn);
      overlayActions.appendChild(b);
    }
    overlayEl.classList.remove('hidden');
  }

  function showWin() {
    const moves = game.moveCount;
    const target = currentLevelDef.targetMoves;
    const stars = Score.starsFor(moves, target);
    let scoreText = 'Score : ' + moves + (target ? ' / ' + target : '') + ' coups.';
    if (!sharedMode && !customMode && stars !== null && !game.historyRecorded) {
      game.historyRecorded = true;
      const appended = History.appendCompletion(
        historyData, currentLevelDef.name, moves, target, new Date());
      historyData = appended.history;
      const stored = History.saveHistory(historyStorage, historyData);
      const best = History.bestEntry(historyData.levels[currentLevelDef.name]);
      scoreText += ' Meilleur : ' + best.moves + ' coups. ' + (stored
        ? 'Historique local enregistré.'
        : 'Stockage local indisponible, historique conservé pour cette session.');
      refreshLevelDialog();
    } else if (sharedMode) {
      scoreText += ' Niveau partagé non ajouté à l’historique local.';
    } else if (customMode) {
      scoreText += ' Niveau personnalisé non ajouté à l’historique des niveaux intégrés.';
    }
    const hasNext = !sharedMode && !customMode && levelIndex + 1 < LEVELS.length;
    const actions = [];
    if (hasNext) {
      actions.push(['Niveau suivant ▶', () => {
        loadLevel(LEVELS[levelIndex + 1], levelIndex + 1, false);
      }]);
    }
    actions.push(['Rejouer', () => loadLevel(currentLevelDef, levelIndex, sharedMode, customMode, activeCustomId)]);
    showOverlay('Victoire ! 🏆 ' + (stars ? Score.starText(stars) : ''),
      'Tout le sable a été absorbé. ' + scoreText, actions);
  }

  // ---------- mises à jour ----------
  function closeOverlay() { overlayEl.classList.add('hidden'); }

  function showUpdateError(message) {
    showOverlay('Mise à jour indisponible', message, [
      ['Réessayer', checkForUpdate],
      ['Fermer', closeOverlay],
    ]);
  }

  async function installAvailableUpdate(version) {
    showOverlay('Installation de ' + version,
      'La nouvelle version est en cours d’activation. L’application va se recharger.', []);
    try {
      const registration = 'serviceWorker' in navigator
        ? await navigator.serviceWorker.getRegistration() : null;
      await Update.installUpdate(registration, () => location.reload(), { timeoutMs: 20000 });
    } catch (e) {
      showUpdateError('L’installation a échoué. ' + (e && e.message ? e.message : String(e)));
    }
  }

  async function checkForUpdate() {
    if (versionBtn.disabled) return;
    const current = window.SANDY_VERSION || '?';
    versionBtn.disabled = true;
    versionBtn.textContent = 'Recherche…';
    try {
      const fetchImpl = window.fetch ? window.fetch.bind(window) : null;
      const latest = await Update.fetchLatestVersion(
        fetchImpl, Update.VERSION_URL + '?t=' + Date.now());
      const comparison = Update.compareVersions(latest, current);
      if (comparison === null) throw new Error('Numéro de version invalide');
      if (comparison > 0) {
        availableUpdate = latest;
        showOverlay('Mise à jour ' + latest + ' disponible',
          'Version installée : ' + current + '. L’installation recharge l’application.', [
            ['Installer', () => installAvailableUpdate(latest)],
            ['Plus tard', closeOverlay],
          ]);
      } else {
        availableUpdate = null;
        showOverlay('Application à jour',
          'La version ' + current + ' est la plus récente.', [['Fermer', closeOverlay]]);
      }
    } catch (e) {
      showUpdateError('Impossible de vérifier la version. ' +
        (e && e.message ? e.message : String(e)));
    } finally {
      versionBtn.disabled = false;
      versionBtn.textContent = current + (availableUpdate ? ' • MAJ' : '');
      versionBtn.classList.toggle('update-available', !!availableUpdate);
    }
  }

  versionBtn.addEventListener('click', (ev) => {
    // Ne pas ouvrir/fermer les réglages quand seule la version est cliquée.
    ev.preventDefault();
    ev.stopPropagation();
    checkForUpdate();
  });

  // ---------- démarrage ----------
  function boot() {
    document.getElementById('version').textContent = window.SANDY_VERSION || '?';
    try { historyStorage = window.localStorage; } catch (e) { historyStorage = null; }
    shareUrlLimit = Share.loadLimit(historyStorage);
    syncShareLimitInput(!historyStorage);
    historyData = History.loadHistory(historyStorage);
    const loadedCustom = CustomLevels.load(historyStorage, decodeLevel);
    customData = loadedCustom.data;
    customLoadWarning = loadedCustom.warning;
    refreshLevelDialog();
    const m = location.hash.match(/[#&]lvl=([^&]+)/);
    if (m) {
      const def = decodeLevel(m[1]);
      if (def) {
        try {
          loadLevel(def, -1, true);
        } catch (e) {
          // Un lien peut décoder du JSON valide mais décrire des pièces qui
          // se chevauchent ou ne tiennent pas sur le plateau. Comme pour un
          // code illisible, on revient au premier niveau sans bloquer le démarrage.
          console.warn('Niveau partagé invalide, retour au premier niveau', e);
          loadLevel(LEVELS[0], 0, false);
        }
      } else loadLevel(LEVELS[0], 0, false);
    } else {
      loadLevel(LEVELS[0], 0, false);
    }
    window.addEventListener('resize', fitBoard);
    window.addEventListener('storage', (ev) => {
      if (ev.key === History.STORAGE_KEY) {
        historyData = History.loadHistory(historyStorage);
      } else if (ev.key === CustomLevels.STORAGE_KEY) {
        const loaded = CustomLevels.load(historyStorage, decodeLevel);
        customData = loaded.data;
        customLoadWarning = loaded.warning;
      } else if (ev.key === Share.STORAGE_KEY) {
        shareUrlLimit = Share.loadLimit(historyStorage);
        syncShareLimitInput();
        return;
      } else return;
      refreshLevelDialog();
    });
    document.getElementById('settings-menu').addEventListener('toggle', () => {
      requestAnimationFrame(fitBoard);
    });
    if ('ResizeObserver' in window) {
      const observer = new ResizeObserver(() => fitBoard());
      observer.observe(document.querySelector('header'));
      observer.observe(document.getElementById('hud'));
    }
    requestAnimationFrame(loop);
  }

  try {
    boot();
  } catch (e) {
    try {
      if (window.hideSandySplash) window.hideSandySplash();
      var d = document.getElementById('diag');
      if (!d) { d = document.createElement('div'); d.id = 'diag'; document.body.appendChild(d); }
      d.style.display = 'block';
      d.textContent = 'Erreur : démarrage : ' + (e && e.message ? e.message : e);
    } catch (x) { /* rien */ }
    throw e;
  }
})();
