# Rubik's Cube solver — builder notes (6 December 2026)

## Status: READY on quality gates — median 728,929 vs live top-10 bar 830,543

(12.2% below the bar; beats the house baseline on every window; all 10
practice instances answered, deterministic byte-identical over repeated runs
and on the harness L1 regrade, entry 37,394 bytes over 6 files, runtime ~45 s
locally on the practice set, ~53 s worst case on the harder round-1 practice
set — inside the 60 s wall. Gate note, read honestly: the practice-set point
estimate is 702,863, which is 15.4% below the live bar as fetched at staging
(~08:45 WIB, #1 europa-nova 838,982, #10 830,543, 2,824 entries — the bar
rose 812,569 → 830,543 in ~1 h during the build, and the practice set is the
worst of the four validation windows). The multi-window median 728,929
(12.2% below) is the robust estimate of final-set performance, since the
final set is a fresh draw; the coordinator re-checks the live bar at submit
time. Expected final-set rank ~200/2,824 — a lottery ticket, not a likely
paid place.)

## What works (verified)

- Single-file TypeScript Kociemba two-phase solver (`main.ts`, no deps).
- All tables built at startup by BFS (~1.5 s). Deterministic: repeated runs
  on the practice set are byte-identical; `passed=1`, all 10 answered.
- Practice score via the kit scorer: **702,863** (lengths 19,20,19,20,19,19,
  19,18,19,19; pars 16,14,15,14,16,14,16,15,15,15). Runtime ~44 s locally.
- Multi-window (3 fresh sets drawn with the kit generator): see table below.
- Model cross-checked against the kit's `cube.mjs` on 200 random scrambles
  (facelet round-trip, move application, inverse moves) and against the kit
  checker; coordinate encode/decode round-trips verified; all five pruning
  tables verified exact (every sampled state has a neighbour one step closer);
  rotation move-mapping verified for both non-identity axes on all 18 moves.
- Decisive test: on 10 cubes scrambled with a known 12-move scramble the
  solver finds 9–12 moves, all verified solved — the search machinery finds
  near-optimal solutions when they are within reach.

## Design decisions

- **Three axis views via facelet rotation + canonical relabel** (NOT cubie
  rotation: rotating the cubie state and mapping moves back gives INVALID
  solutions — it solves to a rotated solved cube and fails the checker's
  canonical-centre check; this was round 1's Bug A). The rotation is built
  from 3D facelet geometry, verified move-by-move against the kit oracle.
- **Collect-then-solve** per depth level: the whole phase-1 level is
  enumerated, candidates sorted by `d1 + d2min`, phase-2 IDA* tried in that
  order. Phase 2 is cheap (≤ ~1.5M nodes/cube); phase-1 enumeration dominates.
- **Depth-13 pass** on the best view for cubes still at 20+ moves, throttled
  by a whole-set node budget (600M nodes ≈ 44 s): a 60M-node prefix of the
  d1=13 enumeration holds the improving solutions (a 40M prefix misses them).
  Gained +1 move on 1–2 cubes per set (round-2 practice i007 20→19; round-1
  practice i004 20→19).
- **Node budgets, never the clock**: per-cube 80M nodes for d1≤12, 60M for
  the d1=13 pass, 3M reserve for phase-2 attempts, 600M whole-set cap. The
  run is deterministic by construction (two executions write the same bytes).

## Bugs found and fixed in-session

1. **Phase-2 perm move tables used the wrong multiply order**
   (`T.cp[perm[to]]` instead of `perm[T.cp[to]]`). Caught by the table test
   against cubie-level truth before any solve ran.
2. **Aborted enumerations discarded their collected solutions.** When a
   depth level's DFS hit its node cap, `solveView` broke out before trying
   phase 2 on what was collected — this silently dropped the whole d1=13
   pass's yield (636 promising candidates on i004, zero tried). Fix: on
   abort, clear the flag, reserve 3M nodes for phase-2 attempts, and still
   try the collected candidates. This recovered the d1=13 improvements.
3. **A misleading diagnostic**: the d13 progress hook hardcoded
   `collected: 0`, which looked like the d1=13 DFS found nothing. The raw
   leaf counter showed 122k–176k leaves per pass; the real problem was (2).

## Diagnosis — where the remaining gap sits

- Leaders score ~813k–839k on practice (solutions ~par+2, e.g. 15–18 moves);
  this solver lands ~par+4 (19–20 moves). The gap is the two-phase ceiling,
  not a bug: the search provably finds the best (d1 + optimal-phase-2) over
  all phase-1 states at d1≤12 in all three views, and the known-12-move test
  proves it reaches near-optimal lengths when they decompose that way. The
  leaders' near-optimal solutions need either deeper phase-1 prefixes or an
  optimal search, which do not fit in the 60 s / 1 CPU budget. A full d1=13
  enumeration (70–145M nodes/view) was measured and rejected on cost.
- Worst per-cube score: 592,000 (20 moves, par 14). No cube's score is
  carried by a single case; the spread across the 10 cubes is 592k–767k.
- Round-1 practice set (same solver): 711,123 in ~53 s — the solver is
  ~9k short of round 1's v4 (725,751) there, because round 1's d1=13 pass
  also improved i006 and i009, which this build's throttled pass misses.

## Validation (kit scorer, local)

| Window | Mine | House baseline | Time |
|---|---|---|---|
| Practice (round 2) | 702,863 | 585,405 | ~45 s |
| Fresh w1 | 749,969 | 585,769 | ~51 s |
| Fresh w2 | 716,919 | 585,101 | ~50 s |
| Fresh w3 | 740,938 | 606,615 | ~49 s |

Band across the four windows: median **728,929**, p10 **702,863**, p90
**749,969**, worst **702,863**. Beats the house baseline on every window
(+20.1% to +28.0%). Worst single cube 592,000 (20 moves, par 14); no cube
carries the score — dropping the worst cube would raise the mean by ~13k.
grade-local (committed snapshot 0a2a672): score 702,863, passed=1, all 10
answered, 7028.63/10000 checks, eligible ranked+prize yes, L1 regrade
reproduced byte for byte. Flag: `wall_budget_over_half` (runtime > 30 s —
inherent to a 45 s solver; within the 60 s wall).

## Repo / submit checklist

- [x] GitHub repo 0xfats/rubiks-cube-solver-01-run-20261206 (created after the
      2026-12-06T00:00:00Z open; description/homepage/topics set per the
      requirements' repo_about template)
- [x] `makefun init` anchor root (commit 923e5b4, drand round 34571302) +
      LICENSE commit — init run FIRST in the empty dir
- [x] LICENSE MIT + SPDX line, README, .makefun/owner.json
      (wallet EjC4...ffQuz)
- [x] grade-local pass + multi-window validation (two passes: build + polish)
- [ ] submissions.md §627 READY (coordinator submits; do NOT submit here)
- DO NOT SUBMIT from this builder session; coordinator submits.
