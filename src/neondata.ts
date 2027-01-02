import { cr } from './spline';
import type { TrackDef } from './track';

/**
 * Neon Divide: havenstad. X oost, Y noord, straatniveau op 1500, water op 1495.
 * [knoop, x, y, zPresent, breedtePresent, zFuture, breedteFuture]
 */
export const STREET = 1500, SEA = 1495;
const P: [string, number, number, number, number, number, number][] = [
  // Stadsplein
  ['N0', 800, 1215, 1500, 30, 1500, 30], ['a1', 650, 1216, 1500, 34, 1500, 34], ['a2', 510, 1200, 1500, 30, 1500, 30], ['a3', 415, 1135, 1500, 24, 1500, 26],
  ['a4', 400, 1050, 1500, 20, 1500, 24], ['a5', 475, 985, 1500, 20, 1500, 22], ['a6', 600, 968, 1500, 20, 1500, 22], ['N1', 730, 985, 1500, 22, 1502, 22],
  // Parkeergarage / neonsnelweg
  ['b1', 850, 1020, 1496, 16, 1508, 19], ['b2', 960, 1000, 1492.5, 21, 1514, 20], ['b3', 1030, 920, 1492.5, 21, 1516, 20], ['b4', 1120, 870, 1492.5, 21, 1516, 20],
  ['b5', 1230, 890, 1492.5, 21, 1515, 20], ['b6', 1330, 850, 1493, 18, 1513, 20], ['b7', 1350, 750, 1497, 16, 1507, 19], ['N2', 1280, 675, 1500, 20, 1500, 20],
  // Breuk tussen de tijdlijnen
  ['c1', 1180, 640, 1500, 20, 1500, 20], ['c2', 1080, 650, 1500, 20, 1500, 20], ['N3', 1000, 625, 1500, 20, 1504, 20],
  // Bouwwerf / magneethelling
  ['d1', 900, 640, 1501.5, 17, 1510, 18], ['d2', 810, 700, 1499.5, 18, 1517, 18], ['d3', 710, 720, 1501, 20, 1513, 20], ['N4', 610, 680, 1500, 22, 1509, 22],
  // Anker
  ['g1', 500, 632, 1500, 14, 1508, 15], ['g2', 432, 530, 1500, 14, 1508, 15], ['N5', 480, 420, 1500, 18, 1506, 18],
  // Haven
  ['N6', 560, 315, 1500, 22, 1500, 22], ['e2', 660, 265, 1500, 25, 1500, 26], ['e3', 775, 262, 1500, 25, 1500, 26], ['N7', 880, 215, 1500, 20, 1500, 20], ['e5', 1000, 180, 1500, 20, 1500, 22],
  ['N8', 1120, 200, 1500, 20, 1503, 22],
  // Instortende brug / skyline
  ['f0', 1260, 230, 1504, 14, 1511, 20], ['f1', 1380, 260, 1508, 13, 1520, 20], ['f2', 1490, 330, 1510, 13, 1526, 20], ['f3', 1550, 440, 1510, 13, 1524, 20], ['f4', 1560, 560, 1505, 15, 1512, 20],
  ['N9', 1545, 680, 1500, 20, 1503, 22],
  // Boulevard
  ['h1', 1565, 800, 1500, 22, 1500, 24], ['h2', 1555, 930, 1500, 22, 1500, 24], ['h3', 1495, 1060, 1500, 24, 1500, 26], ['h4', 1390, 1155, 1500, 26, 1500, 28], ['h5', 1250, 1208, 1500, 28, 1500, 30],
  ['h6', 1100, 1220, 1500, 30, 1500, 30], ['h7', 950, 1217, 1500, 30, 1500, 30],
];
const pt = P.map((p) => ({ x: p[1], y: p[2] })), N = pt.length, at = (i: number) => pt[(i + N) % N], fine: { s: number; x: number; y: number }[] = [], S: Record<string, number> = {};
let lap = 0; for (let i = 0; i < N; i++) { S[P[i][0]] = lap; for (let k = 0; k < 48; k++) { const a = cr(at(i - 1), at(i), at(i + 1), at(i + 2), k / 48), b = cr(at(i - 1), at(i), at(i + 1), at(i + 2), (k + 1) / 48); fine.push({ s: lap, x: a.x, y: a.y }); lap += Math.hypot(b.x - a.x, b.y - a.y); } }
/** Punt op station s, o meter links van de hartlijn. */
const spot = (s: number, o: number) => { let i = fine.findIndex((f) => f.s > s); if (i < 1) i = fine.length - 1; const a = fine[i - 1], b = fine[i], l = Math.hypot(b.x - a.x, b.y - a.y); return { x: a.x - ((b.y - a.y) / l) * o, y: a.y + ((b.x - a.x) / l) * o }; };
/** Stations van de knopen, voor de aankleding. */
export const NS = S;
const between = (s: number, a: string, b: string) => s >= S[a] && s < S[b];

export const NEON: TrackDef = {
  id: 'neon', name: 'Neon Divide', blurb: 'Van natte havenstad naar neonnacht.', lap,
  main: P.map((p) => [p[0], S[p[0]], p[1], p[2], p[3], p[4], p[5], p[6]]),
  side: {
    // Onderste parkeerlaag / smalle magneetbaan
    K2: { from: 1, to: 2, rough: [0.7, 0.3], bots: [0.5, 0.35, 0.2], pts: [[840, 978, 1494.5, 1505, 8], [945, 948, 1489, 1510, 8], [1010, 862, 1489, 1511, 8], [1110, 818, 1489, 1511, 8], [1215, 830, 1489, 1510, 8], [1282, 775, 1493, 1509, 8]] },
    X5: { from: 4, to: 5, rows: 2, rough: [2.2, 2.1], section: 'S5', config: 'A', bots: [0.6, 0.6, 0.1], pts: [[553, 614, 1502, 1511, 7], [503, 542, 1505, 1515, 7], [479, 478, 1502.5, 1510, 7]] },
    Y5: { from: 4, to: 5, rough: [0.95, 0.9], section: 'S5', config: 'B', bots: [0.5, 0.35, 0.8], pts: [[580, 624, 1498, 1505, 9], [544, 540, 1495.5, 1500.5, 9], [499, 468, 1497.5, 1503.5, 9]] },
    Q6: { from: 6, to: 7, rough: [0.8, 0.8], only: 0, bots: [0.4, 0.45, 0.3], pts: [[640, 200, 1498, 1502, 9], [740, 188, 1496.6, 1502, 9], [820, 186, 1498, 1502, 9]] },
    F7: { from: 8, to: 9, rough: [0.3, 0.3], only: 1, bots: [0.45, 0.5, 0.3], pts: [[1225, 282, 1503, 1514, 9], [1330, 345, 1503, 1527, 9], [1425, 430, 1503, 1531, 9], [1478, 535, 1503, 1520, 9], [1505, 615, 1503, 1508, 9]] },
  },
  // Steeds in een bocht van de hoofdweg: sturen houdt je in het heden, rechtdoor is door de gevel heen.
  portals: [
    { id: 'PT1', from: 510, to: 830, line: 110, block: 'tower', at: 0, off: 0 },
    { id: 'PT2', from: 1920, to: 2170, line: 110, block: 'tower', at: 0, off: 0 },
    { id: 'PT3', from: 3160, to: 3400, line: 110, block: 'tower', at: 0, off: 0 },
  ],
  rifts: [{ lane: 'PT1', out: S.N2 + 20, subs: [[S.N1 + 57, S.N1 + 107]], end: 'tower' }, { lane: 'PT2', out: S.N6 + 3, subs: [[S.d2 + 12, S.d2 + 60]], end: 'tower' }, { lane: 'PT3', out: S.h1 + 40, subs: [[S.N8 + 78, S.N8 + 128]], end: 'tower' }],
  sections: [{ id: 'S5', anchor: 'A5', label: 'Werfsteun', AL: S.N2 + 150, LV: S.N2 + 230, DL: S.N4, MG: S.N5, ...spot(S.N4 - 45, 9.7), X: 'X5', Y: 'Y5' }],
  jumps: [
    { edge: 'M', at: S.d1 + 45, run: 16, h: 1.3, only: 0 }, { edge: 'M', at: S.d2 + 50, run: 14, h: 1.0, only: 0 }, { edge: 'M', at: S.f2 + 20, run: 16, h: 1.2, only: 0 },
    { edge: 'M', at: S.N1 + 55, run: 24, h: 2.5, only: 1 }, { edge: 'M', at: S.d2 + 10, run: 26, h: 2.0, only: 1 }, { edge: 'M', at: S.N8 + 76, run: 26, h: 2.5, only: 1 }, { edge: 'M', at: S.f2 + 55, run: 26, h: 1.9, only: 1 }, { edge: 'F7', at: S.N8 + (S.N9 - S.N8) * 0.62, run: 24, h: 2.2, only: 1 },
    { edge: 'Y5', at: S.N4 + (S.N5 - S.N4) * 0.5, run: 14, h: 1.4 },
  ],
  rough: (s, t) => (t ? 0.3 : between(s, 'd1', 'N5') ? 1.15 : between(s, 'a1', 'a6') ? 0.55 : between(s, 'N8', 'N9') ? 0.6 : 0.38),
  city: true, parapet: [], ford: SEA + 1.8,
  median: [[S.b2 - 10, S.b5 + 40, 0], [S.e2 - 20, S.e3 - 70, 2]], portalBots: 0.4,
};
