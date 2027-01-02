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
- [ ] Hold a platform class as a constructor value (`GPUAdapter`), then keep a pending device request per adapter.
- [ ] Release the `BBLITE_INPUT_REPLAY` entries already read once SDL reports that it no longer reads a text event's string.
- [ ] Share one `JSON.stringify` writer between native and dynamic values.
- [ ] Measure large style, text and object-copy workloads before batching style-observer retirement, narrowing text invalidation or bulk-inserting keys (`OwnKeys`).
- [ ] Give the window and UI native fixtures a common host, then one runner for their element-lifetime checks (`test/fixtures/ui-let-go.hpp`).
- [ ] Read the instance lanes a shader follows from parsed WGSL that keeps the program's names, not from patterns.
- [ ] Load, in glTF files read from run-time bytes, the skins, animations, compressed geometry, KTX2 images, instancing, lights, variants, material layers and external buffers they refuse.
- [ ] Export thin instances, animation groups, material layers and GPU-only textures from `exportSceneAsGlb`, which refuses them.
- [ ] Lower the material-object translator and the record libraries (sound, text, navigation, splat stream, mesh LoD) through the IR instead of `src/lowering`'s own TypeScript-to-C++ translation.
- [ ] Recycle material and frame-task records once no program value, engine record or backend cache names them ([ownership](docs/architecture.md#runtime-and-memory)).
- [ ] Patch LabSound so that `loop`, `loopStart` and `loopEnd` can change on a playing buffer source.
