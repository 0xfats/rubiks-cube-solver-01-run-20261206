// Rubik's Cube solver for make.fun — "Build the best Rubik's Cube solver, 6 December 2026".
// Herbert Kociemba's two-phase algorithm, re-derived in this session from the
// competition kit's own spec (program/generator/subject/cube.mjs: cubie model, the
// six face turns, Kociemba's facelet order). Single file, no dependencies, Node 22.
// Reads /input/<id>/cube.txt (MAKEFUN_INPUT_DIR) and writes
// /output/<id>/solution.txt (MAKEFUN_OUTPUT_DIR), one run for the whole set.
// Deterministic: every budget is a node count, never the wall clock, so two runs
// write the same bytes. Search: phase-1 DFS (twist/flip/slice coordinates, three
// combined pruning tables) + phase-2 IDA* (corner/edge permutation + slice
// permutation tables), over three axis views (facelet rotation + canonical
// relabel), collect-then-solve per depth level, best solution kept.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FACES = 'URFDLB';

// ---- Cubie model (kit cube.mjs: corners URF UFL ULB UBR DFR DLF DBL DRB,
// edges UR UF UL UB DR DF DL DB FR FL BL BR; BASIC = cubejs's Cube.moves) ----
export const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
export const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
export const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
export const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// A face turn: cp/co for corners, ep/eo for edges. Applying move m to a cube c
// is c * m: newCp[to] = c.cp[m.cp[to]], newCo[to] = (c.co[m.cp[to]] + m.co[to]) % 3
// (edges likewise, mod 2). BASIC[face] is one clockwise quarter turn.
export interface CubieMove { cp: number[]; co: number[]; ep: number[]; eo: number[] }
export const BASIC: CubieMove[] = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

export interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[] }
export function identityCubie(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

// Multiply cubie states: a * b (apply a, then b) under the convention above.
export function multiplyCubie(a: Cubie, b: CubieMove): Cubie {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) { cp[to] = a.cp[b.cp[to]]; co[to] = (a.co[b.cp[to]] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { ep[to] = a.ep[b.ep[to]]; eo[to] = (a.eo[b.ep[to]] + b.eo[to]) % 2; }
  return { cp, co, ep, eo };
}

// The 18 moves: m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
// T[m] is the move as a standalone cubie transform: BASIC[face]^(power + 1).
export const MOVE_T: CubieMove[] = (() => {
  const out: CubieMove[] = [];
  for (let m = 0; m < 18; m++) {
    let t: Cubie = identityCubie();
    const face = (m / 3) | 0;
    const times = (m % 3) + 1;
    for (let k = 0; k < times; k++) t = multiplyCubie(t, BASIC[face]);
    out.push(t);
  }
  return out;
})();

export function applyMove(c: Cubie, m: number): Cubie { return multiplyCubie(c, MOVE_T[m]); }

export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---- Facelet <-> cubie (kit cube.mjs's fromFacelets / toFacelets) ----
export function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = identityCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

export function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

export function isSolvedCubie(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---- Coordinates ----
// twist: corner orientations, 3^7 = 2187 (8th corner implied by the sum rule).
// flip: edge orientations, 2^11 = 2048 (12th edge implied).
// slice: which 4 of the 12 edge positions hold the slice edges (FR, FL, BL, BR),
//   C(12,4) = 495, colex rank inverted so the solved state is 0.
// cornerPerm / edgePerm8: factorial number system, 8! = 40320 each.
// slicePerm: permutation of the 4 slice edges among the 4 slice positions, 4! = 24.
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const POW2 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const C12: number[][] = (() => {
  const c: number[][] = [];
  for (let n = 0; n <= 12; n++) {
    c.push([]);
    for (let k = 0; k <= 4; k++) c[n].push(k === 0 ? 1 : n === 0 ? 0 : (c[n - 1][k - 1] ?? 0) + (c[n - 1][k] ?? 0));
  }
  return c;
})();

export function encodeTwist(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t += co[i] * POW3[6 - i];
  return t;
}
export function decodeTwist(t: number, co: number[]): void {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
}
export function encodeFlip(eo: number[]): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f += eo[i] * POW2[10 - i];
  return f;
}
export function decodeFlip(f: number, eo: number[]): void {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; f = (f / 2) | 0; sum += eo[i]; }
  eo[11] = (2 - (sum % 2)) % 2;
}
// positions: sorted array of the 4 positions holding slice edges.
export function encodeSlicePos(p: number[]): number {
  return 494 - (C12[p[0]][1] + C12[p[1]][2] + C12[p[2]][3] + C12[p[3]][4]);
}
export function decodeSlicePos(s: number, p: number[]): void {
  let rank = 494 - s;
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (C12[n + 1][k] <= rank) n++;
    p[k - 1] = n;
    rank -= C12[n][k];
  }
}
export function encodePerm8(perm: number[]): number {
  let idx = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (perm[j] < perm[i]) smaller++;
    idx += smaller * FACT[7 - i];
  }
  return idx;
}
export function decodePerm8(idx: number, perm: number[]): void {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    perm[i] = avail[q];
    avail.splice(q, 1);
  }
}
export function encodeSlicePerm(s: number[]): number {
  let idx = 0;
  for (let i = 0; i < 4; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (s[j] < s[i]) smaller++;
    idx += smaller * FACT[3 - i];
  }
  return idx;
}
export function decodeSlicePerm(idx: number, s: number[]): void {
  const avail = [0, 1, 2, 3];
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    s[i] = avail[q];
    avail.splice(q, 1);
  }
}

// Phase-2 moves (the subgroup H): U, U2, U', D, D2, D', R2, L2, F2, B2.
export const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

export interface Tables {
  twistMove: Int32Array; // [2187][18]
  flipMove: Int32Array; // [2048][18]
  sliceMove: Int32Array; // [495][18]
  cornerMoveP2: Int32Array; // [40320][10]
  edgeMoveP2: Int32Array; // [40320][10]
  slicePermMove: Int32Array; // [24][10]
  sliceTwist: Int8Array; // [495][2187]
  sliceFlip: Int8Array; // [495][2048]
  twistFlip: Int8Array; // [2187][2048]
  cornerSlice: Int8Array; // [40320][24]
  edgeSlice: Int8Array; // [40320][24]
}

function buildMoveTables(): Pick<Tables, 'twistMove' | 'flipMove' | 'sliceMove' | 'cornerMoveP2' | 'edgeMoveP2' | 'slicePermMove'> {
  const twistMove = new Int32Array(2187 * 18);
  const flipMove = new Int32Array(2048 * 18);
  const sliceMove = new Int32Array(495 * 18);
  const cornerMoveP2 = new Int32Array(40320 * 10);
  const edgeMoveP2 = new Int32Array(40320 * 10);
  const slicePermMove = new Int32Array(24 * 10);
  const co = new Array<number>(8);
  const eo = new Array<number>(12);
  const pos = new Array<number>(4);
  const set = new Array<boolean>(12);
  const perm = new Array<number>(8);
  const sp = new Array<number>(4);
  for (let m = 0; m < 18; m++) {
    const T = MOVE_T[m];
    for (let t = 0; t < 2187; t++) {
      decodeTwist(t, co);
      const nc = new Array<number>(8);
      for (let to = 0; to < 8; to++) nc[to] = (co[T.cp[to]] + T.co[to]) % 3;
      twistMove[t * 18 + m] = encodeTwist(nc);
    }
    for (let f = 0; f < 2048; f++) {
      decodeFlip(f, eo);
      const ne = new Array<number>(12);
      for (let to = 0; to < 12; to++) ne[to] = (eo[T.ep[to]] + T.eo[to]) % 2;
      flipMove[f * 18 + m] = encodeFlip(ne);
    }
    for (let s = 0; s < 495; s++) {
      decodeSlicePos(s, pos);
      for (let i = 0; i < 12; i++) set[i] = false;
      for (let i = 0; i < 4; i++) set[pos[i]] = true;
      const np: number[] = [];
      for (let to = 0; to < 12; to++) if (set[T.ep[to]]) np.push(to);
      sliceMove[s * 18 + m] = encodeSlicePos(np);
    }
  }
  for (let slot = 0; slot < 10; slot++) {
    const m = P2MOVES[slot];
    const T = MOVE_T[m];
    for (let c = 0; c < 40320; c++) {
      decodePerm8(c, perm);
      // newCp[to] = perm[T.cp[to]] (multiply convention: state * move).
      const ncp = new Array<number>(8);
      for (let to = 0; to < 8; to++) ncp[to] = perm[T.cp[to]];
      cornerMoveP2[c * 10 + slot] = encodePerm8(ncp);
      const nep = new Array<number>(8);
      for (let to = 0; to < 8; to++) nep[to] = perm[T.ep[to]];
      edgeMoveP2[c * 10 + slot] = encodePerm8(nep);
    }
    for (let s = 0; s < 24; s++) {
      decodeSlicePerm(s, sp);
      const nsp = new Array<number>(4);
      for (let i = 0; i < 4; i++) nsp[i] = sp[T.ep[8 + i] - 8];
      slicePermMove[s * 10 + slot] = encodeSlicePerm(nsp);
    }
  }
  return { twistMove, flipMove, sliceMove, cornerMoveP2, edgeMoveP2, slicePermMove };
}

// ---- Pruning tables: BFS distances over combined coordinates ----
function buildCombined(moveA: Int32Array, nA: number, moveB: Int32Array, nB: number, nMoves: number): Int8Array {
  const n = nA * nB;
  const dist = new Int8Array(n).fill(-1);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / nB) | 0;
    const b = s % nB;
    const d = dist[s];
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[baseA + m] * nB + moveB[baseB + m];
      if (dist[ns] < 0) { dist[ns] = d + 1; queue[tail++] = ns; }
    }
  }
  return dist;
}

export function buildTables(): Tables {
  const mt = buildMoveTables();
  const sliceTwist = buildCombined(mt.sliceMove, 495, mt.twistMove, 2187, 18);
  const sliceFlip = buildCombined(mt.sliceMove, 495, mt.flipMove, 2048, 18);
  const twistFlip = buildCombined(mt.twistMove, 2187, mt.flipMove, 2048, 18);
  const cornerSlice = buildCombined(mt.cornerMoveP2, 40320, mt.slicePermMove, 24, 10);
  const edgeSlice = buildCombined(mt.edgeMoveP2, 40320, mt.slicePermMove, 24, 10);
  const tables: Tables = { ...mt, sliceTwist, sliceFlip, twistFlip, cornerSlice, edgeSlice };
  TBL = tables;
  TW_MOVE = tables.twistMove;
  FL_MOVE = tables.flipMove;
  SL_MOVE = tables.sliceMove;
  CP_MOVE = tables.cornerMoveP2;
  EP_MOVE = tables.edgeMoveP2;
  SP_MOVE = tables.slicePermMove;
  STW_TAB = tables.sliceTwist;
  SFL_TAB = tables.sliceFlip;
  TFL_TAB = tables.twistFlip;
  CSL_TAB = tables.cornerSlice;
  ESL_TAB = tables.edgeSlice;
  return tables;
}

// ---- Solver state (module-level for speed; one cube at a time) ----
let TBL: Tables | null = null;
// Fast direct references to the table arrays (set by buildTables), so the
// hot DFS loops never chase a property off the Tables object.
let TW_MOVE: Int32Array = new Int32Array(0);
let FL_MOVE: Int32Array = new Int32Array(0);
let SL_MOVE: Int32Array = new Int32Array(0);
let CP_MOVE: Int32Array = new Int32Array(0);
let EP_MOVE: Int32Array = new Int32Array(0);
let SP_MOVE: Int32Array = new Int32Array(0);
let STW_TAB: Int8Array = new Int8Array(0);
let SFL_TAB: Int8Array = new Int8Array(0);
let TFL_TAB: Int8Array = new Int8Array(0);
let CSL_TAB: Int8Array = new Int8Array(0);
let ESL_TAB: Int8Array = new Int8Array(0);
const MFACES = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5];
// Phase-1 coordinates of the state the DFS is currently on.
let tw = 0;
let fl = 0;
let sl = 0;
// Shared deterministic node budget for the cube being solved.
let nodes = 0;
let nodesP2 = 0;
let nodeLimit = 0;
let aborted = false;

// Optional progress hook (diagnostics only; unset in grading runs).
export interface ProgressInfo { phase: string; view: number; d1: number; nodes: number; nodesP2: number; bestLen: number; collected: number; raw: number }
let progressHook: ((info: ProgressInfo) => void) | null = null;
export function setProgressHook(fn: ((info: ProgressInfo) => void) | null): void { progressHook = fn; }
let curView = 0;

function dist1(): number {
  const a = STW_TAB[sl * 2187 + tw];
  const b = SFL_TAB[sl * 2048 + fl];
  const c = TFL_TAB[tw * 2048 + fl];
  let m = a > b ? a : b;
  if (c > m) m = c;
  return m;
}
function dist2(cp: number, ep: number, sp: number): number {
  const a = CSL_TAB[cp * 24 + sp];
  const b = ESL_TAB[ep * 24 + sp];
  return a > b ? a : b;
}

// Phase-2 coordinates of a cubie state (corner perm, UD-edge perm, slice perm).
function phase2Coords(c: Cubie): [number, number, number] {
  const cp = encodePerm8(c.cp);
  const ep8 = encodePerm8(c.ep.slice(0, 8));
  const spArr = [c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8];
  return [cp, ep8, encodeSlicePerm(spArr)];
}

// ---- Phase-1 DFS (collect-then-solve) ----
const COLLECT_CAP = 1000000;
const collectMoves = new Int8Array(COLLECT_CAP * 13);
const collectD2 = new Int8Array(COLLECT_CAP);
let collectN = 0;
let collectRaw = 0;
const path: number[] = new Array<number>(13);
let startCubie: Cubie = identityCubie();
let bestLen = Infinity;
let bestMoves: number[] | null = null;

function recordSolution(maxDepth: number): void {
  collectRaw++;
  let c = startCubie;
  for (let i = 0; i < maxDepth; i++) c = applyMove(c, path[i]);
  const [cp, ep, sp] = phase2Coords(c);
  const d2 = dist2(cp, ep, sp);
  if (maxDepth + d2 >= bestLen) return;
  if (collectN >= COLLECT_CAP) return;
  for (let i = 0; i < maxDepth; i++) collectMoves[collectN * 13 + i] = path[i];
  collectD2[collectN] = d2;
  collectN++;
}

function dfs1(depth: number, maxDepth: number, prevFace: number, prevPrevFace: number): void {
  nodes++;
  if (nodes > nodeLimit) { aborted = true; return; }
  if (depth === maxDepth) {
    if (tw === 0 && fl === 0 && sl === 0) recordSolution(maxDepth);
    return;
  }
  // Inlined dist1: max of the three combined pruning tables.
  const da = STW_TAB[sl * 2187 + tw];
  const db = SFL_TAB[sl * 2048 + fl];
  const dc = TFL_TAB[tw * 2048 + fl];
  const d = da > db ? (da > dc ? da : dc) : (db > dc ? db : dc);
  if (depth + d > maxDepth) return;
  for (let m = 0; m < 18; m++) {
    const face = MFACES[m];
    if (face === prevFace) continue;
    if (face === prevPrevFace && (face ^ 3) === prevFace) continue;
    const otw = tw;
    const ofl = fl;
    const osl = sl;
    tw = TW_MOVE[tw * 18 + m];
    fl = FL_MOVE[fl * 18 + m];
    sl = SL_MOVE[sl * 18 + m];
    path[depth] = m;
    dfs1(depth + 1, maxDepth, face, prevFace);
    tw = otw;
    fl = ofl;
    sl = osl;
    if (aborted) return;
  }
}

// ---- Phase-2 IDA* ----
const p2path: number[] = new Array<number>(18);
let p2cp = 0;
let p2ep = 0;
let p2sp = 0;

function dfs2(depth: number, maxDepth: number, prevFace: number, prevPrevFace: number): boolean {
  nodes++;
  nodesP2++;
  if (nodes > nodeLimit) { aborted = true; return false; }
  if (depth === maxDepth) return p2cp === 0 && p2ep === 0 && p2sp === 0;
  if (depth + dist2(p2cp, p2ep, p2sp) > maxDepth) return false;
  for (let slot = 0; slot < 10; slot++) {
    const m = P2MOVES[slot];
    const face = MFACES[m];
    if (face === prevFace) continue;
    if (face === prevPrevFace && (face ^ 3) === prevFace) continue;
    const ocp = p2cp;
    const oep = p2ep;
    const osp = p2sp;
    p2cp = CP_MOVE[p2cp * 10 + slot];
    p2ep = EP_MOVE[p2ep * 10 + slot];
    p2sp = SP_MOVE[p2sp * 10 + slot];
    p2path[depth] = m;
    if (dfs2(depth + 1, maxDepth, face, prevFace)) return true;
    p2cp = ocp;
    p2ep = oep;
    p2sp = osp;
    if (aborted) return false;
  }
  return false;
}

function solvePhase2(cp: number, ep: number, sp: number, maxDepth: number): number[] | null {
  const d0 = dist2(cp, ep, sp);
  for (let d = d0; d <= maxDepth; d++) {
    p2cp = cp;
    p2ep = ep;
    p2sp = sp;
    if (dfs2(0, d, -1, -1)) return p2path.slice(0, d);
    if (aborted) return null;
  }
  return null;
}

// Solve one view (one subgroup axis) for phase-1 depths minD1..maxD1
// (minD1 < 0 means start at the heuristic lower bound).
function solveView(viewCubie: Cubie, mapBack: number[] | null, minD1: number, maxD1: number): void {
  startCubie = viewCubie;
  const spos: number[] = [];
  for (let p = 0; p < 12; p++) if (viewCubie.ep[p] >= 8) spos.push(p);
  const tw0 = encodeTwist(viewCubie.co);
  const fl0 = encodeFlip(viewCubie.eo);
  const sl0 = encodeSlicePos(spos);
  tw = tw0;
  fl = fl0;
  sl = sl0;
  const d1min = minD1 < 0 ? dist1() : minD1;
  for (let d1 = d1min; d1 <= maxD1; d1++) {
    if (d1 >= bestLen) break;
    if (aborted) break;
    collectN = 0;
    collectRaw = 0;
    tw = tw0;
    fl = fl0;
    sl = sl0;
    dfs1(0, d1, -1, -1);
    if (aborted) {
      // The enumeration hit its node cap: the collected solutions are still
      // worth trying in phase 2, so reserve a small budget for that instead
      // of discarding them (this was dropping the whole d1=13 pass's yield).
      aborted = false;
      nodeLimit = nodes + P2_RESERVE;
    }
    if (collectN === 0) continue;
    const idx = new Int32Array(collectN);
    for (let i = 0; i < collectN; i++) idx[i] = i;
    idx.sort((a, b) => collectD2[a] - collectD2[b]);
    for (let k = 0; k < collectN; k++) {
      const i = idx[k];
      const d2 = collectD2[i];
      if (d1 + d2 >= bestLen) break;
      let c = viewCubie;
      for (let j = 0; j < d1; j++) c = applyMove(c, collectMoves[i * 13 + j]);
      const [cp, ep, sp] = phase2Coords(c);
      const sol2 = solvePhase2(cp, ep, sp, bestLen - 1 - d1);
      if (aborted) break;
      if (sol2 !== null) {
        const total = d1 + sol2.length;
        if (total < bestLen) {
          const moves: number[] = [];
          for (let j = 0; j < d1; j++) moves.push(collectMoves[i * 13 + j]);
          for (const mm of sol2) moves.push(mm);
          bestLen = total;
          bestMoves = mapBack === null ? moves : moves.map((mm) => mapBack[(mm / 3) | 0] * 3 + (mm % 3));
        }
      }
    }
    if (progressHook !== null) progressHook({ phase: 'view', view: curView, d1, nodes, nodesP2, bestLen, collected: collectN, raw: collectRaw });
  }
}

// ---- Whole-cube rotations: 3D facelet geometry ----
// Coordinates: x toward R, y toward U, z toward F. A facelet (face, row, col)
// sits at the position below; rows run top-to-bottom as the face is seen from
// outside with U up (F at the bottom of U's picture, F at the top of D's).
function faceletXYZ(face: number, r: number, c: number): [number, number, number] {
  if (face === 0) return [c - 1, 1, r - 1]; // U
  if (face === 1) return [1, 1 - r, 1 - c]; // R
  if (face === 2) return [c - 1, 1 - r, 1]; // F
  if (face === 3) return [c - 1, -1, 1 - r]; // D
  if (face === 4) return [-1, 1 - r, c - 1]; // L
  return [1 - c, 1 - r, -1]; // B
}
function faceNormal(face: number): [number, number, number] {
  return [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]][face];
}
type Rot = (p: [number, number, number]) => [number, number, number];
export const ROT_ID: Rot = (p) => [p[0], p[1], p[2]];
export const ROT_X: Rot = (p) => [p[0], p[2], -p[1]]; // F -> U: new UD axis is the old FB axis
export const ROT_Y: Rot = (p) => [-p[1], p[0], p[2]]; // R -> U: new UD axis is the old RL axis

const POS_KEY = new Map<string, number>();
for (let f = 0; f < 6; f++) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const idx = f * 9 + r * 3 + c;
      const p = faceletXYZ(f, r, c);
      const n = faceNormal(f);
      POS_KEY.set(p.join(',') + '|' + n.join(','), idx);
    }
  }
}

// Rotate a facelet string by rot, then relabel colours so the centres are
// canonical again. Returns the rotated string plus mapBack: a move on face g
// in the rotated frame is a move on face mapBack[g] in the original frame
// (same power — rotations preserve turn direction).
export function rotateFacelets(s: string, rot: Rot): { facelets: string; mapBack: number[] } {
  const out = new Array<string>(54);
  const faceMap = new Array<number>(6);
  for (let f = 0; f < 6; f++) {
    const n = rot(faceNormal(f));
    faceMap[f] = [0, 1, 2, 3, 4, 5].find((g) => {
      const ng = faceNormal(g);
      return ng[0] === n[0] && ng[1] === n[1] && ng[2] === n[2];
    }) as number;
  }
  for (let f = 0; f < 6; f++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const i = f * 9 + r * 3 + c;
        const p = faceletXYZ(f, r, c);
        const n = faceNormal(f);
        const j = POS_KEY.get(rot(p).join(',') + '|' + rot(n).join(','));
        if (j === undefined) throw new Error('rotation lookup failed');
        out[j] = s[i];
      }
    }
  }
  const relabel: Record<string, string> = {};
  for (let f = 0; f < 6; f++) relabel[out[f * 9 + 4]] = FACES[f];
  const relabelled = out.map((ch) => relabel[ch]).join('');
  const mapBack = new Array<number>(6);
  for (let f = 0; f < 6; f++) mapBack[faceMap[f]] = f;
  return { facelets: relabelled, mapBack };
}

// ---- Per-cube orchestration ----
export const NODE_BUDGET = 80000000;
export const D13_CAP = 60000000;
// Nodes reserved for phase-2 attempts after an enumeration hits its cap.
export const P2_RESERVE = 3000000;
// Whole-set node budget: the d1=13 pass runs only while the set's cumulative
// node use stays under this, so a hard set (many 20-move cubes) cannot push
// the run past the 60 s wall. ~600M nodes is ~44 s at the measured rate.
export const TOTAL_NODE_CAP = 600000000;
let cumulativeNodes = 0;

export function solveCube(cubie: Cubie): number[] {
  bestLen = Infinity;
  bestMoves = null;
  nodes = 0;
  nodesP2 = 0;
  nodeLimit = NODE_BUDGET;
  aborted = false;
  const facelets = toFacelets(cubie);
  const views: { cubie: Cubie; mapBack: number[] | null }[] = [];
  const rots: Rot[] = [ROT_ID, ROT_X, ROT_Y];
  for (const rot of rots) {
    const { facelets: rf, mapBack } = rotateFacelets(facelets, rot);
    const vc = fromFacelets(rf);
    if (vc === null) throw new Error('rotated cube does not parse');
    views.push({ cubie: vc, mapBack: rot === ROT_ID ? null : mapBack });
  }
  let bestViewCubie: Cubie | null = null;
  let bestViewMap: number[] | null = null;
  let bestViewPos = 0;
  let bestViewIdx = 0;
  for (const v of views) {
    curView = bestViewIdx;
    const before = bestLen;
    solveView(v.cubie, v.mapBack, -1, 12);
    if (bestLen < before) { bestViewCubie = v.cubie; bestViewMap = v.mapBack; bestViewPos = bestViewIdx; }
    bestViewIdx++;
    if (aborted) break;
  }
  // Depth-13 phase-1 pass on the best view, only for cubes still at 20+ moves
  // and only while the set's cumulative node budget allows it: a 60M-node
  // prefix of the d1=13 enumeration already holds the improving solutions,
  // so a capped pass buys ~1 move on the hard cubes.
  if (!aborted && bestLen >= 20 && bestViewCubie !== null
    && cumulativeNodes + nodes + D13_CAP + P2_RESERVE <= TOTAL_NODE_CAP) {
    aborted = false;
    nodeLimit = nodes + D13_CAP;
    curView = bestViewPos;
    solveView(bestViewCubie, bestViewMap, 13, 13);
    if (progressHook !== null) progressHook({ phase: 'd13', view: curView, d1: 13, nodes, nodesP2, bestLen, collected: collectN, raw: collectRaw });
  }
  cumulativeNodes += nodes;
  return bestMoves ?? [];
}

export function debugStats(): { nodes: number; nodesP2: number; nodeLimit: number; aborted: boolean; bestLen: number } {
  return { nodes, nodesP2, nodeLimit, aborted, bestLen };
}

// ---- Driver ----
function main(): void {
  TBL = buildTables();
  cumulativeNodes = 0;
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let moves: number[] = [];
    try {
      const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
      const cubie = fromFacelets(facelets);
      if (cubie !== null) moves = solveCube(cubie);
    } catch {
      moves = [];
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n', { mode: 0o644 });
  }
}

// Run the driver only when this file is executed directly (node main.ts);
// importing it from a test harness leaves the solver functions usable alone.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
