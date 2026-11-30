// rubiks-cube-solver-01-run-20261129 — variant D: Exact-P1 two-phase solver.
// Architecture: exact shortest phase-1 enumeration into the G1 subgroup (iterative
// deepening with Kociemba pruning tables), best-first phase-2 on every phase-1 leaf,
// three axes (whole-cube rotations) x forward/inverse views, adaptive node budgets
// per cube (cheap pass first, deeper passes for the worst cubes), and a tail search.
// Deterministic: all budgets are fixed node counts; no clock, no randomness, no env.
//
// Input:  /input/<id>/cube.txt  (54-letter facelet string, Kociemba order U,R,F,D,L,B)
// Output: /output/<id>/solution.txt (moves whitespace-separated, half-turn metric)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------- cube model
// Faces U,R,F,D,L,B. Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB; edges
// UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR. A move is face*3+power (0 = quarter
// clockwise, 1 = half, 2 = counter-quarter), half-turn metric.
const FACES = 'URFDLB';
const FACE_IDX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
const f = (face, n) => 9 * FACE_IDX[face] + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns as cubie permutations + orientation deltas (cubejs data).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

class Cube {
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() {
    const c = new Cube();
    c.cp = this.cp.slice(); c.co = this.co.slice();
    c.ep = this.ep.slice(); c.eo = this.eo.slice();
    return c;
  }
  cornerMultiply(m) {
    const cp = new Array(8), co = new Array(8);
    for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = this.cp[from]; co[to] = (this.co[from] + m.co[to]) % 3; }
    this.cp = cp; this.co = co; return this;
  }
  edgeMultiply(m) {
    const ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = this.ep[from]; eo[to] = (this.eo[from] + m.eo[to]) % 2; }
    this.ep = ep; this.eo = eo; return this;
  }
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j; c.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j; c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const invertMove = (m) => ((m / 3) | 0) * 3 + (m % 3 === 0 ? 2 : m % 3 === 2 ? 0 : 1);
function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) out[i] = invertMove(moves[moves.length - 1 - i]);
  return out;
}
function invertCube(c) {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}

// ---------------------------------------------------------------- coordinates
// Kociemba coordinates: corner twist (3^7), edge flip (2^11), URF->DLF corner
// permutation, UR->DF / UR->UL / UB->DF edge permutations, FR->BR slice edges.
// A permutation coordinate is (combination rank of which cubies are in the
// window) x (permutation rank inside the window), via binomial coefficients.
const cnk = (n, k) => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const factorial = (n) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
const rotL = (a, l, r) => { const t = a[l]; for (let i = l; i < r; i++) a[i] = a[i + 1]; a[r] = t; };
const rotR = (a, l, r) => { const t = a[r]; for (let i = r; i > l; i--) a[i] = a[i - 1]; a[l] = t; };

function permCoord(corners, start, end, fromEnd = false) {
  const nOur = end - start, maxB = factorial(nOur + 1), maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(nOur + 1).fill(0);
  return {
    set(cube, index) {
      for (let i = 0; i <= nOur; i++) our[i] = i + start;
      let b = index % maxB, a = (index / maxB) | 0;
      const perm = cube[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= nOur; j++) {
        let k = b % (j + 1); b = (b / (j + 1)) | 0;
        while (k > 0) { rotR(our, 0, j); k--; }
      }
      let x = nOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = cnk(maxAll - j, x + 1);
          if (a - c >= 0) { perm[j] = our[nOur - x]; a -= c; x--; }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = cnk(j, x + 1);
          if (a - c >= 0) { perm[j] = our[x]; a -= c; x--; }
        }
      }
      return cube;
    },
    get(cube) {
      const perm = cube[name];
      for (let i = 0; i <= nOur; i++) our[i] = -1;
      let a = 0, b = 0, x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) { a += cnk(maxAll - j, x + 1); our[nOur - x] = perm[j]; x++; }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) { a += cnk(j, x + 1); our[x] = perm[j]; x++; }
        }
      }
      for (let j = nOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotL(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const COORD = {
  twist: {
    set(cube, v) {
      let p = 0;
      for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; cube.co[i] = o; p += o; }
      cube.co[7] = (3 - (p % 3)) % 3; return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i]; return v; },
  },
  flip: {
    set(cube, v) {
      let p = 0;
      for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; cube.eo[i] = o; p += o; }
      cube.eo[11] = (2 - (p % 2)) % 2; return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i]; return v; },
  },
  URFtoDLF: permCoord(true, 0, 5),
  URtoUL: permCoord(false, 0, 2),
  UBtoDF: permCoord(false, 3, 5),
  URtoDF: permCoord(false, 0, 5),
  FRtoBR: permCoord(false, 8, 11, true),
};
const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_FR = 11880, N_SLICE1 = 495, N_SLICE2 = 24;
const N_URF = 20160, N_URDF = 20160, N_URUL = 1320, N_UBDF = 1320;
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];
// Phase-2 moves: U,U2,U',R2,F2,D,D2,D',L2,B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
// Moves allowed after a move of face f (never the same face twice running;
// opposite faces only in the order U D, R L, F B). Flat: 7 rows x 18 slots.
const NEXT1_FLAT = new Int8Array(7 * 18);
const NEXT1_LEN = new Int8Array(7);
const NEXT2_FLAT = new Int8Array(7 * 10);
const NEXT2_LEN = new Int8Array(7);
for (let last = 0; last < 7; last++) {
  let n1 = 0, n2 = 0;
  for (let face = 0; face < 6; face++) {
    if (last !== 6 && (face === last || face === last - 3)) continue;
    for (let p = 0; p < 3; p++) NEXT1_FLAT[last * 18 + n1++] = face * 3 + p;
  }
  NEXT1_LEN[last] = n1;
  for (const m of MOVES2) {
    const face = (m / 3) | 0;
    if (last !== 6 && (face === last || face === last - 3)) continue;
    NEXT2_FLAT[last * 10 + n2++] = m;
  }
  NEXT2_LEN[last] = n2;
}
const FACE_OF = new Int8Array(18);
for (let m = 0; m < 18; m++) FACE_OF[m] = (m / 3) | 0;

function moveTable(corners, coord, size) {
  const tab = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) { cube[apply](BASIC[j]); tab[i * 18 + j * 3 + k] = COORD[coord].get(cube); }
      cube[apply](BASIC[j]);
    }
  }
  return tab;
}
function pruneTable(size, moves, next) {
  const tab = new Uint8Array(size).fill(255);
  tab[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (tab[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (tab[j] === 255) { tab[j] = depth + 1; done++; }
      }
    }
  }
  return tab;
}

const T = {};
function buildTables() {
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.fr = moveTable(false, 'FRtoBR', N_FR);
  T.urf = moveTable(true, 'URFtoDLF', N_URF);
  T.urdf = moveTable(false, 'URtoDF', N_URDF);
  T.urul = moveTable(false, 'URtoUL', N_URUL);
  T.ubdf = moveTable(false, 'UBtoDF', N_UBDF);
  // Merge UR->UL (0..2) and UB->DF (3..5) edge windows into UR->DF (0..5).
  T.merge = new Int32Array(336 * 336);
  const a = new Cube(), b = new Cube();
  for (let x = 0; x < 336; x++) for (let y = 0; y < 336; y++) {
    COORD.URtoUL.set(a, x); COORD.UBtoDF.set(b, y);
    let bad = 0;
    for (let i = 0; i < 8; i++) {
      if (a.ep[i] !== -1) { if (b.ep[i] !== -1) { bad = 1; break; } b.ep[i] = a.ep[i]; }
    }
    T.merge[x * 336 + y] = bad ? -1 : COORD.URtoDF.get(b);
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  // Phase-1 pruning: distance to G1 in (twist,slice) and (flip,slice) space.
  T.sliceTwist = pruneTable(N_SLICE1 * N_TWIST, all, (i, m) =>
    T.twist[((i / N_SLICE1) | 0) * 18 + m] * N_SLICE1 + ((T.fr[(i % N_SLICE1) * 24 * 18 + m] / 24) | 0));
  T.sliceFlip = pruneTable(N_SLICE1 * N_FLIP, all, (i, m) =>
    T.flip[((i / N_SLICE1) | 0) * 18 + m] * N_SLICE1 + ((T.fr[(i % N_SLICE1) * 24 * 18 + m] / 24) | 0));
  // Phase-2 pruning: distance to solved inside G1, in (coord, slice2, parity) space.
  T.sliceUrfPar = pruneTable(N_SLICE2 * N_URF * 2, MOVES2, (i, m) => {
    const p = i % 2, s = ((i / 2) | 0) % N_SLICE2, c = ((i / 2 / N_SLICE2) | 0);
    return (T.urf[c * 18 + m] * N_SLICE2 + T.fr[s * 18 + m]) * 2 + PARITY_MOVE[p][m];
  });
  T.sliceUrdfPar = pruneTable(N_SLICE2 * N_URDF * 2, MOVES2, (i, m) => {
    const p = i % 2, s = ((i / 2) | 0) % N_SLICE2, c = ((i / 2 / N_SLICE2) | 0);
    return (T.urdf[c * 18 + m] * N_SLICE2 + T.fr[s * 18 + m]) * 2 + PARITY_MOVE[p][m];
  });
  // Slice-only move table (no division in the hot loop): slice' = sliceMove[s*18+m].
  T.sliceMove = new Int16Array(N_SLICE1 * 18);
  for (let s = 0; s < N_SLICE1; s++) for (let m = 0; m < 18; m++) T.sliceMove[s * 18 + m] = (T.fr[s * 24 * 18 + m] / 24) | 0;
}

// Lower bounds used by the searches. dist1: moves still needed to reach G1.
// dist2: G1 moves still needed to solve (only valid for states already in G1,
// where the FRtoBR coordinate is < 24, i.e. its slice1 part is 0).
const dist1 = (fl, tw, sl) => {
  const a = T.sliceFlip[fl * N_SLICE1 + sl];
  const b = T.sliceTwist[tw * N_SLICE1 + sl];
  return a > b ? a : b;
};
const dist2 = (urdf, urf, slice2, par) => {
  const a = T.sliceUrdfPar[(N_SLICE2 * urdf + slice2) * 2 + par];
  const b = T.sliceUrfPar[(N_SLICE2 * urf + slice2) * 2 + par];
  return a > b ? a : b;
};

// ---------------------------------------------------------------- rotations
// A whole-cube rotation conjugates the state: S' = R S R^-1. On facelet strings
// that is new[p] = lab(old[R^-1(p)]), where R^-1 acts on (position, normal) in
// 3D and lab renames the face letters. Solving S' with the standard UD axis is
// solving S with a different axis; a move on face g of S' is a move on face
// lab^-1(g) of S. Two rotations give the three axes (UD, RL, FB).
function faceCoords(face, r, c) {
  switch (face) {
    case 'U': return [c - 1, 1, r - 1];
    case 'D': return [c - 1, -1, 1 - r];
    case 'F': return [c - 1, 1 - r, 1];
    case 'B': return [1 - c, 1 - r, -1];
    case 'R': return [1, 1 - r, 1 - c];
    default: return [-1, 1 - r, c - 1]; // L
  }
}
const NORMAL = { U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1], R: [1, 0, 0], L: [-1, 0, 0] };
const POS2IDX = new Map();
for (let fi = 0; fi < 6; fi++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++)
  POS2IDX.set(faceCoords(FACES[fi], r, c).join(',') + '|' + NORMAL[FACES[fi]].join(','), 9 * fi + 3 * r + c);
const ROTS = [
  { inv: ([x, y, z]) => [-y, x, z], lab: { U: 'R', R: 'D', D: 'L', L: 'U', F: 'F', B: 'B' } },
  { inv: ([x, y, z]) => [x, z, -y], lab: { U: 'F', F: 'D', D: 'B', B: 'U', R: 'R', L: 'L' } },
];
function relabelFacelets(s, rot) {
  const out = new Array(54);
  for (let idx = 0; idx < 54; idx++) {
    const fi = (idx / 9) | 0, k = idx % 9, r = (k / 3) | 0, c = k % 3;
    const p = faceCoords(FACES[fi], r, c), n = NORMAL[FACES[fi]];
    const src = rot.inv(p), sn = rot.inv(n);
    out[idx] = rot.lab[s[POS2IDX.get(src.join(',') + '|' + sn.join(','))]];
  }
  return out.join('');
}
function invLabOf(rot) {
  const o = {};
  for (const k of Object.keys(rot.lab)) o[rot.lab[k]] = k;
  return o;
}

// ---------------------------------------------------------------- the search
// Exact phase 1: iterative deepening over d1 = 0..d1max. Every phase-1 solution
// (a path into G1) is collected with its phase-2 lower bound; the leaves are
// then tried best-first (smallest d1 + dist2) with an exact phase-2 IDA*.
// Shared node counter `budget` (object with .n) caps all work deterministically.
function phase2Search(urdf, urf, slice2, par, lastFace, cap, budget) {
  const path = new Int8Array(24);
  let stop = false;
  const rec = (depth, togo, a, b, s2, p, last) => {
    if (--budget.n < 0) { stop = true; return false; }
    if (togo === 0) return dist2(a, b, s2, p) === 0;
    if (dist2(a, b, s2, p) > togo) return false;
    const base = last * 10, len = NEXT2_LEN[last];
    for (let k = 0; k < len; k++) {
      const m = NEXT2_FLAT[base + k];
      path[depth] = m;
      if (rec(depth + 1, togo - 1, T.urdf[a * 18 + m], T.urf[b * 18 + m], T.fr[s2 * 18 + m], PARITY_MOVE[p][m], FACE_OF[m])) return true;
      if (stop) return false;
    }
    return false;
  };
  const dmin = dist2(urdf, urf, slice2, par);
  for (let d = dmin; d <= cap; d++) {
    if (rec(0, d, urdf, urf, slice2, par, lastFace)) return Array.from(path.subarray(0, d));
    if (stop) break;
  }
  return null;
}

// Enumerate phase-1 solutions of length <= d1max for one view's cube.
// Returns { best, bestMoves } with moves in the view's frame.
function solveView(cube, d1max, budget) {
  // budget.n is this call's allowance. Reserve nodes for phase 2 so the
  // enumeration can never starve it; enumeration nodes are charged to the
  // same allowance one by one (never in bulk, so it cannot go negative).
  const reserve = 5000000;
  const enumCap = Math.max(0, budget.n - reserve);
  const flip0 = COORD.flip.get(cube), twist0 = COORD.twist.get(cube);
  const fr0 = COORD.FRtoBR.get(cube), slice0 = (fr0 / 24) | 0;
  const par0 = cornerParity(cube), urf0 = COORD.URFtoDLF.get(cube);
  const urul0 = COORD.URtoUL.get(cube), ubdf0 = COORD.UBtoDF.get(cube);
  const leaves = [];
  const path = new Int8Array(24);
  const flipT = T.flip, twistT = T.twist, sliceMove = T.sliceMove;
  let nodes = 0;
  const dfs = (depth, togo, fl, tw, sl, last) => {
    if (++nodes > enumCap) return;
    if (--budget.n < 0) return;
    if (togo === 0) {
      if (dist1(fl, tw, sl) !== 0) return;
      // Replay the path to get this G1 state's phase-2 coordinates.
      let urf = urf0, fr = fr0, par = par0, urul = urul0, ubdf = ubdf0;
      for (let i = 0; i < depth; i++) {
        const m = path[i];
        urf = T.urf[urf * 18 + m]; fr = T.fr[fr * 18 + m]; par = PARITY_MOVE[par][m];
        urul = T.urul[urul * 18 + m]; ubdf = T.ubdf[ubdf * 18 + m];
      }
      const urdf = T.merge[urul * 336 + ubdf];
      if (urdf < 0) return;
      leaves.push({ d1: depth, lb: depth + dist2(urdf, urf, fr % 24, par), urdf, urf, slice2: fr % 24, par, last: depth === 0 ? 6 : FACE_OF[path[depth - 1]], p1: Array.from(path.subarray(0, depth)) });
      return;
    }
    if (dist1(fl, tw, sl) > togo) return;
    const base = last * 18, len = NEXT1_LEN[last];
    for (let k = 0; k < len; k++) {
      const m = NEXT1_FLAT[base + k];
      path[depth] = m;
      dfs(depth + 1, togo - 1, flipT[fl * 18 + m], twistT[tw * 18 + m], sliceMove[sl * 18 + m], FACE_OF[m]);
      if (nodes > enumCap) return;
    }
  };
  for (let d = 0; d <= d1max && nodes <= enumCap && budget.n > 0; d++) dfs(0, d, flip0, twist0, slice0, 6);
  leaves.sort((a, b) => a.lb - b.lb || a.d1 - b.d1);
  let best = 99, bestMoves = null;
  for (const leaf of leaves) {
    if (leaf.lb >= best) break;
    if (budget.n <= 0) break;
    const p2 = phase2Search(leaf.urdf, leaf.urf, leaf.slice2, leaf.par, leaf.last, best - 1 - leaf.d1, budget);
    if (p2 !== null) { best = leaf.d1 + p2.length; bestMoves = leaf.p1.concat(p2); }
    if (best <= 15) break;
  }
  return { best: best === 99 ? null : best, moves: bestMoves, leaves: leaves.length, minLb: leaves.length ? leaves[0].lb : 99 };
}

// Tail search: given a solution, re-solve the cube left after the first
// (len - k) moves with a tight exact two-phase pass, hoping for a shorter tail.
function tailSearch(cube, moves, budget) {
  let best = moves, bestLen = moves.length;
  for (const k of [8, 7, 6, 5]) {
    if (budget.n < 500000 || bestLen - k < 8) continue;
    const head = best.slice(0, bestLen - k);
    const mid = cube.clone().apply(head);
    const r = solveView(mid, 7, budget);
    if (r.moves !== null && head.length + r.moves.length < bestLen) {
      best = head.concat(r.moves);
      bestLen = best.length;
    }
  }
  return best;
}

// ---------------------------------------------------------------- driver
// Work plan (fixed node counts; no clock anywhere):
//   Pass 1: every view (3 axes x forward/inverse), exact phase 1 to depth 11.
//   Pass 2: the two best views per cube (by pass-1 result, then lowest lower
//           bound) deepened to depth 12.
//   Pass 3: tail search on each cube's best solution.
// Node budgets are shared across the whole run so a hard cube cannot starve
// the rest; the total is sized to fit the wall budget with headroom.
const BUDGET = { n: 700000000 };
const P1_VIEW_BUDGET = 25000000; // per-view cap inside a pass
const P1_D11 = 11;
const P1_D12 = 12;

function viewList(facelets) {
  const base = Cube.fromFacelets(facelets);
  const views = [{ name: 'ax0', cube: base, map: null }];
  for (let a = 0; a < 2; a++) {
    const s = relabelFacelets(facelets, ROTS[a]);
    views.push({ name: 'ax' + (a + 1), cube: Cube.fromFacelets(s), map: invLabOf(ROTS[a]) });
  }
  return views;
}

// Map a solution found in a view's frame back to the original cube's frame.
function mapBack(moves, view, inverse) {
  let out = moves;
  if (inverse) out = invertMoves(out);
  if (view.map) out = out.map((m) => FACE_IDX[view.map[FACES[FACE_OF[m]]]] * 3 + (m % 3));
  return out;
}

function solveCube(facelets) {
  const cube = Cube.fromFacelets(facelets);
  const views = viewList(facelets);
  const results = []; // per view: { view, inverse, best, moves, minLb }
  // Pass 1: depth 11 on all six views.
  for (const view of views) {
    for (const inverse of [false, true]) {
      const vc = inverse ? invertCube(view.cube) : view.cube;
      const b = { n: Math.min(P1_VIEW_BUDGET, BUDGET.n) };
      const r = solveView(vc, P1_D11, b);
      BUDGET.n -= (Math.min(P1_VIEW_BUDGET, BUDGET.n) - b.n);
      if (r.moves !== null) results.push({ view, inverse, best: r.best, moves: mapBack(r.moves, view, inverse), minLb: r.minLb });
      else results.push({ view, inverse, best: 99, moves: null, minLb: r.minLb });
    }
  }
  // Pass 2: depth 12 on the two most promising views.
  const ranked = results.slice().sort((a, b) => a.best - b.best || a.minLb - b.minLb);
  const top = ranked.slice(0, 2);
  for (const entry of top) {
    const vc = entry.inverse ? invertCube(entry.view.cube) : entry.view.cube;
    const b = { n: Math.min(P1_VIEW_BUDGET, BUDGET.n) };
    const r = solveView(vc, P1_D12, b);
    BUDGET.n -= (Math.min(P1_VIEW_BUDGET, BUDGET.n) - b.n);
    if (r.moves !== null && r.best < entry.best) {
      entry.best = r.best;
      entry.moves = mapBack(r.moves, entry.view, entry.inverse);
      entry.minLb = r.minLb;
    }
  }
  // Best solution overall, then a tail search.
  let bestEntry = null;
  for (const e of results) if (e.moves !== null && (bestEntry === null || e.best < bestEntry.best)) bestEntry = e;
  if (bestEntry === null) return [];
  const tb = { n: Math.min(4000000, BUDGET.n) };
  const tailed = tailSearch(cube, bestEntry.moves, tb);
  BUDGET.n -= (Math.min(4000000, BUDGET.n) - tb.n);
  return tailed;
}

buildTables();
for (const id of readdirSync(INPUT_DIR).sort()) {
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const moves = solveCube(facelets);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
