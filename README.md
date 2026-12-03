# Nonogram Solver Ceheng

[![make.fun bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-ceheng)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/zp1206849221-sketch/nonogram-solver-ceheng/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-ceheng)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/zp1206849221-sketch/nonogram-solver-ceheng/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-ceheng)

An original nonogram solver in a single TypeScript file (`main.ts`, Node 22, built-ins only, no network). It answers all 10 instances of a set in one run, well inside the 60-second wall budget.

## How it works

- **Exact line solving**: forward/backward DP over block placements, deriving the cells every consistent placement agrees on (with a difference array for fillable cells, so a line solve is O(blocks x length)).
- **Propagation to a fixed point**: dirty row/column tracking, so a search node only re-solves the lines its branch touched; a line that just became full is verified against its clue at once, so contradictions surface early.
- **Probing at every search node**: every unknown cell tried both ways with dirty-only propagation; contradictions and common deductions are adopted. Each node visit gets a probing allowance that is a slice of the puzzle's budget.
- **Search**: depth-first over line placements — the most constrained line is branched on by enumerating its placements (capped, with a step cap so a line with few placements but a huge placement tree cannot stall the search), falling back to a single cell when a line has too many placements.
- **Determinism**: every budget is a count of line solves / search nodes / enumeration steps; the program never reads the wall clock, so two runs on the same set write byte-identical outputs. Every instance always gets a format-valid grid, solved or not.

## Results on the practice set

| | score | solved | time |
|---|---|---|---|
| House baseline (line-guess 1.0.0) | 200,000 | 2/10 | 3.3 s |
| This solver | **500,000** | **5/10** | ~10 s |

All 10 practice instances answered in format. On four extra sets drawn with the kit generator the solver scored 400,000–600,000 in 7–12 s. The 60–70-cell puzzles are the hard ones: their lines are so loose that line solving alone determines almost nothing, and they need a stronger search than this entry's budgets allow.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `MAKEFUN_INPUT_DIR/<id>/puzzle.txt` (width, height, then row and column block lengths) and writes `MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (`#` filled, `.` empty, one line a row) for each instance.
