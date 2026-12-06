# Rubik's Cube Solver — make.fun bounty entry

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg?utm_source=github&utm_medium=readme&utm_campaign=makefun)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=makefun)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Panmeii/makefun-rubiks-solver-20261206/rank.svg?utm_source=github&utm_medium=readme&utm_campaign=makefun)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=makefun)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Panmeii/makefun-rubiks-solver-20261206/reward.svg?utm_source=github&utm_medium=readme&utm_campaign=makefun)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=makefun)

An entry for make.fun's **"Build the best Rubik's Cube solver, 6 December 2026"**
bounty ($150 in USDC). Referral code: `8nt1dqan`.

## How it works

`main.ts` (Node 22, no dependencies) answers a set of 10 scrambled cubes in
one run: it reads `/input/<id>/cube.txt` (54-letter facelet string) and writes
`/output/<id>/solution.txt` (moves in the half-turn metric).

The solver is Herbert Kociemba's two-phase algorithm (the kit's MIT engine in
`twophase.mjs` / `cube.mjs`, derived from cubejs — see `NOTICE`), driven three
ways at once by original code in `main.ts`:

- **Three phase-1 axes.** The cube is re-expressed with U/D, with F/B and
  with L/R as the phase-1 axis (whole-cube rotation + colour relabelling,
  derived from 3D facelet coordinates), each view solved with a fixed budget
  of 10,000,000 search nodes, and the shortest of the three answers wins.
  Different axes find different short solutions for the same cube.
- **Lazy fallback.** If every budgeted search spends its nodes before finding
  a solution, the first solution of at most 22 moves is used instead, so
  there is always an answer.
- **Verification, not trust.** Adjacent turns of one face are merged, then
  every answer is re-parsed and replayed on a fresh cube built from the
  input facelets (it must leave the cube solved, in canonical form, at most
  22 moves), and after the answer file is written it is read back from disk
  and replayed again. A failed check aborts the run rather than shipping a
  wrong answer. One cube failing never takes down the other nine: each cube
  is isolated, and a cube with no solution at all still gets an (empty)
  answer file so the rest of the set scores.

The search is budgeted by node count, never by the wall clock, so two runs
on the same set write byte-identical answers.

## Practice score

| | Score (of 1,000,000) |
|---|---|
| This entry | **692,470** |
| House baseline (two-phase 1.0.0, first solution ≤ 22) | 585,405 |

Solutions on the practice set: 19, 20, 19, 20, 19, 19, 20, 18, 20, 18 moves
(par 16, 14, 15, 14, 16, 14, 16, 15, 15, 15). Runtime ≈ 17 s for the whole
set on this machine (limit: 60 s).

## Local run

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Licence

MIT — see `LICENSE`. The two-phase engine is the kit's MIT code derived from
cubejs 1.3.2; its copyright lines are in `NOTICE`.
