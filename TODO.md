# Unfinished work

Compiler, source-ownership and build remediation: [audit](audit.md#remediation).

## Qualification

- [ ] Extend [allocator/GC sanitizer coverage](docs/debugging.md#memory) to representative generated scenes and GPU/library lifetimes; run whole-process leak detection on a supported host.
- [ ] Rebuild stale Windows shipping dependencies (trimmed SDL, static RmlUi and LabSound) through their maintained builders before measuring package size. The desktop development artifacts have current identity records.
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
- [ ] Give the engine reach's shared state a type of its own, then split `reachOnce` into modules over it.
- [ ] Give spellers and prepared calls a descriptor (features, texture storage, comparable form) the reach reads instead of spelling C++ over placeholder operands.
- [ ] Extend property rules with feature lists, native definitions and record-field spellings; move the engine reads `reachMemberFeature` and emit-engine's read branches hard-code into them.
- [ ] Make parent stores one row table (child kind, parent kinds, writer, features) that the reach and emit-engine both read.
- [ ] Add one rule for pinned-handle members that become engine operations, and express the thin-instance upload, physics private members, light pushes, sprite hooks and container folds through it.
- [ ] Give engine-operation and web-intrinsic rows their native header and features, and derive the entry's headers and the intrinsics' features from the rows.
- [ ] Trace `engine.msaaSamples` to its engine wherever generation reads it, then drop emission's program-wide sample count.
- [ ] Let `splitPathCreation` split several composed option paths, then remove createShaderMaterial's own split.
- [ ] Carry an await flag, a precedence and the reach's mesh-walk fill on spelled expressions; remove the text searches in emit-cpp.
- [ ] Pass the engine reference and run-time location to `IR_GLOBAL_VALUES` rows and move document visibility and location reads into them.
- [ ] Generate a header of the tables the compiler and the runtime share (builtin accessor keys, UTF-8 labels) and use it on both sides.
- [ ] Unify the IR runtime's program-callback wrappers into one template; make texture sources StoredTexture alternatives; keep one bound override per side; parse replay tape entries once into a variant; keep per-engine IR state on the engine instead of process-global maps.
- [ ] Make the native fixture run asynchronous for `ir-corpus`, and let bblitec take a registry scene's CompileOptions so `scene-command` stops restating them as flags.
- [ ] Hold arrays of engine objects natively where the engine takes the list whole.
- [ ] Spread native tuples into engine operations (racer's `rotationQuaternion.set(...q)`, read lane by lane through `lanes` in `src/ir/emit-cpp.ts`) and into program calls (`f(...v)`); hold tuples of objects natively.
- [ ] Keep a native dictionary native through `Object.keys` and `Object.entries`.
- [ ] Hold sets of native values natively, with `forEach`, `values()` and construction from iterables other than arrays.
- [ ] Hold unions of primitives and of native kinds as a native tagged variant.
- [ ] Keep native values native across boundaries: a promise held as a value, object literals given to engine operations, closures given to DOM and engine callbacks.
- [ ] Hold parsed JSON data as a native JSON value.
- [ ] Run doom outside a window realm (about 60 ms of its startup): read a packaged `await (await fetch(url)).arrayBuffer()` in place, settle audio operations an await takes in place, and let `startedAtOnce` take an unobservable `void this.start()` method call.
