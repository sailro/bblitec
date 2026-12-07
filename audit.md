# Audit

Scope: [pinned Babylon Lite](upstream/babylon-lite.json), `src/ir/` and `src/lowering/`, native PALs, generated C++, docs, CLI/tooling, and native/shipping builds. Open work lives in [TODO](TODO.md); single-owner documentation lives in [architecture](docs/architecture.md), [development](docs/development.md), [backends](docs/backends.md), and [status](docs/status.md).

## Assessment

| Area | Owner & verification | Status |
| --- | --- | --- |
| **Features & Babylon Lite ownership** | [architecture](docs/architecture.md#activation), [audit-features.test.ts](test/audit-features.test.ts), [audit-ft6.test.ts](test/audit-ft6.test.ts) | 9/9 (`FT-1`–`FT-9`) verified |
| **Transpiler, IR & dead code** | [architecture](docs/architecture.md#compiler-srcir), [audit-lowering.test.ts](test/audit-lowering.test.ts) | 9/9 (`TR-1`–`TR-9`) verified |
| **Native PAL & patches** | [backends](docs/backends.md), [manifest.json](native/patches/manifest.json), `npm run patches:check` | 9/9 (`NT-1`–`NT-9`) verified |
| **Generated C++** | [architecture](docs/architecture.md#runtime-and-memory), [debugging](docs/debugging.md#memory) | 8/8 (`CPP-1`–`CPP-8`) verified |
| **Documentation & TODO** | [README](README.md#documentation), [development](docs/development.md#validation), `npm run test:upstream` | 6/6 (`DOC-1`–`DOC-6`) verified |
| **Tooling & CLI** | [development](docs/development.md#core-workflow), [package.json](package.json) | 8/8 (`TL-1`–`TL-8`) verified |
| **Building & minimal builds** | [development](docs/development.md#native-builds), [audit-building.test.ts](test/audit-building.test.ts) | 9/9 (`BD-1`–`BD-9`) verified |

## Remediation

### Features & Babylon Lite ownership

- [x] **FT-1** `scene-arms:tone-mapping` predicates on `emit.imageBasedLighting` in [feature-activation.ts](src/feature-activation.ts) alongside [asset-feature-join.ts](src/asset-feature-join.ts) and [compose-pipeline.ts](src/compose-pipeline.ts).
- [x] **FT-2** Composed text pipelines merge/deduplicate signatures in [cli.ts](src/cli.ts) and thread `text:weight` in [pinned-text-pipeline-cpp.ts](src/pinned-text-pipeline-cpp.ts) matching [pal_text_pipeline.hpp](native/src/pal_text_pipeline.hpp).
- [x] **FT-3** `loaderLeavesToneMappingOff` includes `environment:procedural-sky` in [compose-pipeline.ts](src/compose-pipeline.ts).
- [x] **FT-4** `.babylon` `lightMode === 0` composition predicates on `assetJoin.standardLightLists` in [compose-pipeline.ts](src/compose-pipeline.ts).
- [x] **FT-5** `animationPointerMaterials` gates on `loader.animationPointer` in [asset-specializer.ts](src/asset-specializer.ts); unused `textureTransform` removed from [upstream-lower.ts](src/upstream-lower.ts); emit-option rows use `checkedRow()` in [feature-activation.ts](src/feature-activation.ts); [babylon-asset-features.ts](src/babylon-asset-features.ts) reuses [pinned-babylon-materials.ts](src/pinned-babylon-materials.ts).
- [x] **FT-6** Legacy `materialVertexWgsl` retired across [shader-builtins-standard.ts](src/shader-builtins-standard.ts), [pal_dawn.cpp](native/src/pal_dawn.cpp), [pal_sdl_gpu.cpp](native/src/pal_sdl_gpu.cpp), and [pal_gpu_vertex.hpp](native/src/pal_gpu_vertex.hpp); 8-influence `JOINTS_1`/`WEIGHTS_1` transport added in [gltf-loader-cpp.ts](src/lowering/templates/gltf-loader-cpp.ts).
- [x] **FT-7** `EnvironmentState` defaults lower from pinned sources in [environment-lowerer.ts](src/lowering/environment-lowerer.ts) rather than hardcoded values in [runtime.hpp](native/include/bblite/runtime.hpp).
- [x] **FT-8** `sort_transparent_draws` delegates to [transparent-order-lowerer.ts](src/lowering/transparent-order-lowerer.ts) and transparent order stamps lower from AST in [renderer-lowerer.ts](src/lowering/renderer-lowerer.ts).
- [x] **FT-9** Cubemap suffixes reuse `CUBE_FACE_SUFFIXES` ([cube-face-suffixes.ts](src/cube-face-suffixes.ts)) in [babylon-loader-cpp.ts](src/lowering/templates/babylon-loader-cpp.ts); hand-written templates in [renderer-lowerer.ts](src/lowering/renderer-lowerer.ts), [vat-lowerer.ts](src/lowering/vat-lowerer.ts), and [flow-graph-lowerer.ts](src/lowering/flow-graph-lowerer.ts) lowered through AST/record owners.

### Transpiler, IR & dead code

- [x] **TR-1** Shared C++ spelling owners consolidated across `src/ir/` and [pinned-record-lowerer.ts](src/lowering/pinned-record-lowerer.ts), [pinned-numeric-lowerer.ts](src/lowering/pinned-numeric-lowerer.ts), and [pinned-partial-evaluator.ts](src/lowering/pinned-partial-evaluator.ts).
- [x] **TR-2** `analyzeStorage` ([storage.ts](src/ir/storage.ts)), `engineEmission` ([emit-engine.ts](src/ir/emit-engine.ts)), and reach ([engine-reach.ts](src/ir/engine-reach.ts)) decomposed into concern modules over typed dispatch keys ([engine-dispatch.ts](src/ir/engine-dispatch.ts)); module inventory owned by [architecture](docs/architecture.md#compiler-srcir).
- [x] **TR-3** Stringly-typed `Held` replaced by a discriminated union across [emit-cpp.ts](src/ir/emit-cpp.ts) and [intrinsics.ts](src/ir/intrinsics.ts).
- [x] **TR-4** `VEC3_MATH` in [engine-operations.ts](src/engine-operations.ts) lowers from pinned `src/math/` sources via `lowerPinnedFunction`, aligned with [math-intrinsics.ts](src/compiler/math-intrinsics.ts).
- [x] **TR-5** Emitted-C++ `co_await` text scans in [emit-cpp.ts](src/ir/emit-cpp.ts) replaced with structured `Spelled` flags.
- [x] **TR-6** String `.replace()` and literal `Math.PI` removed in [ssao-lowerer.ts](src/lowering/ssao-lowerer.ts); WGSL prelude emission unified between [shader-material-programs.ts](src/shader-material-programs.ts) and [shader-wgsl-emitter.ts](src/shader-wgsl-emitter.ts).
- [x] **TR-7** Post-IR dead files, unused `ValueFields` entries in [types.ts](src/compiler/types.ts) and [metadata.ts](src/compiler/values/metadata.ts), and dead exports removed.
- [x] **TR-8** Material-plugin extraction in [material-plugins.ts](src/ir/material-plugins.ts) reads IR directly; legacy `src/compiler/material-plugin.ts` removed.
- [x] **TR-9** Single-idiom handle/DOM folds in [engine.ts](src/ir/engine.ts) and stale plan-file comments in [model.ts](src/ir/model.ts), [frontend.ts](src/ir/frontend.ts), and [emit-cpp.ts](src/ir/emit-cpp.ts) cleaned up.

### Native PAL & patches

- [x] **NT-1** [pal_sdl_gpu_library_textures.cpp](native/src/pal_sdl_gpu_library_textures.cpp) and [pal_sdl_gpu_scene.hpp](native/src/pal_sdl_gpu_scene.hpp) guard PBR includes and `BBLITE_NODE_GEOMETRY_VARIANTS` consistently when `BBLITE_HAS_PBR_RENDERER=0`.
- [x] **NT-2** `DawnOffscreenDevice` guard in [pal_dawn_shared.hpp](native/src/pal_dawn_shared.hpp) includes `BBLITE_ENGINE_WEBGPU`.
- [x] **NT-3** `submit_compute_commands` guards in [pal_dawn_shared.hpp](native/src/pal_dawn_shared.hpp) include `BBLITE_GPU_TASK_TIMING`.
- [x] **NT-4** Shared `dawn_backend_driver_name(WGPUAdapter)` replaces hardcoded `"D3D12"` strings across [pal_dawn.cpp](native/src/pal_dawn.cpp), [pal_dawn_effect.cpp](native/src/pal_dawn_effect.cpp), [pal_dawn_frame_graph.cpp](native/src/pal_dawn_frame_graph.cpp), and [pal_dawn_sprite.cpp](native/src/pal_dawn_sprite.cpp).
- [x] **NT-5** [CMakeLists.txt](native/CMakeLists.txt) declares `BBLITE_BACKEND`/`BBLITE_MINSIZE` before `project()` and gates Dawn lookup/linking/PCH/verification on non-empty `BBLITE_DAWN_SOURCES`; single-backend compile matrix verified in [audit-building.test.ts](test/audit-building.test.ts).
- [x] **NT-6** Shared GPU driver orchestration factored into `pal_gpu_*.hpp` helpers across frame-graph, sprite, text, UI filter, and scene loops (`pal_sdl_gpu*`, `pal_dawn*`).
- [x] **NT-7** Monolithic non-GPU PALs ([pal_ui_rml.cpp](native/src/pal_ui_rml.cpp), [pal_physics_bullet.cpp](native/src/pal_physics_bullet.cpp), [pal_audio_labsound.cpp](native/src/pal_audio_labsound.cpp)) split by subsystem.
- [x] **NT-8** RmlUi patches consolidated into domain patches under [manifest.json](native/patches/manifest.json) and [patch-identity.cmake](native/patch-identity.cmake) (`npm run patches:check`).
- [x] **NT-9** [ios.ps1](tools/ios.ps1) LabSound variant hashing, mobile post-build `Assert-PatchIdentity` ([android.ps1](tools/android.ps1), [ios.ps1](tools/ios.ps1)), unified `sdl3` patch locations, [freetype/portfile.cmake](native/vcpkg-overlay-ports/freetype/portfile.cmake), and [build-rmlui.ps1](tools/build-rmlui.ps1) comment fixed.

### Generated C++

- [x] **CPP-1** Realm state, ICs, `global_window`, and `texture_references` isolated as `thread_local` realm-owned state cleared on `RealmScope` teardown; per-engine maps moved onto `Engine` across [ir_runtime.hpp](native/include/bblite/ir_runtime.hpp), [ir_engine.hpp](native/include/bblite/ir_engine.hpp), [library_runtime.hpp](native/include/bblite/library_runtime.hpp), and [emit-cpp.ts](src/ir/emit-cpp.ts).
- [x] **CPP-2** IR `WeakMap`/`WeakSet` in [ir_runtime.hpp](native/include/bblite/ir_runtime.hpp) trace ephemerons via `visitor.ephemeron(...)` matching [js_gc_ephemerons.hpp](native/include/bblite/js_gc_ephemerons.hpp).
- [x] **CPP-3** `referenceArgument` in [emit-cpp.ts](src/ir/emit-cpp.ts) copies mutable lvalue struct fields and array elements before binding to `const Value&`.
- [x] **CPP-4** Raw `Engine*` captures replaced with lifetime-safe owners and untraced callbacks replaced with `js::make_closure` in [ir_engine.hpp](native/include/bblite/ir_engine.hpp) and [library_runtime.hpp](native/include/bblite/library_runtime.hpp).
- [x] **CPP-5** `Shape` transition chains in [ir_runtime.hpp](native/include/bblite/ir_runtime.hpp) fall back to dictionary mode past the cap.
- [x] **CPP-6** Generational slot recycling and disposal eviction added for churned `Engine` handle tables in [runtime.hpp](native/include/bblite/runtime.hpp).
- [x] **CPP-7** Coroutine frame ownership tightened in [js_generator.hpp](native/include/bblite/js_generator.hpp) and [js_data.hpp](native/include/bblite/js_data.hpp); sanitizer presets documented in [development](docs/development.md#native-builds) and [debugging](docs/debugging.md#memory) (follow-up qualification in [TODO](TODO.md#qualification)).
- [x] **CPP-8** `Value::destroy()` in [ir_runtime.hpp](native/include/bblite/ir_runtime.hpp) uses clean variant destruction.

### Documentation & TODO

- [x] **DOC-1** `npm run test:upstream` fixed in [package.json](package.json) and documented once in [development](docs/development.md#validation).
- [x] **DOC-2** IR storage invariants rewritten in [architecture](docs/architecture.md#compiler-invariants) to match [storage.ts](src/ir/storage.ts).
- [x] **DOC-3** Mojibake and broken `#compiler-invariants` anchor fixed in [features](docs/features.md).
- [x] **DOC-4** `ssao` added to [backends](docs/backends.md) and shared PAL glob corrected in [architecture](docs/architecture.md#ownership).
- [x] **DOC-5** Cross-document duplicates collapsed to single owners per [README](README.md#documentation); [features](docs/features.md) and [ui](docs/ui.md) compressed.
- [x] **DOC-6** Machine-local text and bundled checkboxes cleaned up in [TODO](TODO.md) and [development](docs/development.md#setup).

### Tooling & CLI

- [x] **TL-1** `scene -- clean --orphans` in [scene-command.ts](src/scene-command.ts) preserves Android/iOS build trees.
- [x] **TL-2** Standalone `tools/*.mjs` CLIs acquire `holdDistLock`, write JSON via `writeReport`, and validate inputs ([ir-corpus.mjs](tools/ir-corpus.mjs), [ios-smoke.mjs](tools/ios-smoke.mjs)).
- [x] **TL-3** [scene-compose-report.ts](src/scene-compose-report.ts) reads `scene.output` instead of hardcoded `generated/<id>/assets`.
- [x] **TL-4** Backend and diagnostic flags aligned across [bblite-tools.psm1](tools/bblite-tools.psm1) and [scene-command.ts](src/scene-command.ts).
- [x] **TL-5** `--help`/`-h` and `parseFlags`/`usageFromSpec` unified across `src/` and `tools/*.mjs` CLIs.
- [x] **TL-6** Multi-mode `scene` subcommands use mode-scoped `FlagSpec`s and usage.
- [x] **TL-7** Script list consolidated in [package.json](package.json) and `tools/ir-corpus.mjs` scoped cleanly.
- [x] **TL-8** JSON report envelopes standardized in [code-quality.ts](src/code-quality.ts) and stale shebang removed from [parity-scene.ts](src/parity-scene.ts).

### Building & minimal builds

- [x] **BD-1** `ninjaBuildCostMs` ([build-scheduling.ts](src/build-scheduling.ts)) filters active outputs and [native-header-cache.cmake](native/native-header-cache.cmake) prunes orphaned hashed objects.
- [x] **BD-2** Windows `clang-cl` PCH restored via forced-include exception records in [CMakeLists.txt](native/CMakeLists.txt) and [native-header-cache.cmake](native/native-header-cache.cmake) (matching [native-fixture.ts](test/native-fixture.ts)).
- [x] **BD-3** Incremental `src`/`test` TS builds active in [build-if-stale.mjs](tools/build-if-stale.mjs); generation stamps narrowed to compiler closure in [generation-stamp.ts](src/generation-stamp.ts).
- [x] **BD-4** Optional scene stages split in [backend-sources.cmake](native/backend-sources.cmake) and reconfigure checks aligned in [build-stamp.ts](src/build-stamp.ts) and [native-header-cache.cmake](native/native-header-cache.cmake).
- [x] **BD-5** Parallel DXC shader compilation and digesting active in [compile-shaders.ts](src/compile-shaders.ts).
- [x] **BD-6** `scene -- clean` prunes stray `dist-*` and superseded `vcpkg-installed/*` ([scene-command.ts](src/scene-command.ts)); cached tool paths validated in [build-stamp.ts](src/build-stamp.ts); `bblite_assets` uses stamp-driven copy in [CMakeLists.txt](native/CMakeLists.txt).
- [x] **BD-7** Windows SDL_GPU minimal-size shipping packages built, verified, and smoke-tested across all 24 `applicationScenes` (published recipes in [development](docs/development.md#minimal-size-shipping-builds), measurements in [status](docs/status.md)).
- [x] **BD-8** Shipping throughput and dependency builders unified across [shipping-demos.ts](src/shipping-demos.ts), [prepare-shipping-dependency.ps1](tools/prepare-shipping-dependency.ps1), [bblite-tools.psm1](tools/bblite-tools.psm1), [build-sdl-min.ps1](tools/build-sdl-min.ps1), [build-labsound.ps1](tools/build-labsound.ps1), [build-dawn-min.ps1](tools/build-dawn-min.ps1), and [build-rmlui.ps1](tools/build-rmlui.ps1).
- [x] **BD-9** `BBLITE_PAL_COMMON_PATTERN` expanded and `pal_image.cpp`/non-entry app sources partitioned in [CMakeLists.txt](native/CMakeLists.txt); `nlohmann-json` gated in [vcpkg.json](native/vcpkg.json); camera math split in [generated-sources.ts](src/generated-sources.ts).
