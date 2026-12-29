// Sandy Shades — niveaux intégrés.
// Les motifs sont définis à la résolution du grain : polygones vectoriels ou
// fineMap (un caractère par grain). Les anciennes cartes ASCII par modules
// restent acceptées par Game pour les URL de partage historiques.
// Pièces : [clé de forme, couleur, x?, y?] — G/R/Y/B/P/K, avec K = noir.
// Les coordonnées initiales sont en modules, dans la moitié basse. Sans elles,
// Game conserve le placement automatique historique. `sandBackground` remplit
// le tableau avant peinture et est préservé dans les URL de partage.
(function (global) {
  'use strict';

  const mod = (value, modulus) => ((value % modulus) + modulus) % modulus;

  // Chaque tableau est d'abord rempli de noir, puis son motif est peint
  // par-dessus. Six blocs O4 donnent 2 400 grains de capacité noire, sans
  // figer le sable. Leurs positions font partie du puzzle de chaque niveau.
  const blackFillPieces = (positions) => positions.map(([x, y]) => ['tetrominoO4', 'K', x, y]);

  // La plage : cinq bandes dont les frontières internes ondulent doucement.
  // Les bords extérieurs restent fixes ; les régions partagent exactement les
  // mêmes points de frontière, sans coutures ni chevauchement de surface.
  function bandShapes(amplitude) {
    const bases = [0, 30, 50, 70, 90, 120];
    const colors = ['G', 'R', 'Y', 'B', 'P'];
    const shapes = [];
    for (let i = 0; i < colors.length; i++) {
      const left = [], right = [];
      for (let y = 0; y <= 40; y++) {
        const wave = amplitude * Math.sin(y / 40 * Math.PI * 2);
        left.push([bases[i] + (i === 0 ? 0 : wave), y]);
        right.push([bases[i + 1] + (i === colors.length - 1 ? 0 : wave), y]);
      }
      shapes.push({ type: 'polygon', color: colors[i], points: left.concat(right.reverse()) });
    }
    return shapes;
  }

  // Les diagonales : rayures continues de pente 1, périodiques sur 120 grains.
  // Les largeurs 30/20/20/20/30 conservent les comptes des anciens modules
  // 3/2/2/2/3, mais les frontières ne sont plus alignées sur des carrés.
  function diagonalShapes(slope) {
    const colors = ['G', 'R', 'Y', 'B', 'P'];
    const widths = [30, 20, 20, 20, 30];
    const shapes = [];
    for (let period = -3; period <= 3; period++) {
      let start = period * 120;
      for (let i = 0; i < colors.length; i++) {
        const a = start, b = start + widths[i];
        start = b;
        shapes.push({ type: 'polygon', color: colors[i], points: [
          [a, 0], [b, 0], [b - slope * 40, 40], [a - slope * 40, 40],
        ] });
      }
    }
    return shapes;
  }

  // L'éventail conserve sa carte source et ses largeurs 1, 3, 6, 10 modules,
  // mais chaque grain est échantillonné après une déformation horizontale
  // continue. C'est une fineMap de 120 × 40, pas une carte de 12 × 4 blocs.
  function variableDiagFineMap() {
    const source = [
      'YRBPGRBPGRBP',
      'PYYYPGRBPGRB',
      'BPYYYYYYBPGR',
      'RBYYYYYYYYYY',
    ];
    const rows = [];
    for (let y = 0; y < 40; y++) {
      let row = '';
      for (let x = 0; x < 120; x++) {
        const sx = mod(x + 0.5 + 4 * Math.sin((y + 0.5) / 40 * Math.PI * 2), 120);
        const sy = y + 0.5;
        row += source[Math.floor(sy / 10)][Math.floor(sx / 10)];
      }
      rows.push(row);
    }
    return rows;
  }

  // Smiley vectoriel : les coordonnées sont en grains (120 × 60 pour la
  // moitié haute), pas en modules. Le pourtour noir est du sable ordinaire :
  // il tombe, glisse et doit être absorbé par les blocs noirs du niveau.
  function smileyShapes() {
    return [
      { type: 'ellipse', cx: 60, cy: 29, rx: 57, ry: 27.75, color: 'Y' },
      { type: 'ellipse', cx: 43, cy: 20, rx: 7, ry: 9, color: 'B' },
      { type: 'ellipse', cx: 77, cy: 20, rx: 7, ry: 9, color: 'B' },
      { type: 'arc', cx: 60, cy: 31, rx: 32, ry: 21,
        start: Math.PI * 0.12, end: Math.PI * 0.88, width: 10.25, color: 'B' },
      // Anneau dernier : il dessine un contour net autour du visage.
      { type: 'ellipse', cx: 60, cy: 29, rx: 60, ry: 30.75, width: 3, color: 'K' },
    ];
  }

  const SAND_COLORS = ['G', 'R', 'Y', 'B', 'P'];

  // Dunes horizontales sur 48 grains, avec un fond noir jouable sur les 12
  // derniers. Les cinq régions restent continues après la sédimentation.
  function duneShapes() {
    const height = 48;
    const bases = Array.from({ length: 6 }, (_, i) => i * height / 5);
    const boundaries = bases.map((base, b) => {
      const points = [];
      for (let x = 0; x <= 120; x++) {
        const phase = x / 120 * Math.PI * 2 + b * 0.42;
        const scale = height / 60;
        const wave = scale * (3.2 * Math.sin(phase) + 1.1 * Math.sin(phase * 2));
        points.push([x, base + (b === 0 || b === 5 ? 0 : wave)]);
      }
      return points;
    });
    return SAND_COLORS.map((color, i) => ({ type: 'polygon', color,
      points: boundaries[i].concat(boundaries[i + 1].slice().reverse()) }));
  }

  // Failles obliques inversées, plus larges que les diagonales historiques.
  // Elles s'arrêtent à 40 grains et laissent 20 rangées de sable noir.
  function faultShapes() {
    const widths = [20, 30, 20, 30, 20], shapes = [];
    const slope = -1, height = 40;
    for (let period = -4; period <= 4; period++) {
      let start = period * 120;
      for (let i = 0; i < SAND_COLORS.length; i++) {
        const a = start, b = start + widths[i];
        start = b;
        shapes.push({ type: 'polygon', color: SAND_COLORS[i], points: [
          [a, 0], [b, 0], [b - slope * height, height], [a - slope * height, height],
        ] });
      }
    }
    return shapes;
  }

  // Bandes verticales à frontières partagées. Les zigzags ont des cassures
  // franches, les cascades des ondulations composées. Le liseré noir inférieur
  // est peint après les couleurs pour préserver exactement 12 rangées noires.
  function verticalWaveBands(triangle) {
    const bases = [0, 24, 48, 72, 96, 120];
    const boundaries = bases.map((base, b) => {
      const points = [];
      for (let y = 0; y <= 60; y++) {
        const phase = y / 60 * Math.PI * 2 + b * 0.38;
        const wave = triangle ? 6.5 * (2 / Math.PI) * Math.asin(Math.sin(phase)) :
          5.5 * Math.sin(phase) + 1.4 * Math.sin(phase * 2);
        points.push([base + (b === 0 || b === bases.length - 1 ? 0 : wave), y]);
      }
      return points;
    });
    const shapes = SAND_COLORS.map((color, i) => ({ type: 'polygon', color,
      points: boundaries[i].concat(boundaries[i + 1].slice().reverse()) }));
    shapes.push({ type: 'rect', x: 0, y: 48, w: 120, h: 12, color: 'K' });
    return shapes;
  }

  // Courants déformés continument, avec de grandes plages de couleur plutôt
  // que les petits modules de l'éventail historique.
  function currentFineMap() {
    const source = [
      'GGGGRRYYYBBP',
      'GGGRRRRYYYBP',
      'GGRRRRYYYYBP',
      'GRRRRYYYYYBP',
    ];
    const rows = [];
    for (let y = 0; y < 40; y++) {
      let row = '';
      for (let x = 0; x < 120; x++) {
        const sx = mod(x + 0.5 + 7 * Math.sin((y + 0.5) / 40 * Math.PI * 2) + 0.3 * y, 120);
        row += source[Math.floor((y + 0.5) / 10)][Math.floor(sx / 10)];
      }
      rows.push(row);
    }
    return rows;
  }

  // Croissant à trois couleurs : les grandes ellipses se chevauchent dans un
  // ordre fixe, puis deux cratères bleus sont peints sur le jaune restant.
  function crescentShapes() {
    return [
      { type: 'ellipse', cx: 60, cy: 30, rx: 56, ry: 29, color: 'Y' },
      { type: 'ellipse', cx: 82, cy: 20, rx: 49, ry: 26, color: 'K' },
      { type: 'ellipse', cx: 30, cy: 40, rx: 15, ry: 9, color: 'B' },
      { type: 'ellipse', cx: 20, cy: 20, rx: 8, ry: 6, color: 'B' },
    ];
  }

  const LEVELS = [
    {
      name: 'La plage',
      cols: 12,
      rows: 14,
      midRow: 6,
      autoCapacity: true,
      sandBackground: 'K',
      sandShapes: bandShapes(3),
      // Cinq modules de couleur et quatre modules noirs commencent au contact.
      // Le liseré noir de gauche ouvre le niveau ; les jaunes et les bleus
      // doivent libérer les colonnes avant que les bandes colorées descendent.
      pieces: [
        ['pentominoP5', 'G', 6, 8], ['pentominoL5', 'G', 2, 10], ['domino2', 'G', 6, 11],
        ['pentominoU5', 'R', 2, 12], ['trominoL3', 'R', 10, 12],
        ['pentominoL5', 'Y', 8, 10], ['trominoL3', 'Y', 5, 6],
        ['pentominoT5', 'B', 8, 6], ['trominoL3', 'B', 3, 11],
        ['pentominoU5', 'P', 0, 8], ['pentominoP5', 'P', 0, 11], ['domino2', 'P', 6, 7],
        ...blackFillPieces([[8, 12], [0, 6], [3, 8], [10, 8], [2, 6], [6, 12]]),
      ],
    },
    {
      name: 'L’éventail',
      cols: 12,
      rows: 14,
      midRow: 6,
      autoCapacity: true,
      sandBackground: 'K',
      fineMap: variableDiagFineMap(),
      // Les bleus puis les rouges ferment le haut ; deux modules noirs à
      // droite ouvrent le niveau. Les jaunes, nombreux, imposent un ordre de
      // libération plutôt qu'un remplissage simultané de tous les blocs.
      pieces: [
        ['pentominoU5', 'G', 7, 9],
        ['pentominoL5', 'R', 5, 6], ['domino2', 'R', 1, 13],
        ['pentominoP5', 'Y', 1, 9], ['pentominoL5', 'Y', 0, 12],
        ['pentominoT5', 'Y', 2, 8], ['pentominoI5', 'Y', 5, 11],
        ['tetrominoO4', 'B', 10, 9], ['tetrominoL4', 'B', 1, 6],
        ['pentominoU5', 'P', 5, 12], ['trominoL3', 'P', 8, 8],
        ...blackFillPieces([[0, 7], [10, 12], [5, 9], [6, 7], [8, 12], [10, 6]]),
      ],
    },
    {
      name: 'Les diagonales',
      cols: 12,
      rows: 14,
      midRow: 6,
      autoCapacity: true,
      sandBackground: 'K',
      sandShapes: diagonalShapes(1),
      // Les violets et les verts barrent le haut ; deux modules noirs à
      // gauche donnent le premier accès. Les disparitions ouvrent ensuite les
      // couloirs vers les diagonales, sans rotation des pièces.
      pieces: [
        ['pentominoI5', 'G', 4, 6], ['pentominoP5', 'G', 10, 6], ['domino2', 'G', 6, 10],
        ['pentominoL5', 'R', 2, 9], ['trominoL3', 'R', 0, 9],
        ['pentominoU5', 'Y', 2, 10], ['trominoL3', 'Y', 7, 7],
        ['pentominoT5', 'B', 5, 11], ['trominoL3', 'B', 7, 12],
        ['pentominoL5', 'P', 6, 9], ['pentominoP5', 'P', 10, 11], ['domino2', 'P', 2, 6],
        ...blackFillPieces([[3, 12], [10, 9], [1, 12], [0, 6], [2, 7], [5, 7]]),
      ],
    },
    {
      name: 'Le smiley',
      cols: 12,
      rows: 14,
      midRow: 6,
      autoCapacity: true,
      sandBackground: 'K',
      sandShapes: smileyShapes(),
      // Six modules jaunes masquent le noir initial, entre deux groupes de
      // blocs noirs déjà en contact. Le visage se dégage en déplaçant ces
      // couvercles et en libérant les bleus, sans changer les comptes de grains.
      pieces: [
        ['pentominoP5', 'Y', 9, 8], ['pentominoL5', 'Y', 0, 6], ['pentominoU5', 'Y', 3, 12],
        ['pentominoT5', 'Y', 4, 8], ['pentominoI5', 'Y', 0, 9], ['pentominoL5', 'Y', 5, 11],
        ['tetrominoO4', 'Y', 7, 9], ['tetrominoO4', 'Y', 7, 6], ['domino2', 'Y', 7, 13],
        ['pentominoU5', 'B', 0, 12], ['pentominoT5', 'B', 0, 10],
        ...blackFillPieces([[5, 6], [1, 7], [10, 12], [10, 10], [3, 10], [9, 6]]),
      ],
    },
  ];

  // Les dispositions structurées sont réutilisées comme points de départ des
  // nouveaux motifs. Les mélanges aléatoires testés pendant la conception
  // dégradèrent fortement les plans ; ils ne sont donc pas intégrés.
  function copyPieces(templateName) {
    const template = LEVELS.find((level) => level.name === templateName);
    if (!template) throw new Error('Modèle de niveau inconnu : ' + templateName);
    return template.pieces.map((piece) => piece.slice());
  }

  function additionalLevel(name, pattern, templateName) {
    return {
      name, cols: 12, rows: 14, midRow: 6,
      autoCapacity: true, sandBackground: 'K', ...pattern,
      pieces: copyPieces(templateName),
    };
  }

  LEVELS.push(
    additionalLevel('Les zigzags', { sandShapes: verticalWaveBands(true) }, 'La plage'),
    additionalLevel('Le croissant', { sandShapes: crescentShapes() }, 'Le smiley'),
    additionalLevel('Les cascades', { sandShapes: verticalWaveBands(false) }, 'Les diagonales'),
    additionalLevel('Les courants', { fineMap: currentFineMap(), mapPpm: 1 }, 'L’éventail'),
    additionalLevel('Les failles', { sandShapes: faultShapes() }, 'Les diagonales'),
    additionalLevel('Les dunes', { sandShapes: duneShapes() }, 'La plage'),
  );

  // Ordre de découverte historique conservé. Les cibles mesurées en v0.10.0
  // sont associées plus bas sans réordonner les niveaux ni prétendre à un par humain.
  const LEVEL_ORDER = [
    'Les zigzags', 'Le croissant', 'Le smiley', 'Les cascades', 'Les courants',
    'La plage', 'Les failles', 'Les diagonales', 'L’éventail', 'Les dunes',
  ];
  LEVELS.sort((a, b) => LEVEL_ORDER.indexOf(a.name) - LEVEL_ORDER.indexOf(b.name));

  // Cibles v0.10.0 mesurées avec le portefeuille par défaut après suppression
  // de l'absorption avant le premier mouvement. Ce sont des références
  // heuristiques rejouées strictement, pas des minimums prouvés ni des pars humains.
  const TARGET_MOVES = {
    'Les zigzags': 58, 'Le croissant': 52, 'Le smiley': 64, 'Les cascades': 68,
    'Les courants': 84, 'La plage': 74, 'Les failles': 108, 'Les diagonales': 112,
    'L’éventail': 123, 'Les dunes': 196,
  };
  for (const level of LEVELS) level.targetMoves = TARGET_MOVES[level.name];

  global.SandyLevels = LEVELS;
  if (typeof module !== 'undefined' && module.exports) module.exports = { LEVELS };
})(typeof window !== 'undefined' ? window : globalThis);
