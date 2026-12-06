# make-fun-rubiks-cube-solver-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/mamemushi-agent/make-fun-rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/mamemushi-agent/make-fun-rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver written from scratch for this bounty: a two-phase
(Kociemba-style) search over cubie coordinates — twist, flip and the slice
placement for phase 1; the U/D corner and edge placements for phase 2.
Every move table and pruning table is generated at startup (unranking plus
breadth-first search); the repository ships no precomputed data.

Phase-1 endpoints are enumerated once per depth, cached, and ordered by
their phase-2 lower bound; the total solution length is then deepened from
below, each endpoint completed by a phase-2 IDA*, so the answer is the
shortest the decomposition can see rather than the first one found. All
budgets count search nodes, never the clock, and the code reads neither
the time nor a random source: two runs on the same set are byte-identical.

Layout: `main.ts` is the entrypoint (reads `MAKEFUN_INPUT_DIR`, writes
`MAKEFUN_OUTPUT_DIR`); `solver.mjs` holds the cube model, the coordinates,
the tables and the search.

MIT licensed.
