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
2. **Objects, dynamic first.** Every object is one allocation with one identity and a runtime shape (its property names and slots, transitioned when a property is added or deleted), as V8 and Hopc do. A static type is only a view; no record type has a layout of its own, so no record joins exist. Numbers, strings and booleans whose checked type is exact are held unboxed.
3. **Property access.** By default through the object's shape, with an inline cache at the access site. Where the analysis proves that one creation-site layout, never reshaped, reaches the site, a direct field access.
4. **Analysis.** A whole-program flow analysis (`src/ir/storage.ts`: allocation sites through values, fields, elements, parameters, returns, closures) only optimizes: a flow it misses costs speed, never correctness. It also decides the other storage facts the current replays discover (engine owners, numeric slots).
5. **Migration.** The new pipeline is selected by `--pipeline ir` and grows beside the current lowering, corpus by corpus; the current lowering's storage replay is deleted once the registry and the application compile through the new one. Rules and native helpers the new pipeline needs move to one owner shared by both until then.

## Steps

- [x] 1. IR model (`src/ir/model.ts`): modules, functions, blocks, typed values, operations (constants, locals, property and element access, calls, object/array/closure creation, control flow, exceptions, async).
- [ ] 2. Vertical slice: frontend for the core language (numbers, strings, booleans, object literals, arrays, functions, closures, classes, control flow), shaped objects with inline caches, C++ emission over the `bbl::js` runtime; tests compile and run self-checking programs natively.
- [ ] 3. Corpus coverage: run every `check(...)` program of `test/language-constructs-*.test.ts` through `--pipeline ir`; report the covered share; grow the frontend and runtime until it covers them.
- [ ] 4. Whole-program analysis as optimization: direct field access where one never-reshaped layout reaches, unboxed fields, numeric slots; measure the cached accesses left on the hot paths.
- [ ] 5. Engine and platform: the Babylon Lite API, pinned functions and generation-time evaluation (scene baking) as IR stages and intrinsic operations.
- [ ] 6. Registry: every scene through `--pipeline ir`, rendering unchanged (sweep + `neutrality`).
- [ ] 7. Application: compile in one pass; then make `ir` the default and delete the storage replay, surveys' passes and their docs.

## Measurements

- Baseline: application at `d18978d6d`, 20 passes, 5 h, not converged, 20.58 % lines converted.
- Comparable tools: `artifacts/refonte/comparable-tools.md`.
