# Rubik's Cube solver — make.fun bounty (6 December 2026)

A single-file, dependency-free TypeScript solver for the 3x3x3 cube, built for
make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty
($150, program/v1). One run of `node main.ts` answers all 10 instances of a
set: it reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`), a whitespace-separated
move string in the half-turn metric.

## Algorithm

Herbert Kociemba's two-phase algorithm, re-derived in-session from the
competition kit's own cube model (`program/generator/subject/cube.mjs`):

- **Coordinates.** Corner twist (3^7), edge flip (2^11), slice positions
  (C(12,4), colex rank inverted so the solved state is 0), corner/edge
  permutations (8! each), slice permutation (4!).
- **Pruning tables.** All built at startup by BFS (~1.5 s): phase 1 uses
  three combined tables (slice+twist, slice+flip, twist+flip); phase 2 uses
  two combined tables (corner+slice-perm, edge+slice-perm). Every table was
  verified exact (each state has a neighbour one step closer) and every move
  table cross-checked against the kit's `cube.mjs` on random scrambles.
- **Search.** Phase-1 DFS with the combined heuristic, three axis views
  (the cube is rotated in facelet space and relabelled so the centres are
  canonical again — a rotation of the cubie state alone gives invalid
  solutions), collect-then-solve per depth level (phase-2 IDA* tried in
  increasing `d1 + d2min` order), then a capped depth-13 phase-1 pass on the
  best view for cubes still at 20+ moves, throttled by a whole-set node budget.
- **Determinism.** Every budget is a node count, never the wall clock, so two
  runs write byte-identical outputs. Total runtime is ~44 s on the practice
  set on this machine (60 s wall, 1 CPU, 512 MB).

## Results (local, kit scorer)

- Practice set (round 2): **702,863** of 1,000,000 — all 10 answered, lengths
  19, 20, 19, 20, 19, 19, 19, 18, 19, 19 (pars 16, 14, 15, 14, 16, 14, 16, 15,
  15, 15). Live top-10 bar at build time: 812,569 (#10) — 13.5% below the bar.
- Three fresh generator windows: see `NOTES.md` for the median/p10/p90 band.
  The solver beats the house baseline (make.fun's two-phase 1.0.0) on every
  window.

## Files

- `main.ts` — the whole solver (no dependencies, Node 22 type-stripping).
- `NOTES.md` — builder notes: design decisions, bugs found and fixed,
  validation evidence.

## License

MIT — see `LICENSE`.
