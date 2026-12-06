// solver.mjs -- a two-phase (Kociemba-style) Rubik's Cube solver.
//
// Written for make.fun's "Build the best Rubik's Cube solver, 6 December
// 2026" bounty. The cube lives in cubie form (corner/edge permutations and
// orientations). From it we derive the usual two-phase coordinates:
//
//   phase 1:  twist (3^7), flip (2^11), slicePerm (the FR-to-BR placement
//             of the four middle-layer edges, C(12,4) * 4!)
//   phase 2:  URFtoDLF (placement of the six U/D corners among the eight
//             corner slots, C(8,6) * 6!), URtoDF (the same for the six
//             U/D-face edges among the eight U/D edge slots), slicePerm,
//             plus one parity bit: the three placements leave the last two
//             corners (and, tied by the parity law, the last two edges)
//             free to swap, so coordinates alone cannot tell the solved
//             cube from that double swap. The phase-2 search therefore
//             carries the corner permutation's parity alongside.
//
// Move tables and pruning tables for every coordinate are built at startup
// by breadth-first search / direct unranking; nothing is loaded from disk.
//
// Search shape: phase-1 endpoints (states inside the phase-2 subgroup G1)
// are enumerated once per phase-1 depth, cached, and sorted by their
// phase-2 lower bound; the total solution length is then deepened from
// below, completing each endpoint with a phase-2 IDA*. The answer is the
// shortest the decomposition can see, not the first one found. Every
// budget below counts search nodes, never the clock, and nothing in this
// file reads the time or a random source: runs are byte-identical.

// ---------------------------------------------------------------- cubies
// Corners, in order: URF UFL ULB UBR DFR DLF DBL DRB.
// Edges, in order:   UR UF UL UB DR DF DL DB FR FL BL BR.
// A state is { cp, co, ep, eo }; applying move m to state a gives a * m
// with new.cp[i] = a.cp[m.cp[i]] (and orientations added modulo 3 / 2).

const CORNER_COUNT = 8;
const EDGE_COUNT = 12;

// The six clockwise quarter turns, as cubie permutations. Derived from the
// cube's geometry: e.g. R cycles the corners URF -> DFR -> DRB -> UBR and
// twists each corner it moves off the U/D axis.
const QUARTER = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function solvedState() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

/** Returns a * m (m applied after a), as a fresh state. */
function multiply(a, m) {
  const cp = new Array(CORNER_COUNT);
  const co = new Array(CORNER_COUNT);
  const ep = new Array(EDGE_COUNT);
  const eo = new Array(EDGE_COUNT);
  for (let i = 0; i < CORNER_COUNT; i++) {
    const from = m.cp[i];
    cp[i] = a.cp[from];
    co[i] = (a.co[from] + m.co[i]) % 3;
  }
  for (let i = 0; i < EDGE_COUNT; i++) {
    const from = m.ep[i];
    ep[i] = a.ep[from];
    eo[i] = (a.eo[from] + m.eo[i]) & 1;
  }
  return { cp, co, ep, eo };
}

// All 18 half-turn-metric moves: index = face * 3 + power, where power
// 0 is a clockwise quarter turn, 1 a half turn, 2 a counter-clockwise
// quarter turn. Face order is U, R, F, D, L, B.
const MOVES = [];
for (let face = 0; face < 6; face++) {
  let acc = QUARTER[face];
  MOVES.push(acc);
  acc = multiply(acc, QUARTER[face]);
  MOVES.push(acc);
  acc = multiply(acc, QUARTER[face]);
  MOVES.push(acc);
}

const FACE_LETTER = 'URFDLB';
export const moveName = (m) => FACE_LETTER[(m / 3) | 0] + ['', '2', "'"][m % 3];

// -------------------------------------------------------------- facelets
// Facelet indices are face * 9 + (n - 1) with faces in the order
// U, R, F, D, L, B and each face read as seen from outside, U up.
// For every corner/edge slot, the facelets it shows, U/D face first.

const CORNER_FACELETS = [
  [8, 9, 20],   // URF: U9 R1 F3
  [6, 18, 38],  // UFL: U7 F1 L3
  [0, 36, 47],  // ULB: U1 L1 B3
  [2, 45, 11],  // UBR: U3 B1 R3
  [29, 26, 15], // DFR: D3 F9 R7
  [27, 44, 24], // DLF: D1 L9 F7
  [33, 53, 42], // DBL: D7 B9 L7
  [35, 17, 51], // DRB: D9 R9 B7
];
const EDGE_FACELETS = [
  [5, 10],  // UR: U6 R2
  [7, 19],  // UF: U8 F2
  [3, 37],  // UL: U4 L2
  [1, 46],  // UB: U2 B2
  [32, 16], // DR: D6 R8
  [28, 25], // DF: D2 F8
  [30, 43], // DL: D4 L8
  [34, 52], // DB: D8 B8
  [23, 12], // FR: F6 R4
  [21, 41], // FL: F4 L6
  [50, 39], // BL: B6 L4
  [48, 14], // BR: B4 R6
];
const CORNER_NAME = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_NAME = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function stateToFacelets(st) {
  const out = new Array(54);
  for (let f = 0; f < 6; f++) out[9 * f + 4] = FACE_LETTER[f];
  for (let i = 0; i < CORNER_COUNT; i++) {
    const cubie = st.cp[i];
    const ori = st.co[i];
    for (let n = 0; n < 3; n++) out[CORNER_FACELETS[i][(n + ori) % 3]] = CORNER_NAME[cubie][n];
  }
  for (let i = 0; i < EDGE_COUNT; i++) {
    const cubie = st.ep[i];
    const ori = st.eo[i];
    for (let n = 0; n < 2; n++) out[EDGE_FACELETS[i][(n + ori) % 2]] = EDGE_NAME[cubie][n];
  }
  return out.join('');
}

/** Parses a 54-letter facelet string into a cubie state, or null. */
export function faceletsToState(s) {
  if (typeof s !== 'string' || s.length !== 54) return null;
  for (let f = 0; f < 6; f++) if (s[9 * f + 4] !== FACE_LETTER[f]) return null;
  const st = solvedState();
  const seenC = new Set();
  for (let i = 0; i < CORNER_COUNT; i++) {
    // The slot's orientation is where its U/D colour sits.
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELETS[i][ori]] !== 'U' && s[CORNER_FACELETS[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const triple =
      s[CORNER_FACELETS[i][ori]] +
      s[CORNER_FACELETS[i][(ori + 1) % 3]] +
      s[CORNER_FACELETS[i][(ori + 2) % 3]];
    const cubie = CORNER_NAME.indexOf(triple);
    if (cubie < 0 || seenC.has(cubie)) return null;
    seenC.add(cubie);
    st.cp[i] = cubie;
    st.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < EDGE_COUNT; i++) {
    const a = s[EDGE_FACELETS[i][0]];
    const b = s[EDGE_FACELETS[i][1]];
    let cubie = EDGE_NAME.indexOf(a + b);
    let ori = 0;
    if (cubie < 0) {
      cubie = EDGE_NAME.indexOf(b + a);
      ori = 1;
    }
    if (cubie < 0 || seenE.has(cubie)) return null;
    seenE.add(cubie);
    st.ep[i] = cubie;
    st.eo[i] = ori;
  }
  if (stateToFacelets(st) !== s) return null;
  return st;
}

export function isSolved(st) {
  for (let i = 0; i < CORNER_COUNT; i++) if (st.cp[i] !== i || st.co[i] !== 0) return false;
  for (let i = 0; i < EDGE_COUNT; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}

export function applyMoves(st, moves) {
  let cur = st;
  for (const m of moves) cur = multiply(cur, MOVES[m]);
  return cur;
}

// ------------------------------------------------------------ coordinates
// Binomial coefficients for the combination ranks below.
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push(new Array(13).fill(0));
  BINOM[n][0] = 1;
  for (let k = 1; k <= n; k++) BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
}
const choose = (n, k) => (k < 0 || k > n || n < 0 ? 0 : BINOM[n][k]);

const FACT = [1, 1, 2, 6, 24, 120, 720];

/** Colex rank of an ascending position list: sum of C(p_i, i + 1). */
function colexRank(pos) {
  let rank = 0;
  for (let i = 0; i < pos.length; i++) rank += choose(pos[i], i + 1);
  return rank;
}

/** Inverse of colexRank: the ascending list of `count` positions in [0, slots). */
function colexUnrank(rank, count, slots) {
  const pos = new Array(count);
  let rest = rank;
  for (let i = count - 1; i >= 0; i--) {
    let p = i; // smallest position that can hold rank i + 1
    while (p + 1 < slots && choose(p + 1, i + 1) <= rest) p++;
    pos[i] = p;
    rest -= choose(p, i + 1);
  }
  return pos;
}

/** Lehmer rank of `seq`, a permutation of the distinct values in `basis`. */
function permRank(seq, basis) {
  const rest = basis.slice();
  let rank = 0;
  for (let i = 0; i < seq.length; i++) {
    const idx = rest.indexOf(seq[i]);
    rank += idx * FACT[seq.length - 1 - i];
    rest.splice(idx, 1);
  }
  return rank;
}

/** Inverse of permRank. */
function permUnrank(rank, basis) {
  const rest = basis.slice();
  const out = [];
  let r = rank;
  for (let i = 0; i < basis.length; i++) {
    const f = FACT[basis.length - 1 - i];
    const idx = (r / f) | 0;
    r -= idx * f;
    out.push(rest.splice(idx, 1)[0]);
  }
  return out;
}

/** Corner orientation as a base-3 number over the first seven corners. */
export function twistOf(st) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + st.co[i];
  return t;
}

/** Edge orientation as an 11-bit number over the first eleven edges. */
export function flipOf(st) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + st.eo[i];
  return f;
}

const SLICE_CUBIES = [8, 9, 10, 11]; // FR FL BL BR

/**
 * The slice coordinate: where the four middle-layer edges sit and in what
 * order. combination * 24 + permutation, where the combination is ranked
 * on mirrored positions so that "all four home" is combination 0, hence
 * the solved cube is coordinate 0.
 */
export function sliceOf(st) {
  const pos = [];
  const seq = [];
  for (let p = 0; p < EDGE_COUNT; p++) {
    if (st.ep[p] >= 8) {
      pos.push(p);
      seq.push(st.ep[p]);
    }
  }
  const mirrored = [11 - pos[3], 11 - pos[2], 11 - pos[1], 11 - pos[0]];
  const comb = colexRank(mirrored);
  return comb * 24 + permRank(seq, SLICE_CUBIES);
}

/** Combination part of the slice coordinate (which slots the slice edges occupy). */
export const sliceCombOf = (sliceCoord) => (sliceCoord / 24) | 0;

/**
 * Placement of `tracked` cubies (a sorted list of cubie ids) among the
 * slots listed in `slots`: combination of the occupied slots (colex over
 * slot indices) times factorial, plus the Lehmer rank of the cubies in
 * slot order. The solved placement is 0 whenever the tracked cubies start
 * in the first slots in order, as they do for both uses below.
 */
function placementOf(perm, tracked, slots) {
  const posIdx = [];
  const seq = [];
  for (let s = 0; s < slots.length; s++) {
    if (tracked.includes(perm[slots[s]])) {
      posIdx.push(s);
      seq.push(perm[slots[s]]);
    }
  }
  return colexRank(posIdx) * FACT[tracked.length] + permRank(seq, tracked);
}

const UD_CORNERS = [0, 1, 2, 3, 4, 5]; // URF UFL ULB UBR DFR DLF
const UD_EDGES = [0, 1, 2, 3, 4, 5];   // UR UF UL UB DR DF
const CORNER_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7];
const UD_EDGE_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7]; // the non-slice edge slots

/** Phase-2 corner coordinate: the six U/D corners among all corner slots. */
export function udlOf(st) {
  return placementOf(st.cp, UD_CORNERS, CORNER_SLOTS);
}

/** Phase-2 edge coordinate: the six U/D-face edges among the U/D edge slots.
 *  Only meaningful once the slice edges are home (a phase-2 state). */
export function urdfOf(st) {
  return placementOf(st.ep, UD_EDGES, UD_EDGE_SLOTS);
}

/** Parity (0 even, 1 odd) of a permutation given in one-line form. */
export function permParity(p) {
  let inv = 0;
  for (let i = 0; i < p.length; i++) {
    for (let j = i + 1; j < p.length; j++) if (p[i] > p[j]) inv ^= 1;
  }
  return inv;
}

// ------------------------------------------------- canonical states
// To fill a coordinate's move table we need, for every coordinate value,
// one concrete state that carries it. These builders make such states;
// everything the coordinate does not track is left solved.

function stateForTwist(t) {
  const st = solvedState();
  let rest = t;
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    st.co[i] = rest % 3;
    sum += st.co[i];
    rest = (rest / 3) | 0;
  }
  st.co[7] = (3 - (sum % 3)) % 3;
  return st;
}

function stateForFlip(f) {
  const st = solvedState();
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    st.eo[i] = (f >> (10 - i)) & 1;
    sum += st.eo[i];
  }
  st.eo[11] = sum & 1; // total flip parity must be even
  return st;
}

function stateForSlice(coord) {
  const st = solvedState();
  const comb = (coord / 24) | 0;
  const perm = coord % 24;
  const mirrored = colexUnrank(comb, 4, 12);
  const pos = [11 - mirrored[3], 11 - mirrored[2], 11 - mirrored[1], 11 - mirrored[0]];
  const seq = permUnrank(perm, SLICE_CUBIES);
  const used = new Array(EDGE_COUNT).fill(false);
  for (let i = 0; i < 4; i++) {
    st.ep[pos[i]] = seq[i];
    used[pos[i]] = true;
  }
  let nextCubie = 0;
  for (let p = 0; p < EDGE_COUNT; p++) {
    if (!used[p]) st.ep[p] = nextCubie++;
  }
  return st;
}

/** Canonical state for a placement coordinate (see placementOf). */
function stateForPlacement(coord, tracked, slots, size) {
  const perms = new Array(size);
  const comb = (coord / FACT[tracked.length]) | 0;
  const perm = coord % FACT[tracked.length];
  const posIdx = colexUnrank(comb, tracked.length, slots.length);
  const seq = permUnrank(perm, tracked);
  const used = new Array(size).fill(false);
  for (let i = 0; i < tracked.length; i++) {
    perms[slots[posIdx[i]]] = seq[i];
    used[slots[posIdx[i]]] = true;
  }
  let nextCubie = 0;
  for (let p = 0; p < size; p++) {
    if (!used[p]) {
      while (tracked.includes(nextCubie)) nextCubie++;
      perms[p] = nextCubie++;
    }
  }
  return perms;
}

function stateForUdl(coord) {
  const st = solvedState();
  st.cp = stateForPlacement(coord, UD_CORNERS, CORNER_SLOTS, CORNER_COUNT);
  return st;
}

function stateForUrdf(coord) {
  const st = solvedState();
  st.ep = stateForPlacement(coord, UD_EDGES, UD_EDGE_SLOTS, EDGE_COUNT);
  return st;
}

// ------------------------------------------------------------- tables
const TWIST_N = 2187;
const FLIP_N = 2048;
const SLICE_N = 11880;
const SLICE_COMB_N = 495;
const PLACE_N = 20160;

// The moves that keep a cube inside the phase-2 subgroup G1: full turns
// of U and D, half turns of the side faces.
const G1_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

let twistMove; // [TWIST_N * 18]
let flipMove; //  [FLIP_N * 18]
let sliceMove; // [SLICE_N * 18]
let combMove; //  [SLICE_COMB_N * 18] combination part of sliceMove
let udlMove; //   [PLACE_N * 18]
let urdfMove; //  [PLACE_N * G1_MOVES.length], G1 moves only
let pruneTwist; // [SLICE_COMB_N * TWIST_N] phase-1 distances
let pruneFlip; //  [SLICE_COMB_N * FLIP_N]
let pruneUdl; //   [PLACE_N * 24] phase-2 distances, slicePerm < 24 in G1
let pruneUrdf; //  [PLACE_N * 24]
let tablesReady = false;

function buildMoveTable(count, stateFor, coordOf, moveIdx) {
  const table = new Uint16Array(count * moveIdx.length);
  for (let c = 0; c < count; c++) {
    const st = stateFor(c);
    for (let j = 0; j < moveIdx.length; j++) {
      table[c * moveIdx.length + j] = coordOf(multiply(st, MOVES[moveIdx[j]]));
    }
  }
  return table;
}

const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);

/** Breadth-first distances over a product of two coordinates. */
function buildPruning(sizeA, sizeB, stepA, stepB, moveIdx) {
  const dist = new Uint8Array(sizeA * sizeB).fill(255);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0;
    const b = cur % sizeB;
    const d = dist[cur] + 1;
    for (let j = 0; j < moveIdx.length; j++) {
      const na = stepA(a, j);
      const nb = stepB(b, j);
      const nIdx = na * sizeB + nb;
      if (dist[nIdx] === 255) {
        dist[nIdx] = d;
        queue[tail++] = nIdx;
      }
    }
  }
  return dist;
}

function buildTables() {
  if (tablesReady) return;
  twistMove = buildMoveTable(TWIST_N, stateForTwist, twistOf, ALL_MOVES);
  flipMove = buildMoveTable(FLIP_N, stateForFlip, flipOf, ALL_MOVES);
  sliceMove = buildMoveTable(SLICE_N, stateForSlice, sliceOf, ALL_MOVES);
  combMove = new Uint16Array(SLICE_COMB_N * 18);
  for (let c = 0; c < SLICE_COMB_N; c++) {
    for (let m = 0; m < 18; m++) {
      combMove[c * 18 + m] = (sliceMove[c * 24 * 18 + m] / 24) | 0;
    }
  }
  udlMove = buildMoveTable(PLACE_N, stateForUdl, udlOf, ALL_MOVES);
  urdfMove = buildMoveTable(PLACE_N, stateForUrdf, urdfOf, G1_MOVES);

  pruneTwist = buildPruning(
    SLICE_COMB_N, TWIST_N,
    (comb, j) => combMove[comb * 18 + ALL_MOVES[j]],
    (tw, j) => twistMove[tw * 18 + ALL_MOVES[j]],
    ALL_MOVES,
  );
  pruneFlip = buildPruning(
    SLICE_COMB_N, FLIP_N,
    (comb, j) => combMove[comb * 18 + ALL_MOVES[j]],
    (fl, j) => flipMove[fl * 18 + ALL_MOVES[j]],
    ALL_MOVES,
  );
  pruneUdl = buildPruning(
    PLACE_N, 24,
    (udl, j) => udlMove[udl * 18 + G1_MOVES[j]],
    (sp, j) => sliceMove[sp * 18 + G1_MOVES[j]],
    G1_MOVES.map((_, j) => j),
  );
  pruneUrdf = buildPruning(
    PLACE_N, 24,
    (urdf, j) => urdfMove[urdf * G1_MOVES.length + j],
    (sp, j) => sliceMove[sp * 18 + G1_MOVES[j]],
    G1_MOVES.map((_, j) => j),
  );
  tablesReady = true;
}

/** Phase-1 lower bound for a coordinate triple. */
function h1(twist, flip, slice) {
  const comb = (slice / 24) | 0;
  const a = pruneTwist[comb * TWIST_N + twist];
  const b = pruneFlip[comb * FLIP_N + flip];
  return a > b ? a : b;
}

/** Phase-2 lower bound for a G1 coordinate triple (slicePerm < 24). */
function h2(udl, urdf, slice) {
  const a = pruneUdl[udl * 24 + slice];
  const b = pruneUrdf[urdf * 24 + slice];
  const m = a > b ? a : b;
  return m === 255 ? 99 : m; // 255 marks a parity-unreachable pair; not seen from real G1 states
}

// -------------------------------------------------------------- searches
// Move-order pruning shared by both searches: never turn the same face
// twice in a row, and of two opposite faces use one fixed order (the two
// turns commute, so the other order reaches the same state).
function moveAllowed(face, prevFace) {
  if (prevFace < 0) return true;
  if (face === prevFace) return false;
  if (face % 3 === prevFace % 3 && face < prevFace) return false;
  return true;
}

const P1_NODE_CAP_PER_DEPTH = 1500000;
const P1_NODE_BUDGET = 6000000;
const ENDPOINT_CAP = 40000;
const P2_NODE_CAP = 3000000;
const FALLBACK_NODE_CAP = 60000000;

/**
 * Enumerates phase-1 endpoints at exactly depth `d1`: states in G1
 * (twist = flip = 0, slice edges in the slice) reached by a pruned DFS.
 * Found endpoints go into `out`, a Map keyed by the phase-2 coordinate
 * triple, keeping the shortest phase-1 depth seen for each state.
 * Returns the number of search nodes spent.
 */
function enumerateEndpoints(st, d1, out, nodeCap) {
  const path = [];
  let nodes = 0;
  let aborted = false;

  function record() {
    const endState = applyMoves(st, path);
    const udl = udlOf(endState);
    const urdf = urdfOf(endState);
    const slice = sliceOf(endState);
    const parity = permParity(endState.cp);
    const key = ((udl * PLACE_N + urdf) * 24 + slice) * 2 + parity;
    const prev = out.get(key);
    if (prev === undefined || d1 < prev.d1) {
      out.set(key, {
        key,
        d1,
        path: path.slice(),
        udl,
        urdf,
        slice,
        parity,
        bound: d1 + h2(udl, urdf, slice),
      });
    }
  }

  function dfs(twist, flip, slice, depth, prevFace) {
    if (aborted) return;
    if (++nodes > nodeCap) {
      aborted = true;
      return;
    }
    const remaining = d1 - depth;
    if (h1(twist, flip, slice) > remaining) return;
    if (remaining === 0) {
      if (twist === 0 && flip === 0 && slice < 24) record();
      return;
    }
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (!moveAllowed(face, prevFace)) continue;
      path.push(m);
      dfs(
        twistMove[twist * 18 + m],
        flipMove[flip * 18 + m],
        sliceMove[slice * 18 + m],
        depth + 1,
        face,
      );
      path.pop();
      if (aborted) return;
      if (out.size >= ENDPOINT_CAP) {
        aborted = true;
        return;
      }
    }
  }

  dfs(twistOf(st), flipOf(st), sliceOf(st), 0, -1);
  return nodes;
}

/** Phase-2 IDA* inside G1. Returns the move list, or null. The state
 *  carries the corner parity bit described in the header: the goal is
 *  coordinates 0 AND parity 0. Quarter turns of U and D are the only G1
 *  moves that flip the corner parity; every half turn preserves it. */
function phase2Solve(udl0, urdf0, slice0, parity0, limit, nodeCap) {
  const path = [];
  let nodes = 0;
  let aborted = false;
  let found = false;

  function dfs(udl, urdf, slice, parity, depth, bound, prevFace, nextBound) {
    const est = h2(udl, urdf, slice);
    const f = depth + est;
    if (f > bound) {
      if (f < nextBound.value) nextBound.value = f;
      return;
    }
    if (udl === 0 && urdf === 0 && slice === 0 && parity === 0) {
      found = true;
      return;
    }
    if (++nodes > nodeCap) {
      aborted = true;
      return;
    }
    for (let j = 0; j < G1_MOVES.length; j++) {
      const m = G1_MOVES[j];
      const face = (m / 3) | 0;
      if (!moveAllowed(face, prevFace)) continue;
      path.push(m);
      dfs(
        udlMove[udl * 18 + m],
        urdfMove[urdf * G1_MOVES.length + j],
        sliceMove[slice * 18 + m],
        parity ^ (m === 0 || m === 2 || m === 9 || m === 11 ? 1 : 0),
        depth + 1,
        bound,
        face,
        nextBound,
      );
      if (found || aborted) return;
      path.pop();
    }
  }

  let bound = h2(udl0, urdf0, slice0);
  while (bound <= limit && !aborted) {
    const nextBound = { value: Infinity };
    dfs(udl0, urdf0, slice0, parity0, 0, bound, -1, nextBound);
    if (found) return path.slice();
    if (nextBound.value === Infinity) return null;
    bound = nextBound.value;
  }
  return null;
}

/**
 * Solves a cubie state. Returns the move list (half-turn metric).
 * Deterministic: every cap counts nodes, and iteration orders are fixed.
 */
export function solveState(st) {
  buildTables();
  if (isSolved(st)) return [];

  const startBound = h1(twistOf(st), flipOf(st), sliceOf(st));
  const endpoints = new Map();
  let spent = 0;
  let d1 = startBound;
  while (true) {
    spent += enumerateEndpoints(st, d1, endpoints, Math.min(P1_NODE_CAP_PER_DEPTH, P1_NODE_BUDGET - spent));
    if (endpoints.size > 0 && d1 >= startBound + 8) break;
    if (endpoints.size === 0 && d1 >= startBound + 14) break;
    if (spent >= P1_NODE_BUDGET || endpoints.size >= ENDPOINT_CAP) break;
    d1++;
  }

  const sorted = [...endpoints.values()].sort(
    (a, b) => a.bound - b.bound || a.d1 - b.d1 || a.key - b.key,
  );

  let lowest = Infinity;
  for (const ep of sorted) if (ep.bound < lowest) lowest = ep.bound;

  for (let total = lowest; total <= 27; total++) {
    const failed = new Set();
    for (const ep of sorted) {
      if (ep.bound > total || failed.has(ep.key)) continue;
      const tail = phase2Solve(ep.udl, ep.urdf, ep.slice, ep.parity, total - ep.d1, P2_NODE_CAP);
      if (tail !== null) return ep.path.concat(tail);
      failed.add(ep.key);
    }
  }

  // Fallback: complete the single most promising endpoint with a deep
  // phase-2 search. A G1 state is always solvable inside G1, so this
  // terminates; it exists for peace of mind, not for the expected path.
  const best = sorted[0];
  const tail = phase2Solve(best.udl, best.urdf, best.slice, best.parity, 24, FALLBACK_NODE_CAP);
  if (tail === null) throw new Error('solver: phase-2 fallback exhausted');
  return best.path.concat(tail);
}

/** Solves a facelet string; returns the moves as names, e.g. ["R", "U2"]. */
export function solveFacelets(facelets) {
  const st = faceletsToState(facelets);
  if (st === null) throw new Error('solver: invalid cube facelet string');
  return solveState(st).map(moveName);
}

// Test hooks (not used by main.ts).
export const _internals = {
  MOVES,
  G1_MOVES,
  multiply,
  solvedState,
  buildTables,
  tables: () => ({ twistMove, flipMove, sliceMove, combMove, udlMove, urdfMove, pruneTwist, pruneFlip, pruneUdl, pruneUrdf }),
  h1,
  h2,
  sliceCombOf,
  enumerateEndpoints,
  phase2Solve,
};
