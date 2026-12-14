# Nonogram Solver

A deterministic nonogram (picross) solver in a single TypeScript file, with no dependencies beyond the Node.js standard library.

It reads puzzle clues from a directory of input folders and writes one solved grid per puzzle. The same input always produces the same output: the search budget is counted in search nodes, never by wall-clock time.

## How it works

1. **Exact line solving.** For each row and column, forward/backward dynamic programming enumerates every placement of the clue blocks that is consistent with the cells known so far. A cell that has the same value in every placement is forced.
2. **Propagation.** Forced cells are propagated with a worklist, so only lines touching a newly forced cell are re-checked, until a fixed point is reached.
3. **Deterministic search.** If propagation stalls, the solver branches on the unsolved line with the fewest placements, trying placements in order of how well they agree with the intersecting lines' fill probabilities.
4. **Bounded budget.** Search is capped per puzzle and globally. If the budget runs out, the best partially propagated grid is written instead of hanging, so a batch run always finishes.

## Input format

Each puzzle lives in its own folder under the input directory:

```text
input/
  heart/
    puzzle.txt
```

`puzzle.txt` starts with `<width> <height>`, followed by one line of block lengths per row, then one line per column. An empty clue is written as `0`.

```text
5 5
1 1
5
5
3
1
2
4
4
4
2
```

## Output format

For each puzzle the solver writes `solution.txt` under the matching folder in the output directory, one line per row, `#` for a filled cell and `.` for an empty cell:

```text
.#.#.
#####
#####
.###.
..#..
```

## Quick start

Requires Node.js 22 or newer (the solver is plain TypeScript with no build step and no dependencies).

```bash
git clone https://github.com/jqwerto2023-hash/nonogram-solver-01-run-20261202.git
cd nonogram-solver-01-run-20261202
MAKEFUN_INPUT_DIR=examples/input MAKEFUN_OUTPUT_DIR=examples/output node main.ts
cat examples/output/heart/solution.txt
```

The input and output directories default to `/input` and `/output` when the environment variables are not set.

## Limitations

- Very large or highly ambiguous puzzles may exceed the search budget; in that case the output is the best partial grid found, not a guaranteed solution.
- The solver returns the first complete grid that satisfies every clue; it does not check whether a puzzle has a unique solution.

## License

MIT. See [LICENSE](LICENSE).
