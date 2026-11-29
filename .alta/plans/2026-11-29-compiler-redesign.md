---
title: Compiler redesign - one lowering, storage decided by whole-program analysis
status: in-progress
created: 2026-11-29
summary: Replace emission-time storage discovery and its replayed passes with a three-stage compiler (typed IR, whole-program storage analysis, C++ emission), grown beside the current lowering and switched over corpus by corpus.
---

# Compiler redesign

Task: `rr5w`. Today lowering emits C++ while it discovers storage, and every discovery replays the program (more than 20 passes, 5 h, on a 255,000-line application). Patching that loop failed on measurements (`artifacts/joins/`, `bbl-w4/artifacts/stage0/report.md`). The compiler is rebuilt in three stages.

## Decisions

1. **Pipeline.** TypeScript program -> typed IR (`src/ir/`) -> whole-program storage analysis -> C++ emission. Lowering never decides storage; emission never discovers it. One pass, no replay.
2. **Objects.** An object's layout is its creation site's (object literal shape, class). One object is one allocation with one identity; a static type is a view of the objects that reach it.
3. **Property access.** Through a static type that one layout reaches: the field directly. That several layouts reach: a switch on the object's shape id (closed world: every layout is known). No record joins exist.
4. **Analysis.** A whole-program flow analysis (allocation sites flowing through values, fields, elements, parameters, returns, closures) decides which layouts reach each view, field storage kinds, and every other storage fact the current replays discover (engine owners, numeric tuple slots, dynamic values). It only optimizes: where it cannot decide, the general representation (shape dispatch, dynamic value) is correct.
5. **Migration.** The new pipeline is selected by `--pipeline ir` and grows beside the current lowering, corpus by corpus; the current lowering's storage replay is deleted once the registry and the application compile through the new one. Rules and native helpers the new pipeline needs move to one owner shared by both until then.

## Steps

- [ ] 1. IR model (`src/ir/model.ts`): modules, functions, blocks, typed values, operations (constants, locals, property and element access, calls, object/array/closure creation, control flow, exceptions, async).
- [ ] 2. Vertical slice: frontend for the core language (numbers, strings, booleans, object literals, arrays, functions, closures, classes, control flow), layout per creation site, shape-dispatched access, C++ emission over the `bbl::js` runtime; tests compile and run self-checking programs natively.
- [ ] 3. Corpus coverage: run every `check(...)` program of `test/language-constructs-*.test.ts` through `--pipeline ir`; report the covered share; grow the frontend and runtime until it covers them.
- [ ] 4. Whole-program analysis: direct field access where one layout reaches, field storage kinds, numeric slots, dynamic values; measure dispatch sites left.
- [ ] 5. Engine and platform: the Babylon Lite API, pinned functions and generation-time evaluation (scene baking) as IR stages and intrinsic operations.
- [ ] 6. Registry: every scene through `--pipeline ir`, rendering unchanged (sweep + `neutrality`).
- [ ] 7. Application: compile in one pass; then make `ir` the default and delete the storage replay, surveys' passes and their docs.

## Measurements

- Baseline: application at `d18978d6d`, 20 passes, 5 h, not converged, 20.58 % lines converted.
- Comparable tools: `artifacts/refonte/comparable-tools.md`.
