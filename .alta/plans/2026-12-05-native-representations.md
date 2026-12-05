---
title: Native representations - generated C++ as typed as the legacy compiler's
status: in-progress
created: 2026-12-05
summary: Give the storage analysis the native representations the legacy entry compiler had (optional values, tuples, string-keyed records, sets, tagged unions, boundary values, JSON) so the demos' generated C++ holds dynamic values only where the program is dynamic, and startup reaches the legacy build's.
---

# Native representations

The IR holds every value dynamically (`bbl::ir::Value`) unless the storage analysis (`src/ir/storage.ts`) proves each use has a native spelling. It has native structs, arrays, maps, typed arrays, DataViews and closures. The legacy entry compiler typed every construct from its TypeScript type (`bbl::js::Tuple`, `Nullable`, `Dictionary`, `JsonValue`, tagged variants) and holds no general dynamic value in the demos (`C:/Dev/bbl-before/generated`). One dynamic value spreads: a dynamic struct's fields, a dynamic array's elements are dynamic too.

## Decisions

1. **Same principle.** Values stay dynamic by default; each step adds a native representation the analysis grants where every use of the value has a native spelling, refusing nothing. A value the program truly holds dynamically (a DOM object, untyped JSON) stays dynamic.
2. **Generic only.** A representation follows from types and flow, never from a scene, a demo or a name.
3. **Measure every step.** `artifacts/ir-scratch/dynamic-delta.mjs` counts each demo's dynamic operations against the legacy output; startup timings run against the legacy build in the same run (`cpu-times.ps1`).
4. **Verify every step.** Unit tests (`test/ir-storage.test.ts`, `test/ir-emit.test.ts` against Node), a full round (all scenes compiled, 15 demos built, run and timed, suites), then a commit.

## Steps

- [x] 0. Escape report: a storage diagnostic naming, for each allocation held dynamically, the rule and the source site that decided it; documented in `docs/debugging.md`.
- [ ] 1. Optional values: `T | undefined` and `T | null` for every native kind (numbers, strings, booleans, arrays, maps, typed arrays, closures; structs have it), optional chaining reads and calls on them.
    - [x] Numbers, strings, booleans and BigInts absent as one of `undefined` or `null` (`std::optional`); both stay dynamic.
    - [x] Arrays, maps, typed arrays, closures, optional chaining on them; a field's first undefined value the constructor stores over is no store.
    - [x] Struct fields of every native kind (engine handles, optional primitives); literals of different keys as one struct.
- [ ] 2. Tuples: fixed-length arrays (`[x, y, z]`) as native tuples, their spreads into array literals and calls.
- [ ] 3. String-keyed records: `Record<string, T>` and index signatures read and written by key as a native dictionary.
- [ ] 4. Sets: `Set<T>` of primitives and native values.
- [ ] 5. Tagged unions: unions of primitives and of native kinds held as a native variant.
- [ ] 6. Boundaries: promises and async results of native values; object literals given to engine operations; closures given to DOM and engine callbacks.
- [ ] 7. JSON: parsed JSON data as a native JSON value.
- [ ] 8. Re-measure: dynamic-delta for all demos near the legacy output; startup against legacy; full sweep.

## Measurements

Baseline at `8a9972a7f` (IR functions holding a dynamic operation / all IR functions; `bbl::ir::Value` uses; legacy: none):

| Demo              | Functions | Values |
| ----------------- | --------- | ------ |
| minecraft         | 183/234   | 1016   |
| break-meshes      | 15/25     | 134    |
| quake             | 225/237   | 1958   |
| doom              | 192/209   | 1475   |
| sandblox          | 350/357   | 2727   |
| platformer        | 169/193   | 2839   |
| tetris            | 91/96     | 777    |
| freeciv           | 171/191   | 1866   |
| navcat            | 169/189   | 1623   |
| playroom          | 200/212   | 1871   |
| antigravity-racer | 242/248   | 2909   |
| racer             | 125/144   | 928    |
| torus-states      | 3/5       | 33     |
| calculator        | 19/20     | 160    |
| mesh-lod          | 72/80     | 807    |

Startup (ms, 2 frames, best of 3, same run): minecraft 2101 / legacy 2074, break-meshes 2026 / 1879, quake 1493 / 1329, doom 911 / 780.
