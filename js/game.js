// Sandy Shades — logique de partie : pièces coulissantes (sans rotation) sous
// la ligne médiane, cycle de consommation des grains, victoire.
//
// Règles :
// - le plateau est coupé par la ligne médiane ; sable au-dessus, pièces en dessous.
// - un grain ne franchit la ligne que s'il est consommé par un module de sa
//   couleur juste en dessous de la ligne (contact direct).
// - les pièces glissent (pas de rotation), uniquement si toutes les cases de la
//   nouvelle position sont libres ; les compteurs de remplissage persistent.
// - consommation : par module en contact, en partant du milieu du module et en
//   s'élargissant des deux côtés, sur DEPTH lignes au maximum ; vitesse limitée
//   par ABSORB_RATE grains/module/step. Pendant toute la partie, les cases vides
//   et au maximum deux grains étrangers par colonne sont traversés, sans échange
//   ni recoloration ; seule la couleur du bloc est absorbée.
// - autoCapacity répartit exactement les grains de chaque couleur sur les
//   modules disponibles, sans changer la vitesse d'absorption.
// - tant que moveCount est nul, le sable peut se sédimenter mais rien n'est absorbé.
// - moveCount compte les glisser-déposer logiques, jamais les cases d'animation.
(function (global) {
  'use strict';

  const Sand = global.SandySand || require('./sand.js').Sand;
  const Palette = global.SandyPalette || require('./palette.js');
  const ShapeRaster = global.SandySandShapes || require('./sand-shapes.js');
  const MapCodec = global.SandyMapCodec || require('./map-codec.js');
  const Poly = global.SandyPolyominoes || require('./polyominoes.js');
  const SHAPES = Poly.SHAPES, normalize = Poly.normalize;

  // Paramètres globaux (réglables en direct via les sliders de l'UI)
  const DEFAULT_PARAMS = Object.freeze({
    ABSORB_RATE: 3,   // grains absorbés par module et par step
    ABSORB_FOREIGN_MAX: 2, // grains étrangers traversés dans une colonne
    BOUNDARY_SLIDE: true, // glissement des grains sur les frontières de couleurs
    DEPTH: 3,         // hauteur de propagation d'un trou (lignes) avant de
                      // rejouer le ruissellement
    MOMENTUM_SPAN: 8, // facteur d'élan : px de chute par point d'élan
    MOMENTUM_DECAY: 1,// vitesse de consommation de l'élan par déplacement latéral
    MOMENTUM_MAX: 5,  // élan maximal d'un grain
  });
  // Les sliders modifient cette copie ; les cibles d'éditeur repartent toujours
  // de DEFAULT_PARAMS, y compris dans le repli sans Worker.
  const PARAMS = { ...DEFAULT_PARAMS };

  const CHAR_TO_COLOR = { G: 1, R: 2, Y: 3, B: 4, P: 5, K: 6 };

  function levelColor(value, palette, label) {
    const color = Palette.colorIndex(value, palette);
    if (!color) throw new Error((label || 'Couleur') + ' invalide : ' + value);
    return color;
  }

  function levelNuances(value) {
    if (value == null) return null;
    if (!Array.isArray(value) || value.length < 1 || value.length > 128) {
      throw new Error('Le niveau doit déclarer 1 à 128 nuances RVB');
    }
    return value.map((rgb, index) => {
      if (!Palette.validRgb(rgb)) throw new Error('Nuance RVB invalide à l’index ' + index);
      return rgb.slice();
    });
  }

  function hashSeed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0 || 1;
  }

  class Game {
    constructor(levelDef) {
      this.level = levelDef;
      this.ppm = 10;
      const rows = levelDef.rows;
      // Ligne médiane : au milieu par défaut, ou imposée par le niveau
      // (midRow = première rangée de la moitié basse).
      this.midRow = levelDef.midRow != null ? levelDef.midRow : rows >> 1;
      this.palette = Palette.forLevel(levelDef);
      this.nuances = levelNuances(levelDef.nuances);
      this.sand = new Sand(levelDef.cols, rows, this.ppm, this.midRow, this.palette.length - 1);
      this.sand.explicitShades = !!this.nuances;
      this.sand.momSpan = PARAMS.MOMENTUM_SPAN;
      this.sand.momDecay = PARAMS.MOMENTUM_DECAY;
      this.sand.momMax = PARAMS.MOMENTUM_MAX;
      this.sand.boundarySlide = PARAMS.BOUNDARY_SLIDE;

      // Sable initial : ancien format par modules, fineMap à résolution
      // grain, ou formes vectorielles rasterisées grain par grain.
      this.loadInitialSand(levelDef);
      this.loadInitialShades(levelDef);
      this.initialSand = this.sand.sandCount;
      this.initialCounts = this.sand.counts.slice();
      // Seul un vrai glisser-déposer logique incrémente ce compteur. Les
      // placements initiaux et les cases unitaires d'animation n'en comptent pas.
      this.moveCount = 0;

      // pièces (sans rotation, orientation canonique). Une pièce peut fixer
      // sa position initiale avec [forme, couleur, x, y] ; sans coordonnées,
      // elle conserve le placement automatique historique.
      this.pieces = (levelDef.pieces || []).map((p, i) => ({
        id: i,
        shape: p[0],
        color: levelColor(p[1], this.palette, `niveau « ${levelDef.name || 'sans nom'} », pièce ${i}`),
        cells: normalize(SHAPES[p[0]]),
        mods: null, // rempli au placement
        initialX: p.length > 2 ? p[2] : null,
        initialY: p.length > 2 ? p[3] : null,
        x: 0, y: 0,
        state: 'none', // none | board | gone
      }));

      // Le motif du haut et les blocs du bas peuvent être conçus séparément :
      // cette passe ajuste uniquement les capacités, jamais la vitesse.
      this.configureCapacities();

      // grille d'occupation au niveau module : -1 libre, sinon id de pièce
      this.occ = new Int16Array(levelDef.cols * rows).fill(-1);

      // Les positions explicites sont réservées en premier, dans l'ordre de
      // définition. Une disposition invalide est signalée au concepteur au
      // lieu d'être silencieusement déplacée.
      for (const piece of this.pieces) {
        if (piece.initialX == null && piece.initialY == null) continue;
        const label = `niveau « ${levelDef.name || 'sans nom'} », pièce ${piece.id} (${piece.shape})`;
        if (!Number.isInteger(piece.initialX) || !Number.isInteger(piece.initialY)) {
          throw new Error(`${label} : coordonnées initiales entières requises`);
        }
        if (!this.canPlace(piece, piece.initialX, piece.initialY)) {
          throw new Error(`${label} : position initiale invalide ou chevauchante (${piece.initialX},${piece.initialY})`);
        }
        this.place(piece, piece.initialX, piece.initialY);
      }

      // Placement automatique historique pour les seules pièces sans
      // coordonnées : gros d'abord, puis balayage depuis le bas vers la ligne
      // médiane. Les cases réservées ci-dessus restent donc disponibles.
      const order = this.pieces
        .map((p, i) => i)
        .filter((i) => this.pieces[i].initialX == null && this.pieces[i].initialY == null)
        .sort((a, b) =>
          this.pieces[b].cells.length - this.pieces[a].cells.length ||
          a - b);
      for (const idx of order) {
        const piece = this.pieces[idx];
        const w = Math.max(...piece.cells.map((c) => c[0])) + 1;
        const h = Math.max(...piece.cells.map((c) => c[1])) + 1;
        outer: for (let my = rows - h; my >= this.midRow; my--) {
          for (let mx = 0; mx + w - 1 < this.sand.cols; mx++) {
            if (this.canPlace(piece, mx, my)) { this.place(piece, mx, my); break outer; }
          }
        }
      }

      this.settledTicks = 0;
      this.won = false;
      this.listeners = { win: [] };
    }

    loadInitialSand(def) {
      const sand = this.sand;
      // Fond facultatif : on remplit d'abord toute la zone de sable, puis les
      // formes/cartes ci-dessous sont littéralement peintes par-dessus. Le
      // fond reste du sable ordinaire, mobile et absorbable comme les motifs.
      const background = Palette.colorIndex(def.sandBackground, this.palette);
      if (background) {
        for (let y = 0; y < sand.MID; y++) {
          for (let x = 0; x < sand.W; x++) sand.putGrain(x, y, background);
        }
      }
      if (Array.isArray(def.sandShapes)) {
        const raster = ShapeRaster.rasterize(def.sandShapes, sand.W, sand.MID);
        for (let y = 0; y < sand.MID; y++) {
          for (let x = 0; x < sand.W; x++) {
            const color = raster.cell[y * sand.W + x];
            if (color) sand.putGrain(x, y, color);
          }
        }
        return;
      }

      // Carte numérique des palettes étendues : une entrée par grain, avec RLE
      // numérique et palette RVB transportée dans le niveau. Les dimensions sont
      // strictes pour qu'un lien partagé ne puisse pas écrire hors du plateau.
      if (def.grainMap) {
        const grain = def.grainMap;
        const w = Number(grain.w), h = Number(grain.h);
        if (w !== sand.W || h !== sand.MID || typeof grain.data !== 'string') {
          throw new Error('Dimensions de grainMap incompatibles avec le plateau');
        }
        const cells = MapCodec.decodeNumericCells(grain.data, w, h, this.palette.length - 1);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const color = cells[y * w + x];
            if (color) sand.putGrain(x, y, color);
          }
        }
        return;
      }

      // Un caractère de fineMap représente un grain par défaut. mapPpm permet
      // aussi des cartes intermédiaires, sans passer par les modules de jeu.
      if (Array.isArray(def.fineMap) || def.mapPpm != null) {
        const map = def.fineMap || def.map || [];
        const resolution = Math.max(1, def.mapPpm == null ? 1 : (def.mapPpm | 0));
        for (let cy = 0; cy < map.length; cy++) {
          const row = map[cy] || '';
          for (let cx = 0; cx < row.length; cx++) {
            const color = Palette.colorIndex(row[cx], this.palette);
            if (!color) continue;
            for (let dy = 0; dy < resolution; dy++) {
              for (let dx = 0; dx < resolution; dx++) {
                sand.putGrain(cx * resolution + dx, cy * resolution + dy, color);
              }
            }
          }
        }
        return;
      }

      const map = def.map || [];
      for (let cy = 0; cy < this.midRow; cy++) {
        const row = map[cy] || '';
        for (let cx = 0; cx < def.cols; cx++) {
          const ch = row[cx];
          if (ch && Palette.colorIndex(ch, this.palette)) {
            sand.addSandModule(cx, cy, Palette.colorIndex(ch, this.palette));
          }
        }
      }
    }

    loadInitialShades(def) {
      if (!def.shadeMap) {
        if (def.nuances != null) throw new Error('nuances sans shadeMap');
        return;
      }
      if (!this.nuances) throw new Error('shadeMap sans nuances RVB');
      const shade = def.shadeMap, sand = this.sand;
      const w = Number(shade.w), h = Number(shade.h);
      if (w !== sand.W || h !== sand.MID || typeof shade.data !== 'string' || shade.data.length > 200000) {
        throw new Error('Dimensions de shadeMap incompatibles avec le plateau');
      }
      const shades = MapCodec.decodeNumericCells(shade.data, w, h, this.nuances.length);
      for (let i = 0; i < shades.length; i++) {
        if (!shades[i]) continue;
        if (!sand.cell[i]) throw new Error('Nuance assignée à une case vide');
        sand.shade[i] = shades[i];
      }
    }

    on(evt, fn) { if (this.listeners[evt]) this.listeners[evt].push(fn); }
    emit(evt) { (this.listeners[evt] || []).forEach((f) => f()); }

    occAt(mx, my) {
      if (mx < 0 || my < 0 || mx >= this.sand.cols || my >= this.sand.rows) return 9999; // hors plateau
      return this.occ[my * this.sand.cols + mx];
    }

    // Position valide : toutes les cases dans la moitié basse et libres
    // (les cases déjà occupées par la pièce elle-même sont permises).
    canPlace(piece, mx, my) {
      return piece.cells.every(([dx, dy]) => {
        const cy = my + dy;
        if (cy < this.midRow) return false; // jamais au-dessus de la ligne médiane
        const o = this.occAt(mx + dx, cy);
        return o === -1 || o === piece.id;
      });
    }

    recordMove(piece, fromX, fromY) {
      if (!piece || piece.state !== 'board' ||
          (piece.x === fromX && piece.y === fromY)) return false;
      this.moveCount++;
      return true;
    }

    place(piece, mx, my, countMove) {
      if (!this.canPlace(piece, mx, my)) return false;
      const fromX = piece.x, fromY = piece.y;
      const wasBoard = piece.state === 'board';
      // retire l'ancienne occupation
      if (wasBoard) this.clearOcc(piece);
      piece.x = mx; piece.y = my;
      piece.state = 'board';
      // Par défaut, place() représente un glisser-déposer logique. Les readers
      // animés utilisent placeStep() pour ne compter qu'une fois par trajectoire.
      if (wasBoard && countMove !== false) this.recordMove(piece, fromX, fromY);
      if (!piece.mods) {
        piece.mods = piece.cells.map((_, i) => ({
          filled: 0,
          cap: piece.modCaps ? piece.modCaps[i] : this.ppm * this.ppm,
        }));
        // ordre de remplissage : du bas de la forme vers le haut
        piece.fillOrder = piece.cells
          .map((c, i) => i)
          .sort((a, b) =>
            (piece.cells[b][1] - piece.cells[a][1]) ||
            (piece.cells[a][0] - piece.cells[b][0]));
      }
      for (let i = 0; i < piece.cells.length; i++) {
        const [dx, dy] = piece.cells[i];
        this.occ[(my + dy) * this.sand.cols + (mx + dx)] = piece.id;
      }
      this.settledTicks = 0;
      return true;
    }

    placeStep(piece, mx, my) {
      return this.place(piece, mx, my, false);
    }

    clearOcc(piece) {
      for (let i = 0; i < piece.cells.length; i++) {
        const [dx, dy] = piece.cells[i];
        const idx = (piece.y + dy) * this.sand.cols + (piece.x + dx);
        if (this.occ[idx] === piece.id) this.occ[idx] = -1;
      }
    }

    pieceAt(mx, my) {
      const o = this.occAt(mx, my);
      if (o < 0 || o >= this.pieces.length) return null;
      const p = this.pieces[o];
      return p && p.state === 'board' ? p : null;
    }

    // Répartit exactement les grains de chaque couleur sur les modules des
    // blocs disponibles. Les capacités peuvent donc dépasser ou être inférieures
    // aux 100 grains historiques, sans modifier ABSORB_RATE.
    configureCapacities() {
      if (!this.level.autoCapacity) return;
      const byColor = new Map();
      for (const piece of this.pieces) {
        if (!byColor.has(piece.color)) byColor.set(piece.color, []);
        byColor.get(piece.color).push(piece);
      }
      for (const [color, pieces] of byColor) {
        const modules = [];
        for (const piece of pieces) {
          for (let i = 0; i < piece.cells.length; i++) modules.push({ piece, index: i });
        }
        if (modules.length === 0) continue;
        const total = this.sand.counts[color] || 0;
        const base = Math.floor(total / modules.length);
        const remainder = total % modules.length;
        modules.forEach(({ piece, index }, i) => {
          if (!piece.modCaps) piece.modCaps = new Array(piece.cells.length);
          piece.modCaps[index] = base + (i < remainder ? 1 : 0);
        });
      }
    }

    // ---- cycle de consommation ----
    // Pour chaque module en contact avec la ligne médiane, en partant du milieu
    // du module et en s'élargissant des deux côtés, absorber les grains de la
    // couleur de la pièce : ligne de contact, puis lignes au-dessus une à une.
    // Dans chaque colonne, au maximum deux grains étrangers peuvent être traversés ;
    // ils restent en place et ne changent pas de couleur. Les cases vides restent
    // traversables. Chaque ligne est parcourue sur toute la largeur du module avant de
    // passer à la suivante, afin que les colonnes de coin soient atteintes.
    // Les grains traversent le module de contact et remplissent la pièce en
    // cascade (modules pleins les uns après les autres) : c'est la capacité
    // totale de la pièce qui compte, pas celle du seul module de contact.
    absorbPass() {
      let absorbed = 0;
      const p = this.ppm;
      const MID = this.sand.MID;
      for (const piece of this.pieces) {
        if (piece.state !== 'board') continue;
        // capacité restante de la pièce
        let free = 0;
        for (const m of piece.mods) free += m.cap - m.filled;
        if (free <= 0) continue;
        // modules en contact (rangée du haut de la pièce == midRow)
        const contactIdx = [];
        piece.cells.forEach(([dx, dy], i) => {
          if (piece.y + dy === this.midRow) contactIdx.push(i);
        });
        if (contactIdx.length === 0) continue;
        // ordre : du milieu de la pièce vers l'extérieur
        const cxMin = Math.min(...piece.cells.map((c) => c[0]));
        const cxMax = Math.max(...piece.cells.map((c) => c[0]));
        const centerX = (cxMin + cxMax) / 2;
        contactIdx.sort((a, b) =>
          Math.abs(piece.cells[a][0] - centerX) - Math.abs(piece.cells[b][0] - centerX));
        // ordre des colonnes dans un module : du milieu vers les bords
        const half = (p - 1) / 2;
        const colOrder = [];
        for (let t = 0; t < p; t++) colOrder.push(t);
        colOrder.sort((a, b) => Math.abs(a - half) - Math.abs(b - half));

        for (const mi of contactIdx) {
          if (free <= 0) break;
          let budget = PARAMS.ABSORB_RATE;
          const mx = (piece.x + piece.cells[mi][0]) * p;
          const blocked = new Set();
          const foreign = new Array(p).fill(0);
          // Parcours par ligne, puis par colonne : toute la ligne de contact
          // est ainsi consommée avant la suivante, jusqu'aux deux coins du
          // module. Une case vide laisse passer la profondeur. Une couleur
          // étrangère est traversée sans être absorbée, jusqu'à la limite de
          // deux grains par colonne ; au-delà, seule cette colonne est bloquée.
          for (let k = 1; k <= PARAMS.DEPTH && budget > 0 && free > 0; k++) {
            const y = MID - k;
            for (const c of colOrder) {
              if (budget <= 0 || free <= 0) break;
              if (blocked.has(c)) continue;
              const x = mx + c;
              const value = this.sand.cellAt(x, y);
              if (value === 0) continue;
              if (value !== piece.color) {
                foreign[c]++;
                if (foreign[c] > PARAMS.ABSORB_FOREIGN_MAX) blocked.add(c);
                continue;
              }
              if (this.sand.absorb(x, y, piece.color)) {
                this.fillPiece(piece);
                absorbed++;
                free--;
                budget--;
              } else {
                blocked.add(c);
              }
            }
          }
        }
      }
      return absorbed;
    }

    // Chemin pas-à-pas pour un ordre d'axes donné : chaque pas d'un module
    // est validé individuellement (aucun pas diagonal, aucun saut par-dessus
    // un obstacle : pièce, bord, ou ligne médiane).
    tryMoveAxis(piece, tx, ty, fromX, fromY, xFirst) {
      let x = fromX != null ? fromX : piece.x;
      let y = fromY != null ? fromY : piece.y;
      const stepX = () => {
        const sx = Math.sign(tx - x);
        while (x !== tx) {
          const nx = x + sx;
          if (!this.canPlace(piece, nx, y)) return false;
          x = nx;
        }
        return true;
      };
      const stepY = () => {
        const sy = Math.sign(ty - y);
        while (y !== ty) {
          const ny = y + sy;
          if (!this.canPlace(piece, x, ny)) return false;
          y = ny;
        }
        return true;
      };
      const ok = xFirst ? (stepX() && stepY()) : (stepY() && stepX());
      return { x, y, blocked: !ok };
    }

    // Déplacement pas-à-pas : essaie l'ordre « horizontal puis vertical » puis
    // l'ordre inverse, et garde le chemin qui approche le plus la cible. La
    // pièce s'arrête contre le premier obstacle rencontré sur son chemin.
    tryMove(piece, tx, ty, fromX, fromY) {
      const a = this.tryMoveAxis(piece, tx, ty, fromX, fromY, true);
      if (!a.blocked) return a;
      const b = this.tryMoveAxis(piece, tx, ty, fromX, fromY, false);
      if (!b.blocked) return b;
      const dist = (r) => Math.abs(r.x - tx) + Math.abs(r.y - ty);
      return dist(a) <= dist(b) ? a : b;
    }

    // Remplit la pièce en cascade : depuis le BAS de la forme, module par
    // module (un module plein avant de passer à celui du dessus).
    fillPiece(piece) {
      const order = piece.fillOrder;
      for (let k = 0; k < order.length; k++) {
        const m = piece.mods[order[k]];
        if (m.filled < m.cap) { m.filled++; return; }
      }
    }

    update() {
      if (this.won) return;
      // La configuration initiale peut se sédimenter, mais aucun bloc en contact
      // ne consomme de sable avant le premier vrai déplacement du joueur.
      const absorbed = this.moveCount > 0 ? this.absorbPass() : 0;
      this.sand.step();
      // pièces pleines → disparaissent
      for (const piece of this.pieces) {
        if (piece.state !== 'board') continue;
        if (piece.mods.every((m) => m.filled >= m.cap)) {
          this.clearOcc(piece);
          piece.state = 'gone';
        }
      }
      // victoire
      if (this.sand.sandCount === 0) {
        this.won = true;
        this.emit('win');
        return;
      }
      // stagnation : rien absorbé et sable immobile
      if (absorbed === 0 && this.sand.moved === 0) this.settledTicks++;
      else this.settledTicks = 0;
      this.lastAbsorbed = absorbed;
    }

    progress() {
      return 1 - this.sand.sandCount / Math.max(1, this.initialSand);
    }
  }

  // ---- partage : encodage/décodage d'un niveau en URL ----
  function cleanShape(shape) {
    if (!shape || typeof shape !== 'object') return null;
    const out = { type: String(shape.type || '').slice(0, 12), color: shape.color };
    for (const key of ['x', 'y', 'w', 'h', 'cx', 'cy', 'rx', 'ry',
      'innerRx', 'innerRy', 'width', 'start', 'end']) {
      if (Number.isFinite(shape[key])) out[key] = shape[key];
    }
    if (Array.isArray(shape.points)) {
      out.points = shape.points.slice(0, 256).map((p) =>
        Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [p[0], p[1]] : [0, 0]);
    }
    return out.type ? out : null;
  }

  function encodeLevel(levelDef) {
    // Les anciennes URL `fm` restent lisibles. À l'encodage, le RLE `fr` n'est
    // utilisé que lorsqu'il raccourcit réellement la carte, ce qui préserve les
    // liens existants et compacte fortement les grandes zones de l'éditeur.
    let fineRaw, fineRle;
    if (Array.isArray(levelDef.fineMap)) {
      fineRaw = levelDef.fineMap.join('|');
      try {
        const candidate = MapCodec.encodeFineMap(levelDef.fineMap);
        if (candidate.length < fineRaw.length) fineRle = candidate;
      } catch (e) {
        fineRle = undefined; // Les anciens codes non standard restent en `fm`.
      }
    }
    const compact = {
      n: levelDef.name,
      c: levelDef.cols,
      r: levelDef.rows,
      m: (levelDef.map || []).join('|'),
      fm: fineRle ? undefined : fineRaw,
      fr: fineRle,
      mp: levelDef.mapPpm,
      ss: levelDef.sandShapes,
      bg: levelDef.sandBackground,
      p: levelDef.pieces,
      mr: levelDef.midRow != null ? levelDef.midRow : undefined,
      ac: levelDef.autoCapacity ? 1 : undefined,
      tm: Number.isInteger(levelDef.targetMoves) && levelDef.targetMoves > 0
        ? levelDef.targetMoves : undefined,
      pal: levelDef.palette ? Palette.serialize(levelDef.palette) : undefined,
      gm: levelDef.grainMap ? [
        levelDef.grainMap.w, levelDef.grainMap.h, levelDef.grainMap.data,
      ] : undefined,
      nu: levelDef.nuances && levelDef.nuances.length
        ? levelDef.nuances.map((rgb) => rgb.slice()) : undefined,
      sm: levelDef.shadeMap ? [
        levelDef.shadeMap.w, levelDef.shadeMap.h, levelDef.shadeMap.data,
      ] : undefined,
    };
    const json = JSON.stringify(compact);
    const b64 = btoa(encodeURIComponent(json));
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeLevel(code) {
    try {
      let b64 = code.replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const json = decodeURIComponent(atob(b64));
      const d = JSON.parse(json);
      if (!d) return null;
      const palette = d.pal == null ? Palette.clone() : Palette.normalize(d.pal);
      const hasMap = typeof d.m === 'string' && d.m.length > 0;
      const hasFineRaw = typeof d.fm === 'string' && d.fm.length > 0;
      const hasFineRle = typeof d.fr === 'string' && d.fr.length > 0;
      const hasFineMap = hasFineRaw || hasFineRle;
      const hasGrainMap = Array.isArray(d.gm) && d.gm.length === 3;
      const hasShapes = Array.isArray(d.ss) && d.ss.length > 0;
      const hasShadeField = d.sm != null;
      const hasShadeMap = Array.isArray(d.sm) && d.sm.length === 3;
      const nuances = d.nu == null ? null : levelNuances(d.nu);
      if ((hasShadeField && !hasShadeMap) || (nuances && !hasShadeMap) || (!nuances && hasShadeField)) {
        throw new Error('Nuances et shadeMap valide doivent être partagées ensemble');
      }
      if (!Array.isArray(d.p) || !d.c || !d.r ||
          (!hasMap && !hasFineMap && !hasGrainMap && !hasShapes)) return null;
      const rows = Math.min(16, Math.max(6, d.r | 0));
      if (rows % 2) return null;
      const cols = Math.min(16, Math.max(6, d.c | 0));
      let midRow = rows >> 1;
      if (d.mr != null) midRow = Math.min(rows - 4, Math.max(2, d.mr | 0));
      const decoded = {
        name: String(d.n || 'Niveau partagé').slice(0, 40),
        cols,
        rows,
        midRow,
        autoCapacity: d.ac === 1,
        map: String(d.m || '').split('|').map((s) => s.slice(0, 16)),
        pieces: d.p.slice(0, 24).map((p) => {
          if (!Array.isArray(p) || p.length < 2) throw new Error('Pièce invalide');
          const color = levelColor(p[1], palette, 'Pièce partagée');
          const piece = [String(p[0]).slice(0, 24), typeof p[1] === 'number' ? color : String(p[1]).slice(0, 8)];
          if (p.length === 3) throw new Error('Coordonnées incomplètes');
          if (p.length >= 4) {
            const x = p[2], y = p[3];
            if (!Number.isInteger(x) || !Number.isInteger(y) ||
                x < 0 || x >= cols || y < midRow || y >= rows) {
              throw new Error('Position initiale hors plateau');
            }
            piece.push(x, y);
          }
          return piece;
        }),
      };
      if (d.pal != null) decoded.palette = Palette.serialize(palette);
      if (Number.isInteger(d.tm) && d.tm > 0 && d.tm <= 9999) {
        decoded.targetMoves = d.tm;
      }
      if (hasGrainMap) {
        const w = Number(d.gm[0]), h = Number(d.gm[1]), data = d.gm[2];
        if (w !== cols * 10 || h !== midRow * 10 || typeof data !== 'string' || data.length > 200000) {
          throw new Error('grainMap partagée invalide');
        }
        MapCodec.decodeNumericCells(data, w, h, palette.length - 1);
        decoded.grainMap = { w, h, data };
        decoded.mapPpm = 1;
      }
      if (hasShadeMap) {
        const w = Number(d.sm[0]), h = Number(d.sm[1]), data = d.sm[2];
        if (w !== cols * 10 || h !== midRow * 10 || typeof data !== 'string' || data.length > 200000) {
          throw new Error('shadeMap partagée invalide');
        }
        MapCodec.decodeNumericCells(data, w, h, nuances.length);
        decoded.nuances = nuances;
        decoded.shadeMap = { w, h, data };
      }
      if (hasFineMap) {
        decoded.fineMap = hasFineRle
          ? MapCodec.decodeFineMap(d.fr, 160, 160)
          : d.fm.split('|').slice(0, 160).map((s) => s.slice(0, 160));
        decoded.mapPpm = Math.min(10, Math.max(1, d.mp | 0 || 1));
      }
      if (hasShapes) decoded.sandShapes = d.ss.slice(0, 64).map(cleanShape).filter(Boolean);
      if (Palette.colorIndex(d.bg, palette)) decoded.sandBackground = d.bg;
      return decoded;
    } catch (e) {
      return null;
    }
  }

  const api = { Game, encodeLevel, decodeLevel, PARAMS, DEFAULT_PARAMS, CHAR_TO_COLOR, Palette };
  global.SandyGame = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
