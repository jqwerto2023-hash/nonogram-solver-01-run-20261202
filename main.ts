// Nonogram solver for nonogram-solver-01-run-20261202.
// Reads /input/<id>/puzzle.txt ("<width> <height>", then one line of block
// lengths per row, then one per column; an empty clue is "0") and writes
// /output/<id>/solution.txt: one line per row, '#' filled, '.' empty.
// Standard library only, no network, deterministic: the search is budgeted
// by node count, never by the wall clock.
//
// Method: exact line solving by forward/backward dynamic programming
// (a cell is forced iff it has the same value in every placement of its
// line consistent with the cells known so far), iterated to a fixed point
// with a worklist (only lines touching a newly forced cell are re-checked),
// then deterministic backtracking search: branch on the unsolved line
// with the fewest placements, trying its placements most likely first
// (scored by the intersecting lines' fill probabilities). Any grid
// satisfying every clue scores full points, so the first complete grid
// found wins.
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;
const COUNT_CAP = 1000000000000;

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const parts = lines[0].trim().split(/\s+/).map(Number);
  const width = parts[0];
  const height = parts[1];
  const clue = (l) => {
    const t = (l || '').trim();
    if (t === '0' || t === '') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

// Analyse one line. cells: 0 unknown, 1 filled, 2 empty.
// Returns { feasible, count, possibleFill[], possibleEmpty[] }.
// count is the number of consistent placements (capped at COUNT_CAP).
function analyseLine(cells, clues) {
  const n = cells.length;
  const m = clues.length;
  const canFill = new Array(n);
  const canEmpty = new Array(n);
  for (let i = 0; i < n; i++) {
    canFill[i] = cells[i] !== EMPTY;
    canEmpty[i] = cells[i] !== FILLED;
  }
  const bad = new Array(n + 1).fill(0);
  for (let i = 0; i < n; i++) bad[i + 1] = bad[i] + (canFill[i] ? 0 : 1);
  const blockOk = (s, len) => bad[s + len] - bad[s] === 0;

  const F = [];
  const C = [];
  for (let i = 0; i <= n; i++) {
    F.push(new Array(m + 1).fill(false));
    C.push(new Array(m + 1).fill(0));
  }
  F[0][0] = true;
  C[0][0] = 1;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= m; j++) {
      if (!F[i][j] || C[i][j] === 0) continue;
      if (canEmpty[i]) {
        F[i + 1][j] = true;
        C[i + 1][j] = Math.min(COUNT_CAP, C[i + 1][j] + C[i][j]);
      }
      if (j < m) {
        const len = clues[j];
        if (i + len <= n && blockOk(i, len)) {
          if (i + len === n) {
            F[n][j + 1] = true;
            C[n][j + 1] = Math.min(COUNT_CAP, C[n][j + 1] + C[i][j]);
          } else if (canEmpty[i + len]) {
            F[i + len + 1][j + 1] = true;
            C[i + len + 1][j + 1] = Math.min(COUNT_CAP, C[i + len + 1][j + 1] + C[i][j]);
          }
        }
      }
    }
  }
  const B = [];
  for (let i = 0; i <= n; i++) B.push(new Array(m + 1).fill(false));
  B[n][m] = true;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      let ok = false;
      if (canEmpty[i] && B[i + 1][j]) ok = true;
      if (!ok && j < m) {
        const len = clues[j];
        if (i + len <= n && blockOk(i, len)) {
          if (i + len === n) {
            if (B[n][j + 1]) ok = true;
          } else if (canEmpty[i + len] && B[i + len + 1][j + 1]) ok = true;
        }
      }
      B[i][j] = ok;
    }
  }
  const feasible = F[n][m];
  const count = feasible ? C[n][m] : 0;
  const possibleFill = new Array(n).fill(false);
  const possibleEmpty = new Array(n).fill(false);
  if (feasible) {
    for (let i = 0; i < n; i++) {
      if (canEmpty[i]) {
        for (let j = 0; j <= m; j++) {
          if (F[i][j] && B[i + 1][j]) { possibleEmpty[i] = true; break; }
        }
        if (!possibleEmpty[i]) {
          // Empty as the separator right after a block: the block ends
          // at i, the forward DP consumed the separator with its block,
          // so no F[i][j] state sits at i.
          for (let j = 0; j < m; j++) {
            const len = clues[j];
            const s = i - len;
            if (s < 0 || !F[s][j] || !blockOk(s, len)) continue;
            if (B[i + 1][j + 1]) { possibleEmpty[i] = true; break; }
          }
        }
      }
      for (let j = 0; j < m && !possibleFill[i]; j++) {
        const len = clues[j];
        const sMin = Math.max(0, i - len + 1);
        const sMax = Math.min(i, n - len);
        for (let s = sMin; s <= sMax; s++) {
          if (!F[s][j] || !blockOk(s, len)) continue;
          if (s + len === n) {
            if (j + 1 === m) { possibleFill[i] = true; break; }
          } else if (canEmpty[s + len] && B[s + len + 1][j + 1]) {
            possibleFill[i] = true; break;
          }
        }
      }
    }
  }
  return { feasible, count, possibleFill, possibleEmpty };
}

// Fill probability of each cell of a line, counted over all its
// consistent placements. Used only to order branch placements.
function lineFillProb(cells, clues) {
  const n = cells.length;
  const m = clues.length;
  const canFill = new Array(n);
  const canEmpty = new Array(n);
  for (let i = 0; i < n; i++) {
    canFill[i] = cells[i] !== EMPTY;
    canEmpty[i] = cells[i] !== FILLED;
  }
  const bad = new Array(n + 1).fill(0);
  for (let i = 0; i < n; i++) bad[i + 1] = bad[i] + (canFill[i] ? 0 : 1);
  const blockOk = (s, len) => bad[s + len] - bad[s] === 0;
  const C = [];
  for (let i = 0; i <= n; i++) C.push(new Array(m + 1).fill(0));
  C[0][0] = 1;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= m; j++) {
      if (C[i][j] === 0) continue;
      if (canEmpty[i]) C[i + 1][j] = Math.min(COUNT_CAP, C[i + 1][j] + C[i][j]);
      if (j < m) {
        const len = clues[j];
        if (i + len <= n && blockOk(i, len)) {
          if (i + len === n) C[n][j + 1] = Math.min(COUNT_CAP, C[n][j + 1] + C[i][j]);
          else if (canEmpty[i + len]) C[i + len + 1][j + 1] = Math.min(COUNT_CAP, C[i + len + 1][j + 1] + C[i][j]);
        }
      }
    }
  }
  const CB = [];
  for (let i = 0; i <= n; i++) CB.push(new Array(m + 1).fill(0));
  CB[n][m] = 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      let cnt = 0;
      if (canEmpty[i]) cnt = Math.min(COUNT_CAP, cnt + CB[i + 1][j]);
      if (j < m) {
        const len = clues[j];
        if (i + len <= n && blockOk(i, len)) {
          if (i + len === n) cnt = Math.min(COUNT_CAP, cnt + CB[n][j + 1]);
          else if (canEmpty[i + len]) cnt = Math.min(COUNT_CAP, cnt + CB[i + len + 1][j + 1]);
        }
      }
      CB[i][j] = cnt;
    }
  }
  const total = C[n][m];
  const prob = new Array(n).fill(0);
  if (total > 0) {
    for (let i = 0; i < n; i++) {
      let fc = 0;
      for (let j = 0; j < m; j++) {
        const len = clues[j];
        const sMin = Math.max(0, i - len + 1);
        const sMax = Math.min(i, n - len);
        for (let s = sMin; s <= sMax; s++) {
          if (C[s][j] === 0 || !blockOk(s, len)) continue;
          let suffix = 0;
          if (s + len === n) suffix = (j + 1 === m) ? 1 : 0;
          else if (canEmpty[s + len]) suffix = CB[s + len + 1][j + 1];
          if (suffix > 0) fc = Math.min(COUNT_CAP, fc + Math.min(COUNT_CAP, C[s][j] * suffix));
        }
      }
      prob[i] = fc / total;
    }
  }
  return prob;
}

function enumeratePlacements(cells, clues, cap) {
  const n = cells.length;
  const m = clues.length;
  const out = [];
  const line = new Array(n).fill(EMPTY);
  const minLen = new Array(m + 1).fill(0);
  for (let j = m - 1; j >= 0; j--) minLen[j] = minLen[j + 1] + clues[j] + (j + 1 < m ? 1 : 0);
  function rec(pos, j) {
    if (out.length >= cap) return;
    if (j === m) {
      for (let i = pos; i < n; i++) {
        if (cells[i] === FILLED) return;
        line[i] = EMPTY;
      }
      out.push(line.slice());
      return;
    }
    const len = clues[j];
    for (let s = pos; s + len <= n; s++) {
      if (s + minLen[j] > n) break;
      let ok = true;
      for (let i = pos; i < s; i++) {
        if (cells[i] === FILLED) { ok = false; break; }
        line[i] = EMPTY;
      }
      if (!ok) break;
      for (let i = s; i < s + len; i++) {
        if (cells[i] === EMPTY) { ok = false; break; }
      }
      if (!ok) continue;
      for (let i = s; i < s + len; i++) line[i] = FILLED;
      if (s + len === n) {
        if (j + 1 === m) { out.push(line.slice()); if (out.length >= cap) return; }
      } else {
        if (cells[s + len] === FILLED) continue;
        line[s + len] = EMPTY;
        rec(s + len + 1, j + 1);
        if (out.length >= cap) return;
      }
    }
  }
  rec(0, 0);
  return out.length >= cap ? null : out;
}

function getLine(grid, width, height, isRow, idx) {
  const n = isRow ? width : height;
  const cells = new Array(n);
  for (let i = 0; i < n; i++) cells[i] = isRow ? grid[idx * width + i] : grid[i * width + idx];
  return cells;
}
function setLine(grid, width, height, isRow, idx, cells) {
  const n = isRow ? width : height;
  for (let i = 0; i < n; i++) {
    if (isRow) grid[idx * width + i] = cells[i];
    else grid[i * width + idx] = cells[i];
  }
}

function propagate(grid, puzzle) {
  const { width, height, rows, cols } = puzzle;
  const qRow = new Array(height).fill(true);
  const qCol = new Array(width).fill(true);
  const queue = [];
  for (let y = 0; y < height; y++) queue.push([true, y]);
  for (let x = 0; x < width; x++) queue.push([false, x]);
  let head = 0;
  while (head < queue.length) {
    const item = queue[head++];
    const isRow = item[0];
    const idx = item[1];
    if (isRow) qRow[idx] = false; else qCol[idx] = false;
    const cells = getLine(grid, width, height, isRow, idx);
    const clues = isRow ? rows[idx] : cols[idx];
    const a = analyseLine(cells, clues);
    if (!a.feasible) return 'contradiction';
    const n = cells.length;
    for (let i = 0; i < n; i++) {
      const pos = isRow ? idx * width + i : i * width + idx;
      if (grid[pos] !== UNKNOWN) continue;
      if (a.possibleFill[i] && !a.possibleEmpty[i]) {
        grid[pos] = FILLED;
        if (isRow) { if (!qCol[i]) { qCol[i] = true; queue.push([false, i]); } }
        else if (!qRow[i]) { qRow[i] = true; queue.push([true, i]); }
      } else if (a.possibleEmpty[i] && !a.possibleFill[i]) {
        grid[pos] = EMPTY;
        if (isRow) { if (!qCol[i]) { qCol[i] = true; queue.push([false, i]); } }
        else if (!qRow[i]) { qRow[i] = true; queue.push([true, i]); }
      } else if (!a.possibleFill[i] && !a.possibleEmpty[i]) {
        return 'contradiction';
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'unsolved';
  return 'solved';
}

// Full probing: for each unknown cell of the most constrained line,
// try both values with propagation; if one contradicts, the other is
// forced. Repeats while it forces cells, bounded by a probe count so
// the result stays deterministic. Returns false on contradiction.
function probe(grid, puzzle, maxProbes) {
  const { width, height } = puzzle;
  let probes = 0;
  for (;;) {
    if (propagate(grid, puzzle) === 'contradiction') return false;
    let solved = true;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) { solved = false; break; }
    if (solved) return true;
    // Most constrained unsolved line.
    let best = null;
    for (let y = 0; y < height; y++) {
      const cells = getLine(grid, width, height, true, y);
      if (cells.every((c) => c !== UNKNOWN)) continue;
      const a = analyseLine(cells, puzzle.rows[y]);
      if (!a.feasible) return false;
      if (best === null || a.count < best.count) best = { isRow: true, idx: y, count: a.count, cells };
    }
    for (let x = 0; x < width; x++) {
      const cells = getLine(grid, width, height, false, x);
      if (cells.every((c) => c !== UNKNOWN)) continue;
      const a = analyseLine(cells, puzzle.cols[x]);
      if (!a.feasible) return false;
      if (best === null || a.count < best.count) best = { isRow: false, idx: x, count: a.count, cells };
    }
    if (best === null) return true;
    let forced = false;
    for (let i = 0; i < best.cells.length && !forced; i++) {
      if (best.cells[i] !== UNKNOWN) continue;
      if (probes >= maxProbes) return true;
      const pos = best.isRow ? best.idx * width + i : i * width + best.idx;
      let contradictionValue = 0;
      for (const v of [FILLED, EMPTY]) {
        probes++;
        const trial = new Int8Array(grid);
        trial[pos] = v;
        if (propagate(trial, puzzle) === 'contradiction') { contradictionValue = v; break; }
        if (probes >= maxProbes) break;
      }
      if (contradictionValue !== 0) {
        grid[pos] = contradictionValue === FILLED ? EMPTY : FILLED;
        forced = true;
      }
    }
    if (!forced) return true;
  }
}

function solvePuzzle(puzzle, budget) {
  const { width, height } = puzzle;
  const start = new Int8Array(width * height);
  probe(start, puzzle, 50);
  const state = { nodes: 0, limit: budget.limit, global: budget.global };
  function search(grid) {
    if (state.nodes >= state.limit || state.global.nodes >= state.global.limit) return null;
    state.nodes++;
    state.global.nodes++;
    const status = propagate(grid, puzzle);
    if (status === 'contradiction') return null;
    if (status === 'solved') return grid;
    // Branch on the unsolved line with the fewest placements.
    let best = null;
    for (let y = 0; y < height; y++) {
      const cells = getLine(grid, width, height, true, y);
      if (cells.every((c) => c !== UNKNOWN)) continue;
      const a = analyseLine(cells, puzzle.rows[y]);
      if (!a.feasible) return null;
      if (best === null || a.count < best.count) best = { isRow: true, idx: y, count: a.count, cells, clues: puzzle.rows[y] };
    }
    for (let x = 0; x < width; x++) {
      const cells = getLine(grid, width, height, false, x);
      if (cells.every((c) => c !== UNKNOWN)) continue;
      const a = analyseLine(cells, puzzle.cols[x]);
      if (!a.feasible) return null;
      if (best === null || a.count < best.count) best = { isRow: false, idx: x, count: a.count, cells, clues: puzzle.cols[x] };
    }
    if (best === null) return null;
    if (best.count > 1 && best.count < 5000) {
      const placements = enumeratePlacements(best.cells, best.clues, 5000);
      if (placements !== null && placements.length > 1) {
        // Order placements by how well they agree with the intersecting
        // lines' fill probabilities (most likely first).
        const probs = [];
        if (best.isRow) {
          for (let x = 0; x < width; x++) probs.push(lineFillProb(getLine(grid, width, height, false, x), puzzle.cols[x])[best.idx]);
        } else {
          for (let y = 0; y < height; y++) probs.push(lineFillProb(getLine(grid, width, height, true, y), puzzle.rows[y])[best.idx]);
        }
        const scored = placements.map((p) => {
          let s = 0;
          for (let i = 0; i < p.length; i++) {
            const pr = Math.min(0.99, Math.max(0.01, probs[i]));
            s += p[i] === FILLED ? Math.log(pr) : Math.log(1 - pr);
          }
          return { p, s };
        });
        scored.sort((a, b) => b.s - a.s);
        for (const item of scored) {
          const next = new Int8Array(grid);
          setLine(next, width, height, best.isRow, best.idx, item.p);
          const r = search(next);
          if (r !== null) return r;
          if (state.nodes >= state.limit || state.global.nodes >= state.global.limit) return null;
        }
        return null;
      }
    }
    // Fallback: branch on the first unknown cell of the chosen line.
    let pos = -1;
    for (let i = 0; i < best.cells.length; i++) if (best.cells[i] === UNKNOWN) { pos = i; break; }
    if (pos < 0) return null;
    for (const v of [FILLED, EMPTY]) {
      const next = new Int8Array(grid);
      if (best.isRow) next[best.idx * width + pos] = v;
      else next[pos * width + best.idx] = v;
      const r = search(next);
      if (r !== null) return r;
      if (state.nodes >= state.limit || state.global.nodes >= state.global.limit) return null;
    }
    return null;
  }
  const solved = search(start);
  if (solved !== null) return { grid: solved, nodes: state.nodes };
  const fallback = new Int8Array(start);
  propagate(fallback, puzzle);
  for (let i = 0; i < fallback.length; i++) if (fallback[i] === UNKNOWN) fallback[i] = EMPTY;
  return { grid: fallback, nodes: state.nodes };
}

function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  // Budgets are by work (search nodes), never by the clock, so two runs
  // write the same bytes. Large random puzzles do not yield to this
  // search even at 30,000 nodes (tested: i005 still unsolved after
  // 135 s), so they get a small cap and the run stays well inside the
  // 60 s wall for the whole set; the small puzzles, which this solver
  // does crack, solve in tens of nodes.
  const globalBudget = { nodes: 0, limit: 6000 };
  const ids = readdirSync(inputDir).sort();
  for (const id of ids) {
    const puzzle = parsePuzzle(readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8'));
    const size = Math.max(puzzle.width, puzzle.height);
    const perPuzzle = size <= 30 ? 5000 : size <= 50 ? 300 : 150;
    const result = solvePuzzle(puzzle, { limit: perPuzzle, global: globalBudget });
    const grid = result.grid;
    const lines = [];
    for (let y = 0; y < puzzle.height; y++) {
      let row = '';
      for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
      lines.push(row);
    }
    mkdirSync(join(outputDir, id), { recursive: true });
    chmodSync(join(outputDir, id), 0o755);
    writeFileSync(join(outputDir, id, 'solution.txt'), lines.join('\n') + '\n');
    chmodSync(join(outputDir, id, 'solution.txt'), 0o644);
  }
}
main();
