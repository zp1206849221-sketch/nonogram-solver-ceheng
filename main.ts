// Nonogram solver: exact line solving (forward/backward DP over block placements),
// constraint propagation to a fixed point, probing at every search node, and
// depth-first search.
// Deterministic: every budget is a count of line solves, never the wall clock;
// no randomness, no environment reads beyond the input/output directories.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNK = 0, FIL = 1, EMP = 2;
const SOLVED = 0, STUCK = 1, CONTRA = 2, OVERBUDGET = 3;

// ---- scratch buffers, grown on demand (single-threaded, not re-entrant) ----
let fwd = new Uint8Array(0), bwd = new Uint8Array(0);
let prefF = new Int32Array(0), prefE = new Int32Array(0);
let capN = 0, capK = 0;
// Line buffers: fixed size, never reallocated by ensure() (solveLine reads
// `line` and writes `out` while ensure may grow the DP tables).
const rowBuf = new Int8Array(256), rowOut = new Int8Array(256);
const colBuf = new Int8Array(256), colOut = new Int8Array(256);
const fillDiff = new Int32Array(257); // solveLine-local, single use at a time
const enumLine = new Int8Array(256); // placement enumeration's working line

function ensure(n, k) {
  // Grow every table together: sizing pref by n alone once left it short
  // when a later line was longer but had fewer blocks (writes past a typed
  // array's end are silently dropped, corrupting the prefix sums).
  if (n > capN || k > capK) {
    capN = Math.max(capN, n); capK = Math.max(capK, k);
    fwd = new Uint8Array((capK + 1) * (capN + 2));
    bwd = new Uint8Array((capK + 1) * (capN + 2));
    prefF = new Int32Array(capN + 2);
    prefE = new Int32Array(capN + 2);
  }
}

// Solve one line exactly: `line` holds UNK/FIL/EMP, `clue` the block lengths.
// Writes the cells every consistent placement agrees on into `out`
// (UNK where placements disagree). Returns false when no placement fits.
function solveLine(line, clue, out) {
  const L = line.length, k = clue.length;
  ensure(L, k);
  const W1 = L + 1, W2 = L + 2;
  prefF[0] = 0; prefE[0] = 0;
  for (let i = 0; i < L; i++) {
    prefF[i + 1] = prefF[i] + (line[i] === FIL ? 1 : 0);
    prefE[i + 1] = prefE[i] + (line[i] === EMP ? 1 : 0);
  }
  const noF = (a, b) => prefF[b] - prefF[a] === 0;
  const noE = (a, b) => prefE[b] - prefE[a] === 0;
  // fwd[j*W1+i]: blocks 0..j-1 fit in [0,i)
  for (let i = 0; i <= L; i++) fwd[i] = noF(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) fwd[j * W1] = 0; // no blocks fit in an empty prefix
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1], base = j * W1;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FIL;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && noE(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FIL && fwd[(j - 1) * W1 + s - 1] === 1;
        }
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  // bwd[j*W2+i]: blocks j..k-1 fit in [i,L)
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noF(i, L) ? 1 : 0;
  for (let j = 0; j < k; j++) bwd[j * W2 + L] = 0; // blocks remain, no cells left
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j], base = j * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FIL && bwd[base + i + 1] === 1;
      if (!ok) {
        const e = i + len;
        if (e <= L && noE(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== FIL && bwd[(j + 1) * W2 + e + 1] === 1;
        }
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  // Fillable cells via one difference array over all valid block placements:
  // for each block j and each start s where it can sit, mark [s, s+len).
  fillDiff.fill(0, 0, L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noE(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : (s >= 1 && line[s - 1] !== FIL && fwd[j * W1 + s - 1] === 1);
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : (e < L && line[e] !== FIL && bwd[(j + 1) * W2 + e + 1] === 1);
      if (!right) continue;
      fillDiff[s]++; fillDiff[e]--;
    }
  }
  let fillRun = 0;
  for (let c = 0; c < L; c++) {
    fillRun += fillDiff[c];
    if (line[c] === FIL) { out[c] = FIL; continue; }
    if (line[c] === EMP) { out[c] = EMP; continue; }
    let canE = false;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canE = true; break; }
    }
    const canF = fillRun > 0;
    if (!canE && !canF) return false;
    out[c] = canF && canE ? UNK : canF ? FIL : EMP;
  }
  return true;
}

function lineClueOk(cells, clue) {
  let j = 0, run = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === FIL) run++;
    else if (run > 0) {
      if (j >= clue.length || clue[j] !== run) return false;
      j++; run = 0;
    }
  }
  if (run > 0) {
    if (j >= clue.length || clue[j] !== run) return false;
    j++;
  }
  return j === clue.length;
}

function verifyAll(p, grid) {
  for (let y = 0; y < p.H; y++) {
    for (let x = 0; x < p.W; x++) rowBuf[x] = grid[y * p.W + x];
    if (!lineClueOk(rowBuf.subarray(0, p.W), p.rows[y])) return false;
  }
  for (let x = 0; x < p.W; x++) {
    for (let y = 0; y < p.H; y++) colBuf[y] = grid[y * p.W + x];
    if (!lineClueOk(colBuf.subarray(0, p.H), p.cols[x])) return false;
  }
  return true;
}

// Propagate to a fixed point. dirtyR/dirtyC (Uint8) say which lines to (re)check;
// null means all. ctx carries the work counter and budget.
function propagate(p, grid, dirtyR, dirtyC, ctx) {
  const W = p.W, H = p.H;
  const dR = dirtyR || new Uint8Array(H).fill(1);
  const dC = dirtyC || new Uint8Array(W).fill(1);
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!dR[y]) continue;
      dR[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) { const v = grid[y * W + x]; rowBuf[x] = v; if (v === UNK) unk++; }
      // A line that just became full must still match its clue: without this
      // check a wrong full line is only caught at the final verify, and the
      // search wanders instead of backtracking.
      if (!unk) { if (!lineClueOk(rowBuf.subarray(0, W), p.rows[y])) return CONTRA; continue; }
      if (++ctx.work > ctx.budget) return OVERBUDGET;
      if (!solveLine(rowBuf.subarray(0, W), p.rows[y], rowOut)) return CONTRA;
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) { grid[y * W + x] = rowOut[x]; dC[x] = 1; more = true; }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!dC[x]) continue;
      dC[x] = 0;
      let unk = 0;
      for (let y = 0; y < H; y++) { const v = grid[y * W + x]; colBuf[y] = v; if (v === UNK) unk++; }
      if (!unk) { if (!lineClueOk(colBuf.subarray(0, H), p.cols[x])) return CONTRA; continue; }
      if (++ctx.work > ctx.budget) return OVERBUDGET;
      if (!solveLine(colBuf.subarray(0, H), p.cols[x], colOut)) return CONTRA;
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) { grid[y * W + x] = colOut[y]; dR[y] = 1; more = true; }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNK) return STUCK;
  return verifyAll(p, grid) ? SOLVED : CONTRA;
}

// Probing: try every unknown cell both ways (dirty-only propagation from the
// trial cell); adopt contradictions and common deductions. Returns a status;
// on SOLVED, grid holds the solution. Sound deductions are kept even on OVERBUDGET.
function probe(p, grid, ctx) {
  const W = p.W, H = p.H;
  const dR = new Uint8Array(H), dC = new Uint8Array(W);
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNK) continue;
      if (ctx.work > ctx.budget) return OVERBUDGET;
      const y = (cell / W) | 0, x = cell % W;
      let solvedGrid = null, contraF = false, contraE = false;
      let gF = null, gE = null;
      for (const [v, slot] of [[FIL, 0], [EMP, 1]]) {
        const g = grid.slice();
        g[cell] = v;
        dR.fill(0); dC.fill(0); dR[y] = 1; dC[x] = 1;
        const r = propagate(p, g, dR, dC, ctx);
        if (r === SOLVED) { solvedGrid = g; break; }
        if (r === CONTRA) { if (slot === 0) contraF = true; else contraE = true; }
        else if (r === OVERBUDGET) return OVERBUDGET;
        else if (slot === 0) gF = g; else gE = g;
      }
      if (solvedGrid) { grid.set(solvedGrid); return SOLVED; }
      if (contraF && contraE) return CONTRA;
      if (contraF || contraE) {
        grid[cell] = contraF ? EMP : FIL;
        dR.fill(0); dC.fill(0); dR[y] = 1; dC[x] = 1;
        const r = propagate(p, grid, dR, dC, ctx);
        if (r === SOLVED) return SOLVED;
        if (r === CONTRA) return CONTRA;
        if (r === OVERBUDGET) return OVERBUDGET;
        moved = true;
        continue;
      }
      if (gF && gE) {
        let changed = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNK && gF[i] !== UNK && gF[i] === gE[i]) { grid[i] = gF[i]; changed = true; }
        }
        if (changed) {
          const r = propagate(p, grid, null, null, ctx);
          if (r === SOLVED) return SOLVED;
          if (r === CONTRA) return CONTRA;
          if (r === OVERBUDGET) return OVERBUDGET;
          moved = true;
        }
      }
    }
    if (!moved) break;
    const r = propagate(p, grid, null, null, ctx);
    if (r !== STUCK) return r;
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNK) return STUCK;
  return verifyAll(p, grid) ? SOLVED : CONTRA;
}

// Enumerate the placements of `clue` consistent with the partial `line`
// (UNK/FIL/EMP). Returns the placements (full lines: FIL on blocks, EMP
// elsewhere), or null when more than `cap` exist. Deterministic order:
// blocks placed left to right, starts ascending.
function enumPlacements(line, clue, cap) {
  const L = line.length, k = clue.length;
  prefF[0] = 0; prefE[0] = 0;
  for (let i = 0; i < L; i++) { prefF[i + 1] = prefF[i] + (line[i] === FIL ? 1 : 0); prefE[i + 1] = prefE[i] + (line[i] === EMP ? 1 : 0); }
  const noF = (a, b) => prefF[b] - prefF[a] === 0;
  const noE = (a, b) => prefE[b] - prefE[a] === 0;
  const out = [];
  const cur = new Int8Array(L).fill(EMP);
  let over = false;
  // Step cap: a line with very few placements can still hide a huge
  // placement tree, and proving that takes unbounded time. The cap is a
  // deterministic count; exceeding it just means "don't branch on this line".
  let steps = 0;
  const STEP_CAP = 20000;
  const rec = (j, pos) => {
    if (over) return;
    if (++steps > STEP_CAP) { over = true; return; }
    if (j === k) {
      if (noF(pos, L)) { out.push(cur.slice()); if (out.length > cap) over = true; }
      return;
    }
    const len = clue[j];
    // remaining blocks need this much room after this one
    let rest = 0;
    for (let t = j + 1; t < k; t++) rest += clue[t] + 1;
    for (let s = pos; s + len + rest <= L; s++) {
      if (!noF(pos, s) || !noE(s, s + len)) continue;
      if (j > 0 && line[s - 1] === FIL) continue;
      for (let i = s; i < s + len; i++) cur[i] = FIL;
      rec(j + 1, s + len + 1);
      for (let i = s; i < s + len; i++) cur[i] = EMP;
      if (over) return;
    }
  };
  rec(0, 0);
  return over ? null : out;
}

// Pick the branch: the row/column with fewest unknown cells; enumerate its
// placements (cap 32) and branch over them. Falls back to a single cell when
// that line has too many placements. Only the one most constrained line is
// enumerated: enumeration cost is real work, so it is kept out of the
// per-node hot path and the search is capped by nodes as well as line solves.
function chooseBranch(p, grid) {
  const W = p.W, H = p.H;
  let best = null; // {isRow, idx, unk, first}
  for (let y = 0; y < H; y++) {
    let n = 0, first = -1;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNK) { n++; if (first < 0) first = y * W + x; }
    if (n > 0 && (!best || n < best.unk)) best = { isRow: true, idx: y, unk: n, first };
  }
  for (let x = 0; x < W; x++) {
    let n = 0, first = -1;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNK) { n++; if (first < 0) first = y * W + x; }
    if (n > 0 && (!best || n < best.unk)) best = { isRow: false, idx: x, unk: n, first };
  }
  if (!best) return null;
  const L = best.isRow ? W : H;
  for (let t = 0; t < L; t++) enumLine[t] = best.isRow ? grid[best.idx * W + t] : grid[t * W + best.idx];
  const pls = enumPlacements(enumLine.subarray(0, L), best.isRow ? p.rows[best.idx] : p.cols[best.idx], 32);
  if (pls && pls.length >= 1) return { isRow: best.isRow, idx: best.idx, placements: pls };
  return { cell: best.first };
}

// dR/dC are the lines to (re)check first: null means all of them (the root).
// A child starts from its parent's fixed point, so only the lines its branch
// touched need checking; the fixpoint loop marks the rest as changes spread.
function search(p, grid, ctx, depth, dR, dC) {
  if (++ctx.nodes > ctx.nodeBudget) return null;
  const r = propagate(p, grid, dR, dC, ctx);
  if (r === SOLVED) return grid;
  if (r !== STUCK) return null; // contradiction or over budget
  {
    // Probing at every node, with its own allowance: when it runs out, the
    // deductions made so far are kept and the search continues branching.
    // Probing only at the root left the mid-size puzzles unsolved: a deeper
    // node sits closer to a contradiction, so a probe there is cheaper and
    // more decisive than at the root, and its deductions prune the subtree.
    const saved = ctx.budget;
    ctx.budget = Math.min(ctx.budget, ctx.work + ctx.probeAllowance);
    const pr = probe(p, grid, ctx);
    ctx.budget = saved;
    if (pr === SOLVED) return grid;
    if (pr === CONTRA) return null;
    // Probing may stop mid-pass, so re-establish the fixed point.
    const r2 = propagate(p, grid, null, null, ctx);
    if (r2 === SOLVED) return grid;
    if (r2 !== STUCK) return null;
  }
  const br = chooseBranch(p, grid);
  if (!br) return verifyAll(p, grid) ? grid : null;
  if (br.placements) {
    for (const pl of br.placements) {
      const g = grid.slice();
      const ndR = new Uint8Array(p.H), ndC = new Uint8Array(p.W);
      if (br.isRow) {
        ndR[br.idx] = 1;
        for (let x = 0; x < p.W; x++) { if (pl[x] !== grid[br.idx * p.W + x]) ndC[x] = 1; g[br.idx * p.W + x] = pl[x]; }
      } else {
        ndC[br.idx] = 1;
        for (let y = 0; y < p.H; y++) { if (pl[y] !== grid[y * p.W + br.idx]) ndR[y] = 1; g[y * p.W + br.idx] = pl[y]; }
      }
      const res = search(p, g, ctx, depth + 1, ndR, ndC);
      if (res) return res;
      if (ctx.work > ctx.budget) return null;
    }
    return null;
  }
  for (const v of [FIL, EMP]) {
    const g = grid.slice();
    g[br.cell] = v;
    const y = (br.cell / p.W) | 0, x = br.cell % p.W;
    const ndR = new Uint8Array(p.H), ndC = new Uint8Array(p.W);
    ndR[y] = 1; ndC[x] = 1;
    const res = search(p, g, ctx, depth + 1, ndR, ndC);
    if (res) return res;
    if (ctx.work > ctx.budget) return null;
  }
  return null;
}

function parsePuzzle(text) {
  const lines = text.split('\n');
  const [W, H] = lines[0].trim().split(/\s+/).map(Number);
  const rows = [], cols = [];
  for (let y = 0; y < H; y++) {
    const t = (lines[1 + y] || '0').trim();
    rows.push(t === '0' ? [] : t.split(/\s+/).map(Number));
  }
  for (let x = 0; x < W; x++) {
    const t = (lines[1 + H + x] || '0').trim();
    cols.push(t === '0' ? [] : t.split(/\s+/).map(Number));
  }
  return { W, H, rows, cols };
}

function gridText(p, grid) {
  const out = [];
  for (let y = 0; y < p.H; y++) {
    let s = '';
    for (let x = 0; x < p.W; x++) s += grid[y * p.W + x] === FIL ? '#' : '.';
    out.push(s);
  }
  return out.join('\n') + '\n';
}

// Work budget (line solves) per puzzle, scaled by size. The wall is 60 s for
// the whole set on a 1-CPU sandbox that runs slower than this machine, so the
// budgets are set for a worst case (every puzzle burning its full budget) of
// roughly 20 s locally. Puzzles that fail at a large budget fail at a small
// one too; the budget is spent where it can still win.
function budgetFor(p) {
  const cells = p.W * p.H;
  if (cells <= 700) return 50000;
  if (cells <= 1500) return 100000;
  if (cells <= 2500) return 120000;
  return 50000;
}

// Node budget per puzzle: enumeration and branching cost real time that the
// line-solve count does not see, so the search is capped by nodes too.
function nodeBudgetFor(p) {
  const cells = p.W * p.H;
  if (cells <= 700) return 3000;
  if (cells <= 1500) return 6000;
  if (cells <= 2500) return 10000;
  return 6000;
}

// Probing allowance (line solves) per node visit: probing is powerful but
// expensive, so each visit gets only a slice of the puzzle's budget. On the
// largest puzzles it determines almost nothing, so its slice there is small.
function probeAllowanceFor(p) {
  const cells = p.W * p.H;
  if (cells <= 700) return 15000;
  if (cells <= 1500) return 20000;
  if (cells <= 2500) return 15000;
  return 5000;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  let puzzle;
  try {
    puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  } catch {
    continue;
  }
  const grid = new Int8Array(puzzle.W * puzzle.H);
  const ctx = { work: 0, nodes: 0, budget: budgetFor(puzzle), nodeBudget: nodeBudgetFor(puzzle), probeAllowance: probeAllowanceFor(puzzle) };
  const sol = search(puzzle, grid, ctx, 0, null, null);
  const finalGrid = sol || grid;
  // Any cell still unknown is written as empty: the format stays valid.
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, finalGrid));
}
