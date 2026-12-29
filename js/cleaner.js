// Solveur déterministe et nettoyage automatique, partagé navigateur / Node.
// Objectif principal : minimiser les glisser-déposer de blocs (moveCount), pas
// leur distance. La planification travaille sur un clone ; chaque candidat est
// validé par rejeu strict de chemins légaux et des ticks de sédimentation.
(function (global) {
  'use strict';

  const { Game, PARAMS } = global.SandyGame || require('./game.js');

  function snap(g) {
    return {
      cell: g.sand.cell.slice(), counts: g.sand.counts.slice(),
      sandCount: g.sand.sandCount, tick: g.sand.tick, seed: g.sand.seed,
      shade: g.sand.shade.slice(), mom: g.sand.mom.slice(),
      momDir: g.sand.momDir.slice(), moved: g.sand.moved,
      lastAbsorbed: g.lastAbsorbed,
      pieces: g.pieces.map((p) => ({
        state: p.state, x: p.x, y: p.y,
        mods: p.mods ? p.mods.map((m) => ({ ...m })) : null,
      })),
      occ: g.occ.slice(), won: g.won, settledTicks: g.settledTicks,
      moveCount: g.moveCount,
    };
  }

  function restore(g, sn) {
    g.sand.cell.set(sn.cell); g.sand.counts.set(sn.counts);
    g.sand.shade.set(sn.shade);
    g.sand.mom.set(sn.mom); g.sand.momDir.set(sn.momDir);
    g.sand.moved = sn.moved; g.lastAbsorbed = sn.lastAbsorbed;
    g.sand.sandCount = sn.sandCount; g.sand.tick = sn.tick; g.sand.seed = sn.seed;
    for (const p of g.pieces) {
      const o = sn.pieces[p.id];
      p.state = o.state; p.x = o.x; p.y = o.y;
      p.mods = o.mods ? o.mods.map((m) => ({ ...m })) : null;
    }
    g.occ.set(sn.occ); g.won = sn.won; g.settledTicks = sn.settledTicks;
    g.moveCount = sn.moveCount || 0;
  }

  function settle(g, max) {
    let st = 0;
    while (!g.won && st < (max || 800)) {
      g.update();
      st++;
      if (g.settledTicks > 40) break;
    }
    return st;
  }

  function buildTables(g) {
    const MID = g.sand.MID, W = g.sand.W, ppm = g.ppm;
    const colCnt = [], floorCnt = [];
    for (let c = 0; c < g.sand.cols; c++) {
      colCnt.push(new Array(g.sand.counts.length).fill(0));
      floorCnt.push(new Array(g.sand.counts.length).fill(0));
      for (let k = 0; k < ppm; k++) {
        const x = c * ppm + k;
        for (let y = 0; y < MID; y++) {
          const v = g.sand.cell[y * W + x];
          if (v) colCnt[c][v]++;
        }
        const f = g.sand.cell[(MID - 1) * W + x];
        if (f) floorCnt[c][f]++;
      }
    }
    return { colCnt, floorCnt };
  }

  function staticScore(g, piece, mx, my, tbl) {
    let align = 0, line1 = 0;
    const seenCol = new Set();
    for (const [dx, dy] of piece.cells) {
      const col = mx + dx;
      align += tbl.colCnt[col][piece.color];
      if (dy === 0 && my === g.midRow && !seenCol.has(col)) {
        seenCol.add(col);
        line1 += tbl.floorCnt[col][piece.color];
      }
    }
    return { align, line1, value: line1 * 2 + align };
  }

  function floodReach(g, piece) {
    const w = Math.max(...piece.cells.map((c) => c[0])) + 1;
    const h = Math.max(...piece.cells.map((c) => c[1])) + 1;
    const seen = new Set([piece.x + ',' + piece.y]);
    const out = [];
    const q = [[piece.x, piece.y]];
    while (q.length) {
      const [x, y] = q.shift();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < g.midRow || nx + w - 1 >= g.sand.cols || ny + h - 1 >= g.sand.rows) continue;
        const k = nx + ',' + ny;
        if (seen.has(k)) continue;
        if (!g.canPlace(piece, nx, ny)) continue;
        seen.add(k);
        out.push({ x: nx, y: ny });
        q.push([nx, ny]);
      }
    }
    return out;
  }

  // Chemin BFS de positions légales, autres pièces fixes. Le tableau retourné
  // contient la position de départ puis chaque case module franchie.
  function findPath(g, piece, targetX, targetY) {
    if (!piece || piece.state !== 'board' || !g.canPlace(piece, targetX, targetY)) return null;
    const w = Math.max(...piece.cells.map((c) => c[0])) + 1;
    const h = Math.max(...piece.cells.map((c) => c[1])) + 1;
    const startKey = piece.x + ',' + piece.y;
    const targetKey = targetX + ',' + targetY;
    if (startKey === targetKey) return [{ x: piece.x, y: piece.y }];
    const prev = new Map([[startKey, null]]);
    const q = [[piece.x, piece.y]];
    let found = false;
    for (let qi = 0; qi < q.length && !found; qi++) {
      const [x, y] = q[qi];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < g.midRow || nx + w - 1 >= g.sand.cols || ny + h - 1 >= g.sand.rows) continue;
        const key = nx + ',' + ny;
        if (prev.has(key) || !g.canPlace(piece, nx, ny)) continue;
        prev.set(key, [x, y]);
        if (key === targetKey) { found = true; break; }
        q.push([nx, ny]);
      }
    }
    if (!prev.has(targetKey)) return null;
    const path = [];
    let key = targetKey;
    while (key !== null) {
      const [x, y] = key.split(',').map(Number);
      path.push({ x, y });
      const p = prev.get(key);
      key = p ? p[0] + ',' + p[1] : null;
    }
    path.reverse();
    return path;
  }

  // Vrai si chaque couleur encore présente dans le sable a exactement un bloc
  // sur le plateau. Les couleurs sans sable et les blocs déjà partis sont ignorés.
  function canClean(g) {
    if (!g || g.won || g.sand.sandCount === 0) return false;
    for (let color = 1; color < g.sand.counts.length; color++) {
      if (g.sand.counts[color] === 0) continue;
      let blocks = 0;
      for (const p of g.pieces) {
        if (p.state === 'board' && p.color === color) blocks++;
      }
      if (blocks !== 1) return false;
    }
    return true;
  }

  // Mode temporaire demandé : nettoyage utilisable pendant toute la partie.
  // canClean ci-dessus conserve le critère de fin de partie pour une limitation future.
  function canStartCleaning(g) {
    return !!g && !g.won && g.sand.sandCount > 0;
  }

  function shuffledIds(ids, rng) {
    const out = ids.slice();
    for (let k = out.length - 1; k > 0; k--) {
      const j = Math.floor(rng() * (k + 1));
      const t = out[k]; out[k] = out[j]; out[j] = t;
    }
    return out;
  }

  function randomTarget(game, piece, optionsAt, tbl, rng, targetPool) {
    if (targetPool > 0) {
      const ranked = optionsAt.map((r) => ({
        x: r.x, y: r.y,
        value: staticScore(game, piece, r.x, r.y, tbl).value,
      })).sort((a, b) => b.value - a.value || a.y - b.y || a.x - b.x);
      return ranked[Math.floor(rng() * Math.min(targetPool, ranked.length))];
    }
    return optionsAt[Math.floor(rng() * optionsAt.length)];
  }

  // Applique des cibles en vérifiant le chemin complet à chaque étape. Une
  // suppression dans une configuration peut laisser un bloc sur le passage :
  // dans ce cas la configuration candidate est rejetée, jamais téléportée.
  function applyTargets(game, targets, lastFrom) {
    const applied = [];
    for (const target of targets) {
      const piece = game.pieces[target.pieceId];
      if (!piece || piece.state !== 'board') return null;
      if (piece.x === target.x && piece.y === target.y) continue;
      const fromX = piece.x, fromY = piece.y;
      if (!findPath(game, piece, target.x, target.y) ||
          !game.place(piece, target.x, target.y)) return null;
      applied.push({
        pieceId: target.pieceId, fromX, fromY, x: target.x, y: target.y,
      });
      if (lastFrom) lastFrom.set(target.pieceId, [fromX, fromY]);
    }
    return applied;
  }

  // Déblocage borné : plusieurs configurations déterministes sont comparées par
  // absorption, puis les déplacements superflus sont retirés un à un. Chaque
  // suppression doit préserver le chemin, la légalité et l'absorption choisie.
  function randomRelief(game, sn, before, tbl, rng, lastFrom, options, settleMax) {
    const movableIds = game.pieces.filter((p) => p.state === 'board').map((p) => p.id);
    if (movableIds.length === 0) return null;
    const attempts = options.randomAttempts || 12;
    const targetPool = options.targetPool || 0;
    let chosen = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      restore(game, sn);
      const targets = [];
      for (const id of shuffledIds(movableIds, rng)) {
        const piece = game.pieces[id];
        const reachable = floodReach(game, piece);
        if (reachable.length === 0) continue;
        const pick = randomTarget(game, piece, reachable, tbl, rng, targetPool);
        targets.push({ pieceId: id, x: pick.x, y: pick.y });
        if (!game.place(piece, pick.x, pick.y)) {
          throw new Error('Configuration de déblocage illégale');
        }
      }
      settle(game, Math.min(400, settleMax));
      const abs = before - game.sand.sandCount;
      if (!chosen || abs > chosen.abs) chosen = { abs, targets };
      if (game.won) break;
    }
    if (!chosen) return null;

    if (chosen.abs > 0 && chosen.targets.length > 1) {
      const ratio = options.pruneRatio == null ? 1 : options.pruneRatio;
      const requiredAbs = Math.max(1, Math.ceil(chosen.abs * ratio));
      let kept = chosen.targets.slice();
      for (let pass = 0; pass < 2; pass++) {
        let changed = false;
        for (let i = kept.length - 1; i >= 0; i--) {
          const trial = kept.slice(0, i).concat(kept.slice(i + 1));
          restore(game, sn);
          if (!applyTargets(game, trial, null)) continue;
          settle(game, Math.min(400, settleMax));
          const abs = before - game.sand.sandCount;
          if (abs >= requiredAbs || game.won) {
            kept = trial;
            changed = true;
          }
        }
        if (!changed) break;
      }
      chosen.targets = kept;
    }

    restore(game, sn);
    const placements = applyTargets(game, chosen.targets, lastFrom);
    if (!placements) throw new Error('Configuration de déblocage illégale');
    const settleTicks = settle(game, Math.min(400, settleMax));
    return {
      placements, settleTicks, abs: before - game.sand.sandCount,
    };
  }

  function solveGameSingle(game, options = {}) {
    const levelDef = game.level;
    const maxRounds = options.maxRounds || 2000;
    const settleMax = options.settleMax || 600;
    const poolLimit = options.poolLimit || 12;
    const stuckLimit = options.stuckLimit || 80;
    let elapsedTicks = 0, tick90 = null, tick95 = null, tick99 = null;
    const plan = [];
    const trackProgress = () => {
      const remaining = game.sand.sandCount / Math.max(1, game.initialSand);
      if (tick90 === null && remaining <= 0.10) tick90 = elapsedTicks;
      if (tick95 === null && remaining <= 0.05) tick95 = elapsedTicks;
      if (tick99 === null && remaining <= 0.01) tick99 = elapsedTicks;
    };
    const initialTicks = settle(game, settleMax);
    elapsedTicks += initialTicks;
    trackProgress();
    let rounds = 0, stuckRounds = 0;
    let rs = 2166136261;
    for (const ch of levelDef.name) { rs ^= ch.charCodeAt(0); rs = Math.imul(rs, 16777619); }
    rs = rs >>> 0 || 1;
    const rng = () => {
      rs ^= rs << 13; rs ^= rs >>> 17; rs ^= rs << 5;
      return (rs >>> 0) / 4294967296;
    };
    const lastFrom = new Map();
    while (!game.won && rounds++ < maxRounds) {
      if (game.sand.sandCount === 0) break;
      const contactColors = new Set();
      for (let x = 0; x < game.sand.W; x++) {
        const c = game.sand.cell[(game.sand.MID - 1) * game.sand.W + x];
        if (c) contactColors.add(c);
      }
      const tbl = buildTables(game);
      const seen = new Set();
      const cands = [];
      for (const piece of game.pieces) {
        if (piece.state !== 'board') continue;
        const cur = staticScore(game, piece, piece.x, piece.y, tbl);
        for (const r of floodReach(game, piece)) {
          const from = lastFrom.get(piece.id);
          if (from && from[0] === r.x && from[1] === r.y) continue;
          const key = piece.id + ':' + r.x + ',' + r.y;
          if (seen.has(key)) continue;
          seen.add(key);
          const sc = staticScore(game, piece, r.x, r.y, tbl);
          cands.push({
            piece, mx: r.x, my: r.y, value: sc.value, cur: cur.value,
            line1: sc.line1,
            absorbable: contactColors.has(piece.color) ? 1 : 0,
          });
        }
      }
      if (cands.length === 0) break;
      cands.sort((a, b) =>
        (b.absorbable - a.absorbable) ||
        (b.line1 - a.line1) ||
        (b.value - a.value));
      const before = game.sand.sandCount;
      const sn = snap(game);
      let best = null;
      const pool = [];
      const byPiece = new Map();
      for (const c of cands) {
        const cur = byPiece.get(c.piece.id);
        if (!cur) { byPiece.set(c.piece.id, c); pool.push(c); }
      }
      for (const c of cands) {
        if (pool.length >= poolLimit) break;
        if (!pool.includes(c)) pool.push(c);
      }
      for (const c of pool) {
        restore(game, sn);
        game.place(c.piece, c.mx, c.my);
        settle(game, settleMax);
        const abs = before - game.sand.sandCount;
        const gain = abs * 1000 + c.value;
        if (!best || gain > best.gain) best = { ...c, abs, gain };
        if (game.won) break;
      }
      restore(game, sn);
      if (!best) break;
      if (best.abs <= 0) {
        const relief = randomRelief(
          game, sn, before, tbl, rng, lastFrom, options, settleMax);
        if (!relief) break;
        stuckRounds = relief.abs > 0 ? 0 : stuckRounds + 1;
        if (stuckRounds > stuckLimit) break;
        elapsedTicks += relief.settleTicks;
        plan.push({ placements: relief.placements, settleTicks: relief.settleTicks });
        trackProgress();
        continue;
      }
      stuckRounds = 0;
      const placement = {
        pieceId: best.piece.id, fromX: best.piece.x, fromY: best.piece.y,
        x: best.mx, y: best.my,
      };
      lastFrom.set(best.piece.id, [best.piece.x, best.piece.y]);
      game.place(best.piece, best.mx, best.my);
      const st = settle(game, settleMax);
      elapsedTicks += st;
      plan.push({ placements: [placement], settleTicks: st });
      trackProgress();
    }
    return {
      won: game.won,
      remaining: game.sand.sandCount,
      initialSand: game.initialSand,
      rounds: plan.length,
      elapsedTicks,
      tick90,
      tick95,
      tick99,
      queue95: tick95 === null ? null : elapsedTicks - tick95,
      boundarySlide: PARAMS.BOUNDARY_SLIDE,
      absorbForeignMax: PARAMS.ABSORB_FOREIGN_MAX,
      initialTicks,
      plan,
    };
  }

  function betterResult(candidate, current) {
    if (!current) return true;
    if (candidate.won !== current.won) return candidate.won;
    if (candidate.won && candidate.moveCount !== current.moveCount) {
      return candidate.moveCount < current.moveCount;
    }
    if (!candidate.won && candidate.remaining !== current.remaining) {
      return candidate.remaining < current.remaining;
    }
    if (candidate.pathSteps !== current.pathSteps) {
      return candidate.pathSteps < current.pathSteps;
    }
    return candidate.elapsedTicks < current.elapsedTicks;
  }

  // Portefeuille déterministe. Chaque candidat est rejoué depuis le même état
  // initial avant d'être comparé. Le score futur utilisera moveCount, jamais
  // pathSteps : un glisser-déposer long compte pour un seul mouvement.
  function solveGame(game, options = {}) {
    const initial = snap(game);
    const configurations = options.portfolio === false ? [{}] :
      (Array.isArray(options.portfolio) ? options.portfolio : [
        { targetPool: 0 }, { targetPool: 8 },
      ]);
    const alternatives = [];
    let best = null;
    for (let i = 0; i < configurations.length; i++) {
      restore(game, initial);
      const config = configurations[i] || {};
      const result = solveGameSingle(game, Object.assign({}, options, config));
      const validationGame = new Game(game.level);
      restore(validationGame, initial);
      const checked = replayPlan(validationGame, result);
      result.won = checked.ok;
      result.remaining = checked.remaining;
      result.moveCount = checked.moveCount;
      result.pathSteps = checked.pathSteps;
      result.strategy = config.targetPool || 0;
      alternatives.push({
        strategy: result.strategy, won: result.won, remaining: result.remaining,
        moveCount: result.moveCount, pathSteps: result.pathSteps,
        elapsedTicks: result.elapsedTicks,
      });
      if (betterResult(result, best)) best = result;
    }
    if (best) {
      restore(game, initial);
      const checked = replayPlan(game, best);
      best.won = checked.ok;
      best.remaining = checked.remaining;
      best.moveCount = checked.moveCount;
      best.pathSteps = checked.pathSteps;
      best.alternatives = alternatives;
    }
    return best;
  }

  function solveLevel(levelDef, options = {}) {
    return solveGame(new Game(levelDef), options);
  }

  // Planifie depuis l'état courant sans modifier la partie live.
  function planCleaning(game, options = {}) {
    const clone = new Game(game.level);
    restore(clone, snap(game));
    return solveGame(clone, options);
  }

  function replayRound(game, round, metrics) {
    for (const placement of round.placements) {
      const piece = game.pieces[placement.pieceId];
      if (!piece || piece.state !== 'board' || piece.x !== placement.fromX || piece.y !== placement.fromY) {
        return { ok: false, reason: 'piece', placement };
      }
      const path = findPath(game, piece, placement.x, placement.y);
      if (!path) return { ok: false, reason: 'path', placement };
      for (let i = 1; i < path.length; i++) {
        if (!game.placeStep(piece, path[i].x, path[i].y)) {
          return { ok: false, reason: 'move', placement };
        }
        // Le premier pas réel valide le glisser-déposer logique ; les pas
        // suivants sont uniquement son animation et ne changent pas le score.
        if (i === 1) game.recordMove(piece, placement.fromX, placement.fromY);
      }
      if (metrics && path.length > 1) {
        metrics.moveCount++;
        metrics.pathSteps += path.length - 1;
      }
    }
    for (let i = 0; i < round.settleTicks && !game.won; i++) game.update();
    return { ok: true };
  }

  function replayPlan(game, result) {
    const metrics = { moveCount: 0, pathSteps: 0 };
    for (let i = 0; i < result.initialTicks && !game.won; i++) game.update();
    if (!game.won) {
      for (const round of result.plan) {
        const r = replayRound(game, round, metrics);
        if (!r.ok) return Object.assign(r, {
          won: game.won, remaining: game.sand.sandCount,
          moveCount: metrics.moveCount, pathSteps: metrics.pathSteps,
        });
        if (game.won) break;
      }
    }
    return {
      ok: game.won, won: game.won, remaining: game.sand.sandCount,
      rounds: result.plan.length, moveCount: metrics.moveCount, pathSteps: metrics.pathSteps,
    };
  }

  // Lecteur pas-à-pas. Pendant les déplacements, aucun update() n'est appelé :
  // seuls les ticks de sédimentation enregistrés font avancer la physique.
  class CleanerPlayer {
    constructor(game, options = {}) {
      this.game = game;
      this.moveDelayTicks = Math.max(0, options.moveDelayTicks == null ? 5 : options.moveDelayTicks);
      this.settlePerTick = Math.max(1, options.settlePerTick || 1);
      this.solverOptions = options.solver || {};
      this.onError = options.onError || null;
      this.active = false;
      this.phase = 'idle';
      this.result = null;
      this.error = null;
    }

    start(precomputed) {
      if (this.active) return { started: false, reason: 'active' };
      if (!canStartCleaning(this.game)) return { started: false, reason: 'ineligible' };
      if (precomputed && (!Array.isArray(precomputed.plan) || !Number.isFinite(precomputed.initialTicks))) {
        return { started: false, reason: 'invalid' };
      }
      const result = precomputed || planCleaning(this.game, this.solverOptions);
      this.result = result;
      if (!result.won) {
        this.phase = 'idle';
        return { started: false, reason: 'unsolved', result };
      }
      this.active = true;
      this.error = null;
      this.roundIndex = 0;
      this.placementIndex = 0;
      this.path = null;
      this.pathIndex = 0;
      this.cooldown = 0;
      if (result.initialTicks > 0) {
        this.phase = 'settle';
        this.ticksRemaining = result.initialTicks;
        this.settleNext = 'initial';
      } else {
        this._prepareRound();
      }
      return { started: true };
    }

    stop() {
      this.active = false;
      this.phase = 'idle';
      this.path = null;
    }

    _fail(reason) {
      this.active = false;
      this.phase = 'error';
      this.error = reason;
      this.path = null;
      if (this.onError) this.onError(reason);
    }

    _prepareRound() {
      this.placementIndex = 0;
      this.path = null;
      this.pathIndex = 0;
      this.cooldown = 0;
      if (this.roundIndex >= this.result.plan.length) {
        if (this.game.won) {
          this.active = false;
          this.phase = 'won';
        } else {
          this._fail('incomplete');
        }
        return;
      }
      this._preparePlacement();
    }

    _preparePlacement() {
      const round = this.result.plan[this.roundIndex];
      while (this.placementIndex < round.placements.length) {
        const placement = round.placements[this.placementIndex];
        const piece = this.game.pieces[placement.pieceId];
        if (!piece || piece.state !== 'board' || piece.x !== placement.fromX || piece.y !== placement.fromY) {
          this._fail('piece');
          return;
        }
        const path = findPath(this.game, piece, placement.x, placement.y);
        if (!path) {
          this._fail('path');
          return;
        }
        this.path = path;
        this.pathIndex = 1;
        this.phase = 'move';
        this.cooldown = 0;
        if (path.length > 1) return;
        this.placementIndex++;
      }
      this.phase = 'settle';
      this.ticksRemaining = round.settleTicks;
      this.settleNext = 'round';
      this.path = null;
      if (this.ticksRemaining <= 0) this._finishSettle();
    }

    _finishSettle() {
      if (this.game.won) {
        this.active = false;
        this.phase = 'won';
        return;
      }
      if (this.settleNext === 'initial') {
        this.roundIndex = 0;
        this._prepareRound();
      } else {
        this.roundIndex++;
        this._prepareRound();
      }
    }

    tick() {
      if (!this.active) return 'idle';
      if (this.game.won) {
        this.active = false;
        this.phase = 'won';
        return 'won';
      }
      if (this.phase === 'settle') {
        let n = 0;
        while (n < this.settlePerTick && this.ticksRemaining > 0 && this.active) {
          this.game.update();
          this.ticksRemaining--;
          n++;
          if (this.game.won) {
            this.active = false;
            this.phase = 'won';
            return 'won';
          }
        }
        if (this.active && this.ticksRemaining <= 0) this._finishSettle();
        return this.phase;
      }
      if (this.phase === 'move') {
        if (this.cooldown > 0) {
          this.cooldown--;
          return 'wait';
        }
        const round = this.result.plan[this.roundIndex];
        const placement = round.placements[this.placementIndex];
        const piece = this.game.pieces[placement.pieceId];
        const next = this.path && this.path[this.pathIndex];
        const firstStep = this.pathIndex === 1;
        if (!piece || !next || !this.game.placeStep(piece, next.x, next.y)) {
          this._fail('move');
          return 'error';
        }
        if (firstStep) this.game.recordMove(piece, placement.fromX, placement.fromY);
        this.pathIndex++;
        this.cooldown = this.moveDelayTicks;
        if (this.pathIndex >= this.path.length) {
          this.placementIndex++;
          this._preparePlacement();
        }
        return this.phase;
      }
      return this.phase;
    }
  }

  const api = {
    solveLevel, solveGame, solveGameSingle, snap, restore, settle, buildTables, staticScore, floodReach,
    findPath, canClean, canStartCleaning, planCleaning, replayRound, replayPlan, CleanerPlayer,
  };
  global.SandyCleaner = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
