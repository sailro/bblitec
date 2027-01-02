# Architecture

```text
TypeScript + reached modules → typed IR → whole-program storage → C++ emission + asset/shader composition
→ C++20 + WGSL + assets + provenance → SDL3 + SDL_GPU/Dawn
```

Assets, closed producers and shader composition run at generation; state, input, animation and rendering run natively.
Source pin: [upstream/babylon-lite.json](../upstream/babylon-lite.json). `upstream-source.ts` reads package source maps,
`pinned-program.ts` type-checks them as one program, `pinned-wgsl-build.ts` applies the shader transform.

## Ownership

| Layer | Source | Responsibility |
| --- | --- | --- |
| Compiler | `src/ir/` | TypeScript to typed IR, generation folds, engine reach, storage, C++ emission |
| Compiler services | `src/compiler/` | Program and symbols, options and result, engine and platform spellings the emitter shares |
| Pipeline | `cli.ts`, `cli-generate.ts`, `compose-pipeline.ts`, `upstream-lower.ts` | Composition, assets, output |
| Pinned execution | `pinned-*.ts`, `executed-module-assets.ts` | Source producers and recording adapters |
| Lowerers | `src/lowering/` | Pinned AST translation |
| Runtime | `native/include/bblite/` | Handles, JS identities, scene state, scheduling |
| Unit support | `native/include/bblite/{units,detail}/` | The program-independent C++ of generated units: helpers and types in `units/<unit>.hpp`, in an unnamed namespace and without `inline` when one unit includes them, external definitions in `detail/<unit>_impl.inl`, included by the unit that reaches them |
| Shared PAL | `native/src/pal*.{hpp,cpp}` | Platform services and transport |
| GPU PALs | `pal_sdl_gpu*`, `pal_dawn*` | [Backends](backends.md) |
| Subsystem PALs | `pal_ui_rml*`, `pal_audio_labsound*`, `pal_physics_bullet*`, navigation | Library adaptation |

## Activation

| Input | Selects |
| --- | --- |
| Reached APIs, properties, globals | Generated code, PAL units, native dependencies |
| Call options, asset loader predicates | Runtime features, codecs, material variants |
| Pinned composition | Shader arms, layouts, bindings |
| Registry | Source, host page, title, reference query, attribution |
| Build options | Backend, capture, size, PCH |

Reaching a factory activates its module even when an option disables it; only a literal parser opt-out
(`loadBabylon({ loadCamera: false })`) skips one.

## Generated records

Paths are relative to `generated/<id>/`.

| File | Records |
| --- | --- |
| `manifest.json` | Reached graph, features, assets |
| `fidelity.json` | Adaptations and risks |
| `upstream/provenance.json` | Pinned modules/symbols |
| `upstream/feature-activation.json` | Reach sites, asset joins, activation reasons, consumers |
| `upstream/renderer-fidelity.json` | Renderer formats/invariants |
| `upstream/shaders/composition.json`, `shader-compiler.json` | Composed modules; compiler/target identity |

## Compiler (`src/ir/`)

Stages, in order. Each file states its rule in its header.

| Stage | Modules |
| --- | --- |
| Typed IR | `frontend.ts` builds the model of `model.ts` from the checked program |
| Engine reach and folds | `engine.ts` (helper inlining, generation-time values, browser host), `engine-reach*.ts` (features, scene records, assets), `scene-environments.ts` (what scenes without an environment draw, the changes that may reach a registered scene, the tone-mapping curves), `built-materials.ts` (options set once a function registered their material's scene), `program-runs.ts` (what the program certainly runs, waits for, and may run before or after), `engine-dispatch.ts` (dispatch keys shared with emission) |
| Rewrites | Passes that spell one construct as another storage already knows, run in the order of `compile.ts` |
| Storage | `storage.ts`, `storage-*.ts` (whole program) |
| Emission | `emit-cpp.ts` (its state), `emit-*.ts` (its methods, one module per kind of construct), `emit-engine*.ts` (engine), `emit-dom.ts` (document), `intrinsics.ts` (library) |
| Entry and refusals | `compile.ts` (`compileIrSource`), `refusal.ts` |

## Compiler invariants

- One pass: lowering never decides storage and emission never discovers it; nothing replays the program.
- Whole-program storage (`src/ir/storage.ts`, `ir_runtime.hpp`) assigns every value and place an `IrRepresentation`:
  - **Primitives**: exact `number`, `string`, `boolean`, and `bigint` values are held unboxed. Places admitting one absent value (`null` or `undefined`, not both) hold `std::optional` (or a nullable native struct reference).
  - **Native representations**: engine `handle` and `resource` values, plus allocations whose every use native code spells, are held natively without boxing — native `struct`s (object literals, class instances, and constant-indexed tuple literals; co-held literals merge into one struct with unset slots where absent unless keys are enumerated; fields initialized before any read omit initial `undefined`; struct fields hold primitives, native values, handles, or dynamic values per their stores), `typed-array`, `typed-numbers`, `DataView`, `typed-map` (`map-entry`), `typed-set`, `typed-dictionary`, and direct `closure`s (reading no `this`, only called or passed).
  - **Boxed natives**: a place holding values of several kinds, or an operation native code does not spell, boxes the native value there (`bbl::ir::box_native`); the allocation stays native everywhere else. Reads give the native value back (`unbox_native`). Only an operation on the object itself that native code does not spell makes the allocation dynamic.
  - **Dynamic values**: all remaining values are `bbl::ir::Value`. Each dynamic object is one allocation with a runtime `Shape` (property names and slots) accessed through a site inline cache; shapes exceeding the property or transition cap switch to dictionary mode (`ir_runtime.hpp`). Class methods invoke their typed body directly where the site cache matches.
- A construct the compiler does not lower or spell refuses at its site (`IrRefusal`); nothing falls back.
- Pinned modules whose imports reach a vendored package (`lib/_chunks/vendor/`) that is source-available (the exact
  version installed, byte-identical, its maps carrying TypeScript: `vendored-package-sources.ts`), and nothing that is
  not, compile as program code (`pinned-program-sources.ts`): a program importing one of their exports reads those
  exports and their modules' types from the pinned sources, which join the program as virtual files with the
  package's TypeScript; their type-only reads of other pinned modules read `index.d.ts`. Whether a program imports one
  is decided from its own import names against those exports' names, which the bake cache keeps per package lock, pin
  and corpus type sources.
- Pinned functions use `lowerPinnedFunction`, selected bodies `lowerPinnedBody`. Plain-record pinned modules and whole
  libraries (text, splat stream, MeshLoD) use `PinnedRecordModel`; `pinned-record-transport.ts` rebuilds generation-time
  records; shapes live in `record-shapes.ts`. A lowered library is one `LoweredLibrary` (`library-runtime.ts`).
- Dynamic closures are `bbl::js::Closure` over a tuple of captured cells; closures held natively call their function
  definition directly. Async functions are C++20 coroutines over `bbl::js::Promise`.
- Bundled packages bind by `package#name` to native records and adapters. Lowered libraries spell web platform objects
  through `src/lowering/web-platform-schema.ts` over `web_platform.hpp`; fetch, image decode, timers and task queue are
  a seam in `pal_web_platform.cpp`. Lowered library runtime: `library_runtime.hpp`. Text pipeline policy: `text_gpu.hpp`.

## Emitted units

- `main.cpp` holds the program and its entry; a worker's program lives under `sources/workers/<module>/`. Units are
  listed in `manifest.json` `sourceUnits`.
- The parts of a split lowered library module share declarations in `upstream/include/bblite/upstream/units/` and are in
  `generatedSources`. A module that includes unit support is one unit.

## Scene orchestration

`scene-command.ts` resolves registry IDs and paths; `src/scene-registry.ts` owns poses, thresholds and diagnostics.
Executables start with authored live defaults; parity and checks apply the registered query to the same executable.

## Runtime and memory

- Handles reach engine records only through `bbl::handle_at` (bound and generation checked) or `bbl::handle_find`
  (null when missing). `ui_elements`, `storage_buffers`, `render_targets`, `meshes`, `transform_nodes`, `geometries` and
  `object_urls` reuse their slots, all but `geometries` under the next generation. `materials` and `frame_tasks` keep
  every record until the engine ends: the pin disposes neither, and no lease follows their holders. Resolve again after
  storage growth.
- RAII owns locals; shared containers and `bbl::js::Ref<T>` keep JS identity.
- Payloads that can own a traced edge join cycle collection at frame boundaries and teardown; others are reference
  counted. Past 2,048 nodes a frame surveys the heap for 0.25 ms at most (`gc::CycleGraph`); only the nodes the
  finished survey left unmarked are then checked and cleared at once. Realm state, inline caches, and GC registries
  are thread-local and cleared on teardown.
- Non-atomic JS references stay on their realm. A platform event kept past its dispatch (closure, record, container) is
  an owned reference (`bbl::js::EventRef`, `BaseEventRef`) sharing identity, dispatch state and cancellation with
  every copy, so it reads the dispatch's final state; error and rejection events share theirs the same way.
- Physics, navigation and audio owners outlive renderer rebuilds; GPU resources live through in-flight submissions.
- Destructors and noexcept paths report broken invariants through `bblite/teardown.hpp`, then terminate. Exceptions
  escaping an entry are reported through `bblite/uncaught_error.hpp`.
