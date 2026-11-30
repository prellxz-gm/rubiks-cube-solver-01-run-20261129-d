[![Bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/prellxz-gm/rubiks-cube-solver-01-run-20261129-d/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/prellxz-gm/rubiks-cube-solver-01-run-20261129-d/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

# Exact-P1 two-phase Rubik's Cube solver

A pure-JavaScript (Node 22, no dependencies) Rubik's Cube solver for make.fun's
["Build the best Rubik's Cube solver, 29 November 2026"](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
bounty. It reads `/input/<id>/cube.txt` (54-letter facelet string) and writes
`/output/<id>/solution.txt` (moves in half-turn metric).

## Method

Exact shortest phase-1 enumeration into the G1 subgroup (Kociemba two-phase with
pruning tables), instead of sampling phase-1 leaves: every phase-1 solution up
to a depth cap is collected with its phase-2 lower bound, then phase-2 IDA* runs
best-first on the most promising leaves. Three axes (whole-cube rotations) x
forward/inverse views, adaptive node budgets per cube (cheap depth-11 pass on all
six views, depth-12 on the two best views per cube), and a tail search that
re-solves the last moves of the best solution. All budgets are fixed node counts
— no clock, no randomness — so two runs are byte-identical.

## Measured results (kit scorer, local)

| Set | Score | Mean moves | Moves per instance |
| --- | --- | --- | --- |
| Practice | 745,064 | 18.00 | 16, 17, 16, 20, 17, 19, 19, 19, 20, 17 |
| Out-of-sample 1 (drand 34421933) | 714,566 | 18.40 | 18, 20, 20, 20, 18, 19, 17, 16, 19, 17 |
| Out-of-sample 2 (drand 34421000) | 735,673 | 18.40 | 16, 19, 19, 20, 16, 18, 19, 19, 19, 19 |

Wall time ~26 s for all 10 cubes (practice set, local VM); deterministic
(two runs byte-identical); every solution independently replayed and verified
to solve its cube.
