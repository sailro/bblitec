# Unfinished work

## Qualification

- [ ] Extend [allocator/GC sanitizer coverage](docs/debugging.md#memory) to representative generated scenes and GPU/library lifetimes; run whole-process leak detection on a supported host.
- [ ] Move mixed mesh/billboard ordering into a generated draw plan after retaining source deferred-build completion order and prior stable binding order; keep equal-order/depth and camera-less refusals until those inputs and ordering-neutrality coverage exist.
- [ ] Give remaining sliced PAL code standalone concern headers that harness fixtures include.
- [ ] Decide `HTMLVideoElement` storage (baked or retained) per value instead of per program (`bakedVideos`) in the whole-program storage analysis; a program mixing both kinds refuses until then.
- [ ] Qualify `playroom` ragdoll fidelity and physics performance; current measured limits are in [status](docs/status.md#upstream-application-gates).
- [ ] Android: resolve same-device emulator visual gaps and qualify the full registry on a physical device.
- [ ] iOS: qualify device bundles on hardware.
- [ ] Linux/Vulkan: every registered scene within its thresholds against same-host browser references.
- [ ] macOS/Metal: every registered scene within its thresholds against same-host browser references, fonts included, on an Apple Silicon host.

## IR pipeline

- [ ] Profile the IR generator's passes over the registry (`scene compile all`) and cache or merge the whole-program walks the profile shows dominate.
- [ ] Profile the IR runtime's shape transitions, dictionary-object reads and `make_instance` root-shape lookups on the demos; index or cache what the profile shows costs frame time.
- [ ] Hold arrays of engine objects natively where the engine takes the list whole.
- [ ] Spread native tuples into engine operations (racer's `rotationQuaternion.set(...q)`, read lane by lane through `lanes` in `src/ir/emit-cpp.ts`) and into program calls (`f(...v)`); hold tuples of objects natively.
- [ ] Keep a native dictionary native through `Object.keys` and `Object.entries`.
- [ ] Hold sets of native values natively, with `forEach`, `values()` and construction from iterables other than arrays.
- [ ] Hold unions of primitives and of native kinds as a native tagged variant.
- [ ] Keep native values native across boundaries: a promise held as a value, object literals given to engine operations, closures given to DOM and engine callbacks.
- [ ] Hold parsed JSON data as a native JSON value.
- [ ] Run doom outside a window realm (about 60 ms of its startup): read a packaged `await (await fetch(url)).arrayBuffer()` in place, settle audio operations an await takes in place, and let `startedAtOnce` take an unobservable `void this.start()` method call.
- [ ] Generate dynamic engine/DOM property dispatch in `native/include/bblite/detail/ir_engine_reads_impl.inl` from `src/compiler/properties.ts` and DOM property specs instead of maintaining hand-written switch tables.
- [ ] Replace `publicDirUrls` fallback packaging in `src/ir/engine-reach-ui.ts` with static URL reach analysis once dynamic asset paths are covered.
- [ ] Add a declarative typed option-bag arm to `EngineArgument` in `src/engine-operations.ts` to replace hand-written runtime bag reader lambdas.
- [ ] Replace the `"\0bbl-no-engine\0"` sentinel with an explicit `engine: string | undefined` across `EngineEmissionOptions` and DOM/engine spellers.
- [ ] Emit `ShaderMaterialMeta` tables directly from `CompiledShaderProgram` reflection instead of re-reflecting WGSL in `src/ir/shader-material-views.ts`.
- [ ] Unify `hoistConditionalAwaits` and `spillLeadingAwaits` with `hoistAwaits` in `src/ir/hoist-awaits.ts` once async demo coverage and coroutine frame neutrality are verified.
- [ ] Unify multi-TU extern declaration planning (`declEntries`) with standalone declaration emission (`buildStandalone`) in `src/ir/emit-cpp.ts`.
