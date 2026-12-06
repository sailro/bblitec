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
- [x] 1. Optional values: `T | undefined` and `T | null` for every native kind (numbers, strings, booleans, arrays, maps, typed arrays, closures; structs have it), optional chaining reads and calls on them.
    - [x] Numbers, strings, booleans and BigInts absent as one of `undefined` or `null` (`std::optional`); both stay dynamic.
    - [x] Arrays, maps, typed arrays, closures, optional chaining on them; a field's first undefined value the constructor stores over is no store.
    - [x] Struct fields of every native kind (engine handles, optional primitives); literals of different keys as one struct.
    - [x] Struct places admitting both null and undefined as optional references; default parameter literals; struct fields at typed keys.
    - [ ] Arrays of engine objects (the engine takes such lists whole).
- [ ] 2. Tuples: fixed-length arrays (`[x, y, z]`) as native tuples, their spreads into array literals and calls.
    - [x] Tuple literals read and written at constant indices as native structs; native array spreads into literals and `push`.
    - [x] Native number arrays spread into `Math.min`/`Math.max`; native arrays spread into `splice` (racer's `loopCenter`, mesh-lod's controls, playroom's ragdoll removal).
    - [ ] Tuple spreads into engine operations (racer's `rotationQuaternion.set(...q)`, read lane by lane: `lanes` in `src/ir/emit-cpp.ts`) and program calls (`f(...v)`); tuples holding objects.
- [ ] 3. String-keyed records: `Record<string, T>` and index signatures read and written by key as a native dictionary.
    - [x] Dictionary: an empty object literal whose type has a string index signature, read and written at names and string keys, `in`, `delete`, `for...in`, held as `bbl::js::Dictionary<std::string, V>`: enumeration orders array-index keys first; a missing key naming an `Object.prototype` member refuses at run time.
    - [ ] Dictionary `Object.keys/values/entries` (they keep it dynamic).
    - [x] Declared properties and literal-union keys (`preparedKey?: string`, `{} as Record<"a" | "b", V>`): a literal's struct holds every property its contextual type declares, absent until stored; `Object.keys` keeps a group with such fields dynamic.
- [ ] 4. Sets: `Set<T>` of primitives and native values.
    - [x] Sets of strings and numbers (`bbl::js::Set<T>`): `add`, `has`, `delete`, `clear`, `size`, live `for...of`, spreads into arrays.
    - [ ] Sets of native values; `forEach`, `values()`, sets of iterables other than arrays.
- [ ] 5. Tagged unions: unions of primitives and of native kinds held as a native variant.
- [ ] 6. Boundaries: promises and async results of native values; object literals given to engine operations; closures given to DOM and engine callbacks.
    - [x] Async results: an async function declaration each `await` of whose call reads it settles a native promise (`IrStorage.settled`); a promise held as a value keeps its results dynamic.
- [ ] 7. JSON: parsed JSON data as a native JSON value.
- [ ] 9. Object spreads and `Object.values` (doom 77 rows: `mob({...})` defaults overridden by `...p`; antigravity's `{ ...frame.dir }` copies; `Object.values` of a struct).
    - [x] A literal made of a struct's spread and fields: each field the last member's that has it; a spread source of literals of different keys copies a field they lack only where set, its absence meaning "not set" (no store of a value that may be undefined), else it stays dynamic.
    - [x] `Object.values` of a struct whose literals share keys (a native array of its fields' values in key order) or of a native dictionary.
- [x] Fix: a native map reached through a method call whose receiver TypeScript narrowed to `null` (`let x: Map | null = null` filled elsewhere, then `x?.get(k)`) refuses to compile; storage and emission must agree (`mapMethodCall` in `src/ir/storage.ts`, `methodCall` in `src/ir/emit-cpp.ts`), with a test against Node.
- [x] Fix: antigravity-racer's runs crashed intermittently (access violation): a hoisted function declaration referring to itself or to one hoisted after it was copied into a closure before it existed; such a declaration lives in a cell (`capturedValue` in `src/ir/emit-cpp.ts`).
- [x] A native array or typed array parameter its function only reads (elements, length, loop, program call argument) is taken by reference, as the entry compiler's (`readOnlyArray` in `src/ir/emit-cpp.ts`): break-meshes' `clipPolygonByPlane` no longer copies its handle per call.
- [x] Native maps iterated by `for (const [key, value] of map)` (each entry a copy of the map's pair, `mapEntryLoops` in `src/ir/storage.ts`), `map.keys()` and `map.values()` (`mapIteration`): quake's `MdlModel` chain, doom's and minecraft's batch maps.
- [x] Fix: a logical expression only a test reads (`if (mt && mt.indices)`, a predicate callback's `m && m.indices`) held its operands together as one place, so a struct and its typed array escaped as "values of another kind" (quake's `indicesToRgba`, `parseMdl`, `parseWad2`, `parseBsp`): it is a truth value (`testedValues` in `src/ir/storage.ts`). Quake startup 1464 ms against legacy's 1423 (best of 5).
- [ ] 8. Re-measure: dynamic-delta for all demos near the legacy output; startup against legacy; full sweep.
    - Startup at `9d50c8555` (best of 5, wall ms, head/legacy): break-meshes 2031/1969, doom 899/850, mesh-lod 1654/1611, playroom 1409/1378, quake 1438/1439; the other nine within 1.5% (minecraft 2051/2154). Steady state (CPU over 5 s after 3 s): at parity; a single run's noise is larger than the differences (tetris 1047/1187 on one run, 1094/750 on another).
    - A window realm's startup cost (about 70-100 ms: doom, break-meshes built as realms by legacy too) is its window thread creating a GPU device of its own for the presenter (`create_window_sdl_gpu_presenter`: SDL's backend probe `D3D12_PrepareDriver`, then `D3D12CreateDevice`, about 250 of doom's 514 window-thread samples) while the program thread creates the engine's.
    - [x] Fix: locals storage kept dynamic as "may hold an unchecked undefined" because a native struct's field read looked unchecked before the native allocations were decided (quake's `LightmapAtlas.alloc`): decided again once they are.
    - [x] Fix: playroom's 15 texture loads ran one after another (+160 ms at startup): each element of an awaited `Promise.all` over an async map of a literal list is the call of an async function of its own (`unrollLiteralMap`, `src/ir/engine.ts`), and in an application realm a `loadTexture2D` an await takes is the realm loader's promise (`realmTextureLoadCpp`, `src/ir/engine-reach.ts`), decoding in a native job. Startup 1401 ms against legacy's 1380 (best of 5).
    - [x] Fix: a `static async` method each call of which an await takes, never read as a value, settles a native promise (quake's `SbarHud.create`, its palette a native typed array).
    - [x] A store into a native array or typed array held in a struct field (`self.pixels[i] = v`) writes in place, without a copy of the handle.
    - [x] Fix: break-meshes ran as a window realm where legacy's runs outside one, which costs about 100 ms at startup (legacy built as a realm: 2073 ms against 1966): `void punchAt(...)` in a pointer listener, an async function whose one await (`pickAsync`) completes at once, runs to its end where it starts when its order is unobservable and the program's surface canvas is read only as outside a realm (`startedAtOnce`, `surfaceCanvasesOutsideRealm` in `src/ir/engine.ts`, over the restored `activationOrderIsUnobservable`; scene180, whose canvas's `classList` only a document holds, keeps its realm), and a listener on the engine's surface canvas outside a realm is the engine's own canvas target (`DomEventTarget::canvas()`, `erasedSurfaceCanvas` in `src/ir/emit-cpp.ts`), as the entry compiler's. Startup 2068 ms against 1956.
    - [ ] Fix: doom runs as a window realm where legacy's runs outside one, which is its whole startup gap (legacy built as a realm: 917 ms against head's 914; outside one 855). Legacy reads the fetched WAD in place (`compileStaticFetch`: `bbl::js::ArrayBuffer(bbl::pal::read_binary_file(...))` for `await (await fetch(url)).arrayBuffer()`), and settles `DoomSound.start`'s audio awaits in place (`bbl::js::settle_in_place`, a private loop until the promise settles, with `audio_create_context`), `void this.start()` being an activation whose order is unobservable. At head the fetch folds only into `loadGltf` (`foldPackagedFetches`), the audio operations are realm promises (`synchronous: false`), and `startedAtOnce` takes no method call.

## Measurements

Baseline at `8a9972a7f` (IR functions holding a dynamic operation / all IR functions; `bbl::ir::Value` uses; legacy: none):

| Demo              | Functions | Values | Functions at `e0a69bdb9` | Values at `e0a69bdb9` |
| ----------------- | --------- | ------ | ------------------------ | --------------------- |
| minecraft         | 183/234   | 1016   | 169/234                  | 844                   |
| break-meshes      | 15/25     | 134    | 15/25                    | 125                   |
| quake             | 225/237   | 1958   | 224/237                  | 1855                  |
| doom              | 192/209   | 1475   | 158/209                  | 793                   |
| sandblox          | 350/357   | 2727   | 347/357                  | 2624                  |
| platformer        | 169/193   | 2839   | 163/193                  | 2328                  |
| tetris            | 91/96     | 777    | 90/96                    | 735                   |
| freeciv           | 171/191   | 1866   | 167/191                  | 1664                  |
| navcat            | 169/189   | 1623   | 168/189                  | 1474                  |
| playroom          | 200/212   | 1871   | 194/212                  | 1719                  |
| antigravity-racer | 242/248   | 2909   | 240/248                  | 2862                  |
| racer             | 125/144   | 928    | 125/144                  | 902                   |
| torus-states      | 3/5       | 33     | 2/5                      | 13                    |
| calculator        | 19/20     | 160    | 19/20                    | 153                   |
| mesh-lod          | 72/80     | 807    | 72/80                    | 773                   |

Startup (ms, 2 frames, same run): baseline best of 3, minecraft 2101 / legacy 2074, break-meshes 2026 / 1879, quake 1493 / 1329, doom 911 / 780; at `fa2fdb6d9` best of 5, minecraft 2047 / 2156, break-meshes 2142 / 1934, quake 1561 / 1407, doom 931 / 824 (CPU time near legacy; the gaps are waits).
