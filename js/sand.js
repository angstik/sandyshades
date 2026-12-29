// Sandy Shades — moteur de sable « falling sand » pour la moitié supérieure.
// La ligne médiane (MID) est étanche : le sable ne descend jamais en dessous.
// La consommation par les polyominos est gérée par la couche Game (game.js).
// Les couleurs, noir compris, suivent exactement la même physique. Les anciens
// niveaux utilisent six indices ; un niveau enrichi peut en déclarer jusqu'à 255.
(function (global) {
  'use strict';

  const DEFAULT_MAX_COLORS = 6;
  const ABSOLUTE_MAX_COLORS = 255;

  class Sand {
    constructor(cols, rows, ppm, midRow, maxColors = DEFAULT_MAX_COLORS) {
      this.cols = cols;
      this.rows = rows;
      this.ppm = ppm;
      this.midRow = midRow == null ? rows >> 1 : midRow;
      this.W = cols * ppm;
      this.H = rows * ppm;
      this.MID = this.midRow * ppm; // première rangée particulaire de la zone basse
      this.maxColors = Math.max(1, Math.min(ABSOLUTE_MAX_COLORS, maxColors | 0 || DEFAULT_MAX_COLORS));
      this.cell = new Uint8Array(this.W * this.H); // 0 vide, 1..maxColors couleur
      this.shade = new Uint8Array(this.W * this.H); // 0..4 historique, ou index de nuance + 1
      this.explicitShades = false; // les niveaux à nuances conservent le PRNG historique
      this.counts = new Int32Array(this.maxColors + 1);
      this.sandCount = 0;
      this.moved = 0;
      this.tick = 0;
      this.seed = 0x9e3779b9;
      // Élan latéral (inertie) : un grain qui glisse en diagonale reçoit un
      // élan dans cette direction, qui s'estompe après n déplacements latéraux.
      this.momDir = new Int8Array(this.W * this.H); // -1 / 0 / +1
      this.mom = new Float32Array(this.W * this.H); // élan restant
      this.locked = new Uint8Array(this.W * this.H); // déjà déplacé ce step
      this.momSpan = 8;
      this.momDecay = 1;
      this.momMax = 5;
      // À une frontière, laisse un grain glisser vers une case vide dont
      // l'appui est de sa couleur. Jamais de glissement sur la ligne médiane.
      this.boundarySlide = true;
    }

    // PRNG déterministe (xorshift32) — simulation reproductible
    rand() {
      this.seed ^= this.seed << 13;
      this.seed ^= this.seed >>> 17;
      this.seed ^= this.seed << 5;
      return (this.seed >>> 0) / 4294967296;
    }

    idx(x, y) { return y * this.W + x; }
    insideSand(x, y) { return x >= 0 && x < this.W && y >= 0 && y < this.MID; }

    clearGrain(i) {
      const c = this.cell[i];
      if (!c) return 0;
      this.counts[c]--;
      this.sandCount--;
      this.cell[i] = 0;
      this.shade[i] = 0;
      this.mom[i] = 0;
      this.momDir[i] = 0;
      return c;
    }

    // Pose ou remplace un grain, quelle que soit sa couleur. Cette méthode est
    // utilisée par le rasteriseur vectoriel pour gérer les chevauchements.
    putGrain(x, y, color) {
      if (!this.insideSand(x, y) || !Number.isInteger(color) || color <= 0 || color > this.maxColors) return false;
      const i = this.idx(x, y);
      if (this.cell[i] === color) return false;
      if (this.cell[i]) this.clearGrain(i);
      this.cell[i] = color;
      const randomShade = Math.floor(this.rand() * 5); // consommation PRNG inchangée
      this.shade[i] = this.explicitShades ? 0 : randomShade;
      this.counts[color]++;
      this.sandCount++;
      return true;
    }

    addGrain(x, y, color) {
      if (!this.insideSand(x, y) || this.cell[this.idx(x, y)]) return false;
      return this.putGrain(x, y, color);
    }

    // Remplit ou repeint le module (cx, cy) de la moitié haute. Conservé pour
    // les anciens niveaux ; putGrain permet de peindre par-dessus un fond.
    addSandModule(cx, cy, color) {
      const p = this.ppm;
      const x0 = cx * p, y0 = cy * p;
      for (let y = 0; y < p; y++) {
        for (let x = 0; x < p; x++) this.putGrain(x0 + x, y0 + y, color);
      }
    }

    // Absorbe le grain (x, y) s'il est de la couleur attendue. Le noir (6)
    // suit cette règle comme les autres : seul un bloc noir peut l'absorber.
    absorb(x, y, color) {
      if (!this.insideSand(x, y)) return false;
      const i = this.idx(x, y);
      if (this.cell[i] !== color) return false;
      this.clearGrain(i);
      return true;
    }

    cellAt(x, y) {
      if (!this.insideSand(x, y)) return 0;
      return this.cell[this.idx(x, y)];
    }

    momentumFor(y) {
      return Math.max(1, Math.min(this.momMax,
        1 + Math.floor((this.MID - 1 - y) / this.momSpan)));
    }

    // Déplace le grain (x,y) -> (nx,ny) en transportant son élan et sa teinte.
    moveGrain(x, y, nx, ny) {
      const W = this.W;
      const i = y * W + x, j = ny * W + nx;
      const c = this.cell[i];
      this.cell[j] = c; this.cell[i] = 0;
      this.shade[j] = this.shade[i]; this.shade[i] = 0;
      this.momDir[j] = this.momDir[i]; this.momDir[i] = 0;
      this.mom[j] = this.mom[i]; this.mom[i] = 0;
      return j;
    }

    // Gravité, élan latéral prioritaire, puis diagonales. Aucun traitement
    // particulier n'est appliqué à la couleur noire.
    step() {
      const { W, cell, MID, momDir, mom, locked } = this;
      locked.fill(0);
      const move = (x, y, nx, ny) => {
        const j = this.moveGrain(x, y, nx, ny);
        locked[j] = 1;
        return j;
      };
      let moved = 0;
      for (let y = MID - 1; y >= 0; y--) {
        const atFloor = y === MID - 1;
        for (let n = 0; n < W; n++) {
          const x = (this.tick & 1) === 0 ? n : W - 1 - n;
          const i = y * W + x;
          if (locked[i]) continue;
          const c = cell[i];
          if (c === 0) continue;
          if (!atFloor && cell[i + W] === 0) {
            move(x, y, x, y + 1); moved++;
            continue;
          }
          if (mom[i] > 0 && momDir[i] !== 0) {
            const d = momDir[i];
            const nx = x + d;
            let ok = false;
            if (nx >= 0 && nx < W && cell[y * W + nx] === 0) {
              if (atFloor) {
                ok = false;
              } else if (cell[(y + 1) * W + nx] === 0) {
                ok = true;
              }
            }
            if (ok) {
              const left = mom[i] - this.momDecay;
              const j = move(x, y, nx, y);
              mom[j] = left > 0 ? left : 0;
              momDir[j] = left > 0 ? d : 0;
              moved++;
              continue;
            }
            mom[i] = 0; momDir[i] = 0;
          }
          // Frontière dirigée : au-dessus de la médiane, un grain posé sur une
          // couleur étrangère peut glisser dans une case latérale vide si son
          // nouvel appui est de sa propre couleur. Ce choix évite les
          // oscillations d'une règle neutre qui autoriserait aussi le retour.
          // Aucun grain n'est échangé et aucune couleur n'est modifiée.
          if (!atFloor && this.boundarySlide && cell[i + W] !== 0) {
            const first = ((x + this.tick) & 1) === 0 ? -1 : 1;
            let boundarySlid = false;
            for (const d of [first, -first]) {
              const nx = x + d;
              if (nx < 0 || nx >= W) continue;
              const j = y * W + nx, below = j + W;
              const boundary = cell[j] === 0 && cell[below] === c && cell[i + W] !== c;
              if (boundary) {
                const j2 = move(x, y, nx, y);
                momDir[j2] = d;
                mom[j2] = this.momentumFor(y);
                moved++;
                boundarySlid = true;
                break;
              }
            }
            if (boundarySlid) continue;
          }

          if (!atFloor) {
            const first = this.rand() < 0.5 ? -1 : 1;
            let slid = false;
            for (const d of [first, -first]) {
              const nx = x + d;
              if (nx < 0 || nx >= W) continue;
              const j = y * W + nx;
              if (cell[j] === 0 && cell[j + W] === 0) {
                const j2 = move(x, y, nx, y + 1);
                momDir[j2] = d;
                mom[j2] = this.momentumFor(y);
                moved++;
                slid = true;
                break;
              }
            }
            if (slid) continue;
          }
        }
      }
      this.moved = moved;
      this.tick++;
    }
  }

  Sand.DEFAULT_MAX_COLORS = DEFAULT_MAX_COLORS;
  Sand.MAX_COLORS = ABSOLUTE_MAX_COLORS;
  global.SandySand = Sand;
  if (typeof module !== 'undefined' && module.exports) module.exports = { Sand };
})(typeof window !== 'undefined' ? window : globalThis);
